import { formatBeijingTime } from './beijing-time';
import { ResultListState } from './result-list';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Skeleton, Modal } from 'antd';
import { z } from 'zod';
import { projectOverviewSchema } from '../../../packages/contracts/src/overview';
import { api, describeError } from './api';
import { PageHeading } from './page-heading';
import { AppIcon } from './app-icon';
import type { Project } from './types';

import {
  OverviewDistribution,
  RunRate,
  type RunRecord,
  type Outcome,
} from './overview-distribution';
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import './night-overview.css';
export function OverviewPage({
  project,
  onNotifications,
}: {
  project: Project;
  onNotifications: () => void;
}) {
  const [data, setData] = useState<z.infer<
    typeof projectOverviewSchema
  > | null>(null);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState<string>();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const epoch = useRef(0);
  useEffect(() => {
    const controller = new AbortController(),
      generation = ++epoch.current;
    setData(null);
    setError(undefined);
    setLoading(true);
    void api(
      `/projects/${project.id}/overview`,
      { signal: controller.signal },
      projectOverviewSchema,
    )
      .then((response) => {
        if (!controller.signal.aborted && generation === epoch.current) {
          if (response.projectId !== project.id)
            throw Error('概览项目范围不符。');
          setData(response);
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted && generation === epoch.current)
          setError(describeError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted && generation === epoch.current)
          setLoading(false);
      });
    return () => controller.abort();
  }, [project.id, refresh]);
  const go = (
    page: string,
    params: Record<string, string | undefined> = {},
  ) => {
    const query = new URLSearchParams({ projectId: project.id });
    for (const [key, value] of Object.entries(params))
      if (value !== undefined) query.set(key, value);
    window.location.hash = `${page}?${query}`;
  };
  const count = (value: number) => value.toLocaleString('zh-CN');
  const labels = { inProgress: '进行中', archived: '已归档' };
  const runLabels = {
    prepared: '已准备',
    queued: '排队中',
    running: '执行中',
    stopping: '终止中',
    completed: '已完成',
    terminated: '已终止',
    interrupted: '已中断',
    recoveryRequired: '需核对恢复',
  };

  const review = (kind: 'UI' | 'API') => {
    setReviewOpen(false);
    go('cases', { review: 'unapproved', kind });
  };
  const choose = () => {
    if (data?.stats.pendingApiCases && data.stats.pendingUiCases) {
      setReviewOpen(true);
      return;
    }
    review(data?.stats.pendingApiCases ? 'API' : 'UI');
  };
  const open = (run: RunRecord, originalOutcome?: Outcome) =>
    go(
      'reports',
      run.reportId
        ? { reportId: run.reportId, kind: run.kind, originalOutcome }
        : { runId: run.runId, kind: run.kind },
    );
  const stats = data?.stats;
  const work = data?.myWork;
  const metrics = [
    {
      label: '进行中需求',
      value: stats?.ongoingRequirements,
      hint:
        '含长期未活跃需求 ' +
        (stats?.inactiveOngoingRequirements ?? '—') +
        ' 个',
      click: () => go('requirements'),
    },
    {
      label: '待评审用例',
      value: stats?.pendingCases,
      hint:
        'UI ' +
        (stats?.pendingUiCases ?? '—') +
        ' · 接口 ' +
        (stats?.pendingApiCases ?? '—'),
      click: () => setReviewOpen(true),
    },
    {
      label: '未关闭缺陷',
      value: stats?.openIssues,
      hint: '不含 AI 待确认问题',
      click: () => go('issues'),
    },
    {
      label: '执行记录',
      value: stats?.executionRecords,
      hint: 'UI 与接口分别保留历史',
      click: () => go('reports'),
    },
  ];
  const tasks = [
    {
      name: '待评审用例',
      icon: <AppIcon name="check" />,
      value: work?.pendingCases,
      click: () => setReviewOpen(true),
    },
    {
      name: 'AI 待确认问题',
      icon: <AppIcon name="spark" />,
      value: work?.pendingProblems,
      click: () => go('issues', { tab: 'problems', scope: 'all' }),
    },
    {
      name: '我负责的缺陷',
      icon: <AppIcon name="bug" />,
      value: work?.ownedOpenIssues,
      click: () => go('issues', { scope: 'mine', tab: 'formal' }),
    },
    {
      name: '结果待补传',
      icon: <AppIcon name="file" />,
      value: work?.incompleteDeliveries,
      click: () => go('reports', { attention: 'pending' }),
    },
  ];
  return (
    <div className="overview-page night-overview">
      <PageHeading
        primaryLayout
        title="项目概览"
        actions={
          <>
            <Button
              icon={<AppIcon name="calendar" />}
              onClick={() => go('plans')}
            >
              测试计划
            </Button>
            <Button type="primary" onClick={choose}>
              查看待评审
              {stats && (
                <span className="night-count">{count(stats.pendingCases)}</span>
              )}
              <AppIcon name="arrow" />
            </Button>
          </>
        }
      />
      {error && (
        <Alert
          className="section-alert"
          type="error"
          title={error}
          showIcon
          action={
            <Button onClick={() => setRefresh((v) => v + 1)}>
              重新读取概览
            </Button>
          }
        />
      )}
      <div className="card night-metrics">
        {metrics.map((item) => (
          <button
            type="button"
            key={item.label}
            onClick={item.click}
            title={item.hint}
            disabled={!data}
          >
            <span>{item.label}</span>
            <b>{item.value == null ? '—' : count(item.value)}</b>
          </button>
        ))}
      </div>
      {loading && <Skeleton active />}
      {data && (
        <div className="night-overview-grid">
          <OverviewDistribution runs={data.recentExecutions} open={open} />
          <section className="card night-tasks">
            <div className="night-block-head">
              <h2>我的待办</h2>
              <div className="night-task-tools">
                <Button
                  type="text"
                  aria-label="查看通知"
                  title="查看通知"
                  onClick={onNotifications}
                  icon={<AppIcon name="bell" />}
                />
                <Button
                  type="text"
                  aria-label="刷新概览"
                  title="刷新概览"
                  onClick={() => setRefresh((v) => v + 1)}
                  icon={<ReloadOutlined />}
                />
              </div>
            </div>
            {tasks.map((item) => (
              <button
                type="button"
                key={item.name}
                className="night-entry"
                onClick={item.click}
              >
                <span className="night-task-icon">{item.icon}</span>
                <span className="night-entry-text">{item.name}</span>
                <b>{item.value}</b>
                <RightOutlined />
              </button>
            ))}
          </section>
          <section className="card night-recent">
            <div className="night-block-head">
              <h2>最近执行</h2>
              <Button type="link" size="small" onClick={() => go('reports')}>
                全部记录
                <RightOutlined />
              </Button>
            </div>
            {data.recentExecutions.map((run) => (
              <button
                key={run.runId}
                className="night-entry"
                title={[
                  run.runId,
                  run.name,
                  run.environment.name,
                  formatBeijingTime(run.startedAt ?? run.createdAt, true),
                  run.executionProvenance === 'protocol-synthetic'
                    ? '合成协议结果，非真实 UI 执行'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                onClick={() => open(run)}
                aria-label={
                  (run.reportId ? '查看报告' : '查看进度') + ' · ' + run.name
                }
              >
                <span className={'night-kind ' + run.kind}>{run.kind}</span>
                <span className="night-entry-text">
                  <strong title={run.name}>{run.name}</strong>
                  <small>
                    <time
                      dateTime={run.startedAt ?? run.createdAt}
                      title={formatBeijingTime(
                        run.startedAt ?? run.createdAt,
                        true,
                      )}
                    >
                      {formatBeijingTime(
                        run.startedAt ?? run.createdAt,
                      ).replace('-', '/')}
                    </time>{' '}
                    · {run.environment.name}
                    {run.deliveryStatus === 'incomplete' ? ' · 待补传' : ''}
                  </small>
                </span>
                {run.executionProvenance === 'protocol-synthetic' && (
                  <span
                    className="night-provenance-note"
                    title="合成协议结果，非真实 UI 执行"
                    aria-label="合成协议结果，非真实 UI 执行"
                  >
                    合成
                  </span>
                )}
                <RunRate run={run} />
                <span
                  className={
                    'badge ' +
                    (run.state === 'completed'
                      ? 'green'
                      : run.state === 'running' || run.state === 'stopping'
                        ? 'blue'
                        : '')
                  }
                >
                  {runLabels[run.state]}
                </span>
                <RightOutlined />
              </button>
            ))}
            {!data.recentExecutions.length && (
              <ResultListState
                state="empty"
                size="compact"
                title="暂无执行记录"
              />
            )}
          </section>
          <section className="card">
            <div className="night-block-head">
              <h2>我参与的需求</h2>
              <Button
                type="link"
                size="small"
                onClick={() => go('requirements')}
              >
                全部需求
                <RightOutlined />
              </Button>
            </div>
            {data.participatingRequirements.map((r) => (
              <button
                className="night-entry"
                key={r.id}
                title={r.title}
                onClick={() => go('requirements', { requirementId: r.id })}
              >
                <span className="night-entry-text">
                  <strong>{r.title}</strong>
                  <small title={r.businessNumber ?? r.id}>
                    {r.businessNumber ?? r.id.slice(0, 8)} · v
                    {r.latestVersionNo}
                  </small>
                </span>
                <span
                  className={
                    'badge ' +
                    (r.lifecycle === 'archived'
                      ? ''
                      : r.inactive
                        ? 'amber'
                        : 'green')
                  }
                >
                  {r.lifecycle === 'inProgress' && r.inactive
                    ? '长期未活跃'
                    : labels[r.lifecycle]}
                </span>
                <RightOutlined />
              </button>
            ))}
            {!data.participatingRequirementsTotal && (
              <ResultListState
                state="empty"
                size="compact"
                title="暂无参与的需求"
                description="可在需求管理中维护参与名单。"
              />
            )}
            {data.participatingRequirementsTotal >
              data.participatingRequirements.length && (
              <p className="caption">
                已显示 {data.participatingRequirements.length} /{' '}
                {data.participatingRequirementsTotal} 项
              </p>
            )}
          </section>
        </div>
      )}
      <Modal
        open={reviewOpen}
        title="待评审用例"
        footer={null}
        onCancel={() => setReviewOpen(false)}
      >
        {stats && (
          <>
            <button className="night-entry" onClick={() => review('UI')}>
              <span className="night-entry-text">UI 用例</span>
              <b>{stats.pendingUiCases} 条</b>
              <RightOutlined />
            </button>
            <button className="night-entry" onClick={() => review('API')}>
              <span className="night-entry-text">接口自动化用例</span>
              <b>{stats.pendingApiCases} 条</b>
              <RightOutlined />
            </button>
          </>
        )}
      </Modal>
      {data && (
        <p className="caption mt">
          <time
            dateTime={data.capturedAt}
            title={formatBeijingTime(data.capturedAt, true)}
          >
            更新于 {formatBeijingTime(data.capturedAt).replace('-', '/')}
          </time>
        </p>
      )}
    </div>
  );
}
