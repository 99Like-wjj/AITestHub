import { publicLink } from './business-numbers';
import type { z } from 'zod';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Space } from 'antd';
import {
  requirementDeletionReferencesSchema,
  requirementDeletionPreviewSchema,
  requirementDeletionReceiptSchema,
  requirementDeletionReceiptLookupSchema,
} from '../../../packages/contracts/src/requirement-deletion';
import { api, ApiError, describeError } from './api';
import { uiLayers } from './ui-layers';
import { RecoveryBlock } from './recovery-block';
import {
  assertRequirementDeletePreview,
  browserDeletionStorage,
  deletionStorageChanged,
  readPendingRequirementDeletions,
  removePendingRequirementDeletion,
  requirementCanBeDeleted,
  recoverRequirementDeletion,
  submitRequirementDeletion,
} from './requirement-delete-state';
import type {
  DeletionPreview,
  DeletionReceipt,
  PendingRequirementDeletion,
} from './requirement-delete-state';

export function usePendingRequirementDeletions(
  userId: string,
  projectId: string | undefined,
) {
  const [value, setValue] = useState<{
    records: PendingRequirementDeletion[];
    error: string | undefined;
  }>({ records: [], error: undefined });
  useEffect(() => {
    const update = () => {
      try {
        setValue({
          records: projectId
            ? readPendingRequirementDeletions(
                browserDeletionStorage(),
                userId,
                projectId,
              )
            : [],
          error: undefined,
        });
      } catch {
        setValue({
          records: [],
          error:
            '原删除提交恢复记录暂时无法读取，已停用新的删除操作。请恢复浏览器本地存储后刷新。',
        });
      }
    };
    update();
    window.addEventListener(deletionStorageChanged, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(deletionStorageChanged, update);
      window.removeEventListener('storage', update);
    };
  }, [userId, projectId]);
  return {
    ...value,
    records: value.records.filter(
      (record) => record.userId === userId && record.projectId === projectId,
    ),
  };
}
export interface RequirementDeleteTarget {
  requirementId: string;
  name?: string;
  session: string;
  recovery?: PendingRequirementDeletion;
}
const fileActions = {
  deleteExclusiveFile: '删除文件',
  retainReferencedFile: '保留文件和引用',
  deleteResourceKeepSharedBytes: '移除此处的文件，共享原件保留',
};
export function RequirementDeleteDialog({
  userId,
  projectId,
  tester,
  blocked,
  target,
  onClose,
  onViewHistory,
  onArchive,
  onDeleted,
}: {
  userId: string;
  projectId: string;
  tester: boolean;
  blocked: boolean;
  target: RequirementDeleteTarget;
  onClose: () => void;
  onViewHistory: () => void;
  onArchive?: () => void;
  onDeleted: (requirementId: string) => void;
}) {
  const [original] = useState(() => {
    try {
      return (
        target.recovery ??
        readPendingRequirementDeletions(
          browserDeletionStorage(),
          userId,
          projectId,
        ).find((item) => item.requirementId === target.requirementId)
      );
    } catch {
      return target.recovery;
    }
  });
  const command = useRef(original?.commandId ?? crypto.randomUUID());
  const [references, setReferences] =
    useState<z.infer<typeof requirementDeletionReferencesSchema>>();
  const [referenceError, setReferenceError] = useState<string>();
  const [preview, setPreview] = useState<DeletionPreview | null>(null),
    [receipt, setReceipt] = useState<DeletionReceipt | null>(null),
    [uncertain, setUncertain] = useState(!!original),
    [pending, setPending] = useState(false),
    [error, setError] = useState<string>(),
    [notice, setNotice] = useState<string>(),
    [now, setNow] = useState(Date.now);
  const busy = useRef(false),
    alive = useRef(true),
    reader = useRef<AbortController | null>(null),
    acknowledged = useRef(false);
  const rejectedRecord = useRef<PendingRequirementDeletion | null>(null);
  const context = `${userId}:${projectId}:${tester}:${target.session}:${target.requirementId}`,
    current = useRef(context);
  current.current = context;
  const active = (origin: string) =>
    alive.current && current.current === origin;
  const record: PendingRequirementDeletion = {
    userId,
    projectId,
    requirementId: target.requirementId,
    commandId: command.current,
  };
  const base = `/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(target.requirementId)}`;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      reader.current?.abort();
    };
  }, []);
  useEffect(() => {
    setReferences(undefined);
    setReferenceError(undefined);
    if (
      !preview?.protectedHistory ||
      !tester ||
      preview.requirementId !== target.requirementId
    )
      return;
    const controller = new AbortController();
    void api(
      base + '/deletion-references',
      { signal: controller.signal },
      requirementDeletionReferencesSchema,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.requirementId !== preview.requirementId)
          throw Error('关联记录与需求不匹配，请重新查看。');
        setReferences(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setReferenceError(describeError(failure));
      });
    return () => controller.abort();
  }, [preview, base, tester, target.requirementId]);
  useEffect(() => {
    if (!preview) return;
    const remaining = Date.parse(preview.expiresAt) - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining + 10);
    return () => clearTimeout(timer);
  }, [preview]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!original && tester && !blocked) void loadPreview();
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  async function loadPreview() {
    if (busy.current || uncertain || receipt || !tester || blocked) return;
    const origin = context,
      controller = new AbortController();
    reader.current = controller;
    busy.current = true;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    setPreview(null);
    try {
      if (rejectedRecord.current) {
        removePendingRequirementDeletion(
          browserDeletionStorage(),
          rejectedRecord.current,
        );
        rejectedRecord.current = null;
      }
      const pendingRecords = readPendingRequirementDeletions(
          browserDeletionStorage(),
          userId,
          projectId,
        ),
        existing = pendingRecords.find(
          (item) => item.requirementId === target.requirementId,
        );
      if (existing) {
        command.current = existing.commandId;
        if (active(origin)) {
          setUncertain(true);
          setNotice('此需求已有原删除提交待核对，未发出新的删除。');
        }
        return;
      }
      const value = assertRequirementDeletePreview(
        target.requirementId,
        await api(
          `${base}/delete-preview`,
          { signal: controller.signal },
          requirementDeletionPreviewSchema,
        ),
      );
      if (active(origin) && !controller.signal.aborted) {
        command.current = crypto.randomUUID();
        setPreview(value);
        setNow(Date.now());
      }
    } catch (failure) {
      if (active(origin) && !controller.signal.aborted)
        setError(describeError(failure));
    } finally {
      busy.current = false;
      if (active(origin)) setPending(false);
    }
  }
  function known(value: DeletionReceipt, origin: string) {
    if (!active(origin)) return;
    setReceipt(value);
    setUncertain(false);
    setPreview(null);
    setError(undefined);
    setNotice(undefined);
    if (!acknowledged.current) {
      acknowledged.current = true;
      onDeleted(value.requirementId);
    }
  }
  async function commit() {
    if (
      !preview ||
      !requirementCanBeDeleted(preview) ||
      Date.parse(preview.expiresAt) <= Date.now() ||
      busy.current ||
      uncertain ||
      receipt ||
      !tester ||
      blocked
    )
      return;
    const origin = context;
    busy.current = true;
    setPending(true);
    setError(undefined);
    const outcome = await submitRequirementDeletion({
      record,
      preview,
      storage: browserDeletionStorage(),
      send: (input) =>
        api(
          `${base}/delete`,
          { method: 'POST', body: input },
          requirementDeletionReceiptSchema,
        ),
    });
    busy.current = false;
    if (!active(origin)) return;
    setPending(false);
    if (outcome.state === 'completed') known(outcome.receipt, origin);
    else {
      setError(outcome.message);
      if (outcome.state === 'unknown') {
        setUncertain(true);
        setPreview(null);
      } else if (outcome.state === 'rejected') {
        rejectedRecord.current = record;
        setPreview(null);
        setError('删除影响已变化，请重新查看。');
      }
    }
  }
  async function recover() {
    if (busy.current || !tester) return;
    const origin = context,
      controller = new AbortController();
    reader.current = controller;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const confirmed = await recoverRequirementDeletion({
        record: { ...record, commandId: command.current },
        storage: browserDeletionStorage(),
        read: () =>
          api(
            `${base}/deletion-receipts/${encodeURIComponent(command.current)}`,
            { signal: controller.signal },
            requirementDeletionReceiptLookupSchema,
          ),
      });
      if (active(origin) && !controller.signal.aborted)
        known(confirmed, origin);
    } catch (failure) {
      if (active(origin) && !controller.signal.aborted)
        setError(
          failure instanceof ApiError && failure.status === 404
            ? '暂未查询到原删除回执，不代表未受理或未删除。保留原标识继续只读核对，不重新提交。'
            : describeError(failure),
        );
    } finally {
      busy.current = false;
      if (active(origin)) setPending(false);
    }
  }
  if (!tester) return null;
  const expired = preview ? Date.parse(preview.expiresAt) <= now : false;
  const allowed = preview && requirementCanBeDeleted(preview);
  const retained = preview?.files.filter(
    (file) => file.action !== 'deleteExclusiveFile',
  ).length;
  return (
    <Modal
      open
      centered
      title={
        uncertain
          ? '核对删除结果'
          : receipt
            ? '删除完成'
            : `永久删除「${target.name ?? '需求'}」？`
      }
      width={650}
      zIndex={uiLayers.dialog}
      onCancel={() => {
        if (!pending) onClose();
      }}
      closable={!pending}
      mask={{ closable: false }}
      keyboard={!pending}
      footer={
        <Space wrap>
          <Button autoFocus disabled={pending} onClick={onClose}>
            {uncertain || receipt ? '关闭' : '取消'}
          </Button>
          {uncertain ? (
            <Button
              type="primary"
              loading={pending}
              onClick={() => void recover()}
            >
              核对删除结果
            </Button>
          ) : (
            !receipt && (
              <>
                {(expired || (!preview && error)) && (
                  <Button
                    disabled={pending || blocked}
                    onClick={() => void loadPreview()}
                    loading={pending && !preview}
                  >
                    重新查看删除影响
                  </Button>
                )}
                {preview && !allowed && onArchive && (
                  <Button
                    type="primary"
                    disabled={blocked || pending}
                    onClick={onArchive}
                  >
                    归档需求
                  </Button>
                )}
                {allowed && (
                  <Button
                    danger
                    type="primary"
                    loading={pending}
                    disabled={blocked || expired}
                    onClick={() => void commit()}
                  >
                    永久删除
                  </Button>
                )}
              </>
            )
          )}
        </Space>
      }
    >
      {pending && !preview && !receipt && !uncertain && (
        <p role="status">正在读取删除影响…</p>
      )}
      {error && !uncertain && (
        <Alert type="error" showIcon className="section-alert" title={error} />
      )}
      {notice && !uncertain && (
        <p className="caption mt" role="status">
          {notice}
        </p>
      )}
      {uncertain && (
        <RecoveryBlock
          variant="pending"
          title="删除结果待核对"
          reference={command.current}
          description={notice ?? error ?? '请查询原删除结果。'}
        />
      )}
      {receipt && (
        <div className="notice mt" role="status">
          <p>
            {target.name ? `已永久删除「${target.name}」` : '需求已永久删除。'}
          </p>
          <details>
            <summary>回执详情</summary>
            <p>
              {new Date(receipt.deletedAt).toLocaleString('zh-CN')} · 删除{' '}
              {receipt.removedVersionCount} 个资料版本
            </p>
            <p>
              后台清理 {receipt.exclusiveFileCount} 个文件，保留{' '}
              {receipt.retainedFileCount} 个被引用的文件。
            </p>
          </details>
        </div>
      )}
      {preview && (
        <>
          {allowed ? (
            <p>
              将删除此需求及 {preview.versionCount}{' '}
              个资料版本。删除后无法在平台找回。
            </p>
          ) : (
            <div>
              <p>
                此需求有受保护的历史或引用，无法永久删除。
                {onArchive && '可归档以保留资料和记录。'}
              </p>
              <div className="between">
                <strong>资料版本 · {preview.versionCount} 个</strong>
                <Button type="link" onClick={onViewHistory}>
                  查看版本历史
                </Button>
              </div>
              {referenceError ? (
                <Alert
                  type="warning"
                  title="关联记录读取失败"
                  description={referenceError}
                />
              ) : !references ? (
                <p role="status">正在读取关联记录…</p>
              ) : (
                <ul className="night-requirement-protections">
                  {references.materialLocked && <li>已锁定需求资料</li>}
                  {(
                    [
                      [
                        'UI 测试资产',
                        references.uiAssets,
                        '#cases?projectId=' +
                          projectId +
                          '&requirementId=' +
                          target.requirementId,
                      ],
                      [
                        '接口测试资产',
                        references.apiAssets,
                        '#api-regression?projectId=' +
                          projectId +
                          '&requirementId=' +
                          target.requirementId,
                      ],
                      ['计划修订', references.planRevisions],
                      ['测试资产修订', references.assetRevisions],
                      ['覆盖检查点', references.coverage],
                      [
                        '缺陷',
                        references.issues,
                        '#issues?projectId=' +
                          projectId +
                          '&requirementId=' +
                          target.requirementId,
                      ],
                      ['后续需求', references.successors],
                      ['知识修订', references.knowledgeRevisions],
                    ] as const
                  ).map(
                    ([label, count, href]) =>
                      count > 0 && (
                        <li key={label}>
                          {label} · {count} 条{' '}
                          {href && (
                            <Button
                              type="link"
                              size="small"
                              href={publicLink(href)}
                            >
                              查看{label}
                            </Button>
                          )}
                        </li>
                      ),
                  )}
                </ul>
              )}
              <p className="caption">
                仅展示有权查看的项目关联项，统计包含历史记录。其他受保护的引用仍会阻止删除。
              </p>
            </div>
          )}
          {allowed && Boolean(retained) && (
            <p>仍被引用或共享的 {retained} 个文件原件会保留。</p>
          )}
          {expired && (
            <p className="notice amber mt">删除影响已过期，请重新查看。</p>
          )}
          {preview.files.length > 0 && (
            <details className="mt">
              <summary>
                查看 {preview.files.length} 个关联文件
                {allowed ? '的处理方式' : ''}
              </summary>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>文件资源</th>
                      <th>实际处理</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.files.map((file) => (
                      <tr key={file.id}>
                        <td>{file.originalName}</td>
                        <td>{allowed ? fileActions[file.action] : '保留'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}
