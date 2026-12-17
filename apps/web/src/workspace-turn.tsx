import { businessNumber, humanText } from './business-numbers';
import { useEffect, useId, useRef, useState } from 'react';
import { CheckOutlined, CopyOutlined, DownOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import type {
  AiTaskEvent,
  AiTaskStatus,
  ConversationMessage,
} from '../../../packages/contracts/src/conversations';
import { ModelRetryStatus } from './workspace-model-retry';
import { useAiTask, taskStateLabels } from './workspace-tasks';
import { WorkspaceMarkdown } from './workspace-markdown';
import { AiRetryStatus } from './ai-retry-status';
import {
  aggregateWorkspaceTools,
  workspaceProcessTimeline,
} from './workspace-process-timeline';
export { aggregateWorkspaceTools } from './workspace-process-timeline';
import {
  WorkspaceGuidanceRecord,
  WorkspaceToolBadge,
} from './workspace-process-references';
import type { AiContextResetReason } from '../../../packages/contracts/src/ai-context';
import './workspace-stream.css';

type Task = AiTaskStatus['task'];
type TaskStream = ReturnType<typeof useAiTask>;
type ToolEvent = Extract<AiTaskEvent, { type: 'ai.tool' }>['payload'];
type ToolState = ToolEvent['state'];
type ToolFailure = NonNullable<ToolEvent['failure']>;

function hasCorrectedReturn(
  events: readonly AiTaskEvent[],
  declined: { id: string; name: string; operation?: string | undefined },
) {
  let seen = false;
  let correcting = false;
  for (const event of events) {
    if (
      event.type === 'ai.tool' &&
      event.payload.invocationId === declined.id
    ) {
      seen = event.payload.state === 'notDispatched';
      continue;
    }
    if (!seen) continue;
    if (event.type === 'ai.toolSelection') {
      if (event.payload.recovery !== 'correction') return false;
      correcting = true;
    }
    if (
      correcting &&
      event.type === 'ai.tool' &&
      event.payload.state === 'completed' &&
      !event.payload.unknownEffect &&
      event.payload.name === declined.name &&
      event.payload.operation === declined.operation
    )
      return true;
  }
  return false;
}

export interface WorkspaceTurnProps {
  taskId: string;
  current: boolean;
  stream: TaskStream;
  fallbackText: string;
  messageStatus: ConversationMessage['status'];
  taskStatus?: ConversationMessage['taskStatus'];
  taskNotices?: ConversationMessage['taskNotices'];
  caption?: ReactNode;
  onProposals: () => void;
  onStop?: () => void;
  onContinue?: () => void;
  sendTiming?: { submittedAt: number; acceptedAt: number };
}

export function workspaceTurnText(task: Task | null, fallbackText: string) {
  const segments = task?.presentation?.segments ?? [];
  const active = task?.status === 'accepted' || task?.status === 'running';
  const hidden = new Set(
    task?.modelAttempts
      .filter((attempt) =>
        ['failed', 'retryWait', 'cancelled'].includes(attempt.state),
      )
      .map((attempt) => attempt.id),
  );
  for (const segment of segments)
    if (
      segment.state === 'interrupted' ||
      segment.state === 'cancelled' ||
      (!active && segment.state === 'streaming')
    )
      hidden.add(segment.id);
  const presentation = task?.presentation && {
    ...task.presentation,
    segments: segments.filter((segment) => !hidden.has(segment.id)),
    summaries: task.presentation.summaries.filter(
      (summary) => !hidden.has(summary.segmentId),
    ),
  };
  const visible = segments.filter(
    (segment) =>
      !hidden.has(segment.id) &&
      segment.text &&
      (segment.state === 'completed' ||
        (active && segment.state === 'streaming')),
  );
  const body = visible.filter((segment) => segment.phase !== 'commentary');
  const commentary = visible.filter(
    (segment) => segment.phase === 'commentary',
  );
  const legacyText = segments.length ? '' : (task?.content ?? fallbackText);
  const markdown =
    body.map((segment) => segment.text).join('\n\n') || legacyText;
  return { body, commentary, legacyText, markdown, presentation };
}

export function workspaceElapsed(
  start: string,
  end: string | number,
  precision: 'seconds' | 'tenths' = 'seconds',
) {
  const startMs = Date.parse(start);
  const endMs = typeof end === 'string' ? Date.parse(end) : end;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const milliseconds = Math.max(0, endMs - startMs);
  const rounded =
    precision === 'tenths'
      ? Math.max(1, Math.ceil(milliseconds / 100)) * 100
      : Math.floor(milliseconds / 1000) * 1000;
  const seconds = (rounded % 60_000) / 1000;
  if (rounded < 60_000) return `${seconds}秒`;
  return `${Math.floor(rounded / 60_000)}分${seconds}秒`;
}

const toolLabels: Record<ToolState, string> = {
  started: '已开始',
  completed: '已返回',
  failed: '未完成',
  waitingConfirmation: '已提出本人决定事项',
  notDispatched: '未执行',
};
const toolFailureReasons: Record<NonNullable<ToolFailure['reason']>, string> = {
  unsupportedDocumentFormat:
    '文件类型不支持。可读取 Markdown、纯文本、PDF 和 Office 文档。',
  invalidUtf8Text: '文件内容不是有效的 UTF-8 文本。',
  documentSizeLimit: '文件超过读取上限，请拆分后再读。',
  toolNotDispatched: '该操作本步未加载，未执行。',
  toolUnavailable: '没有可用的对应操作，未执行。',
  invalidToolArguments: '这次请求的参数未通过校验。',
  toolPermissionDenied: '当前权限或任务范围不允许执行该操作。',
  toolDependencyUnresolved:
    '同批有操作未通过检查，为避免错误写入，已暂缓此项。',
  toolDefinitionUnavailable: '当前模型无法加载这个工具的参数定义。',
  useApiAutomation: '此入口只查询 UI 用例。接口用例请使用接口自动化查询。',
};
const documentReadErrors: Partial<Record<ToolFailure['code'], string>> = {
  FORBIDDEN: '当前任务无权读取此文件。',
  NOT_FOUND: '文件已不可访问。',
  FILE_NOT_READY: '文件尚未通过完整性校验。',
  DEPENDENCY_UNAVAILABLE: '文件或解析服务暂不可用。',
  VALIDATION_ERROR: '读取参数或文档内容无效。',
  PRECONDITIONS_MISSING: '无法解析文档或读取指定范围。',
  OPERATION_RESULT_UNKNOWN: '文档解析的沙箱清理尚待确认。',
};
const progressLabels = {
  pending: '待处理',
  in_progress: '进行中',
  completed: '已完成',
};
const contextNotices = {
  'authorization-changed':
    '历史运行上下文曾按当时范围重新整理；旧记录未区分具体原因。',
  'authorization-scope-changed': '资料或权限已变化，本轮使用当前可访问的历史。',
  'access-mode-changed': '本轮已使用新访问模式。',
  'source-context-changed': '引用资料已变化，本轮使用当前可读的内容。',
  'run-recovery':
    '上一轮未完整结束，已恢复当前授权下可用的历史；原操作以原回执为准。',
  'context-rebuilt':
    '运行上下文已重建，已恢复当前授权下可用的历史；原操作以原回执为准。',
} satisfies Record<AiContextResetReason, string>;

export function WorkspaceMessageCopy({
  text,
  label,
}: {
  text: string;
  label: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => setState('idle'), [text]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(humanText(text));
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <div className="workspace-turn-footer">
      <button
        type="button"
        className="workspace-turn-link workspace-copy-reply"
        onClick={() => void copy()}
        aria-label={label}
        title={label}
      >
        {state === 'copied' ? <CheckOutlined /> : <CopyOutlined />}
      </button>
      <span role="status">
        {state === 'copied'
          ? '已复制'
          : state === 'failed'
            ? '复制失败，请选择文本复制'
            : ''}
      </span>
    </div>
  );
}

export function WorkspaceTurn({
  taskId,
  current,
  stream,
  fallbackText,
  messageStatus,
  taskStatus,
  taskNotices,
  caption,
  onProposals,
  onStop,
  onContinue,
  sendTiming,
}: WorkspaceTurnProps) {
  const [requestedHistory, setRequestedHistory] = useState<string | null>(null);
  const history = useAiTask(
    !current && requestedHistory === taskId && messageStatus !== 'deleted'
      ? taskId
      : null,
  );
  const active = current ? stream : history;
  const task = active.task?.id === taskId ? active.task : null;
  const events = task ? active.events : [];
  const tools = aggregateWorkspaceTools(events);
  const projection = workspaceTurnText(task, fallbackText);
  const hasFinal = projection.body.some((segment) => segment.phase === 'final');
  const finishedNormally = task?.status === 'completed';
  const [expanded, setExpanded] = useState(false);
  const foldedTask = useRef<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const processId = useId();
  const running = Boolean(
    task && ['accepted', 'running', 'cancelling'].includes(task.status),
  );
  const readRequested = current || requestedHistory === taskId;

  useEffect(() => {
    foldedTask.current = null;
    setExpanded(false);
  }, [taskId, current]);
  useEffect(() => {
    if (
      current &&
      (hasFinal || finishedNormally) &&
      foldedTask.current !== taskId
    ) {
      foldedTask.current = taskId;
      setExpanded(false);
    }
  }, [current, taskId, hasFinal, finishedNormally]);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, taskId]);

  const sequence = task?.presentation?.snapshotSequence;
  const visibleText =
    projection.body.map((segment) => segment.text).join('') ||
    projection.legacyText;
  const visibleSegmentId = projection.body.at(-1)?.id;
  useEffect(() => {
    if (!sequence || !visibleText || messageStatus === 'deleted') return;
    let paintFrame = 0;
    const commitFrame = window.requestAnimationFrame(() => {
      paintFrame = window.requestAnimationFrame(() =>
        active.markPaint(sequence, visibleSegmentId),
      );
    });
    return () => {
      window.cancelAnimationFrame(commitFrame);
      window.cancelAnimationFrame(paintFrame);
    };
  }, [taskId, sequence, visibleText, visibleSegmentId, current, messageStatus]);

  function toggleProcess() {
    if (!current) setRequestedHistory(taskId);
    setExpanded((value) => !value);
  }
  function showProcess() {
    if (!current) setRequestedHistory(taskId);
    setExpanded(true);
  }
  const activeTool = tools.findLast((tool) => tool.state === 'started');
  const modelRunning = task?.presentation?.segments.some(
    (segment) => segment.state === 'streaming',
  );
  const label = task ? (
    task.status === 'running' ? (
      activeTool ? (
        <>
          正在调用{' '}
          <WorkspaceToolBadge
            name={activeTool.name}
            external={activeTool.external}
          />
        </>
      ) : modelRunning ? (
        '正在生成回复'
      ) : (
        taskStateLabels.running
      )
    ) : (
      taskStateLabels[task.status]
    )
  ) : current ? (
    messageStatus === 'queued' ? (
      '已受理，等待状态同步'
    ) : messageStatus === 'streaming' ? (
      '正在读取处理状态'
    ) : (
      '处理过程'
    )
  ) : (
    '查看已保存的处理过程'
  );
  const elapsed =
    task && (task.finishedAt || running)
      ? workspaceElapsed(
          task.startedAt ?? task.createdAt,
          task.finishedAt ?? now,
        )
      : null;
  const processRows = workspaceProcessTimeline(
    projection.presentation,
    events,
    tools,
  );
  const decisions = tools.filter((tool) => tool.confirmationId !== null);
  const failedTools = tools.filter(
    (tool) =>
      tool.state === 'failed' ||
      tool.state === 'notDispatched' ||
      tool.unknownEffect,
  );
  const contextReset = events.findLast(
    (event) => event.type === 'ai.contextReset',
  );
  const contextNotice = contextReset
    ? contextNotices[contextReset.payload.reason]
    : taskNotices?.hasContextReset
      ? '此任务的运行上下文已重新整理；展开过程可核对原记录。'
      : null;
  const historicalContextNotice =
    !contextReset ||
    contextReset.payload.reason === 'authorization-changed' ||
    contextReset.payload.reason === 'context-rebuilt';
  const hasUnknownToolEffects =
    failedTools.some((tool) => tool.unknownEffect) ||
    taskNotices?.hasUnknownToolEffects === true;
  const hasFailedTools =
    failedTools.length > 0 ||
    taskNotices?.hasFailedTools === true ||
    hasUnknownToolEffects;
  const status = task?.status ?? taskStatus ?? messageStatus;
  const replyCoverage = task?.replyCoverage ?? taskNotices?.replyCoverage;
  const recovery = events.findLast((event) => event.type === 'ai.toolSelection')
    ?.payload.recovery;
  const stopped = status === 'cancelled';
  const interrupted = status === 'interrupted';
  const failed = status === 'failed';
  const provider = task?.errorDetails;
  const reason =
    provider?.providerType === 'rate_limit_error' ||
    provider?.httpStatus === 429
      ? '模型服务限流，本轮未完成。'
      : task?.errorCode === 'CONTEXT_BUDGET_EXCEEDED'
        ? '模型请求超出可用容量，请缩小范围。'
        : task?.errorCode === 'INVALID_MODEL_OUTPUT'
          ? '模型未能生成有效的工具请求，本轮未完成。'
          : provider?.httpStatus
            ? '模型服务返回 HTTP ' + provider.httpStatus + '，本轮未完成。'
            : interrupted
              ? '本轮回复未完成。生成过程已中断。'
              : '本轮回复未完成。';
  const outcomeSummary = tools.length
    ? [
        ['已完成', 'completed'],
        ['失败', 'failed'],
        ['未执行', 'notDispatched'],
        ['待确认', 'waitingConfirmation'],
        ['待核实', 'started'],
      ]
        .flatMap(([label, state]) => {
          const n = tools.filter((t) =>
            t.unknownEffect ? state === 'started' : t.state === state,
          ).length;
          return n ? [label + ' ' + n + ' 项'] : [];
        })
        .join('，')
    : '';
  const lastDeclined = failedTools.at(-1);
  const lastIssue = lastDeclined?.failure;
  // A later return by the same tool is observable. It does not establish that
  // both requests targeted the same object or that a business write succeeded.
  const returnedAfterCorrection =
    status === 'completed' &&
    failedTools.length === 1 &&
    lastDeclined?.state === 'notDispatched' &&
    lastIssue?.reason === 'invalidToolArguments' &&
    hasCorrectedReturn(events, lastDeclined);
  const actionHint = lastIssue?.reason
    ? toolFailureReasons[lastIssue.reason]
    : null;
  const unknown = status === 'unknown';
  const stopping = status === 'cancelling';
  const legacyProjection =
    task &&
    !running &&
    (!task.presentation ||
      task.presentation.segments.some(
        (segment) => segment.phase === 'unclassified',
      ));

  if (messageStatus === 'deleted') {
    return (
      <p className="caption workspace-turn-status" role="status">
        此消息已删除，不能继续读取。
      </p>
    );
  }

  return (
    <div className="workspace-turn" data-task-id={taskId}>
      <div className="workspace-process">
        <button
          type="button"
          className="workspace-process-trigger"
          aria-expanded={expanded}
          aria-controls={processId}
          onClick={toggleProcess}
        >
          <span
            className={`workspace-process-dot${running ? ' is-active' : ''}`}
            aria-hidden="true"
          />
          <span>{replyCoverage ? '已部分回答' : label}</span>
          {elapsed && (
            <span className="workspace-process-time">· {elapsed}</span>
          )}
          <DownOutlined
            aria-hidden="true"
            className={`workspace-process-chevron${expanded ? ' is-expanded' : ''}`}
          />
        </button>
        {expanded && (
          <div id={processId} className="workspace-process-content">
            {!task && readRequested && !active.error && (
              <p role="status" className="caption">
                正在读取已保存的任务过程…
              </p>
            )}
            {!!processRows.length && (
              <ol
                className="workspace-process-timeline"
                aria-label="本轮处理记录"
              >
                {processRows.map((row) => {
                  if (row.kind === 'commentary' || row.kind === 'summary')
                    return (
                      <li
                        key={row.key}
                        className={
                          row.kind === 'summary'
                            ? 'workspace-public-summary'
                            : 'workspace-commentary'
                        }
                      >
                        {row.kind === 'summary' && (
                          <span className="workspace-process-section-label">
                            模型公开摘要
                          </span>
                        )}
                        {row.sequence === null && (
                          <span className="caption">历史记录 · 顺序未保存</span>
                        )}
                        <WorkspaceMarkdown text={row.text} />
                      </li>
                    );
                  if (row.kind === 'progress')
                    return (
                      <li key={row.key} className="workspace-real-progress">
                        <span className="workspace-process-section-label">
                          本轮任务计划
                        </span>
                        <ol>
                          {row.progress.items.map((item) => (
                            <li key={item.id} data-state={item.status}>
                              <span className="workspace-progress-state">
                                {progressLabels[item.status]}
                              </span>{' '}
                              {item.step}
                            </li>
                          ))}
                        </ol>
                        {row.progress.explanation && (
                          <p className="caption">{row.progress.explanation}</p>
                        )}
                      </li>
                    );
                  if (row.kind === 'guidance')
                    return (
                      <li key={row.key}>
                        <WorkspaceGuidanceRecord entry={row.entry} />
                      </li>
                    );
                  if (row.kind === 'tool-recovery')
                    return (
                      <li key={row.key} className="caption">
                        {row.mode === 'summary'
                          ? '已停止请求工具，整理已取得的结果。'
                          : '已请求模型调整工具调用。'}
                      </li>
                    );
                  if (row.kind !== 'tool') return null;
                  const tool = row.tool;
                  const duration = workspaceElapsed(
                    tool.startedAt,
                    tool.state === 'started' && running ? now : tool.updatedAt,
                    'tenths',
                  );
                  const knowledge = tool.name === 'ath_knowledge';
                  const searched = knowledge && tool.operation === 'search';
                  const title = searched
                    ? '检索项目知识'
                    : knowledge && tool.operation === 'get'
                      ? '读取项目知识'
                      : tool.name === 'ath_skill_rules_read'
                        ? '读取 Skill 指引'
                        : null;
                  return (
                    <li
                      key={row.key}
                      data-state={tool.unknownEffect ? 'unknown' : tool.state}
                    >
                      <div className="workspace-activity-heading">
                        {title ? (
                          <b>{title}</b>
                        ) : (
                          <WorkspaceToolBadge
                            name={[
                              humanText(tool.name),
                              businessNumber(tool.externalInvocationId, ''),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                            external={tool.external}
                          />
                        )}
                        <span>
                          {tool.unknownEffect
                            ? '结果未知，查原回执'
                            : tool.state === 'started' && !running
                              ? '未收到完成回执'
                              : toolLabels[tool.state]}
                        </span>
                        {duration && (tool.state !== 'started' || running) && (
                          <span className="workspace-tool-time">
                            {duration}
                          </span>
                        )}
                      </div>
                      {tool.failure && (
                        <span className="caption">
                          {tool.failure.reason
                            ? toolFailureReasons[tool.failure.reason]
                            : (documentReadErrors[tool.failure.code] ??
                              '工具未返回可用结果。')}
                        </span>
                      )}
                      {tool.sourceCount > 0 && (
                        <details>
                          <summary>知识来源 · {tool.sourceCount} 项</summary>
                          <ul>
                            {tool.sources.map((source, i) => (
                              <li
                                key={
                                  source.availability === 'available'
                                    ? source.revisionId
                                    : i
                                }
                              >
                                {source.availability === 'available'
                                  ? source.title +
                                    ' · 修订 ' +
                                    source.revisionNo
                                  : '此来源当前不可查看'}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {searched &&
                        tool.state === 'completed' &&
                        !tool.sourceCount && (
                          <span className="caption">未返回知识条目</span>
                        )}
                    </li>
                  );
                })}
              </ol>
            )}
            {legacyProjection && (
              <p className="caption">
                {processRows.length
                  ? '此历史回复未完整分段。'
                  : '此历史仅保留回复正文。'}
              </p>
            )}
            <details className="workspace-technical-detail">
              <summary>模型、任务与读取详情</summary>
              {caption}
              {historicalContextNotice && contextNotice && (
                <p>{contextNotice}</p>
              )}
              {task?.errorDetails && (
                <p>
                  供应商状态：{task.errorDetails.httpStatus ?? '未取得'}{' '}
                  {task.errorDetails.providerCode}
                </p>
              )}
              <dl>
                <dt>任务</dt>
                <dd>{businessNumber(taskId)}</dd>
                {task && (
                  <>
                    <dt>创建时间</dt>
                    <dd>{new Date(task.createdAt).toLocaleString('zh-CN')}</dd>
                    <dt>当前状态</dt>
                    <dd>{taskStateLabels[task.status]}</dd>
                  </>
                )}
                <dt>事件连接</dt>
                <dd>{active.connection}</dd>
                {sequence && (
                  <>
                    <dt>已展示事件水位</dt>
                    <dd>{sequence}</dd>
                  </>
                )}
              </dl>
              <button
                type="button"
                className="workspace-turn-link"
                onClick={active.reconnect}
              >
                只读刷新原任务
              </button>
              <details>
                <summary>事件索引与本地读取耗时</summary>
                <pre className="message-code">
                  {humanText(
                    JSON.stringify(
                      {
                        events: events.map((event) => ({
                          sequence: event.sequence,
                          type: event.type,
                          createdAt: event.createdAt,
                        })),
                        readMetrics: active.getReadMetrics(),
                        sendTiming: sendTiming ?? null,
                        modelTimings: task?.presentation?.timings ?? [],
                      },
                      null,
                      2,
                    ),
                  )}
                </pre>
              </details>
            </details>
          </div>
        )}
      </div>

      {task && (
        <ModelRetryStatus
          task={task}
          {...(current && running && !stopping && onStop
            ? { onCancel: onStop }
            : {})}
        />
      )}
      {readRequested && active.retry && (
        <AiRetryStatus
          state={active.retry}
          onCancel={active.pause}
          onReconnect={active.reconnect}
        />
      )}
      {readRequested && active.error && !active.retry && (
        <div className="workspace-turn-notice is-warning" role="alert">
          {active.error}
          <button
            type="button"
            className="workspace-turn-link"
            onClick={active.reconnect}
          >
            查询原任务
          </button>
        </div>
      )}
      {stopping && (
        <p className="caption workspace-turn-status" role="status">
          正在停止生成。
        </p>
      )}
      {running && !stopping && recovery && (
        <p className="caption workspace-turn-status" role="status">
          {recovery === 'summary'
            ? '正在整理已取得的结果。'
            : '正在调整本步的可用工具。'}
        </p>
      )}
      {(failed || interrupted || unknown || stopped) && (
        <div
          className={`workspace-turn-notice${unknown || failed ? ' is-warning' : ''}`}
          role={unknown || failed ? 'alert' : 'status'}
        >
          <span>
            {stopped
              ? '已停止生成。'
              : unknown || hasUnknownToolEffects
                ? '业务结果未知，请先核对原任务与回执。'
                : reason}
            {outcomeSummary && (
              <span className="caption">
                {' '}
                工具记录中{outcomeSummary}。{actionHint}
              </span>
            )}
          </span>
          <span className="workspace-turn-actions">
            <button
              type="button"
              className="workspace-turn-link"
              onClick={() => {
                if (!current) setRequestedHistory(taskId);
                active.reconnect();
              }}
            >
              查询原任务
            </button>
            <button
              type="button"
              className="workspace-turn-link"
              onClick={onProposals}
            >
              查看工具回执
            </button>
            {stopped && onContinue && (
              <button
                type="button"
                className="workspace-turn-link"
                onClick={onContinue}
              >
                继续提问
              </button>
            )}
          </span>
        </div>
      )}
      {status === 'completed' && replyCoverage && (
        <div className="workspace-turn-notice is-warning" role="status">
          <span>
            部分查询未完成 ·{' '}
            {replyCoverage.unresolved
              .slice(0, 3)
              .map(({ name, operation }) =>
                operation ? `${name} / ${operation}` : name,
              )
              .join('、')}
            {replyCoverage.unresolved.length > 3
              ? `等 ${replyCoverage.unresolved.length} 项`
              : ''}
          </span>
          <button
            type="button"
            className="workspace-turn-link"
            onClick={showProcess}
          >
            查看过程
          </button>
          <button
            type="button"
            className="workspace-turn-link"
            onClick={onProposals}
          >
            查看工具回执
          </button>
        </div>
      )}
      {hasFailedTools &&
        !replyCoverage &&
        !(failed || interrupted || unknown || stopped) && (
          <div
            className={
              returnedAfterCorrection
                ? 'workspace-turn-notice'
                : 'workspace-turn-notice is-warning'
            }
            role={returnedAfterCorrection ? 'status' : 'alert'}
          >
            <span>
              {hasUnknownToolEffects
                ? '有工具的业务结果未知，请查询原回执，不自动重放。'
                : returnedAfterCorrection
                  ? '有一次请求因参数错误未执行。模型调整后，该工具已返回结果。'
                  : outcomeSummary
                    ? '工具记录中' +
                      outcomeSummary +
                      '。' +
                      (actionHint ?? '请展开过程核对未完成项。')
                    : '有工具未完成，请展开过程核对。'}
            </span>
            <button
              type="button"
              className="workspace-turn-link"
              onClick={showProcess}
            >
              查看过程
            </button>
            <button
              type="button"
              className="workspace-turn-link"
              onClick={onProposals}
            >
              查看工具回执
            </button>
          </div>
        )}
      {!!decisions.length && (
        <div className="row wrap caption workspace-turn-status" role="status">
          <span>工具提案 · {decisions.length} 项</span>
          <button
            type="button"
            className="workspace-turn-link"
            onClick={onProposals}
          >
            查看本人提案
          </button>
        </div>
      )}
      {!historicalContextNotice && contextNotice && (
        <p className="caption workspace-turn-status" role="status">
          {contextNotice}
        </p>
      )}

      {!!projection.body.length &&
        projection.body.map((segment) => (
          <div className="workspace-answer-segment" key={segment.id}>
            <WorkspaceMarkdown text={segment.text} />
          </div>
        ))}
      {projection.legacyText && (
        <WorkspaceMarkdown text={projection.legacyText} />
      )}
      {projection.markdown && (
        <WorkspaceMessageCopy
          key={taskId}
          text={projection.markdown}
          label="复制 AI 回复内容"
        />
      )}
    </div>
  );
}
