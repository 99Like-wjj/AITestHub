import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from 'antd';
import { uiLayers } from './ui-layers';
import { z } from 'zod';
import {
  modelConnectionProbeReceiptSchema,
  type ModelConnectionObservation,
  type ModelConnectionProbeReceipt,
} from '../../../packages/contracts/src/model-connections';
import { api, ApiError, describeError, isUncertainMutationError } from './api';
import { currentIdentityOwner, identityContextEpoch } from './identity-context';

const pendingSchema = z.strictObject({ commandId: z.uuid() });
const labels = {
  connected: '已连通',
  failed: '最近调用未成功',
  pending: '调用中 / 待核对',
  testing: '正在测试',
  unknown: '测试结果未知',
};

export function ModelConnectionControl({
  serviceId,
  entryId,
  revision,
  enabled,
  observation,
  modelName,
  capabilityStatus,
  capabilityDetails,
  onTested,
}: {
  serviceId: string;
  entryId: string;
  revision: number;
  modelName: string;
  capabilityStatus: ReactNode;
  capabilityDetails: ReactNode;
  enabled: boolean;
  observation: ModelConnectionObservation | undefined;
  onTested: () => void;
}) {
  const ownerId = currentIdentityOwner();
  const scope = `${ownerId}:${serviceId}:${entryId}:${revision}`;
  const storageKey = `aitesthub:model-connection-test:${scope}`;
  const current = useRef(scope);
  const alive = useRef(true);
  current.current = scope;
  const [pending, setPending] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [storageError, setStorageError] = useState(false),
    [error, setError] = useState<string>(),
    [result, setResult] = useState<ModelConnectionProbeReceipt['probe'] | null>(
      null,
    );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const dispatching = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setDetailsOpen(false);
    setPending(null);
    setResult(null);
    setError(undefined);
    setBusy(false);
    setStorageError(false);
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved) setPending(pendingSchema.parse(JSON.parse(saved)).commandId);
    } catch {
      setStorageError(true);
    }
  }, [storageKey]);
  async function test() {
    if (
      !ownerId ||
      currentIdentityOwner() !== ownerId ||
      dispatching.current ||
      storageError
    )
      return;
    const epoch = identityContextEpoch(),
      expectedScope = scope;
    let commandId = pending;
    const isRead = commandId !== null;
    if (!commandId) {
      commandId = crypto.randomUUID();
      try {
        window.sessionStorage.setItem(
          storageKey,
          JSON.stringify({ commandId }),
        );
      } catch {
        setStorageError(true);
        return;
      }
      setPending(commandId);
    }
    dispatching.current = true;
    setBusy(true);
    setError(undefined);
    if (!isRead) setResult(null);
    try {
      const response = await api(
        `/admin/model-services/${serviceId}/connection-tests${isRead ? '/' + commandId : ''}`,
        isRead
          ? {}
          : {
              method: 'POST',
              body: {
                commandId,
                modelEntryId: entryId,
                serviceRevision: revision,
              },
              timeoutMs: 90_000,
            },
        modelConnectionProbeReceiptSchema,
      );
      if (
        !alive.current ||
        epoch !== identityContextEpoch() ||
        currentIdentityOwner() !== ownerId ||
        current.current !== expectedScope
      )
        return;
      const probe = response.probe;
      if (
        probe.commandId !== commandId ||
        probe.modelServiceId !== serviceId ||
        probe.modelEntryId !== entryId ||
        probe.serviceRevision !== revision
      )
        throw new ApiError(
          '连接测试回执不属于本次模型与配置修订，请查询原测试。',
          502,
          'RESPONSE_SCHEMA_MISMATCH',
        );
      setResult(probe);
      if (probe.state === 'connected' || probe.state === 'failed') {
        try {
          window.sessionStorage.removeItem(storageKey);
        } catch {
          /* The original terminal receipt remains safe to read again. */
        }
        setPending(null);
        onTested();
      }
    } catch (failure) {
      if (
        alive.current &&
        epoch === identityContextEpoch() &&
        currentIdentityOwner() === ownerId &&
        current.current === expectedScope
      ) {
        if (isRead || isUncertainMutationError(failure)) {
          setError(
            describeError(failure) +
              ' 原测试标识已保留，可查询结果；不会自动重新调用模型。',
          );
        } else {
          try {
            window.sessionStorage.removeItem(storageKey);
          } catch {
            /* A retained identifier can only recover the same request. */
          }
          setPending(null);
          setError(describeError(failure));
        }
      }
    } finally {
      dispatching.current = false;
      if (alive.current && current.current === expectedScope) setBusy(false);
    }
  }
  const state = busy
    ? 'testing'
    : (result?.state ?? (pending ? 'pending' : observation?.state));
  let statusText = state ? labels[state] : '未测试连接';
  if (storageError) statusText = '测试记录不可用';
  else if (error) statusText = pending ? '测试结果待核对' : '测试请求失败';
  else if (state === 'failed' && result) statusText = '测试失败';
  const statusCode =
    result?.state === 'failed' ? result.upstreamHttpStatus : null;
  const lastCall = observation
    ? new Date(observation.checkedAt).toLocaleString('zh-CN')
    : '暂无';
  const danger = Boolean(error || storageError || state === 'failed');
  const status = (
    <span
      className={`badge ${danger ? 'red' : state === 'connected' ? 'green' : ''}`}
    >
      {statusText}
      {statusCode ? ` · HTTP ${statusCode}` : ''}
    </span>
  );
  return (
    <div className="model-connection-control">
      <div className="model-connection-summary" role="status">
        {status}
      </div>
      <div className="model-connection-summary">{capabilityStatus}</div>
      <span className="caption model-connection-time" title={lastCall}>
        最近调用：{lastCall}
      </span>
      <div className="model-connection-actions">
        <button
          className="btn small"
          type="button"
          disabled={busy || storageError || (!pending && !enabled)}
          title={
            pending
              ? '查询已发起测试的结果'
              : '发送一次固定测试提示，不读取项目资料'
          }
          onClick={() => void test()}
        >
          {busy ? '正在核对…' : pending ? '查询测试结果' : '测试连接'}
        </button>
        <button
          type="button"
          className="model-connection-details-link"
          onClick={() => setDetailsOpen(true)}
        >
          查看详情
        </button>
      </div>
      <Modal
        title={`连接与能力 · ${modelName}`}
        open={detailsOpen}
        zIndex={uiLayers.dialog}
        footer={null}
        width={520}
        className="model-connection-dialog"
        onCancel={() => setDetailsOpen(false)}
      >
        <section>
          <h3>连接状态</h3>
          {status}
          {observation && <p>最近调用记录：{lastCall}</p>}
          {result && (
            <p>
              本次测试记录：{new Date(result.checkedAt).toLocaleString('zh-CN')}
            </p>
          )}
          {result?.code && (
            <p>
              结果代码：<code>{result.code}</code>
            </p>
          )}
          {result?.upstreamHttpStatus && (
            <p>上游 HTTP 状态：{result.upstreamHttpStatus}</p>
          )}
          {storageError && (
            <p>浏览器测试记录不可用，本次未发送；请恢复浏览器存储后再试。</p>
          )}
          {pending && !busy && (
            <p>原测试仍在执行或受理待核对，可使用“查询测试结果”读取原回执。</p>
          )}
          {result?.state === 'connected' && <p>基础连接已通过。</p>}
          {result?.state === 'failed' && (
            <p>未得到完整文字回复，请核对地址、模型 ID、Key 或输出配置。</p>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
        <section>
          <h3>能力验证</h3>
          {capabilityStatus}
          {capabilityDetails}
        </section>
      </Modal>
    </div>
  );
}
