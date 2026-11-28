import { z } from 'zod';
import { commandIdSchema, idSchema, kindSchema, sha256Schema, titleSchema } from './base.js';
import { assetModuleSchema } from './domain.js';

export const assetDirectoryScopeSchema = z.strictObject({
  requirementVersionId: idSchema,
  kind: kindSchema,
});
export const assetDirectoryContentSchema = z.strictObject({
  modules: z.array(assetModuleSchema).max(100),
  assignments: z.array(z.strictObject({ scenarioId: idSchema, moduleId: idSchema })).max(10000),
});
export const assetDirectoryProposalSchema = assetDirectoryScopeSchema.merge(assetDirectoryContentSchema);
export const assetDirectoryCommitSchema = assetDirectoryProposalSchema.extend({
  commandId: commandIdSchema,
  digest: sha256Schema,
});
export const assetDirectoryPreviewSchema = z.strictObject({
  proposal: assetDirectoryProposalSchema,
  current: assetDirectoryContentSchema,
  scenarios: z.array(z.strictObject({ id: idSchema, title: titleSchema })),
  digest: sha256Schema,
});
export type AssetDirectory = z.infer<typeof assetDirectoryContentSchema>;
export type AssetDirectoryScope = z.infer<typeof assetDirectoryScopeSchema>;
export type AssetDirectoryProposal = z.infer<typeof assetDirectoryProposalSchema>;
