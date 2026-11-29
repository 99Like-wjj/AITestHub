import type { AiTaskStatus } from '../../../packages/contracts/src/conversations';
import type { AiRetryState } from './ai-retry-state';
import { AiRetryStatus } from './ai-retry-status';

const reasons = {
  rateLimited: '模型服务暂时限流',
  network: '模型连接暂时中断',
  timeout: '模型响应超时',
  serverUnavailable: '模型服务暂时不可用',
};
export function modelRetryState(
  task: AiTaskStatus['task'],
): AiRetryState | null {
  const retry = task.modelRetry;
  if (!retry || retry.phase === 'recovered') return null;
  const running = ['accepted', 'running'].includes(task.status);
  if (!running && retry.phase !== 'exhausted') return null;
  return {
    layer: 'model',
    phase:
      retry.phase === 'scheduled'
        ? 'waiting'
        : retry.phase === 'started'
          ? 'connecting'
          : 'exhausted',
    attempt: retry.retryNo,
    maxAttempts: retry.maxRetries,
    nextAttemptAt:
      retry.nextAttemptAt === null ? null : Date.parse(retry.nextAttemptAt),
    reason:
      retry.phase === 'exhausted'
        ? retry.stopReason === 'timeBudget'
          ? '已达到本次模型自动恢复时间上限。'
          : '已达到模型自动重试次数上限。'
        : retry.reason
          ? `${reasons[retry.reason]}；仅重试当前模型段，已完成工具回执保留。`
          : null,
  };
}
export function ModelRetryStatus({
  task,
  onCancel,
}: {
  task: AiTaskStatus['task'];
  onCancel?: () => void;
}) {
  const state = modelRetryState(task);
  return state ? (
    <AiRetryStatus state={state} {...(onCancel ? { onCancel } : {})} />
  ) : null;
}
