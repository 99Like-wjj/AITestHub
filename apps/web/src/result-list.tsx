import { queryPageSizes } from '../../../packages/contracts/src/query-pagination';
import { SearchOutlined } from '@ant-design/icons';
import { Button, Input, Pagination, Skeleton } from 'antd';
import type { InputRef } from 'antd';
import { useRef } from 'react';
import type { ReactNode, Ref } from 'react';
import './result-list.css';

export const noMatchingResultsHint = '调整搜索词，或清空结果筛选。';

interface ResultSearch {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCompositionChange?: (composing: boolean) => void;
  placeholder?: string;
  maxLength?: number;
  prefix?: ReactNode;
}

export function FilterSearch({
  label,
  value,
  onChange,
  onCompositionChange,
  placeholder,
  maxLength,
  prefix,
  inputRef,
}: ResultSearch & { inputRef?: Ref<InputRef> }) {
  return (
    <Input
      ref={inputRef}
      className="result-filter-search"
      aria-label={label}
      placeholder={placeholder ?? label}
      value={value}
      prefix={prefix ?? <SearchOutlined aria-hidden />}
      allowClear
      maxLength={maxLength ?? 200}
      onChange={(event) => onChange(event.target.value)}
      onCompositionStart={() => onCompositionChange?.(true)}
      onCompositionEnd={() => onCompositionChange?.(false)}
    />
  );
}

export function ResultFilters({
  search,
  onReset,
  clearExtras,
  children,
  summary,
  fullWidth = false,
}: {
  search?: ResultSearch;
  onReset: () => void;
  clearExtras?: ReactNode;
  children?: ReactNode;
  summary?: ReactNode;
  fullWidth?: boolean;
}) {
  const searchInput = useRef<InputRef>(null);
  return (
    <div
      className={
        fullWidth ? 'result-filters full-width-results' : 'result-filters'
      }
      role="group"
      aria-label="结果筛选"
    >
      {search && <FilterSearch {...search} inputRef={searchInput} />}
      {children}
      <div className="result-filter-clear">
        <Button
          onClick={() => {
            onReset();
            searchInput.current?.focus({ preventScroll: true });
          }}
        >
          清空结果筛选
        </Button>
        {clearExtras}
      </div>
      {summary !== undefined && (
        <span className="caption result-filter-summary" role="status">
          {summary}
        </span>
      )}
    </div>
  );
}

export function ResultListState({
  state,
  title,
  description,
  action,
  icon,
  size = 'list',
}: {
  state: 'loading' | 'empty' | 'no-match' | 'error';
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  size?: 'list' | 'page' | 'compact';
}) {
  if (state === 'loading')
    return (
      <div className="result-list-loading" aria-busy="true">
        <p className="caption" role="status">
          {title}
        </p>
        <Skeleton active title={false} paragraph={{ rows: 3 }} />
      </div>
    );
  return (
    <div
      className={`result-list-state result-list-state--${state} result-list-state--${size}`}
      role={state === 'error' ? 'alert' : 'status'}
    >
      {icon && <span className="result-list-state-icon">{icon}</span>}
      {size === 'page' ? <h2>{title}</h2> : <strong>{title}</strong>}
      {description && <div className="caption">{description}</div>}
      {action}
    </div>
  );
}

export function QueryPagination({
  page,
  pageSize,
  total,
  unit,
  maxPageSize = 200,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  unit: string;
  maxPageSize?: number;
  onChange: (page: number, size: number) => void;
}) {
  if (total <= queryPageSizes[0]) return null;
  return (
    <ResultPagination
      summary={`第 ${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} 条 · 共 ${total} ${unit}`}
    >
      <Pagination
        current={page}
        total={total}
        pageSize={pageSize}
        showQuickJumper
        showSizeChanger
        pageSizeOptions={queryPageSizes.filter((n) => n <= maxPageSize)}
        onChange={(next, size) => onChange(size !== pageSize ? 1 : next, size)}
      />
    </ResultPagination>
  );
}

export function ResultPagination({
  summary,
  children,
}: {
  summary: ReactNode;
  children?: ReactNode;
}) {
  return (
    <nav className="result-pagination" aria-label="列表分页">
      <span className="caption">{summary}</span>
      {children && <div className="result-pagination-actions">{children}</div>}
    </nav>
  );
}
