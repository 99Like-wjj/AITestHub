import { businessOptionLabel, humanText, publicLink } from './business-numbers';
import { EditorDrawer } from './editor-drawer';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Typography,
} from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { z } from 'zod';
import {
  assetReceiptSchema,
  assetOperationStatusSchema,
  assetReceiptOperationSchema,
  createScopedCaseInputSchema,
  createScopedSceneInputSchema,
  reviseAssetInputSchema,
  uiSceneFieldsSchema,
} from '../../../packages/contracts/src/assets';
import type { Asset } from '../../../packages/contracts/src/assets';
import {
  basisRefSchema,
  authoredUiCaseContentSchema,
} from '../../../packages/contracts/src/domain';
import { assetDirectoryContentSchema } from '../../../packages/contracts/src/asset-directory';
import type { CoverageCheckpoint } from '../../../packages/contracts/src/coverage-checkpoints';
import { api, isUncertainMutationError, describeError } from './api';
import { idSchema } from '../../../packages/contracts/src/base';
import { uiLayers } from './ui-layers';
import { requirementMaterialsHref } from './requirement-basis';
import {
  UiAssertionFields,
  uiAssertionContent,
  type UiAssertionDraft,
} from './ui-assertion-fields';

export type AssetEditorTarget = {
  targetType: 'scenario' | 'case';
  requirementId: string;
  requirementVersionId: string;
  requirementTitle: string;
  asset?: Asset;
  scenarioId?: string;
  moduleId?: string;
  scenarios?: Asset[];
  checkpoint?: CoverageCheckpoint;
};
type Basis = z.infer<typeof basisRefSchema>;
interface Fields {
  scenarioId?: string;
  moduleId?: string;
  title: string;
  objective: string;
  preconditions: string;
  expected: string;
  testPoint: string;
  steps: { action: string; expected?: string | undefined }[];
  assertions: UiAssertionDraft[];
}
const lines = (value: string | undefined) =>
  (value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
const caseCommon = (values: Fields, basis: Basis[]) => ({
  title: values.title,
  testPoint: values.testPoint,
  preconditions: lines(values.preconditions),
  expected: values.expected,
  basisRefs: basis,
});
const caseAuthoredFields = authoredUiCaseContentSchema.omit({
  scenarioId: true,
});
const writeOperation = (target: AssetEditorTarget) =>
  target.asset
    ? 'assets.revise'
    : target.targetType === 'scenario'
      ? 'assets.create-scoped-scene'
      : 'assets.create-scoped-case';
const basisKinds: Record<Basis['kind'], string> = {
  material: '资料',
  knowledge: '知识',
  rule: '规则',
  explicitStatement: '人工说明',
};
const readabilityLabels: Record<Basis['readability'], string> = {
  readable: '已读',
  partial: '部分可读',
  unreadable: '不可读',
  notChecked: '待核对',
};
export const targetTypeLabels = {
  set: '测试集/生成批次',
  scenario: '场景',
  case: '用例',
};

export function AssetEditor({
  projectId,
  userId,
  target,
  onClose,
  onSaved,
}: {
  projectId: string;
  userId: string;
  target: AssetEditorTarget | null;
  onClose: () => void;
  onSaved: (asset: Asset) => Promise<void>;
}) {
  const [form] = Form.useForm<Fields>();
  const [basis, setBasis] = useState<Basis[]>([]);
  const [modules, setModules] = useState<
    z.infer<typeof assetDirectoryContentSchema>['modules']
  >([]);
  useEffect(() => {
    setModules([]);
    if (target?.targetType !== 'scenario' || target.asset) return;
    const controller = new AbortController();
    const query = new URLSearchParams({
      kind: 'UI',
      requirementVersionId: target.requirementVersionId,
    });
    void api(
      `/projects/${projectId}/assets/directory?${query}`,
      { signal: controller.signal },
      assetDirectoryContentSchema,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setModules(result.modules);
          if (
            target.moduleId &&
            result.modules.some((m) => m.id === target.moduleId)
          )
            form.setFieldValue('moduleId', target.moduleId);
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [target, projectId, form]);
  const [adoptCurrentBasis, setAdoptCurrentBasis] = useState(false);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [receiptStatus, setReceiptStatus] = useState<string>();
  const [knownFailed, setKnownFailed] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);
  const pendingOperation =
    useRef<z.infer<typeof assetReceiptOperationSchema>>('assets.revise');
  const recoveryKey = `aitesthub:asset-editor-receipt:v1:${userId}:${projectId}`;
  const [error, setError] = useState<string>();
  const initialDraft = useRef({ fields: '', basis: '' });
  const [discardOpen, setDiscardOpen] = useState(false);
  const commandId = useRef<string>(crypto.randomUUID());
  useEffect(() => {
    if (!target) return;
    generation.current += 1;
    commandId.current = crypto.randomUUID();
    pendingOperation.current = writeOperation(target);
    busy.current = false;
    setUncertain(false);
    setRecovering(false);
    setKnownFailed(false);
    setReceiptStatus(undefined);
    try {
      const raw = localStorage.getItem(recoveryKey);
      if (raw) {
        const record = z
          .strictObject({
            commandId: idSchema,
            operation: assetReceiptOperationSchema,
          })
          .safeParse(JSON.parse(raw));
        if (record.success) {
          commandId.current = record.data.commandId;
          pendingOperation.current = record.data.operation;
          setUncertain(true);
          setReceiptStatus('有一笔原资产写入待核对，新保存已禁用。');
        }
      }
    } catch {
      setReceiptStatus(
        '浏览器无法读取待核对标识，请使用此前保留的原commandId。',
      );
    }
    form.resetFields();
    setError(undefined);
    setDiscardOpen(false);
    const content = target.asset?.content;
    form.setFieldsValue({
      ...(target.scenarioId && { scenarioId: target.scenarioId }),
      title: content?.title ?? target.checkpoint?.title ?? '',
      objective: content && 'objective' in content ? content.objective : '',
      preconditions:
        content && 'sharedPreconditions' in content
          ? content.sharedPreconditions.join('\n')
          : content && 'preconditions' in content
            ? content.preconditions.join('\n')
            : '',
      expected: content && 'expected' in content ? content.expected : '',
      testPoint:
        content && 'testPoint' in content
          ? content.testPoint
          : (target.checkpoint?.title ?? ''),
      assertions:
        content && 'assertions' in content && content.kind === 'UI'
          ? (content.assertions ?? [])
          : [],
      steps:
        content &&
        'kind' in content &&
        content.kind === 'UI' &&
        'steps' in content
          ? (content.steps ?? [{ action: '' }])
          : [{ action: '' }],
    });
    const initialBasis: Basis[] =
      content?.basisRefs ??
      (target.checkpoint
        ? [
            {
              kind: 'explicitStatement',
              description: target.checkpoint.source,
              readability: 'notChecked',
            },
          ]
        : []);
    setBasis(initialBasis);
    initialDraft.current = {
      fields: JSON.stringify(form.getFieldsValue(true)),
      basis: JSON.stringify(initialBasis),
    };
    setAdoptCurrentBasis(false);
    return () => {
      generation.current += 1;
    };
  }, [target, form, recoveryKey]);
  function requestClose() {
    if (pending) return;
    if (
      adoptCurrentBasis ||
      JSON.stringify(form.getFieldsValue(true)) !==
        initialDraft.current.fields ||
      JSON.stringify(basis) !== initialDraft.current.basis
    )
      setDiscardOpen(true);
    else onClose();
  }
  function updateBasis(index: number, patch: Partial<Basis>) {
    setBasis((current) =>
      current.map((entry, offset) =>
        offset === index ? { ...entry, ...patch } : entry,
      ),
    );
  }
  async function save(values: Fields) {
    if (!target || busy.current || uncertain) return;
    busy.current = true;
    const currentGeneration = generation.current;
    setPending(true);
    setError(undefined);
    try {
      const sceneFields =
        target.targetType === 'scenario'
          ? uiSceneFieldsSchema.parse({
              title: values.title,
              objective: values.objective,
              ...(!target.asset && values.moduleId
                ? { moduleId: values.moduleId }
                : {}),
              sharedPreconditions: lines(values.preconditions),
              basisRefs: basis,
            })
          : undefined;
      const caseFields =
        target.targetType === 'case'
          ? caseAuthoredFields.parse({
              kind: 'UI',
              ...caseCommon(values, basis),
              ...uiAssertionContent(values.assertions),
              steps: values.steps.map(({ action, expected }) => ({
                action,
                ...(expected?.trim() ? { expected } : {}),
              })),
            })
          : undefined;
      let body: unknown;
      let path: string;
      if (target.asset) {
        const content = sceneFields
          ? {
              ...sceneFields,
              kind: 'UI',
              requirementVersionId: target.asset.requirementVersionId,
              setId: target.asset.setId,
            }
          : { ...caseFields, scenarioId: target.asset.parentId };
        body = reviseAssetInputSchema.parse({
          commandId: commandId.current,
          baseRevisionId: target.asset.revisionId,
          rowVersion: target.asset.rowVersion,
          content,
          ...(adoptCurrentBasis && {
            basisRequirementVersionId: target.requirementVersionId,
          }),
        });
        path = `/${target.asset.id}`;
      } else if (sceneFields) {
        body = createScopedSceneInputSchema.parse({
          commandId: commandId.current,
          requirementId: target.requirementId,
          requirementVersionId: target.requirementVersionId,
          content: sceneFields,
        });
        path = '/scoped-scenes';
      } else {
        const scenarioId = target.scenarioId ?? values.scenarioId;
        if (
          !scenarioId ||
          !target.scenarios?.some((item) => item.id === scenarioId)
        )
          throw Error('请选择有效的目标场景。');
        body = createScopedCaseInputSchema.parse({
          commandId: commandId.current,
          kind: 'UI',
          requirementId: target.requirementId,
          requirementVersionId: target.requirementVersionId,
          scenario: { scenarioId },
          content: caseFields,
          ...(target.checkpoint && {
            checkpoint: {
              id: target.checkpoint.id,
              rowVersion: target.checkpoint.rowVersion,
            },
          }),
        });
        path = '/scoped-cases';
      }
      const response = await api(
        `/projects/${projectId}/assets${path}`,
        { method: target.asset ? 'PUT' : 'POST', body },
        assetReceiptSchema,
      );
      if (currentGeneration !== generation.current) return;
      await onSaved(response.asset);
      onClose();
    } catch (err) {
      if (currentGeneration !== generation.current) return;
      if (isUncertainMutationError(err)) {
        setUncertain(true);
        try {
          localStorage.setItem(
            recoveryKey,
            JSON.stringify({
              commandId: commandId.current,
              operation: pendingOperation.current,
            }),
          );
        } catch {
          setReceiptStatus(
            '无法在本浏览器保留标识，请抄下原commandId后再离开。',
          );
        }
      }
      setError(
        err instanceof z.ZodError
          ? err.issues
              .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
              .join('；')
          : describeError(err),
      );
    } finally {
      if (currentGeneration === generation.current) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  async function recover() {
    if (recovering) return;
    setRecovering(true);
    const currentGeneration = generation.current;
    setReceiptStatus(undefined);
    try {
      const receipt = await api(
        `/projects/${projectId}/assets/receipts/${commandId.current}?operation=${pendingOperation.current}`,
        {},
        assetOperationStatusSchema,
      );
      if (currentGeneration !== generation.current) return;
      if (
        receipt.commandId !== commandId.current ||
        receipt.operation !== pendingOperation.current
      )
        throw Error('原回执操作或标识不符，保持禁重发。');
      if (receipt.status === 'completed' && receipt.response) {
        if (receipt.response.asset.projectId !== projectId)
          throw Error('原回执项目不符，保持禁重发。');
        try {
          localStorage.removeItem(recoveryKey);
        } catch {
          /* The acknowledged ID remains visible in this modal. */
        }
        if (
          !target ||
          receipt.response.asset.kind !== 'UI' ||
          receipt.response.asset.targetType !== target.targetType ||
          (target.asset
            ? receipt.response.asset.id !== target.asset.id
            : receipt.response.asset.requirementBasis?.requirementId !==
              target.requirementId)
        ) {
          setUncertain(false);
          setKnownFailed(false);
          setError(undefined);
          setReceiptStatus(
            `原写入已完成：「${receipt.response.asset.title}」（${receipt.response.asset.id}），属于其他资产。请到对应范围查看，本窗口内容尚未保存。`,
          );
          commandId.current = crypto.randomUUID();
          if (target) pendingOperation.current = writeOperation(target);
          return;
        }
        setUncertain(false);
        await onSaved(receipt.response.asset);
        onClose();
      } else if (receipt.status === 'failed') {
        setKnownFailed(true);
        setReceiptStatus('原操作已失败，可继续编辑。');
      } else
        setReceiptStatus(
          receipt.status === 'pending'
            ? '原操作仍在处理。'
            : '暂未取得原回执。',
        );
    } catch (failure) {
      if (currentGeneration !== generation.current) return;
      setReceiptStatus(describeError(failure));
    } finally {
      if (currentGeneration === generation.current) setRecovering(false);
    }
  }
  return (
    <>
      <EditorDrawer
        open={target !== null}
        zIndex={uiLayers.dialog}
        title={
          target
            ? `${target.asset ? '编辑' : '新增'}${targetTypeLabels[target.targetType]}${target.asset ? ' · r' + target.asset.revisionNo : ''}`
            : '资产编辑'
        }
        width={850}
        onCancel={requestClose}
        closable={!pending}
        maskClosable={!pending}
        keyboard={!pending}
        footer={
          <Space>
            <Button disabled={pending} onClick={requestClose}>
              取消
            </Button>
            <Button
              type="primary"
              loading={pending}
              disabled={uncertain}
              onClick={() => form.submit()}
            >
              {target?.targetType === 'scenario'
                ? '保存场景'
                : '保存待评审用例'}
            </Button>
          </Space>
        }
        destroyOnHidden
      >
        {target && <p className="caption">{target.requirementTitle}</p>}
        {error && !uncertain && (
          <Alert
            type="error"
            title={error}
            showIcon
            className="section-alert"
          />
        )}
        <Form
          form={form}
          layout="vertical"
          onFinish={(values: Fields) => void save(values)}
        >
          {target?.targetType === 'scenario' &&
            !target.asset &&
            modules.length > 0 && (
              <Form.Item
                name="moduleId"
                label="所属模块"
                rules={[{ required: true }]}
              >
                <Select
                  labelRender={businessOptionLabel}
                  options={modules.map((module) => ({
                    label: module.title,
                    value: module.id,
                  }))}
                />
              </Form.Item>
            )}
          {target?.targetType === 'case' && !target.asset && (
            <Form.Item
              name="scenarioId"
              label="所属场景"
              rules={[{ required: true, message: '请选择目标场景' }]}
            >
              <Select
                labelRender={businessOptionLabel}
                showSearch
                optionFilterProp="label"
                disabled={pending || uncertain || Boolean(target.scenarioId)}
                options={(target.scenarios ?? []).map((scene) => ({
                  value: scene.id,
                  label: scene.title,
                }))}
              />
            </Form.Item>
          )}
          <Form.Item
            name="title"
            label={target?.targetType === 'scenario' ? '场景名称' : '用例名称'}
            rules={[
              {
                required: true,
                whitespace: true,
                max: 200,
                message: '请输入明确标题（不超过 200 字符）',
              },
            ]}
          >
            <Input disabled={pending || uncertain} maxLength={200} />
          </Form.Item>
          {target?.targetType === 'scenario' && (
            <Form.Item
              name="objective"
              label="场景业务目标"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: '请输入此场景的业务目标',
                },
              ]}
            >
              <Input.TextArea
                rows={4}
                disabled={pending || uncertain}
                maxLength={100000}
              />
            </Form.Item>
          )}
          {target?.targetType === 'case' && (
            <UiAssertionFields disabled={pending || uncertain} />
          )}
          {target?.targetType === 'case' && (
            <Form.Item
              name="testPoint"
              label="测试点"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: '请输入可独立判断的测试点',
                },
              ]}
            >
              <Input.TextArea
                rows={3}
                disabled={pending || uncertain}
                maxLength={100000}
              />
            </Form.Item>
          )}
          {target && (
            <Form.Item
              name="preconditions"
              label={
                target?.targetType === 'scenario'
                  ? '共享前提（每行一项）'
                  : '用例前提（每行一项）'
              }
            >
              <Input.TextArea rows={3} disabled={pending || uncertain} />
            </Form.Item>
          )}
          {target?.targetType === 'case' && (
            <Form.List
              name="steps"
              rules={[
                {
                  validator: async (_rule, steps: unknown) => {
                    if (!Array.isArray(steps) || !steps.length)
                      throw new Error('请至少添加一个业务步骤。');
                  },
                },
              ]}
            >
              {(fields, { add, remove, move }, { errors }) => (
                <section aria-label="业务步骤">
                  <Typography.Title level={5}>业务步骤</Typography.Title>
                  {fields.map(({ key, name, ...field }, index) => (
                    <div key={key} className="panel pad mb">
                      <Space wrap className="mb">
                        <strong>步骤 {index + 1}</strong>
                        <Button
                          size="small"
                          disabled={pending || uncertain || index === 0}
                          onClick={() => move(index, index - 1)}
                        >
                          上移
                        </Button>
                        <Button
                          size="small"
                          disabled={
                            pending || uncertain || index === fields.length - 1
                          }
                          onClick={() => move(index, index + 1)}
                        >
                          下移
                        </Button>
                        <Button
                          size="small"
                          danger
                          disabled={pending || uncertain || fields.length === 1}
                          onClick={() => remove(name)}
                        >
                          移除
                        </Button>
                      </Space>
                      <Form.Item
                        {...field}
                        name={[name, 'action']}
                        label="业务动作"
                        rules={[
                          {
                            required: true,
                            whitespace: true,
                            message: '请输入需要执行的业务动作',
                          },
                        ]}
                      >
                        <Input.TextArea
                          rows={2}
                          disabled={pending || uncertain}
                          maxLength={10000}
                        />
                      </Form.Item>
                      <Form.Item
                        {...field}
                        name={[name, 'expected']}
                        label="逐步预期（可选）"
                      >
                        <Input.TextArea
                          rows={2}
                          disabled={pending || uncertain}
                          maxLength={10000}
                        />
                      </Form.Item>
                    </div>
                  ))}
                  <Form.ErrorList errors={errors} />
                  <Button
                    className="mb"
                    icon={<PlusOutlined />}
                    disabled={pending || uncertain || fields.length >= 100}
                    onClick={() => add({ action: '' })}
                  >
                    添加业务步骤
                  </Button>
                </section>
              )}
            </Form.List>
          )}
          {target?.targetType === 'case' && (
            <Form.Item
              name="expected"
              label="用例整体预期"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: '请输入可以判断的业务预期',
                },
              ]}
            >
              <Input.TextArea
                rows={4}
                disabled={pending || uncertain}
                maxLength={100000}
              />
            </Form.Item>
          )}
        </Form>
        <Typography.Title level={5}>资料依据</Typography.Title>
        <Space direction="vertical" style={{ width: '100%' }}>
          {basis.map((item, index) => (
            <div className="panel pad" key={index}>
              <Space wrap className="mb">
                <Select
                  aria-label={`依据类型 ${index + 1}`}
                  value={item.kind}
                  disabled={pending || uncertain || Boolean(item.objectId)}
                  options={Object.entries(basisKinds).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                  onChange={(kind: Basis['kind']) =>
                    updateBasis(index, { kind })
                  }
                />
                <Select
                  aria-label={`可读状态 ${index + 1}`}
                  value={item.readability}
                  disabled={pending || uncertain}
                  options={Object.entries(readabilityLabels).map(
                    ([value, label]) => ({ value, label }),
                  )}
                  onChange={(readability: Basis['readability']) =>
                    updateBasis(index, { readability })
                  }
                />
                <Button
                  aria-label={`移除依据 ${index + 1}`}
                  danger
                  icon={<DeleteOutlined />}
                  disabled={pending || uncertain}
                  onClick={() => {
                    setBasis((current) =>
                      current.filter((_, at) => at !== index),
                    );
                  }}
                />
              </Space>
              <Input
                aria-label={`依据说明 ${index + 1}`}
                placeholder="填写依据名称或具体说明"
                value={item.description}
                maxLength={4000}
                disabled={pending || uncertain}
                onChange={(event) =>
                  updateBasis(index, { description: event.target.value })
                }
              />
              <Input
                className="mt"
                aria-label={`依据定位 ${index + 1}`}
                placeholder="章节、页码或其他定位（可选）"
                value={item.locator ?? ''}
                maxLength={2000}
                disabled={pending || uncertain}
                onChange={(event) =>
                  updateBasis(index, { locator: event.target.value })
                }
              />
            </div>
          ))}
          <Button
            icon={<PlusOutlined />}
            disabled={pending || uncertain || basis.length >= 100}
            onClick={() => {
              setBasis((current) => [
                ...current,
                {
                  kind: 'explicitStatement',
                  description: '',
                  readability: 'notChecked',
                },
              ]);
            }}
          >
            添加资料依据
          </Button>
        </Space>
        {target?.asset?.requirementBasis?.warning && (
          <Space wrap className="mt">
            <Checkbox
              checked={adoptCurrentBasis}
              disabled={pending || uncertain}
              onChange={(event) => {
                setAdoptCurrentBasis(event.target.checked);
              }}
            >
              已阅读并按当前需求资料修订
            </Checkbox>
            <Button
              size="small"
              href={publicLink(
                requirementMaterialsHref(projectId, target.requirementId),
              )}
            >
              查看当前资料
            </Button>
          </Space>
        )}
        {uncertain && (
          <Alert
            className="section-alert"
            type="warning"
            showIcon
            title={humanText(`原资产写入回执未知：${commandId.current}`)}
            description={
              <Space direction="vertical">
                <span role="status">
                  {receiptStatus ?? error ?? '请查询该笔写入结果。'}
                </span>
                <Button loading={recovering} onClick={() => void recover()}>
                  查询原资产写入回执
                </Button>
                {knownFailed && (
                  <Button
                    onClick={() => {
                      try {
                        localStorage.removeItem(recoveryKey);
                      } catch {}
                      commandId.current = crypto.randomUUID();
                      if (target)
                        pendingOperation.current = writeOperation(target);
                      setUncertain(false);
                      setKnownFailed(false);
                      setError(undefined);
                      setReceiptStatus(undefined);
                    }}
                  >
                    已知失败，继续编辑
                  </Button>
                )}
              </Space>
            }
          />
        )}
        {!uncertain && receiptStatus && (
          <p className="caption mt" role="status">
            {receiptStatus}
          </p>
        )}
      </EditorDrawer>
      <Modal
        open={discardOpen}
        zIndex={uiLayers.confirmation}
        title="当前资产有未保存的修改"
        onCancel={() => setDiscardOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setDiscardOpen(false)}>继续编辑</Button>
            <Button
              danger
              onClick={() => {
                setDiscardOpen(false);
                onClose();
              }}
            >
              放弃修改
            </Button>
            <Button
              type="primary"
              disabled={uncertain}
              onClick={() => {
                setDiscardOpen(false);
                form.submit();
              }}
            >
              保存
            </Button>
          </Space>
        }
      >
        {uncertain && <p>关闭后仍可查询原写入结果。</p>}
      </Modal>
    </>
  );
}
