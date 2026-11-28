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

const caseSuggestionSchema=z.strictObject({id:idSchema,sourceRevisionId:idSchema,
  sourceRevisionNo:persistedRowVersionSchema,body:z.string().min(1).max(10000),createdBy:idSchema,
  createdAt:timestampSchema,response:z.string().nullable(),
  rowVersion: persistedRowVersionSchema.optional(),
  editedByName: z.string().min(1).optional(),
  editedAt: timestampSchema.optional(),
});

export const uiCaseReviewDetailSchema=z.strictObject({
  caseId:idSchema,revisionId:idSchema,suggestions:z.array(caseSuggestionSchema),setTitle:titleSchema,
  latestApproval:z.strictObject({id:idSchema,revisionId:idSchema,revisionNo:persistedRowVersionSchema,approvedAt:timestampSchema}).nullable(),
});

export const uiPendingSuggestionsSchema=z.strictObject({
  cases:z.array(z.strictObject({caseId:idSchema,title:titleSchema,revisionId:idSchema,
    rowVersion:persistedRowVersionSchema,suggestions:z.array(caseSuggestionSchema)})),
});
