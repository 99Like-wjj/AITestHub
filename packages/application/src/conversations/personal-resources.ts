import type { ActorContext } from '../../../contracts/src/identity.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { DomainError } from '../errors.js';
import { personalActor, requirementTarget } from './common.js';

export interface PersonalResourceFilters {
  projectId?: string | undefined;
  requirementId?: string | undefined;
  unassigned?: boolean | undefined;
  query?: string | undefined;
}

type ResourceFilterParameters = readonly [
  ownerId: string,
  projectId: string | null,
  requirementId: string | null,
  unassigned: boolean,
  query: string,
];

export async function personalResourceFilterParameters(
  tx: SqlExecutor,
  actor: ActorContext,
  filters: PersonalResourceFilters,
): Promise<ResourceFilterParameters> {
  if (
    (filters.requirementId && !filters.projectId) ||
    (filters.unassigned && filters.projectId)
  )
    throw new DomainError(
      'VALIDATION_ERROR',
      '资源范围需明确选择需求或个人无项目范围。',
      400,
    );
  await personalActor(tx, actor);
  if (filters.projectId)
    await requireProject(tx, actor, filters.projectId, 'project.read');
  if (filters.projectId && filters.requirementId)
    await requirementTarget(
      tx,
      actor,
      filters.projectId,
      filters.requirementId,
    );
  return [
    actor.userId,
    filters.projectId ?? null,
    filters.requirementId ?? null,
    filters.unassigned ?? false,
    filters.query ?? '',
  ];
}

const personalResourceFilter = `
  WHERE f.owner_user_id=$1 AND f.owner_scope='personal' AND f.deleted_at IS NULL
    AND ($2::uuid IS NULL OR EXISTS(
      SELECT 1 FROM app.resource_references x JOIN app.ai_conversations v ON v.id=x.reference_id
      WHERE x.resource_id=f.id AND x.reference_type='conversation' AND v.owner_id=$1
        AND v.deleted_at IS NULL AND v.project_id=$2 AND ($3::uuid IS NULL OR v.requirement_id=$3)))
    AND (NOT $4 OR NOT EXISTS(
      SELECT 1 FROM app.resource_references x JOIN app.ai_conversations v ON v.id=x.reference_id
      WHERE x.resource_id=f.id AND x.reference_type='conversation' AND v.owner_id=$1
        AND v.deleted_at IS NULL AND v.project_id IS NOT NULL)
      OR EXISTS(
      SELECT 1 FROM app.resource_references x JOIN app.ai_conversations v ON v.id=x.reference_id
      WHERE x.resource_id=f.id AND x.reference_type='conversation' AND v.owner_id=$1
        AND v.deleted_at IS NULL AND v.project_id IS NULL))
    AND ($5='' OR position(lower($5) in lower(f.original_name))>0)`;

export async function countPersonalResources(
  tx: SqlExecutor,
  filters: ResourceFilterParameters,
) {
  const { rows } = await tx.query<{ total: string }>(
    `SELECT count(*)::text total FROM app.file_resources f ${personalResourceFilter}`,
    filters,
  );
  return Number(rows[0]?.total ?? '0');
}

export async function readPersonalResources(
  tx: SqlExecutor,
  filters: ResourceFilterParameters,
  paging:
    | { limit: number; offset: number }
    | { limit: number; cursor?: string | undefined },
) {
  const [ownerId] = filters;
  const cursor = 'cursor' in paging ? paging.cursor : undefined;
  const cursorTime = cursor
    ? (
        await tx.query<{ created_at: string }>(
          `SELECT created_at::text FROM app.file_resources
           WHERE id=$1 AND owner_user_id=$2 AND owner_scope='personal' AND deleted_at IS NULL`,
          [cursor, ownerId],
        )
      ).rows[0]?.created_at
    : undefined;
  if (cursor && !cursorTime)
    throw new DomainError('NOT_FOUND', '资源分页位置不可访问。', 404);

  const { rows } = await tx.query<{
    id: string;
    original_name: string;
    media_type: string;
    declared_bytes: string;
    declared_sha256: string;
    status: string;
    created_at: Date;
    verified_at: Date | null;
    reference_count: string;
    conversation_ids: string[];
    requirement_ids: string[];
    project_ids: string[];
  }>(
    `WITH selected AS (
       SELECT f.* FROM app.file_resources f ${personalResourceFilter}
         AND ($6::timestamptz IS NULL OR (f.created_at,f.id)<($6,$7::uuid))
       ORDER BY f.created_at DESC,f.id DESC LIMIT $8 OFFSET $9
     )
     SELECT f.id,f.original_name,f.media_type,f.declared_bytes::text,f.declared_sha256,f.status,f.created_at,f.verified_at,
       (SELECT count(*)::text FROM app.resource_references r WHERE r.resource_id=f.id) reference_count,
       links.conversation_ids,links.requirement_ids,links.project_ids
     FROM selected f
     CROSS JOIN LATERAL (
       SELECT COALESCE(array_agg(DISTINCT c.id) FILTER(WHERE c.id IS NOT NULL),'{}'::uuid[]) conversation_ids,
         COALESCE(array_agg(DISTINCT c.requirement_id) FILTER(WHERE c.requirement_id IS NOT NULL),'{}'::uuid[]) requirement_ids,
         COALESCE(array_agg(DISTINCT c.project_id) FILTER(WHERE c.project_id IS NOT NULL),'{}'::uuid[]) project_ids
       FROM app.resource_references r
       JOIN app.ai_conversations c ON c.id=r.reference_id AND c.owner_id=$1 AND c.deleted_at IS NULL
         AND (c.project_id IS NULL OR EXISTS(
           SELECT 1 FROM app.project_members m JOIN app.projects p ON p.id=m.project_id
           WHERE m.user_id=$1 AND m.project_id=c.project_id AND m.active AND p.active))
       WHERE r.resource_id=f.id AND r.reference_type='conversation'
     ) links
     ORDER BY f.created_at DESC,f.id DESC`,
    [
      ...filters,
      cursorTime ?? null,
      cursor ?? null,
      paging.limit,
      'offset' in paging ? paging.offset : 0,
    ],
  );
  return rows.map((file) => ({
    id: file.id,
    originalName: file.original_name,
    mediaType: file.media_type,
    bytes: file.declared_bytes,
    sha256: file.declared_sha256,
    status: file.status,
    createdAt: file.created_at.toISOString(),
    verifiedAt: file.verified_at?.toISOString() ?? null,
    referenceCount: file.reference_count,
    conversationIds: file.conversation_ids,
    requirementIds: file.requirement_ids,
    projectIds: file.project_ids,
    textExtractionSupported: [
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/json',
      'text/html',
    ].includes(file.media_type),
  }));
}
