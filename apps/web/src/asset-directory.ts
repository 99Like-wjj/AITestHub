type Heading = { key?: string; id?: string; title: string };
export function groupDirectory<T>(
  rows: readonly T[],
  heading: (row: T) => Heading | undefined,
) {
  const groups = new Map<string, { key: string; title?: string; rows: T[] }>();
  for (const row of rows) {
    const label = heading(row);
    const key = label?.key ?? label?.id ?? '';
    const group = groups.get(key) ?? {
      key,
      ...(label ? { title: label.title } : {}),
      rows: [],
    };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}
