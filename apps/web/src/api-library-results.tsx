import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Key,
  type ReactNode,
} from 'react';
import { Alert, Table, type TableColumnsType } from 'antd';
import type { z } from 'zod';
import { api, describeError } from './api';
import { QueryPagination, ResultListState } from './result-list';
import './api-library-results.css';

export function useLibraryRead<T>(
  path: string,
  input: unknown,
  schema: z.ZodType<T>,
  reload: number,
  enabled = true,
) {
  const body = JSON.stringify(input);
  const key = JSON.stringify([path, body, reload]);
  const [reply, setReply] = useState<{
    key: string;
    data?: T;
    error?: string;
    path: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void api(
      path,
      {
        method: 'POST',
        readOnly: true,
        body: JSON.parse(body),
        signal: controller.signal,
      },
      schema,
    ).then(
      (data) => {
        if (!controller.signal.aborted) setReply({ key, data, path });
      },
      (failure) => {
        if (!controller.signal.aborted)
          setReply({ key, error: describeError(failure), path });
      },
    );
    return () => controller.abort();
  }, [key, path, body, reload, enabled, schema]);
  return {
    data: reply?.key === key ? reply.data : undefined,
    previous: reply?.path === path ? reply.data : undefined,
    error: reply?.key === key ? reply.error : undefined,
    pending: enabled && reply?.key !== key,
  };
}

export function useLibraryPaging(input: unknown, enabled: boolean) {
  const key = JSON.stringify(input);
  const [view, setView] = useState({ key, page: 1, size: 10 });
  const anchor = useRef<{
    key: string;
    id: string;
    y: number;
    top?: number;
  } | null>(null);
  const focusResults = useRef(false);
  if (enabled && key !== view.key) {
    focusResults.current = true;
    setView({ key, page: 1, size: view.size });
  }
  const [fold, setFold] = useState({ scope: '', ids: new Set<string>() });
  const resultRef = useRef<HTMLDivElement>(null);
  function remember(id: string) {
    const row = resultRef.current?.querySelector<HTMLElement>(
      `tr[data-row-key="${CSS.escape(id)}"]`,
    );
    anchor.current = {
      key: view.key,
      id,
      y:
        resultRef.current?.closest<HTMLElement>('.page-content')?.scrollTop ??
        0,
      ...(row ? { top: row.getBoundingClientRect().top } : {}),
    };
  }
  function restored() {
    const node = resultRef.current;
    if (!node) return;
    const saved = anchor.current;
    if (saved) {
      anchor.current = null;
      if (saved.key === view.key) {
        const row = node.querySelector<HTMLElement>(
          `tr[data-row-key="${CSS.escape(saved.id)}"]`,
        );
        const viewport = node.closest<HTMLElement>('.page-content');
        viewport?.scrollTo({
          top:
            row && saved.top !== undefined
              ? viewport.scrollTop + row.getBoundingClientRect().top - saved.top
              : saved.y,
          behavior: 'instant',
        });
        row
          ?.querySelector<HTMLButtonElement>('button.ant-btn-link')
          ?.focus({ preventScroll: true });
        return;
      }
    }
    const viewportTop =
      node.closest('.page-content')?.getBoundingClientRect().top ?? 0;
    if (focusResults.current && node.getBoundingClientRect().top < viewportTop)
      node.scrollIntoView({ block: 'start', behavior: 'instant' });
    focusResults.current = false;
  }
  function change(page: number, size: number) {
    focusResults.current = true;
    setView({ key, page: size === view.size ? page : 1, size });
  }
  return {
    page: view.page,
    size: view.size,
    signature: view.key,
    change,
    remember,
    restored,
    resultRef,
    fold,
    setFold,
  };
}

type Page<R> = {
  rows: R[];
  total: number;
  page: number;
  groupCounts: Record<string, number>;
};
export function ApiLibraryResults<R extends { id: string }>({
  reply,
  paging,
  columns,
  groupOf,
  groupTitle,
  unit,
  checked,
  onChecked,
  emptyTitle,
  emptyDescription,
}: {
  reply: {
    data: Page<R> | undefined;
    pending: boolean;
    error: string | undefined;
  };
  paging: ReturnType<typeof useLibraryPaging>;
  columns: TableColumnsType<R>;
  groupOf?: ((row: R) => string | null) | undefined;
  groupTitle?: (id: string) => ReactNode;
  unit: string;
  checked?: string[];
  onChecked?: (ids: string[]) => void;
  emptyTitle: string;
  emptyDescription?: string | undefined;
}) {
  const { data, pending, error } = reply;
  const { fold, setFold } = paging;
  const stamp = [paging.signature, paging.page, paging.size].join(':');
  const closed = fold.scope === stamp ? fold.ids : new Set<string>();
  useLayoutEffect(() => {
    if (data) paging.restored();
  }, [data, paging]);
  const groups = new Map<string, R[]>();
  for (const row of data?.rows ?? []) {
    const id = groupOf?.(row) ?? '';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)?.push(row);
  }
  function select(rows: R[], keys: Key[]) {
    const current = new Set(rows.map((r) => r.id));
    onChecked?.([
      ...new Set([
        ...(checked ?? []).filter((id) => !current.has(id)),
        ...keys.map(String),
      ]),
    ]);
  }
  return (
    <div ref={paging.resultRef} className="api-library-results">
      {error && <Alert type="error" showIcon title={error} />}
      {pending && (
        <div role="status" className="caption">
          正在读取查询结果…
        </div>
      )}
      {data && !data.total && (
        <ResultListState
          state="no-match"
          title={emptyTitle}
          description={emptyDescription}
          size="compact"
        />
      )}
      {[...groups].map(([id, rows]) => (
        <section key={id} className={id ? 'api-library-group' : undefined}>
          {id && (
            <button
              type="button"
              className="api-library-group-head"
              aria-expanded={!closed.has(id)}
              onClick={() => {
                const next = new Set(closed);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                setFold({ scope: stamp, ids: next });
              }}
            >
              <strong>
                {closed.has(id) ? '›' : '⌄'}　{groupTitle?.(id)}
              </strong>
              <small>
                本页 {rows.length} / 匹配 {data?.groupCounts[id] ?? 0}
              </small>
            </button>
          )}
          {!closed.has(id) && (
            <Table<R>
              rowKey="id"
              size="small"
              pagination={false}
              tableLayout={groupOf ? 'fixed' : 'auto'}
              scroll={{ x: 560 }}
              columns={columns}
              dataSource={rows}
              {...(checked && onChecked
                ? {
                    rowSelection: {
                      selectedRowKeys: checked,
                      onChange: (keys: Key[]) => select(rows, keys),
                    },
                  }
                : {})}
            />
          )}
        </section>
      ))}
      {data && (
        <QueryPagination
          page={data.page}
          pageSize={paging.size}
          total={data.total}
          unit={unit}
          onChange={paging.change}
        />
      )}
    </div>
  );
}
