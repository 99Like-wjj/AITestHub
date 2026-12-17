import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  automationPageQuerySchema,
  automationDirectoryQuerySchema,
  automationContextQuerySchema,
  automationPageSchema,
  automationDirectorySchema,
} from '../../../contracts/src/api-library-query.js';
import type { QueryResultRow } from 'pg';
import {
  apiAutomationArchiveInputSchema,
  apiAutomationCreateCaseInputSchema,
  apiAutomationCreateScenarioInputSchema,
  apiAutomationGetInputSchema,
  apiAutomationListInputSchema,
  apiAutomationListSchema,
  apiAutomationReviseCaseInputSchema,
  apiAutomationReviseScenarioInputSchema,
  apiAutomationRevisionsInputSchema,
  apiAutomationRevisionsSchema,
  apiProjectAssetSchema,
  apiProjectCaseSchema,
  apiProjectScenarioContentSchema,
  type ApiProjectAsset,
  type ApiProjectScenarioContent,
} from '../../../contracts/src/api-automation.js';
import {
  apiCaseContentSchema,
  apiFlowNodes,
  type ApiCaseContent,
  type ApiFlowNode,
} from '../../../contracts/src/domain.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { requireProject, requireProjectDraftWrite } from '../access/policy.js';
import { requireApiInterfaceRevision } from '../api-catalog/service.js';
import { requireValidStageSettings } from '../api-execution/stage-actions.js';
import { requireApiSharedScriptRevision } from '../api-execution/shared-scripts.js';
import { getApprovedApiDatabaseRead } from '../api-execution/database-reads.js';
import { DomainError, stale } from '../errors.js';
import { audit } from '../events.js';
import { OperationService } from '../operations/service.js';
import { recordBusinessActivity } from '../requirements/service.js';
import {
  lockRequirementForTestAsset,
  requirementBasisJoins,
  requirementBasisProjection,
  requirementOwnerOfVersion,
} from '../requirements/material-lock.js';
import { assertSafeModelInput } from '../security/model-input.js';
import {
  assetModuleProjection,
  attachScenarioModule,
  detachScenarioModule,
  lockDirectory,
  readDirectory,
} from './directory.js';

type ApiProjectTarget = ApiProjectAsset['targetType'];
type ApiProjectContent = ApiProjectScenarioContent | ApiCaseContent;
type BaseRevision = { baseRevisionId: string; rowVersion: number };

interface ApiProjectAssetRow extends QueryResultRow {
  id: string;
  project_id: string;
  target_type: ApiProjectTarget;
  parent_id: string | null;
  effective_requirement_id: string | null;
  directory_module: unknown;
  requirement_basis: unknown;
  revision_id: string;
  revision_no: number;
  revision_created_at: Date;
  row_version: number;
  removed_at: Date | null;
  content: unknown;
}

const effectiveRequirementVersion = `CASE WHEN a.target_type='scenario' THEN r.requirement_version_id
  ELSE parent.requirement_version_id END`;
const selectAsset = `SELECT a.id,a.project_id,a.target_type,a.parent_id,a.row_version,a.removed_at,
  r.id revision_id,r.revision_no,r.created_at revision_created_at,r.content,
  ${effectiveRequirementVersion} effective_requirement_id,${assetModuleProjection} directory_module,${requirementBasisProjection}
  FROM app.test_assets a
  JOIN app.asset_revisions r ON r.asset_id=a.id AND r.project_id=a.project_id AND r.kind='API'
  LEFT JOIN app.test_assets parent ON parent.id=a.parent_id AND parent.project_id=a.project_id
  LEFT JOIN app.asset_directories directory ON directory.project_id=a.project_id AND directory.kind='API'
    AND directory.requirement_version_id=${effectiveRequirementVersion}
  ${requirementBasisJoins('a.project_id', `COALESCE(r.basis_requirement_version_id,${effectiveRequirementVersion})`)}
  WHERE a.project_id=$1 AND a.kind='API' AND a.set_id IS NULL`;

function apiProjectAssetDto(row: ApiProjectAssetRow): ApiProjectAsset {
  const content =
    row.target_type === 'scenario'
      ? apiProjectScenarioContentSchema.parse(row.content)
      : apiCaseContentSchema.parse(row.content);
  return apiProjectAssetSchema.parse({
    id: row.id,
    projectId: row.project_id,
    kind: 'API',
    targetType: row.target_type,
    parentId: row.parent_id,
    requirementVersionId: row.effective_requirement_id,
    ...(row.requirement_basis
      ? { requirementBasis: row.requirement_basis }
      : {}),
    title: content.title,
    ...(row.directory_module ? { module: row.directory_module } : {}),
    revisionId: row.revision_id,
    revisionNo: row.revision_no,
    rowVersion: row.row_version,
    removedAt: row.removed_at?.toISOString() ?? null,
    content,
  });
}

export async function getApiProjectAsset(
  tx: SqlExecutor,
  projectId: string,
  assetId: string,
  options: {
    revisionId?: string | undefined;
    includeArchived?: boolean;
    lock?: boolean;
  } = {},
): Promise<ApiProjectAsset> {
  const row = (
    await tx.query<ApiProjectAssetRow>(
      `${selectAsset} AND a.id=$2 AND r.id=COALESCE($3::uuid,a.current_revision_id)
      AND ($4 OR a.removed_at IS NULL)${options.lock ? ' FOR UPDATE OF a' : ''}`,
      [
        projectId,
        assetId,
        options.revisionId ?? null,
        options.includeArchived ?? false,
      ],
    )
  ).rows[0];
  if (!row)
    throw new DomainError('NOT_FOUND', '当前项目没有该接口资产或修订。', 404);
  return apiProjectAssetDto(row);
}

function checkScenario(
  asset: ApiProjectAsset,
): asserts asset is Extract<ApiProjectAsset, { targetType: 'scenario' }> {
  if (asset.targetType !== 'scenario')
    throw new DomainError('NOT_FOUND', '当前项目没有该接口场景。', 404);
}

export async function getApiProjectCase(
  tx: SqlExecutor,
  projectId: string,
  assetId: string,
  options?: {
    revisionId?: string | undefined;
    includeArchived?: boolean;
    lock?: boolean;
  },
) {
  const asset = await getApiProjectAsset(tx, projectId, assetId, options);
  if (asset.targetType !== 'case')
    throw new DomainError('NOT_FOUND', '当前项目没有该接口用例。', 404);
  return asset;
}

function guardContent(content: ApiProjectContent) {
  try {
    assertSafeModelInput(content);
  } catch {
    throw new DomainError(
      'VALIDATION_ERROR',
      '接口草稿含疑似明文凭据，请使用配置引用。',
      400,
    );
  }
}

export function assertSingleApiCase(content: ApiCaseContent) {
  if (
    content.scenarioId === null &&
    (content.flow.length !== 1 ||
      content.flow[0]?.type !== 'request' ||
      content.preparations?.length)
  ) {
    throw new DomainError(
      'VALIDATION_ERROR',
      '单接口用例须包含一条请求。多步骤编排请使用场景用例。',
      400,
    );
  }
}

export function assertAuthoredApiCase(content: ApiCaseContent) {
  assertSingleApiCase(content);
  if (
    apiFlowNodes(content.flow).some(
      (node) =>
        node.stageSource ||
        (node.type === 'group' && node.sourceCase) ||
        (node.type === 'script' && node.sharedScriptSource),
    )
  )
    throw new DomainError(
      'VALIDATION_ERROR',
      '请使用固定用例引用和前后置配置，由服务生成只读来源快照。',
      400,
    );
}

export async function validateApiCaseSources(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  content: ApiCaseContent,
  ownId?: string,
): Promise<void> {
  let nodesChecked = 0;
  const check = async (
    owner: string,
    authored: ApiCaseContent,
    chain: readonly string[],
  ): Promise<void> => {
    if (chain.length > 8)
      throw new DomainError('VALIDATION_ERROR', '固定用例引用最多八层。', 400);
    const steps = apiFlowNodes(authored.flow);
    nodesChecked += steps.length;
    if (nodesChecked > 200)
      throw new DomainError(
        'VALIDATION_ERROR',
        '固定用例引用展开后最多二百个节点。',
        400,
      );
    await validateInterfaceSources(tx, actor, owner, authored);
    if (authored.stageSettings)
      await requireValidStageSettings(tx, owner, authored.stageSettings);
    for (const step of authored.steps)
      if (step.stageSettings)
        await requireValidStageSettings(tx, owner, step.stageSettings);
    await getApiFlowReadConnectionIds(tx, owner, steps);
    for (const node of steps) {
      if (node.type === 'sharedScript')
        await requireApiSharedScriptRevision(tx, owner, node);
      if (node.type !== 'case') continue;
      if (chain.includes(node.caseId))
        throw new DomainError(
          'VALIDATION_ERROR',
          '固定用例引用构成循环。',
          400,
        );
      if (node.projectId !== owner)
        await requireProject(tx, actor, node.projectId, 'project.read');
      const child = await getApiProjectCase(tx, node.projectId, node.caseId, {
        revisionId: node.revisionId,
      });
      await check(node.projectId, child.content, [...chain, child.id]);
    }
  };
  await check(projectId, content, ownId ? [ownId] : []);
}

/** Freeze only connections used by project-approved observational queries. */
export async function getApiFlowReadConnectionIds(
  tx: SqlExecutor,
  projectId: string,
  nodes: readonly ApiFlowNode[],
): Promise<string[]> {
  const connections = new Set<string>();
  for (const node of nodes) {
    if (node.type !== 'databaseRead') continue;
    const { definition } = await getApprovedApiDatabaseRead(
      tx,
      projectId,
      node.queryId,
    );
    const provided = new Set(Object.keys(node.parameters));
    const expected = new Set(
      definition.filters.map(({ parameter }) => parameter),
    );
    if (
      provided.size !== expected.size ||
      [...provided].some((key) => !expected.has(key))
    )
      throw new DomainError(
        'VALIDATION_ERROR',
        '数据库观察参数与已登记查询不一致。',
        400,
      );
    connections.add(definition.connectionId);
  }
  return [...connections];
}

export async function validateInterfaceSources(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  content: ApiCaseContent,
): Promise<void> {
  for (const { source } of content.steps) {
    if (!source) continue;
    if (source.projectId !== projectId)
      await requireProject(tx, actor, source.projectId, 'project.read');
    await requireApiInterfaceRevision(
      tx,
      source.projectId,
      source.interfaceId,
      source.revisionId,
    );
  }
}

async function insertRevision(
  tx: SqlExecutor,
  actor: ActorContext,
  asset: {
    id: string;
    projectId: string;
    targetType: ApiProjectTarget;
    revisionId: string;
    revisionNo: number;
    requirementVersionId: string | null;
    basisRequirementVersionId: string | null;
    content: ApiProjectContent;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.asset_revisions(id,asset_id,project_id,kind,requirement_version_id,set_id,target_type,revision_no,content,created_by,basis_requirement_version_id)
     VALUES($1,$2,$3,'API',$4,NULL,$5,$6,$7,$8,$9)`,
    [
      asset.revisionId,
      asset.id,
      asset.projectId,
      asset.requirementVersionId,
      asset.targetType,
      asset.revisionNo,
      JSON.stringify(asset.content),
      actor.userId,
      asset.basisRequirementVersionId,
    ],
  );
}

export async function reviseApiProjectCase(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  assetId: string,
  base: BaseRevision,
  content: ApiCaseContent,
  basisRequirementVersionId?: string,
) {
  const current = await getApiProjectCase(tx, projectId, assetId, {
    lock: true,
  });
  if (
    current.revisionId !== base.baseRevisionId ||
    current.rowVersion !== base.rowVersion
  )
    stale();
  if (content.scenarioId !== current.parentId)
    throw new DomainError(
      'VALIDATION_ERROR',
      '修订用例时其类型和场景位置必须保持一致。',
      400,
    );
  guardContent(content);
  assertAuthoredApiCase(content);
  await validateApiCaseSources(tx, actor, projectId, content, assetId);
  const parent = current.parentId
    ? await getApiProjectAsset(tx, projectId, current.parentId, { lock: true })
    : null;
  const currentOwner = parent?.requirementVersionId
    ? await requirementOwnerOfVersion(
        tx,
        projectId,
        parent.requirementVersionId,
      )
    : null;
  const priorBasis = current.requirementBasis;
  const inheritedBasis =
    priorBasis?.requirementId === currentOwner
      ? priorBasis.basisVersionId
      : undefined;
  const basis = currentOwner
    ? await lockRequirementForTestAsset(tx, projectId, actor.userId, {
        requirementId: currentOwner,
        basisVersionId: basisRequirementVersionId ?? inheritedBasis,
        allowArchived: true,
      })
    : null;
  if (basisRequirementVersionId && !basis)
    throw new DomainError(
      'VALIDATION_ERROR',
      '独立接口用例没有需求资料依据。',
      400,
    );
  const changed = await storeRevision(
    tx,
    actor,
    current,
    content,
    null,
    basis?.basisVersionId ?? current.requirementBasis?.basisVersionId ?? null,
  );
  if (changed.targetType !== 'case')
    throw new Error('接口用例修订类型与所属资产不一致。');
  return changed;
}

async function storeRevision(
  tx: SqlExecutor,
  actor: ActorContext,
  current: ApiProjectAsset,
  content: ApiProjectContent,
  requirementVersionId: string | null,
  basisRequirementVersionId: string | null,
) {
  const revisionId = randomUUID();
  const revisionNo = current.revisionNo + 1;
  await insertRevision(tx, actor, {
    ...current,
    revisionId,
    revisionNo,
    requirementVersionId,
    basisRequirementVersionId,
    content,
  });
  await tx.query(
    `UPDATE app.test_assets SET current_revision_id=$2,revision_no=$3,requirement_version_id=$4,
      row_version=row_version+1,review_state='pending',updated_at=clock_timestamp()
      WHERE id=$1`,
    [current.id, revisionId, revisionNo, requirementVersionId],
  );
  await audit(
    tx,
    actor,
    'assets.api-automation.revised',
    current.id,
    current.projectId,
    {
      revisionId,
      previousRevisionId: current.revisionId,
      requirementVersionId,
    },
  );
  return getApiProjectAsset(tx, current.projectId, current.id);
}

const caseRelations = ` FROM app.test_assets a JOIN app.asset_revisions r
  ON r.asset_id=a.id AND r.project_id=a.project_id AND r.id=a.current_revision_id
  LEFT JOIN app.test_assets parent ON parent.id=a.parent_id AND parent.project_id=a.project_id
  LEFT JOIN app.asset_revisions sr ON sr.id=parent.current_revision_id AND sr.asset_id=parent.id
  LEFT JOIN app.requirement_versions rv ON rv.project_id=a.project_id AND rv.id=parent.requirement_version_id
  LEFT JOIN app.requirements req ON req.project_id=a.project_id AND req.id=rv.requirement_id`;
const caseFilter = ` WHERE a.project_id=$1 AND a.kind='API' AND a.set_id IS NULL AND a.target_type='case'
  AND ($2::boolean OR a.removed_at IS NULL)
  AND ($3::text IS NULL OR (r.content->'tags') ? $3)
  AND ($4::text='' OR strpos(lower(concat_ws(' ',r.content->>'title',app.business_code(a.id),sr.content->>'title',req.title,app.business_code(req.id),
    array_to_string(ARRAY(SELECT jsonb_array_elements_text(r.content->'tags')),' '))),lower($4))>0)`;
const scopedCases = ` AND ($5::uuid IS NULL OR a.parent_id=$5)
  AND ($6::uuid IS NULL OR rv.requirement_id=$6)
  AND ($7::uuid IS NULL OR rv.id=$7)
  AND ($8='all' OR ($8='single' AND a.parent_id IS NULL) OR ($8='scenes' AND a.parent_id IS NOT NULL)
    OR ($8='project-scenes' AND a.parent_id IS NOT NULL AND parent.requirement_version_id IS NULL))`;
function scopeValues(
  projectId: string,
  input: z.output<typeof automationContextQuerySchema>,
) {
  return [
    projectId,
    input.includeArchived,
    input.tag ?? null,
    input.search.trim(),
    input.sceneId ?? null,
    input.requirementId ?? null,
    input.versionId ?? null,
    input.folder,
  ];
}
async function currentCaseRows(
  tx: SqlExecutor,
  projectId: string,
  ids: string[],
) {
  if (!ids.length) return [];
  const rows = (
    await tx.query<ApiProjectAssetRow>(
      selectAsset +
        ` AND a.target_type='case' AND r.id=a.current_revision_id
    AND a.id=ANY($2::uuid[])`,
      [projectId, ids],
    )
  ).rows;
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)!);
}
export class ApiAutomationService {
  readonly operations: OperationService;

  constructor(readonly db: Database) {
    this.operations = new OperationService(db);
  }

  async page(actor: ActorContext, projectId: string, raw: unknown) {
    const query = automationPageQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await requireProject(tx, actor, projectId, 'project.read');
      const values = scopeValues(projectId, query);
      const from = caseRelations + caseFilter + scopedCases;
      const total = (
        await tx.query<{ total: number }>(
          'SELECT count(*)::integer total' + from,
          values,
        )
      ).rows[0]!.total;
      const page = Math.min(
        query.page,
        Math.max(1, Math.ceil(total / query.pageSize)),
      );
      const group = Boolean(
        !query.sceneId &&
        (query.requirementId ||
          query.versionId ||
          query.folder === 'scenes' ||
          query.folder === 'project-scenes'),
      );
      const slice = (
        await tx.query<{
          id: string;
          parent_id: string | null;
          group_count: number;
        }>(
          `SELECT a.id,a.parent_id,count(*) OVER(PARTITION BY a.parent_id)::integer group_count ${from}
        ORDER BY ${group ? 'parent.created_at,parent.id,' : ''}r.created_at DESC,a.id DESC LIMIT $9 OFFSET $10`,
          [...values, query.pageSize, (page - 1) * query.pageSize],
        )
      ).rows;
      const cases = await currentCaseRows(
        tx,
        projectId,
        slice.map((row) => row.id),
      );
      return automationPageSchema.parse({
        total,
        page,
        rows: cases.map((row) => ({
          ...apiProjectAssetDto(row),
          recentRevisionAt: row.revision_created_at.toISOString(),
        })),
        groupCounts: Object.fromEntries(
          slice.flatMap((r) =>
            r.parent_id ? [[r.parent_id, r.group_count]] : [],
          ),
        ),
      });
    });
  }
  async directory(actor: ActorContext, projectId: string, raw: unknown) {
    const query = automationDirectoryQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await requireProject(tx, actor, projectId, 'project.read');
      const values = [
        projectId,
        query.includeArchived,
        query.tag ?? null,
        query.search.trim(),
      ];
      const groups = (
        await tx.query<{ parent_id: string | null; total: number }>(
          `SELECT a.parent_id,count(*)::integer total
        ${caseRelations}${caseFilter} GROUP BY a.parent_id`,
          values,
        )
      ).rows;
      const counts: Record<string, number> = { all: 0, single: 0 };
      for (const row of groups) {
        counts.all = (counts.all ?? 0) + row.total;
        counts[row.parent_id ?? 'single'] = row.total;
      }
      const scenes = (
        await tx.query<ApiProjectAssetRow>(
          selectAsset +
            " AND a.target_type='scenario' AND r.id=a.current_revision_id AND ($2 OR a.removed_at IS NULL) ORDER BY a.created_at,a.id",
          [projectId, query.includeArchived],
        )
      ).rows;
      const leaves = (
        await tx.query<{
          id: string;
          title: string;
          parentId: string | null;
          revisionNo: number;
          removedAt: Date | null;
          tags: string[];
        }>(
          `SELECT a.id,r.content->>'title' title,a.parent_id "parentId",r.revision_no "revisionNo",a.removed_at "removedAt",
        COALESCE(r.content->'tags','[]') tags ${caseRelations}${caseFilter}
        AND ($4<>'' OR a.parent_id=ANY($5::uuid[]) OR ($6 AND a.parent_id IS NULL) OR a.id=$7)
        ORDER BY a.created_at,a.id`,
          [
            ...values,
            query.expanded,
            query.singleExpanded,
            query.selectedId ?? null,
          ],
        )
      ).rows;
      const tags = (
        await tx.query<{ tag: string }>(
          `SELECT DISTINCT jsonb_array_elements_text(r.content->'tags') tag ${caseRelations}
        WHERE a.project_id=$1 AND a.kind='API' AND a.set_id IS NULL AND a.target_type='case' AND ($2 OR a.removed_at IS NULL) ORDER BY tag`,
          [projectId, query.includeArchived],
        )
      ).rows;
      const occupied = (
        await tx.query<{ id: string }>(
          `SELECT DISTINCT parent_id id FROM app.test_assets WHERE project_id=$1 AND kind='API'
        AND target_type='case' AND set_id IS NULL AND removed_at IS NULL AND parent_id IS NOT NULL`,
          [projectId],
        )
      ).rows;
      const requirements = await tx.query<{
        id: string;
        title: string;
        archived: boolean;
        versions: string[];
      }>(
        `SELECT q.id,q.title,q.archived_at IS NOT NULL archived,array_agg(v.id ORDER BY v.version_no DESC) versions
         FROM app.requirements q JOIN app.requirement_versions v ON v.requirement_id=q.id AND v.project_id=q.project_id
         WHERE q.project_id=$1 AND ($2 OR q.archived_at IS NULL)
         GROUP BY q.id ORDER BY q.created_at,q.id`,
        [projectId, query.includeArchived],
      );
      return automationDirectorySchema.parse({
        requirements: requirements.rows.map(
          ({ id, title, archived, versions }) => ({
            id,
            title,
            archived,
            currentVersionId: versions[0],
            versionIds: versions,
          }),
        ),
        scenarios: scenes.map(apiProjectAssetDto),
        cases: leaves.map((row) => ({
          ...row,
          removedAt: row.removedAt?.toISOString() ?? null,
        })),
        counts,
        tags: tags.map((r) => r.tag),
        occupiedScenarioIds: occupied.map((r) => r.id),
      });
    });
  }
  async caseContext(actor: ActorContext, projectId: string, raw: unknown) {
    const query = automationContextQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await requireProject(tx, actor, projectId, 'project.read');
      const rows = (
        await tx.query<{ id: string }>(
          'SELECT a.id' +
            caseRelations +
            caseFilter +
            scopedCases +
            ' ORDER BY a.created_at,a.id',
          scopeValues(projectId, query),
        )
      ).rows;
      return {
        cases: (
          await currentCaseRows(
            tx,
            projectId,
            rows.map((row) => row.id),
          )
        ).map((row) => apiProjectCaseSchema.parse(apiProjectAssetDto(row))),
      };
    });
  }
  async list(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationListInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const rows = await tx.query<ApiProjectAssetRow>(
        `${selectAsset} AND r.id=a.current_revision_id AND ($2 OR a.removed_at IS NULL)
           ORDER BY a.created_at,a.id LIMIT 10000`,
        [projectId, input.includeArchived ?? false],
      );
      const assets = rows.rows.map((row) => ({
        ...apiProjectAssetDto(row),
        ...(row.target_type === 'case'
          ? { recentRevisionAt: row.revision_created_at.toISOString() }
          : {}),
      }));
      return apiAutomationListSchema.parse({
        scenarios: assets.filter((asset) => asset.targetType === 'scenario'),
        cases: assets.filter((asset) => asset.targetType === 'case'),
      });
    });
  }

  async get(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationGetInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      return getApiProjectAsset(tx, projectId, input.assetId, {
        revisionId: input.revisionId,
        includeArchived: true,
      });
    });
  }

  async revisions(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationRevisionsInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      await getApiProjectAsset(tx, projectId, input.assetId, {
        includeArchived: true,
      });
      const { rows } = await tx.query<{
        id: string;
        revision_no: number;
        created_at: Date;
      }>(
        `SELECT id,revision_no,created_at FROM app.asset_revisions
         WHERE project_id=$1 AND asset_id=$2 AND project_api_owned ORDER BY revision_no DESC`,
        [projectId, input.assetId],
      );
      return apiAutomationRevisionsSchema.parse({
        revisions: rows.map((row) => ({
          revisionId: row.id,
          revisionNo: row.revision_no,
          createdAt: row.created_at.toISOString(),
        })),
      });
    });
  }

  createScenario(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationCreateScenarioInputSchema.parse(raw);
    return this.create(
      actor,
      projectId,
      input.commandId,
      'scenario',
      input.content,
      { requirementId: input.requirementId, moduleId: input.moduleId },
    );
  }

  createCase(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationCreateCaseInputSchema.parse(raw);
    return this.create(
      actor,
      projectId,
      input.commandId,
      'case',
      input.content,
      { basisRequirementVersionId: input.basisRequirementVersionId },
    );
  }

  private create(
    actor: ActorContext,
    projectId: string,
    commandId: string,
    targetType: ApiProjectTarget,
    content: ApiProjectContent,
    scope: {
      requirementId?: string | undefined;
      basisRequirementVersionId?: string | undefined;
      moduleId?: string | undefined;
    },
  ) {
    return this.write(
      actor,
      projectId,
      `create-${targetType}`,
      commandId,
      scope.requirementId || scope.basisRequirementVersionId || scope.moduleId
        ? {
            content,
            ...Object.fromEntries(
              Object.entries(scope).filter(([, value]) => value !== undefined),
            ),
          }
        : content,
      async (tx) => {
        guardContent(content);
        const parentId = 'scenarioId' in content ? content.scenarioId : null;
        const authoredScenario =
          'requirementVersionId' in content ? content : null;
        const parent = parentId
          ? await getApiProjectAsset(tx, projectId, parentId, { lock: true })
          : null;
        if (parent) checkScenario(parent);
        const basis =
          authoredScenario &&
          (scope.requirementId || authoredScenario.requirementVersionId)
            ? await lockRequirementForTestAsset(tx, projectId, actor.userId, {
                requirementId: scope.requirementId,
                basisVersionId:
                  authoredScenario.requirementVersionId ?? undefined,
              })
            : parent?.requirementVersionId
              ? await lockRequirementForTestAsset(tx, projectId, actor.userId, {
                  requirementId: await requirementOwnerOfVersion(
                    tx,
                    projectId,
                    parent.requirementVersionId,
                  ),
                  basisVersionId: scope.basisRequirementVersionId,
                })
              : null;
        if (scope.basisRequirementVersionId && !basis)
          throw new DomainError(
            'VALIDATION_ERROR',
            '独立接口用例没有需求资料依据。',
            400,
          );
        const linkedVersion = authoredScenario
          ? (basis?.lockedVersionId ?? null)
          : null;
        const directoryScope = linkedVersion
          ? { kind: 'API' as const, requirementVersionId: linkedVersion }
          : undefined;
        if (scope.moduleId && !directoryScope)
          throw new DomainError(
            'VALIDATION_ERROR',
            '独立接口资产没有需求模块。',
            422,
          );
        if (directoryScope) await lockDirectory(tx, projectId, directoryScope);
        const activityVersion =
          linkedVersion ?? parent?.requirementVersionId ?? null;
        if ('scenarioId' in content) {
          assertAuthoredApiCase(content);
          await validateApiCaseSources(tx, actor, projectId, content);
        }
        const id = randomUUID();
        const revisionId = randomUUID();
        await tx.query(
          `INSERT INTO app.test_assets(id,project_id,kind,requirement_version_id,set_id,target_type,parent_id,parent_type,current_revision_id,revision_no,created_by)
         VALUES($1,$2,'API',$3,NULL,$4,$5,$6,$7,1,$8)`,
          [
            id,
            projectId,
            linkedVersion,
            targetType,
            parentId,
            parentId ? 'scenario' : null,
            revisionId,
            actor.userId,
          ],
        );
        await insertRevision(tx, actor, {
          id,
          projectId,
          targetType,
          revisionId,
          revisionNo: 1,
          requirementVersionId: linkedVersion,
          basisRequirementVersionId: basis?.basisVersionId ?? null,
          content: authoredScenario
            ? { ...authoredScenario, requirementVersionId: linkedVersion }
            : content,
        });
        if (directoryScope)
          await attachScenarioModule(
            tx,
            projectId,
            directoryScope,
            id,
            scope.moduleId,
          );
        if (activityVersion)
          await recordBusinessActivity(tx, projectId, activityVersion);
        await audit(tx, actor, 'assets.api-automation.created', id, projectId, {
          targetType,
          revisionId,
          parentId,
          requirementVersionId: linkedVersion,
        });
        return getApiProjectAsset(tx, projectId, id);
      },
    );
  }

  reviseScenario(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationReviseScenarioInputSchema.parse(raw);
    return this.write(
      actor,
      projectId,
      'revise-scenario',
      input.commandId,
      input,
      async (tx) => {
        const current = await getApiProjectAsset(tx, projectId, input.assetId, {
          lock: true,
        });
        checkScenario(current);
        if (
          current.revisionId !== input.baseRevisionId ||
          current.rowVersion !== input.rowVersion
        )
          stale();
        const submittedVersion = input.content.requirementVersionId;
        guardContent(input.content);
        const keepsLink =
          !input.requirementId &&
          submittedVersion !== null &&
          submittedVersion === current.requirementVersionId;
        const basis =
          input.requirementId || submittedVersion
            ? await lockRequirementForTestAsset(tx, projectId, actor.userId, {
                requirementId: input.requirementId,
                basisVersionId: keepsLink
                  ? (current.requirementBasis?.basisVersionId ??
                    submittedVersion ??
                    undefined)
                  : (submittedVersion ?? undefined),
                allowArchived: keepsLink,
              })
            : null;
        const versionId = keepsLink
          ? submittedVersion
          : (basis?.lockedVersionId ?? null);
        const scope = versionId
          ? { kind: 'API' as const, requirementVersionId: versionId }
          : undefined;
        if (versionId !== current.requirementVersionId) {
          if (current.requirementVersionId)
            await detachScenarioModule(
              tx,
              projectId,
              {
                kind: 'API',
                requirementVersionId: current.requirementVersionId,
              },
              current.id,
            );
          if (scope) {
            await lockDirectory(tx, projectId, scope);
            await attachScenarioModule(
              tx,
              projectId,
              scope,
              current.id,
              input.moduleId,
            );
          }
        }
        if (
          input.moduleId &&
          (!scope ||
            (versionId === current.requirementVersionId &&
              !(await readDirectory(tx, projectId, scope)).assignments.some(
                (entry) =>
                  entry.scenarioId === current.id &&
                  entry.moduleId === input.moduleId,
              )))
        )
          throw new DomainError(
            'VALIDATION_ERROR',
            '请使用归组预览来调整当前场景模块。',
            422,
          );
        const changed = await storeRevision(
          tx,
          actor,
          current,
          { ...input.content, requirementVersionId: versionId },
          versionId,
          basis?.basisVersionId ?? null,
        );
        if (versionId) await recordBusinessActivity(tx, projectId, versionId);
        if (
          current.requirementVersionId &&
          versionId !== current.requirementVersionId
        )
          await recordBusinessActivity(
            tx,
            projectId,
            current.requirementVersionId,
          );
        return changed;
      },
    );
  }

  reviseCase(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationReviseCaseInputSchema.parse(raw);
    return this.write(
      actor,
      projectId,
      'revise-case',
      input.commandId,
      input,
      async (tx) => {
        const changed = await reviseApiProjectCase(
          tx,
          actor,
          projectId,
          input.assetId,
          input,
          input.content,
          input.basisRequirementVersionId,
        );
        if (changed.requirementVersionId)
          await recordBusinessActivity(
            tx,
            projectId,
            changed.requirementVersionId,
          );
        return changed;
      },
    );
  }

  archive(actor: ActorContext, projectId: string, raw: unknown) {
    const input = apiAutomationArchiveInputSchema.parse(raw);
    return this.write(
      actor,
      projectId,
      'archive',
      input.commandId,
      input,
      async (tx) => {
        const current = await getApiProjectAsset(tx, projectId, input.assetId, {
          lock: true,
        });
        if (
          current.revisionId !== input.baseRevisionId ||
          current.rowVersion !== input.rowVersion
        )
          stale();
        if (
          current.targetType === 'scenario' &&
          (
            await tx.query(
              'SELECT 1 FROM app.test_assets WHERE project_id=$1 AND parent_id=$2 AND removed_at IS NULL LIMIT 1',
              [projectId, current.id],
            )
          ).rowCount
        )
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '请先归档场景中的用例。',
            422,
          );
        if (current.targetType === 'scenario' && current.requirementVersionId)
          await detachScenarioModule(
            tx,
            projectId,
            { kind: 'API', requirementVersionId: current.requirementVersionId },
            current.id,
          );
        await tx.query(
          'UPDATE app.test_assets SET removed_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1',
          [current.id],
        );
        await audit(
          tx,
          actor,
          'assets.api-automation.archived',
          current.id,
          projectId,
          { revisionId: current.revisionId },
        );
        if (current.requirementVersionId)
          await recordBusinessActivity(
            tx,
            projectId,
            current.requirementVersionId,
          );
        return getApiProjectAsset(tx, projectId, current.id, {
          includeArchived: true,
        });
      },
    );
  }

  private write<T>(
    actor: ActorContext,
    projectId: string,
    operation:
      | 'create-scenario'
      | 'create-case'
      | 'revise-scenario'
      | 'revise-case'
      | 'archive',
    commandId: string,
    input: unknown,
    work: (tx: SqlExecutor) => Promise<T>,
  ) {
    return this.operations.execute(
      actor,
      `assets.api-automation.${operation}`,
      commandId,
      input,
      async (tx) => {
        const authorize =
          operation === 'archive' ? requireProject : requireProjectDraftWrite;
        await authorize(tx, actor, projectId, 'assets.write');
      },
      work,
      projectId,
    );
  }
}
