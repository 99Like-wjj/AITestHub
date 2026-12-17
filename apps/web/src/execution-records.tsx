import { executionProgress } from '../../../packages/contracts/src/execution-progress';
import { businessNumber, routeLocation } from './business-numbers';
import { useEffect, useRef, useState } from 'react';
import { MoreOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Dropdown, Select, Typography } from 'antd';
import { z } from 'zod';
import {
  executionRecordSearchResultSchema,
  executionRecordSchema,
} from '../../../packages/contracts/src/ui-results';
import { runStateSchema } from '../../../packages/contracts/src/domain';
import { api, ApiError, describeError } from './api';
import type { Project } from './types';
import { ExecutionStopDialog, usePendingStops } from './execution-stop';
import type { StopTarget } from './execution-stop';
import {
  ProgressCloseDialog,
  usePendingProgressCloses,
} from './execution-progress-close';
import type { PendingProgressClose } from './execution-progress-close-state';
import {
  DeliveryStatusTag,
  ExecutionStateTag,
  executionStateLabels,
} from './semantic-status';
import { BeijingTime } from './beijing-time';
import { BulkActionBar } from './bulk-action-bar';
import {
  ResultFilters,
  ResultListState,
  noMatchingResultsHint,
  QueryPagination,
} from './result-list';

export type ExecutionRecord = z.infer<typeof executionRecordSchema>;
const source: Record<ExecutionRecord['source'], string> = {
  manual: '手工发起',
  scheduled: '定时回归',
  localUi: '本地 UI',
  retest: '直接复测',
  uiArchive: '独立归档',
};
const cleanup: Record<ExecutionRecord['cleanupState'], string> = {
  notConfigured: '未配置',
  pending: '待清理',
  running: '清理中',
  succeeded: '清理成功',
  failed: '清理失败',
  skipped: '已跳过',
  interrupted: '清理中断',
};
const counts = (value: string | number) =>
  BigInt(value).toLocaleString('zh-CN');
function progress(row: ExecutionRecord, value: number) {
  const denominator = BigInt(row.totalItems),
    done = BigInt(value);
  return denominator === 0n
    ? 0
    : Number(
        ((done > denominator ? denominator : done) * 10000n) / denominator,
      ) / 100;
}

export function ExecutionRecords({
  project,
  userId,
  refreshKey,
  onExport,
  exporting,
  onReport,
  onViewPlans,
  onRun,
}: {
  project: Project;
  userId: string;
  refreshKey: number;
  onReport: (id: string, snapshot?: boolean, notExecuted?: boolean) => void;
  onExport: (id: string) => void;
  exporting: boolean;
  onViewPlans: () => void;
  onRun: (id: string, delivery?: boolean) => void;
}) {
  const [kind, setKind] = useState<'all' | 'UI' | 'API'>(() => {
    const params = new URLSearchParams(routeLocation.hash.split('?')[1]);
    const value = params.has('attention') ? null : params.get('kind');
    return value === 'API' || value === 'UI' ? value : 'all';
  });
  const [origin, setOrigin] = useState<'formal' | 'archive'>('formal');
  const [attention, setAttention] = useState<'pending' | 'check' | undefined>(
    () => {
      const value = new URLSearchParams(routeLocation.hash.split('?')[1]).get(
        'attention',
      );
      return value === 'pending' || value === 'check' ? value : undefined;
    },
  );
  const [executionSource, setExecutionSource] =
    useState<ExecutionRecord['source']>();
  const [expanded, setExpanded] = useState<string>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [composing, setComposing] = useState(false);
  const [state, setState] = useState<ExecutionRecord['state']>();
  const [mode, setMode] = useState<
    'original' | 'reported' | 'final' | 'effective'
  >('original');
  const [data, setData] = useState<z.infer<
    typeof executionRecordSearchResultSchema
  > | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const epoch = useRef(0);
  const queryScope = useRef('');
  const loadedScope = useRef('');
  const pendingStops = usePendingStops(userId, project.id);
  const [stopTarget, setStopTarget] = useState<StopTarget | null>(null);
  const pendingCloses = usePendingProgressCloses(userId, project.id);
  const [selected, setSelected] = useState<
    Map<string, { runId: string; rowVersion: number; name: string }>
  >(new Map());
  const [closeProgress, setCloseProgress] = useState<{
    session: string;
    targets: { runId: string; rowVersion: number; name?: string }[];
    recovery?: PendingProgressClose;
  } | null>(null);
  const blockedRuns = new Set(
    pendingCloses.flatMap((item) => item.items.map((target) => target.runId)),
  );
  const checkIds =
    attention === 'check'
      ? [
          ...new Set([
            ...blockedRuns,
            ...pendingStops.map((item) => item.runId),
          ]),
        ]
          .sort()
          .join(',')
      : '';
  useEffect(() => {
    setExpanded(undefined);
    setSelected(new Map());
    setCloseProgress(null);
  }, [
    project.id,
    userId,
    kind,
    origin,
    query,
    state,
    attention,
    executionSource,
  ]);
  useEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setQuery(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, composing]);
  useEffect(() => {
    const controller = new AbortController(),
      generation = ++epoch.current;
    const scope = JSON.stringify([
      project.id,
      kind,
      origin,
      attention,
      executionSource,
      checkIds,
      page,
      pageSize,
      query,
      state,
    ]);
    setLoading(true);
    if (queryScope.current !== scope) setData(null);
    queryScope.current = scope;
    setError(undefined);
    void api(
      `/projects/${project.id}/execution-records/search`,
      {
        signal: controller.signal,
        method: 'POST',
        readOnly: true,
        body: {
          page,
          pageSize,
          kind: origin === 'archive' ? 'UI' : kind,
          source: origin,
          search: query,
          state,
          attention,
          executionSource,
          ...(checkIds ? { pendingRunIds: checkIds.split(',') } : {}),
        },
      },
      executionRecordSearchResultSchema,
    )
      .then((response) => {
        if (!controller.signal.aborted && generation === epoch.current) {
          if (
            response.page > 1 &&
            !response.records.length &&
            response.total <= (response.page - 1) * response.pageSize
          ) {
            setPage(Math.max(1, Math.ceil(response.total / response.pageSize)));
            return;
          }
          setData(response);
          loadedScope.current = scope;
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted && generation === epoch.current) {
          const accessEnded =
            failure instanceof ApiError &&
            [401, 403, 404].includes(failure.status);
          if (accessEnded) {
            setData(null);
            loadedScope.current = '';
          }
          setError(
            `${describeError(failure)}${!accessEnded && loadedScope.current === scope ? '；下方保留上次读取结果，尚未取得最新进度。' : ''}`,
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && generation === epoch.current)
          setLoading(false);
      });
    return () => controller.abort();
  }, [
    project.id,
    kind,
    origin,
    attention,
    executionSource,
    checkIds,
    page,
    pageSize,
    query,
    state,
    refresh,
    refreshKey,
  ]);
  useEffect(() => {
    if (
      loading ||
      !data?.records.some(
        (record) =>
          ![
            'completed',
            'terminated',
            'interrupted',
            'recoveryRequired',
          ].includes(record.state),
      )
    )
      return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible')
        setRefresh((value) => value + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [data, loading]);
  function clearResultFilters() {
    setPage(1);
    setSearch('');
    setQuery('');
    setState(undefined);
    setExecutionSource(undefined);
    setMode('original');
  }
  function refreshList() {
    setRefresh((value) => value + 1);
  }
  const selectable =
    origin === 'formal' && kind !== 'API' && project.roles.includes('tester');
  const available =
    data?.records.filter(
      (row) =>
        row.kind === 'UI' &&
        row.source !== 'uiArchive' &&
        !row.progressClosedAt &&
        !blockedRuns.has(row.runId),
    ) ?? [];
  const selectedOnPage = available.filter((row) =>
    selected.has(row.runId),
  ).length;
  function selectPage(checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      for (const row of available) {
        if (!checked) next.delete(row.runId);
        else if (next.size < 200 && !next.has(row.runId))
          next.set(row.runId, {
            runId: row.runId,
            rowVersion: row.rowVersion,
            name: row.name,
          });
      }
      return next;
    });
  }
  return (
    <>
      <div
        className={`night-delivery-toolbar night-run-toolbar ${search || state || executionSource || mode !== 'original' ? '' : 'night-default-filters'}`}
      >
        <div className="segmented" aria-label="执行类型">
          {(['all', 'UI', 'API'] as const).map((value) => (
            <button
              type="button"
              className={`tab ${origin === 'formal' && !attention && kind === value ? 'active' : ''}`}
              key={value}
              aria-pressed={origin === 'formal' && !attention && kind === value}
              onClick={() => {
                setAttention(undefined);
                setExecutionSource(undefined);
                setOrigin('formal');
                setKind(value);
                setPage(1);
              }}
            >
              {value === 'all' ? '全部' : value}
            </button>
          ))}
          <button
            type="button"
            className={`tab ${origin === 'archive' ? 'active' : ''}`}
            aria-pressed={origin === 'archive'}
            onClick={() => {
              setAttention(undefined);
              setExecutionSource(undefined);
              setKind('UI');
              setOrigin('archive');
              setState(undefined);
              setPage(1);
            }}
          >
            独立归档
          </button>
          {(['pending', 'check'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={'tab ' + (attention === value ? 'active' : '')}
              aria-pressed={attention === value}
              title={
                value === 'pending'
                  ? '尚未生成报告、范围未全部回传、缺少文件或交付未封存'
                  : '本机停止或关闭进度回执未确定、需核对恢复、结果结构异常或人工结论基准已变化'
              }
              onClick={() => {
                setPage(1);
                setOrigin('formal');
                setKind('all');
                setExecutionSource(undefined);
                setAttention(value);
              }}
            >
              {value === 'pending' ? '待补传' : '待核对'}
            </button>
          ))}
        </div>
        <ResultFilters
          fullWidth
          search={{
            label: '搜索执行记录',
            placeholder: '搜索计划、轮次或需求',
            value: search,
            onChange: setSearch,
            onCompositionChange: setComposing,
          }}
          onReset={clearResultFilters}
        >
          <Select
            aria-label="执行状态筛选"
            placeholder="全部执行状态"
            value={state}
            allowClear
            onChange={(value: ExecutionRecord['state'] | undefined) => {
              setState(value);
              setPage(1);
            }}
            options={runStateSchema.options.map((value) => ({
              value,
              label: executionStateLabels[value],
            }))}
            className="night-run-state"
          />
          {origin === 'formal' && (
            <Select
              aria-label="执行来源筛选"
              placeholder="全部来源"
              value={executionSource}
              allowClear
              onChange={(value: ExecutionRecord['source'] | undefined) => {
                setExecutionSource(value);
                setPage(1);
              }}
              options={Object.entries(source)
                .filter(
                  ([key]) =>
                    key !== 'uiArchive' &&
                    !(kind === 'API' && key === 'localUi') &&
                    !(kind === 'UI' && ['manual', 'scheduled'].includes(key)),
                )
                .map(([value, label]) => ({ value, label }))}
            />
          )}
        </ResultFilters>
      </div>
      {error && data?.records.length ? (
        <Alert
          type="error"
          title={error}
          showIcon
          className="section-alert"
          action={<Button onClick={refreshList}>重新读取</Button>}
        />
      ) : null}
      {selectable && !!selected.size && (
        <BulkActionBar
          selected={selected.size}
          onClear={() => setSelected(new Map())}
          scope="上限 200 项 · 保留选择时的版本"
        >
          <button
            type="button"
            className="btn small"
            disabled={
              !selected.size ||
              [...selected.keys()].some((id) => blockedRuns.has(id))
            }
            onClick={() =>
              setCloseProgress({
                session: crypto.randomUUID(),
                targets: [...selected.values()],
              })
            }
          >
            批量关闭平台进度
          </button>
        </BulkActionBar>
      )}
      {!!pendingCloses.length && (
        <div className="notice amber mb">
          {pendingCloses.map((record) => (
            <div className="row wrap" key={record.commandId}>
              <span className="grow caption">
                原平台进度关闭待核对 · {record.items.length} 项 ·{' '}
                {businessNumber(record.commandId)}
              </span>
              <Button
                size="small"
                onClick={() =>
                  setCloseProgress({
                    session: crypto.randomUUID(),
                    targets: record.items,
                    recovery: record,
                  })
                }
              >
                查询原批次回执
              </Button>
            </div>
          ))}
        </div>
      )}
      {!!pendingStops.length && (
        <div className="notice amber mb">
          {pendingStops.map((record) => (
            <div className="row wrap" key={record.commandId}>
              <span className="grow caption">
                原接口停止操作待核对 · {businessNumber(record.commandId)}
              </span>
              <Button
                size="small"
                onClick={() =>
                  setStopTarget({
                    runId: record.runId,
                    name: '原接口停止操作',
                    currentCase: null,
                    session: crypto.randomUUID(),
                    queryOnly: true,
                    commandId: record.commandId,
                  })
                }
              >
                查询原停止回执
              </Button>
            </div>
          ))}
        </div>
      )}
      {loading && !data && (
        <section className="card mb">
          <ResultListState state="loading" title="正在读取执行记录" />
        </section>
      )}
      {data && data.records.length > 0 && (
        <section className="card night-records">
          <div className="night-records-view">
            <div className="segmented" aria-label="执行列表结果视角">
              {(
                [
                  ['original', '执行原判'],
                  ['reported', '当前上报'],
                  ['final', '人工最终结论'],
                  ['effective', '当前有效结论'],
                ] as const
              ).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className={mode === value ? 'tab active' : 'tab'}
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="caption">
              按冻结范围统计 · 共 {counts(data.total)} 轮
            </span>
          </div>
          <div className="night-record-row night-list-head">
            <span className="night-record-heading">
              {selectable && (
                <Checkbox
                  title="选择本页 UI 轮次"
                  aria-label="选择本页 UI 轮次"
                  checked={
                    !!available.length && selectedOnPage === available.length
                  }
                  indeterminate={
                    !!selectedOnPage && selectedOnPage !== available.length
                  }
                  disabled={
                    loading ||
                    !available.length ||
                    (selected.size >= 200 && !selectedOnPage)
                  }
                  onChange={(event) => selectPage(event.target.checked)}
                />
              )}
              执行记录
            </span>
            <span>类型与来源</span>
            <span>环境</span>
            <span>进度</span>
            <span>业务结果</span>
            <span>交付</span>
            <span>操作</span>
          </div>
          {data.records.map((row) => {
            const statistics = row.statistics?.[mode];
            const reportId = row.reportId;
            const skipped = row.statistics?.reported.notExecuted;
            const progressInfo = executionProgress({
              state: row.state,
              totalItems: row.totalItems,
              reportedItems: row.reportedItems,
              notExecutedItems: skipped,
              lastProgressItems:
                row.kind === 'API' ? row.completedItems : row.lastProgressItems,
            });
            const planId = row.planId;
            const showDetails = expanded === row.runId;
            function openDelivery() {
              if (
                reportId &&
                (row.kind === 'API' || row.source === 'uiArchive')
              )
                onReport(reportId, true);
              else onRun(row.runId, true);
            }
            return (
              <article className="night-record-entry" key={row.runId}>
                <div className="night-record-row">
                  <div className="night-record-name">
                    {kind !== 'API' &&
                      row.kind === 'UI' &&
                      row.source !== 'uiArchive' &&
                      project.roles.includes('tester') && (
                        <input
                          type="checkbox"
                          aria-label={`选择 UI 轮次 ${row.name}`}
                          checked={selected.has(row.runId)}
                          disabled={
                            (!selected.has(row.runId) &&
                              !!row.progressClosedAt) ||
                            blockedRuns.has(row.runId) ||
                            (!selected.has(row.runId) && selected.size >= 200)
                          }
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelected((previous) => {
                              const next = new Map(previous);
                              if (checked && next.size < 200)
                                next.set(row.runId, {
                                  runId: row.runId,
                                  rowVersion: row.rowVersion,
                                  name: row.name,
                                });
                              else next.delete(row.runId);
                              return next;
                            });
                          }}
                        />
                      )}
                    <div>
                      <button
                        type="button"
                        className="night-name"
                        title={row.name}
                        onClick={() =>
                          row.reportId
                            ? onReport(row.reportId)
                            : onRun(row.runId)
                        }
                      >
                        {row.name}
                      </button>
                      <small>
                        <BeijingTime value={row.startedAt ?? row.createdAt} />
                      </small>
                    </div>
                  </div>
                  <div>
                    <b className={'night-kind ' + row.kind}>{row.kind}</b>{' '}
                    {source[row.source]}
                  </div>
                  <span
                    className="night-short-label"
                    title={row.environment.name}
                  >
                    {row.environment.name}
                  </span>
                  <div>
                    <ExecutionStateTag state={row.state} />
                    <small>{progressInfo.label}</small>
                    {progressInfo.lastReported && (
                      <small>{progressInfo.lastReported}</small>
                    )}
                    {!!skipped &&
                      (reportId ? (
                        <button
                          className="night-name"
                          type="button"
                          title="查看本轮未执行原因"
                          onClick={() => onReport(reportId, false, true)}
                        >
                          未执行 {counts(skipped)}
                        </button>
                      ) : (
                        <small>未执行 {counts(skipped)}</small>
                      ))}
                    {row.progressClosedAt ? (
                      <small>平台进度已关闭</small>
                    ) : (
                      <div
                        className="progress mt"
                        role="progressbar"
                        aria-label={`${row.name}执行进度`}
                        aria-valuenow={progress(row, progressInfo.count ?? 0)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <span
                          style={{
                            width: `${progress(row, progressInfo.count ?? 0)}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    {statistics ? (
                      <>
                        <strong>
                          {counts(statistics.passed)} /{' '}
                          {counts(
                            row.statistics?.denominator ?? row.totalItems,
                          )}{' '}
                          通过
                        </strong>
                        <small>
                          {counts(statistics.failed)} 失败 ·{' '}
                          {counts(statistics.notReported)} 未回传
                        </small>
                        <small>
                          {counts(statistics.inconclusive)} 证据不足 ·{' '}
                          {counts(statistics.blocked)} 阻塞 ·{' '}
                          {counts(statistics.notExecuted)} 未执行
                        </small>
                        {'notAssessed' in statistics &&
                          BigInt(statistics.notAssessed) > 0n && (
                            <small>
                              {counts(statistics.notAssessed)} 未评估
                            </small>
                          )}
                      </>
                    ) : (
                      <small>暂无可查看结果</small>
                    )}
                  </div>
                  <div>
                    <DeliveryStatusTag status={row.deliveryStatus} />
                    <small>{progressInfo.returned}</small>
                  </div>
                  <div className="night-record-controls">
                    <Button
                      size="small"
                      onClick={() =>
                        row.reportId ? onReport(row.reportId) : onRun(row.runId)
                      }
                    >
                      {row.reportId ? '查看报告' : '查看进度'}
                    </Button>
                    <Dropdown
                      trigger={['click']}
                      classNames={{ root: 'compact-action-menu' }}
                      menu={{
                        items: [
                          { key: 'progress', label: '执行进度' },
                          { key: 'delivery', label: '补传与证据缺口' },
                          ...(reportId
                            ? [
                                { key: 'snapshot', label: '执行快照' },
                                {
                                  key: 'export',
                                  label: '下载 HTML 快照',
                                  disabled: exporting,
                                },
                              ]
                            : []),
                          ...(planId
                            ? [{ key: 'plan', label: '查看计划' }]
                            : []),
                          {
                            key: 'details',
                            label: showDetails
                              ? '收起执行信息'
                              : '展开执行信息',
                          },
                        ],
                        onClick: ({ key }) => {
                          if (key === 'progress') onRun(row.runId);
                          if (key === 'delivery') openDelivery();
                          if (key === 'snapshot' && reportId)
                            onReport(reportId, true);
                          if (key === 'export' && reportId) onExport(reportId);
                          if (key === 'plan' && planId)
                            routeLocation.hash = `plans?${new URLSearchParams({ projectId: project.id, kind: row.kind, planId })}`;
                          if (key === 'details')
                            setExpanded(showDetails ? undefined : row.runId);
                        },
                      }}
                    >
                      <Button
                        size="small"
                        type="text"
                        aria-label={'更多执行信息 · ' + row.name}
                        title="更多执行信息"
                        icon={<MoreOutlined />}
                      />
                    </Dropdown>
                  </div>
                </div>
                {row.kind === 'API' &&
                  (row.state === 'running' || row.state === 'stopping') && (
                    <div className="row wrap night-stop">
                      <Button
                        danger
                        disabled={
                          !project.roles.includes('tester') ||
                          row.state === 'stopping'
                        }
                        onClick={() =>
                          setStopTarget({
                            runId: row.runId,
                            name: row.name,
                            currentCase: row.currentCase?.title ?? null,
                            session: crypto.randomUUID(),
                          })
                        }
                      >
                        停止后续用例
                      </Button>
                    </div>
                  )}
                {showDetails && (
                  <div className="night-run-expanded">
                    <div className="row wrap">
                      <span>执行编号</span>
                      <Typography.Text code copyable>
                        {businessNumber(row.runId)}
                      </Typography.Text>
                      {statistics ? (
                        <>
                          <span className="badge amber">
                            未执行 {counts(statistics.notExecuted)}
                          </span>
                          {BigInt(statistics.blocked) > 0n && (
                            <span className="badge amber">
                              阻塞 {counts(statistics.blocked)}
                            </span>
                          )}
                          {BigInt(statistics.inconclusive) > 0n && (
                            <span className="badge">
                              证据不足 {counts(statistics.inconclusive)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="caption">暂无可查看结果</span>
                      )}
                    </div>
                    {row.kind === 'UI' &&
                      row.source !== 'uiArchive' &&
                      row.progressClosedAt && (
                        <p className="caption mt">
                          平台进度展示已关闭 ·{' '}
                          <BeijingTime value={row.progressClosedAt} detail />
                        </p>
                      )}
                    {row.kind === 'UI' &&
                      row.source !== 'uiArchive' &&
                      !row.progressClosedAt &&
                      row.state === 'running' && (
                        <p className="caption mt">
                          {row.lastProgressAt ? (
                            <>
                              最近上报：
                              <BeijingTime value={row.lastProgressAt} />
                            </>
                          ) : (
                            '尚未收到进度'
                          )}
                        </p>
                      )}
                    <div className="row wrap mt">
                      <span className="caption">
                        创建人 {row.createdBy.name}
                        {!row.createdBy.active ? '（当前账号已停用）' : ''}
                      </span>
                      {row.productBuild && (
                        <span className="caption">
                          被测版本 {row.productBuild}
                        </span>
                      )}
                      <span className="caption">
                        {row.requirementPreview
                          .map(
                            (requirement) =>
                              `${requirement.title} v${requirement.versionNo}`,
                          )
                          .join('、')}
                        {BigInt(row.requirementCount) >
                        BigInt(row.requirementPreview.length)
                          ? ` 等 ${counts(row.requirementCount)} 项需求`
                          : ''}
                      </span>
                      {row.kind === 'API' && (
                        <span className="caption">
                          清理：{cleanup[row.cleanupState]}
                        </span>
                      )}
                      {row.durationMs !== null && (
                        <span className="caption">
                          耗时{' '}
                          {row.durationMs < 1000
                            ? `${row.durationMs} 毫秒`
                            : `${(row.durationMs / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 秒`}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {row.currentCase && (
                  <p className="caption mt">
                    当前用例：{row.currentCase.title}
                    {row.state === 'stopping'
                      ? '；按原策略完成当前用例及清理后停止后续用例。'
                      : ''}
                  </p>
                )}
                {row.deliveryStatus === 'incomplete' && (
                  <div className="notice amber mt">
                    业务结论保留；已提交结果 {counts(row.reportedItems)}/
                    {counts(row.totalItems)}，缺失文件{' '}
                    {counts(row.missingFileCount)}。
                    {row.reportId && (
                      <Button size="small" onClick={openDelivery}>
                        查看补传与证据缺口
                      </Button>
                    )}
                  </div>
                )}
                {(BigInt(row.invalidResultCount) > 0n ||
                  BigInt(row.assessmentBasisChangedCount) > 0n) && (
                  <p className="caption mt">
                    结果结构异常 {counts(row.invalidResultCount)} ·
                    人工结论基准已变化 {counts(row.assessmentBasisChangedCount)}
                    ，请核对逐项事实。
                  </p>
                )}
              </article>
            );
          })}
        </section>
      )}

      {!loading && !data?.records.length && (data || error) ? (
        <section className="card mb">
          {error ? (
            <ResultListState
              state="error"
              title="执行记录读取失败"
              description={error}
              action={<Button onClick={refreshList}>重新读取</Button>}
            />
          ) : query || state || attention || executionSource ? (
            <ResultListState
              state="no-match"
              title={
                origin === 'archive'
                  ? '没有匹配的独立归档'
                  : '没有匹配的执行记录'
              }
              description={noMatchingResultsHint}
            />
          ) : (
            <ResultListState
              state="empty"
              title={origin === 'archive' ? '暂无独立归档' : '暂无执行记录'}
              description={
                origin === 'archive'
                  ? '上传本地独立归档后，这里会显示归档记录。'
                  : '完成一次测试执行后，这里会显示执行记录和报告。'
              }
              action={
                origin === 'formal' ? (
                  <Button onClick={onViewPlans}>查看测试计划</Button>
                ) : undefined
              }
            />
          )}
        </section>
      ) : null}
      {data && (
        <QueryPagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          unit="条执行记录"
          maxPageSize={100}
          onChange={(next, size) => {
            if (loading) return;
            setPageSize(size);
            setPage(next);
          }}
        />
      )}
      {stopTarget && (
        <ExecutionStopDialog
          key={stopTarget.session}
          userId={userId}
          projectId={project.id}
          target={stopTarget}
          onClose={() => setStopTarget(null)}
          onAcknowledged={() => setRefresh((value) => value + 1)}
        />
      )}
      {closeProgress && (
        <ProgressCloseDialog
          key={closeProgress.session}
          userId={userId}
          projectId={project.id}
          targets={closeProgress.targets}
          {...(closeProgress.recovery
            ? { recovery: closeProgress.recovery }
            : {})}
          onClose={() => setCloseProgress(null)}
          onChanged={() => {
            setSelected(new Map());
            setRefresh((value) => value + 1);
          }}
        />
      )}
    </>
  );
}
