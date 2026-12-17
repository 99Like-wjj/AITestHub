import { businessNumber } from './business-numbers';
import { EditorDrawer } from './editor-drawer';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  Space,
  Switch,
  Table,
  Typography,
} from 'antd';
import { api, describeError } from './api';
import { useConfirmation } from './confirmation';
import {
  agentMemoryListSchema,
  type AgentMemoryEntry,
} from '../../../packages/contracts/src/agent-memory';
import type { z } from 'zod';

export function AgentMemoryPanel() {
  const [changed, setChanged] = useState(false);
  const confirm = useConfirmation();
  const [data, setData] = useState<z.infer<typeof agentMemoryListSchema>>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<
    Pick<AgentMemoryEntry, 'id' | 'rowVersion'> | 'new'
  >();
  const [form] = Form.useForm<{
    title: string;
    content: string;
    enabled: boolean;
  }>();
  useEffect(() => {
    const abort = new AbortController();
    void api(
      '/me/agent-memory',
      { signal: abort.signal },
      agentMemoryListSchema,
    )
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(describeError(e));
      });
    return () => abort.abort();
  }, []);
  const mutate = async (
    work: () => Promise<z.infer<typeof agentMemoryListSchema>>,
  ) => {
    setPending(true);
    setError(undefined);
    try {
      setData(await work());
      return true;
    } catch (e) {
      setError(describeError(e));
      return false;
    } finally {
      setPending(false);
    }
  };
  return (
    <Space orientation="vertical" className="fullwidth">
      <Typography.Paragraph>
        开启后，后续对话会把已启用的个人记忆提供给所选模型。
      </Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {data &&
      (data.unavailableEntries.length > 0 ||
        data.entries.some(
          (entry) => entry.availability === 'restoredNeedsReview',
        )) ? (
        <Alert
          type="warning"
          showIcon
          title={`待处理记忆 ${data.unavailableEntries.length + data.entries.filter((entry) => entry.availability === 'restoredNeedsReview').length} 条`}
        />
      ) : null}
      <Space>
        <span>在后续对话使用个人记忆</span>
        <Switch
          aria-label="在后续对话使用个人记忆"
          checked={data?.enabled ?? false}
          disabled={!data || pending}
          onChange={(enabled) => {
            if (data)
              void mutate(() =>
                api(
                  '/me/agent-memory/preference',
                  {
                    method: 'PUT',
                    body: { enabled, rowVersion: data.rowVersion },
                  },
                  agentMemoryListSchema,
                ),
              );
          }}
        />
      </Space>
      <Button
        disabled={!data || pending}
        onClick={() => {
          form.resetFields();
          form.setFieldsValue({ title: '', content: '', enabled: true });
          setEditing('new');
        }}
      >
        新增记忆
      </Button>
      {data?.unavailableEntries.map((entry) => (
        <Space key={entry.id} wrap>
          <Typography.Text type="secondary">
            原文未包含在备份中：{businessNumber(entry.id)}
          </Typography.Text>
          <Button
            disabled={pending}
            onClick={() => {
              form.resetFields();
              form.setFieldsValue({ title: '', content: '', enabled: true });
              setEditing({ id: entry.id, rowVersion: entry.rowVersion });
            }}
          >
            重新补充
          </Button>
          <Button
            danger
            disabled={pending}
            onClick={() =>
              confirm({
                title: '忘记这条缺失记忆？',
                content: '忘记后，将不再提示补充这条记忆。',
                danger: true,
                okText: '忘记',
                cancelText: '取消',
                onOk: () =>
                  mutate(() =>
                    api(
                      `/me/agent-memory/${entry.id}`,
                      {
                        method: 'DELETE',
                        body: { rowVersion: entry.rowVersion },
                      },
                      agentMemoryListSchema,
                    ),
                  ),
              })
            }
          >
            忘记该条
          </Button>
        </Space>
      ))}
      <Table<AgentMemoryEntry>
        className="preference-table"
        tableLayout="fixed"
        rowKey="id"
        loading={!data && !error}
        dataSource={data?.entries ?? []}
        pagination={false}
        columns={[
          {
            title: '名称',
            width: '22%',
            render: (_, r) => (
              <span className="night-person-name" tabIndex={0} title={r.title}>
                {r.title}
              </span>
            ),
          },
          {
            title: '内容',
            render: (_, r) => (
              <span
                className="preference-snippet"
                tabIndex={0}
                title={r.content}
              >
                {r.content}
              </span>
            ),
          },
          {
            title: '状态',
            width: 98,
            render: (_, entry) =>
              entry.availability === 'restoredNeedsReview'
                ? '待复核，保存后可用于对话'
                : entry.enabled
                  ? '启用'
                  : '停用',
          },
          {
            title: '操作',
            width: 152,
            render: (_, entry) => (
              <Space>
                <Button
                  disabled={pending}
                  onClick={() => {
                    form.setFieldsValue(entry);
                    setEditing(entry);
                  }}
                >
                  编辑
                </Button>
                <Button
                  danger
                  disabled={pending}
                  onClick={() =>
                    confirm({
                      title: '删除这条个人记忆？',
                      content: '这条记忆将不再用于后续对话。',
                      danger: true,
                      okText: '删除',
                      cancelText: '取消',
                      onOk: () =>
                        mutate(() =>
                          api(
                            `/me/agent-memory/${entry.id}`,
                            {
                              method: 'DELETE',
                              body: { rowVersion: entry.rowVersion },
                            },
                            agentMemoryListSchema,
                          ),
                        ),
                    })
                  }
                >
                  删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <EditorDrawer
        width={560}
        open={Boolean(editing)}
        title={editing === 'new' ? '新增个人记忆' : '编辑个人记忆'}
        okText="保存"
        cancelText="取消"
        confirmLoading={pending}
        onCancel={() => {
          if (pending) return;
          if (changed)
            confirm({
              title: '放弃未保存的修改？',
              content: '个人记忆尚未保存。',
              okText: '放弃',
              cancelText: '继续编辑',
              onOk: () => setEditing(undefined),
            });
          else setEditing(undefined);
        }}
        onOk={() => form.submit()}
        afterClose={() => setChanged(false)}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon title={error} />}
        <Form
          onValuesChange={() => setChanged(true)}
          form={form}
          layout="vertical"
          onFinish={async (values) => {
            if (!editing) return;
            const saved = await mutate(() =>
              api(
                '/me/agent-memory',
                {
                  method: 'POST',
                  body: {
                    ...values,
                    id: editing === 'new' ? crypto.randomUUID() : editing.id,
                    rowVersion: editing === 'new' ? 0 : editing.rowVersion,
                  },
                },
                agentMemoryListSchema,
              ),
            );
            if (saved) setEditing(undefined);
          }}
        >
          <Form.Item
            name="title"
            label="名称"
            rules={[{ required: true, whitespace: true, max: 100 }]}
          >
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item
            name="content"
            label="通用偏好或约定"
            rules={[{ required: true, whitespace: true, max: 2000 }]}
          >
            <Input.TextArea rows={5} maxLength={2000} showCount />
          </Form.Item>
          <Form.Item name="enabled" label="启用条目" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </EditorDrawer>
    </Space>
  );
}
