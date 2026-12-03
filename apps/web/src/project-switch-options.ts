import type { ContextOption } from './workspace-context-picker';
import type { Me } from './types';

export function projectSwitchOptions(
  projects: Me['projects'],
): ContextOption[] {
  const byName = new Map<string, string[]>();
  for (const { id, name } of projects) {
    const ids = byName.get(name);
    if (ids) ids.push(id);
    else byName.set(name, [id]);
  }
  return projects.map(({ id, name }) => {
    const matches = byName.get(name) ?? [];
    if (matches.length < 2) return { id, label: name };
    const prefix = id.slice(0, 8);
    const reference = matches.some(
      (other) => other !== id && other.startsWith(prefix),
    )
      ? id
      : prefix;
    return { id, label: name, description: `标识 ${reference}` };
  });
}
