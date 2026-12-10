import { z } from 'zod';
import {
  commandIdSchema,
  idSchema,
  persistedRowVersionSchema,
  timestampSchema,
  titleSchema,
} from './base.js';

const writable = z.strictObject({
  title: titleSchema,
  body: z.string().min(1).max(64_000).regex(/\S/u),
  commandId: commandIdSchema,
});
const revisionNo = z.number().int().min(1).max(2_147_483_647);

export const apiSharedScriptReferenceSchema = z.strictObject({
  scriptId: idSchema,
  scriptRevisionId: idSchema,
});
export const apiSharedScriptSourceSchema = apiSharedScriptReferenceSchema.extend({
  projectId: idSchema,
  title: titleSchema,
});
export const apiSharedScriptCursorSchema = z.strictObject({
  scriptId: idSchema,
  updatedAt: timestampSchema,
});
export const apiSharedScriptListInputSchema = z.strictObject({
  keyword: z.string().trim().min(1).max(200).optional(),
  afterScriptId: idSchema.optional(),
  includeArchived: z.boolean().default(false),
});
export const apiSharedScriptPageInputSchema = apiSharedScriptListInputSchema
  .omit({ afterScriptId: true })
  .extend({ cursor: apiSharedScriptCursorSchema.optional() });
export const apiSharedScriptGetInputSchema = z.strictObject({
  scriptId: idSchema,
  revisionId: idSchema.optional(),
  beforeRevisionNo: revisionNo.optional(),
});
export const apiSharedScriptCreateInputSchema = writable;
export const apiSharedScriptReviseInputSchema = writable.extend({
  scriptId: idSchema,
  baseRevisionId: idSchema,
  rowVersion: persistedRowVersionSchema,
});
export const archiveApiSharedScriptInputSchema = z.strictObject({
  commandId: commandIdSchema,
  scriptId: idSchema,
  rowVersion: persistedRowVersionSchema,
});
export const deleteApiSharedScriptInputSchema =
  archiveApiSharedScriptInputSchema.safeExtend({
    scopeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  });
export const apiSharedScriptSchema = z.strictObject({
  scriptId: idSchema,
  title: titleSchema,
  currentRevisionId: idSchema,
  revisionNo,
  rowVersion: persistedRowVersionSchema,
  archivedAt: timestampSchema.nullable(),
  deletedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export const apiSharedScriptImpactPreviewSchema = z.strictObject({
  scopeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  script: apiSharedScriptSchema,
  revisionCount: z.number().int().nonnegative(),
  currentReferenceCount: z.number().int().nonnegative(),
  historicalReferenceCount: z.number().int().nonnegative(),
  canArchive: z.boolean(),
  canDelete: z.boolean(),
  blockers: z.array(z.string().max(1000)).max(20),
});
const revisionSummary = z.strictObject({
  revisionId: idSchema,
  revisionNo,
  title: titleSchema,
  createdAt: timestampSchema,
});
const revision = revisionSummary.extend({ body: writable.shape.body });
export const apiSharedScriptListResultSchema = z.strictObject({
  scripts: z.array(apiSharedScriptSchema),
  nextAfterScriptId: idSchema.nullable(),
});
export const apiSharedScriptPageResultSchema = z.strictObject({
  scripts: z.array(apiSharedScriptSchema),
  nextCursor: apiSharedScriptCursorSchema.nullable(),
});
export const apiSharedScriptGetResultSchema = z.strictObject({
  script: apiSharedScriptSchema,
  revision,
  revisions: z.array(revisionSummary),
  nextBeforeRevisionNo: revisionNo.nullable(),
});
export type ApiSharedScriptReference = z.infer<typeof apiSharedScriptReferenceSchema>;
