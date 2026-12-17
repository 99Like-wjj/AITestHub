import { businessOptionLabel, businessNumber } from './business-numbers';
import { PersonalResourceView } from './personal-resource-view';
import { fileKindLabels, FileStatusTag } from './file-display-status';
import { QueryPagination, ResultListState } from './result-list';
import { BeijingListTime } from './beijing-time';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Typography,
} from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { z } from 'zod';
import {
  aiPreferencesSchema,
  conversationDeletedSchema,
  conversationListSchema,
  conversationMutationSchema,
  deletionPreviewSchema,
  personalResourcePageSchema,
  requirementGroupCandidatesSchema,
  requirementGroupMutationSchema,
} from '../../../packages/contracts/src/conversations';
import type {
  Conversation,
  PersonalResourcePageItem,
} from '../../../packages/contracts/src/conversations';
import { api, ApiError, describeError, isUncertainMutationError } from './api';
import { currentIdentityOwner, identityContextEpoch } from './identity-context';
import { uiLayers } from './ui-layers';
import { downloadPrivateFile } from './file-channel';
import type { Project } from './types';
import { personalContentChanged } from './personal-content-events';

const deletionIntentSchema = z.strictObject({
  type: z.enum(['conversation', 'resource']),
  id: z.uuid(),
  commandId: z.uuid(),
});
type DeletionIntent = z.infer<typeof deletionIntentSchema>;
type DeleteTarget = Omit<DeletionIntent, 'commandId'> & {
  name: string;
  commandId?: string;
  nameUnavailable?: true;
};
const deletionChange = 'aitesthub:personal-deletion-changed';
const deletionPrefix = (owner: string) =>
  `aitesthub:personal-deletion:v1:${owner}:`;

function pendingDeletions(owner: string) {
  const prefix = deletionPrefix(owner);
  const result: DeletionIntent[] = [];
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const raw = storage.getItem(key);
      if (raw === null) continue;
      const parsed = deletionIntentSchema.parse(JSON.parse(raw));
      if (key !== prefix + parsed.commandId)
        throw new Error('删除恢复记录与原提交不匹配。');
      result.push(parsed);
    }
  } catch {
    throw new Error('无法读取删除恢复记录，请恢复浏览器本地存储后再操作。');
  }
  return result;
}

function updateDeletionIntent(
  owner: string,
  intent: DeletionIntent,
  pending: boolean,
) {
  const key = deletionPrefix(owner) + intent.commandId;
  if (pending) window.localStorage.setItem(key, JSON.stringify(intent));
  else window.localStorage.removeItem(key);
  window.dispatchEvent(new Event(deletionChange));
}

function PersonalDeletionRecovery({
  type,
  nameOf,
  onSelect,
}: {
  type: DeleteTarget['type'];
  nameOf: (id: string) => string | undefined;
  onSelect: (target: DeleteTarget) => void;
}) {
  const owner = currentIdentityOwner();
  const [pending, setPending] = useState<DeletionIntent[]>([]);
  useEffect(() => {
    if (!owner) return;
    const refresh = () => {
      try {
        setPending(
          pendingDeletions(owner).filter((intent) => intent.type === type),
        );
      } catch {
        // The delete dialog checks storage availability before dispatch.
        setPending([]);
      }
    };
    refresh();
    window.addEventListener(deletionChange, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(deletionChange, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [owner, type]);
  if (!pending.length) return null;
  const name = type === 'conversation' ? '归档聊天' : '个人资源';
  return (
    <Alert
      type="warning"
      showIcon
      title={`${pending.length} 项删除结果待核对`}
      description={
        <Space direction="vertical">
          {pending.map((intent, index) => {
            const label = nameOf(intent.id);
            return (
              <Button
                key={intent.commandId}
                type="link"
                onClick={() =>
                  onSelect({
                    ...intent,
                    name: label ?? name,
                    ...(!label ? { nameUnavailable: true } : {}),
                  })
                }
              >
                {label
                  ? `核对「${label}」的删除结果`
                  : `核对${name}删除结果 · 第 ${index + 1} 项`}
              </Button>
            );
          })}
        </Space>
      }
    />
  );
}

function PermanentDelete({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteTarget | null;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  if (!target) return null;
  return (
    <PersonalDeleteDialog
      key={`${target.type}:${target.id}:${target.commandId ?? ''}`}
      target={target}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
}

function PersonalDeleteDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteTarget;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<z.infer<
    typeof deletionPreviewSchema
  > | null>(null);
  const [loading, setLoading] = useState(!target.commandId);
  const [error, setError] = useState<string>();
  const [original, setOriginal] = useState(target.commandId);
  const [expired, setExpired] = useState(false);
  const [receipt, setReceipt] = useState<z.infer<
    typeof conversationDeletedSchema
  > | null>(null);
  const busy = useRef(false);
  const loadPreview = useCallback(
    async (signal?: AbortSignal) => {
      setPreview(null);
      setExpired(false);
      setError(undefined);
      setLoading(true);
      const owner = currentIdentityOwner();
      const epoch = identityContextEpoch();
      const path =
        target.type === 'conversation'
          ? `/me/conversations/${target.id}/delete-preview`
          : `/me/resources/${target.id}/delete-preview`;
      const current = () =>
        !signal?.aborted &&
        currentIdentityOwner() === owner &&
        identityContextEpoch() === epoch;
      try {
        if (!owner) throw new Error('当前账号不可用，请重新登录。');
        const prior = pendingDeletions(owner).find(
          (intent) => intent.id === target.id && intent.type === target.type,
        );
        if (prior) {
          setOriginal(prior.commandId);
          return;
        }
        const data = await api(
          path,
          { method: 'POST', readOnly: true, ...(signal ? { signal } : {}) },
          deletionPreviewSchema,
        );
        if (!current()) return;
        if (data.targetType !== target.type || data.targetId !== target.id)
          throw new Error('删除影响与当前对象不匹配，请重新查看。');
        setPreview(data);
      } catch (failure) {
        if (current()) setError(describeError(failure));
      } finally {
        if (current()) setLoading(false);
      }
    },
    [target.id, target.type],
  );
  useEffect(() => {
    if (target.commandId) return;
    const controller = new AbortController();
    void loadPreview(controller.signal);
    return () => controller.abort();
  }, [target.commandId, loadPreview]);
  useEffect(() => {
    if (!preview) return;
    const delay = Math.max(0, Date.parse(preview.expiresAt) - Date.now());
    const timer = window.setTimeout(() => setExpired(true), delay);
    return () => window.clearTimeout(timer);
  }, [preview]);

  async function run(recover: boolean) {
    const commandId = recover ? original : crypto.randomUUID();
    const owner = currentIdentityOwner();
    const epoch = identityContextEpoch();
    const current = () =>
      currentIdentityOwner() === owner && identityContextEpoch() === epoch;
    if (!owner || !commandId || busy.current || receipt) return;
    if (
      !recover &&
      (original ||
        !preview ||
        expired ||
        Date.parse(preview.expiresAt) <= Date.now())
    )
      return;
    const intent = { type: target.type, id: target.id, commandId };
    busy.current = true;
    setLoading(true);
    setError(undefined);
    let sent = false;
    let response: z.infer<typeof conversationDeletedSchema> | undefined;
    try {
      if (recover) {
        const query = new URLSearchParams({
          targetType: target.type,
          targetId: target.id,
        });
        response = await api(
          `/me/conversations/delete-receipts/${encodeURIComponent(commandId)}?${query}`,
          {},
          conversationDeletedSchema,
        );
      } else if (preview) {
        const prior = pendingDeletions(owner).find(
          (pending) => pending.id === target.id && pending.type === target.type,
        );
        if (prior) {
          setOriginal(prior.commandId);
          setPreview(null);
          return;
        }
        updateDeletionIntent(owner, intent, true);
        sent = true;
        response = await api(
          '/me/conversations/delete',
          {
            method: 'POST',
            body: {
              commandId,
              previewId: preview.previewId,
              scopeDigest: preview.scopeDigest,
            },
          },
          conversationDeletedSchema,
        );
      }
    } catch (failure) {
      if (sent && !isUncertainMutationError(failure)) {
        try {
          updateDeletionIntent(owner, intent, false);
        } catch {
          if (current()) setOriginal(commandId);
        }
      }
      if (!current()) return;
      if (recover) {
        setError(
          failure instanceof ApiError && [404, 409].includes(failure.status)
            ? '暂未查到本次删除的结果。'
            : describeError(failure),
        );
      } else if (sent && isUncertainMutationError(failure)) {
        setOriginal(commandId);
        setPreview(null);
      } else if (
        sent &&
        failure instanceof ApiError &&
        [409, 422].includes(failure.status)
      ) {
        setPreview(null);
        setError('删除影响已变化，请重新查看。');
      } else {
        setError(describeError(failure));
      }
    } finally {
      busy.current = false;
      if (current()) setLoading(false);
    }
    if (!response) return;
    try {
      updateDeletionIntent(owner, intent, false);
    } catch {
      // The confirmed receipt still remains valid if local storage became unavailable.
    }
    if (!current()) return;
    setReceipt(response);
    setPreview(null);
    setOriginal(undefined);
    personalContentChanged(
      target.type === 'conversation'
        ? { type: 'conversationDeleted', conversationId: target.id }
        : { type: 'resourceDeleted', resourceId: target.id },
    );
    await onDeleted();
  }
  return (
    <Modal
      zIndex={uiLayers.nestedDialog}
      title={
        original
          ? '核对删除结果'
          : receipt
            ? '删除完成'
            : `永久删除「${target.name}」？`
      }
      open
      onCancel={() => {
        if (!loading) onClose();
      }}
      width={530}
      closable={!loading}
      keyboard={!loading}
      mask={{ closable: false }}
      footer={
        <Space>
          <Button autoFocus disabled={loading} onClick={onClose}>
            {receipt || original ? '关闭' : '取消'}
          </Button>
          {original ? (
            <Button
              type="primary"
              loading={loading}
              onClick={() => void run(true)}
            >
              核对删除结果
            </Button>
          ) : !receipt && (expired || (!preview && error)) ? (
            <Button loading={loading} onClick={() => void loadPreview()}>
              重新查看删除影响
            </Button>
          ) : (
            !receipt && (
              <Button
                danger
                type="primary"
                disabled={!preview || expired}
                loading={loading}
                onClick={() => void run(false)}
              >
                永久删除
              </Button>
            )
          )}
        </Space>
      }
      destroyOnHidden
    >
      {error && !original && (
        <Alert type="error" title={error} showIcon className="section-alert" />
      )}
      {original && (
        <Alert type="warning" showIcon title={error ?? '删除结果待核对。'} />
      )}
      {loading && !receipt && !preview && !original && (
        <p role="status">正在读取删除影响…</p>
      )}
      {preview && (
        <>
          <p>删除后无法在平台找回。</p>
          {preview.exclusiveResourceIds.length > 0 &&
            target.type === 'conversation' && (
              <p>
                将一并删除仅此对话使用的 {preview.exclusiveResourceIds.length}{' '}
                个文件。
              </p>
            )}
          {target.type === 'resource' &&
            preview.affectedConversationIds.length > 0 && (
              <p>
                {preview.affectedConversationIds.length}{' '}
                个对话将无法再访问此文件。
              </p>
            )}
          {preview.retainedResourceIds.length > 0 && (
            <p>
              还在其他位置使用或已另存为正式资料的{' '}
              {preview.retainedResourceIds.length} 个文件会保留。
            </p>
          )}
          {preview.activeTaskIds.length > 0 && (
            <p>
              {target.type === 'conversation'
                ? `该对话中的 ${preview.activeTaskIds.length} 个进行中任务将中断。`
                : `关联对话中的 ${preview.activeTaskIds.length} 个进行中任务可能受影响。`}
            </p>
          )}
          {expired && (
            <Alert
              type="warning"
              showIcon
              title="删除影响已过期，请重新查看。"
            />
          )}
          <details>
            <summary>技术信息</summary>
            <p>
              独有文件由后台清理。备份按不超过 30 天轮换，恢复会重应用删除记录。
            </p>
            <code>{preview.scopeDigest}</code>
          </details>
        </>
      )}
      {receipt && (
        <Alert
          type="success"
          showIcon
          title={
            target.nameUnavailable
              ? `${target.name}已永久删除`
              : `已永久删除「${target.name}」`
          }
          description={
            <details>
              <summary>回执详情</summary>
              <p>
                删除事件 <code>{businessNumber(receipt.deletionEventId)}</code>
              </p>
              <p>
                后台文件清理
                {receipt.gcState === 'pending' ? '处理中' : '无需处理'}。
              </p>
              {receipt.controlLedger === 'pending' && (
                <p>恢复控制记录待同步。</p>
              )}
            </details>
          }
          className="section-alert"
        />
      )}
    </Modal>
  );
}

export function ArchivedConversationsPanel() {
  const [rows, setRows] = useState<Conversation[]>([]);
  const [groups, setGroups] = useState<
    z.infer<typeof requirementGroupCandidatesSchema>['groups']
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  async function load(signal?: AbortSignal) {
    setLoading(true);
    try {
      const [response, archivedGroups] = await Promise.all([
        api(
          '/me/conversations?archived=true',
          signal ? { signal } : {},
          conversationListSchema,
        ),
        api(
          '/me/requirement-groups/archived',
          signal ? { signal } : {},
          requirementGroupCandidatesSchema,
        ),
      ]);
      if (!signal?.aborted) {
        setRows(response.conversations);
        setGroups(archivedGroups.groups);
        setError(undefined);
      }
    } catch (failure) {
      if (!signal?.aborted) {
        setRows([]);
        setGroups([]);
        setError(describeError(failure));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);
  async function restore(conversation: Conversation) {
    setLoading(true);
    try {
      await api(
        `/me/conversations/${conversation.id}`,
        {
          method: 'PUT',
          body: {
            commandId: crypto.randomUUID(),
            rowVersion: conversation.rowVersion,
            archived: false,
          },
        },
        conversationMutationSchema,
      );
      personalContentChanged({
        type: 'conversationRestored',
        conversationId: conversation.id,
      });
      await load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }
  async function restoreGroup(group: (typeof groups)[number]) {
    setLoading(true);
    try {
      await api(
        `/me/requirement-groups/${group.projectId}/${group.requirementId}`,
        {
          method: 'PUT',
          body: {
            commandId: crypto.randomUUID(),
            rowVersion: group.rowVersion,
            archived: false,
            hidden: false,
            expanded: true,
          },
        },
        requirementGroupMutationSchema,
      );
      personalContentChanged({
        type: 'requirementGroupRestored',
        projectId: group.projectId,
        requirementId: group.requirementId,
      });
      await load();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Text>仅本人归档会话</Typography.Text>
      {!target && (
        <PersonalDeletionRecovery
          type="conversation"
          nameOf={(id) => {
            const row = rows.find((conversation) => conversation.id === id);
            return row?.alias ?? row?.title;
          }}
          onSelect={setTarget}
        />
      )}
      {error && (
        <Alert
          type="error"
          title={error}
          showIcon
          action={
            <Button loading={loading} onClick={() => void load()}>
              重新读取归档
            </Button>
          }
        />
      )}
      {groups.length > 0 && (
        <Table
          rowKey={(group) => `${group.projectId}:${group.requirementId}`}
          size="small"
          loading={loading}
          dataSource={groups}
          pagination={false}
          columns={[
            {
              title: '归档需求分组',
              render: (_, group) =>
                group.alias ?? group.generatedName ?? group.formalTitle,
            },
            {
              title: '归档时间',
              render: (_, group) => (
                <BeijingListTime value={group.archivedAt} />
              ),
            },
            {
              title: '操作',
              render: (_, group) => (
                <Button
                  disabled={loading}
                  onClick={() => void restoreGroup(group)}
                >
                  恢复整个分组
                </Button>
              ),
            },
          ]}
        />
      )}
      <Table
        rowKey="id"
        size="small"
        dataSource={rows}
        loading={loading}
        pagination={{
          defaultPageSize: 10,
          hideOnSinglePage: true,
          showSizeChanger: false,
        }}
        locale={{
          emptyText:
            loading || error ? (
              false
            ) : (
              <ResultListState
                state="empty"
                size="compact"
                title="暂无归档对话"
              />
            ),
        }}
        columns={[
          {
            title: '对话',
            render: (_, conversation) =>
              conversation.alias ?? conversation.title,
          },
          {
            title: '归档时间',
            render: (_, conversation) => (
              <BeijingListTime value={conversation.archivedAt} />
            ),
          },
          {
            title: '操作',
            render: (_, conversation) => (
              <Space>
                <Button
                  disabled={loading}
                  title={
                    groups.some(
                      (group) =>
                        group.projectId === conversation.projectId &&
                        group.requirementId === conversation.requirementId,
                    )
                      ? '同时恢复所属需求分组到侧栏'
                      : undefined
                  }
                  onClick={() => void restore(conversation)}
                >
                  恢复到侧栏
                </Button>
                <Button
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() =>
                    setTarget({
                      type: 'conversation',
                      id: conversation.id,
                      name: conversation.alias ?? conversation.title,
                    })
                  }
                >
                  永久删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <PermanentDelete
        target={target}
        onClose={() => setTarget(null)}
        onDeleted={() => load()}
      />
    </Space>
  );
}

export function PersonalResourcesPanel({ projects }: { projects: Project[] }) {
  const [request, setRequest] = useState({
    query: '',
    source: 'all',
    type: 'all',
    projectId: 'all',
    page: 1,
    pageSize: 10,
  });
  const [refreshCount, setRefreshCount] = useState(0);
  const [read, setRead] = useState<{
    request: typeof request;
    result: z.infer<typeof personalResourcePageSchema>;
  }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const [view, setView] = useState<{
    id: string;
    mode: 'versions' | 'preview';
  }>();
  const closeView = useCallback(() => setView(undefined), []);
  const { query, projectId, page, pageSize, source, type } = request;
  const resources: PersonalResourcePageItem[] =
    read?.request === request ? read.result.resources : [];
  const selectedResource = resources.find(
    (resource) => resource.id === view?.id,
  );
  const total =
    read?.request.query === query &&
    read.request.projectId === projectId &&
    read.request.source === source &&
    read.request.type === type
      ? read.result.total
      : 0;

  useEffect(() => {
    const controller = new AbortController();
    const { query, projectId, page, pageSize, source, type } = request;
    setLoading(true);
    setError(undefined);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        query,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (source !== 'all') params.set('source', source);
      if (type !== 'all') params.set('type', type);
      if (projectId === 'unassigned') params.set('scope', 'unassigned');
      else if (projectId !== 'all') params.set('projectId', projectId);
      void api(
        `/me/resources/page?${params}`,
        { signal: controller.signal },
        personalResourcePageSchema,
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
          if (page > lastPage) {
            setRequest((current) =>
              current === request ? { ...current, page: lastPage } : current,
            );
            return;
          }
          setRead({ request, result });
          setLoading(false);
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted) return;
          setRead(undefined);
          setError(describeError(failure));
          setLoading(false);
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [request, refreshCount]);

  function refresh() {
    setRefreshCount((current) => current + 1);
  }
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary">
        仅展示本人的资源。
      </Typography.Paragraph>
      {!target && (
        <PersonalDeletionRecovery
          type="resource"
          nameOf={(id) =>
            resources.find((resource) => resource.id === id)?.originalName
          }
          onSelect={setTarget}
        />
      )}
      {view && selectedResource && (
        <PersonalResourceView
          key={view.id + view.mode}
          mode={view.mode}
          resource={selectedResource}
          onClose={closeView}
        />
      )}
      <div className="personal-resource-filters">
        <Input
          aria-label="搜索个人资源"
          value={query}
          maxLength={500}
          onChange={(event) => {
            const query = event.target.value;
            setRequest((current) => ({ ...current, query, page: 1 }));
          }}
          placeholder="搜索原件名称"
        />
        <Select
          labelRender={businessOptionLabel}
          aria-label="个人资源关联范围"
          value={projectId}
          onChange={(projectId) =>
            setRequest((current) => ({ ...current, projectId, page: 1 }))
          }
          options={[
            { value: 'all', label: '本人全部资源' },
            { value: 'unassigned', label: '尚未关联' },
            ...projects.map((project) => ({
              value: project.id,
              label: project.name,
            })),
          ]}
        />
        <Select
          aria-label="资源来源"
          value={source}
          onChange={(source) =>
            setRequest((current) => ({ ...current, source, page: 1 }))
          }
          options={[
            { value: 'all', label: '全部来源' },
            ...Object.entries(fileKindLabels).map(([value, label]) => ({
              value,
              label,
            })),
            { value: 'unlinked', label: '无可见工作区关联' },
          ]}
        />
        <Select
          aria-label="资源类型"
          value={type}
          onChange={(type) =>
            setRequest((current) => ({ ...current, type, page: 1 }))
          }
          options={[
            { value: 'all', label: '全部类型' },
            { value: 'text', label: '文本与代码' },
            { value: 'document', label: '文档与演示' },
            { value: 'table', label: '表格' },
            { value: 'image', label: '图片' },
            { value: 'media', label: '音视频' },
            { value: 'archive', label: '压缩包' },
            { value: 'other', label: '其他格式' },
          ]}
        />
      </div>
      {error && (
        <Alert
          type="error"
          title={error}
          showIcon
          action={
            <Button loading={loading} onClick={refresh}>
              重新读取资源
            </Button>
          }
        />
      )}
      <Table
        rowKey="id"
        size="small"
        className="personal-resource-table"
        dataSource={resources}
        loading={loading}
        pagination={false}
        scroll={{ x: 820 }}
        locale={{
          emptyText:
            loading || error ? (
              false
            ) : (
              <ResultListState
                state="empty"
                size="compact"
                title={
                  query ||
                  projectId !== 'all' ||
                  source !== 'all' ||
                  type !== 'all'
                    ? '没有匹配的本人资源'
                    : '暂无个人资源'
                }
              />
            ),
        }}
        columns={[
          {
            title: '原件',
            render: (_, resource) => (
              <div>
                {resource.originalName}
                <div className="caption">{resource.mediaType}</div>
              </div>
            ),
          },
          {
            title: '来源与校验',
            render: (_, resource) => (
              <Space direction="vertical" size={2}>
                <span>
                  {[
                    ...new Set(
                      resource.workspaceLinks.map(
                        (link) => fileKindLabels[link.kind],
                      ),
                    ),
                  ].join('、') || '无可见工作区关联'}
                </span>
                <FileStatusTag status={resource.status} />
              </Space>
            ),
          },
          {
            title: '字节数/引用',
            render: (_, resource) =>
              `${BigInt(resource.bytes).toLocaleString('zh-CN')} 字节 · ${BigInt(resource.referenceCount).toLocaleString('zh-CN')} 处引用`,
          },
          {
            title: '创建时间',
            width: 170,
            render: (_, resource) => (
              <BeijingListTime value={resource.createdAt} />
            ),
          },
          {
            title: '操作',
            render: (_, resource) => (
              <Space wrap size={4}>
                <Button
                  type="link"
                  disabled={resource.status !== 'verified'}
                  onClick={() => setView({ id: resource.id, mode: 'preview' })}
                >
                  预览
                </Button>
                <Button
                  type="link"
                  onClick={() => setView({ id: resource.id, mode: 'versions' })}
                >
                  版本
                </Button>
                <Button
                  type="link"
                  disabled={resource.status !== 'verified'}
                  onClick={() =>
                    void downloadPrivateFile(
                      resource.id,
                      resource.originalName,
                    ).catch((failure: unknown) =>
                      setError(describeError(failure)),
                    )
                  }
                >
                  下载原件
                </Button>
                <Button
                  type="link"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() =>
                    setTarget({
                      type: 'resource',
                      id: resource.id,
                      name: resource.originalName,
                    })
                  }
                >
                  永久删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <QueryPagination
        page={page}
        pageSize={pageSize}
        total={total}
        unit="个资源"
        onChange={(page, pageSize) =>
          setRequest((current) => ({ ...current, page, pageSize }))
        }
      />
      <PermanentDelete
        target={target}
        onClose={() => setTarget(null)}
        onDeleted={async () => refresh()}
      />
    </Space>
  );
}

export function AiPreferencePanel() {
  const [data, setData] = useState<
    z.infer<typeof aiPreferencesSchema>['preferences'] | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [form] = Form.useForm<{
    defaultTarget: 'personal' | 'lastRequirement';
  }>();
  useEffect(() => {
    const controller = new AbortController();
    void api(
      '/me/ai-preferences',
      { signal: controller.signal },
      aiPreferencesSchema,
    )
      .then((response) => {
        if (!controller.signal.aborted) {
          setData(response.preferences);
          form.setFieldsValue(response.preferences);
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [form]);
  async function save(values: {
    defaultTarget: 'personal' | 'lastRequirement';
  }) {
    if (!data) return;
    setLoading(true);
    setError(undefined);
    try {
      const response = await api(
        '/me/ai-preferences',
        {
          method: 'PUT',
          body: {
            commandId: crypto.randomUUID(),
            rowVersion: data.rowVersion,
            defaultTarget: values.defaultTarget,
          },
        },
        aiPreferencesSchema,
      );
      setData(response.preferences);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <Typography.Title level={5}>新聊天默认归属</Typography.Title>
      {error && <Alert type="error" showIcon title={error} />}
      {data && (
        <Form
          form={form}
          layout="vertical"
          onFinish={(values: {
            defaultTarget: 'personal' | 'lastRequirement';
          }) => void save(values)}
        >
          <Form.Item name="defaultTarget" label="左上新聊天默认位置">
            <Select
              disabled={loading}
              options={[
                { value: 'personal', label: '个人无项目对话' },
                { value: 'lastRequirement', label: '最近使用的本人需求' },
              ]}
            />
          </Form.Item>
          <Typography.Paragraph type="secondary">
            从需求列表发起的新对话归入该需求。
          </Typography.Paragraph>
          <Button type="primary" htmlType="submit" loading={loading}>
            保存默认归属
          </Button>
        </Form>
      )}
    </>
  );
}
