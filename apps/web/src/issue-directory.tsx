import { useCallback, useEffect, useState } from 'react';
import { Button } from 'antd';
import type {
  Issue,
  IssueCounts,
} from '../../../packages/contracts/src/issues';
import { IssueSourceList } from './issue-source-path';
import {
  directoryPageResponseSchema,
  type DirectoryRecord,
} from '../../../packages/contracts/src/issue-query';
import { api, describeError } from './api';
import type { IssueNavigation } from './issue-context';
import { ExplorerTree, type ExplorerNode } from './explorer-tree';
import { RequirementDirectory } from './requirement-directory';

type Chunk = { records: DirectoryRecord[]; total: number; page: number };
type Load = { data?: Chunk; error?: string };
function LeafRequest({
  url,
  received,
}: {
  url: string;
  received: (url: string, value: Load) => void;
}) {
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api(url, { signal: controller.signal }, directoryPageResponseSchema)
        .then((data) => {
          if (!controller.signal.aborted) received(url, { data });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            received(url, { error: describeError(error) });
        });
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, received]);
  return null;
}
type Props = {
  projectId: string;
  userId: string;
  family: 'issues' | 'problems';
  issues: Issue[];
  triage: boolean;
  baseQuery: string;
  requirements: IssueNavigation;
  counts: IssueCounts | undefined;
  selected: string;
  selectedRequirement: string | null;
  archived: boolean;
  setArchived: (b: boolean) => void;
  search: string;
  setSearch: (q: string) => void;
  onSelect: (id: string) => void;
};
export function IssueDirectory(props: Props) {
  const { search, counts, requirements, family, baseQuery, projectId } = props;
  const [expanded, setExpanded] = useState<string[]>([]);
  const [requests, setRequests] = useState<Record<string, Load>>({});
  const [sources, setSources] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');
  const [pages, setPages] = useState<Record<string, number>>({});
  const [retry, setRetry] = useState(0);
  const received = useCallback(
    (url: string, value: Load) =>
      setRequests((prev) => ({ ...prev, [url]: value })),
    [],
  );
  const openReqs = new Set(
    expanded
      .filter((k) => k.startsWith('requirement:') || k.startsWith('module:'))
      .map((k) => k.split(':')[1])
      .filter((id): id is string => Boolean(id)),
  );
  if (props.selectedRequirement) openReqs.add(props.selectedRequirement);
  const term = search.trim(),
    branches = term ? [''] : Array.from(openReqs);
  const records: DirectoryRecord[] = [],
    tasks: { url: string }[] = [],
    more: { key: string; label: string }[] = [];
  const completed = new Set<string>();
  const failures: string[] = [];
  for (const req of branches) {
    const q = new URLSearchParams(baseQuery);
    if (req) q.set('requirementId', req);
    q.set('search', term);
    q.set('pageSize', '200');
    const prefix = q.toString(),
      amount = pages[prefix] ?? 1;
    for (let page = 1; page <= amount; page++) {
      q.set('page', String(page));
      const url =
        '/projects/' + projectId + '/' + family + '/directory?' + q.toString();
      tasks.push({ url });
      const entry = requests[url];
      if (entry?.error) {
        failures.push(entry.error);
        break;
      }
      if (!entry?.data) break;
      records.push(...entry.data.records);
      if (entry.data.page * 200 >= entry.data.total) {
        completed.add(req);
        break;
      }
      if (page === amount)
        more.push({
          key: prefix,
          label: req
            ? (requirements.find((r) => r.id === req)?.title ?? '当前需求')
            : '搜索结果',
        });
    }
  }
  const countsById = new Map(
    counts?.requirements.map((r) => [r.requirementId, r]),
  );
  const byRequirement = new Map<string, DirectoryRecord[]>();
  for (const r of records) {
    const group = byRequirement.get(r.requirementId) ?? [];
    group.push(r);
    byRequirement.set(r.requirementId, group);
  }
  const leaf = (r: DirectoryRecord): ExplorerNode => ({
    id: 'record:' + r.id,
    title: r.title,
    kind: 'issue',
    ...(r.number ? { detail: r.number } : {}),
    ...(term ? { searchText: term } : {}),
  });
  const nodes: ExplorerNode[] = [
    {
      id: 'all',
      kind: 'all',
      title: '全部需求',
      count: (counts?.totals.formal ?? '—') + ' 项缺陷',
    },
    ...requirements.map((req): ExplorerNode => {
      const stats = countsById.get(req.id),
        modules = stats?.modules ?? [],
        leaves = byRequirement.get(req.id) ?? [];
      const pending = !term && !completed.has(req.id);
      const mayHave = (row: typeof stats) =>
        family === 'problems'
          ? props.triage || Number(row?.pendingTestConfirmation) > 0
          : Number(row?.formal) > 0;
      const children: ExplorerNode[] =
        modules.length > 1
          ? [
              ...modules.map((m) => ({
                id: 'module:' + req.id + ':' + m.id,
                title: m.title,
                ...(family === 'issues' ? { count: m.formal + ' 项缺陷' } : {}),
                hasUnloadedChildren:
                  pending &&
                  (family === 'problems'
                    ? props.triage || Number(m.pendingTestConfirmation) > 0
                    : Number(m.formal) > 0),
                children: leaves.filter((r) => r.moduleId === m.id).map(leaf),
              })),
              ...leaves.filter((r) => !r.moduleId).map(leaf),
            ]
          : leaves.map(leaf);
      return {
        id: 'requirement:' + req.id,
        title: req.title,
        archived: req.archived,
        count: (stats?.formal ?? '—') + ' 项缺陷',
        children,
        hasUnloadedChildren: pending && mayHave(stats),
      };
    }),
  ];
  return (
    <RequirementDirectory
      includeArchived={props.archived}
      onIncludeArchivedChange={props.setArchived}
      search={sources ? sourceSearch : search}
      onSearchChange={sources ? setSourceSearch : props.setSearch}
      searchPlaceholder={
        sources ? '搜索本页缺陷编号或标题' : '搜索需求、模块或缺陷'
      }
      action={
        family === 'issues' ? (
          <div
            className="segmented night-source-tabs"
            aria-label="缺陷目录视图"
          >
            <button
              type="button"
              className={'tab' + (sources ? '' : ' active')}
              aria-pressed={!sources}
              onClick={() => setSources(false)}
            >
              责任归属
            </button>
            <button
              type="button"
              className={'tab' + (sources ? ' active' : '')}
              aria-pressed={sources}
              onClick={() => setSources(true)}
            >
              测试来源
            </button>
          </div>
        ) : undefined
      }
    >
      {sources ? (
        <IssueSourceList
          projectId={projectId}
          issues={props.issues}
          search={sourceSearch}
          onOpen={(id) => props.onSelect('record:' + id)}
        />
      ) : (
        <>
          <ExplorerTree
            nodes={nodes}
            label="缺陷目录"
            selected={props.selected}
            search={search}
            onSelect={props.onSelect}
            storageKey={'explorer:issues:' + props.userId + ':' + projectId}
            onExpandedIdsChange={setExpanded}
          />
          {tasks.map(({ url }) => (
            <LeafRequest
              key={url + ':' + retry}
              url={url}
              received={received}
            />
          ))}
          {tasks.some((t) => !requests[t.url]) && (
            <div role="status" className="caption">
              正在读取目录记录…
            </div>
          )}
          {more.map((group) => (
            <Button
              key={group.key}
              size="small"
              onClick={() =>
                setPages((prev) => ({
                  ...prev,
                  [group.key]: (prev[group.key] ?? 1) + 1,
                }))
              }
            >
              继续读取{group.label}中的记录
            </Button>
          ))}
          {failures.length > 0 && (
            <div role="alert">
              目录读取失败：{failures[0]}{' '}
              <Button size="small" onClick={() => setRetry((n) => n + 1)}>
                重试
              </Button>
            </div>
          )}
        </>
      )}
    </RequirementDirectory>
  );
}
