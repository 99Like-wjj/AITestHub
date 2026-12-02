import { queryPageSizeSchema } from './query-pagination.js';
import { z } from 'zod';
import { idSchema } from './base.js';
import {
  issueListQuerySchema,
  issueListResponseSchema,
  problemListQuerySchema,
  problemListResponseSchema,
} from './issues.js';

const pageFields = {
  page: z.coerce.number().int().min(1).max(2147483647).default(1),
  pageSize: z.coerce.number().pipe(queryPageSizeSchema).default(20),
};
export const formalPageQuerySchema = issueListQuerySchema.extend(pageFields);
export const problemPageQuerySchema = problemListQuerySchema.extend(pageFields);
const metadata = z.strictObject({
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  moduleCounts: z.array(
    z.strictObject({
      moduleId: idSchema.nullable(),
      count: z.number().int().nonnegative(),
    }),
  ),
});
export const formalPageResponseSchema = issueListResponseSchema.extend(
  metadata.shape,
);
export const problemPageResponseSchema = problemListResponseSchema.extend(
  metadata.shape,
);
export const directoryPageResponseSchema = metadata
  .omit({ moduleCounts: true })
  .extend({
    records: z.array(
      z.strictObject({
        id: idSchema,
        requirementId: idSchema,
        moduleId: idSchema.nullable(),
        title: z.string(),
        number: z.string().nullable(),
      }),
    ),
  });
export type DirectoryRecord = z.infer<
  typeof directoryPageResponseSchema
>['records'][number];
