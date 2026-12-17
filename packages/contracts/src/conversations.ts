import { agentContextBudgetSnapshotSchema } from './agent-context.js';
import { modelDataScopeSchema } from './configuration.js';
import { z } from 'zod';
import { newWorkspaceDraftKeySchema } from './workspace-draft-key.js';
import { workspaceFileKindSchema } from './agent-workspace.js';
import { queryPageSizeSchema } from './query-pagination.js';
import { workspaceAccessModeSchema } from './workspace-access.js';
import { aiContextResetReasonSchema } from './ai-context.js';
import {
commandIdSchema,
errorCodeSchema,
idSchema,
persistedRowVersionSchema,
rowVersionSchema,
timestampSchema,
sha256Schema,
decimalCountSchema,
} from './base.js';
import { modelSelectionInputSchema } from './configuration.js';
import {
modelSelectionV2Schema,
messageModelSnapshotV2Schema,
} from './model-configuration-v2.js';
import { modelAttemptViewSchema,modelRetryEventSchema } from './ai-retry.js';
import {
  aiTaskPresentationSchema,
  aiPresentationEventSchemas,
} from './ai-presentation.js';
import {
sharedSkillRuleSnapshotSchema,
sharedSkillRuleReadMetadataSchema,
} from './skill-guidance.js';

export const dataScopeSchema = modelDataScopeSchema;
export const aiToolFailureReasonSchema = z.enum([
  'unsupportedDocumentFormat',
  'invalidUtf8Text',
  'documentSizeLimit',
  'toolNotDispatched',
  'toolUnavailable',
  'invalidToolArguments',
  'toolPermissionDenied',
  'toolDependencyUnresolved',
  'toolDefinitionUnavailable',
  'useApiAutomation',
]);
export const executionOriginSchema = z.enum([
  'fixture',
  'liveProvider',
  'legacyUnknown',
]);
export const composerReferenceMarkerPattern =
  /@\[(?<referenceLabel>[^\]\r\n]{1,2400})\]\(ath-ref:(?<referenceKey>[a-zA-Z]+:[a-f0-9-]{36})\)/gu;
export const conversationReferenceInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('conversation'),
    conversationId: idSchema,
    mode: z.enum(['relevant', 'full']),
    query: z.string().max(500).optional(),
    dataScope: dataScopeSchema,
  }),
  z.strictObject({
    kind: z.literal('resource'),
    resourceId: idSchema,
    dataScope: dataScopeSchema,
  }),
  z.strictObject({
    kind: z.literal('requirementVersion'),
    requirementVersionId: idSchema,
    dataScope: dataScopeSchema,
  }),
  z.strictObject({
    kind: z.literal('knowledge'),
    entryId: idSchema,
    revisionId: idSchema.optional(),
    dataScope: dataScopeSchema,
  }),
  z.strictObject({
    kind: z.literal('externalMcpConnection'),
    connectionId: idSchema,
    configRevision: z.number().int().positive(),
    credentialVersion: z.number().int().positive(),
    catalogDigest: sha256Schema,
    dataScope: dataScopeSchema,
  }),
  z.strictObject({
    kind: z.literal('externalMcpInvocation'),
    invocationId: idSchema,
    dataScope: dataScopeSchema,
  }),
]);
export const operationTargetSchema = z.strictObject({
  projectId: idSchema,
  requirementId: idSchema.optional(),
  objectIds: z.array(idSchema).max(100).optional(),
});
export const conversationUpdateInputSchema = z.strictObject({
  commandId: commandIdSchema,
  rowVersion: persistedRowVersionSchema,
  alias: z.string().trim().min(1).max(200).nullable().optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
});
export const conversationAssociateInputSchema = z.strictObject({
  commandId: commandIdSchema,
  rowVersion: persistedRowVersionSchema,
  projectId: idSchema,
  requirementId: idSchema,
});
export const conversationSchema = z.strictObject({
  id: idSchema,
  projectId: idSchema.nullable(),
  requirementId: idSchema.nullable(),
  requirementTitle: z.string().max(200).nullable().default(null),
  title: z.string().max(200),
  alias: z.string().max(200).nullable(),
  pinnedAt: timestampSchema.nullable(),
  archivedAt: timestampSchema.nullable(),
  rowVersion: persistedRowVersionSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  activeTaskStatus: z
    .enum(['accepted', 'running', 'cancelling'])
    .nullable()
    .default(null),
});
export const requirementGroupUpdateInputSchema = z.strictObject({
  commandId: commandIdSchema,
  rowVersion: rowVersionSchema,
  alias: z.string().trim().min(1).max(200).nullable().optional(),
  pinned: z.boolean().optional(),
  expanded: z.boolean().optional(),
  hidden: z.boolean().optional(),
  archived: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
});
export const aiPreferencesInputSchema = z.strictObject({
  commandId: commandIdSchema,
  rowVersion: rowVersionSchema,
  defaultTarget: z.enum(['personal', 'lastRequirement']),
});
export const legacySendMessageInputSchema = z.strictObject({
  commandId: commandIdSchema,
  content: z
    .string()
    .min(1)
    .max(100_000)
    .refine((value) => value.trim().length > 0),
  modelSelection: modelSelectionInputSchema,
  dataScope: dataScopeSchema,
  references: z.array(conversationReferenceInputSchema).max(30),
  operationTarget: operationTargetSchema.nullable(),
});
export const sendMessageInputSchema = legacySendMessageInputSchema.extend({
  modelSelection: modelSelectionV2Schema,
  accessMode: workspaceAccessModeSchema.optional(),
});
export const conversationCreateInputSchema = z
  .strictObject({
    commandId: commandIdSchema,
    modelSelectionDraftKey: newWorkspaceDraftKeySchema,
    draftRevisionId: idSchema,
    firstMessage: sendMessageInputSchema.omit({ commandId: true }),
    requirementId: idSchema.optional(),
    projectId: idSchema.optional(),
    useDefaultTarget: z.boolean().default(true),
  })
  .superRefine((input, context) => {
    if (Boolean(input.requirementId) !== Boolean(input.projectId))
      context.addIssue({
        code: 'custom',
        path: ['requirementId'],
        message: '会话归属必须同时指定项目及需求，或保持个人无项目',
      });
  });
export const taskStateSchema = z.enum([
  'accepted',
  'running',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'unknown',
]);
export const taskAcceptedSchema = z.strictObject({
  taskId: idSchema,
  userMessageId: idSchema,
  assistantMessageId: idSchema,
  status: z.literal('accepted'),
});
export const sendReceiptSchema = z.strictObject({
  receipt: taskAcceptedSchema,
  currentStatus: taskStateSchema,
});
export const historySearchInputSchema = z.strictObject({
  conversationIds: z.array(idSchema).min(1).max(20),
  query: z.string().max(500),
  fullRead: z.boolean().default(false),
});
export const deletionCommitInputSchema = z.strictObject({
  commandId: commandIdSchema,
  previewId: idSchema,
  scopeDigest: sha256Schema,
});
export const deletionPreviewSchema = z.strictObject({
  previewId: idSchema,
  targetType: z.enum(['conversation', 'resource']),
  targetId: idSchema,
  rowVersion: persistedRowVersionSchema,
  scopeDigest: sha256Schema,
  exclusiveResourceIds: z.array(idSchema),
  retainedResourceIds: z.array(idSchema),
  affectedConversationIds: z.array(idSchema),
  activeTaskIds: z.array(idSchema),
  expiresAt: timestampSchema,
});
export type ConversationReferenceInput = z.infer<
  typeof conversationReferenceInputSchema
>;
export type Conversation = z.infer<typeof conversationSchema>;
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;
export type TaskState = z.infer<typeof taskStateSchema>;
export type OperationTarget = z.infer<typeof operationTargetSchema>;

export const internalProjectAccessReferenceSchema = z.strictObject({
  kind: z.literal('projectAccess'),
  projectId: idSchema,
  dataScope: dataScopeSchema,
});
export const frozenConversationReferenceSchema = z.strictObject({
  reference: z.union([
    conversationReferenceInputSchema,
    internalProjectAccessReferenceSchema,
  ]),
  messageIds: z.array(idSchema).optional(),
  frozenVersionId: idSchema.optional(),
  resourceIds: z.array(idSchema).optional(),
  unavailableResourceIds: z.array(idSchema).optional(),
  hasInFlight: z.boolean().optional(),
});
export const messageStateSchema = z.enum([
  'queued',
  'streaming',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'deleted',
]);
export const legacyMessageModelSnapshotSchema = z.strictObject({
  modelServiceId: idSchema,
  configRevision: persistedRowVersionSchema,
  provider: z.enum(['sensenova', 'ark']),
  modelId: z.string().max(200),
  effort: z.string().nullable(),
});
export const messageModelSnapshotSchema = z.union([
  legacyMessageModelSnapshotSchema,
  messageModelSnapshotV2Schema,
]);
export const aiReplyCoverageSchema = z.strictObject({
  state: z.literal('partial'),
  unresolved: z.array(z.strictObject({
    name: z.string().min(1).max(200),
    operation: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).optional(),
  })).min(1),
});
export type AiReplyCoverage = z.infer<typeof aiReplyCoverageSchema>;
export const conversationTaskNoticesSchema = z.strictObject({
  hasFailedTools: z.boolean(),
  hasUnknownToolEffects: z.boolean(),
  hasContextReset: z.boolean(),
  replyCoverage: aiReplyCoverageSchema.optional(),
});
export const conversationMessageSchema = z.strictObject({
  id: idSchema,
  taskId: idSchema.nullable(),
  // Read-only task metadata. Legacy servers may omit it; message status keeps its original meaning.
  taskStatus: taskStateSchema.nullable().optional(),
  taskNotices: conversationTaskNoticesSchema.optional(),
  executionOrigin: executionOriginSchema,
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  status: messageStateSchema,
  modelServiceId: idSchema.nullable(),
  configRevision: persistedRowVersionSchema.nullable(),
  modelSnapshot: messageModelSnapshotSchema.nullable(),
  effort: z.string().nullable(),
  references: z.array(frozenConversationReferenceSchema),
  operationTarget: operationTargetSchema.nullable(),
  createdAt: timestampSchema,
});
export const conversationMutationSchema = z.strictObject({
  conversation: conversationSchema,
});
export const conversationCreatedSchema = conversationMutationSchema.extend({
  notice: z.string().nullable(),
  // Legacy creation receipts predate atomic first-message admission.
  firstMessage: taskAcceptedSchema.optional(),
});
export const conversationCreateReceiptSchema = z.strictObject({
  commandId: commandIdSchema,
  receipt: conversationCreatedSchema,
});
export const conversationListSchema = z.strictObject({
  conversations: z.array(conversationSchema),
});
export const conversationDetailSchema = z.strictObject({
  conversation: conversationSchema,
  messages: z.array(conversationMessageSchema),
  nextMessageCursor: idSchema.nullable(),
});
const groupFields = {
  projectId: idSchema,
  requirementId: idSchema,
  formalTitle: z.string().min(1).max(200),
  generatedName: z.string().max(80).nullable().default(null),
  alias: z.string().nullable(),
  pinnedAt: timestampSchema.nullable(),
  sortOrder: z.number().int().nonnegative(),
  expanded: z.boolean(),
  hidden: z.boolean(),
  archivedAt: timestampSchema.nullable(),
  rowVersion: rowVersionSchema,
};
export const requirementGroupSchema = z.strictObject({
  ...groupFields,
  conversationCount: z.number().int().nonnegative(),
});
export const conversationSidebarEntrySchema = conversationSchema.extend({
  parentHidden: z.boolean(),
});
export const conversationSidebarSchema = z.strictObject({
  projectId: idSchema.nullable(),
  groups: z.array(requirementGroupSchema),
  focused: z.array(conversationSidebarEntrySchema),
});
export const conversationSidebarPageSchema = z.strictObject({
  conversations: z.array(conversationSidebarEntrySchema),
  nextCursor: z.string().nullable(),
});
export const conversationSidebarPageQuerySchema = z
  .strictObject({
    projectId: idSchema.optional(),
    section: z.enum(['pinned', 'recent', 'requirement']),
    requirementId: idSchema.optional(),
    cursor: z.string().min(1).max(640).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(({ projectId, section, requirementId }) =>
    section === 'requirement' ? Boolean(projectId && requirementId) : !requirementId,
  );
export const requirementGroupCandidatesSchema = z.strictObject({
  groups: z.array(z.strictObject({ ...groupFields, groupExists: z.boolean() })),
});
export const requirementGroupMutationSchema = z.strictObject({
  group: z.strictObject({
    requirementId: idSchema,
    rowVersion: persistedRowVersionSchema,
    hidden: z.boolean(),
    expanded: z.boolean(),
  }),
});
export const aiPreferencesSchema = z.strictObject({
  preferences: z.strictObject({
    defaultTarget: z.enum(['personal', 'lastRequirement']),
    rowVersion: rowVersionSchema,
  }),
});
export const historyCandidatesSchema = conversationListSchema;
export const historySearchSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      conversationId: idSchema,
      state: z.enum(['available', 'noMatch', 'inaccessible']),
      messages: z.array(
        z.strictObject({
          id: idSchema,
          role: z.enum(['user', 'assistant']),
          content: z.string(),
        }),
      ),
    }),
  ),
});
export const aiErrorDetailsSchema = z.strictObject({
  httpStatus: z.number().int().min(100).max(599).nullable(),
  providerCode: z
    .string()
    .regex(/^[A-Za-z0-9_.-]{1,80}$/)
    .nullable(),
  providerType: z
    .string()
    .regex(/^[A-Za-z0-9_.-]{1,80}$/)
    .nullable(),
  requestId: z.string().max(200).nullable(),
});
export const aiTaskStatusSchema = z.strictObject({
  task: z.strictObject({
    id: idSchema,
    conversationId: idSchema,
    status: taskStateSchema,
    executionOrigin: executionOriginSchema,
    modelSelection: z.union([
      modelSelectionInputSchema,
      modelSelectionV2Schema,
    ]),
    operationTarget: operationTargetSchema.nullable(),
    errorCode: z.string().max(100).nullable(),
    errorDetails: aiErrorDetailsSchema.nullable(),
    replyCoverage: aiReplyCoverageSchema.optional(),
    modelAttempts: z.array(modelAttemptViewSchema.omit({ visibleText: true, prefixLength: true })).default([]),
    modelRetry: modelRetryEventSchema.nullable().default(null),
    presentation: aiTaskPresentationSchema.optional(),
    content: z.string(),
    messageStatus: messageStateSchema,
    createdAt: timestampSchema,
    startedAt: timestampSchema.nullable(),
    finishedAt: timestampSchema.nullable(),
  }),
});
const eventBase = {
  sequence: decimalCountSchema,
  createdAt: timestampSchema,
  sentAt: timestampSchema.optional(),
};
export const aiToolSourceReferenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind:z.literal('conversation'),conversationId:idSchema,messageIds:z.array(idSchema).max(1000)}),
  z.strictObject({ kind: z.literal('resource'), resourceId: idSchema }),
  z.strictObject({ kind: z.literal('projectAccess'), projectId: idSchema }),
  z.strictObject({
    kind: z.literal('knowledge'),
    entryId: idSchema,
    revisionId: idSchema,
  }),
  z.strictObject({
    kind: z.literal('externalMcpInvocation'),
    invocationId: idSchema,
  }),
]);
export type AiToolSourceReference = z.infer<typeof aiToolSourceReferenceSchema>;
/** Pure provenance projection; authorization remains in ConversationReferences. */
export function freezeAiToolSource(source:AiToolSourceReference,dataScope:z.infer<typeof dataScopeSchema>) {
  return frozenConversationReferenceSchema.parse(source.kind==='conversation'?{
    reference:{kind:'conversation',conversationId:source.conversationId,mode:'full',dataScope},messageIds:source.messageIds,resourceIds:[],
  }:{reference:{...source,dataScope}});
}
const referenceAvailabilitySchema = z.enum([
  'available',
  'partial',
  'noMatch',
  'deleted',
  'inaccessible',
  'notParsed',
  'notIntegrated',
]);
export const aiToolSelectionPayloadSchema = z.strictObject({
  type: z.literal('toolSelection'),
  tools: z.array(z.string().regex(/^ath_[a-z0-9_-]{1,60}$/)),
  otherToolCount: z.number().int().nonnegative(),
  logicalStep: z.number().int().positive().optional(),
  schemaBytes: z.number().int().nonnegative().optional(),
  recovery: z.enum(['correction', 'summary']).optional(),
});
export const aiToolEventPayloadSchema = z.strictObject({
  type: z.literal('tool'),
  invocationId: idSchema,
  modelAttemptId: idSchema.optional(),
  toolRequestId: idSchema.optional(),
  name: z.string().max(200),
  operation: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).optional(),
  state: z.enum(['started', 'completed', 'failed', 'waitingConfirmation', 'notDispatched']),
  confirmationId: idSchema.optional(),
  externalInvocationId: idSchema.optional(),
  sourceRefs: z.array(aiToolSourceReferenceSchema).optional(),
  unknownEffect: z.boolean().optional(),
  failure: z.strictObject({
    code: errorCodeSchema,
    reason: aiToolFailureReasonSchema.optional(),
  }).optional(),
});
export const aiTaskEventSchema = z.discriminatedUnion('type', [
  ...aiPresentationEventSchemas,
  z.strictObject({
    ...eventBase,
    type: z.literal('task.accepted'),
    payload: z.strictObject({
      taskId: idSchema,
      status: z.literal('accepted'),
      conversationId: idSchema,
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('task.started'),
    payload: z.strictObject({ status: z.literal('running') }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('task.cancel-requested'),
    payload: z.strictObject({ status: z.enum(['cancelled', 'cancelling']) }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('task.interrupted'),
    payload: z.strictObject({
      status: z.literal('interrupted'),
      cause: z.literal('worker-state-unknown'),
      automaticReplay: z.literal(false),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('task.finished'),
    payload: z.strictObject({
      status: taskStateSchema,
      errorCode: z.string().max(100).nullable(),
      errorDetails: aiErrorDetailsSchema.nullable().optional(),
      replyCoverage: aiReplyCoverageSchema.optional(),
      automaticTitleTaskId: idSchema.optional(),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('references.resolved'),
    payload: z.strictObject({
      references: z.array(
        z.strictObject({
          identity: z.string().max(250),
          state: referenceAvailabilitySchema,
        }),
      ),
      dataScope: dataScopeSchema,
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.text'),
    payload: z.strictObject({
      type: z.literal('text'),
      text: z.string(),
      modelAttemptId: idSchema.optional(),
      receivedAt: timestampSchema.optional(),
      receivedMonotonicMs: z.number().nonnegative().optional(),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.guidance.bound'),
    payload: z.strictObject({ snapshot: sharedSkillRuleSnapshotSchema }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.guidance.loaded'),
    payload: z.strictObject({
      receipt: sharedSkillRuleReadMetadataSchema,
      invocationId: idSchema.optional(),
      modelAttemptId: idSchema.optional(),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.contextBudget'),
    payload: z.strictObject({
      type: z.literal('contextBudget'),
      stage: z.enum(['preflight', 'dispatch']),
      modelAttemptId: idSchema,
      budget: agentContextBudgetSnapshotSchema,
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.modelRetry'),
    payload: z.strictObject({
      type: z.literal('modelRetry'),
      retry: modelRetryEventSchema,
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.toolSelection'),
    payload: aiToolSelectionPayloadSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.tool'),
    payload: aiToolEventPayloadSchema.extend({
      knowledgeSources: z.array(z.discriminatedUnion('availability', [
        z.strictObject({ availability: z.literal('unavailable') }),
        z.strictObject({
          availability: z.literal('available'),
          entryId: idSchema,
          revisionId: idSchema,
          title: z.string(),
          revisionNo: z.number().int().positive(),
        }),
      ])).optional(),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('ai.contextReset'),
    payload: z.strictObject({
      type: z.literal('contextReset'),
      reason: aiContextResetReasonSchema,
    }),
  }),
]);
export const aiTaskEventsSchema = z.strictObject({
  events: z.array(aiTaskEventSchema),
  status: taskStateSchema,
  terminal: z.boolean(),
});
export const personalResourceSchema = z.strictObject({
  id: idSchema,
  originalName: z.string().max(512),
  mediaType: z.string().max(256),
  bytes: decimalCountSchema,
  sha256: sha256Schema,
  status: z.enum(['pending', 'uploading', 'verified', 'failed']),
  createdAt: timestampSchema,
  verifiedAt: timestampSchema.nullable(),
  referenceCount: decimalCountSchema,
  conversationIds: z.array(idSchema),
  requirementIds: z.array(idSchema),
  projectIds: z.array(idSchema),
  textExtractionSupported: z.boolean(),
});
export const personalResourceListSchema = z.strictObject({
  resources: z.array(personalResourceSchema),
  nextCursor: idSchema.nullable(),
});
export const personalResourceSourceSchema = z.union([workspaceFileKindSchema,z.literal('unlinked')]);
export const personalResourceTypeSchema = z.enum(['text','document','table','image','media','archive','other']);
export const personalResourcePageQuerySchema = z.strictObject({
  source: personalResourceSourceSchema.optional(),
  type: personalResourceTypeSchema.optional(),
  query: z.string().max(500).default(''),
  projectId: idSchema.optional(),
  scope: z.literal('unassigned').optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().pipe(queryPageSizeSchema).default(20),
});
export const personalResourcePageItemSchema = personalResourceSchema.extend({
  workspaceLinks: z.array(z.strictObject({
    entryId:idSchema,
    kind:workspaceFileKindSchema,
    revision:persistedRowVersionSchema,
  })),
});
export type PersonalResourcePageItem = z.infer<typeof personalResourcePageItemSchema>;
export const personalResourcePageSchema = z.strictObject({
  resources: z.array(personalResourcePageItemSchema),
  page: z.number().int().positive(),
  pageSize: queryPageSizeSchema,
  total: z.number().int().nonnegative(),
});
export const conversationDeletedSchema = z.strictObject({
  deleted: z.literal(true),
  deletionEventId: idSchema,
  controlLedger: z.enum(['recorded', 'pending']),
  gcState: z.enum(['pending', 'notNeeded']),
});
const sourceSchema = z.enum(['chat', 'auxiliary', 'background']);
const usageCounters = {
  tokens: decimalCountSchema.nullable(),
  calls: decimalCountSchema,
  unknown_calls: decimalCountSchema,
  component_unknown_calls: decimalCountSchema,
  total_fallback_calls: decimalCountSchema,
  unknown_request_intents: decimalCountSchema,
  not_dispatched_calls: decimalCountSchema,
};
const usageBase = {
  timezone: z.literal('Asia/Shanghai'),
  range: z.literal('365days-including-today'),
  totalPolicy: z.literal('reported-total-first-else-input-output'),
  requestPolicy: z.literal('native-fetch-invocations'),
  datePolicy: z.literal('call-start-date'),
  activityScope: z.literal('all-platform-user-tasks'),

};
export const personalUsageSchema = z.strictObject({
  ...usageBase,
  longestTaskScope: z
    .literal('ended-platform-ai-and-auxiliary-tasks')
    .nullable()
    .default(null),
  longestTaskPolicy: z
    .literal('worker-start-to-matching-terminal-event')
    .nullable()
    .default(null),
  summary: z
    .strictObject({
      input_tokens: decimalCountSchema.nullable(),
      output_tokens: decimalCountSchema.nullable(),
      total_tokens: decimalCountSchema.nullable(),
      known_calls: decimalCountSchema,
      unknown_calls: decimalCountSchema,
      component_unknown_calls: decimalCountSchema,
      total_fallback_calls: decimalCountSchema,
      confirmed_requests: decimalCountSchema,
      unknown_request_intents: decimalCountSchema,
      not_dispatched_calls: decimalCountSchema,
      active_days: decimalCountSchema,
      longest_task_ms: decimalCountSchema.nullable(),
      known_task_durations: decimalCountSchema.nullable().default(null),
      unknown_task_durations: decimalCountSchema.nullable().default(null),
      not_started_tasks: decimalCountSchema.nullable().default(null),
    })
    .nullable(),
  heatmap: z
    .array(
      z.strictObject({
        calls:decimalCountSchema,
        unknown:decimalCountSchema,
        sources:z.array(sourceSchema),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        tokens: decimalCountSchema.nullable(),
      }),
    )
    .length(365),
  models: z.array(
    z.strictObject({
      model_key: sha256Schema,
      model_display_name: z.string().min(1).max(200),
      model_service_name: z.string().min(1).max(200),
      source: sourceSchema,
      ledger_rows: decimalCountSchema,
      ...usageCounters,
    }),
  ),
});
export const platformUsageSchema = z.strictObject({
 activity:z.strictObject({ active_days:decimalCountSchema,longest_task_ms:decimalCountSchema.nullable(), known_task_durations:decimalCountSchema,unknown_task_durations:decimalCountSchema,not_started_tasks:decimalCountSchema }),
  ...usageBase,
  heatmap: personalUsageSchema.shape.heatmap,
  byModel: personalUsageSchema.shape.models,
  totals: z.strictObject(usageCounters).nullable(),
  bySource: z.array(z.strictObject({ source: sourceSchema, ...usageCounters })),
  byUser: z.array(
    z.strictObject({
      user_id: idSchema,
      account: z.string(),
      display_name: z.string(),
      ...usageCounters,
    }),
  ),
});

export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export type ConversationSidebar = z.infer<typeof conversationSidebarSchema>;
export type ConversationSidebarPage = z.infer<typeof conversationSidebarPageSchema>;
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;
export type RequirementGroupCandidates = z.infer<
  typeof requirementGroupCandidatesSchema
>;
export type AiTaskStatus = z.infer<typeof aiTaskStatusSchema>;
export type AiTaskEvent = z.infer<typeof aiTaskEventSchema>;
export type AiTaskEvents = z.infer<typeof aiTaskEventsSchema>;
export type PersonalResource = z.infer<typeof personalResourceSchema>;
export type PersonalUsage = z.infer<typeof personalUsageSchema>;
