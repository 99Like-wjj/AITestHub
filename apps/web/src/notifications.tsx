import { ResultListState } from './result-list';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Segmented,
  Skeleton,
  Space,
  Tag,
  Tooltip,
} from 'antd';
import type { z } from 'zod';
import {
  markNotificationGroupsReadReceiptSchema,
  markNotificationGroupsReadSchema,
  markNotificationsReadReceiptSchema,
  markNotificationsReadSchema,
  notificationGroupItemsSchema,
  notificationLaneSchema,
  notificationListSchema,
} from '../../../packages/contracts/src/notifications';
import { AppIcon } from './app-icon';
import { api, describeError } from './api';
import { BeijingTime } from './beijing-time';
import './notifications.css';

type Group = z.infer<typeof notificationListSchema>['groups'][number];
type Notification = z.infer<
  typeof notificationGroupItemsSchema
>['notifications'][number];
type Lane = z.infer<typeof notificationLaneSchema>;
type ReadSelection =
  | { group: Pick<Group, 'key' | 'readThrough'> }
  | { itemId: string; groupKey: string };

const notificationLabels: Record<Notification['kind'], string> = {
  requirementReview: '需求资料',
  assetReview: '用例评审',
  reportReady: '执行报告',
  scheduleCompleted: '定时执行',
  issueNotDefect: '非缺陷关闭',
  issueAssigned: '缺陷指派',
  issueRetest: '缺陷待复测',
  issueReturned: '复测退回',
  uploadInterrupted: '文件上传中断',
  agentReminder: '个人提醒',
  agentTaskReady: '定时任务结果',
};

export function NotificationBell({
  compact = false,
  unreadCount,
  onClick,
}: {
  compact?: boolean;
  unreadCount: number | null;
  onClick: () => void;
}) {
  return (
    <Tooltip
      title={
        unreadCount === null
          ? '通知状态尚未取得'
          : unreadCount
            ? `${unreadCount} 组待处理未读`
            : '本人站内通知'
      }
    >
      <Badge
        className="notification-bell"
        dot={compact && !!unreadCount}
        count={unreadCount ?? 0}
        size="small"
        overflowCount={99}
      >
        <Button
          type="text"
          className="iconbtn"
          icon={<AppIcon name="bell" />}
          aria-label={
            unreadCount === null
              ? '打开本人通知（状态尚未取得）'
              : `打开本人通知，${unreadCount} 组待处理未读`
          }
          onClick={onClick}
        />
      </Badge>
    </Tooltip>
  );
}

function safeTarget(path: string): string | null {
  try {
    const url = new URL(path, window.location.origin);
    return url.origin === window.location.origin &&
      url.pathname === '/' &&
      url.hash.startsWith('#')
      ? url.pathname + url.hash
      : null;
  } catch {
    return null;
  }
}

function NotificationGroupItems({
  group,
  lane,
  pending,
  onOpen,
  onMark,
  readRevision,
}: {
  group: Group;
  lane: Lane;
  pending: boolean;
  onOpen: (row: Notification) => void;
  onMark: (itemId: string) => void;
  readRevision: number;
}) {
  const [rows, setRows] = useState(group.preview);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const loadedPages = useRef(1);

  const load = useCallback(
    async (nextCursor?: string | null, signal?: AbortSignal) => {
      const epoch = ++generation.current;
      setLoading(true);
      setError(undefined);
      const query = new URLSearchParams({
        groupKey: group.key,
        lane,
        limit: '20',
      });
      try {
        const found: Notification[] = [];
        let after = nextCursor ?? null;
        let pages = 0;
        do {
          if (after) query.set('cursor', after);
          const response = await api(
            `/me/notifications/groups?${query}`,
            signal ? { signal } : {},
            notificationGroupItemsSchema,
          );
          if (signal?.aborted || epoch !== generation.current) return;
          found.push(...response.notifications);
          after = response.nextCursor;
          pages += 1;
        } while (after && !nextCursor && pages < loadedPages.current);
        setRows((previous) =>
          nextCursor
            ? [
                ...previous,
                ...found.filter(
                  (row) => !previous.some((existing) => existing.id === row.id),
                ),
              ]
            : found,
        );
        setCursor(after);
        loadedPages.current = nextCursor ? loadedPages.current + 1 : pages;
      } catch (failure) {
        if (signal?.aborted || epoch !== generation.current) return;
        setError(describeError(failure));
      } finally {
        if (!signal?.aborted && epoch === generation.current) setLoading(false);
      }
    },
    [group.key, lane],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => {
      generation.current += 1;
      controller.abort();
    };
  }, [load, readRevision]);

  return (
    <div className="notification-group-items">
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )}
      {loading && !rows.length && <Skeleton active paragraph={{ rows: 2 }} />}
      {!loading && !error && !rows.length && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无可查看的明细"
        />
      )}
      {rows.length > 0 && (
        <ul className="notification-items">
          {rows.map((row) => (
            <li key={row.id} className="notification-item">
              <div className="notification-item-copy">
                <strong>{row.title}</strong>
                <div className="notification-muted">
                  <BeijingTime value={row.createdAt} />
                  <span>{row.readAt ? '已读' : '未读'}</span>
                </div>
              </div>
              <Space size={4} wrap className="notification-item-actions">
                <Button
                  size="small"
                  aria-label={`查看关联对象，${row.title}`}
                  onClick={() => onOpen(row)}
                >
                  查看
                </Button>
                {!row.readAt && (
                  <Button
                    size="small"
                    type="text"
                    onClick={() => onMark(row.id)}
                    disabled={pending}
                  >
                    标为已读
                  </Button>
                )}
              </Space>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <Button
          size="small"
          loading={loading}
          onClick={() => void load(cursor)}
        >
          加载更多明细
        </Button>
      )}
    </div>
  );
}

function GroupSummary({ group }: { group: Group }) {
  const context = [
    group.projectName,
    group.requirementTitle === group.title ? null : group.requirementTitle,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className="notification-group-summary">
      <span className="notification-group-title">
        {group.unreadCount > 0 && (
          <span
            className="notification-unread-dot"
            role="img"
            aria-label="未读"
          />
        )}
        <strong title={group.title}>{group.title}</strong>
        <BeijingTime value={group.latestAt} />
      </span>
      {context && (
        <span className="notification-group-context" title={context}>
          {context}
        </span>
      )}
    </span>
  );
}

function NotificationGroupCard({
  group,
  expanded,
  onToggle,
  onMark,
  disabled,
  children,
}: {
  group: Group;
  expanded: boolean;
  onToggle: () => void;
  onMark: () => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const detailId = useId();
  return (
    <article className="notification-group">
      <header className="notification-group-header">
        <button
          type="button"
          className="notification-group-toggle"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
        >
          <AppIcon name="down" />
          <GroupSummary group={group} />
        </button>
        {group.unreadCount > 0 && (
          <Button
            size="small"
            disabled={disabled}
            onClick={onMark}
            aria-label={`整组已读，${group.title}`}
          >
            整组已读
          </Button>
        )}
      </header>
      <div id={detailId} hidden={!expanded}>
        {expanded && (
          <>
            <div className="notification-group-detail">
              <strong>{group.title}</strong>
              <div className="notification-muted">
                <Tag>{notificationLabels[group.kind]}</Tag>
                <span>{group.itemCount} 条</span>
                {group.unreadCount > 0 && (
                  <span>{group.unreadCount} 条未读</span>
                )}
                {group.requirementVersionNo !== null && (
                  <span>需求 v{group.requirementVersionNo}</span>
                )}
                <BeijingTime value={group.latestAt} detail />
              </div>
              {group.projectName && <small>{group.projectName}</small>}
            </div>
            {children}
          </>
        )}
      </div>
    </article>
  );
}

export function NotificationPanel({
  open,
  onClose,
  onNavigate,
  onUnreadCount,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (projectId: string | null, target: string) => void;
  onUnreadCount: (count: number | null) => void;
}) {
  const [lane, setLane] = useState<Lane>('attention');
  const [groups, setGroups] = useState<Group[]>([]);
  const [badgeCount, setBadgeCount] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [readRevisions, setReadRevisions] = useState<Record<string, number>>(
    {},
  );
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const loadedPages = useRef(1);

  const load = useCallback(
    async (cursor?: string | null, signal?: AbortSignal, keepPages = false) => {
      const epoch = ++generation.current;
      setLoading(true);
      setError(undefined);
      const query = new URLSearchParams({
        lane: open ? lane : 'attention',
        limit: open ? '30' : '1',
        unreadOnly: String(open && unreadOnly),
      });
      try {
        const found = new Map<string, Group>();
        let after = cursor ?? null;
        let pages = 0;
        let unreadCount = 0;
        const pageLimit = open && keepPages ? loadedPages.current : 1;
        do {
          if (after) query.set('cursor', after);
          const response = await api(
            `/me/notifications?${query}`,
            signal ? { signal } : {},
            notificationListSchema,
          );
          if (signal?.aborted || epoch !== generation.current) return;
          unreadCount = response.unreadCount;
          for (const group of response.groups) found.set(group.key, group);
          after = response.nextCursor;
          pages += 1;
        } while (after && pages < pageLimit);
        onUnreadCount(unreadCount);
        setBadgeCount(unreadCount);
        if (!open) return;
        setGroups((previous) =>
          cursor
            ? [
                ...previous,
                ...Array.from(found.values()).filter(
                  (group) =>
                    !previous.some((existing) => existing.key === group.key),
                ),
              ]
            : Array.from(found.values()),
        );
        setNextCursor(after);
        loadedPages.current = cursor ? loadedPages.current + 1 : pages;
      } catch (failure) {
        if (signal?.aborted || epoch !== generation.current) return;
        if (!cursor && !keepPages) {
          setGroups([]);
          setNextCursor(null);
        }
        setError(describeError(failure));
        onUnreadCount(null);
        setBadgeCount(null);
      } finally {
        if (!signal?.aborted && epoch === generation.current) setLoading(false);
      }
    },
    [lane, open, unreadOnly, onUnreadCount],
  );
  const refreshCurrent = useRef(load);
  refreshCurrent.current = load;

  useEffect(() => {
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => {
      generation.current += 1;
      controller.abort();
    };
  }, [load]);

  async function mark(selection: ReadSelection) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      if ('group' in selection) {
        const body = markNotificationGroupsReadSchema.parse({
          lane,
          groups: [
            {
              key: selection.group.key,
              readThrough: selection.group.readThrough,
            },
          ],
        });
        await api(
          '/me/notifications/read-groups',
          { method: 'POST', body },
          markNotificationGroupsReadReceiptSchema,
        );
      } else {
        const body = markNotificationsReadSchema.parse({
          ids: [selection.itemId],
        });
        await api(
          '/me/notifications/read',
          { method: 'POST', body },
          markNotificationsReadReceiptSchema,
        );
      }
      const groupKey =
        'group' in selection ? selection.group.key : selection.groupKey;
      setReadRevisions((current) => ({
        ...current,
        [groupKey]: (current[groupKey] ?? 0) + 1,
      }));
      await refreshCurrent.current(null, undefined, true);
    } catch (failure) {
      setError(`${describeError(failure)}。请重新读取通知核对已读状态。`);
    } finally {
      setPending(false);
    }
  }

  function openSource(row: Notification) {
    const target = safeTarget(row.targetPath);
    if (!target) {
      setError('此通知的关联对象无法打开。');
      return;
    }
    onNavigate(row.projectId, target);
  }

  return (
    <Drawer
      open={open}
      title="消息提醒"
      size="min(100vw, 620px)"
      onClose={onClose}
      destroyOnHidden
    >
      <div className="notification-panel">
        <div className="notification-controls">
          <Segmented
            aria-label="消息分类"
            value={lane}
            disabled={pending}
            options={[
              {
                label: badgeCount ? `待我处理 ${badgeCount}` : '待我处理',
                value: 'attention',
              },
              { label: '动态摘要', value: 'activity' },
            ]}
            onChange={(value) => {
              setLane(notificationLaneSchema.parse(value));
              setGroups([]);
              setNextCursor(null);
              setExpanded([]);
            }}
          />
          <Space wrap>
            <Checkbox
              checked={unreadOnly}
              disabled={pending}
              onChange={(event) => {
                setUnreadOnly(event.target.checked);
                setGroups([]);
                setNextCursor(null);
                setExpanded([]);
              }}
            >
              仅未读
            </Checkbox>
          </Space>
        </div>
        {error && (
          <Alert
            type="error"
            title={error}
            showIcon
            action={
              <Button
                loading={loading}
                disabled={pending}
                onClick={() => void load(null, undefined, true)}
              >
                重新读取通知
              </Button>
            }
          />
        )}
        {loading && !groups.length && (
          <Skeleton active paragraph={{ rows: 3 }} />
        )}
        {!loading && !error && !groups.length && (
          <ResultListState
            state="empty"
            size="compact"
            title={
              unreadOnly
                ? '暂无未读通知'
                : lane === 'attention'
                  ? '暂无待处理通知'
                  : '暂无相关动态'
            }
          />
        )}
        {groups.length > 0 && (
          <div className="notification-groups">
            {groups.map((group) => (
              <NotificationGroupCard
                key={group.key}
                group={group}
                expanded={expanded.includes(group.key)}
                onToggle={() =>
                  setExpanded((keys) =>
                    keys.includes(group.key)
                      ? keys.filter((key) => key !== group.key)
                      : [...keys, group.key],
                  )
                }
                onMark={() => void mark({ group })}
                disabled={pending || loading}
              >
                <NotificationGroupItems
                  group={group}
                  lane={lane}
                  pending={pending || loading}
                  onOpen={openSource}
                  onMark={(itemId) =>
                    void mark({ itemId, groupKey: group.key })
                  }
                  readRevision={readRevisions[group.key] ?? 0}
                />
              </NotificationGroupCard>
            ))}
          </div>
        )}
        {nextCursor && (
          <Button
            loading={loading}
            disabled={pending}
            onClick={() => void load(nextCursor)}
          >
            加载更多
          </Button>
        )}
      </div>
    </Drawer>
  );
}
