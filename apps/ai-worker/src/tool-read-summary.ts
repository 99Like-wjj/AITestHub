import { z } from 'zod';

const page = z.looseObject({
  total: z.number().int().nonnegative().optional(),
  totalCount: z.number().int().nonnegative().optional(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().max(300).nullable().optional(),
});
const itemFields = [
  'id',
  'title',
  'name',
  'status',
  'kind',
  'revisionId',
] as const;

export function summarizeToolRead(text: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  const object = z.record(z.string(), z.unknown()).safeParse(value).data;
  const collections = (
    Array.isArray(value)
      ? [['items', value] as const]
      : Object.entries(object ?? {})
  )
    .filter(
      (entry): entry is [string, unknown[]] =>
        /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(entry[0]) &&
        Array.isArray(entry[1]),
    )
    .slice(0, 5)
    .map(([field, rows]) => ({
      field,
      returned: rows.length,
      examples: rows.slice(0, 5).flatMap((row) => {
        const record = z.record(z.string(), z.unknown()).safeParse(row).data;
        if (!record) return [];
        const selected = itemFields.flatMap((key) => {
          const value = record[key];
          return typeof value === 'string'
            ? [[key, value.slice(0, 150)] as const]
            : [];
        });
        return selected.length ? [Object.fromEntries(selected)] : [];
      }),
    }));
  const metadata = page.safeParse(object).data;
  return {
    ...(collections.length ? { collections } : {}),
    ...(metadata?.total !== undefined ? { total: metadata.total } : {}),
    ...(metadata?.totalCount !== undefined
      ? { totalCount: metadata.totalCount }
      : {}),
    ...(metadata?.hasMore !== undefined ? { hasMore: metadata.hasMore } : {}),
    ...(metadata?.nextCursor !== undefined
      ? { nextCursor: metadata.nextCursor }
      : {}),
  };
}
