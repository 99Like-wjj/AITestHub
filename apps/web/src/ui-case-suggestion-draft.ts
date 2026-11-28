import { z } from 'zod';
const draftSchema = z.strictObject({
  body: z.string().max(10000),
  base: z
    .strictObject({ id: z.uuid(), rowVersion: z.number().int().positive() })
    .nullable(),
});
export type CaseSuggestionDraft = z.infer<typeof draftSchema>;
export function readSuggestionDrafts(namespace: string) {
  try {
    return z
      .record(z.string(), draftSchema)
      .parse(JSON.parse(localStorage.getItem(namespace) ?? '{}'));
  } catch {
    return {};
  }
}
export function writeSuggestionDrafts(
  namespace: string,
  records: Record<string, CaseSuggestionDraft>,
) {
  try {
    localStorage.setItem(namespace, JSON.stringify(records));
  } catch {
    /* The current view still holds its draft. */
  }
}
