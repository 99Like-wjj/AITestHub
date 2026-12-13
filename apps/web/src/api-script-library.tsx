import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  apiSharedScriptGetResultSchema,
  apiSharedScriptImpactPreviewSchema,
  apiSharedScriptPageResultSchema,
} from '../../../packages/contracts/src/api-shared-scripts';
import { apiDatabaseReadSchema } from '../../../packages/contracts/src/api-database-reads';
import { api, describeError } from './api';
import { CommandDialog, useBusinessCommand } from './business-command';
import { BeijingListTime } from './beijing-time';
import { FilterToggle } from './filter-toggle';
import { ResultListState } from './result-list';
import type { Project } from './types';

type Script = z.infer<
  typeof apiSharedScriptPageResultSchema
>['scripts'][number];
type ScriptCursor = NonNullable<
  z.infer<typeof apiSharedScriptPageResultSchema>['nextCursor']
>;
type ScriptDetail = z.infer<typeof apiSharedScriptGetResultSchema>;
type Impact = z.infer<typeof apiSharedScriptImpactPreviewSchema>;

const deletedSchema = z.object({
  scriptId: z.uuid(),
  deletedAt: z.iso.datetime(),
  historyRetained: z.literal(true),
});

function ScriptViewer({
  projectId,
  script,
  onClose,
}: {
  projectId: string;
  script: Script;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ScriptDetail>();
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setDetail(undefined);
    setError('');
    void api(
      `/projects/${projectId}/shared-scripts/${script.scriptId}`,
      { signal: abort.signal },
      apiSharedScriptGetResultSchema,
    )
      .then((result) => {
        if (!abort.signal.aborted) setDetail(result);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      });
    return () => abort.abort();
  }, [projectId, script.scriptId]);
  return (
    <Modal
      open
      title={`查看共享脚本 · ${script.title}`}
      width={760}
      onCancel={onClose}
      destroyOnHidden
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      {error && <Alert type="error" showIcon title={error} />}
      {detail ? (
        <>
          <Space wrap className="mb">
            <Tag>r{detail.revision.revisionNo}</Tag>
            {detail.script.archivedAt && <Tag color="orange">已归档</Tag>}
            <Typography.Text type="secondary">
              修订字节只读，恢复脚本不会改写历史。
            </Typography.Text>
          </Space>
          <pre className="code">{detail.revision.body}</pre>
        </>
      ) : (
        !error && <p className="caption">正在读取固定修订…</p>
      )}
    </Modal>
  );
}

function ScriptEditor({
  projectId,
  script,
  open,
  onClose,
  onSaved,
}: {
  projectId: string;
  script: Script | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  type ScriptFields = { title: string; body: string };
  const [form] = Form.useForm<ScriptFields>();
  const command = useBusinessCommand(
    open ? `shared-script:${script?.scriptId ?? 'new'}` : null,
  );
  const [detail, setDetail] = useState<ScriptDetail>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setDirty(false);
    if (!script) {
      setDetail(undefined);
      form.setFieldsValue({ title: '', body: '' });
      return;
    }
    const abort = new AbortController();
    setLoading(true);
    void api(
      `/projects/${projectId}/shared-scripts/${script.scriptId}`,
      { signal: abort.signal },
      apiSharedScriptGetResultSchema,
    )
      .then((result) => {
        if (abort.signal.aborted) return;
        setDetail(result);
        form.setFieldsValue({
          title: result.script.title,
          body: result.revision.body,
        });
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [form, open, projectId, script]);

  async function save(values: ScriptFields) {
    if (!open || loading || error || command.pending || command.uncertain)
      return;
    const result = await command.run(async (commandId) => {
      if (!script)
        return api(
          `/projects/${projectId}/shared-scripts`,
          {
            method: 'POST',
            body: { commandId, ...values },
          },
          apiSharedScriptGetResultSchema,
        );
      if (!detail) throw new Error('共享脚本当前修订尚未读取。');
      return api(
        `/projects/${projectId}/shared-scripts/${script.scriptId}/revisions`,
        {
          method: 'POST',
          body: {
            commandId,
            ...values,
            baseRevisionId: detail.script.currentRevisionId,
            rowVersion: detail.script.rowVersion,
          },
        },
        apiSharedScriptGetResultSchema,
      );
    });
    if (result) {
      await onSaved();
      onClose();
    }
  }
  return (
    <CommandDialog
      open={open}
      title={script ? `编辑共享脚本 · ${script.title}` : '新建共享脚本'}
      command={command}
      dirty={dirty}
      onClose={onClose}
      onSave={() => form.submit()}
      saveLabel={script ? '保存新修订' : '创建脚本'}
      allowSave={!loading && !error}
      busy={loading}
      width={760}
    >
      {error && <Alert type="error" showIcon title={error} />}
      <Form
        form={form}
        layout="vertical"
        onValuesChange={() => setDirty(true)}
        onFinish={(values) => void save(values)}
      >
        <Form.Item
          name="title"
          label="脚本名称"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 200,
              message: '请输入脚本名称',
            },
          ]}
        >
          <Input autoFocus maxLength={200} />
        </Form.Item>
        <Form.Item
          name="body"
          label="同步受限脚本"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 64000,
              message: '请输入同步受限脚本，最多 64000 个字符',
            },
          ]}
        >
          <Input.TextArea
            className="code-input"
            rows={16}
            maxLength={64000}
            spellCheck={false}
          />
        </Form.Item>
      </Form>
      <Typography.Paragraph type="secondary">
        脚本在本轮平台 Worker 的受限同步环境中运行，不是 Node、Shell
        或任意宿主执行环境。
      </Typography.Paragraph>
    </CommandDialog>
  );
}

function ScriptLifecycleDialog({
  projectId,
  script,
  action,
  onClose,
  onSaved,
}: {
  projectId: string;
  script: Script;
  action: 'archive' | 'restore' | 'delete';
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const command = useBusinessCommand(
    `shared-script:${action}:${script.scriptId}`,
  );
  const [impact, setImpact] = useState<Impact>();
  const [loading, setLoading] = useState(action !== 'restore');
  const [error, setError] = useState('');
  useEffect(() => {
    if (action === 'restore') {
      setLoading(false);
      return;
    }
    const abort = new AbortController();
    void api(
      `/projects/${projectId}/shared-scripts/${script.scriptId}/impact`,
      { signal: abort.signal },
      apiSharedScriptImpactPreviewSchema,
    )
      .then((result) => {
        if (!abort.signal.aborted) setImpact(result);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [action, projectId, script.scriptId]);
  const canRun =
    action === 'restore' ||
    (action === 'archive'
      ? Boolean(impact?.canArchive)
      : Boolean(impact?.canDelete));
  async function save() {
    if (!canRun) return;
    const result = await command.run(async (commandId) => {
      if (action === 'delete' && impact)
        return api(
          `/projects/${projectId}/shared-scripts/${script.scriptId}/delete`,
          {
            method: 'POST',
            body: {
              commandId,
              rowVersion: script.rowVersion,
              scopeDigest: impact.scopeDigest,
            },
          },
          deletedSchema,
        );
      return api(
        `/projects/${projectId}/shared-scripts/${script.scriptId}/${action}`,
        {
          method: 'POST',
          body: { commandId, rowVersion: script.rowVersion },
        },
        apiSharedScriptGetResultSchema,
      );
    });
    if (result) {
      await onSaved();
      onClose();
    }
  }
  return (
    <CommandDialog
      open
      title={
        action === 'archive'
          ? `归档共享脚本 · ${script.title}`
          : action === 'restore'
            ? `恢复共享脚本 · ${script.title}`
            : `删除共享脚本 · ${script.title}`
      }
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel={
        action === 'archive'
          ? '归档脚本'
          : action === 'restore'
            ? '恢复脚本'
            : '删除脚本'
      }
      allowSave={canRun && !loading}
      busy={loading}
      width={610}
    >
      {error && <Alert type="error" showIcon title={error} />}
      {loading && <p className="caption">正在核对脚本引用…</p>}
      {action === 'restore' ? (
        <p>恢复后脚本重新出现在新建用例和脚本选择器中，修订字节不变。</p>
      ) : (
        impact && (
          <>
            <Alert
              type={canRun ? 'warning' : 'error'}
              showIcon
              title={
                action === 'archive'
                  ? '归档后不能再被新用例选择，已有固定修订继续可用。'
                  : canRun
                    ? '脚本没有当前或历史引用，可以逻辑删除。'
                    : '脚本仍被引用，只能归档。'
              }
              description={impact.blockers.join('；') || undefined}
            />
            <Space wrap className="section-alert">
              <Tag>修订 {impact.revisionCount}</Tag>
              <Tag>当前引用 {impact.currentReferenceCount}</Tag>
              <Tag>历史引用 {impact.historicalReferenceCount}</Tag>
            </Space>
          </>
        )
      )}
    </CommandDialog>
  );
}

export type ApiScriptLibraryTab = 'scripts' | 'database-reads';

export function ApiScriptLibraryPanel({
  project,
  tab,
}: {
  project: Project;
  tab: ApiScriptLibraryTab;
}) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [scripts, setScripts] = useState<Script[]>([]);
  const [nextCursor, setNextCursor] = useState<ScriptCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<Script | null>();
  const [viewing, setViewing] = useState<Script>();
  const [lifecycle, setLifecycle] = useState<{
    script: Script;
    action: 'archive' | 'restore' | 'delete';
  }>();
  const tester = project.roles.includes('tester');
  const generation = useRef(0);
  async function load(signal?: AbortSignal, cursor?: ScriptCursor) {
    const epoch = ++generation.current;
    const current = () => epoch === generation.current && !signal?.aborted;
    setLoading(true);
    setError('');
    if (!cursor) setNextCursor(null);
    try {
      const result = await api(
        `/projects/${project.id}/shared-scripts/page?${new URLSearchParams({
          includeArchived: String(includeArchived),
          ...(search ? { keyword: search } : {}),
          ...(cursor
            ? { cursorTime: cursor.updatedAt, cursorId: cursor.scriptId }
            : {}),
        })}`,
        signal ? { signal } : {},
        apiSharedScriptPageResultSchema,
      );
      if (current()) {
        setScripts((previous) =>
          cursor
            ? [
                ...new Map(
                  [...previous, ...result.scripts].map((script) => [
                    script.scriptId,
                    script,
                  ]),
                ).values(),
              ]
            : result.scripts,
        );
        setNextCursor(result.nextCursor);
      }
    } catch (failure) {
      if (current()) setError(describeError(failure));
    } finally {
      if (current()) setLoading(false);
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    if (tab !== 'scripts') return;
    const abort = new AbortController();
    void load(abort.signal);
    return () => {
      abort.abort();
      generation.current += 1;
    };
  }, [project.id, includeArchived, search, tab]);
  if (tab === 'database-reads') return <DatabaseReads projectId={project.id} />;
  return (
    <>
      <div className="toolbar mb api-script-toolbar">
        <Input
          allowClear
          className="api-script-search"
          prefix={<SearchOutlined aria-hidden />}
          placeholder="检索共享脚本名称"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <FilterToggle
          label="显示已归档脚本"
          checked={includeArchived}
          onChange={setIncludeArchived}
        />
        {tester && (
          <Button
            className="api-script-create"
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setEditor(null)}
          >
            新建共享脚本
          </Button>
        )}
      </div>
      <Typography.Paragraph type="secondary">
        供接口用例前置、后置和流程节点复用的同步受限脚本，引用时固定 scriptId 与
        scriptRevisionId。
      </Typography.Paragraph>
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={<Button onClick={() => void load()}>重新读取</Button>}
        />
      )}
      <Table<Script>
        className="api-script-table"
        rowKey="scriptId"
        loading={loading}
        dataSource={scripts}
        pagination={false}
        locale={{
          emptyText: (
            <ResultListState
              state={error ? 'error' : 'empty'}
              title={
                error
                  ? '共享脚本读取失败'
                  : search
                    ? '没有匹配的共享脚本'
                    : '暂无共享脚本'
              }
            />
          ),
        }}
        columns={[
          {
            title: '脚本名称',
            dataIndex: 'title',
            render: (title: string, script) => (
              <div className="api-script-name">
                <Typography.Text strong>{title}</Typography.Text>
                {script.archivedAt && (
                  <Tag className="ml" color="orange">
                    已归档
                  </Tag>
                )}
              </div>
            ),
          },
          {
            title: '当前修订',
            responsive: ['sm'],
            render: (_, script) => `r${script.revisionNo}`,
          },
          {
            title: '最近更新',
            responsive: ['sm'],
            render: (_, script) => <BeijingListTime value={script.updatedAt} />,
          },
          {
            title: '操作',
            render: (_, script) => (
              <Space wrap>
                <Button size="small" onClick={() => setViewing(script)}>
                  查看
                </Button>
                {tester && (
                  <>
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      disabled={Boolean(script.archivedAt)}
                      onClick={() => setEditor(script)}
                    >
                      编辑
                    </Button>
                    <Button
                      size="small"
                      onClick={() =>
                        setLifecycle({
                          script,
                          action: script.archivedAt ? 'restore' : 'archive',
                        })
                      }
                    >
                      {script.archivedAt ? '恢复' : '归档'}
                    </Button>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() =>
                        setLifecycle({
                          script,
                          action: 'delete',
                        })
                      }
                    >
                      删除
                    </Button>
                  </>
                )}
              </Space>
            ),
          },
        ]}
      />
      {nextCursor && (
        <div className="mt">
          <Button
            loading={loading}
            onClick={() => void load(undefined, nextCursor)}
          >
            加载更多共享脚本
          </Button>
        </div>
      )}
      {editor !== undefined && (
        <ScriptEditor
          projectId={project.id}
          script={editor}
          open
          onClose={() => setEditor(undefined)}
          onSaved={() => load()}
        />
      )}
      {viewing && (
        <ScriptViewer
          projectId={project.id}
          script={viewing}
          onClose={() => setViewing(undefined)}
        />
      )}
      {lifecycle && (
        <ScriptLifecycleDialog
          projectId={project.id}
          script={lifecycle.script}
          action={lifecycle.action}
          onClose={() => setLifecycle(undefined)}
          onSaved={() => load()}
        />
      )}
    </>
  );
}

function DatabaseReads({ projectId }: { projectId: string }) {
  const [queries, setQueries] = useState<
    z.infer<typeof apiDatabaseReadSchema>[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    void api(
      `/projects/${projectId}/api-catalog`,
      {
        method: 'POST',
        signal: abort.signal,
        body: { op: 'list-database-reads', projectId, input: {} },
      },
      z.object({ queries: z.array(apiDatabaseReadSchema) }),
    )
      .then((result) => {
        if (!abort.signal.aborted) setQueries(result.queries);
      })
      .catch((failure) => {
        if (!abort.signal.aborted) setError(describeError(failure));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [projectId]);
  return (
    <>
      <Alert
        type="info"
        showIcon
        className="mb"
        title="数据库只读定义属于接口回归的数据库验证节点"
        description="它引用项目 PostgreSQL/MySQL 连接配置，只允许表、列、命名过滤和最多 50 行；不开放任意 SQL，也不是共享脚本。"
      />
      {error && <Alert type="error" showIcon title={error} />}
      <Table
        rowKey="id"
        loading={loading}
        dataSource={queries}
        pagination={false}
        columns={[
          {
            title: '定义名称',
            render: (_, row) => row.definition.name,
          },
          {
            title: '连接配置编号',
            render: (_, row) => row.definition.connectionId,
          },
          {
            title: '读取表',
            render: (_, row) =>
              [row.definition.namespace, row.definition.table]
                .filter(Boolean)
                .join('.'),
          },
          {
            title: '最大行数',
            render: (_, row) => row.definition.limit,
          },
          {
            title: '创建时间',
            render: (_, row) => <BeijingListTime value={row.createdAt} />,
          },
        ]}
      />
    </>
  );
}
