import { z } from 'zod';
import { commandIdSchema, rowVersionSchema } from './base.js';
import { modelSelectionV2Schema } from './model-configuration-v2.js';

export const workspaceModelSelectionChangeSchema = modelSelectionV2Schema.extend({
  commandId: commandIdSchema,
});

export const workspaceModelSelectionStateSchema = z.strictObject({
  selection: modelSelectionV2Schema.nullable(),
  version: rowVersionSchema,
  source: z.enum(['scope', 'account', 'history', 'none', 'unresolvedHistory']),
});

export type WorkspaceModelSelectionState = z.infer<typeof workspaceModelSelectionStateSchema>;
