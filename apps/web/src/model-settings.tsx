import { businessOptionLabel, businessNumber } from './business-numbers';
import { EditorDrawer } from './editor-drawer';
import { useEffect, useRef, useState } from 'react';
import { Alert, Empty, Input, Modal, Select, Spin, Tabs } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  auxiliaryModelInputV2Schema,
  auxiliaryModelV2ReceiptSchema,
  availableModelV2ListSchema,
  modelCredentialV2Schema,
  modelDiscoveryV2InputSchema,
  modelDiscoveryV2ReceiptSchema,
  modelServiceCasV2Schema,
  modelServiceV2ListSchema,
  type ModelServiceV2,
  type AvailableModelV2,
} from '../../../packages/contracts/src/model-configuration-v2';
import {
  defaultModelAuthScheme,
  modelEndpointConfigurationIssue,
} from '../../../packages/contracts/src/model-protocol';
import { userSummarySchema } from '../../../packages/contracts/src/identity';
import { api, describeError } from './api';
import { useConfirmation } from './confirmation';
import { describeModelDiscoveryError } from './model-discovery-error';
import { ModelConnectionControl } from './model-connection-control';
import type { ModelConnectionObservation } from '../../../packages/contracts/src/model-connections';
import {
  currentIdentityOwner,
  identityContextEpoch,
  subscribeIdentityChanges,
} from './identity-context';
import { ExternalMcpAdminSettings } from './external-mcp-settings';

import { uiLayers } from './ui-layers';
import { RecoveryBlock } from './recovery-block';
import { registerNavigationBlocker } from './navigation-guard';
import {
  dispatchModelCommand,
  pendingModelCommands,
  prepareModelCommand,
  recoverModelCommand,
  type ModelCommandIntent,
  type ModelCommandOperation,
  type ModelCommandReceipt,
} from './model-configuration-command';
import {
  auxiliaryBindingUnavailable,
  credentialBindingChanged,
  emptyModelEntry,
  emptyServiceDraft,
  prepareServiceBody,
  protocolLabels,
  serviceDraft,
  type ModelServiceDraft,
} from './model-settings-values';
import './model-settings-v2.css';
import {
  AuxiliaryReadbackGuard,
  reconcileAuxiliarySnapshot,
  type AuxiliaryModelView,
} from './auxiliary-model-readback';
const userSearchSchema = z.strictObject({ users: z.array(userSummarySchema) });
type Auxiliary = z.infer<typeof auxiliaryModelV2ReceiptSchema>['auxiliary'];
const verificationLabels = {
  unverified: '尚未验证',
  partial: '部分验证',
  verified: '已验证',
  failed: '验证未通过',
};
const errorText = (failure: unknown) =>
  failure instanceof z.ZodError
    ? failure.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('；')
    : describeError(failure);
const scopesText = (scopes: string[]) =>
  scopes
    .map((scope) =>
      scope === 'syntheticPublicOnly'
        ? '公开资料或人工构造的样例'
        : '已授权的相关内部测试资料',
    )
    .join('、');
type VerificationProps = { model: Pick<AvailableModelV2, 'verification'> };

function VerificationStatus({ model }: VerificationProps) {
  return (
    <span
      className={`badge ${model.verification.status === 'failed' ? 'red' : model.verification.status === 'verified' ? 'green' : ''}`}
    >
      能力覆盖 · {verificationLabels[model.verification.status]}
    </span>
  );
}

function VerificationDetails({ model }: VerificationProps) {
  return (
    <>
      <div className="caption">
        最近逐项能力验证：
        {model.verification.checkedAt
          ? new Date(model.verification.checkedAt).toLocaleString('zh-CN')
          : '未执行'}
      </div>
      <div className="row wrap">
        {Object.entries(model.verification.checks).map(([name, status]) => (
          <span className="badge" key={name}>
            {name}：
            {status === 'passed'
              ? '通过'
              : status === 'failed'
                ? '失败'
                : '未验证'}
          </span>
        ))}
      </div>
    </>
  );
}

function Verification({ model }: VerificationProps) {
  return (
    <details className="model-verification">
      <summary>
        <VerificationStatus model={model} />
      </summary>
      <VerificationDetails model={model} />
    </details>
  );
}
export function AvailableModelList() {
  const [models, setModels] = useState<AvailableModelV2[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string>();
  const generation = useRef(0);
  async function load(signal?: AbortSignal) {
    const attempt = ++generation.current;
    setLoading(true);
    try {
      const result = await api(
        '/model-services',
        signal ? { signal } : {},
        availableModelV2ListSchema,
      );
      if (!signal?.aborted && attempt === generation.current) {
        setModels(result.models);
        setError(undefined);
      }
    } catch (failure) {
      if (!signal?.aborted && attempt === generation.current) {
        setModels([]);
        setError(errorText(failure));
      }
    } finally {
      if (!signal?.aborted && attempt === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      generation.current++;
    };
  }, []);
  return (
    <section className="model-settings-v2">
      <h2>可用模型</h2>
      {error && (
        <Alert
          className="section-alert"
          type="error"
          showIcon
          title={error}
          action={
            <button
              className="btn small"
              disabled={loading}
              onClick={() => void load()}
            >
              重新读取模型
            </button>
          }
        />
      )}
      {loading ? (
        <Spin />
      ) : !models.length ? (
        error ? null : (
          <Empty description="当前没有向本人开放的模型" />
        )
      ) : (
        <div className="model-row-list mt">
          {models.map((model) => (
            <article
              className="card pad"
              key={`${model.modelServiceId}:${model.modelEntryId}`}
            >
              <div className="between">
                <div>
                  <h2>{model.displayName || model.modelId}</h2>
                  <p className="caption">
                    {model.serviceName} · {protocolLabels[model.protocol]}
                  </p>
                </div>
                <span className={`badge ${model.available ? 'green' : ''}`}>
                  {model.available ? '凭据已配置' : '缺少凭据'}
                </span>
              </div>
              <p className="caption mt">
                资料范围 · {scopesText(model.allowedDataScopes)}
              </p>
              <details className="model-parameters">
                <summary>模型参数与能力</summary>
                <dl className="model-facts">
                  <div>
                    <dt>实际模型</dt>
                    <dd>{model.modelId}</dd>
                  </div>
                  <div>
                    <dt>服务地址</dt>
                    <dd>{model.baseUrl}</dd>
                  </div>
                  <div>
                    <dt>服务修订</dt>
                    <dd>r{model.serviceRevision}</dd>
                  </div>

                  <div>
                    <dt>上下文 / 最大输出</dt>
                    <dd>
                      {model.contextLimit ?? '未指定'} /{' '}
                      {model.maxOutput ?? '未指定'}
                    </dd>
                  </div>
                  <div>
                    <dt>强度</dt>
                    <dd>{model.effortValues.join('、') || '未配置'}</dd>
                  </div>
                </dl>
                <Verification model={model} />
              </details>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
function AllowedUserPicker({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState(''),
    [options, setOptions] = useState<{ value: string; label: string }[]>([]),
    [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api(
        `/users?search=${encodeURIComponent(search)}`,
        { signal: controller.signal },
        userSearchSchema,
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          setOptions((current) => {
            const byId = new Map(
              current.map((option) => [option.value, option]),
            );
            result.users
              .filter((user) => user.active)
              .forEach((user) =>
                byId.set(user.id, {
                  value: user.id,
                  label: `${user.displayName}（${user.account}）`,
                }),
              );
            return [...byId.values()];
          });
          setError(undefined);
        })
        .catch((failure) => {
          if (!controller.signal.aborted) setError(errorText(failure));
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search]);
  return (
    <>
      <Select
        labelRender={businessOptionLabel}
        aria-label="可使用此服务的账号"
        mode="multiple"
        showSearch
        filterOption={false}
        value={value}
        onChange={onChange}
        onSearch={setSearch}
        options={[
          ...options,
          ...value
            .filter((id) => !options.some((option) => option.value === id))
            .map((id) => ({
              value: id,
              label: `已授权账号 ${businessNumber(id, '无权查看')}`,
            })),
        ]}
        disabled={disabled}
        placeholder="搜索姓名或账号；空名单不向普通账号开放"
      />
      {error && (
        <div role="alert" className="model-error">
          {error}
        </div>
      )}
    </>
  );
}
function useConfigurationCommands(
  onReceipt: (receipt: ModelCommandReceipt) => void,
  onRecovered: () => void,
) {
  const [, setIdentityVersion] = useState(0),
    [pending, setPending] = useState(false),
    [error, setError] = useState<string>(),
    [records, setRecords] = useState<ModelCommandIntent[]>([]),
    [storageError, setStorageError] = useState<string>();
  const busy = useRef(false),
    mounted = useRef(true),
    owner = currentIdentityOwner();
  function refresh() {
    const actor = currentIdentityOwner();
    if (!actor) return;
    try {
      setRecords(pendingModelCommands(actor));
      setStorageError(undefined);
    } catch (failure) {
      setStorageError(errorText(failure));
    }
  }
  useEffect(() => {
    mounted.current = true;
    refresh();
    const stop = subscribeIdentityChanges(() => {
      setIdentityVersion((value) => value + 1);
      setError(undefined);
      setRecords([]);
    });
    const listener = () => refresh();
    window.addEventListener('storage', listener);
    return () => {
      mounted.current = false;
      stop();
      window.removeEventListener('storage', listener);
    };
  }, []);
  useEffect(() => {
    refresh();
  }, [owner]);
  async function run(
    operation: ModelCommandOperation,
    serviceId: string | null,
    path: string,
    method: 'POST' | 'PUT' | 'DELETE',
    build: (commandId: string) => Record<string, unknown>,
  ) {
    if (
      !owner ||
      currentIdentityOwner() !== owner ||
      busy.current ||
      records.length ||
      storageError
    )
      return null;
    build(crypto.randomUUID());
    const start = identityContextEpoch();
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const intent = prepareModelCommand(owner, operation, serviceId);
      refresh();
      const receipt = await dispatchModelCommand(
        intent,
        path,
        method,
        build(intent.commandId),
      );
      if (
        !mounted.current ||
        currentIdentityOwner() !== owner ||
        identityContextEpoch() !== start
      )
        return null;
      onReceipt(receipt);
      return receipt;
    } catch (failure) {
      if (
        mounted.current &&
        currentIdentityOwner() === owner &&
        identityContextEpoch() === start
      )
        setError(errorText(failure));
      return null;
    } finally {
      busy.current = false;
      if (mounted.current) {
        setPending(false);
        refresh();
      }
    }
  }
  async function recover(record: ModelCommandIntent) {
    if (!owner || busy.current || currentIdentityOwner() !== owner) return;
    const start = identityContextEpoch();
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const result = await recoverModelCommand(record);
      if (
        !mounted.current ||
        currentIdentityOwner() !== owner ||
        identityContextEpoch() !== start
      )
        return;
      if (result) {
        onReceipt(result);
        onRecovered();
      } else
        setError(
          '当前仍未查到确定回执，已保留原命令。不会重发或自动继续后续配置。',
        );
    } catch (failure) {
      if (
        mounted.current &&
        currentIdentityOwner() === owner &&
        identityContextEpoch() === start
      )
        setError(`${errorText(failure)}；保留原命令，不代表未执行。`);
    } finally {
      busy.current = false;
      if (mounted.current) {
        setPending(false);
        refresh();
      }
    }
  }
  return {
    run,
    recover,
    pending,
    error,
    records,
    storageError,
    blocked: !owner || pending || records.length > 0 || !!storageError,
  };
}
type ConfigurationCommands = ReturnType<typeof useConfigurationCommands>;
function ServiceEditor({
  initial,
  commands,
  onClose,
  onCredential,
}: {
  initial: ModelServiceV2 | null;
  commands: ConfigurationCommands;
  onClose: () => void;
  onCredential: (service: ModelServiceV2) => void;
}) {
  const confirm = useConfirmation();
  const [baseline, setBaseline] = useState(initial),
    [serviceId] = useState(() => initial?.id ?? crypto.randomUUID()),
    [draft, setDraft] = useState<ModelServiceDraft>(() =>
      initial ? serviceDraft(initial) : emptyServiceDraft(),
    ),
    [error, setError] = useState<string>(),
    [discovery, setDiscovery] = useState<z.infer<
      typeof modelDiscoveryV2ReceiptSchema
    > | null>(null),
    [discovering, setDiscovering] = useState(false);
  const [savedDraft, setSavedDraft] = useState(() =>
    JSON.stringify(initial ? serviceDraft(initial) : draft),
  );
  const dirty = JSON.stringify(draft) !== savedDraft;
  const alive = useRef(true),
    epoch = useRef(identityContextEpoch());
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () =>
      registerNavigationBlocker((proceed) => {
        if (commands.pending || discovering) return;
        if (!dirty) {
          onClose();
          proceed();
          return;
        }
        confirm({
          title: '放弃未保存的修改？',
          okText: '放弃修改',
          cancelText: '继续编辑',
          zIndex: uiLayers.confirmation,
          onOk: () => {
            onClose();
            proceed();
          },
        });
      }),
    [dirty, commands.pending, discovering, confirm, onClose],
  );
  function close() {
    if (commands.pending || discovering) return;
    if (dirty)
      confirm({
        title: '放弃未保存的修改？',
        okText: '放弃修改',
        cancelText: '继续编辑',
        zIndex: uiLayers.confirmation,
        onOk: onClose,
      });
    else onClose();
  }
  function patch<K extends keyof ModelServiceDraft>(
    key: K,
    value: ModelServiceDraft[K],
  ) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setDiscovery(null);
  }
  async function save() {
    setError(undefined);
    try {
      const result = await commands.run(
        baseline ? 'configuration.model-update' : 'configuration.model-create',
        serviceId,
        `/admin/model-services${baseline ? `/${serviceId}` : ''}`,
        baseline ? 'PUT' : 'POST',
        (commandId) =>
          prepareServiceBody(draft, commandId, serviceId, baseline),
      );
      if (
        result &&
        'modelService' in result &&
        alive.current &&
        epoch.current === identityContextEpoch()
      ) {
        setBaseline(result.modelService);
        const next = serviceDraft(result.modelService);
        setDraft(next);
        setSavedDraft(JSON.stringify(next));
      }
    } catch (failure) {
      setError(errorText(failure));
    }
  }
  async function discover() {
    if (!baseline || dirty || discovering || commands.blocked) return;
    const revision = baseline.serviceRevision;
    setDiscovering(true);
    setError(undefined);
    try {
      const result = await api(
        `/admin/model-services/${baseline.id}/discover-models`,
        {
          method: 'POST',
          body: modelDiscoveryV2InputSchema.parse({
            serviceRevision: revision,
          }),
        },
        modelDiscoveryV2ReceiptSchema,
      );
      if (alive.current && epoch.current === identityContextEpoch()) {
        if (
          result.modelServiceId !== baseline.id ||
          result.serviceRevision !== revision
        )
          throw new Error('模型发现回执不属于当前保存修订');
        setDiscovery(result);
      }
    } catch (failure) {
      if (alive.current && epoch.current === identityContextEpoch())
        setError(describeModelDiscoveryError(failure));
    } finally {
      if (alive.current) setDiscovering(false);
    }
  }
  function updateEntry(
    index: number,
    update: Partial<ModelServiceDraft['models'][number]>,
  ) {
    patch(
      'models',
      draft.models.map((row, position) =>
        position === index ? { ...row, ...update } : row,
      ),
    );
  }
  return (
    <EditorDrawer
      open
      title={baseline ? `编辑模型服务 · ${baseline.name}` : '添加模型服务'}
      width={860}
      zIndex={uiLayers.dialog}
      onCancel={close}
      destroyOnHidden
      closable={!commands.pending && !discovering}
      maskClosable={false}
      rootClassName="night-model-editor"
      footer={
        <div className="row model-dialog-actions">
          <button
            className="btn"
            disabled={commands.pending || discovering}
            onClick={close}
          >
            关闭
          </button>
          <button
            className="btn primary"
            disabled={commands.blocked || discovering || !dirty}
            onClick={() => void save()}
          >
            {commands.pending ? '正在提交…' : '保存服务与模型'}
          </button>
        </div>
      }
    >
      <div className="model-settings-v2">
        {(error || commands.error) && (
          <Alert
            className="section-alert"
            type="error"
            showIcon
            title={error || commands.error}
          />
        )}
        {commands.records.length > 0 && (
          <Alert
            className="section-alert"
            type="warning"
            showIcon
            title="原命令回执待核对"
            description="关闭后可从页面顶部恢复；不会重发或自动继续后续操作。"
          />
        )}
        <fieldset
          disabled={commands.blocked || discovering}
          className="model-fieldset"
        >
          <div className="model-formgrid">
            <label className="field-label">
              服务名称
              <input
                className="field"
                value={draft.name}
                maxLength={200}
                onChange={(event) => patch('name', event.target.value)}
              />
            </label>
            <label className="field-label">
              接口协议
              <Select
                value={draft.protocol}
                disabled={commands.blocked || discovering}
                onChange={(protocol) => {
                  patch('protocol', protocol);
                  patch('authScheme', defaultModelAuthScheme(protocol));
                }}
                options={Object.entries(protocolLabels).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </label>
            <label className="field-label model-span">
              API 地址（基础地址或当前协议完整终点）
              <input
                className="field"
                type="url"
                placeholder="https://…"
                value={draft.baseUrl}
                maxLength={2048}
                onChange={(event) => patch('baseUrl', event.target.value)}
              />
              <details className="caption">
                <summary>地址格式说明</summary>
                可填写 https://example.invalid/v1 或所选协议的
                /chat/completions、/responses、/messages
                完整地址。保留部署前缀；模型发现读取同基础地址的
                /models，不会重复追加终点。
              </details>
              {modelEndpointConfigurationIssue(
                draft.baseUrl,
                draft.protocol,
              ) && (
                <span role="alert" className="caption">
                  {modelEndpointConfigurationIssue(
                    draft.baseUrl,
                    draft.protocol,
                  )}
                </span>
              )}
            </label>
            <label className="field-label model-span">
              备注
              <textarea
                className="field"
                rows={1}
                value={draft.note}
                maxLength={2000}
                onChange={(event) => patch('note', event.target.value)}
              />
            </label>
          </div>
          <details className="mt">
            <summary>高级鉴权设置</summary>
            <p className="caption">
              默认 Messages 使用 x-api-key，其余使用
              Bearer；只有上游明确要求时修改。
            </p>
            <Select
              aria-label="鉴权方式"
              disabled={commands.blocked || discovering}
              value={draft.authScheme}
              onChange={(authScheme) => patch('authScheme', authScheme)}
              options={[
                { value: 'bearer', label: 'Authorization: Bearer' },
                { value: 'xApiKey', label: 'x-api-key' },
              ]}
            />
          </details>
          <div className="model-key-summary mt">
            <span className="badge">
              {baseline?.hasCredential ? 'API Key 已配置' : 'API Key 未配置'}
            </span>
            {!baseline && (
              <span className="caption">先保存服务，再配置 Key。</span>
            )}
            {baseline && !dirty && (
              <button
                className="btn small"
                type="button"
                onClick={() => onCredential(baseline)}
              >
                <KeyOutlined />{' '}
                {baseline.hasCredential ? '更新 Key' : '配置 Key'}
              </button>
            )}
          </div>
          {baseline?.hasCredential &&
            credentialBindingChanged(baseline, draft) && (
              <p className="caption mt">
                修改地址、协议或鉴权方式会保留当前
                Key；如需替换或撤销，请使用独立的 Key 操作。
              </p>
            )}
          <div className="between mt">
            <h2>模型列表</h2>
            <div className="row wrap">
              <button
                className="btn small"
                type="button"
                disabled={!baseline || dirty || commands.blocked || discovering}
                onClick={() => void discover()}
              >
                <ReloadOutlined /> {discovering ? '正在获取…' : '获取模型列表'}
              </button>
              <button
                className="btn small"
                type="button"
                disabled={draft.models.length >= 200}
                onClick={() =>
                  patch('models', [...draft.models, emptyModelEntry()])
                }
              >
                <PlusOutlined /> 手动添加模型
              </button>
            </div>
          </div>
          {discovery && (
            <div className="notice mt">
              <strong>上游返回 {discovery.models.length} 个模型</strong>
              <div className="model-discovery-list">
                {discovery.models.map((row) => (
                  <div className="between" key={row.modelId}>
                    <span>
                      {row.displayName || row.modelId}
                      <small className="caption"> · {row.modelId}</small>
                    </span>
                    <button
                      className="btn small"
                      type="button"
                      disabled={draft.models.length >= 200}
                      onClick={() =>
                        patch('models', [
                          ...draft.models,
                          {
                            ...emptyModelEntry(),
                            modelId: row.modelId,
                            displayName: row.displayName || row.modelId,
                          },
                        ])
                      }
                    >
                      加入配置
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="model-entry-list">
            {draft.models.length > 0 && (
              <p className="caption">
                开始 AI 任务前，需填写模型实际支持的上下文 Token 上限。
              </p>
            )}
            {!draft.models.length && (
              <p className="caption">
                尚未配置模型。保存服务与 Key 后可获取模型列表或手动添加。
              </p>
            )}
            {draft.models.map((row, index) => (
              <section className="model-entry-card" key={row.id}>
                <div className="between">
                  <strong>模型 {index + 1}</strong>
                  <div className="row">
                    <label className="checkrow">
                      <input
                        type="checkbox"
                        checked={row.enabled}
                        onChange={(event) =>
                          updateEntry(index, { enabled: event.target.checked })
                        }
                      />
                      启用
                    </label>
                    <button
                      className="btn small danger"
                      type="button"
                      onClick={() =>
                        patch(
                          'models',
                          draft.models.filter((item) => item.id !== row.id),
                        )
                      }
                    >
                      <DeleteOutlined /> 移除
                    </button>
                  </div>
                </div>
                <div className="model-formgrid mt">
                  <label className="field-label">
                    菜单显示名
                    <input
                      className="field"
                      value={row.displayName}
                      maxLength={200}
                      placeholder="留空时使用实际模型标识"
                      onChange={(event) =>
                        updateEntry(index, { displayName: event.target.value })
                      }
                    />
                  </label>
                  <label className="field-label">
                    实际模型标识
                    <input
                      className="field"
                      value={row.modelId}
                      maxLength={200}
                      placeholder="上游实际 model ID"
                      onChange={(event) =>
                        updateEntry(index, { modelId: event.target.value })
                      }
                    />
                  </label>
                  <label className="field-label">
                    上下文上限（Token）
                    <input
                      className="field"
                      type="number"
                      min={1}
                      step={1}
                      value={row.contextLimit ?? ''}
                      placeholder="未指定"
                      onChange={(event) =>
                        updateEntry(index, {
                          contextLimit:
                            event.target.value === ''
                              ? null
                              : event.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                  <label className="field-label">
                    最大输出
                    <input
                      className="field"
                      type="number"
                      min={1}
                      step={1}
                      value={row.maxOutput ?? ''}
                      placeholder="未指定"
                      onChange={(event) =>
                        updateEntry(index, {
                          maxOutput:
                            event.target.value === ''
                              ? null
                              : event.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                  <label className="field-label">
                    支持的强度（可选）
                    <Select
                      mode="tags"
                      allowClear
                      disabled={commands.blocked || discovering}
                      tokenSeparators={[',', '，']}
                      value={row.effortValues}
                      onChange={(effortValues: string[]) =>
                        updateEntry(index, {
                          effortValues,
                          defaultEffort:
                            row.defaultEffort &&
                            effortValues.includes(row.defaultEffort)
                              ? row.defaultEffort
                              : null,
                        })
                      }
                      placeholder="可留空，仅填写上游明确支持的值"
                    />
                  </label>
                  <label className="field-label">
                    默认强度（可选）
                    <Select
                      allowClear
                      disabled={commands.blocked || discovering}
                      value={row.defaultEffort}
                      onChange={(effort) =>
                        updateEntry(index, { defaultEffort: effort ?? null })
                      }
                      options={[
                        ...row.effortValues,
                        ...(row.defaultEffort &&
                        !row.effortValues.includes(row.defaultEffort)
                          ? [row.defaultEffort]
                          : []),
                      ].map((value) => ({ value, label: value }))}
                      placeholder="未指定"
                    />
                  </label>
                </div>
                <details className="model-entry-metadata">
                  <summary>模型行标识</summary>
                  <code>{businessNumber(row.id)}</code>
                </details>
              </section>
            ))}
          </div>
          <div className="model-formgrid mt">
            <label className="field-label">
              访问权限
              <Select
                labelRender={businessOptionLabel}
                disabled={commands.blocked || discovering}
                value={draft.accessPolicy}
                onChange={(accessPolicy) => patch('accessPolicy', accessPolicy)}
                options={[
                  { value: 'restricted', label: '仅指定账号' },
                  { value: 'allActive', label: '全部有效账号' },
                ]}
              />
            </label>
            <label className="checkrow">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => patch('enabled', event.target.checked)}
              />
              启用此服务
            </label>
            {draft.accessPolicy === 'restricted' && (
              <div className="field-label model-span">
                授权账号
                <AllowedUserPicker
                  value={draft.allowedUserIds}
                  onChange={(value) => patch('allowedUserIds', value)}
                  disabled={commands.blocked || discovering}
                />
              </div>
            )}
          </div>
          <div className="mt">
            <strong>辅助分析可用的资料范围</strong>
            <p className="caption">
              用于辅助分析的资料发送许可；AI
              工作台按输入框中选择的访问模式读取资料。
            </p>
            {(
              ['syntheticPublicOnly', 'authorizedRelevantTestData'] as const
            ).map((scope) => (
              <label className="checkrow" key={scope}>
                <input
                  type="checkbox"
                  checked={draft.allowedDataScopes.includes(scope)}
                  onChange={(event) =>
                    patch(
                      'allowedDataScopes',
                      event.target.checked
                        ? [...draft.allowedDataScopes, scope]
                        : draft.allowedDataScopes.filter(
                            (value) => value !== scope,
                          ),
                    )
                  }
                />
                {scopesText([scope])}
              </label>
            ))}
          </div>
          {baseline?.models.some((row) => row.removedAt) && (
            <p className="caption mt">
              此服务保留 {baseline.models.filter((row) => row.removedAt).length}{' '}
              条已移除模型历史；不会重新启用或更改既有任务。
            </p>
          )}
        </fieldset>
      </div>
    </EditorDrawer>
  );
}
function AuxiliarySettings({
  editService,
  services,
  commands,
  recovered,
  onDirty,
}: {
  editService: (service: ModelServiceV2) => void;
  services: ModelServiceV2[];
  commands: ConfigurationCommands;
  recovered: Auxiliary | null;
  onDirty: (dirty: boolean) => void;
}) {
  const [view, setView] = useState<AuxiliaryModelView>({
      configuration: null,
      draft: null,
    }),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string>();
  const guard = useRef(new AuxiliaryReadbackGuard());
  const { configuration, draft } = view;
  const setDraft = (next: Auxiliary) =>
    setView((current) => ({ ...current, draft: next }));
  useEffect(() => {
    const controller = new AbortController();
    const ticket = guard.current.begin();
    void api(
      '/admin/auxiliary-model',
      { signal: controller.signal },
      auxiliaryModelV2ReceiptSchema,
    )
      .then((result) => {
        if (!controller.signal.aborted && guard.current.current(ticket)) {
          setView((current) =>
            reconcileAuxiliarySnapshot(current, result.auxiliary, 'read'),
          );
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted && guard.current.current(ticket))
          setError(errorText(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted && guard.current.current(ticket))
          setLoading(false);
      });
    return () => {
      controller.abort();
      guard.current.invalidate();
    };
  }, []);
  useEffect(() => {
    if (recovered) {
      guard.current.invalidate();
      setLoading(false);
      setView((current) =>
        reconcileAuxiliarySnapshot(current, recovered, 'receipt'),
      );
    }
  }, [recovered]);
  useEffect(
    () =>
      subscribeIdentityChanges(() => {
        guard.current.invalidate();
        setView({ configuration: null, draft: null });
        setLoading(false);
        setError('当前身份已变化，请重新读取辅助模型配置。');
      }),
    [],
  );
  useEffect(() => {
    onDirty(
      !!configuration &&
        !!draft &&
        JSON.stringify(configuration) !== JSON.stringify(draft),
    );
  }, [configuration, draft, onDirty]);
  if (loading) return <Spin />;
  if (!configuration || !draft)
    return (
      <Alert type="error" showIcon title={error || '辅助模型配置不可读'} />
    );
  const service = services.find((item) => item.id === draft.modelServiceId),
    row = service?.models.find((item) => item.id === draft.modelEntryId),
    unavailable = auxiliaryBindingUnavailable(services, draft);
  async function save() {
    if (!draft || unavailable) return;
    setError(undefined);
    try {
      const result = await commands.run(
        'configuration.model-auxiliary-set',
        null,
        '/admin/auxiliary-model',
        'PUT',
        (commandId) =>
          auxiliaryModelInputV2Schema.parse({ ...draft, commandId }),
      );
      if (result && 'auxiliary' in result) {
        guard.current.invalidate();
        setView((current) =>
          reconcileAuxiliarySnapshot(current, result.auxiliary, 'receipt'),
        );
      }
    } catch (failure) {
      setError(errorText(failure));
    }
  }
  const choices = services
    .filter((item) => !item.removedAt)
    .map((item) => ({
      value: item.id,
      label: `${item.name}${!item.enabled ? '（已停用）' : !item.hasCredential ? '（缺少凭据）' : ''}`,
    }));
  if (
    draft.modelServiceId &&
    !choices.some((option) => option.value === draft.modelServiceId)
  )
    choices.push({
      value: draft.modelServiceId,
      label: '原服务绑定不可用（保留原值）',
    });
  const rows =
    service?.models
      .filter((item) => !item.removedAt)
      .map((item) => ({
        value: item.id,
        label: `${item.displayName || item.modelId}${!item.enabled ? '（已停用）' : ''}`,
      })) ?? [];
  if (
    draft.modelEntryId &&
    !rows.some((option) => option.value === draft.modelEntryId)
  )
    rows.push({
      value: draft.modelEntryId,
      label: '原模型行绑定不可用（保留原值）',
    });
  return (
    <section className="card pad model-settings-v2">
      <h2>系统辅助模型</h2>
      <p className="caption mt">
        此模型用于查重、名称精简、SQL 辅助审核和缺陷建议。
      </p>
      {error && (
        <Alert type="error" showIcon title={error} className="section-alert" />
      )}
      {view.readbackConflict && (
        <Alert
          type="error"
          showIcon
          title="相同行版本的辅助配置不一致，未覆盖当前表单。"
          className="section-alert"
        />
      )}
      <fieldset className="model-fieldset" disabled={commands.blocked}>
        <label className="checkrow mt">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) =>
              setDraft({ ...draft, enabled: event.target.checked })
            }
          />
          启用系统辅助模型
        </label>
        <div className="model-formgrid mt">
          <label className="field-label">
            服务
            <Select
              labelRender={businessOptionLabel}
              allowClear
              disabled={commands.blocked}
              value={draft.modelServiceId}
              options={choices}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  modelServiceId: value ?? null,
                  modelEntryId: null,
                  effort: null,
                })
              }
            />
          </label>
          <label className="field-label">
            具体模型
            <Select
              labelRender={businessOptionLabel}
              allowClear
              value={draft.modelEntryId}
              options={rows}
              disabled={!draft.modelServiceId || commands.blocked}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  modelEntryId: value ?? null,
                  effort: null,
                })
              }
            />
          </label>
          <label className="field-label">
            强度
            <Select
              allowClear
              disabled={commands.blocked}
              value={draft.effort}
              options={[
                ...(row?.effortValues ?? []),
                ...(draft.effort && !row?.effortValues.includes(draft.effort)
                  ? [draft.effort]
                  : []),
              ].map((value) => ({ value, label: value }))}
              onChange={(value) =>
                setDraft({ ...draft, effort: value ?? null })
              }
            />
          </label>
        </div>
        {service && !service.removedAt && (
          <div className="model-scope-line">
            <span>
              服务资料范围 · {scopesText(service.allowedDataScopes) || '未开放'}
            </span>
            <button
              type="button"
              className="btn small"
              onClick={() => editService(service)}
            >
              配置服务
            </button>
          </div>
        )}
        {unavailable && (
          <Alert
            className="section-alert"
            type="warning"
            showIcon
            title="当前绑定不可用"
            description="启用时须选有效服务、凭据、模型行和受支持强度；也可保留原绑定并关闭辅助模型。不会自动替换配置。"
          />
        )}
        <button
          className="btn primary mt"
          disabled={
            commands.blocked ||
            unavailable ||
            JSON.stringify(draft) === JSON.stringify(configuration)
          }
          onClick={() => void save()}
        >
          保存辅助配置
        </button>
      </fieldset>
    </section>
  );
}
export function PlatformModelSettings() {
  const [tab, setTab] = useState('services');
  const [viewEntry, setViewEntry] = useState<{
    serviceId: string;
    entryId: string;
  }>();
  const confirm = useConfirmation();
  const [services, setServices] = useState<ModelServiceV2[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string>(),
    [editor, setEditor] = useState<{
      key: string;
      service: ModelServiceV2 | null;
    } | null>(null),
    [credential, setCredential] = useState<ModelServiceV2 | null>(null),
    [credentialValue, setCredentialValue] = useState(''),
    [credentialError, setCredentialError] = useState<string>(),
    [auxiliaryDirty, setAuxiliaryDirty] = useState(false),
    [auxiliary, setAuxiliary] = useState<Auxiliary | null>(null);
  const generation = useRef(0),
    owner = currentIdentityOwner();
  const [connections, setConnections] = useState<ModelConnectionObservation[]>(
    [],
  );
  function received(receipt: ModelCommandReceipt) {
    generation.current++;
    setLoading(false);
    if ('modelService' in receipt)
      setServices((current) => [
        ...current.filter((item) => item.id !== receipt.modelService.id),
        current.find(
          (item) =>
            item.id === receipt.modelService.id &&
            item.rowVersion > receipt.modelService.rowVersion,
        ) ?? receipt.modelService,
      ]);
    else setAuxiliary(receipt.auxiliary);
  }
  const commands = useConfigurationCommands(received, () => {
    setEditor(null);
    setCredential(null);
    setCredentialValue('');
    void load();
  });
  async function load(signal?: AbortSignal, silent = false) {
    const attempt = ++generation.current,
      start = identityContextEpoch();
    if (!silent) setLoading(true);
    try {
      const response = await api(
        '/admin/model-services',
        signal ? { signal } : {},
        modelServiceV2ListSchema,
      );
      if (
        !signal?.aborted &&
        attempt === generation.current &&
        start === identityContextEpoch()
      ) {
        setServices(response.services);
        setConnections(response.connections ?? []);
        setError(undefined);
      }
    } catch (failure) {
      if (
        !signal?.aborted &&
        attempt === generation.current &&
        start === identityContextEpoch()
      )
        setError(errorText(failure));
    } finally {
      if (!signal?.aborted && attempt === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      generation.current++;
    };
  }, []);
  useEffect(
    () =>
      subscribeIdentityChanges(() => {
        setEditor(null);
        setViewEntry(undefined);
        setCredential(null);
        setCredentialValue('');
        setServices([]);
        setConnections([]);
        setAuxiliary(null);
        generation.current++;
      }),
    [],
  );
  useEffect(() => {
    if (editor || (!credential && !auxiliaryDirty && !commands.pending)) return;
    return registerNavigationBlocker((proceed) => {
      if (commands.pending) return;
      if (credentialValue || auxiliaryDirty)
        confirm({
          title: '放弃未保存的修改？',
          okText: '放弃修改',
          cancelText: '继续编辑',
          zIndex: uiLayers.confirmation,
          onOk: () => {
            setCredentialValue('');
            setCredential(null);
            proceed();
          },
        });
      else {
        setCredentialValue('');
        setCredential(null);
        proceed();
      }
    });
  }, [
    editor,
    credential,
    credentialValue,
    auxiliaryDirty,
    commands.pending,
    confirm,
  ]);
  function credentialClose() {
    if (commands.pending) return;
    setCredentialValue('');
    setCredentialError(undefined);
    setCredential(null);
  }
  async function saveCredential() {
    if (!credential) return;
    setCredentialError(undefined);
    const value = credentialValue;
    setCredentialValue('');
    try {
      const result = await commands.run(
        'configuration.model-credential-set',
        credential.id,
        `/admin/model-services/${credential.id}/credential`,
        'PUT',
        (commandId) =>
          modelCredentialV2Schema.parse({
            commandId,
            rowVersion: credential.rowVersion,
            credential: value,
          }),
      );
      if (result && 'modelService' in result) {
        setCredential(null);
      }
    } catch (failure) {
      setCredentialError(errorText(failure));
    }
  }
  const inspectedService = services.find(
      (v) => v.id === viewEntry?.serviceId && !v.removedAt,
    ),
    inspectedModel = inspectedService?.models.find(
      (v) => v.id === viewEntry?.entryId && !v.removedAt,
    );
  async function action(service: ModelServiceV2, kind: 'remove' | 'revoke') {
    await commands.run(
      kind === 'remove'
        ? 'configuration.model-remove'
        : 'configuration.model-credential-revoke',
      service.id,
      `/admin/model-services/${service.id}${kind === 'revoke' ? '/credential' : ''}`,
      'DELETE',
      (commandId) =>
        modelServiceCasV2Schema.parse({
          commandId,
          rowVersion: service.rowVersion,
        }),
    );
  }
  return (
    <div className="model-settings-v2">
      {(error || commands.error || commands.storageError) && (
        <Alert
          className="section-alert"
          type="error"
          showIcon
          title={error || commands.error || commands.storageError}
          action={
            error && (
              <button
                className="btn small"
                disabled={loading || commands.pending}
                onClick={() => void load()}
              >
                重新读取服务
              </button>
            )
          }
        />
      )}
      {commands.records.length > 0 && (
        <RecoveryBlock
          variant="pending"
          title="核对模型配置操作"
          description="取得原回执后，请重新打开当前配置核对实际状态。"
        >
          {commands.records.map((record) => (
            <div className="between model-recovery-row" key={record.commandId}>
              <code>
                {record.operation} · {businessNumber(record.commandId)}
              </code>
              <button
                className="btn small"
                disabled={commands.pending}
                onClick={() => void commands.recover(record)}
              >
                查询原回执
              </button>
            </div>
          ))}
        </RecoveryBlock>
      )}
      <Tabs
        className="model-sections"
        activeKey={tab}
        onChange={setTab}
        tabBarExtraContent={
          tab === 'services' ? (
            <button
              className="btn primary"
              disabled={commands.blocked || loading}
              onClick={() =>
                setEditor({ key: crypto.randomUUID(), service: null })
              }
            >
              <PlusOutlined /> 添加模型服务
            </button>
          ) : null
        }
        items={[
          {
            key: 'services',
            label: '模型服务',
            children: (
              <>
                {loading ? (
                  <Spin />
                ) : !services.filter((item) => !item.removedAt).length ? (
                  error ? null : (
                    <Empty description="尚未添加模型服务" />
                  )
                ) : (
                  <div className="model-service-list">
                    {services
                      .filter((item) => !item.removedAt)
                      .map((service) => (
                        <section className="card pad" key={service.id}>
                          <div className="between">
                            <div>
                              <h2 title={service.name}>{service.name}</h2>
                              <div className="row wrap model-service-tags">
                                <span className="badge">
                                  {protocolLabels[service.protocol]}
                                </span>
                                <span
                                  className={`badge ${service.enabled ? 'green' : ''}`}
                                >
                                  {service.enabled ? '已启用' : '已停用'}
                                </span>
                                <span className="badge">
                                  {service.hasCredential
                                    ? '凭据已配置'
                                    : '缺少凭据'}
                                </span>
                                <span className="caption">
                                  r{service.serviceRevision}
                                </span>
                              </div>
                            </div>
                            <div className="row wrap">
                              <button
                                className="btn small"
                                disabled={commands.blocked}
                                onClick={() =>
                                  setEditor({
                                    key: crypto.randomUUID(),
                                    service,
                                  })
                                }
                              >
                                <EditOutlined /> 编辑
                              </button>
                              <button
                                className="btn small"
                                disabled={commands.blocked}
                                onClick={() => {
                                  setCredential(service);
                                  setCredentialValue('');
                                  setCredentialError(undefined);
                                }}
                              >
                                <KeyOutlined /> API Key
                              </button>
                              <button
                                className="btn small danger"
                                disabled={
                                  commands.blocked || !service.hasCredential
                                }
                                onClick={() =>
                                  confirm({
                                    title: `撤销「${service.name}」的 API Key？`,
                                    content:
                                      '此服务在配置新 Key 前将无法接收新请求。',
                                    danger: true,
                                    okText: '撤销凭据',
                                    cancelText: '取消',
                                    zIndex: uiLayers.confirmation,
                                    onOk: () => action(service, 'revoke'),
                                  })
                                }
                              >
                                撤销凭据
                              </button>
                              <button
                                className="btn small danger"
                                disabled={commands.blocked}
                                onClick={() =>
                                  confirm({
                                    title: `移除服务「${service.name}」？`,
                                    content:
                                      '新任务将无法选择此服务，历史消息和用量记录仍可查看。',
                                    danger: true,
                                    okText: '移除服务',
                                    cancelText: '取消',
                                    zIndex: uiLayers.confirmation,
                                    onOk: () => action(service, 'remove'),
                                  })
                                }
                              >
                                <DeleteOutlined /> 移除
                              </button>
                            </div>
                          </div>
                          {service.note && (
                            <p className="caption mt">{service.note}</p>
                          )}
                          <p className="model-endpoint mt">{service.baseUrl}</p>
                          <div className="model-table-scroll mt">
                            <table className="table model-service-table">
                              <colgroup>
                                <col />
                                <col />
                                <col />
                              </colgroup>
                              <thead>
                                <tr>
                                  <th>模型与标识</th>
                                  <th>Token 上限</th>
                                  <th>连接与能力</th>
                                </tr>
                              </thead>
                              <tbody>
                                {!service.models.some(
                                  (row) => !row.removedAt,
                                ) && (
                                  <tr>
                                    <td colSpan={3}>
                                      <span className="caption">
                                        尚未配置模型。保存连接与 Key
                                        后，可编辑服务并获取列表或手动添加。
                                      </span>
                                    </td>
                                  </tr>
                                )}
                                {service.models
                                  .filter((row) => !row.removedAt)
                                  .map((row) => (
                                    <tr key={row.id}>
                                      <td>
                                        <div className="model-summary-label">
                                          <strong
                                            title={
                                              row.displayName || row.modelId
                                            }
                                          >
                                            {row.displayName || row.modelId}
                                          </strong>
                                          <span className="caption">
                                            {row.enabled ? '已启用' : '已停用'}
                                          </span>
                                        </div>
                                        <code
                                          className="model-summary-id"
                                          title={row.modelId}
                                        >
                                          {row.modelId}
                                        </code>
                                      </td>
                                      <td>
                                        <div className="caption">
                                          上下文 {row.contextLimit ?? '未指定'}{' '}
                                          · 输出 {row.maxOutput ?? '未指定'}
                                        </div>
                                        <button
                                          type="button"
                                          className="model-parameter-link"
                                          title={`查看 ${row.displayName || row.modelId} 的完整参数`}
                                          onClick={() =>
                                            setViewEntry({
                                              serviceId: service.id,
                                              entryId: row.id,
                                            })
                                          }
                                        >
                                          参数详情 <RightOutlined />
                                        </button>
                                      </td>
                                      <td>
                                        <ModelConnectionControl
                                          key={`${service.serviceRevision}:${row.id}`}
                                          serviceId={service.id}
                                          entryId={row.id}
                                          modelName={
                                            row.displayName || row.modelId
                                          }
                                          capabilityStatus={
                                            <VerificationStatus model={row} />
                                          }
                                          capabilityDetails={
                                            <VerificationDetails model={row} />
                                          }
                                          revision={service.serviceRevision}
                                          enabled={
                                            service.enabled &&
                                            service.hasCredential &&
                                            row.enabled
                                          }
                                          observation={connections.find(
                                            (connection) =>
                                              connection.modelServiceId ===
                                                service.id &&
                                              connection.modelEntryId ===
                                                row.id &&
                                              connection.serviceRevision ===
                                                service.serviceRevision,
                                          )}
                                          onTested={() =>
                                            void load(undefined, true)
                                          }
                                        />
                                      </td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                          <p className="caption mt">
                            {service.accessPolicy === 'allActive'
                              ? '全部有效账号'
                              : `指定 ${service.allowedUserIds.length} 个账号`}{' '}
                            · {scopesText(service.allowedDataScopes)}
                          </p>
                        </section>
                      ))}
                  </div>
                )}
              </>
            ),
          },
          {
            key: 'auxiliary',
            label: '系统辅助模型',
            children: (
              <AuxiliarySettings
                editService={(service) =>
                  setEditor({ key: crypto.randomUUID(), service })
                }
                services={services}
                commands={commands}
                recovered={auxiliary}
                onDirty={setAuxiliaryDirty}
              />
            ),
          },
          {
            key: 'external',
            label: '外部 MCP 服务',
            children: <ExternalMcpAdminSettings />,
          },
        ]}
      />
      {editor && owner && (
        <ServiceEditor
          key={`${owner}:${editor.key}`}
          initial={editor.service}
          commands={commands}
          onClose={() => setEditor(null)}
          onCredential={(service) => {
            setEditor(null);
            setCredential(service);
            setCredentialValue('');
            setCredentialError(undefined);
          }}
        />
      )}
      <Modal
        open={!!credential}
        title={
          credential
            ? `安全配置 API Key · ${credential.name}`
            : '安全配置 API Key'
        }
        centered
        width={610}
        zIndex={uiLayers.nestedDialog}
        maskClosable={false}
        closable={!commands.pending}
        onCancel={credentialClose}
        onOk={() => void saveCredential()}
        confirmLoading={commands.pending}
        okButtonProps={{ disabled: commands.blocked || !credentialValue }}
        okText="保存 Key"
        cancelText="取消"
        className="model-config-modal"
      >
        <div className="model-settings-v2">
          <p className="caption">
            当前为已保存的服务设置 Key。保存、关闭或身份变化时会清空输入。
          </p>
          {credential && (
            <dl className="model-facts">
              <div>
                <dt>接收地址</dt>
                <dd>{credential.baseUrl}</dd>
              </div>
              <div>
                <dt>协议 / 鉴权</dt>
                <dd>
                  {protocolLabels[credential.protocol]} /{' '}
                  {credential.authScheme}
                </dd>
              </div>
              <div>
                <dt>服务修订</dt>
                <dd>r{credential.serviceRevision}</dd>
              </div>
            </dl>
          )}
          {(credentialError || commands.error) && (
            <Alert
              className="section-alert"
              type="error"
              showIcon
              title={credentialError || commands.error}
            />
          )}
          <label className="field-label">
            新的 API Key
            <Input.Password
              autoComplete="new-password"
              visibilityToggle={false}
              value={credentialValue}
              disabled={commands.blocked}
              onChange={(event) => setCredentialValue(event.target.value)}
              onPressEnter={() => {
                if (credentialValue && !commands.blocked) void saveCredential();
              }}
            />
          </label>
        </div>
      </Modal>
      <EditorDrawer
        open={!!inspectedModel}
        width={580}
        onCancel={() => setViewEntry(undefined)}
        footer={null}
        title="模型参数"
      >
        {inspectedModel && inspectedService && (
          <div className="model-settings-v2">
            <h2>{inspectedModel.displayName || inspectedModel.modelId}</h2>
            <dl className="model-facts">
              <div>
                <dt>模型标识</dt>
                <dd>{inspectedModel.modelId}</dd>
              </div>
              <div>
                <dt>服务</dt>
                <dd>
                  {inspectedService.name} · r{inspectedService.serviceRevision}
                </dd>
              </div>
              <div>
                <dt>服务地址</dt>
                <dd>{inspectedService.baseUrl}</dd>
              </div>
              <div>
                <dt>协议</dt>
                <dd>{protocolLabels[inspectedService.protocol]}</dd>
              </div>
              <div>
                <dt>鉴权方式</dt>
                <dd>
                  {inspectedService.authScheme === 'bearer'
                    ? 'Authorization: Bearer'
                    : 'x-api-key'}
                </dd>
              </div>
              <div>
                <dt>默认强度</dt>
                <dd>{inspectedModel.defaultEffort ?? '未指定'}</dd>
              </div>
              <div>
                <dt>资料范围</dt>
                <dd>{scopesText(inspectedService.allowedDataScopes)}</dd>
              </div>
              <div>
                <dt>上下文</dt>
                <dd>{inspectedModel.contextLimit ?? '未指定'}</dd>
              </div>
              <div>
                <dt>最大输出</dt>
                <dd>{inspectedModel.maxOutput ?? '未指定'}</dd>
              </div>
              <div>
                <dt>强度</dt>
                <dd>{inspectedModel.effortValues.join(' / ') || '未配置'}</dd>
              </div>
            </dl>
            <Verification model={inspectedModel} />
          </div>
        )}
      </EditorDrawer>
    </div>
  );
}
