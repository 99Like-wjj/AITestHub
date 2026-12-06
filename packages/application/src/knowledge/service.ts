import { randomUUID } from 'node:crypto';
import { idSchema } from '../../../contracts/src/base.js';
import {
  createKnowledgeSpaceInputSchema,
  reviseKnowledgeSpaceInputSchema,
  moveKnowledgeSpaceInputSchema,
  archiveKnowledgeSpaceInputSchema,
  deleteKnowledgeSpaceInputSchema,
  knowledgeSpaceImpactSchema,
  createKnowledgeEntryInputSchema,
  reviseKnowledgeEntryInputSchema,
  moveKnowledgeEntryInputSchema,
  archiveKnowledgeEntryInputSchema,
  deleteKnowledgeEntryInputSchema,
  restoreKnowledgeInputSchema,
  knowledgeIndexQuerySchema,
  knowledgeIndexResponseSchema,
  knowledgeTreeQuerySchema,
  knowledgeTreeResponseSchema,
  knowledgeSpaceSchema,
  knowledgeEntryResponseSchema,
  knowledgeExportSelectionSchema,
  knowledgeExportInputSchema,
  knowledgeOperationLookupSchema,
  knowledgeOperationStatusSchema,
} from '../../../contracts/src/knowledge.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { currentUser, requireProject } from '../access/policy.js';
import { assertSafeModelInput } from '../security/model-input.js';
import { OperationService } from '../operations/service.js';
import { DomainError, stale } from '../errors.js';
import { audit } from '../events.js';
import {
  appendRevision,
  digest,
  entryRow,
  indexDto,
  parseContent,
  parseStoredContent,
  revisionDto,
  type EntryRow,
} from './repository.js';

interface SpaceRow {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  description: string;
  position: number;
  row_version: number;
  archived_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
}

interface SpacePathRow extends SpaceRow {
  depth: number;
  path_ids: string[];
  path_titles: string[];
  effective_archived: boolean;
}

interface EntryPathRow extends EntryRow {
  path_ids: string[];
  path_titles: string[];
  effective_archived: boolean;
}

const maxKnowledgeDepth = 8;
const spaceDto = (row: SpaceRow) =>
  knowledgeSpaceSchema.parse({
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    name: row.name,
    description: row.description,
    position: row.position,
    rowVersion: row.row_version,
    archived: row.archived_at !== null,
    deleted: row.deleted_at !== null,
    createdAt: row.created_at.toISOString(),
  });
const pathDto = (row: { path_ids: string[]; path_titles: string[] }) =>
  row.path_ids.map((id, index) => ({
    id,
    title: row.path_titles[index] ?? '',
  }));
const spacePathCte = `
  WITH RECURSIVE visible_spaces AS (
    SELECT s.*,1 depth,ARRAY[s.id]::uuid[] path_ids,
      ARRAY[s.name]::text[] path_titles,
      (s.archived_at IS NOT NULL) effective_archived
    FROM app.knowledge_spaces s
    WHERE s.project_id=$1 AND s.parent_id IS NULL AND s.deleted_at IS NULL
    UNION ALL
    SELECT s.*,v.depth+1,v.path_ids||s.id,v.path_titles||s.name,
      v.effective_archived OR s.archived_at IS NOT NULL
    FROM app.knowledge_spaces s
    JOIN visible_spaces v ON v.id=s.parent_id
    WHERE s.project_id=$1 AND s.deleted_at IS NULL
  )
`;

export class KnowledgeService {
  readonly operations: OperationService;
  constructor(readonly db: Pick<Database, 'query' | 'transaction'>) {
    this.operations = new OperationService(db);
  }
  async operationStatus(actor: ActorContext, projectId: string, raw: unknown) {
    const input = knowledgeOperationLookupSchema.parse(raw);
    await this.db.transaction((tx) =>
      requireProject(tx, actor, projectId, 'project.read'),
    );
    const result = await this.operations.get(actor, {
      operation: input.operation,
      key: input.key,
    });
    if (result.command.projectId !== projectId)
      throw new DomainError('NOT_FOUND', '本项目没有该原操作回执。', 404);
    return knowledgeOperationStatusSchema.parse(result);
  }
  async spaces(actor: ActorContext, projectId: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const rows = await tx.query<SpaceRow>(
        'SELECT * FROM app.knowledge_spaces WHERE project_id=$1 AND deleted_at IS NULL ORDER BY parent_id NULLS FIRST,position,created_at,id',
        [projectId],
      );
      return { spaces: rows.rows.map(spaceDto) };
    });
  }
  async saveSpace(
    actor: ActorContext,
    projectId: string,
    id: string | undefined,
    raw: unknown,
  ) {
    const input = id
      ? reviseKnowledgeSpaceInputSchema.parse(raw)
      : createKnowledgeSpaceInputSchema.parse(raw);
    assertSafeModelInput(input);
    return this.operations.execute(
      actor,
      id ? 'knowledge.spaces.revise' : 'knowledge.spaces.create',
      input.commandId,
      { projectId, id: id ?? null, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'knowledge.write');
      },
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const target = id ?? randomUUID();
        if (id) {
          const row = (
            await tx.query<SpaceRow>(
              'SELECT * FROM app.knowledge_spaces WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',
              [id, projectId],
            )
          ).rows[0];
          if (!row)
            throw new DomainError('NOT_FOUND', '此项目内没有该知识子库。', 404);
          if (row.archived_at)
            throw new DomainError(
              'KNOWLEDGE_SPACE_ARCHIVED',
              '已归档子库只读，请先恢复后再编辑。',
              409,
            );
          if (!('rowVersion' in input) || row.row_version !== input.rowVersion)
            stale();
          await this.assertSpaceNameAvailable(
            tx,
            projectId,
            row.parent_id,
            input.name,
            id,
          );
          await tx.query(
            'UPDATE app.knowledge_spaces SET name=$2,description=$3,row_version=row_version+1 WHERE id=$1',
            [id, input.name, input.description],
          );
        } else {
          if (!('parentId' in input))
            throw new Error('Create knowledge space input lost parentId');
          const parentDepth = await this.spaceParentDepth(
            tx,
            projectId,
            input.parentId,
          );
          if (parentDepth + 1 > maxKnowledgeDepth)
            throw new DomainError(
              'KNOWLEDGE_TREE_DEPTH_EXCEEDED',
              `知识目录最多 ${maxKnowledgeDepth} 层。`,
              422,
            );
          await this.assertSpaceNameAvailable(
            tx,
            projectId,
            input.parentId,
            input.name,
          );
          await tx.query(
            'INSERT INTO app.knowledge_spaces(id,project_id,parent_id,position,name,description,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
            [
              target,
              projectId,
              input.parentId,
              input.position,
              input.name,
              input.description,
              actor.userId,
            ],
          );
        }
        await audit(tx, actor, 'knowledge.space-saved', target, projectId, {
          created: !id,
        });
        const row = (
          await tx.query<SpaceRow>(
            'SELECT * FROM app.knowledge_spaces WHERE id=$1',
            [target],
          )
        ).rows[0]!;
        return { space: spaceDto(row) };
      },
      projectId,
    );
  }
  async tree(actor: ActorContext, projectId: string, raw: unknown = {}) {
    const input = knowledgeTreeQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const spaces = (
        await tx.query<SpacePathRow>(
          `${spacePathCte}
          SELECT * FROM visible_spaces ORDER BY path_ids,position,id`,
          [projectId],
        )
      ).rows;
      const entries = (
        await tx.query<EntryPathRow>(
          `${spacePathCte}
          SELECT e.*,r.content,v.path_ids,v.path_titles,v.effective_archived
          FROM app.knowledge_entries e
          JOIN app.knowledge_revisions r ON r.id=e.current_revision_id
          JOIN visible_spaces v ON v.id=e.space_id
          WHERE e.project_id=$1 AND ($2 OR NOT e.deleted)
          ORDER BY v.path_ids,e.id LIMIT $3`,
          [projectId, input.includeDeleted, input.limit],
        )
      ).rows;
      const visibleSpaces = spaces.filter(
        (space) => input.includeArchived || !space.effective_archived,
      );
      const visibleSpaceIds = new Set(visibleSpaces.map((space) => space.id));
      const visibleEntries = entries.filter(
        (entry) =>
          visibleSpaceIds.has(entry.space_id) &&
          (input.includeArchived ||
            (!entry.effective_archived && entry.archived_at === null)),
      );
      const query = input.query.toLocaleLowerCase();
      const matchKeys = new Set<string>();
      const includedSpaceIds = new Set<string>();
      if (query) {
        for (const space of visibleSpaces) {
          const text =
            `${space.name} ${space.description} ${space.path_titles.join(' ')}`.toLocaleLowerCase();
          if (!text.includes(query)) continue;
          matchKeys.add(`space:${space.id}`);
          for (const id of space.path_ids) includedSpaceIds.add(id);
        }
        for (const entry of visibleEntries) {
          const content = entry.content as { body?: unknown } | null;
          const text =
            `${entry.title} ${entry.summary} ${entry.tags.join(' ')} ${String(content?.body ?? '')} ${entry.path_titles.join(' ')}`.toLocaleLowerCase();
          if (!text.includes(query)) continue;
          matchKeys.add(`entry:${entry.id}`);
          for (const id of entry.path_ids) includedSpaceIds.add(id);
        }
      } else {
        visibleSpaces.forEach((space) => includedSpaceIds.add(space.id));
      }
      const childCounts = new Map<string, number>();
      for (const space of visibleSpaces) {
        if (!space.parent_id) continue;
        childCounts.set(
          space.parent_id,
          (childCounts.get(space.parent_id) ?? 0) + 1,
        );
      }
      const entryCounts = new Map<string, number>();
      for (const entry of visibleEntries) {
        entryCounts.set(
          entry.space_id,
          (entryCounts.get(entry.space_id) ?? 0) + 1,
        );
      }
      const nodes = [];
      for (const space of visibleSpaces) {
        if (!includedSpaceIds.has(space.id)) continue;
        nodes.push(
          knowledgeTreeResponseSchema.shape.nodes.element.parse({
            kind: 'space',
            id: space.id,
            projectId: space.project_id,
            parentId: space.parent_id,
            title: space.name,
            summary: space.description,
            path: pathDto(space),
            tags: [],
            rowVersion: space.row_version,
            position: space.position,
            revisionId: null,
            revisionNo: null,
            childCount: childCounts.get(space.id) ?? 0,
            entryCount: entryCounts.get(space.id) ?? 0,
            archived: space.effective_archived,
            deleted: false,
          }),
        );
      }
      for (const entry of visibleEntries) {
        if (
          !includedSpaceIds.has(entry.space_id) ||
          (query && !matchKeys.has(`entry:${entry.id}`))
        )
          continue;
        nodes.push(
          knowledgeTreeResponseSchema.shape.nodes.element.parse({
            kind: 'entry',
            id: entry.id,
            projectId: entry.project_id,
            parentId: entry.space_id,
            title: entry.title,
            summary: entry.summary,
            path: pathDto(entry),
            tags: entry.tags,
            rowVersion: entry.row_version,
            position: 0,
            revisionId: entry.current_revision_id,
            revisionNo: entry.revision_no,
            childCount: 0,
            entryCount: 0,
            archived: entry.effective_archived || entry.archived_at !== null,
            deleted: entry.deleted,
          }),
        );
      }
      return knowledgeTreeResponseSchema.parse({
        nodes,
        generatedAt: new Date().toISOString(),
      });
    });
  }
  async spaceImpact(actor: ActorContext, projectId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      return this.spaceImpactInTransaction(tx, projectId, id);
    });
  }
  async moveSpace(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = moveKnowledgeSpaceInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.spaces.move',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = (
          await tx.query<SpaceRow>(
            'SELECT * FROM app.knowledge_spaces WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',
            [id, projectId],
          )
        ).rows[0];
        if (!current) throw this.missingSpace();
        if (current.row_version !== input.rowVersion) stale();
        if (current.archived_at)
          throw new DomainError(
            'KNOWLEDGE_SPACE_ARCHIVED',
            '已归档子库先恢复后再移动。',
            409,
          );
        const targetDepth = await this.spaceParentDepth(
          tx,
          projectId,
          input.parentId,
        );
        const subtreeHeight = await this.spaceSubtreeHeight(tx, projectId, id);
        if (targetDepth + subtreeHeight > maxKnowledgeDepth)
          throw new DomainError(
            'KNOWLEDGE_TREE_DEPTH_EXCEEDED',
            `移动后目录将超过 ${maxKnowledgeDepth} 层。`,
            422,
          );
        if (
          input.parentId &&
          (await this.isSpaceDescendant(tx, projectId, input.parentId, id))
        )
          throw new DomainError(
            'KNOWLEDGE_TREE_CYCLE',
            '不能把子库移动到自身或自己的子目录下。',
            422,
          );
        await this.assertSpaceNameAvailable(
          tx,
          projectId,
          input.parentId,
          current.name,
          id,
        );
        await tx.query(
          'UPDATE app.knowledge_spaces SET parent_id=$3,position=$4,row_version=row_version+1 WHERE id=$1 AND project_id=$2',
          [id, projectId, input.parentId, input.position],
        );
        await audit(tx, actor, 'knowledge.space-moved', id, projectId, {
          previousParentId: current.parent_id,
          parentId: input.parentId,
        });
        return { space: spaceDto(await this.spaceRow(tx, id)) };
      },
      projectId,
    );
  }
  async archiveSpace(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = archiveKnowledgeSpaceInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.spaces.archive',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = (
          await tx.query<SpaceRow>(
            'SELECT * FROM app.knowledge_spaces WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',
            [id, projectId],
          )
        ).rows[0];
        if (!current) throw this.missingSpace();
        if (current.row_version !== input.rowVersion) stale();
        if (!current.archived_at)
          await tx.query(
            'UPDATE app.knowledge_spaces SET archived_at=clock_timestamp(),archived_by=$3,row_version=row_version+1 WHERE id=$1 AND project_id=$2',
            [id, projectId, actor.userId],
          );
        await audit(tx, actor, 'knowledge.space-archived', id, projectId);
        return { space: spaceDto(await this.spaceRow(tx, id)) };
      },
      projectId,
    );
  }
  async restoreSpace(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = archiveKnowledgeSpaceInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.spaces.restore',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = (
          await tx.query<SpaceRow>(
            'SELECT * FROM app.knowledge_spaces WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',
            [id, projectId],
          )
        ).rows[0];
        if (!current) throw this.missingSpace();
        if (current.row_version !== input.rowVersion) stale();
        if (current.parent_id)
          await this.spaceParentDepth(tx, projectId, current.parent_id);
        await this.assertSpaceNameAvailable(
          tx,
          projectId,
          current.parent_id,
          current.name,
          id,
        );
        if (current.archived_at)
          await tx.query(
            'UPDATE app.knowledge_spaces SET archived_at=NULL,archived_by=NULL,row_version=row_version+1 WHERE id=$1 AND project_id=$2',
            [id, projectId],
          );
        await audit(tx, actor, 'knowledge.space-restored', id, projectId);
        return { space: spaceDto(await this.spaceRow(tx, id)) };
      },
      projectId,
    );
  }
  async deleteSpace(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = deleteKnowledgeSpaceInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.spaces.delete-empty',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = (
          await tx.query<SpaceRow>(
            'SELECT * FROM app.knowledge_spaces WHERE id=$1 AND project_id=$2 AND deleted_at IS NULL FOR UPDATE',
            [id, projectId],
          )
        ).rows[0];
        if (!current) throw this.missingSpace();
        if (current.row_version !== input.rowVersion) stale();
        const impact = await this.spaceImpactInTransaction(tx, projectId, id);
        if (impact.scopeDigest !== input.scopeDigest)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '子库影响范围已变化，请重新读取后再删除。',
            409,
          );
        if (!impact.canDelete)
          throw new DomainError(
            'KNOWLEDGE_SPACE_NOT_EMPTY',
            '非空子库不能删除，请移动内容或归档整个子树。',
            409,
          );
        await tx.query(
          'UPDATE app.knowledge_spaces SET archived_at=NULL,archived_by=NULL,deleted_at=clock_timestamp(),deleted_by=$3,row_version=row_version+1 WHERE id=$1 AND project_id=$2',
          [id, projectId, actor.userId],
        );
        await audit(tx, actor, 'knowledge.space-deleted', id, projectId);
        return {
          space: spaceDto(await this.spaceRow(tx, id)),
          historyRetained: true as const,
        };
      },
      projectId,
    );
  }
  async index(actor: ActorContext, projectId: string, raw: unknown = {}) {
    const input = knowledgeIndexQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      if (input.spaceId) {
        const space = (
          await tx.query<SpacePathRow>(
            `${spacePathCte} SELECT * FROM visible_spaces WHERE id=$2`,
            [projectId, input.spaceId],
          )
        ).rows[0];
        if (!space || (!input.includeArchived && space.effective_archived))
          throw this.missingSpace();
      }
      const rows = await tx.query<EntryPathRow>(
        `${spacePathCte}
         SELECT e.*,r.content,v.path_ids,v.path_titles,v.effective_archived
         FROM app.knowledge_entries e
         JOIN app.knowledge_revisions r ON r.id=e.current_revision_id
         JOIN visible_spaces v ON v.id=e.space_id
         WHERE e.project_id=$1 AND ($2::uuid IS NULL OR e.space_id=$2)
         AND ($3 OR NOT e.deleted)
         AND ($4 OR (NOT v.effective_archived AND e.archived_at IS NULL))
         AND ($5::uuid IS NULL OR e.id>$5)
         AND ($6::text IS NULL OR $6=ANY(e.tags))
         AND ($7='' OR position(lower($7) in lower(e.title||' '||e.summary||' '||array_to_string(e.tags,' ')||' '||v.path_titles::text||' '||COALESCE(r.content->>'body','')))>0)
         ORDER BY e.id LIMIT $8`,
        [
          projectId,
          input.spaceId ?? null,
          input.includeDeleted,
          input.includeArchived,
          input.afterId ?? null,
          input.tag ?? null,
          input.query,
          input.limit + 1,
        ],
      );
      const entries = rows.rows.slice(0, input.limit).map((row) =>
        indexDto(
          {
            ...row,
            archived_at:
              row.effective_archived || row.archived_at !== null
                ? new Date()
                : null,
          },
          pathDto(row),
        ),
      );
      const hasMore = rows.rows.length > input.limit;
      return knowledgeIndexResponseSchema.parse({
        entries,
        nextCursor: hasMore ? (entries.at(-1)?.id ?? null) : null,
        hasMore,
        searchMethod: 'case-insensitive-substring',
      });
    });
  }
  async get(
    actor: ActorContext,
    projectId: string,
    id: string,
    revisionId?: string,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const row = await entryRow(tx, projectId, id);
      if (row.deleted)
        throw new DomainError(
          'NOT_FOUND',
          '知识条目当前已显式删除；历史和恢复使用专门入口。',
          404,
        );
      return knowledgeEntryResponseSchema.parse({
        entry: await this.entryIndex(tx, row),
        revision: await revisionDto(
          tx,
          projectId,
          id,
          revisionId ?? row.current_revision_id,
        ),
      });
    });
  }
  async historicalRevision(
    actor: ActorContext,
    projectId: string,
    id: string,
    revisionId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const row = await entryRow(tx, projectId, id);
      return knowledgeEntryResponseSchema.parse({
        entry: await this.entryIndex(tx, row),
        revision: await revisionDto(tx, projectId, id, revisionId),
      });
    });
  }
  async reference(actor: ActorContext, id: string, revisionId?: string) {
    idSchema.parse(id);
    const location = await this.db.transaction(async (tx) => {
      await currentUser(tx, actor);
      return (
        await tx.query<{ project_id: string }>(
          'SELECT project_id FROM app.knowledge_entries WHERE id=$1',
          [id],
        )
      ).rows[0];
    });
    if (!location)
      throw new DomainError('NOT_FOUND', '知识来源当前不可访问。', 404);
    return this.get(actor, location.project_id, id, revisionId);
  }
  async history(actor: ActorContext, projectId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const row = await entryRow(tx, projectId, id);
      const history = await tx.query<{
        id: string;
        revision_no: number;
        content: { title: string; summary: string };
        content_digest: string;
        deleted: boolean;
        restored_from_revision_id: string | null;
        created_by: string;
        created_at: Date;
      }>(
        'SELECT * FROM app.knowledge_revisions WHERE project_id=$1 AND entry_id=$2 ORDER BY revision_no DESC',
        [projectId, id],
      );
      return {
        entry: await this.entryIndex(tx, row),
        revisions: history.rows.map((revision) => ({
          id: revision.id,
          revisionNo: revision.revision_no,
          title: revision.content.title,
          summary: revision.content.summary,
          contentDigest: revision.content_digest,
          deleted: revision.deleted,
          restoredFromRevisionId: revision.restored_from_revision_id,
          createdBy: revision.created_by,
          createdAt: revision.created_at.toISOString(),
        })),
      };
    });
  }
  async create(actor: ActorContext, projectId: string, raw: unknown) {
    const input = createKnowledgeEntryInputSchema.parse(raw);
    const content = parseContent(input.content);
    return this.operations.execute(
      actor,
      'knowledge.create',
      input.commandId,
      { projectId, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'knowledge.write');
      },
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        await this.assertEditableSpace(tx, projectId, input.spaceId);
        const row = await appendRevision(
          tx,
          actor,
          projectId,
          input.spaceId,
          content,
        );
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            row.id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  async revise(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = reviseKnowledgeEntryInputSchema.parse(raw);
    const content = parseContent(input.content);
    return this.operations.execute(
      actor,
      'knowledge.revise',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'knowledge.write');
      },
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '已删除知识须明确恢复，不能用普通保存复活。',
            422,
          );
        await this.assertEditableSpace(tx, projectId, current.space_id);
        if (
          current.current_revision_id !== input.baseRevisionId ||
          current.row_version !== input.rowVersion
        )
          stale();
        const targetSpaceId = input.spaceId ?? current.space_id;
        await this.assertEditableSpace(tx, projectId, targetSpaceId);
        const row = await appendRevision(
          tx,
          actor,
          projectId,
          targetSpaceId,
          content,
          { current },
        );
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  async remove(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = deleteKnowledgeEntryInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.explicit-delete',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'knowledge.write');
      },
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.archived_at)
          throw new DomainError(
            'KNOWLEDGE_ENTRY_ARCHIVED',
            '已归档知识先恢复后再删除。',
            409,
          );
        if (
          current.current_revision_id !== input.baseRevisionId ||
          current.row_version !== input.rowVersion
        )
          stale();
        const row = await appendRevision(
          tx,
          actor,
          projectId,
          current.space_id,
          parseStoredContent(current.content),
          { current, deleted: true },
        );
        return {
          entry: await this.entryIndex(tx, row),
          historyRetained: true,
        };
      },
      projectId,
    );
  }
  async moveEntry(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = moveKnowledgeEntryInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.move',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '已删除知识不能移动。',
            422,
          );
        if (current.archived_at)
          throw new DomainError(
            'KNOWLEDGE_ENTRY_ARCHIVED',
            '已归档知识先恢复后再移动。',
            409,
          );
        if (current.row_version !== input.rowVersion) stale();
        await this.assertEditableSpace(tx, projectId, input.spaceId);
        await tx.query(
          `UPDATE app.knowledge_entries
           SET space_id=$3,row_version=row_version+1,updated_at=clock_timestamp()
           WHERE id=$1 AND project_id=$2`,
          [id, projectId, input.spaceId],
        );
        await audit(tx, actor, 'knowledge.moved', id, projectId, {
          previousSpaceId: current.space_id,
          spaceId: input.spaceId,
        });
        const row = await entryRow(tx, projectId, id);
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  async archiveEntry(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = archiveKnowledgeEntryInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.archive',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '已删除知识不能归档。',
            422,
          );
        if (current.row_version !== input.rowVersion) stale();
        if (!current.archived_at)
          await tx.query(
            `UPDATE app.knowledge_entries
             SET archived_at=clock_timestamp(),archived_by=$3,row_version=row_version+1
             WHERE id=$1 AND project_id=$2`,
            [id, projectId, actor.userId],
          );
        await audit(tx, actor, 'knowledge.archived', id, projectId);
        const row = await entryRow(tx, projectId, id);
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  async restoreEntry(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = archiveKnowledgeEntryInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.restore-entry',
      input.commandId,
      { projectId, id, ...input },
      (tx) =>
        requireProject(tx, actor, projectId, 'knowledge.write').then(
          () => undefined,
        ),
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '已删除知识不能用归档恢复复活。',
            422,
          );
        if (current.row_version !== input.rowVersion) stale();
        await this.assertEditableSpace(tx, projectId, current.space_id);
        if (current.archived_at)
          await tx.query(
            `UPDATE app.knowledge_entries
             SET archived_at=NULL,archived_by=NULL,row_version=row_version+1
             WHERE id=$1 AND project_id=$2`,
            [id, projectId],
          );
        await audit(tx, actor, 'knowledge.restored-entry', id, projectId);
        const row = await entryRow(tx, projectId, id);
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  async restorePreview(
    actor: ActorContext,
    projectId: string,
    id: string,
    sourceRevisionId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'knowledge.write');
      const row = await entryRow(tx, projectId, id);
      const source = await revisionDto(tx, projectId, id, sourceRevisionId);
      if (source.id === row.current_revision_id && !source.deleted)
        throw new DomainError(
          'PRECONDITIONS_MISSING',
          '所选修订已是当前版本。',
          422,
        );
      return {
        current: await this.entryIndex(tx, row),
        source,
        effect:
          '将选定旧内容恢复为新的当前修订；保留后来历史，当前正文被新修订替代。',
      };
    });
  }
  async restore(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = restoreKnowledgeInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'knowledge.restore',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'knowledge.write');
      },
      async (tx) => {
        await this.lockKnowledgeProject(tx, projectId);
        const current = await entryRow(tx, projectId, id, true);
        if (current.archived_at)
          throw new DomainError(
            'KNOWLEDGE_ENTRY_ARCHIVED',
            '已归档知识先恢复后再恢复正文版本。',
            409,
          );
        if (
          current.current_revision_id !== input.baseRevisionId ||
          current.row_version !== input.rowVersion
        )
          stale();
        const source = await revisionDto(
          tx,
          projectId,
          id,
          input.sourceRevisionId,
        );
        if (source.id === current.current_revision_id && !source.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '所选修订已是当前版本。',
            422,
          );
        if (source.deleted)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '请选择包含实际正文的历史修订，不能将删除标记当作恢复内容。',
            422,
          );
        const row = await appendRevision(
          tx,
          actor,
          projectId,
          current.space_id,
          parseContent(source.content),
          { current, force: true, restoredFromRevisionId: source.id },
        );
        return knowledgeEntryResponseSchema.parse({
          entry: await this.entryIndex(tx, row),
          revision: await revisionDto(
            tx,
            projectId,
            id,
            row.current_revision_id,
          ),
        });
      },
      projectId,
    );
  }
  private missingSpace() {
    return new DomainError('NOT_FOUND', '此项目内没有该知识子库。', 404);
  }

  private async spaceRow(tx: SqlExecutor, id: string) {
    const row = (
      await tx.query<SpaceRow>(
        'SELECT * FROM app.knowledge_spaces WHERE id=$1',
        [id],
      )
    ).rows[0];
    if (!row) throw this.missingSpace();
    return row;
  }

  private async lockKnowledgeProject(tx: SqlExecutor, projectId: string) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `knowledge:${projectId}`,
    ]);
    if (
      !(
        await tx.query(
          'SELECT id FROM app.projects WHERE id=$1 AND active AND deleted_at IS NULL',
          [projectId],
        )
      ).rowCount
    )
      throw new DomainError('NOT_FOUND', '项目不存在。', 404);
  }

  private async pathForSpace(
    tx: SqlExecutor,
    projectId: string,
    spaceId: string,
  ): Promise<SpacePathRow> {
    const row = (
      await tx.query<SpacePathRow>(
        `${spacePathCte} SELECT * FROM visible_spaces WHERE id=$2`,
        [projectId, spaceId],
      )
    ).rows[0];
    if (!row) throw this.missingSpace();
    return row;
  }

  private async entryIndex(tx: SqlExecutor, row: EntryRow) {
    const path = await this.pathForSpace(tx, row.project_id, row.space_id);
    return indexDto(
      {
        ...row,
        archived_at:
          path.effective_archived || row.archived_at !== null
            ? (row.archived_at ?? new Date())
            : null,
      },
      pathDto(path),
    );
  }

  private async spaceParentDepth(
    tx: SqlExecutor,
    projectId: string,
    parentId: string | null,
  ) {
    if (!parentId) return 0;
    const parent = await this.pathForSpace(tx, projectId, parentId);
    if (parent.effective_archived || parent.deleted_at)
      throw new DomainError(
        'KNOWLEDGE_SPACE_ARCHIVED',
        '目标父目录已归档，不能接收内容。',
        409,
      );
    return parent.depth;
  }

  private async spaceSubtreeHeight(
    tx: SqlExecutor,
    projectId: string,
    id: string,
  ) {
    const depth =
      (
        await tx.query<{ depth: number }>(
          `WITH RECURSIVE descendants AS (
            SELECT id,0 depth FROM app.knowledge_spaces
            WHERE id=$2 AND project_id=$1 AND deleted_at IS NULL
            UNION ALL
            SELECT child.id,parent.depth+1
            FROM app.knowledge_spaces child
            JOIN descendants parent ON child.parent_id=parent.id
            WHERE child.project_id=$1 AND child.deleted_at IS NULL
          )
          SELECT coalesce(max(depth),0)::integer depth FROM descendants`,
          [projectId, id],
        )
      ).rows[0]?.depth ?? 0;
    return depth + 1;
  }

  private async isSpaceDescendant(
    tx: SqlExecutor,
    projectId: string,
    candidateId: string,
    ancestorId: string,
  ) {
    const path = await this.pathForSpace(tx, projectId, candidateId);
    return path.path_ids.includes(ancestorId);
  }

  private async assertSpaceNameAvailable(
    tx: SqlExecutor,
    projectId: string,
    parentId: string | null,
    name: string,
    exceptId?: string,
  ) {
    if (
      (
        await tx.query(
          `SELECT 1 FROM app.knowledge_spaces
           WHERE project_id=$1
             AND coalesce(parent_id,'00000000-0000-0000-0000-000000000000'::uuid)=coalesce($2::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
             AND lower(btrim(name))=lower(btrim($3))
             AND deleted_at IS NULL AND archived_at IS NULL
             AND ($4::uuid IS NULL OR id<>$4)
           FOR SHARE`,
          [projectId, parentId, name, exceptId ?? null],
        )
      ).rowCount
    )
      throw new DomainError(
        'KNOWLEDGE_SPACE_NAME_CONFLICT',
        '同一目录下已有同名子库，请使用其他名称。',
        409,
      );
  }

  private async assertEditableSpace(
    tx: SqlExecutor,
    projectId: string,
    spaceId: string,
  ) {
    const space = await this.pathForSpace(tx, projectId, spaceId);
    if (space.effective_archived)
      throw new DomainError(
        'KNOWLEDGE_SPACE_ARCHIVED',
        '已归档子库只读，请先恢复后再写入内容。',
        409,
      );
    return space;
  }

  private async spaceImpactInTransaction(
    tx: SqlExecutor,
    projectId: string,
    id: string,
  ) {
    const spaces = (
      await tx.query<SpacePathRow>(
        `WITH RECURSIVE subtree AS (
          SELECT space.*,0 depth,ARRAY[space.id]::uuid[] path_ids,
            ARRAY[space.name]::text[] path_titles,
            (space.archived_at IS NOT NULL) effective_archived
          FROM app.knowledge_spaces space
          WHERE space.project_id=$1 AND space.id=$2 AND space.deleted_at IS NULL
          UNION ALL
          SELECT child.*,parent.depth+1,parent.path_ids||child.id,
            parent.path_titles||child.name,
            parent.effective_archived OR child.archived_at IS NOT NULL
          FROM app.knowledge_spaces child
          JOIN subtree parent ON child.parent_id=parent.id
          WHERE child.project_id=$1
        )
        SELECT * FROM subtree ORDER BY path_ids,id`,
        [projectId, id],
      )
    ).rows;
    const space = spaces.find((row) => row.id === id);
    if (!space) throw this.missingSpace();
    const descendants = spaces.filter((row) => row.id !== id);
    const ids = [id, ...descendants.map((row) => row.id)];
    const entryCounts = (
      await tx.query<{ total: number; deleted: number }>(
        `SELECT count(*)::integer total,
            count(*) FILTER (WHERE deleted)::integer deleted
           FROM app.knowledge_entries
           WHERE project_id=$1 AND space_id=ANY($2::uuid[])`,
        [projectId, ids],
      )
    ).rows[0] ?? { total: 0, deleted: 0 };
    const comparisonCount =
      (
        await tx.query<{ count: number }>(
          'SELECT count(*)::integer count FROM app.knowledge_comparisons WHERE project_id=$1 AND space_id=ANY($2::uuid[])',
          [projectId, ids],
        )
      ).rows[0]?.count ?? 0;
    const selectionCount =
      (
        await tx.query<{ count: number }>(
          `SELECT count(*)::integer count
           FROM app.knowledge_selections selection
           JOIN app.knowledge_comparisons comparison ON comparison.id=selection.comparison_id
           WHERE comparison.project_id=$1 AND comparison.space_id=ANY($2::uuid[])`,
          [projectId, ids],
        )
      ).rows[0]?.count ?? 0;
    const blockers = [];
    if (descendants.length)
      blockers.push(`仍有 ${descendants.length} 个子目录`);
    if (entryCounts.total) blockers.push(`仍有 ${entryCounts.total} 条知识`);
    if (comparisonCount) blockers.push(`仍有 ${comparisonCount} 次知识比较`);
    if (selectionCount) blockers.push(`仍有 ${selectionCount} 条选择回执`);
    const counts = {
      childSpaceCount: descendants.length,
      entryCount: entryCounts.total,
      deletedEntryCount: entryCounts.deleted,
      comparisonCount,
      selectionCount,
    };
    return knowledgeSpaceImpactSchema.parse({
      scopeDigest: digest({
        projectId,
        spaceId: id,
        rowVersion: space.row_version,
        ...counts,
      }),
      space: spaceDto(space),
      ...counts,
      canArchive: !space.effective_archived,
      canDelete: blockers.length === 0,
      blockers,
    });
  }

  async exportReference(actor: ActorContext, projectId: string, raw: unknown) {
    const input = knowledgeExportInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const selection = [];
      for (const id of input.entryIds) {
        const row = await entryRow(tx, projectId, id);
        if (row.deleted)
          throw new DomainError('NOT_FOUND', '导出包含已删除条目。', 404);
        selection.push({ entryId: id, revisionId: row.current_revision_id });
      }
      const path =
        actor.entrypoint === 'official-mcp'
          ? `/api/v1/mcp/knowledge-exports/${projectId}`
          : `/api/v1/projects/${projectId}/knowledge/export`;
      return {
        projectId,
        selection,
        downloadPath: `${path}?selection=${encodeURIComponent(JSON.stringify(selection))}`,
        requiresCurrentAuthorization: true,
      };
    });
  }
  async export(actor: ActorContext, projectId: string, raw: unknown) {
    const selection = knowledgeExportSelectionSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const entries = [];
      for (const selected of selection) {
        const row = await entryRow(tx, projectId, selected.entryId);
        if (row.deleted)
          throw new DomainError('NOT_FOUND', '导出来源当前已删除。', 404);
        entries.push({
          entryId: row.id,
          spaceId: row.space_id,
          revision: await revisionDto(
            tx,
            projectId,
            selected.entryId,
            selected.revisionId,
          ),
        });
      }
      return {
        schemaVersion: 'ath.knowledge-export.v1',
        projectId,
        capturedAt: new Date().toISOString(),
        entries,
      };
    });
  }
}
