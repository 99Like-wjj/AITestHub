import { nightTablePagination } from './table-pagination';
import { ResultListState } from './result-list';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { z } from 'zod';
import {
  personalUsageSchema,
  platformUsageSchema,
} from '../../../packages/contracts/src/conversations';
import type { PersonalUsage } from '../../../packages/contracts/src/conversations';
import { api, describeError } from './api';
import {
  usageHeatmapLegend,
  usageHeatmapLevel,
  usageHeatmapText,
  groupModelRowSpan,
  type UsageHeatmapScope,
} from './usage-heatmap';
import './usage.css';

const sourceLabels = {
  chat: '用户聊天',
  auxiliary: '用户触发辅助',
  background: '后台任务',
};
const count = (value: string | null | undefined) =>
  value === null || value === undefined
    ? '未记录'
    : BigInt(value).toLocaleString('zh-CN');
const taskDuration = (milliseconds: string) => {
  const value = BigInt(milliseconds);
  if (value < 1000n) return `${value} 毫秒`;
  const seconds = value / 1000n;
  if (seconds < 60n) return `${seconds} 秒`;
  return `${(seconds / 60n).toLocaleString('zh-CN')} 分 ${seconds % 60n} 秒`;
};

export function Heatmap({
  days,
  scope,
}: {
  days: PersonalUsage['heatmap'];
  scope: UsageHeatmapScope;
}) {
  const calendar = useRef<HTMLDivElement>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const afterCalendar = useRef<HTMLParagraphElement>(null);
  const first = days[0];
  const padding = first
    ? (new Date(`${first.date}T00:00:00Z`).getUTCDay() + 6) % 7
    : 0;
  const cells: (PersonalUsage['heatmap'][number] | null)[] = [
    ...Array.from({ length: padding }, () => null),
    ...days,
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, week) =>
    cells.slice(week * 7, week * 7 + 7),
  );
  return (
    <div className="usage-calendar-scroll">
      <Button
        size="small"
        type="link"
        onClick={() => afterCalendar.current?.focus()}
      >
        跳过日期区，查看用量表
      </Button>
      <div
        ref={calendar}
        className="usage-calendar"
        role="group"
        aria-label={`${scope === 'platform' ? '平台' : '个人'}最近365天Token年度热力图；上下键前后一天，左右键前后一周，Home/End到首末日期，Tab离开日期区`}
      >
        <div className="usage-day-labels">
          <span />
          <span>一</span>
          <span>二</span>
          <span>三</span>
          <span>四</span>
          <span>五</span>
          <span>六</span>
          <span>日</span>
        </div>
        {weeks.map((week, index) => (
          <div className="usage-week" key={index}>
            <span className="usage-month">
              {week
                .find((day) => day?.date.endsWith('-01'))
                ?.date.slice(5, 7)
                .replace(/^0/, '') ??
                (index === 0 ? first?.date.slice(5, 7).replace(/^0/, '') : '')}
            </span>
            {week.map((day, at) => {
              if (!day)
                return (
                  <span
                    className="usage-cell outside"
                    key={`outside-${at}`}
                    aria-hidden="true"
                  />
                );
              const level = usageHeatmapLevel(day.tokens, scope);
              const text = usageHeatmapText(day.date, day.tokens);
              return (
                <Tooltip key={day.date} title={text}>
                  <span
                    className={`usage-cell level-${level}`}
                    tabIndex={
                      day.date ===
                      (focusedDate &&
                      days.some((item) => item.date === focusedDate)
                        ? focusedDate
                        : first?.date)
                        ? 0
                        : -1
                    }
                    onFocus={() => setFocusedDate(day.date)}
                    onKeyDown={(event) => {
                      const at = days.findIndex(
                        (item) => item.date === day.date,
                      );
                      const offset = {
                        ArrowUp: -1,
                        ArrowDown: 1,
                        ArrowLeft: -7,
                        ArrowRight: 7,
                      }[event.key];
                      const target =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? days.length - 1
                            : offset === undefined
                              ? null
                              : Math.max(
                                  0,
                                  Math.min(days.length - 1, at + offset),
                                );
                      if (target === null) return;
                      event.preventDefault();
                      const date = days[target]?.date;
                      if (date) {
                        setFocusedDate(date);
                        calendar.current
                          ?.querySelector<HTMLElement>(
                            `[data-usage-date="${date}"]`,
                          )
                          ?.focus();
                      }
                    }}
                    aria-label={text}
                    data-usage-date={day.date}
                  />
                </Tooltip>
              );
            })}
          </div>
        ))}
      </div>
      <Space wrap className="section-alert">
        <Typography.Text type="secondary">已记录 Token</Typography.Text>
        {usageHeatmapLegend(scope).map(({ level, label }) => (
          <Tooltip key={level} title={label} trigger={['hover', 'focus']}>
            <span
              className={`usage-cell level-${level}`}
              tabIndex={0}
              aria-label={label}
            />
          </Tooltip>
        ))}
        <Typography.Text type="secondary">
          灰格为零或无已记录 Token，绿色深浅表示实际已记录数量。
        </Typography.Text>
      </Space>
      <p ref={afterCalendar} tabIndex={-1} className="caption">
        日期区结束。Tab 继续查看下方用量表。
      </p>
    </div>
  );
}

export function PersonalUsagePanel() {
  const [data, setData] = useState<PersonalUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  async function load(signal?: AbortSignal) {
    const epoch = ++generation.current;
    setLoading(true);
    try {
      const result = await api(
        '/me/usage',
        signal ? { signal } : {},
        personalUsageSchema,
      );
      if (!signal?.aborted && epoch === generation.current) {
        setData(result);
        setError(undefined);
      }
    } catch (failure) {
      if (!signal?.aborted && epoch === generation.current) {
        setData(null);
        setError(describeError(failure));
      }
    } finally {
      if (!signal?.aborted && epoch === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void load(controller.signal);
    return () => controller.abort();
  }, []);
  const knownTotal =
    data?.models.reduce(
      (total, entry) =>
        total + (entry.tokens === null ? 0n : BigInt(entry.tokens)),
      0n,
    ) ?? 0n;
  const modelRows = data?.models ?? [];
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary">
        最近 365 天的个人 AI 用量，按北京时间统计。
      </Typography.Paragraph>
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button loading={loading} onClick={() => void load()}>
              重新读取用量
            </Button>
          }
        />
      )}
      {data && (
        <>
          <div className="usage-summary-grid">
            <Card size="small">
              <Typography.Text type="secondary">已记录总 Token</Typography.Text>
              <Typography.Title level={3}>
                {count(data.summary?.total_tokens)}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">确认请求次数</Typography.Text>
              <Typography.Title level={3}>
                {count(data.summary?.confirmed_requests)}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">
                平台主动任务活跃天
              </Typography.Text>
              <Typography.Title level={3}>
                {count(data.summary?.active_days)}
              </Typography.Title>
              <Typography.Text type="secondary">
                最长单次任务{' '}
                {data.longestTaskPolicy ===
                  'worker-start-to-matching-terminal-event' &&
                data.summary?.longest_task_ms != null
                  ? taskDuration(data.summary.longest_task_ms)
                  : data.longestTaskPolicy ===
                      'worker-start-to-matching-terminal-event'
                    ? '暂无可核时长'
                    : '统计口径尚未取得'}
              </Typography.Text>
              <details>
                <summary>统计细则</summary>
                <Typography.Text type="secondary">
                  {data.longestTaskPolicy ===
                  'worker-start-to-matching-terminal-event'
                    ? `仅计算已记录的实际处理时长。已记录 ${count(data.summary?.known_task_durations)} 项，无法确定时长 ${count(data.summary?.unknown_task_durations)} 项，未启动 ${count(data.summary?.not_started_tasks)} 项。排队和结束后的人工等待时间不计入。`
                    : '当前无法确定任务的实际处理时长。'}
                </Typography.Text>
              </details>
            </Card>
          </div>
          <Card title="年度 Token 热力图" size="small">
            <Heatmap days={data.heatmap} scope="personal" />
          </Card>
          <Table
            size="small"
            rowKey={(entry) => `${entry.model_key}:${entry.source}`}
            dataSource={modelRows}
            pagination={false}
            scroll={{ x: 720 }}
            locale={{
              emptyText: (
                <ResultListState
                  state="empty"
                  size="compact"
                  title="暂无模型调用记录"
                />
              ),
            }}
            columns={[
              {
                title: '模型',
                render: (_, entry) => (
                  <div>
                    <Typography.Text strong>
                      {entry.model_display_name}
                    </Typography.Text>
                    <div className="caption">{entry.model_service_name}</div>
                  </div>
                ),
                onCell: (entry, index) => ({
                  rowSpan: groupModelRowSpan(
                    modelRows,
                    index ?? 0,
                    entry.model_key,
                  ),
                }),
              },
              {
                title: '调用用途',
                render: (_, entry) => sourceLabels[entry.source],
              },
              {
                title: '已记录 Token',
                align: 'right',
                className: 'usage-number',
                dataIndex: 'tokens',
                render: (value: string | null) => count(value),
              },
              {
                title: '已知总额内占比',
                align: 'right',
                className: 'usage-number',
                render: (_, entry) =>
                  entry.tokens === null || knownTotal === 0n
                    ? '—'
                    : `${(Number((BigInt(entry.tokens) * 10000n) / knownTotal) / 100).toFixed(2)}%`,
              },
              {
                title: '确认请求',
                align: 'right',
                className: 'usage-number',
                dataIndex: 'calls',
                render: (value: string) => count(value),
              },
            ]}
          />
        </>
      )}
    </Space>
  );
}

export function PlatformUsagePanel() {
  const [data, setData] = useState<z.infer<typeof platformUsageSchema> | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  async function load(signal?: AbortSignal) {
    const epoch = ++generation.current;
    setLoading(true);
    try {
      const result = await api(
        '/admin/usage',
        signal ? { signal } : {},
        platformUsageSchema,
      );
      if (!signal?.aborted && epoch === generation.current) {
        setData(result);
        setError(undefined);
      }
    } catch (failure) {
      if (!signal?.aborted && epoch === generation.current) {
        setData(null);
        setError(describeError(failure));
      }
    } finally {
      if (!signal?.aborted && epoch === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void load(controller.signal);
    return () => controller.abort();
  }, []);
  const knownTotal =
    data?.byModel.reduce(
      (total, entry) =>
        total + (entry.tokens === null ? 0n : BigInt(entry.tokens)),
      0n,
    ) ?? 0n;
  const modelRows = data?.byModel ?? [];
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card title="平台 AI 使用监控">
        <Typography.Paragraph type="secondary" className="section-alert">
          最近 365 天的用户 AI 用量，按北京时间统计。
        </Typography.Paragraph>
        {error && (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button loading={loading} onClick={() => void load()}>
                重新读取统计
              </Button>
            }
          />
        )}
        {data && (
          <>
            <Space wrap>
              <Tag>已记录 Token：{count(data.totals?.tokens)}</Tag>
              <Tag>确认请求：{count(data.totals?.calls)}</Tag>
            </Space>
            <Card
              size="small"
              title="平台年度 Token 热力图"
              className="section-alert"
            >
              <Heatmap days={data.heatmap} scope="platform" />
            </Card>
            <Tabs
              className="platform-usage-tabs"
              defaultActiveKey="model"
              items={[
                {
                  key: 'model',
                  label: '模型',
                  children: (
                    <Table
                      size="small"
                      rowKey={(entry) => `${entry.model_key}:${entry.source}`}
                      dataSource={modelRows}
                      locale={{
                        emptyText: (
                          <ResultListState
                            state="empty"
                            size="compact"
                            title="暂无模型调用记录"
                          />
                        ),
                      }}
                      pagination={false}
                      columns={[
                        {
                          title: '模型',
                          render: (_, entry) => (
                            <div>
                              <Typography.Text strong>
                                {entry.model_display_name}
                              </Typography.Text>
                              <div className="caption">
                                {entry.model_service_name}
                              </div>
                            </div>
                          ),
                          onCell: (entry, index) => ({
                            rowSpan: groupModelRowSpan(
                              modelRows,
                              index ?? 0,
                              entry.model_key,
                            ),
                          }),
                        },
                        {
                          title: '调用用途',
                          render: (_, entry) => sourceLabels[entry.source],
                        },
                        {
                          title: '已记录Token',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'tokens',
                          render: (value: string | null) => count(value),
                        },
                        {
                          title: '已知总额内占比',
                          align: 'right',
                          className: 'usage-number',
                          render: (_, entry) =>
                            entry.tokens === null || knownTotal === 0n
                              ? '—'
                              : `${(Number((BigInt(entry.tokens) * 10000n) / knownTotal) / 100).toFixed(2)}%`,
                        },
                        {
                          title: '确认请求',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'calls',
                          render: (value: string) => count(value),
                        },
                      ]}
                    />
                  ),
                },
                {
                  key: 'person',
                  label: '人员',
                  children: (
                    <Table
                      rowKey="user_id"
                      locale={{
                        emptyText: (
                          <ResultListState
                            state="empty"
                            size="compact"
                            title="暂无用户用量记录"
                          />
                        ),
                      }}
                      size="small"
                      dataSource={data.byUser.filter(
                        (entry) => entry.tokens !== null,
                      )}
                      pagination={nightTablePagination(
                        data.byUser.filter((entry) => entry.tokens !== null)
                          .length,
                      )}
                      columns={[
                        { title: '姓名', dataIndex: 'display_name' },
                        { title: '账号', dataIndex: 'account' },
                        {
                          title: '已记录 Token',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'tokens',
                          render: (value: string | null) => count(value),
                        },
                        {
                          title: '确认请求',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'calls',
                          render: (value: string) => count(value),
                        },
                      ]}
                    />
                  ),
                },
                {
                  key: 'purpose',
                  label: '用途',
                  children: (
                    <Table
                      rowKey="source"
                      locale={{
                        emptyText: (
                          <ResultListState
                            state="empty"
                            size="compact"
                            title="暂无各用途调用记录"
                          />
                        ),
                      }}
                      size="small"
                      pagination={false}
                      dataSource={data.bySource.filter(
                        (entry) => entry.tokens !== null,
                      )}
                      columns={[
                        {
                          title: '调用用途',
                          render: (_, entry) => sourceLabels[entry.source],
                        },
                        {
                          title: 'Token',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'tokens',
                          render: (value: string | null) => count(value),
                        },
                        {
                          title: '确认请求',
                          align: 'right',
                          className: 'usage-number',
                          dataIndex: 'calls',
                          render: (value: string) => count(value),
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </>
        )}
      </Card>
    </Space>
  );
}
