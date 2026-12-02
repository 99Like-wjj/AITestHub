import { z } from 'zod';
import { commandIdSchema, idSchema, persistedRowVersionSchema, timestampSchema, titleSchema } from './base.js';

export const uiCaseReviewStageListSchema=z.strictObject({
  items:z.array(z.strictObject({caseId:idSchema,revisionId:idSchema,rowVersion:persistedRowVersionSchema,
    stage:z.enum(['pending','needsOptimization','waitingHuman','approved']),reasons:z.array(z.string())})),
});

export const saveCaseSuggestionSchema = z.strictObject({
  commandId: commandIdSchema,
  targetRevisionId: idSchema,
  body: z.string().trim().min(1).max(10000),
  base: z.strictObject({id: idSchema, rowVersion: persistedRowVersionSchema}).nullable(),
});

const caseReopenEventSchema = z.strictObject({
  id: idSchema,
  approvalSnapshotId: idSchema,
  revisionId: idSchema,
  actorId: idSchema,
  actorName: z.string().min(1),
  createdAt: timestampSchema,
});
export const reopenCaseReviewInputSchema = z.strictObject({
  commandId: commandIdSchema,
  approvalSnapshotId: idSchema,
  revisionId: idSchema,
  rowVersion: persistedRowVersionSchema,
});
export const reopenCaseReviewReceiptSchema = z.strictObject({
  caseId: idSchema,
  rowVersion: persistedRowVersionSchema,
  stage: z.literal('pending'),
  event: caseReopenEventSchema,
});
export const caseApprovalBaselineSchema = z.strictObject({
  id: idSchema,
  revisionId: idSchema,
  rowVersion: persistedRowVersionSchema,
});
export const remainingCaseApprovalInputSchema = z.strictObject({
  commandId: commandIdSchema,
  requirementId: idSchema,
  requirementVersionId: idSchema,
  excludeUnsavedCaseIds: z.array(idSchema).max(10000).optional(),
  baselines: z.array(caseApprovalBaselineSchema).min(1).max(10000)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, '目标不可重复')
    .optional(),
});

const caseSuggestionSchema=z.strictObject({id:idSchema,sourceRevisionId:idSchema,
  sourceRevisionNo:persistedRowVersionSchema,body:z.string().min(1).max(10000),createdBy:idSchema,
  createdAt:timestampSchema,response:z.string().nullable(),
  rowVersion: persistedRowVersionSchema.optional(),
  editedByName: z.string().min(1).optional(),
  editedAt: timestampSchema.optional(),
});

export const uiCaseReviewDetailSchema=z.strictObject({
  caseId:idSchema,revisionId:idSchema,suggestions:z.array(caseSuggestionSchema),setTitle:titleSchema,
  reopens: z.array(caseReopenEventSchema),
  latestApproval:z.strictObject({id:idSchema,revisionId:idSchema,revisionNo:persistedRowVersionSchema,approvedAt:timestampSchema}).nullable(),
});

export const uiPendingSuggestionsSchema=z.strictObject({
  cases:z.array(z.strictObject({caseId:idSchema,title:titleSchema,revisionId:idSchema,
    rowVersion:persistedRowVersionSchema,suggestions:z.array(caseSuggestionSchema)})),
});
