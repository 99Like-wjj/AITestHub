import { humanText, businessNumber } from './business-numbers';
import { useState } from 'react';
import { Button, Empty, Modal, Segmented, Tooltip } from 'antd';
import {
  BarChartOutlined,
  PieChartOutlined,
  RightOutlined,
} from '@ant-design/icons';
import type { z } from 'zod';
import type { executionRecordSchema } from '../../../packages/contracts/src/ui-results';
export type RunRecord = z.infer<typeof executionRecordSchema>;
const outcomes = [
  ['passed', '通过'],
  ['failed', '失败'],
  ['blocked', '阻塞'],
  ['notExecuted', '未执行'],
  ['inconclusive', '证据不足'],
  ['notReported', '未回传'],
] as const;
export type Outcome = (typeof outcomes)[number][0];
const palette = [
  'var(--night-pass)',
  '#ff695e',
  '#ffb439',
  'var(--night-skipped)',
  '#d077ab',
  '#9aa6b7',
];
function original(run: RunRecord) {
  const stats = run.statistics;
  if (
    !stats ||
    !run.reportId ||
    run.invalidResultCount ||
    !stats.denominator ||
    stats.denominator !== run.totalItems
  )
    return null;
  const values = outcomes.map(([k]) => stats.original[k]);
  return values.reduce((n, v) => n + v, 0) === stats.denominator ? stats : null;
}
function share(count: number, total: number) {
  return ((100 * count) / total).toFixed(1).replace(/\.0$/, '') + '%';
}
export function RunBar({ run }: { run: RunRecord }) {
  const stats = original(run);
  if (!stats) return null;
  const summary = outcomes
    .map(([key, label]) => label + ' ' + stats.original[key])
    .join('，');
  return (
    <span className="night-spark" title={summary} aria-label={summary}>
      {outcomes.map(([key], i) =>
        stats.original[key] ? (
          <i
            key={key}
            style={{ background: palette[i], flex: stats.original[key] }}
          />
        ) : null,
      )}
    </span>
  );
}
export function RunRate({ run }: { run: RunRecord }) {
  const stats = original(run);
  return stats ? (
    <span className="night-rate">
      <RunBar run={run} />
      {share(stats.original.passed, stats.denominator)}
    </span>
  ) : null;
}
export function OverviewDistribution({
  runs,
  open,
}: {
  runs: RunRecord[];
  open: (run: RunRecord, originalOutcome?: Outcome) => void;
}) {
  const [kind, setKind] = useState('全部');
  const [bars, setBars] = useState(false);
  const [detail, show] = useState<Outcome | 'all'>();
  const [highlight, setHighlight] = useState<Outcome>();
  const [focused, setFocused] = useState<Outcome>();
  const focus = highlight ?? focused;
  const metric = detail === 'all' ? 'passed' : detail;
  const filtered = runs.filter((r) => kind === '全部' || r.kind === kind);
  const included = filtered.flatMap((r) => {
    const stats = original(r);
    return stats ? [{ run: r, stats }] : [];
  });
  const total = included.reduce((sum, r) => sum + r.stats.denominator, 0);
  const counts = outcomes.map(([key]) =>
    included.reduce((sum, r) => sum + r.stats.original[key], 0),
  );
  const fraction = total ? share(counts[0] ?? 0, total) : '—';
  return (
    <section className="card night-chart">
      <div className="night-block-head">
        <h2>
          执行原判{' '}
          <small>
            最近 {runs.length} 轮
            {kind !== '全部' && `中的 ${filtered.length} 轮`} · 通过 / 固定范围
          </small>
        </h2>
        <div className="night-controls">
          <Segmented
            options={['全部', 'UI', 'API']}
            value={kind}
            onChange={setKind}
          />
          <div
            role="group"
            aria-label="切换图表"
            className="night-chart-toggle"
          >
            <Tooltip title="条形图">
              <button
                type="button"
                aria-label="条形图"
                aria-pressed={bars}
                onClick={() => setBars(true)}
              >
                <BarChartOutlined rotate={90} />
              </button>
            </Tooltip>
            <Tooltip title="环形图">
              <button
                type="button"
                aria-label="环形图"
                aria-pressed={!bars}
                onClick={() => setBars(false)}
              >
                <PieChartOutlined />
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
      {!filtered.length ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            runs.length ? '最近的执行中没有此类型' : '暂无正式执行记录'
          }
        />
      ) : bars ? (
        <div className="night-chart-bars">
          {filtered.map((run) => {
            const stats = original(run);
            return (
              <button
                className="night-band"
                key={run.runId}
                onClick={() => open(run)}
              >
                <span className={'night-kind ' + run.kind}>{run.kind}</span>
                <span title={run.name}>{run.name}</span>
                <RunBar run={run} />
                <b>
                  {stats
                    ? stats.original.passed + ' / ' + stats.denominator
                    : run.reportId
                      ? '暂无统计'
                      : '查看进度'}
                </b>
              </button>
            );
          })}
          <div className="night-keys">
            {outcomes.map(([key, label], i) =>
              counts[i] ? (
                <small key={key}>
                  <i style={{ background: palette[i] }} />
                  {label}
                </small>
              ) : null,
            )}
          </div>
        </div>
      ) : !total ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="当前范围暂无可用的原判统计"
        />
      ) : (
        <div className="night-radial">
          <button
            type="button"
            className="night-donut"
            aria-label={'原始通过率 ' + fraction + '，查看各轮明细'}
            onClick={() => show('all')}
          >
            <svg viewBox="0 0 216 216" aria-hidden="true">
              <defs>
                <linearGradient id="night-arc" x1="0" y1="0" x2="1" y2="1">
                  <stop stopColor="var(--arc-hi)" />
                  <stop offset=".56" stopColor="var(--night-pass)" />
                  <stop offset="1" stopColor="var(--arc-lo)" />
                </linearGradient>
              </defs>
              <g transform="rotate(-90 108 108)">
                {counts.map((value, i) => {
                  if (!value) return null;
                  const pct = (100 * value) / total,
                    start =
                      (100 * counts.slice(0, i).reduce((a, b) => a + b, 0)) /
                      total,
                    gap = pct === 100 ? 0 : Math.min(0.55, pct * 0.18);
                  return (
                    <circle
                      key={i}
                      cx="108"
                      cy="108"
                      r="93"
                      pathLength="100"
                      fill="none"
                      stroke={i === 0 ? 'url(#night-arc)' : palette[i]}
                      strokeWidth={
                        focus && focus === outcomes[i]?.[0] ? 22 : 19
                      }
                      opacity={focus && focus !== outcomes[i]?.[0] ? 0.4 : 1}
                      strokeDasharray={String(pct - gap) + ' 100'}
                      strokeDashoffset={-start - gap / 2}
                    />
                  );
                })}
              </g>
            </svg>
            <span>
              <strong>
                {fraction.slice(0, -1)}
                <i>%</i>
              </strong>
              <small>原始通过率</small>
              <small>
                {counts[0]} / {total}
              </small>
            </span>
          </button>
          <div className="night-legend">
            {outcomes.map(([key, label], i) => {
              const n = counts[i] ?? 0;
              return !n && i > 3 ? null : (
                <button
                  type="button"
                  disabled={!n}
                  key={key}
                  aria-label={label + ' ' + n + ' 项，占 ' + share(n, total)}
                  onMouseEnter={() => {
                    if (n) setHighlight(key);
                  }}
                  onMouseLeave={() => setHighlight(undefined)}
                  onFocus={() => setFocused(key)}
                  onBlur={() => setFocused(undefined)}
                  onClick={() => show(key)}
                >
                  <i style={{ background: palette[i] }} />
                  <span>{label}</span>
                  <b>{n}</b>
                  <small>{share(n, total)}</small>
                  <RightOutlined />
                </button>
              );
            })}
          </div>
        </div>
      )}
      {filtered.length > 0 &&
        included.length !== filtered.length &&
        (bars || total > 0) && (
          <p className="caption">
            {filtered.length - included.length} 轮统计暂不可用，未计入本图
          </p>
        )}
      <Modal
        title={
          '执行原判 · ' + (outcomes.find(([key]) => key === metric)?.[1] ?? '')
        }
        footer={<Button onClick={() => show(undefined)}>完成</Button>}
        open={!!detail}
        onCancel={() => show(undefined)}
      >
        {metric && (
          <div className="night-scope">
            所选范围{' '}
            <strong>
              {included.reduce(
                (sum, row) => sum + row.stats.original[metric],
                0,
              )}{' '}
              / {total} 项
            </strong>
          </div>
        )}
        {metric &&
          included
            .filter(
              ({ stats }) => detail === 'all' || stats.original[metric] > 0,
            )
            .map(({ run, stats }) => (
              <button
                key={run.runId}
                className="night-entry"
                onClick={() => {
                  show(undefined);
                  open(run, detail === 'all' ? undefined : metric);
                }}
              >
                <span className={'night-kind ' + run.kind}>{run.kind}</span>
                <span className="night-entry-text">
                  <strong title={run.name}>{run.name}</strong>
                  <small
                    title={humanText(run.runId + ' · ' + run.environment.name)}
                  >
                    {businessNumber(run.runId)} · {run.environment.name}
                  </small>
                </span>
                <b>
                  {stats.original[metric]} / {stats.denominator}
                </b>
                <RightOutlined />
              </button>
            ))}
      </Modal>
    </section>
  );
}
