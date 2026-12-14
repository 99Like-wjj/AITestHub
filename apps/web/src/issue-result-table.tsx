import { Fragment, useState, type ReactNode } from 'react';
import { Checkbox } from 'antd';
type RecordRow = {
  id: string;
  title: string;
  responsibilityModule?: { id: string; title: string } | undefined;
};
type Col<T> = { title: string; render: (row: T) => ReactNode };
export function issueGroups<T extends RecordRow>(rows: T[], grouped: boolean) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = grouped ? (row.responsibilityModule?.id ?? '') : '';
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return groups;
}

export function IssueResultTable<T extends RecordRow>({
  rows,
  columns,
  selection,
  onChange,
  selectable,
  empty,
  grouped,
  moduleCounts,
  unit,
}: {
  rows: T[];
  columns: Col<T>[];
  selection: string[];
  onChange: (ids: string[]) => void;
  selectable?: (row: T) => boolean;
  empty: ReactNode;
  grouped: boolean;
  moduleCounts: { moduleId: string | null; count: number }[];
  unit: string;
}) {
  const [closed, setClosed] = useState<string[]>([]);
  if (!rows.length) return <>{empty}</>;
  const eligible = rows.filter((r) => !selectable || selectable(r)),
    ids = eligible.map((r) => r.id),
    chosen = ids.filter((id) => selection.includes(id)),
    any = chosen.length > 0;
  const groups = issueGroups(rows, grouped);
  return (
    <div className="issue-table-scroll">
      <table className="issue-query-table">
        <thead>
          <tr>
            <th className="issue-select">
              <Checkbox
                aria-label={any ? '取消本页勾选' : '全选本页' + unit}
                title={any ? '取消本页勾选' : '全选本页' + unit}
                checked={any && chosen.length === ids.length}
                indeterminate={any && chosen.length < ids.length}
                disabled={!ids.length}
                onChange={() => onChange(any ? [] : ids)}
              />
            </th>
            {columns.map((c) => (
              <th key={c.title} scope="col">
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from(groups, ([id, items]) => (
            <Fragment key={id}>
              {grouped && (
                <tr>
                  <th
                    colSpan={columns.length + 1}
                    className="issue-module-header"
                  >
                    <button
                      type="button"
                      aria-expanded={!closed.includes(id)}
                      onClick={() =>
                        setClosed((previous) =>
                          previous.includes(id)
                            ? previous.filter((k) => k !== id)
                            : [...previous, id],
                        )
                      }
                    >
                      <span>
                        {closed.includes(id) ? '›' : '⌄'}　
                        {items[0]?.responsibilityModule?.title ?? '未分配模块'}
                      </span>
                      <small>
                        本页 {items.length} 条 · 筛选后共{' '}
                        {moduleCounts.find((g) => (g.moduleId ?? '') === id)
                          ?.count ?? '—'}{' '}
                        条
                      </small>
                    </button>
                  </th>
                </tr>
              )}
              {(!grouped || !closed.includes(id)) &&
                items.map((r) => (
                  <tr
                    key={r.id}
                    className={
                      chosen.includes(r.id) ? 'issue-chosen' : undefined
                    }
                  >
                    <td className="issue-select">
                      <Checkbox
                        aria-label={'选择' + r.title}
                        checked={chosen.includes(r.id)}
                        disabled={!!selectable && !selectable(r)}
                        onChange={(e) =>
                          onChange(
                            e.target.checked
                              ? [...chosen, r.id]
                              : chosen.filter((id) => id !== r.id),
                          )
                        }
                      />
                    </td>
                    {columns.map((c) => (
                      <td key={c.title}>{c.render(r)}</td>
                    ))}
                  </tr>
                ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
