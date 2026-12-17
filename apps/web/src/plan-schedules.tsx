import { businessNumber } from './business-numbers';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal } from 'antd';
import { z } from 'zod';
import {
  planDetailSchema,
  planReceiptSchema,
} from '../../../packages/contracts/src/plans';
import { testConfigurationListSchema } from '../../../packages/contracts/src/test-configuration';
import {
  createScheduleInputSchema,
  reviseScheduleInputSchema,
  copyScheduleInputSchema,
  scheduleReceiptSchema,
  schedulePreviewSchema,
  schedulePreviewInputSchema,
  scheduleDetailSchema,
  scheduleTimelineSchema,
  type ScheduleRule,
} from '../../../packages/contracts/src/schedules';
import { api, describeError } from './api';
import { PlanningRecovery, usePlanningCommand } from './planning-command';
import { uiLayers } from './ui-layers';

type Plan = z.infer<typeof planReceiptSchema>['plan'];
export type Schedule = z.infer<typeof scheduleReceiptSchema>['schedule'];
type Timeline = z.infer<typeof scheduleTimelineSchema>;
type Detail = z.infer<typeof scheduleDetailSchema>;
type Preview = z.infer<typeof schedulePreviewSchema>;
const frequency = { once: '单次', daily: '每天', weekly: '每周' };
const stateLabels = {
  queued: '已排队',
  started: '已开始',
  completed: '已完成',
  overlapSkipped: '重叠跳过',
  missedOffline: '停机未执行',
  preconditionsMissing: '条件不满足',
  creatorUnavailable: '创建人失效',
  dstNonexistent: '时区跳时未执行',
  cancelled: '已取消',
  expired: '已过期',
};
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
  });
function today() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join('-');
}
function ModalFrame({
  title,
  children,
  footer,
  onClose,
  busy = false,
  wide = false,
  zIndex = uiLayers.dialog,
}: {
  title: string;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  zIndex?: number;
}) {
  return (
    <Modal
      open
      title={title}
      centered
      width={wide ? 1030 : 610}
      zIndex={zIndex}
      rootClassName="plans-page planning-modal"
      classNames={{
        container: `dialog ${wide ? 'wide' : ''}`,
        header: 'dialog-head',
        body: 'dialog-body',
        footer: 'dialog-foot',
        close: 'iconbtn',
      }}
      styles={{
        container: { padding: 0, maxHeight: '90vh' },
        body: { overflow: 'auto', minHeight: 0 },
        footer: { margin: 0 },
      }}
      destroyOnHidden
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      onCancel={onClose}
      footer={
        footer ?? (
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        )
      }
    >
      {children}
    </Modal>
  );
}
function Point({ point }: { point: Preview['points'][number] }) {
  return (
    <span>
      {point.wallDate} {point.wallTime} · {point.timeZone}
      {point.resolution === 'gap' ? (
        <>
          <br />
          <span className="caption">
            该本地时间不存在，将记录未执行，不平移时点。
          </span>
        </>
      ) : (
        <>
          <br />
          <span className="caption">
            {point.plannedAt ? `UTC ${point.plannedAt}` : '无执行时点'} ·{' '}
            {point.offset}
            {point.resolution === 'foldEarlier'
              ? `，重复时间固定较早偏移（另一个：${point.alternateOffset}）`
              : ''}
          </span>
        </>
      )}
    </span>
  );
}
type Environments = z.infer<
  typeof testConfigurationListSchema
>['configurations'];
function scheduleSummary(schedule: Schedule, environments: Environments) {
  const environment =
    environments.find((entry) => entry.id === schedule.environmentId)?.content
      .name ?? '环境名称不可读取';
  const next = schedule.nextPoint;
  const timing =
    schedule.status === 'paused'
      ? '恢复时只考虑未来时点'
      : schedule.status === 'active' && next
        ? `下一${next.resolution === 'gap' ? '记录时点（时间不存在，不执行）' : '触发时点'} ${next.wallDate} ${next.wallTime} (${next.timeZone})`
        : '无待触发时点';
  return `${environment} · ${schedule.status === 'active' ? '已启用' : schedule.status === 'paused' ? '已暂停' : '周期已结束'} · ${timing}`;
}
function Occurrences({ items }: { items: Timeline['occurrences'] }) {
  return (
    <div className="timeline">
      {items.map((item) => (
        <span key={item.id}>
          <span
            className={`badge ${['overlapSkipped', 'missedOffline', 'preconditionsMissing', 'creatorUnavailable', 'dstNonexistent', 'expired'].includes(item.state) ? 'amber' : ''}`}
          >
            {stateLabels[item.state]}
          </span>{' '}
          <span className="muted">
            {item.point.wallDate} {item.point.wallTime} · {item.point.timeZone}
          </span>
          <br />
          <span className="caption">
            {item.reasonCode}
            {(item.runId || item.requestId) && (
              <details>
                <summary>执行与请求编号</summary>
                {item.runId && <div>执行 {businessNumber(item.runId)}</div>}
                {item.requestId && (
                  <div>请求 {businessNumber(item.requestId)}</div>
                )}
              </details>
            )}
          </span>
        </span>
      ))}
    </div>
  );
}
function ScheduleHistory({
  projectId,
  schedule,
  environments,
  actions,
  onClose,
}: {
  projectId: string;
  environments: Environments;
  actions: ReactNode;
  schedule: Schedule;
  onClose: () => void;
}) {
  const [revisions, setRevisions] = useState<
    z.infer<typeof planDetailSchema>['revisions']
  >([]);
  const [planError, setPlanError] = useState('');
  const revisionName = (id: string) => {
    const revision = revisions.find((entry) => entry.id === id);
    return revision ? '计划 r' + revision.revisionNo : '固定计划修订';
  };
  const [detail, setDetail] = useState<Detail>(),
    [timeline, setTimeline] = useState<Timeline>(),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const abort = new AbortController();
    void api(
      `/projects/${projectId}/plans/${schedule.planId}`,
      { signal: abort.signal },
      planDetailSchema,
    )
      .then((response) => {
        if (!abort.signal.aborted) setRevisions(response.revisions);
      })
      .catch((error) => {
        if (!abort.signal.aborted) setPlanError(describeError(error));
      });
    void Promise.all([
      api(
        `/projects/${projectId}/schedules/${schedule.id}`,
        { signal: abort.signal },
        scheduleDetailSchema,
      ),
      api(
        `/projects/${projectId}/schedules/${schedule.id}/timeline`,
        { signal: abort.signal },
        scheduleTimelineSchema,
      ),
    ])
      .then(([d, t]) => {
        if (!abort.signal.aborted) {
          setDetail(d);
          setTimeline(t);
        }
      })
      .catch((error) => {
        if (!abort.signal.aborted) setError(describeError(error));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [projectId, schedule.id, schedule.planId]);
  async function more() {
    if (!timeline?.nextBefore) return;
    setLoading(true);
    try {
      const next = await api(
        `/projects/${projectId}/schedules/${schedule.id}/timeline?before=${encodeURIComponent(timeline.nextBefore)}`,
        {},
        scheduleTimelineSchema,
      );
      setTimeline({
        occurrences: [...timeline.occurrences, ...next.occurrences],
        nextBefore: next.nextBefore,
      });
    } catch (error) {
      setError(describeError(error));
    } finally {
      setLoading(false);
    }
  }
  return (
    <ModalFrame
      title="定时修订与触发时间线"
      wide
      onClose={onClose}
      footer={
        <div className="row wrap">
          {actions}
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      }
    >
      <h3>
        {schedule.planName} · {revisionName(schedule.planRevisionId)} · 定时 r
        {schedule.revisionNo}
      </h3>
      <p>{scheduleSummary(schedule, environments)}</p>
      <details className="caption">
        <summary>定时与绑定编号</summary>定时 {businessNumber(schedule.id)} ·
        计划修订 {businessNumber(schedule.planRevisionId)} · 环境{' '}
        {businessNumber(schedule.environmentId)}
      </details>
      {planError && (
        <p className="caption" role="status">
          计划版本读取失败，{planError}
        </p>
      )}
      {error && (
        <div className="notice red mt" role="alert">
          {error}
        </div>
      )}
      {loading && !detail && (
        <p className="caption mt" role="status">
          读取真实时间线…
        </p>
      )}
      {detail && (
        <>
          <h3 className="mt">不可变定时修订</h3>
          {detail.revisions.map((revision) => (
            <div className="listrow" key={revision.id}>
              <div className="grow">
                <b className="small">
                  r{revision.revisionNo} · {frequency[revision.rule.frequency]}{' '}
                  {revision.rule.time} · {revision.rule.timeZone}
                </b>
                <p className="caption">
                  起始 {revision.rule.date} ·{' '}
                  {revisionName(revision.planRevisionId)} ·{' '}
                  {environments.find(
                    (entry) => entry.id === revision.environmentId,
                  )?.content.name ?? '环境名称不可读取'}{' '}
                  · {date(revision.createdAt)}
                </p>
                <details className="caption">
                  <summary>修订与环境编号</summary>定时修订{' '}
                  {businessNumber(revision.id)} · 计划修订{' '}
                  {businessNumber(revision.planRevisionId)} · 环境{' '}
                  {businessNumber(revision.environmentId)}
                </details>
              </div>
            </div>
          ))}
        </>
      )}
      <h3 className="mt">已记录时点</h3>
      {timeline?.occurrences.length ? (
        <Occurrences items={timeline.occurrences} />
      ) : (
        !loading && <p className="caption">暂无触发记录。</p>
      )}
      {timeline?.nextBefore && (
        <button
          className="btn mt"
          disabled={loading}
          onClick={() => void more()}
        >
          读取更早记录
        </button>
      )}
    </ModalFrame>
  );
}
function ScheduleEditor({
  projectId,
  plan,
  schedule,
  mode,
  onClose,
  onSaved,
}: {
  projectId: string;
  plan: Plan;
  schedule: Schedule | null;
  mode: 'create' | 'revise' | 'copy';
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [rule, setRule] = useState<ScheduleRule>(() =>
    mode === 'copy'
      ? {
          frequency: schedule?.rule.frequency ?? 'daily',
          date: '',
          time: '',
          timeZone: schedule?.rule.timeZone ?? 'Asia/Shanghai',
        }
      : (schedule?.rule ?? {
          frequency: 'daily',
          date: today(),
          time: '09:00:00',
          timeZone: 'Asia/Shanghai',
        }),
  );
  const [revisionId, setRevisionId] = useState(
      schedule?.planRevisionId ?? plan.planRevisionId,
    ),
    [environmentId, setEnvironmentId] = useState(
      schedule?.environmentId ?? plan.environmentId,
    ),
    [name, setName] = useState(`${plan.name} · 我的定时`),
    [enabled, setEnabled] = useState(true),
    [discard, setDiscard] = useState(false);
  const snapshot = JSON.stringify([
    rule,
    revisionId,
    environmentId,
    name,
    enabled,
  ]);
  const [initial] = useState(snapshot);
  const dirty = snapshot !== initial;
  const mustPreview =
    mode === 'revise' ? schedule?.status === 'active' : enabled;
  const [preview, setPreview] = useState<Preview>(),
    [previewing, setPreviewing] = useState(false),
    [error, setError] = useState('');
  const [environments, setEnvironments] = useState<
    z.infer<typeof testConfigurationListSchema>['configurations']
  >([]);
  const command = usePlanningCommand(
      projectId,
      `${projectId}:${mode}:${schedule?.id ?? plan.id}`,
    ),
    operation = `schedules.${mode}`;
  const locked = command.pending || command.uncertain;
  useEffect(() => {
    const abort = new AbortController();
    void api(
      `/projects/${projectId}/test-configuration?kind=environment`,
      { signal: abort.signal },
      testConfigurationListSchema,
    )
      .then((value) => {
        if (!abort.signal.aborted) setEnvironments(value.configurations);
      })
      .catch((error) => {
        if (!abort.signal.aborted) setError(describeError(error));
      });
    return () => abort.abort();
  }, [projectId]);
  function change(next: Partial<ScheduleRule>) {
    setRule({ ...rule, ...next });
    setPreview(undefined);
    setError('');
  }
  function close() {
    if (command.pending) return;
    if (dirty && !command.uncertain) setDiscard(true);
    else onClose();
  }
  async function future() {
    setPreviewing(true);
    setError('');
    try {
      const body = schedulePreviewInputSchema.parse({ rule, count: 5 });
      setPreview(
        await api(
          `/projects/${projectId}/schedules/preview`,
          { method: 'POST', readOnly: true, body },
          schedulePreviewSchema,
        ),
      );
    } catch (error) {
      setPreview(undefined);
      setError(
        error instanceof z.ZodError
          ? '请填写完整的周期、起始日期、时间与IANA时区。'
          : describeError(error),
      );
    } finally {
      setPreviewing(false);
    }
  }
  async function saved() {
    await onSaved();
    onClose();
  }
  async function save() {
    if ((mustPreview && !preview) || previewing || locked) return;
    const value = await command.run(
      operation,
      plan.id,
      mode === 'copy' ? '复制定时配置' : '保存定时配置',
      (key) => {
        const common = { commandId: key, environmentId, rule };
        const body =
          mode === 'copy' && schedule
            ? copyScheduleInputSchema.parse({
                ...common,
                rowVersion: schedule.rowVersion,
                name,
                enabled,
              })
            : mode === 'revise' && schedule
              ? reviseScheduleInputSchema.parse({
                  ...common,
                  rowVersion: schedule.rowVersion,
                  baseRevisionId: schedule.revisionId,
                  planRevisionId: revisionId,
                })
              : createScheduleInputSchema.parse({
                  ...common,
                  planId: plan.id,
                  planRevisionId: revisionId,
                  enabled,
                });
        return api(
          `/projects/${projectId}/schedules${mode === 'create' ? '' : `/${schedule!.id}${mode === 'copy' ? '/copy' : ''}`}`,
          { method: mode === 'revise' ? 'PUT' : 'POST', body },
          scheduleReceiptSchema,
        );
      },
    );
    if (value) await saved();
  }
  const revisionOptions = [
    {
      id: plan.planRevisionId,
      environmentId: plan.environmentId,
      label: '当前计划修订',
    },
    ...(schedule && schedule.planRevisionId !== plan.planRevisionId
      ? [
          {
            id: schedule.planRevisionId,
            environmentId: schedule.environmentId,
            label: '定时当前绑定的历史修订',
          },
        ]
      : []),
  ];
  return (
    <>
      <ModalFrame
        title={
          mode === 'copy'
            ? '复制定时配置'
            : mode === 'create'
              ? '配置接口定时回归'
              : '编辑定时回归'
        }
        wide
        onClose={close}
        busy={command.pending}
        footer={
          <>
            <button className="btn" disabled={command.pending} onClick={close}>
              取消
            </button>
            <button
              className="btn primary"
              disabled={
                locked ||
                (mustPreview && !preview) ||
                previewing ||
                (mustPreview && !!preview?.noFuturePoint)
              }
              onClick={() => void save()}
            >
              {command.pending
                ? '保存中…'
                : mode === 'copy'
                  ? '创建本人新计划与定时'
                  : '保存定时配置'}
            </button>
          </>
        }
      >
        <p className="caption">
          {plan.name} · {businessNumber(plan.id)}
        </p>
        {mode === 'copy' && (
          <div className="notice amber mt">
            将复制原计划的用例范围到本人名下，请设置未来的起始时间。
            <p className="caption">
              来源定时 r{schedule?.revisionNo} · 计划修订{' '}
              {businessNumber(schedule?.planRevisionId)}
            </p>
          </div>
        )}
        {(error || command.error) && (
          <div className="notice red mt" role="alert">
            {error || command.error}
          </div>
        )}
        <PlanningRecovery
          projectId={projectId}
          operation={operation}
          command={command}
          schema={scheduleReceiptSchema}
          onRecovered={() => void saved()}
        />
        <fieldset
          disabled={locked || previewing}
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <div className="formgrid mt">
            {mode === 'copy' ? (
              <label className="field-label">
                新计划名称
                <input
                  className="field"
                  value={name}
                  maxLength={200}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                />
              </label>
            ) : (
              <label className="field-label">
                固定计划修订
                <select
                  value={revisionId}
                  onChange={(event) => {
                    const selected = revisionOptions.find(
                      (item) => item.id === event.target.value,
                    );
                    if (selected) {
                      setRevisionId(selected.id);
                      setEnvironmentId(selected.environmentId);
                    }
                  }}
                >
                  {revisionOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label} · {businessNumber(item.id)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field-label">
              目标环境
              {mode === 'copy' ? (
                <select
                  value={environmentId}
                  onChange={(event) => {
                    setEnvironmentId(event.target.value);
                  }}
                >
                  <option value="">请选择</option>
                  {environments.map((env) => (
                    <option
                      key={env.id}
                      value={env.id}
                      disabled={'active' in env.content && !env.content.active}
                    >
                      {env.content.name}
                      {'active' in env.content && !env.content.active
                        ? '（已停用）'
                        : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="field"
                  readOnly
                  value={
                    environments.find((env) => env.id === environmentId)
                      ?.content.name ?? businessNumber(environmentId)
                  }
                />
              )}
            </label>
            <label className="field-label">
              周期
              <select
                value={rule.frequency}
                onChange={(event) =>
                  change({
                    frequency: event.target.value as ScheduleRule['frequency'],
                  })
                }
              >
                <option value="once">单次</option>
                <option value="daily">每天</option>
                <option value="weekly">每周</option>
              </select>
            </label>
            <label className="field-label">
              时间
              <input
                className="field"
                type="time"
                step="1"
                value={rule.time}
                onChange={(event) => change({ time: event.target.value })}
              />
            </label>
            <label className="field-label">
              {rule.frequency === 'weekly'
                ? '起始日期（按此星期重复）'
                : '起始日期'}
              <input
                className="field"
                type="date"
                value={rule.date}
                onChange={(event) => change({ date: event.target.value })}
              />
            </label>
            <label className="field-label">
              IANA时区
              <input
                className="field"
                list="planning-time-zones"
                value={rule.timeZone}
                maxLength={100}
                onChange={(event) => change({ timeZone: event.target.value })}
              />
              <datalist id="planning-time-zones">
                {[
                  'Asia/Shanghai',
                  'UTC',
                  'America/New_York',
                  'Europe/London',
                ].map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </label>
          </div>
          {mode !== 'revise' && (
            <label className="checkrow mt">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => {
                  setEnabled(event.target.checked);
                }}
              />
              <span>
                保存后启用定时<small>取消时只保存为暂停状态。</small>
              </span>
            </label>
          )}
          <div className="row wrap mt">
            <button
              className="btn"
              disabled={previewing}
              onClick={() => void future()}
            >
              {previewing ? '计算中…' : '预览未来触发时点'}
            </button>
          </div>
        </fieldset>
        {preview && (
          <>
            <h3 className="mt">未来触发时点（{rule.timeZone}）</h3>
            {preview.noFuturePoint ? (
              <div className="notice amber mt">
                没有未来时点；不会补跑过去的单次任务。
              </div>
            ) : (
              <div className="timeline">
                {preview.points.map((point, index) => (
                  <Point key={`${point.wallDate}:${index}`} point={point} />
                ))}
              </div>
            )}
          </>
        )}
        {mode === 'revise' && (
          <p className="caption mt">
            当前定时{schedule?.status === 'active' ? '已启用' : '未启用'}。
          </p>
        )}
      </ModalFrame>
      {discard && (
        <ModalFrame
          title="有未保存的定时设置"
          zIndex={uiLayers.confirmation}
          onClose={() => setDiscard(false)}
          footer={
            <>
              <button className="btn" onClick={() => setDiscard(false)}>
                继续编辑
              </button>
              <button className="btn danger" onClick={onClose}>
                放弃本地修改
              </button>
            </>
          }
        />
      )}
    </>
  );
}

export function PlanScheduleSection({
  projectId,
  plan,
  schedule,
  tester,
  environments,
  locked = false,
  onSaved,
}: {
  projectId: string;
  plan: Plan;
  schedule: Schedule | null;
  tester: boolean;
  environments: Environments;
  locked?: boolean;
  onSaved: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'create' | 'revise' | 'copy' | null>(null),
    [history, setHistory] = useState(false),
    [timeline, setTimeline] = useState<Timeline>(),
    [error, setError] = useState('');
  const [action, setAction] = useState<'pause' | 'resume'>('pause');
  const command = usePlanningCommand(
    projectId,
    `${projectId}:${schedule?.id ?? plan.id}:${schedule?.rowVersion ?? 0}`,
  );
  useEffect(() => {
    setTimeline(undefined);
    setError('');
    if (!schedule) return;
    const abort = new AbortController();
    void api(
      `/projects/${projectId}/schedules/${schedule.id}/timeline`,
      { signal: abort.signal },
      scheduleTimelineSchema,
    )
      .then((value) => {
        if (!abort.signal.aborted) setTimeline(value);
      })
      .catch((error) => {
        if (!abort.signal.aborted) setError(describeError(error));
      });
    return () => abort.abort();
  }, [projectId, schedule?.id, schedule?.rowVersion]);
  async function toggle() {
    if (!schedule) return;
    const next = schedule.status === 'active' ? 'pause' : 'resume';
    setAction(next);
    const receipt = await command.run(
      `schedules.${next}`,
      plan.id,
      next === 'pause' ? '暂停定时' : '恢复定时',
      (key) =>
        api(
          `/projects/${projectId}/schedules/${schedule.id}/${next}`,
          {
            method: 'POST',
            body: { commandId: key, rowVersion: schedule.rowVersion },
          },
          scheduleReceiptSchema,
        ),
    );
    if (receipt) await onSaved();
  }
  const actions =
    tester &&
    (schedule ? (
      <>
        <button
          className="btn small"
          disabled={
            locked ||
            command.pending ||
            command.uncertain ||
            (schedule.status !== 'active' &&
              schedule.pauseReason === 'creatorUnavailable')
          }
          onClick={() => {
            setHistory(false);
            void toggle();
          }}
        >
          {command.pending
            ? '处理中…'
            : schedule.status === 'active'
              ? '暂停定时'
              : '恢复定时'}
        </button>
        <button
          className="btn small"
          disabled={locked || command.pending || command.uncertain}
          onClick={() => {
            setHistory(false);
            setMode('revise');
          }}
        >
          编辑定时
        </button>
        <button
          className="btn small"
          disabled={locked || command.pending || command.uncertain}
          onClick={() => {
            setHistory(false);
            setMode('copy');
          }}
        >
          复制定时配置
        </button>
      </>
    ) : (
      <button
        className="btn small"
        disabled={locked}
        onClick={() => setMode('create')}
      >
        配置定时
      </button>
    ));
  return (
    <>
      <div className="divider" />
      <div className="between">
        <div>
          <b className="small">定时回归</b>
          <p className="caption">
            {schedule
              ? `${schedule.status === 'active' ? '已启用' : schedule.status === 'completed' ? '周期已结束' : '已暂停'} · ${frequency[schedule.rule.frequency]} ${schedule.rule.time} · ${schedule.rule.timeZone}`
              : '未配置定时'}
            {schedule?.pauseReason
              ? ` · ${schedule.pauseReason === 'creatorUnavailable' ? '创建人失效，需复制为本人新计划' : schedule.pauseReason === 'manual' ? '手动暂停' : schedule.pauseReason}`
              : ''}
          </p>
        </div>
        <div className="row wrap">
          {schedule && (
            <button className="btn small" onClick={() => setHistory(true)}>
              时间线
            </button>
          )}
          {actions}
        </div>
      </div>
      {schedule && (
        <p className="caption">{scheduleSummary(schedule, environments)}</p>
      )}
      {schedule && schedule.planRevisionId !== plan.planRevisionId && (
        <div className="notice amber mt">
          普通计划已有新修订，定时继续使用原固定修订。可在编辑定时中明确选择当前计划修订。
        </div>
      )}
      {(error || command.error) && (
        <div className="notice red mt" role="alert">
          {error || command.error}
        </div>
      )}
      <PlanningRecovery
        projectId={projectId}
        operation={`schedules.${action}`}
        command={command}
        schema={scheduleReceiptSchema}
        onRecovered={() => void onSaved()}
      />
      {timeline && timeline.occurrences.length > 0 && (
        <Occurrences items={timeline.occurrences.slice(0, 3)} />
      )}
      {mode && (
        <ScheduleEditor
          projectId={projectId}
          plan={plan}
          schedule={schedule}
          mode={mode}
          onClose={() => setMode(null)}
          onSaved={onSaved}
        />
      )}
      {history && schedule && (
        <ScheduleHistory
          actions={actions}
          environments={environments}
          projectId={projectId}
          schedule={schedule}
          onClose={() => setHistory(false)}
        />
      )}
    </>
  );
}
