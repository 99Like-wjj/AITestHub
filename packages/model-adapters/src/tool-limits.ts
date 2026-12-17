import { z } from 'zod';
import {
  modelProtocolSchema,
  type ModelProtocol,
} from '../../contracts/src/model-protocol.js';

const positive = z.number().int().positive().safe();
const bounds = z.strictObject({
  maxDefinitions: z.number().int().nonnegative().safe().optional(),
  maxCalls: positive.optional(),
  maxDefinitionBytes: positive.optional(),
  maxRequestBytes: positive.optional(),
  parallel: z.boolean().optional(),
});
export type ModelToolLimits = z.infer<typeof bounds>;
const profile = z
  .strictObject({
    protocol: modelProtocolSchema,
    modelServiceId: z.uuid().optional(),
    serviceRevision: positive.optional(),
    modelEntryId: z.uuid().optional(),
    limits: bounds,
  })
  .refine((row) =>
    row.modelServiceId !== undefined
      ? row.serviceRevision !== undefined
      : row.modelEntryId === undefined && row.serviceRevision === undefined,
  );
export type ToolProfile = z.infer<typeof profile>;
export function parseToolProfiles(raw?: string): ToolProfile[] {
  if (raw === undefined || raw === '') return [];
  try {
    return z.array(profile).parse(JSON.parse(raw));
  } catch {
    throw new Error('Invalid AITESTHUB_MODEL_TOOL_PROFILES configuration');
  }
}
// Route identity is pinned by the service revision. Policy can only narrow a
// more general constraint, and is never inferred from a display name or URL.
export function resolveToolLimits(
  profiles: readonly ToolProfile[],
  target: {
    modelServiceId: string;
    serviceRevision: number;
    modelEntryId: string;
    protocol: ModelProtocol;
  },
): ModelToolLimits {
  const result: ModelToolLimits = {};
  for (const row of profiles) {
    if (
      row.protocol !== target.protocol ||
      (row.modelServiceId !== undefined &&
        (row.modelServiceId !== target.modelServiceId ||
          row.serviceRevision !== target.serviceRevision)) ||
      (row.modelEntryId !== undefined &&
        row.modelEntryId !== target.modelEntryId)
    )
      continue;
    for (const k of [
      'maxDefinitions',
      'maxCalls',
      'maxDefinitionBytes',
      'maxRequestBytes',
    ] as const) {
      const value = row.limits[k];
      if (value !== undefined) result[k] = Math.min(result[k] ?? value, value);
    }
    if (row.limits.parallel === false) result.parallel = false;
  }
  return result;
}
// Resource bound on parsed calls, independent of how many definitions are
// advertised. Large catalogs do not authorize unbounded fan-out.
export function responseCallLimit(limits?: ModelToolLimits): number {
  if (limits?.maxDefinitions === 0) return 0;
  return Math.min(
    512,
    limits?.maxCalls ?? Infinity,
    limits?.parallel === false ? 1 : Infinity,
  );
}
export function withinToolLimits(
  body: Record<string, unknown>,
  limits?: ModelToolLimits,
) {
  if (!limits) return true;
  const tools = Array.isArray(body.tools) ? body.tools : [];
  return (
    tools.length <= (limits.maxDefinitions ?? Infinity) &&
    (limits.maxDefinitionBytes === undefined ||
      !tools.length ||
      Buffer.byteLength(JSON.stringify(tools)) <= limits.maxDefinitionBytes) &&
    (limits.maxRequestBytes === undefined ||
      Buffer.byteLength(JSON.stringify(body)) <= limits.maxRequestBytes)
  );
}
