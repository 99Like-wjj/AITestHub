import { routeLocation } from './business-numbers';
import { SkillGuidanceSettings } from './test-configuration';
import { EditorDrawer } from './editor-drawer';

import { useEffect, useState } from 'react';
import {
  Alert,
  App,
  Avatar,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Segmented,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  UserOutlined,
  LockOutlined,
  SkinOutlined,
  MessageOutlined,
  BookOutlined,
  CalendarOutlined,
  BarChartOutlined,
  InboxOutlined,
  FolderOutlined,
  RobotOutlined,
  KeyOutlined,
  ApiOutlined,
  LinkOutlined,
  CopyOutlined,
  DeleteOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { api, describeError, isUncertainMutationError } from './api';
import { useConfirmation } from './confirmation';
import { QueryPagination } from './result-list';
import { usePersonalList } from './use-personal-list';
import { uiLayers } from './ui-layers';
import { registerNavigationBlocker } from './navigation-guard';
import { passwordRules } from './auth';
import { AvailableModelList } from './model-settings';
import { ExternalMcpPersonalKeys } from './external-mcp-settings';
import type { PersonalKey, Project, ThemeMode, User } from './types';
import {
  ArchivedConversationsPanel,
  AiPreferencePanel,
  PersonalResourcesPanel,
} from './personal-content';
import { PersonalUsagePanel } from './usage';
import {
  keysListSchema,
  capabilitySchema,
  personalKeyStateFilterSchema,
  type Capability,
  personalKeyCreatedSchema,
} from '../../../packages/contracts/src/identity';
import './personal-settings-page.css';
import { AgentMemoryPanel } from './agent-memory';
import { AgentSchedules } from './agent-schedules';

const settingIcons: Record<string, React.ReactNode> = {
  profile: <UserOutlined />,
  security: <LockOutlined />,
  appearance: <SkinOutlined />,
  'chat-defaults': <MessageOutlined />,
  memory: <BookOutlined />,
  'agent-schedules': <CalendarOutlined />,
  usage: <BarChartOutlined />,
  archive: <InboxOutlined />,
  resources: <FolderOutlined />,
  models: <RobotOutlined />,
  keys: <KeyOutlined />,
  mcp: <ApiOutlined />,
  'external-keys': <LinkOutlined />,
};
type KeyForm = {
  name: string;
  privateData?: boolean;
  projectManagement?: boolean;
  platformManagement?: boolean;
};
const protectedKeyScopes: Capability[] = [
  'personal.data',
  'project.members.manage',
  'platform.manage',
  'personal-key.manage',
];

function KeySettings({ user }: { user: User }) {
  const { message } = App.useApp();
  const confirm = useConfirmation();
  const list = usePersonalList<
    (typeof personalKeyStateFilterSchema.options)[number],
    ReturnType<typeof keysListSchema.parse>
  >('/me/keys', keysListSchema, 'all');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [revokedKey, setRevokedKey] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [rawKey, setRawKey] = useState<string>();
  const [form] = Form.useForm<KeyForm>();

  async function create(values: KeyForm) {
    setPending(true);
    setError(undefined);
    setRevokedKey(undefined);
    try {
      const result = await api(
        '/me/keys',
        {
          method: 'POST',
          body: {
            name: values.name,
            allowedCapabilities: [
              ...capabilitySchema.options.filter(
                (scope) => !protectedKeyScopes.includes(scope),
              ),
              ...(values.privateData ? ['personal.data'] : []),
              ...(values.projectManagement ? ['project.members.manage'] : []),
              ...(values.platformManagement && user.isPlatformAdmin
                ? ['platform.manage']
                : []),
            ],
          },
        },
        personalKeyCreatedSchema,
      );
      setCreating(false);
      setRawKey(result.rawKey);
      list.setState(list.state === 'revoked' ? 'all' : list.state);
      form.resetFields();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(false);
    }
  }

  function revoke(key: PersonalKey) {
    setError(undefined);
    setRevokedKey(undefined);
    confirm({
      title: `撤销「${key.name}」？`,
      content: '使用此 Key 的 MCP 和文件请求将停止。',
      okText: '撤销 Key',
      danger: true,
      onOk: async () => {
        try {
          await api(`/me/keys/${encodeURIComponent(key.id)}`, {
            method: 'DELETE',
          });
          if (list.state === 'active') setRevokedKey(key.name);
        } catch (failure) {
          if (!isUncertainMutationError(failure)) throw failure;
          setError('暂未确认撤销结果。请查看列表中的 Key 状态。');
        }
        list.refresh();
      },
    });
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary">
        个人 Key 用于以当前账号身份连接官方 MCP。
      </Typography.Paragraph>
      {!creating && error && <Alert type="error" title={error} showIcon />}
      {list.error && (
        <Alert
          type="error"
          title={list.error}
          showIcon
          action={<Button onClick={list.refresh}>重新读取</Button>}
        />
      )}
      <EditorDrawer
        title="创建个人 Key"
        open={creating}
        confirmLoading={pending}
        destroyOnHidden
        width={540}
        onCancel={() => {
          const close = () => {
            setCreating(false);
            form.resetFields();
            setError(undefined);
          };
          if (form.isFieldsTouched())
            confirm({
              title: '放弃未保存的修改？',
              content: 'Key 名称和范围将清空。',
              okText: '放弃',
              cancelText: '继续编辑',
              onOk: close,
            });
          else close();
        }}
        onOk={() => form.submit()}
        okText="创建 Key"
      >
        {error && <Alert type="error" title={error} showIcon />}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values: KeyForm) => void create(values)}
        >
          <Form.Item
            name="name"
            label="Key 名称"
            rules={[
              {
                required: true,
                whitespace: true,
                max: 80,
                message: '请输入名称（不超过 80 字符）',
              },
            ]}
          >
            <Input maxLength={80} disabled={pending} />
          </Form.Item>
          <Form.Item name="privateData" valuePropName="checked">
            <Checkbox disabled={pending}>本人工作台</Checkbox>
          </Form.Item>
          <Form.Item name="projectManagement" valuePropName="checked">
            <Checkbox disabled={pending}>项目管理提案</Checkbox>
          </Form.Item>
          {user.isPlatformAdmin && (
            <Form.Item name="platformManagement" valuePropName="checked">
              <Checkbox disabled={pending}>平台管理提案</Checkbox>
            </Form.Item>
          )}
        </Form>
      </EditorDrawer>
      <div className="between wrap">
        <Segmented<'all' | 'active' | 'revoked'>
          aria-label="Key 状态"
          value={list.state}
          options={[
            { label: '全部状态', value: 'all' },
            { label: '有效', value: 'active' },
            { label: '已撤销', value: 'revoked' },
          ]}
          onChange={(value) => {
            setRevokedKey(undefined);
            list.setState(value);
          }}
        />
        <Button
          type="primary"
          aria-label="创建 Key"
          icon={<PlusOutlined aria-hidden />}
          onClick={() => {
            setError(undefined);
            setCreating(true);
          }}
        >
          创建 Key
        </Button>
      </div>
      {revokedKey && (
        <Typography.Text type="secondary" role="status">
          {revokedKey} · 已撤销
        </Typography.Text>
      )}
      <Table<PersonalKey>
        size="small"
        rowKey="id"
        dataSource={list.result?.keys ?? []}
        loading={list.loading}
        pagination={false}
        scroll={{ x: 540 }}
        columns={[
          { title: '名称', dataIndex: 'name' },
          {
            title: '标识',
            dataIndex: 'prefix',
            render: (value: string) => (
              <Typography.Text code>{value}…</Typography.Text>
            ),
          },
          {
            title: '状态',
            render: (_, key) =>
              key.revokedAt ? <Tag>已撤销</Tag> : <Tag color="green">有效</Tag>,
          },
          {
            title: '创建时间',
            dataIndex: 'createdAt',
            render: (value: string) => new Date(value).toLocaleString('zh-CN'),
          },
          {
            title: '操作',
            render: (_, key) => (
              <Button
                type="text"
                danger
                icon={<DeleteOutlined />}
                disabled={key.revokedAt !== null}
                onClick={() => revoke(key)}
              >
                撤销
              </Button>
            ),
          },
        ]}
      />
      <QueryPagination
        page={list.page}
        pageSize={list.pageSize}
        total={list.total}
        unit="个 Key"
        onChange={list.setPage}
      />
      <Modal
        title="保存此 Key"
        zIndex={uiLayers.nestedDialog}
        open={rawKey !== undefined}
        onCancel={() => setRawKey(undefined)}
        footer={
          <Button type="primary" onClick={() => setRawKey(undefined)}>
            已安全保存
          </Button>
        }
        destroyOnHidden
      >
        <Alert
          type="warning"
          showIcon
          title="关闭后无法再次查看完整 Key。请勿粘贴到聊天、项目文件或日志。"
        />
        <Input.Password
          className="one-time-value"
          readOnly
          value={rawKey ?? ''}
          aria-label="新建的个人 Key"
          autoComplete="off"
        />
        <Button
          icon={<CopyOutlined aria-hidden />}
          onClick={() => {
            if (rawKey)
              void navigator.clipboard
                .writeText(rawKey)
                .then(() => message.success('已复制，请仅粘贴至本地安全配置'))
                .catch(() => message.error('无法访问剪贴板，请手动复制'));
          }}
        >
          复制 Key
        </Button>
      </Modal>
    </Space>
  );
}

export function PersonalSettings({
  initialTab,
  onTabChange,
  user,
  onClose,
  onRefresh,
  onPasswordChanged,
  onLogout,
  projects,
}: {
  initialTab?: string;
  onTabChange: (tab: string) => void;
  user: User;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onPasswordChanged: () => void;
  onLogout: () => Promise<void>;
  projects: Project[];
}) {
  const confirm = useConfirmation();
  const { message } = App.useApp();
  const tabOrder = [
    'profile',
    'security',
    'appearance',
    'chat-defaults',
    'memory',
    'agent-schedules',
    'usage',
    'archive',
    'resources',
    'models',
    'keys',
    'mcp',
    'external-keys',
  ];
  const [compactMenu, setCompactMenu] = useState(
    () => window.matchMedia('(max-width: 700px)').matches,
  );
  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)');
    const changed = () => setCompactMenu(media.matches);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  const [activeTab, setActiveTab] = useState(initialTab ?? 'profile');
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [profileForm] = Form.useForm<{ displayName: string }>();
  const [passwordForm] = Form.useForm<{
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }>();
  const displayName = Form.useWatch('displayName', {
    form: profileForm,
    preserve: true,
  });
  const currentPassword = Form.useWatch('currentPassword', {
    form: passwordForm,
    preserve: true,
  });
  const newPassword = Form.useWatch('newPassword', {
    form: passwordForm,
    preserve: true,
  });
  const confirmPassword = Form.useWatch('confirmPassword', {
    form: passwordForm,
    preserve: true,
  });
  const dirty =
    (displayName !== undefined && displayName !== user.displayName) ||
    Boolean(currentPassword || newPassword || confirmPassword);

  useEffect(() => {
    profileForm.setFieldsValue({ displayName: user.displayName });
    setError(undefined);
  }, [user.displayName, profileForm]);
  useEffect(() => {
    if (!pending && !dirty) return;
    const unregister = registerNavigationBlocker((proceed) => {
      if (pending) return;
      confirm({
        title: '放弃未保存的修改？',
        content: '姓名或密码尚未保存，离开后需要重新填写。',
        okText: '放弃并离开',
        cancelText: '继续编辑',
        zIndex: uiLayers.confirmation,
        onOk: proceed,
      });
    });
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    if (dirty) window.addEventListener('beforeunload', warn);
    return () => {
      unregister();
      window.removeEventListener('beforeunload', warn);
    };
  }, [pending, dirty, confirm]);

  async function updateProfile(body: {
    displayName?: string;
    theme?: ThemeMode;
  }) {
    setPending(true);
    setError(undefined);
    try {
      await api('/me', {
        method: 'PUT',
        body: {
          displayName: user.displayName,
          theme: user.theme,
          ...body,
          rowVersion: user.rowVersion,
        },
      });
      await onRefresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(false);
    }
  }

  async function updatePassword(values: {
    currentPassword: string;
    newPassword: string;
  }) {
    setPending(true);
    setError(undefined);
    try {
      await api('/me/password', {
        method: 'POST',
        body: {
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        },
      });
      passwordForm.resetFields();
      onPasswordChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="personal-settings-page"
      aria-labelledby="personal-settings-title"
    >
      <header className="personal-settings-page-header">
        <h1 id="personal-settings-title">个人设置</h1>
        <Button
          type="text"
          className="personal-settings-close"
          icon={<ArrowLeftOutlined />}
          aria-label="关闭个人设置，返回 AI 工作台"
          title="返回 AI 工作台"
          disabled={pending}
          onClick={onClose}
        >
          返回 AI 工作台
        </Button>
      </header>
      {error && (
        <Alert
          className="personal-settings-page-error section-alert"
          type="error"
          title={error}
          showIcon
        />
      )}
      <Tabs
        className="personal-settings-tabs personal-settings-page-body"
        tabPlacement={compactMenu ? 'top' : 'start'}
        activeKey={activeTab}
        onChange={(tab) => {
          setActiveTab(tab);
          onTabChange(tab);
        }}
        tabBarExtraContent={
          compactMenu
            ? null
            : {
                left: (
                  <div className="preference-owner">
                    <Avatar>{Array.from(user.displayName).at(-1)}</Avatar>
                    <div>
                      <b title={user.displayName}>{user.displayName}</b>
                      <small title={user.account}>{user.account}</small>
                    </div>
                  </div>
                ),
              }
        }
        destroyOnHidden
        items={[
          {
            key: 'agent-schedules',
            label: '提醒与定时任务',
            children: <AgentSchedules />,
          },
          { key: 'memory', label: '个人记忆', children: <AgentMemoryPanel /> },
          {
            key: 'profile',
            label: '基本资料',
            children: (
              <>
                <div className="row mb">
                  <Avatar size={42}>{user.displayName.slice(0, 2)}</Avatar>
                  <div>
                    <h2>{user.displayName}</h2>
                    <p className="caption">{user.account}</p>
                  </div>
                </div>
                <Form
                  form={profileForm}
                  layout="vertical"
                  onFinish={(values: { displayName: string }) =>
                    void updateProfile(values)
                  }
                >
                  <div className="formgrid">
                    <Form.Item label="账号（登录标识）">
                      <Input value={user.account} readOnly />
                    </Form.Item>
                    <Form.Item
                      name="displayName"
                      label="姓名"
                      rules={[
                        {
                          required: true,
                          whitespace: true,
                          max: 50,
                          message: '请输入 1–50 个字符的姓名',
                        },
                      ]}
                    >
                      <Input maxLength={50} disabled={pending} />
                    </Form.Item>
                  </div>
                  <p className="caption mb">姓名显示在协作名单中。</p>
                  <Button
                    htmlType="submit"
                    type="primary"
                    loading={pending}
                    disabled={
                      displayName === undefined ||
                      displayName.trim() === user.displayName
                    }
                  >
                    保存资料
                  </Button>
                  <Button
                    className="personal-logout"
                    disabled={pending}
                    onClick={() => {
                      setPending(true);
                      void onLogout().catch((error) => {
                        setError(describeError(error));
                        setPending(false);
                      });
                    }}
                  >
                    退出登录
                  </Button>
                </Form>
              </>
            ),
          },
          {
            key: 'appearance',
            label: '外观与偏好',
            children: (
              <div className="theme-choices">
                <Segmented<ThemeMode>
                  className="appearance-switch"
                  value={user.theme}
                  disabled={pending}
                  options={[
                    ...(['light', 'dark', 'system'] as const).map((key) => ({
                      value: key,
                      label: (
                        <span className="appearance-choice">
                          <span
                            aria-hidden
                            className={'appearance-mock ' + key}
                          >
                            <i />
                            <b />
                            <em />
                          </span>
                          {
                            { light: '浅色', dark: '深色', system: '跟随系统' }[
                              key
                            ]
                          }
                        </span>
                      ),
                    })),
                  ]}
                  onChange={(theme) => void updateProfile({ theme })}
                />
              </div>
            ),
          },
          {
            key: 'chat-defaults',
            label: '新聊天默认归属',
            children: <AiPreferencePanel />,
          },
          {
            key: 'security',
            label: '账号安全',
            children: (
              <>
                <Typography.Paragraph type="secondary">
                  修改密码后现有浏览器会话失效，请重新登录。个人 MCP Key
                  可在独立页签管理。
                </Typography.Paragraph>
                <Form
                  form={passwordForm}
                  layout="vertical"
                  onFinish={(values: {
                    currentPassword: string;
                    newPassword: string;
                  }) => void updatePassword(values)}
                >
                  <Form.Item
                    name="currentPassword"
                    label="当前密码"
                    rules={[{ required: true, message: '请输入当前密码' }]}
                  >
                    <Input.Password
                      autoComplete="current-password"
                      disabled={pending}
                    />
                  </Form.Item>
                  <Form.Item
                    name="newPassword"
                    label="新密码"
                    rules={passwordRules}
                  >
                    <Input.Password
                      autoComplete="new-password"
                      maxLength={128}
                      disabled={pending}
                    />
                  </Form.Item>
                  <Form.Item
                    name="confirmPassword"
                    label="确认新密码"
                    dependencies={['newPassword']}
                    rules={[
                      { required: true, message: '请再次输入新密码' },
                      ({ getFieldValue }) => ({
                        validator(_, value: unknown) {
                          return !value ||
                            value === getFieldValue('newPassword')
                            ? Promise.resolve()
                            : Promise.reject(new Error('两次密码不一致'));
                        },
                      }),
                    ]}
                  >
                    <Input.Password
                      autoComplete="new-password"
                      disabled={pending}
                    />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" loading={pending}>
                    修改密码
                  </Button>
                </Form>
              </>
            ),
          },
          {
            key: 'models',
            label: '可用模型',
            children: <AvailableModelList />,
          },
          {
            key: 'keys',
            label: '个人 Key',
            children: (
              <>
                <KeySettings user={user} />
              </>
            ),
          },
          {
            key: 'mcp',
            label: '官方 MCP 与 Skill',
            children: (
              <>
                <div className="between wrap">
                  <strong>服务地址</strong>
                  <Button
                    onClick={() => {
                      setActiveTab('keys');
                      onTabChange('keys');
                    }}
                  >
                    管理个人 Key
                  </Button>
                </div>
                <p className="caption">
                  Streamable HTTP · 使用个人 Key 进行 Bearer 鉴权。
                </p>
                <div className="mcp-copy">
                  <code>{window.location.origin}/mcp</code>
                  <Button
                    icon={<CopyOutlined aria-hidden />}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          window.location.origin + '/mcp',
                        );
                        message.success('已复制服务地址');
                      } catch {
                        message.error('无法访问剪贴板，请手动复制地址');
                      }
                    }}
                  >
                    复制地址
                  </Button>
                </div>
                <SkillGuidanceSettings ownerId={user.id} />
              </>
            ),
          },
          {
            key: 'external-keys',
            label: '外部 MCP Key',
            children: (
              <>
                <ExternalMcpPersonalKeys />
                <Button
                  className="mt"
                  onClick={() => {
                    onClose();
                    routeLocation.hash = 'external-mcp';
                  }}
                >
                  查看本人外部工具调用
                </Button>
              </>
            ),
          },
          {
            key: 'usage',
            label: '个人 AI 用量',
            children: <PersonalUsagePanel />,
          },
          {
            key: 'archive',
            label: '归档聊天',
            children: <ArchivedConversationsPanel />,
          },
          {
            key: 'resources',
            label: '资源管理',
            children: <PersonalResourcesPanel projects={projects} />,
          },
        ]
          .map((item) => ({
            ...item,
            icon: <span aria-hidden>{settingIcons[item.key]}</span>,
            children: (
              <div className="preference-section">
                {!['chat-defaults', 'models'].includes(item.key) && (
                  <h2 className="preference-heading">{item.label}</h2>
                )}
                {item.children}
              </div>
            ),
          }))
          .sort(
            (left, right) =>
              tabOrder.indexOf(left.key) - tabOrder.indexOf(right.key),
          )}
      />
    </section>
  );
}
