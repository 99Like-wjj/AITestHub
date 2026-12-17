import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import { Alert, Button, Space, Tabs, Tag, Typography } from 'antd';
import { humanText } from './business-numbers';

const readJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const object = (value: unknown) => (isRecord(value) ? value : undefined);
const pickText = (...values: unknown[]) =>
  values.find((value): value is string => typeof value === 'string' && !!value);
function printable(value: unknown, fallback = '正文请切换至原始流读取。') {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return fallback;
  }
}
const eventRoles = new Map([
  ['input.message', '测试输入'],
  ['ai.text', 'AI 回复'],
  ['message.delta', 'AI 回复'],
  ['ai.tool', '可见工具事件'],
  ['tool.start', '工具调用'],
  ['tool.result', '工具结果'],
  ['confirmation.card', '确认卡'],
  ['confirmation.choice', '用户选择'],
  ['attachment', '附件'],
  ['done', '结束'],
  ['task.finished', '结束'],
  ['interrupted', '中断'],
  ['unknown', '未知状态'],
]);
const stateLabels = new Map([
  ['finished', '已结束'],
  ['generating', '生成中'],
  ['waiting', '等待确认'],
  ['cancelled', '已取消'],
  ['interrupted', '已中断'],
  ['unknown', '结束状态未知'],
]);
type EvidenceEvent = {
  id: string | undefined;
  name: string;
  time: string | undefined;
  messageId: string | undefined;
  body: string | undefined;
  detail: unknown;
};
type Conversation = {
  events: EvidenceEvent[];
  invalid?: boolean;
  state?: string | undefined;
  reason?: string | undefined;
  coverage?: string | undefined;
  session?: string | undefined;
};
function structuredEvent(
  value: unknown,
  name: string,
  time?: string,
  id?: string,
): EvidenceEvent {
  const fields = object(value);
  return {
    id,
    name,
    time: time ?? pickText(fields?.timestamp),
    messageId: pickText(fields?.messageId),
    body:
      name === 'message.delta'
        ? pickText(fields?.delta)
        : pickText(
            fields?.text,
            fields?.choice,
            fields?.fileName,
            fields?.summary,
            fields?.tool,
            fields?.status,
          ),
    detail: value,
  };
}
export function conversationEvidence(
  text: string,
  mediaType: string,
): Conversation {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const events: EvidenceEvent[] = [];
  if (mediaType === 'application/json') {
    const body = object(readJson(normalized));
    const invalid = { events: [], invalid: true };
    if (
      body?.schemaVersion !== 'ath.conversation-evidence.v1' ||
      !Array.isArray(body.events)
    )
      return invalid;
    for (const item of body.events) {
      const row = object(item);
      const name = pickText(row?.event);
      if (!row || !name || !('data' in row)) return invalid;
      events.push(
        structuredEvent(
          row.data,
          name,
          pickText(row.timestamp),
          pickText(row.eventId),
        ),
      );
    }
    return {
      events,
      state: pickText(body.state),
      reason: pickText(body.reason),
      coverage: pickText(body.coverage),
      session: pickText(body.session),
    };
  }
  if (mediaType !== 'text/event-stream') return { events };
  let name: string | undefined;
  let id: string | undefined;
  let data: string[] = [];
  for (const line of [...normalized.split('\n'), '']) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('id:')) id = line.slice(3).trim();
    else if (line.startsWith('data:'))
      data.push(line.slice(5).replace(/^ /, ''));
    else if (!line) {
      if (name || data.length) {
        const raw = data.join('\n');
        events.push(
          structuredEvent(
            readJson(raw) ?? raw,
            name || 'message',
            undefined,
            id,
          ),
        );
      }
      name = undefined;
      id = undefined;
      data = [];
    }
  }
  return { events };
}

function transcriptEntries(
  events: readonly EvidenceEvent[],
  focus: ReadonlySet<string>,
) {
  const entries: {
    event: EvidenceEvent;
    body: string | undefined;
    start: number;
    end: number;
    selected: boolean;
  }[] = [];
  events.forEach((event, index) => {
    const last = entries.at(-1);
    const selected = !!event.id && focus.has(event.id);
    if (
      last &&
      event.name === 'message.delta' &&
      last.event.name === event.name &&
      last.event.messageId === event.messageId &&
      last.body !== undefined &&
      event.body !== undefined
    ) {
      last.body += event.body;
      last.end = index;
      last.selected ||= selected;
    } else
      entries.push({
        event,
        body: event.body,
        start: index,
        end: index,
        selected,
      });
  });
  return entries;
}
export function conversationSummary(
  text: string,
  mediaType: string,
  eventIds: readonly string[],
) {
  const { events } = conversationEvidence(
    text,
    mediaType.split(';')[0]?.trim().toLowerCase() ?? '',
  );
  const focus = new Set(eventIds);
  return transcriptEntries(
    events.filter((event) => event.id && focus.has(event.id)),
    focus,
  )
    .filter((entry) => entry.body)
    .slice(0, 4)
    .map(({ event, body }) =>
      humanText(
        (eventRoles.get(event.name) ?? '事件') +
          ' · ' +
          (body && body.length > 96 ? body.slice(0, 96) + '…' : (body ?? '')),
      ),
    );
}
const segmentSize = 50;
function SegmentControls({
  start,
  total,
  onChange,
}: {
  start: number;
  total: number;
  onChange: (start: number) => void;
}) {
  if (total <= segmentSize) return null;
  return (
    <Space wrap size="small">
      <Button size="small" onClick={() => onChange(0)} disabled={start === 0}>
        首段
      </Button>
      <Button
        size="small"
        onClick={() => onChange(start - segmentSize)}
        disabled={start === 0}
      >
        上一段
      </Button>
      <span>
        {start + 1}–{Math.min(start + segmentSize, total)} / {total}
      </span>
      <Button
        size="small"
        onClick={() => onChange(start + segmentSize)}
        disabled={start + segmentSize >= total}
      >
        下一段
      </Button>
      <Button
        size="small"
        onClick={() =>
          onChange(Math.floor((total - 1) / segmentSize) * segmentSize)
        }
        disabled={start + segmentSize >= total}
      >
        末段
      </Button>
    </Space>
  );
}
function EventList({
  events,
  eventIds,
  timeline = false,
}: {
  events: EvidenceEvent[];
  eventIds?: readonly string[] | undefined;
  timeline?: boolean;
}) {
  const entries = useMemo(() => {
    const focus = new Set(eventIds);
    return timeline
      ? events.map((event, index) => ({
          event,
          start: index,
          end: index,
          body: event.body,
          selected: !!event.id && focus.has(event.id),
        }))
      : transcriptEntries(events, focus);
  }, [events, eventIds, timeline]);
  const target = entries.findIndex((entry) => entry.selected);
  const [location, setLocation] = useState({
    index: Math.max(0, target),
    sequence: 0,
  });
  const start = Math.floor(location.index / segmentSize) * segmentSize;
  const jump = (index: number) =>
    setLocation((previous) => ({ index, sequence: previous.sequence + 1 }));
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!location.sequence && target < 0) return;
    root.current
      ?.querySelector('[data-entry="' + location.index + '"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [location, target]);
  const firstUser = entries.findIndex(
    (entry) => entry.event.name === 'input.message',
  );
  const firstAI = entries.findIndex((entry) =>
    ['ai.text', 'message.delta'].includes(entry.event.name),
  );
  return (
    <div
      ref={root}
      className={
        timeline ? 'result-evidence-timeline' : 'result-evidence-transcript'
      }
    >
      <Space wrap size="small" className="result-evidence-transcript-toolbar">
        {!!eventIds?.length && (
          <Button
            size="small"
            disabled={target < 0}
            onClick={() => jump(target)}
          >
            定位本步
          </Button>
        )}
        <Button
          size="small"
          disabled={firstUser < 0}
          onClick={() => jump(firstUser)}
        >
          定位测试输入
        </Button>
        <Button
          size="small"
          disabled={firstAI < 0}
          onClick={() => jump(firstAI)}
        >
          定位 AI 回复
        </Button>
        <SegmentControls start={start} total={entries.length} onChange={jump} />
      </Space>
      {entries
        .slice(start, start + segmentSize)
        .map(({ event, body, start: from, end, selected }, offset) => {
          const name = eventRoles.get(event.name) ?? '事件';
          const value = humanText(body ?? printable(event.detail));
          const time =
            event.time ??
            '#' + (from + 1) + (end > from ? '–' + (end + 1) : '');
          const tag = selected ? <Tag color="purple">本步</Tag> : null;
          if (
            timeline ||
            !['input.message', 'ai.text', 'message.delta'].includes(event.name)
          )
            return (
              <details
                data-entry={start + offset}
                key={from}
                className="result-evidence-event"
              >
                <summary>
                  <time>{time}</time>
                  <Tag color="cyan">{name}</Tag>
                  {tag}
                  <code>{humanText(event.name)}</code>
                  <span>
                    {value.slice(0, 120)}
                    {value.length > 120 ? '…' : ''}
                  </span>
                </summary>
                <pre className="message-code">
                  {humanText(printable(event.detail))}
                </pre>
              </details>
            );
          const role = event.name === 'input.message' ? 'user' : 'assistant';
          return (
            <article
              data-entry={start + offset}
              key={from}
              className={'result-evidence-dialogue-message role-' + role}
              data-message-role={role}
            >
              <div>
                <strong>{name}</strong>
                <time>{time}</time>
                {tag}
                <Typography.Text copyable={{ text: value }}>
                  复制
                </Typography.Text>
              </div>
              <p>{value}</p>
            </article>
          );
        })}
      <SegmentControls start={start} total={entries.length} onChange={jump} />
    </div>
  );
}
export function EvidenceConversation({
  text,
  mediaType,
  eventIds,
}: {
  text: string;
  mediaType: string;
  eventIds?: readonly string[] | undefined;
}) {
  const { events, state, coverage, reason, session, invalid } = useMemo(
    () => conversationEvidence(text, mediaType),
    [text, mediaType],
  );
  const missing = useMemo(() => {
    const all = new Set(events.map((event) => event.id));
    return eventIds?.filter((id) => !all.has(id)).length ?? 0;
  }, [events, eventIds]);
  const readable = humanText(text);
  return (
    <>
      {invalid && (
        <Alert
          type="warning"
          showIcon
          title="证据文件不符合当前对话格式，请查看原始流。"
        />
      )}
      <Space wrap>
        {session && <span>会话 {humanText(session)}</span>}
        <span>已保存 {events.length} 个事件</span>
        <Tag>{stateLabels.get(state ?? 'unknown') ?? '结束状态未知'}</Tag>
        {coverage && (
          <Tag>{coverage === 'complete' ? '完整采集' : '部分采集'}</Tag>
        )}
      </Space>
      {reason && <Alert type="warning" title={humanText(reason)} />}
      {!!missing && (
        <Alert
          type="warning"
          title={`本步有 ${missing} 个消息位置未在文件中找到。`}
        />
      )}
      <Tabs
        defaultActiveKey={events.length ? 'dialogue' : 'raw'}
        items={[
          ...(events.length
            ? [
                {
                  key: 'dialogue',
                  label: '对话',
                  children: <EventList events={events} eventIds={eventIds} />,
                },
                {
                  key: 'timeline',
                  label: '事件时间线',
                  children: (
                    <EventList timeline events={events} eventIds={eventIds} />
                  ),
                },
              ]
            : []),
          {
            key: 'raw',
            label: '原始流',
            children: (
              <>
                {readable !== text && (
                  <p>页面已替换内部编号，原件保留原始内容。</p>
                )}
                <pre className="message-code">{readable}</pre>
              </>
            ),
          },
        ]}
      />
    </>
  );
}

export function EvidenceRequestResponse({ text }: { text: string }) {
  const value = useMemo(() => readJson(text), [text]);
  const record = object(value);
  if (record && ('request' in record || 'response' in record)) {
    return (
      <Tabs
        items={[
          ...[
            ['request', '请求'],
            ['response', '响应'],
            ['assertions', '断言'],
          ].flatMap(([key, label]) =>
            key && key in record
              ? [
                  {
                    key,
                    label,
                    children: (
                      <pre className="message-code">
                        {printable(record[key])}
                      </pre>
                    ),
                  },
                ]
              : [],
          ),
          {
            key: 'raw',
            label: '原文',
            children: <pre className="message-code">{text}</pre>,
          },
        ]}
      />
    );
  }
  return (
    <pre className="message-code">
      {value === undefined ? text : printable(value, text)}
    </pre>
  );
}
