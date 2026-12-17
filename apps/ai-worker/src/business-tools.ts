import { randomUUID } from 'node:crypto';
import { tool } from 'langchain';
import { z } from 'zod';
import { assetListQuerySchema } from '../../../packages/contracts/src/assets.js';
import type { ActorContext } from '../../../packages/contracts/src/identity.js';
import type {
  OperationTarget,
  AiToolSourceReference,
} from '../../../packages/contracts/src/conversations.js';
import type { Database } from '../../../packages/persistence/src/database.js';
import {
  createBusinessRegistry,
  type BusinessServices,
} from '../../../packages/application/src/tool-registry/business.js';
import { businessActionName } from '../../../packages/application/src/tool-registry/registry.js';
import { registerInternalTools } from '../../../packages/application/src/tool-registry/internal.js';
import { ActionIntents } from '../../../packages/application/src/tool-registry/action-intents.js';
import { DomainError } from '../../../packages/application/src/errors.js';
import type { AiHostEvent } from './host.js';
import { assertSourceProjectAllowed } from '../../../packages/application/src/conversations/source-projects.js';
import { recoveryFencesReady } from '../../../packages/application/src/recovery/fences.js';
import { assertTaskCapability } from '../../../packages/application/src/conversations/task-capabilities.js';
import { requirementCandidatesInputSchema } from '../../../packages/contracts/src/requirements.js';
import { optimizationNotesReceiptSchema } from '../../../packages/contracts/src/assets.js';
import { ReportService } from '../../../packages/application/src/reports/service.js';
import { ResultService } from '../../../packages/application/src/results/service.js';
import { registerReportReads } from './report-reading.js';

const officeRequirementFindSchema = z.union([
  requirementCandidatesInputSchema.safeExtend({ op: z.literal('find') }),
  z.strictObject({
    op: z.literal('find'),
    input: requirementCandidatesInputSchema,
  }),
]);
// Only reviewed read handlers belong here. A registry "read" label alone does
// not establish absence of platform writes, even during prepare. New operations
// stay closed until reviewed. This projection serves schemas and dispatch.
const reviewedOfficeReadOperations: ReadonlySet<string> = new Set([
  'ath_business_numbers.resolve',
  'ath_api_runs.attempt-detail',
  'ath_api_runs.debug-trace',
  'ath_api_runs.events',
  'ath_api_runs.status',
  'ath_assets.auxiliary-by-command',
  'ath_assets.auxiliary-status',
  'ath_assets.get',
  'ath_assets.list',
  'ath_database_connections.get',
  'ath_database_connections.list',
  'ath_issues.auxiliary-by-command',
  'ath_issues.auxiliary-status',
  'ath_issues.get',
  'ath_issues.list',
  'ath_knowledge.export',
  'ath_knowledge.get',
  'ath_knowledge.history',
  'ath_knowledge.list-index',
  'ath_knowledge.search',
  'ath_knowledge.spaces',
  'ath_knowledge_changes.get-comparison',
  'ath_knowledge_changes.get-selection-receipts',
  'ath_operation_status.get',
  'ath_plans.get',
  'ath_plans.list',
  'ath_problems.get',
  'ath_problems.list',
  'ath_project_members.candidates',
  'ath_project_members.list',
  'ath_reports.get',
  'ath_reports.get-revision',
  'ath_reports.list',
  'ath_reports.list-executions',
  'ath_reports.page-items',
  'ath_reports.page-revisions',
  'ath_reports.get-item',
  'ath_reports.page-evidence',
  'ath_reports.search-in-scope',
  'ath_requirement_materials.get-manifest',
  'ath_requirement_materials.prepare-version',
  'ath_requirement_membership.get',
  'ath_requirement_state.deletion-receipt',
  'ath_requirements.auxiliary-by-command',
  'ath_requirements.auxiliary-status',
  'ath_requirements.find',
  'ath_requirements.get',
  'ath_requirements.history',
  'ath_requirements.list',
  'ath_requirements.list-page',
  'ath_results.get',
  'ath_results.prepare',
  'ath_results.receipt',
  'ath_results.resource-capabilities',
  'ath_results.ui-batch-receipt',
  'ath_results.ui-delivery-status',
  'ath_retests.get',
  'ath_retests.group',
  'ath_retests.list',
  'ath_retests.start-preview',
  'ath_reviews.opinions',
  'ath_schedules.get',
  'ath_schedules.list',
  'ath_schedules.occurrences',
  'ath_schedules.preview',
  'ath_test_configuration.get',
  'ath_test_configuration.list',
  'ath_ui_executions.get-close-progress-batch',
  'ath_ui_executions.get-scope',
  'ath_ui_executions.prepare',
  'ath_ui_executions.preview-close-progress-batch',
  'ath_ui_executions.resume',
  'ath_ui_executions.status',
]);
function officeBusinessOperationSchema(
  name: string,
  op: string,
  operation: { access: 'read' | 'write'; schema: z.ZodType },
): z.ZodType | null {
  if (
    operation.access !== 'read' ||
    !reviewedOfficeReadOperations.has(`${name}.${op}`)
  )
    return null;
  return name === 'ath_requirements' && op === 'find'
    ? officeRequirementFindSchema
    : operation.schema;
}

/** Fixed names, no filesystem, shell, arbitrary network/SQL, execute or subagent entry. */
export const AI_BUSINESS_TOOL_NAMES = [
  'ath_business_numbers',
  'ath_assets',
  'ath_api_catalog',
  'ath_api_automation',
  'ath_reviews',
  'ath_plans',
  'ath_api_runs',
  'ath_ui_executions',
  'ath_results',
  'ath_reports',
  'ath_issues',
  'ath_problems',
  'ath_retests',
  'ath_issue_lifecycle',
  'ath_requirements',
  'ath_requirement_materials',
  'ath_requirement_membership',
  'ath_identity',
  'ath_platform_admin',
  'ath_personal_workspace',
  'ath_requirement_state',
  'ath_project_members',
  'ath_operation_status',
  'ath_test_configuration',
  'ath_database_connections',
  'ath_knowledge',
  'ath_knowledge_changes',
  'ath_schedules',
] as const;

async function assertWriteTarget(
  db: Database,
  name: string,
  input: unknown,
  fixed: OperationTarget | null | undefined,
): Promise<void> {
  if (!fixed)
    throw new DomainError(
      'PRECONDITIONS_MISSING',
      '本条消息没有明确写入目标，请由用户设置；不会从当前浏览项目推断。',
      422,
    );
  const args = z.object({ projectId: z.string() }).parse(input);
  if (args.projectId !== fixed.projectId)
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '写入项目与本条消息的固定操作目标不一致。',
      409,
    );
  if (!fixed.requirementId && !fixed.objectIds?.length) return;
  const envelope = z
    .object({
      id: z.string().optional(),
      op: z.string(),
      entryId: z.string().optional(),
      spaceId: z.string().optional(),
      runId: z.string().optional(),
      requirementId: z.string().optional(),
      input: z.record(z.string(), z.unknown()).optional(),
    })
    .parse(input);
  const body =
    name === 'ath_api_automation'
      ? z.record(z.string(), z.unknown()).parse(input)
      : (envelope.input ?? {});
  const apiAsset = name === 'ath_api_automation' || name === 'ath_api_catalog';
  const batchRuns =
    name === 'ath_ui_executions' &&
    z.object({ op: z.literal('close-progress-batch') }).safeParse(input).success
      ? (
          z.array(z.object({ runId: z.string() })).safeParse(body.items).data ??
          []
        ).map((item) => item.runId)
      : [];
  const uiScene =
    name === 'ath_assets' && envelope.op === 'create-scoped-case'
      ? z.object({ scenarioId: z.string() }).safeParse(body.scenario).data
          ?.scenarioId
      : name === 'ath_assets' &&
          envelope.op === 'create-case' &&
          typeof body.scenarioId === 'string'
        ? body.scenarioId
        : undefined;
  const supplementCase =
    name === 'ath_assets' && envelope.op === 'create-scoped-case'
      ? z.object({ caseId: z.string() }).safeParse(body.supplementOrigin).data
          ?.caseId
      : undefined;
  const ids = [
    envelope.id,
    envelope.entryId,
    envelope.spaceId,
    envelope.runId,
    uiScene,
    supplementCase,
    ...batchRuns,
    ...['objectIds', 'sourceIds'].flatMap(
      (key) => z.array(z.string()).safeParse(body[key]).data ?? [],
    ),
    ...['masterId'].map((key) =>
      typeof body[key] === 'string' ? body[key] : undefined,
    ),
    ...(apiAsset
      ? ['id', 'assetId', 'parentId'].map((key) =>
          typeof body[key] === 'string' ? body[key] : undefined,
        )
      : []),
    ...(name === 'ath_api_automation'
      ? [
          z
            .object({ scenarioId: z.string().optional().nullable() })
            .safeParse(body.content).data?.scenarioId ?? undefined,
        ]
      : []),
    ...(typeof body.sourceCaseId === 'string' ? [body.sourceCaseId] : []),
  ].filter((id): id is string => id !== undefined);
  if (
    fixed.objectIds?.length &&
    (!ids.length ||
      (name === 'ath_assets' &&
        envelope.op === 'create-scoped-case' &&
        !uiScene) ||
      ids.some((id) => !fixed.objectIds?.includes(id)))
  )
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '写入对象超出用户为本条消息固定的对象集合。',
      409,
    );
  if (!fixed.requirementId) return;
  const expected = fixed.requirementId;
  if (name === 'ath_api_catalog')
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '接口目录是项目级资产，请使用项目作为本条消息的操作范围。',
      409,
    );
  async function requirementOwns(ids: string[]) {
    const matched = await db.query(
      `SELECT a.id FROM app.test_assets a
       LEFT JOIN app.test_assets parent ON parent.id=a.parent_id AND parent.project_id=a.project_id
       JOIN app.requirement_versions v ON v.id=COALESCE(a.requirement_version_id,parent.requirement_version_id)
       WHERE a.id=ANY($1::uuid[]) AND a.project_id=$2 AND v.requirement_id=$3`,
      [ids, args.projectId, expected],
    );
    return matched.rowCount === new Set(ids).size;
  }
  if (
    (envelope.requirementId && envelope.requirementId !== expected) ||
    (typeof body.requirementId === 'string' && body.requirementId !== expected)
  )
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '写入需求与消息固定目标不一致。',
      409,
    );
  const version =
    body.requirementVersionId ??
    body.basisRequirementVersionId ??
    (typeof body.content === 'object' &&
    body.content !== null &&
    'requirementVersionId' in body.content
      ? body.content.requirementVersionId
      : undefined);
  if (typeof version === 'string') {
    if (name === 'ath_assets' && ids.length && !(await requirementOwns(ids)))
      throw new DomainError(
        'BUSINESS_CONFLICT',
        '用例或场景未关联本条消息固定的需求。',
        409,
      );
    if (
      name === 'ath_api_automation' &&
      envelope.op === 'revise-scenario' &&
      (typeof body.assetId !== 'string' ||
        !(await requirementOwns([body.assetId])))
    )
      throw new DomainError(
        'BUSINESS_CONFLICT',
        '原场景未关联本条消息固定的需求。',
        409,
      );
    if (
      !(
        await db.query(
          'SELECT 1 FROM app.requirement_versions WHERE id=$1 AND project_id=$2 AND requirement_id=$3',
          [version, fixed.projectId, expected],
        )
      ).rowCount
    )
      throw new DomainError(
        'BUSINESS_CONFLICT',
        '材料/资产版本不属于消息固定需求。',
        409,
      );
    return;
  }
  if (
    name === 'ath_api_automation' &&
    (envelope.op === 'revise-scenario' || envelope.op === 'create-scenario')
  )
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '请在项目操作范围内创建独立场景或解除需求关联。',
      409,
    );
  if (
    name === 'ath_assets' &&
    body.requirementId === expected &&
    ['create-scoped-scene', 'import-ui'].includes(envelope.op)
  )
    return;
  if (
    (name === 'ath_results' &&
      ['record-human-retest', 'add-evidence'].includes(envelope.op)) ||
    (name === 'ath_issues' && envelope.op === 'file-from-report')
  ) {
    const report = z
      .object({
        resultId: z.uuid().optional(),
        reportReview: z.object({ resultId: z.uuid() }).optional(),
      })
      .parse(body);
    const resultId = report.resultId ?? report.reportReview?.resultId;
    if (
      resultId &&
      (
        await db.query(
          "SELECT 1 FROM app.results r JOIN app.run_items i ON i.id=r.run_item_id JOIN app.requirement_versions v ON v.id=(i.snapshot->>'requirementVersionId')::uuid WHERE r.id=$1 AND r.project_id=$2 AND v.requirement_id=$3",
          [resultId, fixed.projectId, expected],
        )
      ).rowCount === 1
    )
      return;
  }
  if (name === 'ath_requirement_materials' && !envelope.requirementId)
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '当前消息固定已有需求，不能静默改为新建其他需求。',
      409,
    );
  if (name.startsWith('ath_requirement') && envelope.requirementId === expected)
    return;
  const assetIds = [
    ...ids,
    ...['scenarioId', 'setId'].map((key) =>
      typeof body[key] === 'string' ? body[key] : undefined,
    ),
    ...(body.content &&
    typeof body.content === 'object' &&
    'scenarioId' in body.content &&
    typeof body.content.scenarioId === 'string'
      ? [body.content.scenarioId]
      : []),
  ].filter((id): id is string => id !== undefined);
  if (
    (name === 'ath_api_automation' ||
      name === 'ath_assets' ||
      name === 'ath_reviews' ||
      (name === 'ath_api_runs' && body.content !== undefined)) &&
    assetIds.length
  ) {
    if (await requirementOwns(assetIds)) return;
  }
  if (name === 'ath_plans' || name === 'ath_api_runs') {
    const caseIds = [
      ...(z.array(z.string()).safeParse(body.caseIds).data ?? []),
      ...(z.array(z.string()).safeParse(body.selectedCaseIds).data ?? []),
    ];
    if (caseIds.length) {
      if (await requirementOwns(caseIds)) return;
    }
  }
  if (
    (name === 'ath_api_runs' || name === 'ath_ui_executions') &&
    (envelope.runId || batchRuns.length)
  ) {
    const runIds = [
      ...new Set([...(envelope.runId ? [envelope.runId] : []), ...batchRuns]),
    ];
    const runs = (
      await db.query<{
        scope_snapshot: { items?: { requirementVersionId?: string }[] };
      }>(
        'SELECT scope_snapshot FROM app.runs WHERE id=ANY($1::uuid[]) AND project_id=$2',
        [runIds, fixed.projectId],
      )
    ).rows;
    const versions = [
      ...new Set(
        runs
          .flatMap((run) => run.scope_snapshot.items ?? [])
          ?.map((item) => item.requirementVersionId)
          .filter((id): id is string => id !== undefined),
      ),
    ];
    if (
      runs.length === runIds.length &&
      versions.length &&
      (
        await db.query(
          'SELECT id FROM app.requirement_versions WHERE id=ANY($1::uuid[]) AND project_id=$2 AND requirement_id=$3',
          [versions, fixed.projectId, expected],
        )
      ).rowCount === versions.length
    )
      return;
  }
  if (
    (name === 'ath_issues' ||
      name === 'ath_issue_lifecycle' ||
      name === 'ath_retests') &&
    ids.length
  ) {
    const count = await db.query(
      'SELECT id FROM app.issues WHERE id=ANY($1::uuid[]) AND project_id=$2 AND requirement_id=$3',
      [ids, fixed.projectId, expected],
    );
    if (count.rowCount === new Set(ids).size) return;
  }
  if (name === 'ath_results' && envelope.id) {
    if (
      (
        await db.query(
          `SELECT r.id FROM app.results r JOIN app.run_items i ON i.id=r.run_item_id
      JOIN app.requirement_versions v ON v.id=(i.snapshot->>'requirementVersionId')::uuid
      WHERE r.id=$1 AND r.project_id=$2 AND v.requirement_id=$3`,
          [envelope.id, fixed.projectId, expected],
        )
      ).rowCount
    )
      return;
  }
  if (typeof body.requirementId === 'string' && body.requirementId === expected)
    return;
  // Unknown target shapes cannot silently widen an already fixed requirement selection.
  throw new DomainError(
    'BUSINESS_CONFLICT',
    '此操作无法在本条消息固定需求内证明完整范围，请用明确项目范围的新消息。',
    409,
  );
}

export interface ModelBusinessAction {
  tool: string;
  op: string;
  access: 'read' | 'write';
  accepts(input: unknown): boolean;
}

export function createAiBusinessTools(
  db: Database,
  actor: ActorContext,
  options: {
    services?: BusinessServices;
    taskId?: string;
    conversationId: string;
    operationTarget?: OperationTarget | null;
    allowedSourceProjectIds?: readonly string[];
    assertActive: () => Promise<void>;
    assertEffectsSettled?: () => void | Promise<void>;
    readOnly?: boolean;
    actions?: Map<string, ModelBusinessAction>;
    includeAdmin?: boolean;
    emit: (event: AiHostEvent) => void;
  },
) {
  const registry = createBusinessRegistry(db, options.services);
  registerInternalTools(
    registry,
    db,
    options.services?.auxiliary?.requirementNameAdmission(),
  );
  registerReportReads(
    registry,
    new ReportService(db),
    new ResultService(db),
    true,
  );
  const confirmations = new ActionIntents(db, registry);
  const entries = [...registry.tools.values()].filter(
    (entry) =>
      (options.includeAdmin !== false || entry.name !== 'ath_platform_admin') &&
      AI_BUSINESS_TOOL_NAMES.some((name) => name === entry.name),
  );
  for (const entry of entries) {
    if (options.readOnly)
      for (const [op, operation] of entry.operations) {
        const schema = officeBusinessOperationSchema(entry.name, op, operation);
        if (!schema) entry.operations.delete(op);
        else operation.schema = schema;
      }
    // Narrow the model-facing view; keep the service's own kind check.
    if (entry.name === 'ath_assets') {
      const list = entry.operations.get('list');
      if (list)
        list.schema = z.strictObject({
          op: z.literal('list'),
          projectId: z.uuid(),
          input: assetListQuerySchema.safeExtend({ kind: z.literal('UI') }),
        });
    }
    // Platform AI may prepare/read local UI scope. It cannot manufacture local observations or result facts.
    if (entry.name === 'ath_ui_executions')
      for (const op of ['claim', 'progress', 'declare-end', 'declare-resume'])
        entry.operations.delete(op);
    if (entry.name === 'ath_results')
      for (const op of [
        'commit',
        'explicit-amendment',
        'submit-file',
        'prepare-ui-batch',
        'receive-ui-batch',
        'receive-ui-batch-file',
        'seal-ui-delivery',
      ])
        entry.operations.delete(op);
  }
  return entries
    .filter((entry) => entry.operations.size > 0)
    .flatMap((entry) => {
      const description =
        entry.name === 'ath_assets'
          ? '仅维护 UI 场景和用例。查询接口自动化用例用 ath_api_automation__list，接口目录用 ath_api_catalog__list。'
          : entry.description;
      const bind = (
        name: string,
        description: string,
        schema: z.ZodType,
        onlyOp?: string,
      ) =>
        tool(
          async (raw: unknown) => {
            if (onlyOp !== undefined)
              z.object({ op: z.literal(onlyOp) }).parse(raw);
            const invocationId = randomUUID();
            let writeStarted = false;
            const action = z
              .object({ op: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/) })
              .safeParse(raw);
            const operationFact = action.success
              ? { operation: action.data.op }
              : {};
            options.emit({
              type: 'tool',
              invocationId,
              name: entry.name,
              ...operationFact,
              state: 'started',
            });
            try {
              await options.assertActive();
              const requested = z.object({ op: z.string() }).parse(raw);
              const operation = entry.operations.get(requested.op);
              const assertPolicy = async () => {
                let officePolicy = options.readOnly === true;
                if (!options.taskId) {
                  if (options.readOnly)
                    throw new DomainError(
                      'FORBIDDEN',
                      '只读办公工具须关联原任务。',
                      403,
                    );
                } else {
                  const persisted = await db.transaction((tx) =>
                    assertTaskCapability(
                      tx,
                      actor,
                      {
                        taskId: options.taskId!,
                        conversationId: options.conversationId,
                      },
                      operation?.access === 'write'
                        ? 'businessWrite'
                        : 'businessRead',
                      { active: true },
                    ),
                  );
                  officePolicy ||= persisted.executionPolicy === 'officeOnly';
                }
                const schema =
                  operation &&
                  officeBusinessOperationSchema(
                    entry.name,
                    requested.op,
                    operation,
                  );
                if (officePolicy && (!schema || !schema.safeParse(raw).success))
                  throw new DomainError(
                    'FORBIDDEN',
                    '定时办公任务只读取既有业务资料，不创建业务快照、提案或辅助任务。',
                    403,
                  );
              };
              await assertPolicy();
              const prepared = await registry.prepare(actor, entry.name, raw);
              if (options.allowedSourceProjectIds !== undefined) {
                let sourceProjectId = prepared.projectId;
                if (!sourceProjectId && entry.name === 'ath_operation_status') {
                  const lookup = z
                    .union([
                      z.object({ commandId: z.uuid() }),
                      z.object({ operation: z.string(), key: z.string() }),
                    ])
                    .parse(prepared.input);
                  let row = (
                    'commandId' in lookup
                      ? await db.query<{ project_id: string | null }>(
                          'SELECT project_id FROM app.commands WHERE id=$1 AND actor_id=$2',
                          [lookup.commandId, actor.userId],
                        )
                      : await db.query<{ project_id: string | null }>(
                          'SELECT project_id FROM app.commands WHERE operation=$1 AND key=$2 AND actor_id=$3',
                          [lookup.operation, lookup.key, actor.userId],
                        )
                  ).rows[0];
                  if (!row && (await recoveryFencesReady(db)))
                    row = (
                      'commandId' in lookup
                        ? await db.query<{ project_id: string | null }>(
                            'SELECT project_id FROM app.recovery_operation_fences WHERE command_id=$1 AND actor_id=$2',
                            [lookup.commandId, actor.userId],
                          )
                        : await db.query<{ project_id: string | null }>(
                            'SELECT project_id FROM app.recovery_operation_fences WHERE operation=$1 AND key=$2 AND actor_id=$3',
                            [lookup.operation, lookup.key, actor.userId],
                          )
                    ).rows[0];
                  sourceProjectId = row?.project_id ?? undefined;
                }
                assertSourceProjectAllowed(
                  sourceProjectId,
                  options.allowedSourceProjectIds,
                );
              }
              if (entry.operations.get(prepared.op)?.access === 'write') {
                await options.assertEffectsSettled?.();
              }
              if (
                operation?.access === 'write' &&
                operation.scope === 'project'
              ) {
                await assertWriteTarget(
                  db,
                  entry.name,
                  prepared.input,
                  options.operationTarget,
                );
              }
              if (prepared.confirmation) {
                await assertPolicy();
                if (!options.taskId)
                  throw new DomainError(
                    'PRECONDITIONS_MISSING',
                    '人工决策需要持久消息任务，未执行。',
                    422,
                  );
                const pending = await confirmations.propose(actor, prepared, {
                  taskId: options.taskId,
                  conversationId: options.conversationId,
                });
                const waiting = pending.status === 'waitingConfirmation';
                options.emit({
                  type: 'tool',
                  invocationId,
                  name: entry.name,
                  ...operationFact,
                  state: waiting
                    ? 'waitingConfirmation'
                    : pending.status === 'completed' ||
                        pending.status === 'declined'
                      ? 'completed'
                      : 'failed',
                  confirmationId: pending.id,
                  ...(pending.status === 'unknown'
                    ? { unknownEffect: true }
                    : {}),
                  ...(prepared.projectId
                    ? {
                        sourceRefs: [
                          {
                            kind: 'projectAccess' as const,
                            projectId: prepared.projectId,
                          },
                        ],
                      }
                    : {}),
                });
                return JSON.stringify({
                  status: pending.status,
                  actionIntent: {
                    id: pending.id,
                    title: pending.title,
                    summary: pending.summary,
                    projectName: pending.projectName,
                    targets: pending.targets,
                    changes: pending.changes,
                    details: pending.details,
                    result: pending.resultPresentation,
                  },
                  humanActionRequired: waiting,
                  interaction: 'conversation-reply',
                  instruction: waiting
                    ? '原对话已生成确认卡。说明变更对象与动作，并请用户在卡片确认或取消。'
                    : '读取原卡状态，不重新执行。',
                });
              }
              writeStarted =
                entry.operations.get(prepared.op)?.access === 'write';
              await assertPolicy();
              const result = await prepared.execute();
              const sourceRefs: AiToolSourceReference[] = prepared.projectId
                ? [{ kind: 'projectAccess', projectId: prepared.projectId }]
                : [];
              if (
                entry.name === 'ath_knowledge' ||
                entry.name === 'ath_knowledge_changes'
              ) {
                const selected = z
                  .object({
                    entry: z.object({ id: z.string(), deleted: z.boolean() }),
                    revision: z.object({ id: z.string() }),
                  })
                  .safeParse(result);
                if (selected.success && !selected.data.entry.deleted)
                  sourceRefs.push({
                    kind: 'knowledge',
                    entryId: selected.data.entry.id,
                    revisionId: selected.data.revision.id,
                  });
                if (prepared.op === 'list-index' || prepared.op === 'search') {
                  const indexed = z
                    .object({
                      entries: z.array(
                        z.object({
                          id: z.string(),
                          revisionId: z.string(),
                          deleted: z.boolean(),
                        }),
                      ),
                    })
                    .parse(result);
                  for (const item of indexed.entries)
                    if (!item.deleted)
                      sourceRefs.push({
                        kind: 'knowledge',
                        entryId: item.id,
                        revisionId: item.revisionId,
                      });
                }
              }
              options.emit({
                type: 'tool',
                invocationId,
                name: entry.name,
                ...operationFact,
                state: 'completed',
                ...(sourceRefs.length ? { sourceRefs } : {}),
              });
              if (
                entry.name === 'ath_reviews' &&
                (prepared.op === 'preview-approve' ||
                  prepared.op === 'preview-approve-remaining')
              )
                return JSON.stringify({
                  preview: result,
                  instruction:
                    '预览供工具固定对象。用户要求批准时，请在本轮继续调用 ath_reviews approve 生成对话确认卡，再请人确认。向用户说明对象名称和动作，内部 ID 与摘要仅作工具参数。',
                });
              if (
                entry.name === 'ath_reviews' &&
                prepared.op === 'optimization-notes'
              )
                return JSON.stringify({
                  ...optimizationNotesReceiptSchema.parse(result),
                  instruction:
                    '本回执中的用例已读回本次修订。用它报告处理结果。如需单独回读意见，使用 ath_reviews opinions 读取该修订。',
                });
              return JSON.stringify(result);
            } catch (error: unknown) {
              const failure =
                error instanceof DomainError
                  ? error
                  : new DomainError(
                      'INTERNAL_ERROR',
                      '工具结果未知，请查原command；不会自动重放。',
                      500,
                    );
              options.emit({
                type: 'tool',
                invocationId,
                name: entry.name,
                ...operationFact,
                state: 'failed',
                failure: {
                  code: failure.code,
                  ...(failure.code === 'FORBIDDEN'
                    ? { reason: 'toolPermissionDenied' as const }
                    : {}),
                },
                ...(writeStarted &&
                [
                  'OPERATION_RESULT_UNKNOWN',
                  'INTERNAL_ERROR',
                  'DEPENDENCY_UNAVAILABLE',
                ].includes(failure.code)
                  ? { unknownEffect: true }
                  : {}),
              });
              return JSON.stringify({
                error: { code: failure.code, message: failure.message },
                recovery: writeStarted
                  ? 'status-lookup-required'
                  : failure.code === 'FORBIDDEN'
                    ? 'permission-denied'
                    : 'check-input-and-scope',
              });
            }
          },
          { name, description, schema },
        );
      const actions = options.actions;
      if (!actions)
        return [
          bind(entry.name, registry.description(entry), registry.schema(entry)),
        ];
      return [...entry.operations].map(([op, operation]) => {
        const name = businessActionName(entry.name, op);
        if (actions.has(name)) throw new Error(`Repeated model action ${name}`);
        actions.set(name, {
          tool: entry.name,
          op,
          access: operation.access,
          accepts: (input) => operation.schema.safeParse(input).success,
        });
        return bind(
          name,
          `${description}\n${operation.access} ${entry.name}/${op}. This function accepts op=${op} only.`,
          operation.schema,
          op,
        );
      });
    });
}
