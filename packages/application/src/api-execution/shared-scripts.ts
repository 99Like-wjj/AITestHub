import { createHash, randomUUID } from 'node:crypto';
import {
  apiSharedScriptImpactPreviewSchema,
  apiSharedScriptCreateInputSchema,
  archiveApiSharedScriptInputSchema,
  deleteApiSharedScriptInputSchema,
  apiSharedScriptGetInputSchema,
  apiSharedScriptGetResultSchema,
  apiSharedScriptListInputSchema,
  apiSharedScriptListResultSchema,
  apiSharedScriptPageInputSchema,
  apiSharedScriptPageResultSchema,
  apiSharedScriptReviseInputSchema,
  type ApiSharedScriptReference,
} from '../../../contracts/src/api-shared-scripts.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { requireProject, requireProjectDraftWrite } from '../access/policy.js';
import { DomainError } from '../errors.js';
import { canonicalJson, OperationService } from '../operations/service.js';
import { assertSafeModelInput } from '../security/model-input.js';
import { audit } from '../events.js';

interface ScriptRow {
  id: string;
  title: string;
  current_revision_id: string;
  revision_number: number;
  row_version: number;
  archived_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
interface RevisionSummaryRow {
  id: string;
  title: string;
  revision_number: number;
  created_at: Date;
}
interface RevisionRow extends RevisionSummaryRow {
  body: string;
}

const pageSize = 100;
const missing = () =>
  new DomainError('NOT_FOUND', '未找到本项目的共享脚本或所选修订。', 404);
const selectCurrent = `
  SELECT s.id,r.title,s.current_revision_id,s.revision_number,s.row_version,
    s.archived_at,s.deleted_at,s.created_at,s.updated_at
  FROM app.api_shared_scripts s
  JOIN app.api_shared_script_revisions r
    ON (r.project_id,r.script_id,r.id) = (s.project_id,s.id,s.current_revision_id)
`;

const scriptDto = (row: ScriptRow) => ({
  scriptId: row.id,
  title: row.title,
  currentRevisionId: row.current_revision_id,
  revisionNo: row.revision_number,
  rowVersion: row.row_version,
  archivedAt: row.archived_at?.toISOString() ?? null,
  deletedAt: row.deleted_at?.toISOString() ?? null,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});
const revisionDto = (row: RevisionSummaryRow) => ({
  revisionId: row.id,
  title: row.title,
  revisionNo: row.revision_number,
  createdAt: row.created_at.toISOString(),
});

export async function requireApiSharedScriptRevision(
  tx: SqlExecutor,
  projectId: string,
  source: ApiSharedScriptReference,
) {
  const row = (
    await tx.query<RevisionRow>(
      'SELECT id,title,revision_number,created_at,body FROM app.api_shared_script_revisions WHERE project_id=$1 AND script_id=$2 AND id=$3',
      [projectId, source.scriptId, source.scriptRevisionId],
    )
  ).rows[0];
  if (!row) throw missing();
  return {
    ...revisionDto(row),
    body: row.body,
  };
}

async function readScript(
  tx: SqlExecutor,
  projectId: string,
  input: {
    scriptId: string;
    revisionId?: string | undefined;
    beforeRevisionNo?: number | undefined;
  },
) {
  const current = (
    await tx.query<ScriptRow>(
      selectCurrent + ' WHERE s.project_id=$1 AND s.id=$2 FOR SHARE OF s',
      [projectId, input.scriptId],
    )
  ).rows[0];
  if (!current || current.deleted_at) throw missing();
  const revision = await requireApiSharedScriptRevision(tx, projectId, {
    scriptId: input.scriptId,
    scriptRevisionId: input.revisionId ?? current.current_revision_id,
  });
  const page = (
    await tx.query<RevisionSummaryRow>(
      'SELECT id,title,revision_number,created_at FROM app.api_shared_script_revisions WHERE project_id=$1 AND script_id=$2 AND ($3::integer IS NULL OR revision_number < $3) ORDER BY revision_number DESC LIMIT $4',
      [projectId, input.scriptId, input.beforeRevisionNo ?? null, pageSize + 1],
    )
  ).rows;
  const revisions = page.slice(0, pageSize).map(revisionDto);
  return apiSharedScriptGetResultSchema.parse({
    script: scriptDto(current),
    revision,
    revisions,
    nextBeforeRevisionNo:
      page.length > pageSize ? (revisions.at(-1)?.revisionNo ?? null) : null,
  });
}

export class ApiSharedScriptService {
  readonly #operations: OperationService;

  constructor(private readonly db: Pick<Database, 'transaction' | 'query'>) {
    this.#operations = new OperationService(db);
  }

  async list(actor: ActorContext, projectId: string, raw: unknown = {}) {
    const input = apiSharedScriptListInputSchema.parse(raw);
    const { scripts, nextCursor } = await this.pageRows(
      actor,
      projectId,
      input,
      input.afterScriptId ?? null,
      null,
    );
    return apiSharedScriptListResultSchema.parse({
      scripts,
      nextAfterScriptId: nextCursor?.scriptId ?? null,
    });
  }

  async page(actor: ActorContext, projectId: string, raw: unknown = {}) {
    const input = apiSharedScriptPageInputSchema.parse(raw);
    return apiSharedScriptPageResultSchema.parse(
      await this.pageRows(
        actor,
        projectId,
        input,
        input.cursor?.scriptId ?? null,
        input.cursor?.updatedAt ?? null,
      ),
    );
  }

  private pageRows(
    actor: ActorContext,
    projectId: string,
    filter: { includeArchived: boolean; keyword?: string | undefined },
    cursorId: string | null,
    cursorTime: string | null,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const rows = (
        await tx.query<ScriptRow & { cursor_time: string }>(
          `WITH matching AS (${selectCurrent}
            WHERE s.project_id=$1 AND s.deleted_at IS NULL
              AND ($2::boolean OR s.archived_at IS NULL)
              AND ($3::text IS NULL OR position(lower($3) in lower(r.title)) > 0)
          )
          SELECT matching.*,
            to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_time
          FROM matching
          WHERE $4::uuid IS NULL OR (updated_at,id) < (
            COALESCE($5::timestamptz,(
              SELECT updated_at FROM app.api_shared_scripts WHERE project_id=$1 AND id=$4
            )),
            $4::uuid
          )
          ORDER BY updated_at DESC,id DESC LIMIT $6`,
          [
            projectId,
            filter.includeArchived,
            filter.keyword ?? null,
            cursorId,
            cursorTime,
            pageSize + 1,
          ],
        )
      ).rows;
      const page = rows.slice(0, pageSize);
      const scripts = page.map(scriptDto);
      const last = rows.length > pageSize ? page.at(-1) : undefined;
      return {
        scripts,
        nextCursor: last
          ? { scriptId: last.id, updatedAt: last.cursor_time }
          : null,
      };
    });
  }

  async get(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiSharedScriptGetInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      return readScript(tx, projectId, input);
    });
  }

  async create(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiSharedScriptCreateInputSchema.parse(raw);
    assertSafeModelInput(input);
    return this.#operations.execute(
      actor,
      'api-catalog.script-create',
      input.commandId,
      input,
      async (tx) => {
        await requireProjectDraftWrite(tx, actor, projectId, 'assets.write');
      },
      async (tx) => {
        const scriptId = randomUUID();
        const revisionId = randomUUID();
        await tx.query(
          'INSERT INTO app.api_shared_scripts(id,project_id,current_revision_id,revision_number) VALUES($1,$2,$3,1)',
          [scriptId, projectId, revisionId],
        );
        await tx.query(
          'INSERT INTO app.api_shared_script_revisions(id,project_id,script_id,revision_number,title,body,created_by) VALUES($1,$2,$3,1,$4,$5,$6)',
          [
            revisionId,
            projectId,
            scriptId,
            input.title,
            input.body,
            actor.userId,
          ],
        );
        await audit(
          tx,
          actor,
          'api-catalog.script-created',
          scriptId,
          projectId,
          {
            revisionId,
            revisionNo: 1,
          },
        );
        return readScript(tx, projectId, { scriptId, revisionId });
      },
      projectId,
    );
  }

  async revise(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiSharedScriptReviseInputSchema.parse(raw);
    assertSafeModelInput(input);
    return this.#operations.execute(
      actor,
      'api-catalog.script-revise',
      input.commandId,
      input,
      async (tx) => {
        await requireProjectDraftWrite(tx, actor, projectId, 'assets.write');
      },
      async (tx) => {
        const revisionId = randomUUID();
        const updated = (
          await tx.query<{ revision_number: number }>(
            `UPDATE app.api_shared_scripts
             SET current_revision_id=$3,revision_number=revision_number+1,row_version=row_version+1,updated_at=clock_timestamp()
             WHERE project_id=$1 AND id=$2 AND current_revision_id=$4 AND row_version=$5
               AND archived_at IS NULL AND deleted_at IS NULL
             RETURNING revision_number`,
            [
              projectId,
              input.scriptId,
              revisionId,
              input.baseRevisionId,
              input.rowVersion,
            ],
          )
        ).rows[0];
        if (!updated) {
          const script = await tx.query(
            'SELECT id,archived_at,deleted_at FROM app.api_shared_scripts WHERE project_id=$1 AND id=$2',
            [projectId, input.scriptId],
          );
          if (!script.rowCount) throw missing();
          const state = script.rows[0] as {
            archived_at: Date | null;
            deleted_at: Date | null;
          };
          if (state.deleted_at) throw missing();
          if (state.archived_at)
            throw new DomainError(
              'SHARED_SCRIPT_ARCHIVED',
              '共享脚本已归档，只允许读取历史修订。',
              409,
            );
          throw new DomainError(
            'STALE_BASE_REVISION',
            '共享脚本已有新版本，请比较当前修订后重新提交。',
            409,
          );
        }
        await tx.query(
          'INSERT INTO app.api_shared_script_revisions(id,project_id,script_id,revision_number,title,body,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [
            revisionId,
            projectId,
            input.scriptId,
            updated.revision_number,
            input.title,
            input.body,
            actor.userId,
          ],
        );
        await audit(
          tx,
          actor,
          'api-catalog.script-revised',
          input.scriptId,
          projectId,
          {
            revisionId,
            revisionNo: updated.revision_number,
          },
        );
        return readScript(tx, projectId, {
          scriptId: input.scriptId,
          revisionId,
        });
      },
      projectId,
    );
  }

  async impact(actor: ActorContext, projectId: string, scriptId: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      return this.impactInTransaction(tx, projectId, scriptId);
    });
  }

  async archive(actor: ActorContext, projectId: string, raw: unknown) {
    const input = archiveApiSharedScriptInputSchema.parse(raw);
    return this.#operations.execute(
      actor,
      'api-catalog.script-archive',
      input.commandId,
      { projectId, ...input },
      (tx) =>
        requireProjectDraftWrite(tx, actor, projectId, 'assets.write').then(
          () => undefined,
        ),
      async (tx) => {
        const current = await this.lockScript(tx, projectId, input.scriptId);
        if (current.row_version !== input.rowVersion)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '共享脚本状态已变化，请重新读取。',
            409,
          );
        if (!current.archived_at)
          await tx.query(
            `UPDATE app.api_shared_scripts
             SET archived_at=clock_timestamp(),archived_by=$3,
               row_version=row_version+1,updated_at=clock_timestamp()
             WHERE project_id=$1 AND id=$2`,
            [projectId, input.scriptId, actor.userId],
          );
        await audit(
          tx,
          actor,
          'api-catalog.script-archived',
          input.scriptId,
          projectId,
          {
            rowVersion: current.row_version,
          },
        );
        return readScript(tx, projectId, { scriptId: input.scriptId });
      },
      projectId,
    );
  }

  async restore(actor: ActorContext, projectId: string, raw: unknown) {
    const input = archiveApiSharedScriptInputSchema.parse(raw);
    return this.#operations.execute(
      actor,
      'api-catalog.script-restore',
      input.commandId,
      { projectId, ...input },
      (tx) =>
        requireProjectDraftWrite(tx, actor, projectId, 'assets.write').then(
          () => undefined,
        ),
      async (tx) => {
        const current = await this.lockScript(tx, projectId, input.scriptId);
        if (current.row_version !== input.rowVersion)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '共享脚本状态已变化，请重新读取。',
            409,
          );
        if (current.archived_at)
          await tx.query(
            `UPDATE app.api_shared_scripts
             SET archived_at=NULL,archived_by=NULL,row_version=row_version+1,
               updated_at=clock_timestamp()
             WHERE project_id=$1 AND id=$2`,
            [projectId, input.scriptId],
          );
        await audit(
          tx,
          actor,
          'api-catalog.script-restored',
          input.scriptId,
          projectId,
          {
            rowVersion: current.row_version,
          },
        );
        return readScript(tx, projectId, { scriptId: input.scriptId });
      },
      projectId,
    );
  }

  async remove(actor: ActorContext, projectId: string, raw: unknown) {
    const input = deleteApiSharedScriptInputSchema.parse(raw);
    return this.#operations.execute(
      actor,
      'api-catalog.script-delete',
      input.commandId,
      { projectId, ...input },
      (tx) =>
        requireProjectDraftWrite(tx, actor, projectId, 'assets.write').then(
          () => undefined,
        ),
      async (tx) => {
        const current = await this.lockScript(tx, projectId, input.scriptId);
        if (current.row_version !== input.rowVersion)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '共享脚本状态已变化，请重新读取。',
            409,
          );
        const impact = await this.impactInTransaction(
          tx,
          projectId,
          input.scriptId,
        );
        if (impact.scopeDigest !== input.scopeDigest)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '共享脚本引用范围已变化，请重新读取后再删除。',
            409,
          );
        if (!impact.canDelete)
          throw new DomainError(
            'SHARED_SCRIPT_REFERENCED',
            '共享脚本仍被用例、计划或运行快照引用，只能归档。',
            409,
          );
        const deleted = (
          await tx.query<{ deleted_at: Date }>(
            `UPDATE app.api_shared_scripts
             SET archived_at=NULL,archived_by=NULL,deleted_at=clock_timestamp(),
               deleted_by=$3,row_version=row_version+1,updated_at=clock_timestamp()
             WHERE project_id=$1 AND id=$2 RETURNING deleted_at`,
            [projectId, input.scriptId, actor.userId],
          )
        ).rows[0]!;
        await audit(
          tx,
          actor,
          'api-catalog.script-deleted',
          input.scriptId,
          projectId,
          {
            rowVersion: current.row_version,
            scopeDigest: impact.scopeDigest,
          },
        );
        return {
          scriptId: input.scriptId,
          deletedAt: deleted.deleted_at.toISOString(),
          historyRetained: true as const,
        };
      },
      projectId,
    );
  }

  private async lockScript(
    tx: SqlExecutor,
    projectId: string,
    scriptId: string,
  ) {
    const row = (
      await tx.query<ScriptRow>(
        `${selectCurrent} WHERE s.project_id=$1 AND s.id=$2 AND s.deleted_at IS NULL FOR UPDATE OF s`,
        [projectId, scriptId],
      )
    ).rows[0];
    if (!row) throw missing();
    return row;
  }

  private async impactInTransaction(
    tx: SqlExecutor,
    projectId: string,
    scriptId: string,
  ) {
    const script = (
      await tx.query<ScriptRow>(
        `${selectCurrent} WHERE s.project_id=$1 AND s.id=$2 AND s.deleted_at IS NULL`,
        [projectId, scriptId],
      )
    ).rows[0];
    if (!script) throw missing();
    const revisionCount =
      (
        await tx.query<{ count: number }>(
          'SELECT count(*)::integer count FROM app.api_shared_script_revisions WHERE project_id=$1 AND script_id=$2',
          [projectId, scriptId],
        )
      ).rows[0]?.count ?? 0;
    const currentReferenceCount =
      (
        await tx.query<{ count: number }>(
          `SELECT count(*)::integer count
           FROM app.test_assets asset
           JOIN app.asset_revisions revision ON revision.id=asset.current_revision_id
           WHERE asset.project_id=$1 AND position($2 in revision.content::text)>0`,
          [projectId, scriptId],
        )
      ).rows[0]?.count ?? 0;
    const historicalReferenceCount =
      (
        await tx.query<{ count: number }>(
          `SELECT (
            (SELECT count(*) FROM app.asset_revisions
              WHERE project_id=$1 AND position($2 in content::text)>0)
            + (SELECT count(*) FROM app.plan_revisions
              WHERE project_id=$1
                AND (position($2 in items::text)>0
                  OR position($2 in coalesce(ui_snapshot,'{}'::jsonb)::text)>0))
            + (SELECT count(*) FROM app.approval_snapshots
              WHERE project_id=$1 AND position($2 in snapshot::text)>0)
            + (SELECT count(*) FROM app.runs
              WHERE project_id=$1 AND position($2 in scope_snapshot::text)>0)
            + (SELECT count(*) FROM app.run_items
              WHERE project_id=$1 AND position($2 in snapshot::text)>0)
            + (SELECT count(*) FROM app.result_revisions revision
              JOIN app.results result ON result.id=revision.result_id
              WHERE result.project_id=$1
                AND position($2 in revision.content::text)>0)
            + (SELECT count(*) FROM app.report_revisions revision
              JOIN app.reports report ON report.id=revision.report_id
              WHERE report.project_id=$1
                AND position($2 in revision.facts::text)>0)
            + (SELECT count(*) FROM app.result_submissions submission
              JOIN app.runs run ON run.id=submission.run_id
              WHERE run.project_id=$1
                AND position($2 in submission.payload::text)>0)
          )::integer count`,
          [projectId, scriptId],
        )
      ).rows[0]?.count ?? 0;
    const blockers =
      historicalReferenceCount > 0
        ? [`共享脚本仍有 ${historicalReferenceCount} 条历史或当前引用`]
        : [];
    return apiSharedScriptImpactPreviewSchema.parse({
      scopeDigest: createHash('sha256')
        .update(
          canonicalJson({
            projectId,
            scriptId,
            rowVersion: script.row_version,
            revisionCount,
            currentReferenceCount,
            historicalReferenceCount,
          }),
        )
        .digest('hex'),
      script: scriptDto(script),
      revisionCount,
      currentReferenceCount,
      historicalReferenceCount,
      canArchive: script.archived_at === null,
      canDelete: blockers.length === 0,
      blockers,
    });
  }
}
