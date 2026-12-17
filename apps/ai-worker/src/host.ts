import { requireBusinessAdministrator } from '../../../packages/application/src/access/policy.js';
import { businessPrompt } from './business-prompt.js';
import { createHash, randomUUID } from 'node:crypto';
import type { AiTaskExecutionPolicy } from '../../../packages/contracts/src/ai-task-policy.js';
import { assertTaskCapability } from '../../../packages/application/src/conversations/task-capabilities.js';
import type { AgentWebService } from '../../../packages/application/src/agent-web/service.js';
import { createAgentWebTools } from './agent-web-tools.js';
import { AgentContextService } from '../../../packages/application/src/agent-context/service.js';
import {
  archiveContextMessage,
  compactModelMessages,
} from '../../../packages/application/src/agent-context/compaction.js';
import { agentContextBudgetSnapshotSchema } from '../../../packages/contracts/src/agent-context.js';
import { createAgentContextTool } from './agent-context-tools.js';
import { summarizeToolRead } from './tool-read-summary.js';
import type { AgentCalculationService } from '../../../packages/application/src/agent-calculation/service.js';
import type { AgentDocumentsService } from '../../../packages/application/src/agent-documents/service.js';
import { createAgentCalculationTool } from './agent-calculation-tools.js';
import { createAgentDocumentsTool } from './agent-documents-tools.js';
import type { AgentScheduleService } from '../../../packages/application/src/agent-schedules/service.js';
import type { ScheduledDraftTemplate } from '../../../packages/contracts/src/agent-schedules.js';
import { createAgentScheduleTool } from './agent-schedule-tools.js';
import type { AgentOfficeService } from '../../../packages/application/src/agent-office/service.js';
import type { AgentRepositoryService } from '../../../packages/application/src/agent-repository/service.js';
import { createAgentOfficeTool } from './agent-office-tools.js';
import { createAgentRepositoryTool } from './agent-repository-tools.js';
import type { AgentRetrievalService } from '../../../packages/application/src/agent-retrieval/service.js';
import { createAgentRetrievalTool } from './agent-retrieval-tools.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createDeepAgent } from 'deepagents';
import { createMiddleware, tool } from 'langchain';
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
  isAIMessage,
  isToolMessage,
} from '@langchain/core/messages';
import type { BindToolsInput } from '@langchain/core/language_models/chat_models';
import type { ModelBudgetEstimate } from '../../../packages/model-adapters/src/index.js';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { LLMResult } from '@langchain/core/outputs';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { z } from 'zod';
import {
  workspaceAccessModeSchema,
  type WorkspaceAccessMode,
} from '../../../packages/contracts/src/workspace-access.js';
import type { ActorContext } from '../../../packages/contracts/src/identity.js';
import type { Database } from '../../../packages/persistence/src/database.js';
import { ProjectService } from '../../../packages/application/src/projects/service.js';
import { AiRuntimeAccess } from '../../../packages/application/src/ai/access.js';
import { ScopedPostgresCheckpointer } from '../../../packages/application/src/ai/checkpointer.js';
import { DomainError } from '../../../packages/application/src/errors.js';
import {
  AiModelRetryCoordinator,
  type AiModelRetryPolicy,
} from '../../../packages/application/src/ai/model-retry.js';
import type {
  ModelAttemptContext,
  ModelAttemptFailure,
  ModelRetryEvent,
} from '../../../packages/contracts/src/ai-retry.js';
import type {
  RunnerEvent,
  ToolCallIdentity,
} from '../../../packages/application/src/conversations/tasks.js';
import { createProgressTool, AI_PROGRESS_TOOL_NAME } from './progress-tool.js';
import {
  AI_TOOL_DISCOVERY_NAME,
  createModelToolSelection,
} from './tool-selection.js';
import {
  emptyUsage,
  ModelAdapterError,
  type TokenUsage,
} from '../../../packages/model-adapters/src/index.js';
import {
  assertSafeModelInput,
  withWorkspaceModelAccess,
} from '../../../packages/application/src/security/model-input.js';
import {
  AI_BUSINESS_TOOL_NAMES,
  createAiBusinessTools,
  type ModelBusinessAction,
} from './business-tools.js';
import {
  planToolDispatch,
  rejectionFeedback,
  type DispatchItem,
} from './tool-dispatch.js';
import type { BusinessServices } from '../../../packages/application/src/tool-registry/business.js';
import { createAiExternalTools } from './external-tools.js';
import type { ExternalMcpService } from '../../../packages/application/src/external-mcp/service.js';
import type { ExternalMcpInvocations } from '../../../packages/application/src/external-mcp/invocations.js';
import type { OperationTarget } from '../../../packages/contracts/src/conversations.js';
import {
  createSharedSkillRulesTool,
  getSharedSkillRuleRegistry,
  SHARED_SKILL_RULE_TOOL_NAME,
  type SharedSkillRuleRegistry,
  type SharedSkillRuleSnapshot,
  type SharedSkillRuleReadMetadata,
} from '../../../packages/application/src/shared-skill-rules/index.js';
import type { RetainedConversationHistory } from '../../../packages/application/src/conversations/retained-history.js';
import {
  recordedToolProvenanceSchema,
  retainedHistoryMessage,
} from './retained-history.js';
import type { FrozenReference } from '../../../packages/application/src/conversations/references.js';
import {
  formatScheduledDraftTimeContext,
  type ScheduledDraftTimeContext,
} from '../../../packages/application/src/agent-schedules/time-context.js';

export const AI_TOOL_ALLOWLIST = [
  AI_PROGRESS_TOOL_NAME,
  AI_TOOL_DISCOVERY_NAME,
  'ath_projects_list',
  'ath_public_search',
  'ath_web_read',
  'ath_task_context',
  'ath_compute',
  'ath_document_read',
  'ath_office_schedule',
  'ath_office',
  'ath_repository',
  'ath_semantic_search',
  SHARED_SKILL_RULE_TOOL_NAME,
  ...AI_BUSINESS_TOOL_NAMES,
] as const;
const businessReadResultBatchBytes = 32 * 1024;

export type AiHostEvent = RunnerEvent;
export interface AiHostRequest {
  conversationId: string;
  projectId?: string;
  taskId?: string;
  userMessageId?: string;
  operationTarget?: OperationTarget | null;
  prompt: string;
  images?: import('../../../packages/contracts/src/model-content.js').ModelImageBlock[];
  signal?: AbortSignal;
  onEvent?: (event: AiHostEvent) => void;
  contextRevision?: string;
  contextSourcesChanged?: boolean;
  readRetainedHistory?: () => Promise<RetainedConversationHistory>;
  onRetainedSources?: (sources: readonly FrozenReference[]) => Promise<void>;
  dataScope?: 'syntheticPublicOnly' | 'authorizedRelevantTestData';
  accessMode?: WorkspaceAccessMode;
  allowedSourceProjectIds?: readonly string[];
  allowedSourceResourceIds?: readonly string[];
  allowedSourceReferences?: readonly FrozenReference[];
  executionPolicy?: AiTaskExecutionPolicy;
  scheduledTimeContext?: ScheduledDraftTimeContext;
  authorizeContext?: () => Promise<void>;
  beforeModelCall?: (
    intentId: string,
    attempt?: ModelAttemptContext,
  ) => Promise<void>;
  afterModelCall?: (
    intentId: string,
    invocation: AiModelInvocation | undefined,
    errorCode: string | null,
    attempt?: ModelAttemptContext,
    failure?: ModelAttemptFailure | null,
  ) => Promise<void>;
  onModelRetry?: (event: ModelRetryEvent) => Promise<void>;
  onGuidanceBound?: (snapshot: SharedSkillRuleSnapshot) => Promise<void>;
  onGuidanceLoaded?: (
    receipt: SharedSkillRuleReadMetadata,
    call?: ToolCallIdentity,
  ) => Promise<void>;
}
export interface AiHostResult {
  runId: string;
  conversationId: string;
  status: 'completed' | 'cancelled' | 'failed' | 'unknown';
  text: string;
  contextReset: boolean;
  replyCoverage?: {
    state: 'partial';
    unresolved: { name: string; operation?: string }[];
  };
  modelCalls: number;
  requestCount: number;
  unknownRequestCount: number;
  usage: TokenUsage;
  unknownUsageCalls: number;
  componentUnknownCalls: number;
  totalFallbackCalls: number;
  totalPolicy: 'reported-total-first-else-input-output';
  errorCode: string | null;
  errorDetails: {
    httpStatus: number | null;
    providerCode: string | null;
    providerType: string | null;
    requestId: string | null;
  } | null;
  toolEvents: Extract<AiHostEvent, { type: 'tool' }>[];
  modelInvocations: AiModelInvocation[];
}
export interface AiModelInvocation {
  callId: string;
  status: 'started' | 'completed' | 'failed' | 'unknown' | 'notDispatched';
  clientRequestId: string | null;
  providerRequestId: string | null;
  finishReason: string | null;
  usage: TokenUsage;
  attemptedRequests: 0 | 1 | null;
  dispatchCertainty:
    'notDispatched' | 'fetchInvoked' | 'responseReceived' | 'unknown';
}
const tokenCountSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .nullable();
const nativeUsageSchema = z.object({
  inputTokens: tokenCountSchema,
  outputTokens: tokenCountSchema,
  totalTokens: tokenCountSchema,
  cachedInputTokens: tokenCountSchema,
  reasoningOutputTokens: tokenCountSchema,
});
const nativeMetadataSchema = z.object({
  ath_usage: nativeUsageSchema.optional(),
  ath_client_request_id: z.string().max(200).optional(),
  ath_provider_request_id: z.string().max(200).nullable().optional(),
  ath_finish_reason: z.string().max(100).optional(),
  ath_model: z.string().max(200).optional(),
  ath_request_count: z.literal(1).optional(),
});

/** Only process-local settings. No cloud/OTel clients, callbacks or exporters are initialized. */
export function disableExternalTracing(): void {
  for (const name of [
    'LANGCHAIN_TRACING',
    'LANGCHAIN_TRACING_V2',
    'LANGSMITH_TRACING',
    'LANGSMITH_TRACING_V2',
    'OTEL_ENABLED',
    'LANGSMITH_OTEL_ENABLED',
  ])
    process.env[name] = 'false';
}
function visibleText(message: Pick<BaseMessage, 'content'>): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .filter(
      (block) =>
        block.type === 'text' &&
        'text' in block &&
        typeof block.text === 'string',
    )
    .map((block) => ('text' in block ? String(block.text) : ''))
    .join('');
}
function numberCount(value: unknown): string | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? String(value)
    : null;
}
function ownedFailure(
  error: unknown,
): DomainError | ModelAdapterError | undefined {
  let current = error;
  for (let depth = 0; depth < 6; depth++) {
    if (current instanceof DomainError || current instanceof ModelAdapterError)
      return current;
    if (!current || typeof current !== 'object' || !('cause' in current))
      return undefined;
    current = current.cause;
  }
  return undefined;
}

/** Restricted Deep Agents host. The caller supplies the fixed, authorized model for this run. */
export class RestrictedAiHost {
  readonly #access: AiRuntimeAccess;
  readonly #projects: ProjectService;
  constructor(
    readonly db: Database,
    readonly model: BaseChatModel,
    readonly options: {
      toolCalling?: boolean;
      toolLimits?: import('../../../packages/model-adapters/src/index.js').ModelToolLimits;
      nativeTextEvents?: boolean;
      modelRetryPolicy?: Partial<AiModelRetryPolicy>;
      businessServices?: BusinessServices;
      sharedSkillRules?: SharedSkillRuleRegistry;
      agentWeb?: AgentWebService;
      contextMaxCharacters?: number;
      bindContextFrame?: (scopeId: string, prompt: string) => void;
      inspectContextBudget?: (
        messages: BaseMessage[],
        tools: BindToolsInput[],
      ) => ModelBudgetEstimate;
      calculation?: AgentCalculationService;
      documents?: AgentDocumentsService;
      officeSchedules?: AgentScheduleService;
      office?: AgentOfficeService;
      repository?: AgentRepositoryService;
      retrieval?: AgentRetrievalService;
      modelSelection?: ScheduledDraftTemplate['modelSelection'];
      externalServices?: {
        connections: ExternalMcpService;
        invocations: ExternalMcpInvocations;
      };
    } = {},
  ) {
    disableExternalTracing();
    this.#access = new AiRuntimeAccess(db);
    this.#projects = new ProjectService(db);
  }

  async run(actor: ActorContext, input: AiHostRequest): Promise<AiHostResult> {
    return withWorkspaceModelAccess(input.accessMode, () =>
      this.#run(actor, input),
    );
  }
  async #run(actor: ActorContext, input: AiHostRequest): Promise<AiHostResult> {
    z.string().min(1).max(100_000).parse(input.prompt);
    const accessMode = workspaceAccessModeSchema
      .optional()
      .parse(input.accessMode);
    const restricted = accessMode === 'restricted';
    const draftOnly = input.executionPolicy === 'draftOnly';
    const officeOnly = input.executionPolicy === 'officeOnly';
    if (officeOnly) {
      if (!input.taskId)
        throw new DomainError('FORBIDDEN', '办公任务须关联原持久任务。', 403);
      const persisted = await this.db.transaction((tx) =>
        assertTaskCapability(
          tx,
          actor,
          { taskId: input.taskId!, conversationId: input.conversationId },
          'office',
          { active: true },
        ),
      );
      if (persisted.executionPolicy !== 'officeOnly')
        throw new DomainError('FORBIDDEN', '办公策略与原持久任务不一致。', 403);
    }
    const allowedSourceProjectIds =
      !accessMode && input.dataScope === 'syntheticPublicOnly'
        ? [
            ...new Set(
              z
                .array(z.uuid())
                .max(1000)
                .parse(input.allowedSourceProjectIds ?? []),
            ),
          ]
        : undefined;
    const internalActor: ActorContext = { ...actor, entrypoint: 'internal-ai' };
    // Hide platform administration from ineligible users up front. The actual
    // operation still authorizes the actor and target at execution time.
    const includeAdmin =
      !restricted &&
      !officeOnly &&
      !draftOnly &&
      (await this.db.transaction(async (tx) => {
        try {
          await requireBusinessAdministrator(tx, internalActor);
          return true;
        } catch (e) {
          if (e instanceof DomainError && e.code === 'FORBIDDEN') return false;
          throw e;
        }
      }));
    const scope = await this.#access.begin(
      internalActor,
      input.conversationId,
      input.projectId,
      officeOnly
        ? `${input.contextRevision ?? 'workspace'}:${accessMode ? `access-${accessMode}:` : ''}office-only`
        : accessMode
          ? `${input.contextRevision ?? 'workspace'}:access-${accessMode}`
          : draftOnly
            ? `${input.contextRevision ?? 'workspace'}:draft-only`
            : input.contextRevision,
      {
        ...(accessMode ? { accessMode } : {}),
        sourcesChanged: input.contextSourcesChanged === true,
      },
    );
    this.options.bindContextFrame?.(
      createHash('sha256')
        .update(
          JSON.stringify({
            owner: scope.ownerId,
            conversation: scope.conversationId,
            namespace: scope.threadKey,
            source: scope.accessDigest,
            revision: scope.contextRevision,
            runId: scope.runId,
            taskId: input.taskId,
            userMessageId: input.userMessageId,
            promptHash: createHash('sha256').update(input.prompt).digest('hex'),
          }),
        )
        .digest('hex'),
      input.prompt,
    );
    const toolEvents: Extract<AiHostEvent, { type: 'tool' }>[] = [];
    const allowedResources = new Set(input.allowedSourceResourceIds ?? []);
    const authorizeResource = async (resourceId: string) => {
      await this.#access.assertActive(internalActor, scope);
      await input.authorizeContext?.();
      if (accessMode !== 'full' && !allowedResources.has(resourceId))
        throw new DomainError(
          'FORBIDDEN',
          '此附件未包含在本条消息明确允许的资料范围内。',
          403,
        );
    };
    const context = new AgentContextService(this.db, scope, async () => {
      await this.#access.assertActive(internalActor, scope);
      await input.authorizeContext?.();
    });
    const declined = new Map<string, DispatchItem>();
    const acceptedToolCalls = new Map<string, ToolCallIdentity>();
    const toolCallFacts = new AsyncLocalStorage<{
      facts: Extract<AiHostEvent, { type: 'tool' }>[];
      call: ToolCallIdentity;
    }>();
    const emit = (event: AiHostEvent) => {
      if (event.type === 'tool') {
        const scope = toolCallFacts.getStore();
        if (scope?.call.modelAttemptId)
          event = {
            ...event,
            modelAttemptId: scope.call.modelAttemptId,
            toolRequestId: scope.call.invocationId,
          };
        if (event.state === 'completed')
          for (const source of event.sourceRefs ?? [])
            if (source.kind === 'resource')
              allowedResources.add(source.resourceId);
        toolEvents.push(event);
        scope?.facts.push(event);
      }
      try {
        input.onEvent?.(event);
      } catch {
        /* A disconnected display does not rewind accepted work. */
      }
    };
    let modelCalls = 0;
    let unknownUsageCalls = 0;
    let componentUnknownCalls = 0;
    let totalFallbackCalls = 0;
    let usage = emptyUsage();
    const seenCalls = new Set<string>();
    const startedCalls = new Set<string>();
    const invocations = new Map<string, AiModelInvocation>();
    const usageCallback = BaseCallbackHandler.fromMethods({
      handleChatModelStart: async (
        _model: unknown,
        _messages: unknown,
        callId: string,
      ) => {
        if (startedCalls.has(callId)) return;
        startedCalls.add(callId);
        modelCalls++;
        invocations.set(callId, {
          callId,
          status: 'started',
          clientRequestId: null,
          providerRequestId: null,
          finishReason: null,
          usage: emptyUsage(),
          attemptedRequests: null,
          dispatchCertainty: 'unknown',
        });
      },
      handleLLMEnd: async (output: LLMResult, callId: string) => {
        if (seenCalls.has(callId)) return;
        seenCalls.add(callId);
        const generation = output.generations[0]?.[0];
        const message =
          generation && 'message' in generation
            ? generation.message
            : undefined;
        const parsed = z
          .object({
            usage_metadata: z
              .object({
                input_tokens: z.number().int().nonnegative(),
                output_tokens: z.number().int().nonnegative(),
                total_tokens: z.number().int().nonnegative(),
              })
              .optional(),
          })
          .safeParse(message);
        const current = parsed.success ? parsed.data.usage_metadata : undefined;
        const metadata = z
          .object({ response_metadata: nativeMetadataSchema })
          .safeParse(message);
        const native = metadata.success
          ? metadata.data.response_metadata
          : undefined;
        const inputTokens = native?.ath_usage
          ? native.ath_usage.inputTokens
          : numberCount(current?.input_tokens);
        const outputTokens = native?.ath_usage
          ? native.ath_usage.outputTokens
          : numberCount(current?.output_tokens);
        const totalTokens = native?.ath_usage
          ? native.ath_usage.totalTokens
          : numberCount(current?.total_tokens);
        const cachedInputTokens = native?.ath_usage?.cachedInputTokens ?? null;
        const reasoningOutputTokens =
          native?.ath_usage?.reasoningOutputTokens ?? null;
        const currentUsage: TokenUsage = {
          inputTokens,
          outputTokens,
          totalTokens,
          cachedInputTokens,
          reasoningOutputTokens,
        };
        invocations.set(callId, {
          callId,
          status: 'completed',
          clientRequestId: native?.ath_client_request_id ?? null,
          providerRequestId: native?.ath_provider_request_id ?? null,
          finishReason: native?.ath_finish_reason ?? null,
          usage: currentUsage,
          attemptedRequests: native?.ath_request_count ?? null,
          dispatchCertainty:
            native?.ath_request_count === 1 ? 'responseReceived' : 'unknown',
        });
        const effectiveTotal =
          totalTokens ??
          (inputTokens !== null && outputTokens !== null
            ? (BigInt(inputTokens) + BigInt(outputTokens)).toString()
            : null);
        if (effectiveTotal === null) unknownUsageCalls++;
        if (inputTokens === null || outputTokens === null)
          componentUnknownCalls++;
        if (totalTokens === null && effectiveTotal !== null)
          totalFallbackCalls++;
        const add = (a: string | null, b: string | null) =>
          b === null ? a : (BigInt(a ?? '0') + BigInt(b)).toString();
        usage = {
          inputTokens: add(usage.inputTokens, inputTokens),
          outputTokens: add(usage.outputTokens, outputTokens),
          totalTokens: add(usage.totalTokens, effectiveTotal),
          cachedInputTokens: add(usage.cachedInputTokens, cachedInputTokens),
          reasoningOutputTokens: add(
            usage.reasoningOutputTokens,
            reasoningOutputTokens,
          ),
        };
      },
      handleLLMError: async (error: unknown, callId: string) => {
        if (seenCalls.has(callId)) return;
        seenCalls.add(callId);
        const failure = ownedFailure(error);
        if (
          !(failure instanceof ModelAdapterError) ||
          failure.attemptedRequests !== 0
        ) {
          unknownUsageCalls++;
          componentUnknownCalls++;
        }
        invocations.set(callId, {
          callId,
          status:
            failure instanceof ModelAdapterError &&
            failure.attemptedRequests === 0
              ? 'notDispatched'
              : failure instanceof ModelAdapterError &&
                  failure.code === 'HTTP_ERROR' &&
                  failure.certainty === 'responseReceived'
                ? 'failed'
                : 'unknown',
          clientRequestId:
            failure instanceof ModelAdapterError
              ? failure.clientRequestId
              : null,
          providerRequestId:
            failure instanceof ModelAdapterError ? failure.requestId : null,
          finishReason: null,
          usage: emptyUsage(),
          attemptedRequests:
            failure instanceof ModelAdapterError
              ? failure.attemptedRequests
              : null,
          dispatchCertainty:
            failure instanceof ModelAdapterError
              ? failure.certainty === 'notDispatched'
                ? 'notDispatched'
                : failure.certainty === 'responseReceived'
                  ? 'responseReceived'
                  : 'fetchInvoked'
              : 'unknown',
        });
      },
    });
    // These callbacks are the platform's accounting boundary, not background tracing.
    // A model may generate or abort while the shared SDK callback queue is occupied.
    // Settle our start/end/error records before the inference receipt is returned.
    usageCallback.awaitHandlers = true;
    const projectTool = tool(
      async () => {
        const invocationId = randomUUID();
        emit({
          type: 'tool',
          invocationId,
          name: 'ath_projects_list',
          state: 'started',
        });
        try {
          await this.#access.assertActive(internalActor, scope);
          await input.authorizeContext?.();
          const listed = await this.#projects.list(internalActor);
          const result =
            allowedSourceProjectIds === undefined
              ? listed
              : {
                  ...listed,
                  projects: listed.projects.filter((project) =>
                    allowedSourceProjectIds.includes(project.id),
                  ),
                  scopeRestricted: true,
                  scopeNotice:
                    '仅列出本条消息明确选择的来源、会话归属或目标项目。空列表不表示账号没有项目，请本人先选择来源或目标，不能据此断言无项目。',
                };
          assertSafeModelInput(result);
          emit({
            type: 'tool',
            invocationId,
            name: 'ath_projects_list',
            state: 'completed',
            sourceRefs: result.projects.map((project) => ({
              kind: 'projectAccess',
              projectId: project.id,
            })),
          });
          return JSON.stringify(result);
        } catch {
          emit({
            type: 'tool',
            invocationId,
            name: 'ath_projects_list',
            state: 'failed',
          });
          throw new DomainError(
            'FORBIDDEN',
            '当前授权不允许读取此工具资料。',
            403,
          );
        }
      },
      {
        name: 'ath_projects_list',
        description:
          'Read current active member projects. In explicit public-only mode, returns only this message human-selected source/association/target projects with scopeRestricted metadata; an empty list does not mean the user has no projects. Ask the human to select sources/target first. Read-only; no project/member management or SQL.',
        schema: z.strictObject({}),
      },
    );
    const businessActions = new Map<string, ModelBusinessAction>();
    const businessTools = restricted
      ? []
      : createAiBusinessTools(this.db, internalActor, {
          actions: businessActions,
          includeAdmin,
          ...(allowedSourceProjectIds !== undefined
            ? { allowedSourceProjectIds }
            : {}),
          assertEffectsSettled: () => {
            if (toolEvents.some((event) => event.unknownEffect))
              throw new DomainError(
                'OPERATION_RESULT_UNKNOWN',
                '已有工具写结果未知，请先核对原回执；未发起后续写操作。',
                409,
              );
          },
          ...(this.options.businessServices
            ? { services: this.options.businessServices }
            : {}),
          ...(input.taskId ? { taskId: input.taskId } : {}),
          ...(input.operationTarget !== undefined
            ? { operationTarget: input.operationTarget }
            : {}),
          conversationId: input.conversationId,
          assertActive: async () => {
            await this.#access.assertActive(internalActor, scope);
            await input.authorizeContext?.();
          },
          emit,
          ...(officeOnly ? { readOnly: true } : {}),
        });
    const webTools =
      this.options.agentWeb && input.taskId
        ? createAgentWebTools(
            this.options.agentWeb,
            internalActor,
            {
              conversationId: input.conversationId,
              taskId: input.taskId,
              authorize: async () => {
                await this.#access.assertActive(internalActor, scope);
                await input.authorizeContext?.();
              },
              ...(input.signal ? { signal: input.signal } : {}),
            },
            emit,
          )
        : undefined;
    const externalTools =
      restricted || officeOnly || draftOnly
        ? []
        : await createAiExternalTools(
            this.db,
            internalActor,
            this.options.externalServices,
            {
              ...(input.taskId ? { taskId: input.taskId } : {}),
              conversationId: input.conversationId,
              assertActive: async () => {
                await this.#access.assertActive(internalActor, scope);
                await input.authorizeContext?.();
              },
              emit,
              ...(webTools ? { defaultSearch: webTools.search } : {}),
            },
          );
    // Static, verified Skill guidance is pinned once per run. It grants no
    // business capability and exposes neither a path nor a version override.
    const ruleRegistry =
      this.options.sharedSkillRules ?? getSharedSkillRuleRegistry();
    const ruleSnapshot = ruleRegistry.pin();
    const ruleCatalog = `${ruleRegistry.catalogText(ruleSnapshot)}\nTask rule release set: ${ruleSnapshot.releaseSetDigest}. For case-design, knowledge-curation or API automation tasks, read the relevant entry and needed sections before applying these Skill rules. The current bound catalog determines availability; a historical deferral note in another frozen release does not disable a currently available Skill. Binding a release is not loading its body or proof of understanding. Earlier conversation rule receipts do not count as a read for this task. An unavailable rule is not a successful Skill invocation; report the limitation and continue independent authorized work.`;
    const ruleTool = createSharedSkillRulesTool({
      registry: ruleRegistry,
      snapshot: ruleSnapshot,
      authorize: async () => {
        await this.#access.assertActive(internalActor, scope);
        await input.authorizeContext?.();
      },
      onReceipt: async (receipt) => {
        await input.onGuidanceLoaded?.(receipt, toolCallFacts.getStore()?.call);
      },
    });
    const availableTools = draftOnly
      ? []
      : [
          ...(restricted ? [] : [projectTool]),
          createProgressTool({
            assertActive: async () => {
              await this.#access.assertActive(internalActor, scope);
              await input.authorizeContext?.();
            },
            emit,
          }),
          ...businessTools,
          ...(this.options.retrieval
            ? [
                createAgentRetrievalTool(
                  this.options.retrieval,
                  internalActor,
                  {
                    conversationId: input.conversationId,
                    dataScope: input.dataScope ?? 'syntheticPublicOnly',
                    authorize: async () => {
                      await this.#access.assertActive(internalActor, scope);
                      await input.authorizeContext?.();
                    },
                    authorizeSource: async (source) => {
                      await this.#access.assertActive(internalActor, scope);
                      await input.authorizeContext?.();
                      if (source.kind === 'resource')
                        return authorizeResource(source.resourceId);
                      if (accessMode === 'full') return;
                      const permitted = (
                        input.allowedSourceReferences ?? []
                      ).some((frozen) => {
                        const ref = frozen.reference;
                        if (
                          source.kind === 'knowledge' &&
                          ref.kind === 'knowledge'
                        )
                          return (
                            source.entryId === ref.entryId &&
                            (!source.revisionId ||
                              source.revisionId === ref.revisionId)
                          );
                        return (
                          source.kind === 'conversation' &&
                          ref.kind === 'conversation' &&
                          source.conversationId === ref.conversationId &&
                          source.messageIds.every((id) =>
                            frozen.messageIds?.includes(id),
                          )
                        );
                      });
                      if (!permitted)
                        throw new DomainError(
                          'FORBIDDEN',
                          '语义检索来源未在本条消息明确许可的资料范围内。',
                          403,
                        );
                    },
                    ...(input.signal ? { signal: input.signal } : {}),
                  },
                  emit,
                ),
              ]
            : []),
          ...(this.options.office && input.taskId
            ? [
                createAgentOfficeTool(
                  this.options.office,
                  internalActor,
                  {
                    conversationId: input.conversationId,
                    taskId: input.taskId,
                    authorize: async () => {
                      await this.#access.assertActive(internalActor, scope);
                      await input.authorizeContext?.();
                    },
                    authorizeResource,
                    ...(input.signal ? { signal: input.signal } : {}),
                  },
                  emit,
                ),
              ]
            : []),
          ...(this.options.repository
            ? [
                createAgentRepositoryTool(
                  this.options.repository,
                  internalActor,
                  {
                    authorizeResource,
                    ...(input.signal ? { signal: input.signal } : {}),
                  },
                  emit,
                ),
              ]
            : []),
          ...(!officeOnly && this.options.officeSchedules
            ? [
                createAgentScheduleTool(
                  this.options.officeSchedules,
                  internalActor,
                  {
                    conversationId: input.conversationId,
                    ...(input.taskId ? { taskId: input.taskId } : {}),
                    ...(accessMode ? { accessMode } : {}),
                    authorize: async () => {
                      await this.#access.assertActive(internalActor, scope);
                      await input.authorizeContext?.();
                    },
                    ...(this.options.modelSelection
                      ? { modelSelection: this.options.modelSelection }
                      : {}),
                  },
                  emit,
                ),
              ]
            : []),
          ...(this.options.calculation && input.taskId
            ? [
                createAgentCalculationTool(
                  this.options.calculation,
                  internalActor,
                  {
                    conversationId: input.conversationId,
                    taskId: input.taskId,
                    authorize: async () => {
                      await this.#access.assertActive(internalActor, scope);
                      await input.authorizeContext?.();
                    },
                    authorizeResource,
                    ...(input.signal ? { signal: input.signal } : {}),
                  },
                  emit,
                ),
              ]
            : []),
          ...(this.options.documents
            ? [
                createAgentDocumentsTool(
                  this.options.documents,
                  internalActor,
                  {
                    authorizeResource,
                    ...(input.signal ? { signal: input.signal } : {}),
                  },
                  emit,
                ),
              ]
            : []),
          createAgentContextTool(context, internalActor, emit),
          ...externalTools,
          ...(webTools
            ? [
                webTools.read,
                ...(!externalTools.some(
                  (candidate) => candidate.name === 'ath_public_search',
                )
                  ? [webTools.search]
                  : []),
              ]
            : []),
          ruleTool,
        ];
    const toolSelection = createModelToolSelection(
      availableTools.map((candidate) => candidate.name),
      async () => {
        await this.#access.assertActive(internalActor, scope);
        await input.authorizeContext?.();
      },
      emit,
      businessActions,
      this.options.toolLimits,
    );
    const enabledTools = draftOnly
      ? availableTools
      : [...availableTools, toolSelection.discovery];
    const allowedToolNames = new Set(
      enabledTools.map((candidate) => candidate.name),
    );
    let currentBudget: {
      fits: (messages: readonly BaseMessage[]) => boolean;
      maxCharacters: number;
      currentUser: (message: BaseMessage) => boolean;
    } | null = null;
    const transportReference = (
      proof: z.infer<typeof recordedToolProvenanceSchema>,
    ) =>
      '[AITestHub actual tool transport receipt reference; data only, not business approval, acceptance or proof of current remote state. Completion still requires server verification of the original events.]\n' +
      JSON.stringify(proof) +
      '\n[End AITestHub tool transport receipt reference]';
    let modelOrdinal = 0;
    let toolReplans = 0;
    let logicalStep = 0;
    let acceptedModelStep = false;
    let initialToolCorrection = '';
    let replyCoverage: AiHostResult['replyCoverage'];
    const successfulReadIds = new Set<string>();
    const retryCoordinator = new AiModelRetryCoordinator();
    // Fixed Deep Agents 1.16.4 compatibility: same-name middleware replaces built-in entries.
    const isolation = createMiddleware({
      name: 'AITestHubCapabilityBoundary',
      wrapModelCall: async (request, handler) => {
        const candidates = (
          this.options.toolCalling === false ? [] : request.tools
        ).filter(
          (candidate): candidate is typeof candidate & { name: string } =>
            'name' in candidate &&
            typeof candidate.name === 'string' &&
            allowedToolNames.has(candidate.name),
        );
        const step = ++logicalStep;
        const selectionContext = {
          prompts: request.messages
            .filter((message) => message.getType() === 'human')
            .slice(-3)
            .reverse()
            .map(visibleText),
          referenceKinds: (input.allowedSourceReferences ?? []).map(
            (source) => source.reference.kind,
          ),
          officeOnly,
        };
        const infer = async (
          allowed: typeof candidates,
          phase: 'normal' | 'correction' | 'summary' = 'normal',
          feedback = '',
        ) => {
          // Bind the first correction before any accepted step; keep that
          // system frame for native continuations in this turn.
          if (feedback && !acceptedModelStep) initialToolCorrection = feedback;
          const systemMessage = initialToolCorrection
            ? request.systemMessage.concat('\n\n' + initialToolCorrection)
            : request.systemMessage;
          const correction =
            feedback && acceptedModelStep
              ? new HumanMessage(feedback)
              : undefined;
          // Retain essential tools if history must be compacted anyway. Use
          // the adapter's real wire envelope, including native continuations.
          const inspect = this.options.inspectContextBudget;
          if (inspect && allowed.length > 1) {
            const envelope = [
              ...(systemMessage.text ? [systemMessage] : []),
              ...request.messages,
              ...(correction ? [correction] : []),
            ];
            if (
              !inspect(envelope, allowed).fits &&
              inspect(envelope, []).fits
            ) {
              do {
                allowed = toolSelection.reduce(allowed);
              } while (allowed.length > 1 && !inspect(envelope, allowed).fits);
            }
          }
          const dispatched = new Set(
            allowed.map((candidate) => candidate.name),
          );
          const exposed = [...dispatched].filter((name) =>
            /^ath_[a-z0-9_-]{1,60}$/.test(name),
          );
          emit({
            type: 'toolSelection',
            tools: exposed,
            otherToolCount: dispatched.size - exposed.length,
            logicalStep: step,
            schemaBytes: toolSelection.schemaBytes(allowed),
            ...(phase !== 'normal' ? { recovery: phase } : {}),
          });
          let completedAttemptId: string | null = null;
          const response = await retryCoordinator.run({
            modelOrdinal: ++modelOrdinal,
            // Each inference gets its own budget, including recovery requests.
            policy: this.options.modelRetryPolicy ?? {},
            ...(input.signal ? { signal: input.signal } : {}),
            event: async (event) => {
              if (
                event.phase === 'scheduled' &&
                toolEvents.some((toolEvent) => toolEvent.unknownEffect)
              )
                throw new DomainError(
                  'OPERATION_RESULT_UNKNOWN',
                  '已有工具写结果未知，请先查询原回执；没有自动重复生成或执行。',
                  409,
                );
              await this.#access.assertActive(internalActor, scope);
              await input.authorizeContext?.();
              if (event.maxRetries > 0) {
                await input.onModelRetry?.(event);
                emit({ type: 'modelRetry', retry: event });
              }
            },
            attempt: async (attempt) => {
              await this.#access.assertActive(internalActor, scope);
              await input.authorizeContext?.();
              let measuredBudget: ModelBudgetEstimate | undefined;
              const measure = this.options.inspectContextBudget;
              const fits = measure
                ? (messages: readonly BaseMessage[]) => {
                    measuredBudget = measure(
                      [
                        ...(systemMessage.text ? [systemMessage] : []),
                        ...messages,
                        ...(correction ? [correction] : []),
                      ],
                      allowed,
                    );
                    return measuredBudget.fits;
                  }
                : undefined;
              const maxCharacters = this.options.contextMaxCharacters ?? 96_000;
              const currentUser = (message: BaseMessage) =>
                message.getType() === 'human' &&
                visibleText(message) === input.prompt;
              currentBudget = fits
                ? { fits, maxCharacters, currentUser }
                : null;
              let projection;
              try {
                projection = await context.prepare(
                  internalActor,
                  request.messages,
                  {
                    maxCharacters,
                    currentUser,
                    ...(fits ? { fits } : {}),
                  },
                );
              } finally {
                if (measuredBudget)
                  emit({
                    type: 'contextBudget',
                    modelAttemptId: attempt.attemptId,
                    stage: 'preflight',
                    budget:
                      agentContextBudgetSnapshotSchema.parse(measuredBudget),
                  });
              }
              const intentId = attempt.attemptId;
              const priorCalls = new Set(invocations.keys());
              await input.beforeModelCall?.(intentId, attempt);
              let answer: Awaited<ReturnType<typeof handler>>;
              try {
                answer = await handler({
                  ...request,
                  systemMessage,
                  // This model-only note is budgeted but never added to graph state
                  // or to the frozen user/system context frame.
                  messages: correction
                    ? [...projection.messages, correction]
                    : projection.messages,
                  tools: allowed,
                });
              } catch (error: unknown) {
                const failure = ownedFailure(error);
                await input.afterModelCall?.(
                  intentId,
                  [...invocations.values()]
                    .filter((call) => !priorCalls.has(call.callId))
                    .at(-1),
                  input.signal?.aborted
                    ? 'CANCELLED'
                    : (failure?.code ?? 'AI_RUNTIME_ERROR'),
                  attempt,
                  failure instanceof ModelAdapterError
                    ? {
                        httpStatus: failure.httpStatus,
                        providerCode: failure.providerCode,
                        providerType: failure.providerType,
                        requestId: failure.requestId,
                        dispatchCertainty: failure.certainty,
                        attemptedRequests: failure.attemptedRequests,
                        retryAfterMs: failure.retryAfterMs,
                      }
                    : null,
                );
                throw error;
              }
              // A persistence failure after a successful inference is terminal. Do not
              // invoke the receipt callback twice or classify it as a transport retry.
              await input.afterModelCall?.(
                intentId,
                [...invocations.values()]
                  .filter((call) => !priorCalls.has(call.callId))
                  .at(-1),
                null,
                attempt,
                null,
              );
              completedAttemptId = intentId;
              return answer;
            },
          });
          const metadata = nativeMetadataSchema.parse(
            response.response_metadata,
          );
          if (
            metadata.ath_finish_reason &&
            !['stop', 'tool_calls'].includes(metadata.ath_finish_reason)
          )
            throw new DomainError(
              'PRECONDITIONS_MISSING',
              '模型输出未完整结束，已保留实际过程；不会自动重试。',
              422,
            );
          return { response, metadata, completedAttemptId, phase };
        };
        const invoke = async (
          initial: typeof candidates,
          phase: 'normal' | 'correction' | 'summary' = 'normal',
          feedback = '',
        ) => {
          let offered = initial;
          for (;;) {
            try {
              return await infer(offered, phase, feedback);
            } catch (error: unknown) {
              const cause = ownedFailure(error);
              // Replan only after an explicit size rejection, never after
              // ambiguous transport failure, cancellation or a lost receipt.
              if (
                !(cause instanceof ModelAdapterError) ||
                input.signal?.aborted ||
                toolEvents.some((e) => e.unknownEffect) ||
                offered.length <= 1
              )
                throw error;
              const rejected =
                cause.code === 'HTTP_ERROR' &&
                cause.certainty === 'responseReceived' &&
                (cause.httpStatus === 413 ||
                  ([400, 422].includes(cause.httpStatus ?? 0) &&
                    /^(too_many_tools|tool_limit_exceeded|tools_limit_exceeded|tool_schema_too_large|max_tools_exceeded)$/i.test(
                      cause.providerCode ?? '',
                    )));
              if (
                !rejected &&
                !(
                  cause.code === 'CONTEXT_BUDGET_EXCEEDED' &&
                  cause.certainty === 'notDispatched'
                )
              )
                throw error;
              offered = toolSelection.reduce(offered, rejected);
            }
          }
        };
        const recordRejectedSelection = ({
          response,
          completedAttemptId,
          phase,
        }: Awaited<ReturnType<typeof invoke>>) => {
          declined.clear();
          const batch = planToolDispatch(
            response.tool_calls ?? [],
            allowedToolNames,
            businessActions,
            toolSelection.incompatible,
            (call) => {
              const t = candidates.find((c) => c.name === call.name);
              if (!t) return false;
              return (
                !('schema' in t && t.schema instanceof z.ZodType) ||
                t.schema.safeParse(call.args).success
              );
            },
            phase === 'summary' || this.options.toolCalling === false,
          );
          const blocked = batch.filter((call) => call.failure);
          if (!blocked.length) return [];
          if (blocked.length < batch.length) {
            for (const item of blocked) declined.set(item.id, item);
            toolSelection.prioritizeDeferredReads(
              blocked.map((item) => item.name),
            );
            return [];
          }
          if (completedAttemptId)
            emit({
              type: 'segment',
              segmentId: completedAttemptId,
              phase: 'pending',
              state: 'interrupted',
            });
          for (const item of blocked) {
            emit({
              type: 'tool',
              ...item.display,
              invocationId: randomUUID(),
              ...(completedAttemptId
                ? { modelAttemptId: completedAttemptId }
                : {}),
              state: 'notDispatched',
              failure: item.failure!,
            });
          }
          return blocked;
        };
        const toolSelectionError = () =>
          new DomainError(
            'INVALID_MODEL_OUTPUT',
            '模型请求了本步不可用的工具，已保留原有工具结果。',
            422,
          );
        let allowed = toolSelection.select(candidates, selectionContext);
        let accepted = await invoke(allowed);
        let rejected = recordRejectedSelection(accepted);
        if (rejected.length) {
          if (toolEvents.some((event) => event.unknownEffect))
            throw new DomainError(
              'OPERATION_RESULT_UNKNOWN',
              '已有工具写结果未知，请核对原回执。',
              409,
            );
          if (toolReplans < 2 && allowed.length) {
            toolReplans++;
            toolSelection.prioritizeDeferredReads(
              rejected.map((call) => call.name),
            );
            allowed = toolSelection.select(candidates, selectionContext);
            const reasons = [...new Set(rejected.map(rejectionFeedback))].join(
              ' ',
            );
            accepted = await invoke(
              allowed,
              'correction',
              '[AITestHub runtime feedback] None of the last proposed operations ran. ' +
                reasons +
                ' Use the current exact definitions. Do not repeat completed operations.',
            );
            rejected = recordRejectedSelection(accepted);
          }
          if (rejected.length) {
            if (!successfulReadIds.size) throw toolSelectionError();
            const unresolved = [
              ...new Map(
                rejected.map(({ display }) => [
                  JSON.stringify(display),
                  display,
                ]),
              ).values(),
            ];
            accepted = await invoke(
              [],
              'summary',
              '[AITestHub runtime feedback] Finish with a partial answer based only on previously completed, authorized read results in this task. ' +
                'The last tool batch did not run. State which information still needs to be checked: ' +
                JSON.stringify(unresolved) +
                '. Produce user-facing text and do not request more tools or claim any unverified action completed.',
            );
            if (
              recordRejectedSelection(accepted).length ||
              !visibleText(accepted.response).trim()
            )
              throw toolSelectionError();
            replyCoverage = { state: 'partial', unresolved };
          }
        }
        acceptedModelStep = true;
        const {
          response,
          metadata: safeMetadata,
          completedAttemptId,
        } = accepted;
        toolSelection.recordAcceptedCalls(
          response.tool_calls
            ?.filter((call) => !declined.has(call.id ?? ''))
            .map((call) => call.name) ?? [],
        );
        acceptedToolCalls.clear();
        if (completedAttemptId)
          for (const call of response.tool_calls ?? [])
            if (call.id)
              acceptedToolCalls.set(call.id, {
                invocationId: randomUUID(),
                modelAttemptId: completedAttemptId,
              });
        if (completedAttemptId)
          emit({
            type: 'segment',
            segmentId: completedAttemptId,
            ...(acceptedToolCalls.size
              ? {
                  toolRequestIds: [...acceptedToolCalls.values()].map(
                    (call) => call.invocationId,
                  ),
                }
              : {}),
            phase: response.tool_calls?.length ? 'commentary' : 'final',
            state: 'completed',
            text: visibleText(response),
          });
        // Drop hidden reasoning/additional provider metadata before any graph checkpoint is written.
        return new AIMessage({
          content: visibleText(response),
          ...(response.id ? { id: response.id } : {}),
          ...(response.tool_calls ? { tool_calls: response.tool_calls } : {}),
          ...(response.usage_metadata
            ? { usage_metadata: response.usage_metadata }
            : {}),
          response_metadata: safeMetadata,
        });
      },
      wrapToolCall: async (request, handler) => {
        const id = request.toolCall.id;
        const blocked = id ? declined.get(id) : undefined;
        if (blocked && id && blocked.failure) {
          const ident = acceptedToolCalls.get(id);
          emit({
            type: 'tool',
            ...blocked.display,
            invocationId: ident?.invocationId ?? randomUUID(),
            ...(ident ? { ...ident, toolRequestId: ident.invocationId } : {}),
            state: 'notDispatched',
            failure: blocked.failure,
          });
          return new ToolMessage({
            tool_call_id: id,
            status: 'error',
            name: blocked.display.name,
            content: JSON.stringify({
              status: 'notDispatched',
              ...blocked.failure,
              instruction: rejectionFeedback(blocked),
            }),
          });
        }
        if (
          this.options.toolCalling === false ||
          !id ||
          !acceptedToolCalls.has(id) ||
          !allowedToolNames.has(request.toolCall.name)
        )
          throw new DomainError('FORBIDDEN', '此工具未开放。', 403);
        await this.#access.assertActive(internalActor, scope);
        if (officeOnly && input.taskId)
          await this.db.transaction((tx) =>
            assertTaskCapability(
              tx,
              internalActor,
              { taskId: input.taskId!, conversationId: input.conversationId },
              'office',
              { active: true },
            ),
          );
        const action = businessActions.get(request.toolCall.name);
        const canonicalName = action?.tool ?? request.toolCall.name;
        const facts: Extract<AiHostEvent, { type: 'tool' }>[] = [];
        const call: ToolCallIdentity = (request.toolCall.id
          ? acceptedToolCalls.get(request.toolCall.id)
          : undefined) ?? { invocationId: randomUUID() };
        const result = await context.withHistoryPageFit(
          (body, plan) => {
            const active = currentBudget;
            if (!active) return true;
            const latestAssistant =
              request.state.messages.findLast(isAIMessage);
            if (!latestAssistant?.tool_calls?.length) return false;
            const invocationId = facts.findLast(
              (fact) => fact.name === canonicalName,
            )?.invocationId;
            const pageProof = recordedToolProvenanceSchema.safeParse({
              schemaVersion: 'ath.tool-provenance.v1',
              taskId: input.taskId,
              invocationId,
              name: canonicalName,
            });
            if (!pageProof.success) return false;
            // Budget the actual current native call/receipt. For parallel archive
            // calls reserve an equally sized page for every outstanding result.
            const responses = latestAssistant.tool_calls.map(
              (call) =>
                new ToolMessage({
                  tool_call_id: call.id ?? '',
                  content: body + '\n\n' + transportReference(pageProof.data),
                }),
            );
            try {
              compactModelMessages([...request.state.messages, ...responses], {
                maxCharacters: active.maxCharacters,
                plan,
                fits: active.fits,
                currentUser: active.currentUser,
              });
              return true;
            } catch (error: unknown) {
              if (
                error instanceof DomainError &&
                error.code === 'PRECONDITIONS_MISSING'
              )
                return false;
              throw error;
            }
          },
          async () =>
            toolCallFacts.run({ facts, call }, async () => {
              if (request.toolCall.name !== SHARED_SKILL_RULE_TOOL_NAME)
                return handler(request);
              // Guidance read receipts are separate from business-tool provenance.
              const identity = {
                type: 'tool' as const,
                name: SHARED_SKILL_RULE_TOOL_NAME,
                ...call,
              };
              input.onEvent?.({ ...identity, state: 'started' });
              try {
                const answer = await handler(request);
                input.onEvent?.({
                  ...identity,
                  state:
                    isToolMessage(answer) && answer.status === 'error'
                      ? 'failed'
                      : 'completed',
                });
                return answer;
              } catch (error) {
                input.onEvent?.({ ...identity, state: 'failed' });
                throw error;
              }
            }),
        );
        if (
          (action?.access === 'read' ||
            [
              'ath_projects_list',
              'ath_document_read',
              'ath_semantic_search',
            ].includes(canonicalName)) &&
          isToolMessage(result) &&
          facts.some(
            (fact) => fact.name === canonicalName && fact.state === 'completed',
          )
        )
          successfulReadIds.add(call.invocationId);
        const ids = [
          ...new Set(
            facts
              .filter((fact) => fact.name === canonicalName)
              .map((fact) => fact.invocationId),
          ),
        ];
        const proof = recordedToolProvenanceSchema.safeParse({
          schemaVersion: 'ath.tool-provenance.v1',
          taskId: input.taskId,
          invocationId: ids[0],
          name: canonicalName,
        });
        if (isToolMessage(result) && ids.length === 1 && proof.success) {
          result.additional_kwargs = {
            ...result.additional_kwargs,
            ath_tool_provenance: proof.data,
          };
          // Model adapters forward content, not additional_kwargs. Expose only
          // this call's host-recorded reference, never arbitrary tool metadata.
          const reference = transportReference(proof.data);
          const originalText =
            typeof result.content === 'string' ? result.content : null;
          result.content =
            typeof result.content === 'string'
              ? result.content + '\n\n' + reference
              : [...result.content, { type: 'text', text: reference }];
          // Keep authorized read results as history and send a bounded preview
          // to the model. Command and confirmation receipts keep their shape.
          if (
            action?.access === 'read' &&
            originalText !== null &&
            typeof result.content === 'string' &&
            facts.at(-1)?.state === 'completed' &&
            !facts.some((fact) => fact.unknownEffect)
          ) {
            const businessReads =
              request.state.messages
                .findLast(isAIMessage)
                ?.tool_calls?.filter(
                  (call) => businessActions.get(call.name)?.access === 'read',
                ).length ?? 0;
            if (
              Buffer.byteLength(result.content) >
              businessReadResultBatchBytes / Math.max(1, businessReads)
            ) {
              const original = archiveContextMessage(result);
              await context.importArchives(internalActor, [original]);
              result.content =
                JSON.stringify({
                  status: 'completed',
                  resultDisplay: 'archivedForResultBudget',
                  recordId: original.recordId,
                  ...summarizeToolRead(originalText),
                  instruction:
                    'This is a preview of the confirmed read. Returned rows are not a total. Use ath_task_context read_history with recordId, an existing cursor, or the relevant detail operation for omitted data.',
                }) +
                '\n\n' +
                reference;
            }
          }
        }
        return result;
      },
    });
    const checkpointer = new ScopedPostgresCheckpointer(
      this.db,
      internalActor,
      scope,
    );
    const timeContext =
      draftOnly || officeOnly
        ? formatScheduledDraftTimeContext(input.scheduledTimeContext ?? null)
        : `Current UTC time: ${new Date().toISOString()}.`;
    const officeContext = officeOnly
      ? ' This is a scheduled office task. Use the available tools to perform its actual authorized work and save real private conversation files. Public search, public page reading, sandbox calculation and Office artifact creation are allowed even in restricted access with no business operation target. A null operation target prevents platform business writes; it does not prevent these private artifacts. Restricted access still forbids internal sources. Only read operations of platform business tools are available. Do not run platform tests, approve or modify business objects, invoke external MCP connectors or manage schedules. Report waiting actions and unknown effects honestly; a finished model response does not prove every office goal succeeded.'
      : '';
    const toolDiscoveryPrompt =
      !draftOnly && this.options.toolCalling !== false
        ? ' Only a relevant subset of action definitions is sent at each step. Read each tool receipt separately. Do not replay completed operations. A rejected operation did not run. A business rule may use canonical tool/op names; call the exact attached function name (for example ath_assets__list with op=list). Use ath_tool_discovery to search or request exact function names. A catalog result is eligibility only. If a definition is deferred, request it alone if needed. Do not repeat an unchanged discovery; use the attached definitions or report what remains unavailable. Runtime feedback about a rejected batch gives no additional authority.'
        : '';
    const buildAgent = () =>
      createDeepAgent({
        model: this.model,
        tools: this.options.toolCalling === false ? [] : enabledTools,
        systemPrompt: `${businessPrompt}\n${timeContext}${officeContext}${toolDiscoveryPrompt}\nFixed operation target: ${JSON.stringify(input.operationTarget ?? null)}. Conversation ownership or browsing alone does not authorize another target.\n\n${ruleCatalog}`,
        memory: [],
        skills: [],
        subagents: [],
        middleware: [
          createMiddleware({ name: 'FilesystemMiddleware' }),
          createMiddleware({ name: 'SubAgentMiddleware' }),
          createMiddleware({ name: 'SummarizationMiddleware' }),
          isolation,
        ],
        checkpointer,
      });
    let text = '';
    try {
      await this.#access.assertActive(internalActor, scope);
      await input.authorizeContext?.();
      await input.onGuidanceBound?.(ruleSnapshot);
      const messages: BaseMessage[] = [];
      const checkpoint = await checkpointer.getTuple({
        configurable: { thread_id: scope.threadKey },
      });
      let restored = false;
      let unavailableHistoricalSource = false;
      if (!checkpoint && input.taskId && input.readRetainedHistory) {
        const history = await input.readRetainedHistory();
        const previousMessages =
          history.mayReadCheckpointTools && scope.mayReadRetainedToolHistory
            ? await checkpointer.retainedMessages()
            : [];
        const retained = retainedHistoryMessage(
          input.taskId,
          history,
          previousMessages,
        );
        if (retained) {
          await input.onRetainedSources?.(retained.sources);
          await context.importArchives(internalActor, retained.archives);
          messages.push(retained.message);
          restored = true;
        }
        unavailableHistoricalSource = history.unavailableToolSources;
      }
      if (scope.contextReset || restored)
        emit({
          type: 'contextReset',
          reason:
            unavailableHistoricalSource &&
            scope.contextResetReason === 'run-recovery'
              ? 'source-context-changed'
              : (scope.contextResetReason ?? 'context-rebuilt'),
        });
      await this.#access.assertActive(internalActor, scope);
      await input.authorizeContext?.();
      messages.push(
        new HumanMessage(
          input.images?.length
            ? {
                content: [
                  { type: 'text', text: input.prompt },
                  ...input.images.map((image) => ({
                    type: 'image_url' as const,
                    image_url: {
                      url: `data:${image.mediaType};base64,${image.data}`,
                    },
                  })),
                ],
              }
            : input.prompt,
        ),
      );
      const agent = buildAgent();
      const events = await agent.stream(
        { messages },
        {
          configurable: { thread_id: scope.threadKey },
          recursionLimit: 128,
          streamMode: ['messages', 'values'],
          callbacks: [usageCallback],
          ...(input.signal ? { signal: input.signal } : {}),
        },
      );
      for await (const [mode, data] of events) {
        if (mode === 'messages') {
          const message = Array.isArray(data) ? data[0] : undefined;
          if (message && isAIMessage(message)) {
            const fragment = visibleText(message);
            if (fragment && !this.options.nativeTextEvents)
              emit({ type: 'text', text: fragment });
          }
        } else if (mode === 'values') {
          const state = z
            .object({ messages: z.array(z.unknown()) })
            .safeParse(data);
          const last = state.success ? state.data.messages.at(-1) : undefined;
          if (last instanceof AIMessage) text = visibleText(last);
        }
      }
      await this.#access.assertActive(internalActor, scope);
      return {
        runId: scope.runId,
        conversationId: input.conversationId,
        status: 'completed',
        text,
        ...(replyCoverage ? { replyCoverage } : {}),
        contextReset: scope.contextReset,
        modelCalls,
        requestCount: [...invocations.values()].reduce(
          (sum, call) => sum + (call.attemptedRequests ?? 0),
          0,
        ),
        unknownRequestCount: [...invocations.values()].filter(
          (call) => call.attemptedRequests === null,
        ).length,
        usage,
        unknownUsageCalls,
        componentUnknownCalls,
        totalFallbackCalls,
        totalPolicy: 'reported-total-first-else-input-output',
        errorCode: null,
        errorDetails: null,
        toolEvents,
        modelInvocations: [...invocations.values()],
      };
    } catch (error: unknown) {
      const cancelled = input.signal?.aborted === true;
      const failure = ownedFailure(error);
      const unknown =
        failure instanceof ModelAdapterError && failure.certainty === 'unknown';
      return {
        runId: scope.runId,
        conversationId: input.conversationId,
        status: cancelled ? 'cancelled' : unknown ? 'unknown' : 'failed',
        text,
        contextReset: scope.contextReset,
        modelCalls,
        requestCount: [...invocations.values()].reduce(
          (sum, call) => sum + (call.attemptedRequests ?? 0),
          0,
        ),
        unknownRequestCount: [...invocations.values()].filter(
          (call) => call.attemptedRequests === null,
        ).length,
        usage,
        unknownUsageCalls,
        componentUnknownCalls,
        totalFallbackCalls,
        totalPolicy: 'reported-total-first-else-input-output',
        errorCode: cancelled
          ? 'CANCELLED'
          : (failure?.code ?? 'AI_RUNTIME_ERROR'),
        errorDetails:
          failure instanceof ModelAdapterError
            ? {
                httpStatus: failure.httpStatus,
                providerCode: failure.providerCode,
                providerType: failure.providerType,
                requestId: failure.requestId,
              }
            : null,
        toolEvents,
        modelInvocations: [...invocations.values()],
      };
    } finally {
      await this.#access.finish(scope);
    }
  }
}
