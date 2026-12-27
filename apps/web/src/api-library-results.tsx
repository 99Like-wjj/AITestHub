import { AppIcon } from './app-icon';
import { businessNumber } from './business-numbers';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Key,
  type ReactNode,
} from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Popover,
  Table,
  type TableColumnsType,
} from 'antd';
import { BeijingListTime } from './beijing-time';
import type { z } from 'zod';
import { api, describeError } from './api';
import { QueryPagination, ResultListState } from './result-list';
import './api-library-results.css';

export function ApiLibraryPath({
  label,
  root,
  path,
  onSelect,
  onBack,
}: {
  label: string;
  root: string;
  path: readonly { id: string; title: string }[];
  onSelect: (id: string) => void;
  onBack?: () => void;
}) {
  if (!onBack && (!path.length || path.at(-1)?.id === 'all')) return null;
  const parents = path.slice(0, -1).filter((node) => node.id !== 'all');
  return (
    <div className="api-library-path">
      <nav aria-label={label} className="api-catalog-breadcrumb">
        <button type="button" onClick={() => onSelect('all')}>
          {root}
        </button>
        {parents.map((node) => (
          <span key={node.id}>
            <AppIcon name="next" />
            <button
              type="button"
              title={node.title}
              onClick={() => onSelect(node.id)}
            >
              {node.title}
            </button>
          </span>
        ))}
      </nav>
      {onBack && (
        <Button
          type="link"
          size="small"
          icon={<AppIcon name="back" />}
          onClick={onBack}
        >
          返回列表
        </Button>
      )}
    </div>
  );
}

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

function libraryViewport(node: HTMLElement) {
  const card = node.closest<HTMLElement>('.api-catalog-detail');
  if (card && getComputedStyle(card).overflowY === 'auto') return card;
  return node.closest<HTMLElement>('.page-content');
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
    const container = resultRef.current && libraryViewport(resultRef.current);
    const row = resultRef.current?.querySelector<HTMLElement>(
      `tr[data-row-key="${CSS.escape(id)}"]`,
    );
    anchor.current = {
      key: view.key,
      id,
      y: container?.scrollTop ?? 0,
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
        const viewport = libraryViewport(node);
        viewport?.scrollTo({
          top:
            row && saved.top !== undefined
              ? viewport.scrollTop + row.getBoundingClientRect().top - saved.top
              : saved.y,
          behavior: 'instant',
        });
        focusResults.current = false;
        row
          ?.querySelector<HTMLButtonElement>('button.ant-btn-link')
          ?.focus({ preventScroll: true });
        return;
      }
    }
    const viewport = libraryViewport(node);
    if (viewport && focusResults.current) viewport.scrollTop = 0;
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

export function ApiRevisionDetails({
  title,
  revision,
  origin,
  request,
  updated,
  tags,
  archived,
}: {
  title: string;
  revision: number;
  origin?: string | undefined;
  request?: string;
  updated?: string | undefined;
  tags?: readonly string[] | undefined;
  archived: boolean;
}) {
  return (
    <Popover
      trigger={['click']}
      placement="bottomRight"
      content={
        <div className="night-api-facts">
          <strong>{title}</strong>
          {origin && <span>{origin}</span>}
          {request && <code>{request}</code>}
          {tags?.length ? <span>标签 · {tags.join('、')}</span> : null}
          <span>
            修订 r{revision}
            {archived ? ' · 已归档' : ''}
          </span>
          {updated && (
            <span>
              {request ? '最近更新' : '最近修订'} ·{' '}
              <BeijingListTime value={updated} />
            </span>
          )}
        </div>
      }
    >
      <Button
        type="text"
        size="small"
        aria-label={'查看修订信息 · ' + title}
        className="night-api-revision"
      >
        r{revision}
      </Button>
    </Popover>
  );
}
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
      {checked && onChecked && data && data.rows.length > 0 && (
        <Checkbox
          className="night-api-select-page"
          checked={data.rows.every((row) => checked.includes(row.id))}
          indeterminate={
            data.rows.some((row) => checked.includes(row.id)) &&
            !data.rows.every((row) => checked.includes(row.id))
          }
          onChange={(event) =>
            select(
              data.rows,
              event.target.checked ? data.rows.map((row) => row.id) : [],
            )
          }
        >
          全选本页
        </Checkbox>
      )}
      {[...groups].map(([id, rows]) => (
        <section key={id} className={id ? 'api-library-group' : undefined}>
          {id && (
            <div className="night-api-group-actions">
              {checked && onChecked && (
                <Checkbox
                  aria-label={
                    '全选分组 · ' +
                    (groupTitle?.(id) ?? businessNumber(id, '未分组'))
                  }
                  checked={rows.every((row) => checked.includes(row.id))}
                  indeterminate={
                    rows.some((row) => checked.includes(row.id)) &&
                    !rows.every((row) => checked.includes(row.id))
                  }
                  onChange={(e) =>
                    select(
                      rows,
                      e.target.checked ? rows.map((row) => row.id) : [],
                    )
                  }
                />
              )}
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
                <strong
                  title={String(
                    groupTitle?.(id) ?? businessNumber(id, '未分组'),
                  )}
                >
                  {closed.has(id) ? '›' : '⌄'}　{groupTitle?.(id)}
                </strong>
                <small>
                  本页 {rows.length} / 匹配 {data?.groupCounts[id] ?? 0}
                </small>
              </button>
            </div>
          )}
          {!closed.has(id) && (
            <Table<R>
              rowKey="id"
              size="small"
              pagination={false}
              tableLayout="fixed"
              showHeader={false}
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
