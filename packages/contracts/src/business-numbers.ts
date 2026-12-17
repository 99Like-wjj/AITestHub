import { z } from 'zod';
import { idSchema } from './base.js';

// Only fully scoped references are reversible. UI-001 alone is a display code.
export const businessReferenceSchema = z.string().max(128).regex(/^[A-Z]{2,10}-[0-9]{8}-[0-9]{4,}(?:-[A-Z]+-?[0-9]+)*$/);
export const businessNumberQuerySchema = z.strictObject({
  references: z.array(z.union([idSchema,businessReferenceSchema])).min(1).max(2000),
});
export const businessNumberResultSchema = z.strictObject({
  numbers: z.array(z.strictObject({
    id: idSchema,
    code: z.string().min(1).max(128),
    reference: businessReferenceSchema,
  })).max(2000),
});
export type BusinessNumber = z.infer<typeof businessNumberResultSchema>['numbers'][number];
export const platformIdentifier = /ATHC1-[a-f0-9]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export function normalizedIdentifier(token:string){
  return token.toLowerCase().replace(/^athc1-(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
