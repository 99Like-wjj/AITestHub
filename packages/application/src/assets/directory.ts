import { createHash } from 'node:crypto';
import type { z } from 'zod';
import {
  assetDirectoryCommitSchema,
  assetDirectoryContentSchema,
  assetDirectoryPreviewSchema,
  assetDirectoryProposalSchema,
  assetDirectoryScopeSchema,
  type AssetDirectory,
  type AssetDirectoryProposal,
  type AssetDirectoryScope,
} from '../../../contracts/src/asset-directory.js';
import type { frozenDirectorySchema } from '../../../contracts/src/domain.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { requireProject, requireProjectDraftWrite } from '../access/policy.js';
import { DomainError, stale } from '../errors.js';
import { audit } from '../events.js';
import { canonicalJson, OperationService } from '../operations/service.js';

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message, 422);
}

async function requirement(
  tx: SqlExecutor,
  projectId: string,
  versionId: string,
) {
  const row = (
    await tx.query<{
      requirement_id: string;
      title: string;
      version_no: number;
      asset_anchor_id: string;
      archived_at: Date | null;
    }>(
      `SELECT v.requirement_id,r.title,v.version_no,r.archived_at,COALESCE(r.material_lock_version_id,v.id) asset_anchor_id
       FROM app.requirement_versions v JOIN app.requirements r ON r.id=v.requirement_id
       WHERE v.project_id=$1 AND v.id=$2`,
      [projectId, versionId],
    )
  ).rows[0];
  if (!row) throw new DomainError('NOT_FOUND', '此项目没有该需求版本。', 404);
  return row;
}

export async function readDirectory(
  tx: SqlExecutor,
  projectId: string,
  scope: AssetDirectoryScope,
) {
  const row = (
    await tx.query<{ content: unknown }>(
      'SELECT content FROM app.asset_directories WHERE project_id=$1 AND requirement_version_id=$2 AND kind=$3',
      [projectId, scope.requirementVersionId, scope.kind],
    )
  ).rows[0];
  return row
    ? assetDirectoryContentSchema.parse(row.content)
    : { modules: [], assignments: [] };
}

export async function lockDirectory(
  tx: SqlExecutor,
  projectId: string,
  scope: AssetDirectoryScope,
) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    `asset-directory/${projectId}/${scope.requirementVersionId}/${scope.kind}`,
  ]);
}

function moduleFor(directory: AssetDirectory, scenarioId: string | null) {
  const id = directory.assignments.find(
    (entry) => entry.scenarioId === scenarioId,
  )?.moduleId;
  return directory.modules.find((entry) => entry.id === id);
}

export async function freezeDirectory(
  tx: SqlExecutor,
  projectId: string,
  versionId: string | null,
  kind: 'UI' | 'API',
  scenarioId: string | null,
  directoryVersionId?: string,
): Promise<z.infer<typeof frozenDirectorySchema> | undefined> {
  if (!versionId) return undefined;
  const [owner, directory] = await Promise.all([
    requirement(tx, projectId, versionId),
    readDirectory(tx, projectId, {
      requirementVersionId: directoryVersionId ?? versionId,
      kind,
    }),
  ]);
  const module = moduleFor(directory, scenarioId);
  return {
    requirementId: owner.requirement_id,
    title: owner.title,
    versionNo: owner.version_no,
    ...(module ? { module } : {}),
  };
}

export const assetModuleProjection = `(
  SELECT m.value FROM jsonb_array_elements(directory.content->'assignments') member(value)
  JOIN LATERAL jsonb_array_elements(directory.content->'modules') m(value)
    ON m.value->>'id'=member.value->>'moduleId'
  WHERE member.value->>'scenarioId'=CASE WHEN a.target_type='scenario' THEN a.id::text ELSE a.parent_id::text END
)`;

async function writeDirectory(
  tx: SqlExecutor,
  projectId: string,
  scope: AssetDirectoryScope,
  directory: AssetDirectory,
) {
  await tx.query(
    `INSERT INTO app.asset_directories(project_id,requirement_version_id,kind,content)
    VALUES($1,$2,$3,$4) ON CONFLICT(project_id,requirement_version_id,kind)
    DO UPDATE SET content=excluded.content`,
    [
      projectId,
      scope.requirementVersionId,
      scope.kind,
      JSON.stringify(directory),
    ],
  );
}

export async function attachScenarioModule(
  tx: SqlExecutor,
  projectId: string,
  scope: AssetDirectoryScope,
  scenarioId: string,
  moduleId?: string,
) {
  const current = await readDirectory(tx, projectId, scope);
  if (!current.modules.length && !moduleId) return;
  if (!moduleId || !current.modules.some((entry) => entry.id === moduleId))
    invalid(
      current.modules.length
        ? '请为新场景选择此需求版本和类型的已有模块。'
        : '请先预览并保存完整的模块归组。',
    );
  await writeDirectory(tx, projectId, scope, {
    ...current,
    assignments: [...current.assignments, { scenarioId, moduleId }],
  });
}

export async function detachScenarioModule(
  tx: SqlExecutor,
  projectId: string,
  scope: AssetDirectoryScope,
  scenarioId: string,
) {
  await lockDirectory(tx, projectId, scope);
  const current = await readDirectory(tx, projectId, scope);
  if (!moduleFor(current, scenarioId)) return;
  const assignments = current.assignments.filter(
    (entry) => entry.scenarioId !== scenarioId,
  );
  if (
    new Set(assignments.map((entry) => entry.moduleId)).size !==
    current.modules.length
  )
    invalid('该场景是模块中最后一个场景。请先调整需求模块归组。');
  await writeDirectory(tx, projectId, scope, { ...current, assignments });
}

async function inspectDirectory(
  tx: SqlExecutor,
  projectId: string,
  proposal: AssetDirectoryProposal,
) {
  const owner = await requirement(tx, projectId, proposal.requirementVersionId);
  if (owner.archived_at) invalid('归档需求的目录只读。');
  const scenarios = (
    await tx.query<{ id: string; title: string }>(
      `SELECT a.id,r.content->>'title' title FROM app.test_assets a JOIN app.asset_revisions r ON r.id=a.current_revision_id
     WHERE a.project_id=$1 AND a.requirement_version_id=$2 AND a.kind=$3
       AND a.target_type='scenario' AND a.removed_at IS NULL AND (a.kind='UI' OR a.project_api_owned)
     ORDER BY a.created_at,a.id`,
      [projectId, owner.asset_anchor_id, proposal.kind],
    )
  ).rows;
  const current = await readDirectory(tx, projectId, {
    ...proposal,
    requirementVersionId: owner.asset_anchor_id,
  });
  const scenarioIds = new Set(scenarios.map(({ id }) => id));
  const moduleIds = new Set(proposal.modules.map(({ id }) => id));
  const moduleNames = new Set(
    proposal.modules.map(({ title }) => title.trim().toLowerCase()),
  );
  const assigned = new Set(
    proposal.assignments.map(({ scenarioId }) => scenarioId),
  );
  const used = new Set(proposal.assignments.map(({ moduleId }) => moduleId));
  if (
    proposal.modules.length === 1 ||
    moduleIds.size !== proposal.modules.length ||
    moduleNames.size !== proposal.modules.length ||
    used.size !== moduleIds.size ||
    assigned.size !== proposal.assignments.length ||
    (moduleIds.size > 0 && assigned.size !== scenarioIds.size) ||
    proposal.assignments.some(
      (entry) =>
        !scenarioIds.has(entry.scenarioId) || !moduleIds.has(entry.moduleId),
    )
  )
    invalid(
      '模块层须包含至少两个不同且非空的模块。此版本、此类型的每个场景须归在一个模块下。',
    );
  const { requirementVersionId, kind, modules, assignments } = proposal;
  const before = {
    proposal: { requirementVersionId, kind, modules, assignments },
    current,
    scenarios,
  };
  return assetDirectoryPreviewSchema.parse({
    ...before,
    digest: createHash('sha256').update(canonicalJson(before)).digest('hex'),
  });
}

export async function saveDirectoryInTransaction(
  tx: SqlExecutor,
  projectId: string,
  proposal: AssetDirectoryProposal,
  baseDigest?: string,
) {
  const owner = await requirement(tx, projectId, proposal.requirementVersionId);
  const storage = { ...proposal, requirementVersionId: owner.asset_anchor_id };
  await lockDirectory(tx, projectId, storage);
  const preview = await inspectDirectory(tx, projectId, proposal);
  if (baseDigest !== undefined && preview.digest !== baseDigest) stale();
  const directory = {
    modules: proposal.modules,
    assignments: proposal.assignments,
  };
  await writeDirectory(tx, projectId, storage, directory);
  return directory;
}

export class AssetDirectoryService {
  readonly operations: OperationService;
  constructor(readonly db: Database) {
    this.operations = new OperationService(db);
  }

  read(actor: ActorContext, projectId: string, raw: unknown) {
    const scope = assetDirectoryScopeSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const owner = await requirement(
        tx,
        projectId,
        scope.requirementVersionId,
      );
      return readDirectory(tx, projectId, {
        ...scope,
        requirementVersionId: owner.asset_anchor_id,
      });
    });
  }

  preview(actor: ActorContext, projectId: string, raw: unknown) {
    const proposal = assetDirectoryProposalSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProjectDraftWrite(tx, actor, projectId, 'assets.write');
      const owner = await requirement(
        tx,
        projectId,
        proposal.requirementVersionId,
      );
      await lockDirectory(tx, projectId, {
        ...proposal,
        requirementVersionId: owner.asset_anchor_id,
      });
      return inspectDirectory(tx, projectId, proposal);
    });
  }

  commit(actor: ActorContext, projectId: string, raw: unknown) {
    const input = assetDirectoryCommitSchema.parse(raw);
    const { commandId, digest: baseDigest, ...proposal } = input;
    return this.operations.execute(
      actor,
      'assets.save-directory',
      commandId,
      input,
      async (tx) => {
        await requireProjectDraftWrite(tx, actor, projectId, 'assets.write');
      },
      async (tx) => {
        const directory = await saveDirectoryInTransaction(
          tx,
          projectId,
          proposal,
          baseDigest,
        );
        await audit(
          tx,
          actor,
          'assets.directory-saved',
          proposal.requirementVersionId,
          projectId,
          { kind: proposal.kind, digest: baseDigest },
        );
        return directory;
      },
      projectId,
    );
  }
}
