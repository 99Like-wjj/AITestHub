import { humanText } from './business-numbers';
import { DirectoryAccount, DirectoryAccountStatus } from './directory-account';
import { EditorDrawer } from './editor-drawer';
import { ManagementIdentityTag } from './management-identity-tag';
import { ResultListState } from './result-list';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Segmented,
} from 'antd';
import {
  CopyOutlined,
  EditOutlined,
  KeyOutlined,
  DeleteOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  adminUserPageSchema,
  accountRemovalReceiptSchema,
} from '../../../packages/contracts/src/identity';
import type { AdminUser } from './types';
import { api, ApiError, describeError, isUncertainMutationError } from './api';
import { useConfirmation } from './confirmation';
import { currentIdentityOwner, identityContextEpoch } from './identity-context';
import {
  accountRemovalIntents,
  retainAccountRemoval,
  resolveAccountRemoval,
  type AccountRemovalIntent,
} from './account-removal-intents';

const resetReceiptSchema = z.object({
  resetCode: z.string(),
  expiresAt: z.string(),
});

export function PlatformUsers({
  onRefresh,
}: {
  onRefresh: () => Promise<void>;
}) {
  const { message } = App.useApp();
  const confirm = useConfirmation();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [adminOnly, setAdminOnly] = useState(false);
  const [includeRemoved, setIncludeRemoved] = useState(false);
  const [removals, setRemovals] = useState<AccountRemovalIntent[]>([]);
  const [composing, setComposing] = useState(false);
  const loadEpoch = useRef(0);
  const queryRef = useRef({ query, page, pageSize, includeRemoved, adminOnly });
  queryRef.current = { query, page, pageSize, includeRemoved, adminOnly };
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [pending, setPending] = useState(false);
  const removalBusy = useRef(false);
  const [reset, setReset] = useState<{
    user: AdminUser;
    resetCode: string;
    expiresAt: string;
  }>();
  const [form] = Form.useForm<{ active: boolean; isPlatformAdmin: boolean }>();
  async function load(signal?: AbortSignal) {
    const requested = queryRef.current,
      epoch = ++loadEpoch.current,
      owner = currentIdentityOwner(),
      identity = identityContextEpoch();
    const current = () =>
      !signal?.aborted &&
      epoch === loadEpoch.current &&
      requested.query === queryRef.current.query &&
      requested.page === queryRef.current.page &&
      requested.pageSize === queryRef.current.pageSize &&
      requested.adminOnly === queryRef.current.adminOnly &&
      requested.includeRemoved === queryRef.current.includeRemoved &&
      owner !== null &&
      owner === currentIdentityOwner() &&
      identity === identityContextEpoch();
    setLoading(true);
    try {
      const params = new URLSearchParams({
        search: requested.query,
        page: String(requested.page),
        pageSize: String(requested.pageSize),
        includeRemoved: String(
          !requested.adminOnly && requested.includeRemoved,
        ),
        adminOnly: String(requested.adminOnly),
      });
      const result = await api(
        '/admin/users?' + params,
        signal ? { signal } : {},
        adminUserPageSchema,
      );
      if (current()) {
        setUsers(result.users);
        setRemovals(accountRemovalIntents(owner!));
        setTotal(result.total);
        const lastPage = Math.max(
          1,
          Math.ceil(result.total / requested.pageSize),
        );
        if (requested.page > lastPage) setPage(lastPage);
        setError(undefined);
      }
    } catch (err) {
      if (current()) setError(describeError(err));
    } finally {
      if (current()) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [query, page, pageSize, includeRemoved, adminOnly]);
  useEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setQuery(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, composing]);

  const [editError, setEditError] = useState<string>();

  async function save(
    target: AdminUser,
    values: { active: boolean; isPlatformAdmin: boolean },
  ) {
    setPending(true);
    setEditError(undefined);
    try {
      await api(`/admin/users/${encodeURIComponent(target.id)}`, {
        method: 'PUT',
        body: { ...values, rowVersion: target.rowVersion },
      });
      setEditing(null);
      await onRefresh();
      await load();
    } catch (err) {
      setEditError(
        err instanceof ApiError && err.code === 'LAST_PLATFORM_ADMIN'
          ? '请先为另一位有效账号授予平台管理员权限。'
          : describeError(err),
      );
    } finally {
      setPending(false);
    }
  }
  function submitEdit(values: { active: boolean; isPlatformAdmin: boolean }) {
    if (!editing || pending) return;
    const target = editing;
    const deactivate = target.active && !values.active;
    const revokeAdmin = target.isPlatformAdmin && !values.isPlatformAdmin;
    if (deactivate || revokeAdmin) {
      confirm({
        title: `修改「${target.displayName}（${target.account}）」的权限？`,
        content: (
          <>
            {deactivate && <p>停用后，该账号无法登录或使用个人 Key。</p>}
            {revokeAdmin && (
              <p>撤销平台管理权限后，该账号无法访问平台管理页面。</p>
            )}
          </>
        ),
        okText: '确认修改',
        danger: true,
        onOk: () => save(target, values),
      });
    } else if (
      target.active !== values.active ||
      target.isPlatformAdmin !== values.isPlatformAdmin
    ) {
      void save(target, values);
    } else {
      setEditing(null);
    }
  }

  function assistReset(user: AdminUser) {
    if (!user.active || user.removedAt || pending) return;
    confirm({
      title: `协助重置「${user.displayName}（${user.account}）」的密码`,
      content: '请先核验本人身份，再通过安全渠道将一次性重置凭据交给本人。',
      okText: '已核验，生成凭据',
      cancelText: '取消',
      onOk: async () => {
        const receipt = await api(
          `/admin/users/${encodeURIComponent(user.id)}/password-reset`,
          { method: 'POST', body: { rowVersion: user.rowVersion } },
          resetReceiptSchema,
        );
        setReset({ user, ...receipt });
      },
    });
  }
  function remove(user: AdminUser) {
    const owner = currentIdentityOwner(),
      identity = identityContextEpoch();
    if (!owner || removalBusy.current || user.removedAt) return;
    confirm({
      title: `移除账号「${user.displayName}（${user.account}）」？`,
      content:
        '此账号将无法登录，现有会话、个人 Key 和重置凭据将失效。历史数据仍保留。',
      okText: '移除账号',
      cancelText: '取消',
      danger: true,
      onOk: async () => {
        if (
          removalBusy.current ||
          currentIdentityOwner() !== owner ||
          identityContextEpoch() !== identity
        )
          throw Error('当前身份已变化，请重新核对移除目标。');
        const intent = {
          ownerId: owner,
          userId: user.id,
          commandId: crypto.randomUUID(),
          rowVersion: user.rowVersion,
        };
        removalBusy.current = true;
        setPending(true);
        let submitted = false;
        try {
          retainAccountRemoval(intent);
          setRemovals(accountRemovalIntents(owner));
          submitted = true;
          const receipt = await api(
            `/admin/users/${encodeURIComponent(user.id)}`,
            {
              method: 'DELETE',
              body: {
                commandId: intent.commandId,
                rowVersion: intent.rowVersion,
              },
            },
            accountRemovalReceiptSchema,
          );
          if (
            receipt.commandId !== intent.commandId ||
            receipt.user.id !== user.id ||
            receipt.removedBy !== owner
          )
            throw Error('原移除回执目标不匹配，请保留原标识查询。');
          resolveAccountRemoval(intent);
          setRemovals(accountRemovalIntents(owner));
          if (
            currentIdentityOwner() === owner &&
            identityContextEpoch() === identity
          ) {
            await onRefresh();
            if (
              currentIdentityOwner() === owner &&
              identityContextEpoch() === identity
            )
              await load();
          }
        } catch (failure) {
          const rejected =
            failure instanceof ApiError && !isUncertainMutationError(failure);
          if (!submitted || rejected) resolveAccountRemoval(intent);
          if (
            currentIdentityOwner() === owner &&
            identityContextEpoch() === identity
          ) {
            try {
              setRemovals(accountRemovalIntents(owner));
            } catch {
              // The original storage error remains visible; no new request is sent.
            }
          }
          if (!submitted || rejected) throw failure;
        } finally {
          removalBusy.current = false;
          if (
            currentIdentityOwner() === owner &&
            identityContextEpoch() === identity
          )
            setPending(false);
        }
      },
    });
  }
  async function recoverRemoval(intent: AccountRemovalIntent) {
    const identity = identityContextEpoch();
    if (pending || currentIdentityOwner() !== intent.ownerId) return;
    setPending(true);
    try {
      const receipt = await api(
        `/admin/users/${encodeURIComponent(intent.userId)}/removal-receipts/${encodeURIComponent(intent.commandId)}`,
        {},
        accountRemovalReceiptSchema,
      );
      if (
        receipt.commandId !== intent.commandId ||
        receipt.user.id !== intent.userId ||
        receipt.removedBy !== intent.ownerId
      )
        throw Error('原移除回执不匹配，请保留记录核对。');
      resolveAccountRemoval(intent);
      if (
        currentIdentityOwner() === intent.ownerId &&
        identityContextEpoch() === identity
      ) {
        setRemovals(accountRemovalIntents(intent.ownerId));
        void message.success('已查回原移除回执，没有重复发送。');
        await load();
      }
    } catch (failure) {
      if (
        currentIdentityOwner() === intent.ownerId &&
        identityContextEpoch() === identity
      )
        setError(describeError(failure));
    } finally {
      if (
        currentIdentityOwner() === intent.ownerId &&
        identityContextEpoch() === identity
      )
        setPending(false);
    }
  }
  return (
    <Card
      className="night-directory"
      title={adminOnly ? '平台管理员' : '账号列表'}
    >
      {error && (
        <Alert
          type="error"
          title={error}
          showIcon
          className="section-alert"
          action={
            <Button loading={loading} onClick={() => void load()}>
              重新读取账号
            </Button>
          }
        />
      )}
      <div className="toolbar platform-user-filters">
        <Segmented
          value={adminOnly ? '管理员' : '全部账号'}
          options={['全部账号', '管理员']}
          aria-label="账号视图"
          onChange={(v) => {
            setPage(1);
            setUsers([]);
            setTotal(0);
            setAdminOnly(v === '管理员');
          }}
        />
        <Input
          className="list-search"
          placeholder="搜索姓名或账号"
          aria-label="搜索平台账号"
          allowClear
          value={search}
          maxLength={100}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Checkbox
          checked={!adminOnly && includeRemoved}
          disabled={adminOnly}
          onChange={(event) => {
            setPage(1);
            setIncludeRemoved(event.target.checked);
          }}
        >
          包含已移除账号
        </Checkbox>
      </div>
      {removals.map((intent) => (
        <Alert
          key={intent.commandId}
          className="section-alert"
          type="warning"
          showIcon
          title={humanText(`账号移除回执待核对：${intent.userId}`)}
          description="只查询原操作；暂未查到不代表原操作未发生。不会自动换标识再次移除。"
          action={
            <Button
              loading={pending}
              onClick={() => void recoverRemoval(intent)}
            >
              查询原移除回执
            </Button>
          }
        />
      ))}
      <Table<AdminUser>
        rowKey="id"
        dataSource={users}
        loading={loading}
        locale={{
          emptyText:
            loading || error ? (
              false
            ) : (
              <ResultListState
                state={query ? 'no-match' : 'empty'}
                size="compact"
                title={query ? '没有匹配的账号' : '暂无账号'}
              />
            ),
        }}
        pagination={
          total <= 10
            ? false
            : {
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100],
                showTotal: (count) => '共 ' + count + ' 个账号',
                onChange: (next, size) => {
                  setPage(size === pageSize ? next : 1);
                  setPageSize(size);
                },
              }
        }
        scroll={{ x: 665 }}
        tableLayout="fixed"
        columns={[
          {
            title: '姓名与账号',
            render: (_, u) => (
              <DirectoryAccount name={u.displayName} account={u.account} />
            ),
          },
          {
            title: '状态',
            width: 86,
            render: (_, user) => (
              <DirectoryAccountStatus
                active={user.active}
                removed={Boolean(user.removedAt)}
              />
            ),
          },
          {
            title: '管理身份',
            width: 110,
            render: (_, user) => (
              <ManagementIdentityTag admin={user.isPlatformAdmin}>
                {user.isPlatformAdmin ? '平台管理员' : '普通账号'}
              </ManagementIdentityTag>
            ),
          },
          {
            title: '操作',
            width: 264,
            render: (_, user) => (
              <Space className="platform-user-actions" size={3}>
                <Button
                  icon={<EditOutlined />}
                  type="text"
                  disabled={pending || Boolean(user.removedAt)}
                  onClick={() => {
                    form.setFieldsValue({
                      active: user.active,
                      isPlatformAdmin: user.isPlatformAdmin,
                    });
                    setEditing(user);
                  }}
                >
                  编辑
                </Button>
                <Button
                  icon={<KeyOutlined />}
                  type="text"
                  disabled={pending || !user.active || Boolean(user.removedAt)}
                  title={!user.active ? '仅有效账号可重置密码' : undefined}
                  onClick={() => assistReset(user)}
                >
                  协助重置
                </Button>
                <Button
                  icon={<DeleteOutlined />}
                  type="text"
                  danger
                  disabled={
                    pending ||
                    Boolean(user.removedAt) ||
                    removals.some((intent) => intent.userId === user.id)
                  }
                  onClick={() => remove(user)}
                >
                  移除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <EditorDrawer
        width={590}
        title={
          editing
            ? `编辑账号：${editing.displayName}（${editing.account}）`
            : '编辑账号'
        }
        open={editing !== null}
        onCancel={() => {
          setEditing(null);
          setEditError(undefined);
        }}
        onOk={() => form.submit()}
        okText="保存账号"
        cancelText="取消"
        confirmLoading={pending}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={submitEdit}
          onValuesChange={() => setEditError(undefined)}
        >
          {editError && <Alert type="error" title={editError} showIcon />}
          <Form.Item name="active" valuePropName="checked">
            <Checkbox disabled={pending}>账号有效</Checkbox>
          </Form.Item>
          <Form.Item name="isPlatformAdmin" valuePropName="checked">
            <Checkbox disabled={pending}>平台管理员</Checkbox>
          </Form.Item>
          <Form.Item noStyle shouldUpdate>
            {() =>
              editing &&
              ((editing.active && !form.getFieldValue('active')) ||
                (editing.isPlatformAdmin &&
                  !form.getFieldValue('isPlatformAdmin'))) ? (
                <Alert
                  type="warning"
                  showIcon
                  title="保存后生效"
                  description={
                    <>
                      {editing.active && !form.getFieldValue('active') && (
                        <p>停用后，该账号无法登录或使用个人 Key。</p>
                      )}
                      {editing.isPlatformAdmin &&
                        !form.getFieldValue('isPlatformAdmin') && (
                          <p>
                            撤销平台管理权限后，该账号无法访问平台管理页面。
                          </p>
                        )}
                    </>
                  }
                />
              ) : null
            }
          </Form.Item>
        </Form>
      </EditorDrawer>
      <Modal
        title="一次性密码重置凭据"
        open={reset !== undefined}
        onCancel={() => setReset(undefined)}
        footer={
          <Button type="primary" onClick={() => setReset(undefined)}>
            已安全交付
          </Button>
        }
        destroyOnHidden
      >
        <Alert
          type="warning"
          showIcon
          title="凭据仅在此显示。请通过安全渠道交付给经过核验的本人，不放入聊天、项目资料或日志。"
        />
        <Descriptions
          className="section-alert"
          column={1}
          size="small"
          items={[
            { key: 'user', label: '账号', children: reset?.user.account },
            {
              key: 'expiresAt',
              label: '到期时间',
              children: reset
                ? new Date(reset.expiresAt).toLocaleString('zh-CN')
                : '',
            },
          ]}
        />
        <Input.Password
          className="one-time-value"
          readOnly
          value={reset?.resetCode ?? ''}
          aria-label="一次性重置凭据"
          autoComplete="off"
        />
        <Button
          icon={<CopyOutlined />}
          onClick={() => {
            if (reset)
              void navigator.clipboard
                .writeText(reset.resetCode)
                .then(() => message.success('已复制，请安全交付本人'))
                .catch(() => message.error('无法访问剪贴板，请手动复制'));
          }}
        >
          复制凭据
        </Button>
      </Modal>
    </Card>
  );
}
