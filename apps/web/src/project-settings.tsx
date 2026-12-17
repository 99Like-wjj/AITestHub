import { businessOptionLabel, businessNumber } from './business-numbers';
import { nightTablePagination } from './table-pagination';
import { DirectoryAccount, DirectoryAccountStatus } from './directory-account';
import { EditorDrawer } from './editor-drawer';
import './night-project-members.css';
import { ManagementIdentityTag } from './management-identity-tag';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Dropdown,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  EllipsisOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  adminProjectListSchema,
  membersListSchema,
  memberCandidatesSchema,
  projectDeletionPreviewSchema,
  projectSchema,
  userSummarySchema,
  type Project,
} from '../../../packages/contracts/src/identity';
import { api, describeError, isUncertainMutationError } from './api';
import { useConfirmation } from './confirmation';
import { roleLabels, roleOptions } from './types';
import type { ProjectMember, Role } from './types';
import { uiLayers } from './ui-layers';
import { AppIcon } from './app-icon';
import { noAvailableProjects } from './project-availability';
import { ResultListState } from './result-list';
import { CommandDialog, useBusinessCommand } from './business-command';

const userSearchSchema = z.object({ users: z.array(userSummarySchema) });
type DirectoryProject = z.infer<
  typeof adminProjectListSchema
>['projects'][number];
type MemberCandidate = z.infer<typeof memberCandidatesSchema>['users'][number];

function UserPicker({
  projectId,
  onCandidate,
  id,
  value,
  onChange,
  multiple = false,
  disabled = false,
}: {
  projectId?: string;
  onCandidate?: (candidate: MemberCandidate | null) => void;
  id?: string;
  value?: string | string[];
  onChange?: (value: string | string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<{ value: string; label: string }[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [candidates, setCandidates] = useState<MemberCandidate[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void (
        projectId
          ? api(
              `/projects/${projectId}/member-candidates?search=${encodeURIComponent(search)}`,
              { signal: controller.signal },
              memberCandidatesSchema,
            )
          : api(
              `/users?search=${encodeURIComponent(search)}`,
              { signal: controller.signal },
              userSearchSchema,
            ).then((result) => ({
              users: result.users.map((user) => ({
                ...user,
                membership: null,
              })),
            }))
      )
        .then(({ users }) => {
          if (!controller.signal.aborted) {
            setCandidates(users);
            setOptions(
              users
                .filter((user) => user.active)
                .map((user) => ({
                  value: user.id,
                  label: `${user.displayName}（${user.account}）${user.membership?.active ? ' · 已为成员' : user.membership ? ' · 可重新添加' : ''}`,
                  disabled: Boolean(projectId && user.membership?.active),
                })),
            );
            setError(undefined);
          }
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setError(describeError(err));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, projectId]);
  return (
    <>
      <Select
        labelRender={businessOptionLabel}
        {...(id === undefined ? {} : { id })}
        aria-label="搜索注册账号"
        {...(multiple ? { mode: 'multiple' as const } : {})}
        {...(value === undefined ? {} : { value })}
        onChange={(next: string | string[]) => {
          onChange?.(next);
          if (typeof next === 'string')
            onCandidate?.(
              candidates.find((candidate) => candidate.id === next) ?? null,
            );
        }}
        disabled={disabled}
        showSearch
        filterOption={false}
        onSearch={setSearch}
        loading={loading}
        options={options}
        placeholder="搜索姓名或账号"
        notFoundContent={loading ? '加载中…' : '没有可选择的有效账号'}
        style={{ minWidth: 260, width: '100%' }}
      />
      {error && (
        <Typography.Text type="danger" role="alert">
          {error}
        </Typography.Text>
      )}
    </>
  );
}

function MemberEditor({
  project,
  member,
  open,
  onClose,
  onSaved,
}: {
  project: Project;
  member: ProjectMember | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form] = Form.useForm<{
    userId: string;
    isAdmin: boolean;
    roles: Role[];
  }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [candidate, setCandidate] = useState<MemberCandidate | null>(null);
  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue(
        member
          ? {
              userId: member.userId,
              isAdmin: member.isAdmin,
              roles: member.roles,
            }
          : { isAdmin: false, roles: [] },
      );
      setError(undefined);
      setCandidate(null);
    }
  }, [open, member, form]);
  async function save(values: {
    userId: string;
    isAdmin: boolean;
    roles: Role[];
  }) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      if (
        !member &&
        (!candidate ||
          candidate.id !== values.userId ||
          candidate.membership?.active)
      )
        throw new Error('请重新搜索并选择当前可添加的成员候选，再保存。');
      await api(
        `/projects/${encodeURIComponent(project.id)}/members/${encodeURIComponent(member?.userId ?? values.userId)}`,
        {
          method: 'PUT',
          body: {
            isAdmin: values.isAdmin,
            roles: values.roles,
            rowVersion:
              member?.rowVersion ?? candidate?.membership?.rowVersion ?? 0,
          },
        },
      );
      await onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <EditorDrawer
      rootClassName="project-editor"
      width={590}
      title={member ? `编辑成员：${member.displayName}` : '添加项目成员'}
      open={open}
      onCancel={() => {
        if (!pending) onClose();
      }}
      onOk={() => form.submit()}
      okText="保存成员"
      cancelText="取消"
      confirmLoading={pending}
      closable={!pending}
      keyboard={!pending}
      maskClosable={!pending}
      cancelButtonProps={{ disabled: pending }}
      zIndex={uiLayers.nestedDialog}
      destroyOnHidden
    >
      {error && (
        <Alert type="error" showIcon title={error} className="section-alert" />
      )}
      <p className="project-member-target">
        目标项目 <strong>{project.name}</strong>
        {member && <span>账号 {member.account}</span>}
      </p>
      <Typography.Paragraph type="secondary">
        项目管理员管理成员与配置。测试审批、计划和执行组织须另有测试角色。
      </Typography.Paragraph>
      <Form
        form={form}
        layout="vertical"
        onFinish={(values: {
          userId: string;
          isAdmin: boolean;
          roles: Role[];
        }) => void save(values)}
      >
        {!member && (
          <Form.Item
            name="userId"
            label="注册账号"
            rules={[{ required: true, message: '请选择有效账号' }]}
          >
            <UserPicker
              projectId={project.id}
              onCandidate={setCandidate}
              disabled={pending}
            />
          </Form.Item>
        )}
        <Form.Item name="isAdmin" valuePropName="checked">
          <Checkbox disabled={pending}>项目管理员</Checkbox>
        </Form.Item>
        <Form.Item name="roles" label="业务角色">
          <Checkbox.Group disabled={pending} options={roleOptions} />
        </Form.Item>
      </Form>
    </EditorDrawer>
  );
}

export function ProjectSettings({
  project,
  canManage,
  onMembershipChanged,
  onCloseDialog,
}: {
  project: Project;
  canManage: boolean;
  onMembershipChanged: () => Promise<void>;
  onCloseDialog?: () => void;
}) {
  const confirm = useConfirmation();
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<ProjectMember | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [removalNotice, setRemovalNotice] = useState<string>();

  async function load(signal?: AbortSignal, afterWrite = false) {
    setLoading(true);
    try {
      const result = await api(
        `/projects/${encodeURIComponent(project.id)}/members`,
        signal ? { signal } : {},
        membersListSchema,
      );
      if (!signal?.aborted) {
        setMembers(result.members);
        setError(undefined);
        setRemovalNotice(undefined);
        return true;
      }
    } catch (err) {
      if (!signal?.aborted && !afterWrite) {
        setMembers([]);
        setError(describeError(err));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
    return false;
  }
  useEffect(() => {
    const controller = new AbortController();
    setMembers([]);
    setMemberSearch('');
    setEditorOpen(false);
    setRemovalNotice(undefined);
    void load(controller.signal);
    return () => controller.abort();
  }, [project.id]);

  async function saved() {
    await onMembershipChanged();
    await load();
  }
  function remove(member: ProjectMember) {
    if (removalNotice) return;
    const projectId = project.id;
    const opened = confirm({
      title: `移除「${member.displayName}（${member.account}）」？`,
      content: `该成员将失去「${project.name}」的成员角色和需求参与权限。历史记录保留。`,
      okText: '移除成员',
      cancelText: '取消',
      danger: true,
      zIndex: uiLayers.confirmation,
      afterClose: () => setConfirmingRemoval(false),
      onOk: async () => {
        try {
          await api(
            `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(member.userId)}?rowVersion=${member.rowVersion}`,
            { method: 'DELETE' },
          );
        } catch (err) {
          if (!isUncertainMutationError(err)) throw err;
          setRemovalNotice('成员移除结果待核对。');
          return;
        }
        setMembers((current) =>
          current.filter((known) => known.userId !== member.userId),
        );
        try {
          await onMembershipChanged();
          if (await load(undefined, true)) return;
        } catch {
          // The removal receipt is already known; only the follow-up read failed.
        }
        setRemovalNotice('成员已移除，名单暂未刷新。');
      },
    });
    if (opened) setConfirmingRemoval(true);
  }

  const addMember = canManage && (
    <Button
      icon={<PlusOutlined />}
      type="primary"
      onClick={() => {
        setEditing(null);
        setEditorOpen(true);
      }}
    >
      添加成员
    </Button>
  );
  const keyword = memberSearch.trim().toLocaleLowerCase();
  const matching = members.filter(
    (member) =>
      member.displayName.toLocaleLowerCase().includes(keyword) ||
      member.account.toLocaleLowerCase().includes(keyword),
  );
  const content = (
    <>
      <div className="project-member-tools">
        <Input
          prefix={<SearchOutlined />}
          aria-label="搜索成员姓名或账号"
          placeholder="搜索成员姓名或账号"
          allowClear
          value={memberSearch}
          onChange={(event) => setMemberSearch(event.target.value)}
        />
        {addMember}
      </div>
      {error && (
        <Alert
          type="error"
          title={error}
          showIcon
          className="section-alert"
          action={
            <Button loading={loading} onClick={() => void load()}>
              重新读取成员
            </Button>
          }
        />
      )}
      {removalNotice && (
        <Alert
          type="warning"
          showIcon
          className="section-alert"
          title={removalNotice}
          action={
            <Button
              loading={loading}
              onClick={() => void load(undefined, true)}
            >
              刷新成员名单
            </Button>
          }
        />
      )}
      {!error && (
        <Table<ProjectMember>
          key={keyword}
          className="project-member-list"
          size="small"
          tableLayout="fixed"
          rowKey="userId"
          dataSource={matching}
          loading={loading}
          pagination={nightTablePagination(matching.length)}
          locale={{
            emptyText: keyword ? '没有匹配的项目成员' : '暂无项目成员',
          }}
          columns={[
            {
              title: '成员',
              width: '30%',
              render: (_, member) => (
                <DirectoryAccount
                  name={member.displayName}
                  account={member.account}
                />
              ),
            },
            {
              title: '账号状态',
              width: '16%',
              render: (_, member) => (
                <DirectoryAccountStatus active={member.active} />
              ),
            },
            {
              title: '管理身份',
              width: '19%',
              render: (_, member) => (
                <ManagementIdentityTag admin={member.isAdmin}>
                  {member.isAdmin ? '项目管理员' : '普通成员'}
                </ManagementIdentityTag>
              ),
            },
            {
              title: '业务角色',
              render: (_, member) =>
                member.roles.length ? (
                  member.roles.map((role) => (
                    <Tag key={role}>{roleLabels[role]}</Tag>
                  ))
                ) : (
                  <Tag>未授予</Tag>
                ),
            },
            ...(canManage
              ? [
                  {
                    title: '操作',
                    key: 'actions',
                    width: 94,
                    render: (_: unknown, member: ProjectMember) => (
                      <Space size={2}>
                        <Button
                          type="link"
                          size="small"
                          onClick={() => {
                            setEditing(member);
                            setEditorOpen(true);
                          }}
                        >
                          编辑
                        </Button>
                        <Button
                          type="link"
                          size="small"
                          danger
                          disabled={loading || Boolean(removalNotice)}
                          onClick={() => remove(member)}
                        >
                          移除
                        </Button>
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      <p className="caption mt">
        项目管理权限与业务角色分别授予。审批、计划和执行组织需要测试角色。
      </p>
      {canManage && (
        <MemberEditor
          project={project}
          member={editing}
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          onSaved={saved}
        />
      )}
    </>
  );

  if (onCloseDialog) {
    const hasNestedDialog = editorOpen || confirmingRemoval;
    return (
      <EditorDrawer
        open
        title={`项目成员 · ${project.name}`}
        width={850}
        zIndex={uiLayers.dialog}
        closable={!hasNestedDialog}
        keyboard={!hasNestedDialog}
        maskClosable={!hasNestedDialog}
        onCancel={() => {
          if (!hasNestedDialog) onCloseDialog();
        }}
        footer={
          <Button disabled={hasNestedDialog} onClick={onCloseDialog}>
            关闭
          </Button>
        }
      >
        {content}
      </EditorDrawer>
    );
  }

  return <Card title="项目成员">{content}</Card>;
}

const createdProjectSchema = z.object({ project: projectSchema });
const updatedProjectSchema = z.object({ project: projectSchema });
const deletedProjectSchema = z.object({
  projectId: z.uuid(),
  deletedAt: z.iso.datetime(),
  historyRetained: z.literal(true),
});

export function CreateProjectDialog({
  open,
  onClose,
  onCreated,
  onRefresh,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (project: Project) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [form] = Form.useForm<{ name: string; administratorIds: string[] }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<Project>();
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);

  function reset() {
    form.resetFields();
    setError(undefined);
    setCreated(undefined);
    setUncertain(false);
  }

  async function finish(values?: { name: string; administratorIds: string[] }) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    let receipt = created;
    try {
      if (uncertain) {
        await onRefresh();
        // The existing endpoint has no idempotency key. Inspect the refreshed list
        // before submitting a separate creation when the original result is unknown.
      } else {
        if (!receipt && values) {
          const result = await api(
            '/projects',
            { method: 'POST', body: values },
            createdProjectSchema,
          );
          receipt = result.project;
          setCreated(receipt);
        }
        if (receipt) await onCreated(receipt);
      }
      onClose();
    } catch (failure) {
      if (receipt) {
        setError('项目已创建，暂时无法读取最新项目。');
      } else if (uncertain || isUncertainMutationError(failure)) {
        setUncertain(true);
        setError('暂时无法确认创建结果。请重新读取项目，核对后再提交。');
      } else {
        setError(describeError(failure));
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <EditorDrawer
      width={590}
      title="创建项目"
      open={open}
      onCancel={() => {
        if (!busy.current) onClose();
      }}
      onOk={() => (created || uncertain ? void finish() : form.submit())}
      afterClose={reset}
      okText={created || uncertain ? '重新读取项目' : '创建项目'}
      closable={!pending}
      keyboard={!pending}
      maskClosable={!pending}
      cancelText="取消"
      confirmLoading={pending}
      destroyOnHidden
    >
      {error && (
        <Alert type="error" showIcon title={error} className="section-alert" />
      )}
      <Form
        form={form}
        layout="vertical"
        disabled={pending || Boolean(created) || uncertain}
        onFinish={(values: { name: string; administratorIds: string[] }) =>
          void finish(values)
        }
      >
        <Form.Item
          name="name"
          label="项目名称"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 200,
              message: '请输入项目名称（不超过 200 字符）',
            },
          ]}
        >
          <Input autoFocus maxLength={200} />
        </Form.Item>
        <Form.Item
          name="administratorIds"
          label="项目管理员"
          rules={[
            {
              required: true,
              type: 'array',
              min: 1,
              message: '至少指定一名有效项目管理员',
            },
          ]}
        >
          <UserPicker
            multiple
            disabled={pending || Boolean(created) || uncertain}
          />
        </Form.Item>
      </Form>
      <Typography.Paragraph type="secondary">
        被指定账号同时成为项目成员；业务角色在成员管理中另行设置。
      </Typography.Paragraph>
    </EditorDrawer>
  );
}

function RenameProjectDialog({
  project,
  open,
  onClose,
  onSaved,
}: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onSaved: (project: Project) => Promise<void>;
}) {
  const [form] = Form.useForm<{ name: string }>();
  const [dirty, setDirty] = useState(false);
  const command = useBusinessCommand(
    open ? `project-rename:${project.id}` : null,
  );
  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({ name: project.name });
    setDirty(false);
  }, [form, open, project.name]);
  async function save() {
    const values = await form.validateFields();
    const result = await command.run((commandId) =>
      api(
        `/projects/${encodeURIComponent(project.id)}/name`,
        {
          method: 'PUT',
          body: {
            commandId,
            name: values.name,
            rowVersion: project.rowVersion,
          },
        },
        updatedProjectSchema,
      ),
    );
    if (result) {
      await onSaved(result.project);
      onClose();
    }
  }
  return (
    <CommandDialog
      drawer
      open={open}
      title="编辑项目名称"
      command={command}
      dirty={dirty}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel="保存名称"
      width={590}
    >
      <Form form={form} layout="vertical">
        <Form.Item
          name="name"
          label="项目名称"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 200,
              message: '请输入项目名称（不超过 200 字符）',
            },
          ]}
        >
          <Input autoFocus maxLength={200} onChange={() => setDirty(true)} />
        </Form.Item>
      </Form>
      <Typography.Paragraph type="secondary">
        项目编号、创建人、创建时间和已有历史身份保持不变。
      </Typography.Paragraph>
    </CommandDialog>
  );
}

function DeleteProjectDialog({
  project,
  open,
  onClose,
  onDeleted,
}: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onDeleted: (projectId: string) => Promise<void>;
}) {
  const command = useBusinessCommand(
    open ? `project-delete:${project.id}` : null,
  );
  const [preview, setPreview] =
    useState<z.infer<typeof projectDeletionPreviewSchema>>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPreview(undefined);
    setError(undefined);
    setLoading(true);
    void api(
      `/projects/${encodeURIComponent(project.id)}/deletion-preview`,
      { signal: controller.signal },
      projectDeletionPreviewSchema,
    )
      .then((result) => {
        if (!controller.signal.aborted) setPreview(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, project.id]);
  async function remove() {
    if (!preview?.canDelete) return;
    const result = await command.run((commandId) =>
      api(
        `/projects/${encodeURIComponent(project.id)}/delete`,
        {
          method: 'POST',
          body: {
            commandId,
            rowVersion: preview.project.rowVersion,
            scopeDigest: preview.scopeDigest,
          },
        },
        deletedProjectSchema,
      ),
    );
    if (result) {
      await onDeleted(result.projectId);
      onClose();
    }
  }
  return (
    <CommandDialog
      open={open}
      title={`删除项目 · ${project.name}`}
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void remove()}
      saveLabel="删除空项目"
      allowSave={Boolean(preview?.canDelete) && !loading}
      busy={loading}
      width={610}
    >
      {error && <Alert type="error" showIcon title={error} />}
      {loading && (
        <Typography.Paragraph>正在核对项目影响…</Typography.Paragraph>
      )}
      {preview && (
        <>
          <Alert
            type={preview.canDelete ? 'warning' : 'error'}
            showIcon
            title={
              preview.canDelete
                ? '这是空项目，删除后将退出平台和顶部项目选择器。'
                : '项目仍有其他成员或业务数据，不能删除。'
            }
            description={
              preview.canDelete
                ? '项目编号、创建审计和不可变历史继续保留。'
                : preview.blockers.join('；')
            }
          />
          {preview.categories.length > 0 && (
            <Space wrap className="section-alert">
              {preview.categories.map((category) => (
                <Tag key={category.key}>
                  {category.label} · {category.count}
                </Tag>
              ))}
            </Space>
          )}
        </>
      )}
    </CommandDialog>
  );
}

export function PlatformProjects({
  onRefresh,
  onEnter,
}: {
  onEnter?: (projectId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [projects, setProjects] = useState<DirectoryProject[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<Project>();
  const [deleting, setDeleting] = useState<Project>();
  const [search, setSearch] = useState('');
  async function load(signal?: AbortSignal) {
    setLoading(true);
    try {
      const result = await api(
        '/admin/projects',
        signal ? { signal } : {},
        adminProjectListSchema,
      );
      if (!signal?.aborted) {
        setProjects(result.projects);
        setError(undefined);
      }
    } catch (err) {
      if (!signal?.aborted) setError(describeError(err));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);
  async function refreshProjects() {
    await load();
    await onRefresh();
  }
  async function savedProject(project: Project) {
    setProjects((rows) =>
      rows.map((row) => (row.id === project.id ? { ...row, ...project } : row)),
    );
    await onRefresh();
  }
  async function deletedProject(projectId: string) {
    setProjects((rows) => rows.filter((row) => row.id !== projectId));
    setSelectedId((current) => (current === projectId ? undefined : current));
    await onRefresh();
  }
  const selected =
    projects.find((project) => project.id === selectedId) ?? null;
  const keyword = search.trim().toLocaleLowerCase();
  const matchingProjects = keyword
    ? projects.filter(
        (project) =>
          project.name.toLocaleLowerCase().includes(keyword) ||
          businessNumber(project.id).toLocaleLowerCase().includes(keyword),
      )
    : projects;
  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        className="night-directory"
        title="项目列表"
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setOpen(true)}
          >
            创建项目
          </Button>
        }
      >
        <div className="toolbar project-management-toolbar">
          <Input
            className="list-search"
            prefix={<SearchOutlined />}
            aria-label="查询项目"
            placeholder="搜索项目名称或编号"
            allowClear
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {error && (
          <Alert
            type="error"
            title={error}
            showIcon
            className="section-alert"
            action={<Button onClick={() => void load()}>重新读取项目</Button>}
          />
        )}
        <Table<DirectoryProject>
          rowKey="id"
          tableLayout="fixed"
          scroll={{ x: 610 }}
          loading={loading}
          dataSource={matchingProjects}
          locale={{
            emptyText:
              loading || error ? (
                false
              ) : (
                <ResultListState
                  state="empty"
                  title={
                    keyword && projects.length
                      ? '没有匹配项目'
                      : noAvailableProjects
                  }
                  description={
                    keyword && projects.length
                      ? '请调整项目名称或编号 关键词。'
                      : '创建项目后即可继续。'
                  }
                  icon={<AppIcon name="folder-closed" />}
                />
              ),
          }}
          pagination={nightTablePagination(matchingProjects.length)}
          columns={[
            {
              title: '项目名称',
              render: (_, p) => (
                <div className="night-directory-name">
                  <strong tabIndex={0} title={p.name}>
                    {p.name}
                  </strong>
                  <Typography.Text
                    copyable={{ text: businessNumber(p.id) }}
                    title={businessNumber(p.id)}
                  >
                    {businessNumber(p.id)}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: '项目管理员',
              width: '21%',
              render: (_, p) => {
                const names = p.administrators.join('、') || '—';
                return (
                  <span
                    className="night-person-name"
                    tabIndex={0}
                    title={names}
                  >
                    {names}
                  </span>
                );
              },
            },
            {
              title: '有效成员',
              width: 86,
              render: (_, p) => p.memberCount + ' 人',
            },
            {
              title: '管理',
              width: 'clamp(225px, 32%, 293px)',
              render: (_, p) => (
                <div className="night-project-actions">
                  <Button type="link" onClick={() => setSelectedId(p.id)}>
                    管理成员
                  </Button>
                  <Button
                    className="project-rename"
                    type="link"
                    onClick={() => setRenaming(p)}
                  >
                    改名
                  </Button>
                  <Button
                    className="project-delete"
                    type="text"
                    danger
                    onClick={() => setDeleting(p)}
                  >
                    删除
                  </Button>
                  <Dropdown
                    trigger={['click']}
                    classNames={{ root: 'compact-action-menu' }}
                    menu={{
                      items: [
                        { key: 'rename', label: '改名' },
                        {
                          key: 'delete',
                          label: '删除',
                          danger: true,
                          icon: <DeleteOutlined />,
                        },
                      ],
                      onClick: ({ key }) =>
                        key === 'delete' ? setDeleting(p) : setRenaming(p),
                    }}
                  >
                    <Button
                      className="project-more"
                      aria-label={'项目操作 · ' + p.name}
                      type="text"
                      icon={<EllipsisOutlined />}
                    />
                  </Dropdown>
                  {onEnter && (
                    <Button
                      className="project-enter"
                      icon={<AppIcon name="arrow" />}
                      onClick={() => onEnter(p.id)}
                    >
                      进入项目
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>
      {selected && (
        <ProjectSettings
          key={selected.id}
          project={selected}
          canManage
          onMembershipChanged={refreshProjects}
          onCloseDialog={() => setSelectedId(undefined)}
        />
      )}
      <CreateProjectDialog
        open={open}
        onClose={() => setOpen(false)}
        onCreated={refreshProjects}
        onRefresh={refreshProjects}
      />
      {renaming && (
        <RenameProjectDialog
          open
          project={renaming}
          onClose={() => setRenaming(undefined)}
          onSaved={savedProject}
        />
      )}
      {deleting && (
        <DeleteProjectDialog
          open
          project={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={deletedProject}
        />
      )}
    </Space>
  );
}
