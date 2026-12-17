import { queryPageSizeSchema } from './query-pagination.js';
import { z } from 'zod';
import { idSchema, titleSchema } from './base.js';
import { assetSchema } from './assets.js';
import { assetModuleSchema, reviewStateSchema } from './domain.js';
import { uiCaseReviewStageListSchema } from './ui-reviews.js';

export const uiLibraryScopeSchema = z.strictObject({
  requirementId: idSchema.optional(),
  requirementVersionId: idSchema.optional(),
  includeArchivedRequirements: z.boolean().default(false),
});
export const uiLibraryPageQuerySchema = uiLibraryScopeSchema.extend({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize: z.coerce.number().pipe(queryPageSizeSchema).default(20),
  sceneId: idSchema.optional(),
  moduleId: idSchema.optional(),
  search: z.string().trim().max(200).default(''),
  review: z
    .enum(['all', 'unapproved', ...reviewStateSchema.options])
    .default('all'),
});
export const uiLibraryPageSchema = z.strictObject({
  page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  items: z.array(
    z.strictObject({
      asset: assetSchema,
      sceneTitle: titleSchema,
      requirementTitle: titleSchema,
      sceneMatches: z.number().int().positive(),
      stage: uiCaseReviewStageListSchema.shape.items.element.shape.stage,
    }),
  ),
});
export const uiLibraryContextSchema = z.strictObject({
  scenarios: z.array(assetSchema),
  basisVersions: z.array(
    z.strictObject({ id: idSchema, versionNo: z.number().int().positive() }),
  ),
});
export type UiLibraryPage = z.infer<typeof uiLibraryPageSchema>;
export const uiLibraryDirectoryEntrySchema = z.strictObject({
  id: idSchema,
  requirementId: idSchema,
  requirementVersionId: idSchema,
  parentId: idSchema.nullable(),
  targetType: z.enum(['scenario', 'case']),
  title: titleSchema,
  module: assetModuleSchema.optional(),
  caseCount: z.number().int().nonnegative(),
  moduleCaseCount: z.number().int().nonnegative(),
});
export const uiLibraryDirectoryQuerySchema = z.strictObject({
  requirements: z.array(idSchema),
  scenes: z.array(idSchema),
  search: z.string().trim().max(200),
  includeArchivedRequirements: z.boolean(),
  requirementVersionId: idSchema.optional(),
});
export const uiLibraryDirectorySchema = z.object({
  entries: z.array(uiLibraryDirectoryEntrySchema),
});
