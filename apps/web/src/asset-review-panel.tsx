import { businessOptionLabel, businessNumber } from './business-numbers';
import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { z } from 'zod';
import {
  assetReceiptSchema,
  opinionsResponseSchema,
  optimizationNotesReceiptSchema,
} from '../../../packages/contracts/src/assets';
import type { Asset } from '../../../packages/contracts/src/assets';
import { api, describeError } from './api';
import { BeijingTime } from './beijing-time';

type Opinions = z.infer<typeof opinionsResponseSchema>;
const opinionCreatedSchema = z.strictObject({
  opinionId: z.uuid(),
  asset: assetReceiptSchema.shape.asset,
});
export function AssetReviewPanel({
  projectId,
  asset,
  revisionId,
  tester,
  onChanged,
  footer,
  onBusy,
}: {
  projectId: string;
  asset: Asset;
  revisionId: string;
  tester: boolean;
  onChanged?: () => Promise<void>;
  footer?: HTMLElement | null;
  onBusy?: (pending: boolean) => void;
}) {
  const opinionId = useId();
  const [data, setData] = useState<Opinions | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [opinionForm] = Form.useForm<{ body: string }>();
  const [noteForm] = Form.useForm<{ opinionId: string; note: string }>();
  async function load(signal?: AbortSignal) {
    setLoading(true);
    try {
      const response = await api(
        `/projects/${projectId}/assets/${asset.id}/opinions?revisionId=${revisionId}`,
        signal ? { signal } : {},
        opinionsResponseSchema,
      );
      if (!signal?.aborted) {
        setData(response);
        setError(undefined);
      }
    } catch (err) {
      if (!signal?.aborted) {
        setData(null);
        setError(describeError(err));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    opinionForm.resetFields();
    noteForm.resetFields();
    void load(controller.signal);
    return () => controller.abort();
  }, [projectId, asset.id, revisionId, opinionForm, noteForm]);
  async function write(
    path: string,
    method: 'POST' | 'DELETE',
    body: unknown,
    created = false,
  ) {
    if (!tester || !onChanged || pending) return false;
    setPending(true);
    onBusy?.(true);
    setError(undefined);
    try {
      await api(
        `/projects/${projectId}/assets/${asset.id}/${path}`,
        { method, body },
        created
          ? opinionCreatedSchema
          : path === 'optimization-notes'
            ? optimizationNotesReceiptSchema
            : assetReceiptSchema,
      );
      await onChanged();
      await load();
      return true;
    } catch (err) {
      setError(describeError(err));
      return false;
    } finally {
      setPending(false);
      onBusy?.(false);
    }
  }
  return (
    <Card title="此对象、此修订的评审意见" loading={loading} size="small">
      {error && (
        <Alert type="error" showIcon title={error} className="section-alert" />
      )}
      {data && (
        <>
          {!data.isCurrentRevision && <Tag>历史修订</Tag>}
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {data.opinions.map((opinion) => (
              <div className="review-opinion" key={opinion.id}>
                <Space
                  style={{ justifyContent: 'space-between', width: '100%' }}
                >
                  <Typography.Text type="secondary">
                    <BeijingTime value={opinion.createdAt} detail /> ·{' '}
                    {businessNumber(opinion.createdBy)}
                  </Typography.Text>
                  {opinion.removedAt ? (
                    <Tag>已移除，历史保留</Tag>
                  ) : tester && data.isCurrentRevision ? (
                    <Button
                      danger
                      type="text"
                      icon={<DeleteOutlined />}
                      loading={pending}
                      onClick={() =>
                        void write(`opinions/${opinion.id}`, 'DELETE', {
                          commandId: crypto.randomUUID(),
                          rowVersion: opinion.rowVersion,
                        })
                      }
                    >
                      移除意见
                    </Button>
                  ) : null}
                </Space>
                <Typography.Paragraph className="preserve-lines">
                  {opinion.body}
                </Typography.Paragraph>
                {data.optimizationNotes
                  .filter((note) => note.opinionId === opinion.id)
                  .map((note) => (
                    <Space key={note.id} direction="vertical" size={4}>
                      <strong>处理说明</strong>
                      <span className="preserve-lines">{note.note}</span>
                      {note.sourceOpinionRevisionId !==
                        note.targetRevisionId && (
                        <Typography.Text type="secondary">
                          来自历史意见的说明 · 来源修订{' '}
                          {businessNumber(note.sourceOpinionRevisionId)} →
                          目标修订 {businessNumber(note.targetRevisionId)}
                        </Typography.Text>
                      )}
                    </Space>
                  ))}
              </div>
            ))}
            {data.optimizationNotes
              .filter(
                (note) =>
                  !data.opinions.some(
                    (opinion) => opinion.id === note.opinionId,
                  ),
              )
              .map((note) => (
                <Space key={note.id} direction="vertical" size={4}>
                  <strong>历史意见处理说明</strong>
                  <span className="preserve-lines">{note.note}</span>
                  <Typography.Text type="secondary">
                    来源修订 {businessNumber(note.sourceOpinionRevisionId)} →
                    本修订 {businessNumber(note.targetRevisionId)}；原意见{' '}
                    {businessNumber(note.opinionId)} 保留在原修订。
                  </Typography.Text>
                </Space>
              ))}
            {!data.opinions.length && (
              <Typography.Text type="secondary">
                此修订尚无评审意见。
              </Typography.Text>
            )}
          </Space>
          {tester && data.isCurrentRevision && (
            <>
              <Form
                id={opinionId}
                form={opinionForm}
                layout="vertical"
                className="section-alert"
                onFinish={(values: { body: string }) => {
                  void write(
                    'opinions',
                    'POST',
                    {
                      commandId: crypto.randomUUID(),
                      targetRevisionId: revisionId,
                      body: values.body,
                    },
                    true,
                  ).then((saved) => {
                    if (saved) opinionForm.resetFields();
                  });
                }}
              >
                <Form.Item
                  name="body"
                  label="新增意见"
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      max: 10000,
                      message: '请输入具体评审意见',
                    },
                  ]}
                >
                  <Input.TextArea
                    rows={3}
                    maxLength={10000}
                    disabled={pending}
                  />
                </Form.Item>
                {footer ? (
                  createPortal(
                    <Button
                      form={opinionId}
                      htmlType="submit"
                      type="primary"
                      loading={pending}
                      icon={<PlusOutlined />}
                    >
                      保存意见
                    </Button>,
                    footer,
                  )
                ) : (
                  <Button
                    htmlType="submit"
                    icon={<PlusOutlined />}
                    loading={pending}
                  >
                    保存意见
                  </Button>
                )}
              </Form>
              {data.opinions.some((opinion) => !opinion.removedAt) && (
                <Form
                  form={noteForm}
                  layout="vertical"
                  onFinish={(values: { opinionId: string; note: string }) => {
                    void write('optimization-notes', 'POST', {
                      commandId: crypto.randomUUID(),
                      targetRevisionId: revisionId,
                      notes: [
                        { opinionId: values.opinionId, note: values.note },
                      ],
                    }).then((saved) => {
                      if (saved) noteForm.resetFields();
                    });
                  }}
                >
                  <Form.Item
                    name="opinionId"
                    label="对应的有效意见"
                    rules={[{ required: true, message: '请选择对应意见' }]}
                  >
                    <Select
                      labelRender={businessOptionLabel}
                      disabled={pending}
                      options={data.opinions
                        .filter((opinion) => !opinion.removedAt)
                        .map((opinion) => ({
                          value: opinion.id,
                          label: opinion.body.slice(0, 100),
                        }))}
                    />
                  </Form.Item>
                  <Form.Item
                    name="note"
                    label="登记已有优化的处理说明"
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        max: 10000,
                        message: '请输入此意见的具体处理说明',
                      },
                    ]}
                  >
                    <Input.TextArea
                      rows={3}
                      disabled={pending}
                      maxLength={10000}
                    />
                  </Form.Item>
                  <Button htmlType="submit" loading={pending}>
                    登记处理说明
                  </Button>
                </Form>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}
