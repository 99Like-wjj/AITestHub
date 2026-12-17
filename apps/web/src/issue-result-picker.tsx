import { businessOptionLabel } from './business-numbers';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Input, Select, Skeleton, Space } from 'antd';
import type { z } from 'zod';
import {
  issueResultCandidatePageSchema,
  type issueResultCandidateSchema,
} from '../../../packages/contracts/src/issue-query';
import type { TestKind } from '../../../packages/contracts/src/base';
import { api, describeError } from './api';
import { BeijingTime } from './beijing-time';
import type { IssueNavigation } from './issue-context';
import { useIssueReadScope } from './issues-counts';
import { outcomeLabels } from './result-steps';
import './issue-result-picker.css';

type Candidate = z.infer<typeof issueResultCandidateSchema>;
type CandidatePage = z.infer<typeof issueResultCandidatePageSchema>;

export function IssueResultPicker({
  id,
  value = [],
  onChange,
  disabled,
  projectId,
  requirements,
  defaultRequirementId,
}: {
  id?: string;
  value?: string[];
  onChange?: (ids: string[]) => void;
  disabled: boolean;
  projectId: string;
  requirements: IssueNavigation;
  defaultRequirementId?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<TestKind>();
  const [requirement, setRequirement] = useState<string | null>();
  const [chosen, setChosen] = useState<Record<string, Candidate>>({});
  const [retry, setRetry] = useState(0);
  const [pagination, setPagination] = useState<{
    key: object;
    pages: (string | null)[];
  }>();
  const [reply, setReply] = useState<{
    key: object;
    cursor: string | null;
    data?: CandidatePage;
    error?: string;
  }>();
  const requirementId =
    requirement === undefined ? defaultRequirementId : requirement;
  const scope = useIssueReadScope(
    JSON.stringify([
      projectId,
      open,
      requirementId,
      kind,
      search.trim(),
      retry,
    ]),
  );
  const pages = pagination?.key === scope.key ? pagination.pages : [null];
  const cursor = pages.at(-1) ?? null;
  const result =
    reply?.key === scope.key && reply.cursor === cursor && scope.isCurrent()
      ? reply
      : undefined;

  useEffect(() => {
    if (!open || !scope.ownerReady) return;
    const controller = new AbortController();
    const current = () => scope.isCurrent() && !controller.signal.aborted;
    const params = new URLSearchParams({ search: search.trim() });
    if (requirementId) params.set('requirementId', requirementId);
    if (kind) params.set('kind', kind);
    if (cursor) params.set('cursor', cursor);
    const timer = window.setTimeout(
      () => {
        if (!current()) return;
        void api(
          `/projects/${projectId}/issues/result-candidates?${params}`,
          { signal: controller.signal },
          issueResultCandidatePageSchema,
        )
          .then((data) => {
            if (current()) setReply({ key: scope.key, cursor, data });
          })
          .catch((failure: unknown) => {
            if (current())
              setReply({
                key: scope.key,
                cursor,
                error: describeError(failure),
              });
          });
      },
      cursor ? 0 : 200,
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [scope.key, cursor]);

  function remove(id: string) {
    onChange?.(value.filter((item) => item !== id));
  }

  function select(row: Candidate, checked: boolean) {
    if (!checked) {
      remove(row.id);
      return;
    }
    setChosen((previous) => ({ ...previous, [row.id]: row }));
    onChange?.([...value, row.id]);
  }

  return (
    <div className="issue-result-picker">
      <div className="row wrap">
        <Button
          id={id}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? '收起执行结果' : '选择执行结果'}
        </Button>
        {value.length > 0 && (
          <span className="caption">已选 {value.length} 条</span>
        )}
      </div>
      {value.length > 0 && (
        <ul className="issue-result-picks">
          {value.map((selectedId) => {
            const row = chosen[selectedId];
            return (
              <li key={selectedId} className="row wrap">
                <span>{row?.title ?? '已选执行结果'}</span>
                {row && (
                  <span className="caption">
                    {row.runName} · 第 {row.position} 项 ·{' '}
                    <BeijingTime value={row.executionAt} />
                  </span>
                )}
                <Button
                  type="link"
                  size="small"
                  disabled={disabled}
                  onClick={() => remove(selectedId)}
                  aria-label={`移除${row ? `「${row.title}」 · ${row.runName}第 ${row.position} 项` : '执行结果'}`}
                >
                  移除
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <div className="issue-result-picker" aria-label="可关联的执行结果">
          <Input
            type="search"
            aria-label="搜索执行结果"
            placeholder="搜索用例、运行名称或业务编号"
            value={search}
            maxLength={200}
            allowClear
            disabled={disabled}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Space wrap>
            <Select<string | null>
              labelRender={businessOptionLabel}
              aria-label="执行结果所属需求"
              placeholder="项目内所有需求"
              allowClear
              showSearch
              value={requirementId || null}
              disabled={disabled}
              optionFilterProp="label"
              onChange={(next) => setRequirement(next ?? null)}
              options={requirements.map((row) => ({
                value: row.id,
                label: row.title,
              }))}
            />
            <Select<TestKind | null>
              aria-label="执行类型"
              placeholder="执行类型"
              allowClear
              value={kind ?? null}
              disabled={disabled}
              onChange={(next) => setKind(next ?? undefined)}
              options={[
                { value: 'UI', label: 'UI 自主测试' },
                { value: 'API', label: '接口回归' },
              ]}
            />
          </Space>
          {!result ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : result.error ? (
            <div className="row wrap" role="status">
              <span>{result.error}</span>
              <Button
                size="small"
                disabled={disabled}
                onClick={() => setRetry((current) => current + 1)}
              >
                重新读取
              </Button>
            </div>
          ) : result.data?.items.length ? (
            <ul className="issue-result-picks">
              {result.data.items.map((row) => (
                <li key={row.id}>
                  <Checkbox
                    checked={value.includes(row.id)}
                    disabled={
                      disabled ||
                      (value.length >= 1000 && !value.includes(row.id))
                    }
                    onChange={(event) => select(row, event.target.checked)}
                  >
                    <strong>{row.title}</strong>
                    <span className="caption">
                      {' '}
                      · {row.runName} · 第 {row.position} 项 ·{' '}
                      <BeijingTime value={row.executionAt} /> · {row.kind} ·{' '}
                      {row.outcome ? outcomeLabels[row.outcome] : '结论未记录'}
                      {row.requirementTitle ? ` · ${row.requirementTitle}` : ''}
                      {row.requirementNumber
                        ? ` · ${row.requirementNumber}`
                        : ''}
                    </span>
                  </Checkbox>
                </li>
              ))}
            </ul>
          ) : (
            <p className="caption">没有匹配的执行结果。</p>
          )}
          {(pages.length > 1 || result?.data?.nextCursor) && (
            <div className="row wrap">
              <Button
                size="small"
                disabled={disabled || pages.length === 1 || !result}
                onClick={() =>
                  setPagination({ key: scope.key, pages: pages.slice(0, -1) })
                }
              >
                上一页
              </Button>
              <span className="caption">第 {pages.length} 页</span>
              <Button
                size="small"
                disabled={disabled || !result?.data?.nextCursor}
                onClick={() => {
                  const next = result?.data?.nextCursor;
                  if (next)
                    setPagination({ key: scope.key, pages: [...pages, next] });
                }}
              >
                下一页
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
