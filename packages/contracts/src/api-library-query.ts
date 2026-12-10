import { queryPageSizeSchema } from './query-pagination.js';
import { z } from 'zod';
import {
  apiCatalogNodeSchema,
  apiInterfaceMethodSchema,
  apiInterfaceStatusSchema,
} from './api-catalog.js';
import {
  apiProjectCaseQueryRowSchema,
  apiProjectCaseSchema,
  apiProjectScenarioSchema,
} from './api-automation.js';
import { idSchema } from './base.js';

const filters = {
  search: z.string().max(2000).default(''),
  tag: z.string().max(512).optional(),
  includeArchived: z.boolean().default(false),
};
const pagination = {
  page: z.number().int().positive().max(2_147_483_647).default(1),
  pageSize: queryPageSizeSchema.default(20),
};
const expansion = {
  expanded: z.array(idSchema).default([]),
  selectedId: idSchema.optional(),
};
const catalogFilters = {
  ...filters,
  method: apiInterfaceMethodSchema.optional(),
  status: apiInterfaceStatusSchema.optional(),
};
export const catalogPageQuerySchema = z.strictObject({
  ...catalogFilters,
  ...pagination,
  directoryId: idSchema.optional(),
});
export const catalogDirectoryQuerySchema = z.strictObject({
  ...catalogFilters,
  ...expansion,
});

const automationScope = {
  ...filters,
  folder: z.enum(['all', 'single', 'scenes', 'project-scenes']).default('all'),
  sceneId: idSchema.optional(),
  requirementId: idSchema.optional(),
  versionId: idSchema.optional(),
};
export const automationPageQuerySchema = z.strictObject({
  ...automationScope,
  ...pagination,
});
export const automationDirectoryQuerySchema = z.strictObject({
  ...filters,
  ...expansion,
  singleExpanded: z.boolean().default(false),
});
export const automationContextQuerySchema = z.strictObject(automationScope);

const counts = z.record(z.string(), z.number().int().nonnegative());
const totals = {
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  groupCounts: counts,
};
export const catalogPageSchema = z.strictObject({
  ...totals,
  rows: z.array(apiCatalogNodeSchema),
});
export const automationPageSchema = z.strictObject({
  ...totals,
  rows: z.array(apiProjectCaseQueryRowSchema),
});
export const catalogDirectorySchema = z.strictObject({
  nodes: z.array(apiCatalogNodeSchema),
  counts,
  tags: z.array(z.string()),
});
export const automationCaseLinkSchema = apiProjectCaseSchema
  .pick({
    id: true,
    title: true,
    parentId: true,
    revisionNo: true,
    removedAt: true,
  })
  .extend({
    tags: z.array(z.string()),
  });
export const automationDirectorySchema = z.strictObject({
  requirements: z.array(
    z.strictObject({
      id: idSchema,
      title: z.string(),
      archived: z.boolean(),
      currentVersionId: idSchema,
      versionIds: z.array(idSchema).min(1),
    }),
  ),
  scenarios: z.array(apiProjectScenarioSchema),
  cases: z.array(automationCaseLinkSchema),
  counts,
  tags: z.array(z.string()),
  occupiedScenarioIds: z.array(idSchema),
});
