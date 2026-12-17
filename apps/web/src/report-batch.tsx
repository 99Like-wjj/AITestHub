import { publicLink } from './business-numbers';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Skeleton, Table } from 'antd';
import type { z } from 'zod';
import {
  reportProblemBatchCountSchema,
  reportProblemBatchPreviewSchema,
  reportProblemBatchReceiptSchema,
} from '../../../packages/contracts/src/issues';
import { api, describeError } from './api';
import {
  ReportReceiptControl,
  useReportCommandRecovery,
} from './report-command-recovery';

type Preview = z.infer<typeof reportProblemBatchPreviewSchema>;
type Receipt = z.infer<typeof reportProblemBatchReceiptSchema>;

export function ReportBatchActions({
  projectId,
  reportId,
  reportRevisionId,
  allowed,
  archived,
  changedAt,
  excludeDraftResultIds,
  onChanged,
  issueHref,
}: {
  projectId: string;
  reportId: string;
  reportRevisionId: string;
  allowed: boolean;
  archived: boolean;
  changedAt: string;
  excludeDraftResultIds: readonly string[];
  onChanged: () => Promise<void>;
  issueHref: (id: string) => string;
}) {
  const base = '/projects/' + projectId + '/problems/report-batch';
  const [counted, setCounted] = useState<{
    revisionId: string;
    resultIds: string[];
  }>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<'preview' | 'confirm'>();
  const [preview, setPreview] = useState<Preview>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const previewRecovery = useReportCommandRecovery(
    projectId,
    'problems.preview-report-batch',
    reportId,
  );
  const confirmRecovery = useReportCommandRecovery(
    projectId,
    'problems.confirm-report-batch',
    reportId,
  );
  const recovering = Boolean(
    previewRecovery.commandId || confirmRecovery.commandId,
  );
  const draftIds = new Set(excludeDraftResultIds);
  const count =
    counted?.revisionId === reportRevisionId
      ? counted.resultIds.filter((id) => !draftIds.has(id)).length
      : undefined;

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ reportId, reportRevisionId });
    void api(
      base + '?' + query,
      { signal: controller.signal },
      reportProblemBatchCountSchema,
    )
      .then(({ resultIds }) => {
        if (!controller.signal.aborted)
          setCounted({ revisionId: reportRevisionId, resultIds });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCounted(undefined);
      });
    return () => controller.abort();
  }, [allowed, base, reportId, reportRevisionId, changedAt]);

  function acceptPreview(value: Preview, commandId: string | null) {
    if (value.previewId !== commandId || value.reportId !== reportId)
      throw new Error('预览与本次报告范围不一致。');
    setPreview(value);
  }

  async function acceptReceipt(value: Receipt) {
    if (
      value.reportId !== reportId ||
      (preview &&
        (value.previewId !== preview.previewId ||
          value.scopeDigest !== preview.scopeDigest))
    )
      throw new Error('原回执与本次报告范围不一致。');
    setReceipt(value);
    await onChanged();
  }

  async function prepare() {
    if (busy.current || !allowed) return;
    setOpen(true);
    setError(undefined);
    setPreview(undefined);
    setReceipt(undefined);
    if (recovering) return;
    busy.current = true;
    setPending('preview');
    const commandId = crypto.randomUUID();
    try {
      const value = await previewRecovery.send(commandId, async () => {
        const data = await api(
          base + '/preview',
          {
            method: 'POST',
            body: {
              reportId,
              reportRevisionId,
              commandId,
              excludeDraftResultIds,
            },
          },
          reportProblemBatchPreviewSchema,
        );
        if (data.reportRevisionId !== reportRevisionId)
          throw new Error('预览返回的报告修订与所选范围不一致。');
        return data;
      });
      acceptPreview(value, commandId);
    } catch (failure: unknown) {
      setError(describeError(failure));
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }

  async function confirm() {
    if (
      !preview ||
      !preview.eligibleCount ||
      preview.reportRevisionId !== reportRevisionId ||
      recovering ||
      busy.current
    )
      return;
    busy.current = true;
    setError(undefined);
    setPending('confirm');
    const commandId = crypto.randomUUID();
    try {
      const value = await confirmRecovery.send(commandId, () =>
        api(
          base + '/confirm',
          {
            method: 'POST',
            body: {
              previewId: preview.previewId,
              scopeDigest: preview.scopeDigest,
              commandId,
            },
          },
          reportProblemBatchReceiptSchema,
        ),
      );
      await acceptReceipt(value);
    } catch (failure: unknown) {
      setError(describeError(failure));
    } finally {
      setPending(undefined);
      busy.current = false;
    }
  }

  const excluded = preview?.items.filter((row) => row.reason !== null) ?? [];
  const results = new Map(receipt?.results.map((row) => [row.problemId, row]));
  function resultText(row: Receipt['results'][number]) {
    return row.issue ? (
      <a href={publicLink(issueHref(row.issue.id))}>
        {row.issue.number} ·{' '}
        {row.status === 'alreadyConfirmed' ? '已有缺陷' : '待认领'}
      </a>
    ) : row.status === 'skipped' ? (
      '已跳过'
    ) : (
      '范围已变化，请逐条核对'
    );
  }

  const title = archived
    ? '历史报告只读'
    : !allowed
      ? '项目测试人员可批量转缺陷'
      : count === 0
        ? '本轮没有可批量转缺陷的失败项'
        : undefined;
  const expired = Boolean(
    preview && preview.reportRevisionId !== reportRevisionId,
  );
  return (
    <>
      <span className="report-batch-entry" title={title}>
        <Button
          disabled={!allowed || (count === 0 && !recovering)}
          loading={pending === 'preview'}
          onClick={() => void prepare()}
        >
          {recovering
            ? '核对批量转缺陷'
            : '批量转缺陷（' + (archived ? 0 : (count ?? '…')) + '）'}
        </Button>
      </span>
      <Modal
        title="批量转缺陷"
        width={760}
        open={open}
        onCancel={() => setOpen(false)}
        footer={
          receipt ? (
            <Button onClick={() => setOpen(false)}>完成</Button>
          ) : undefined
        }
        okText="确认转为待认领"
        cancelText="取消"
        confirmLoading={pending === 'confirm'}
        okButtonProps={{
          disabled:
            !allowed ||
            !preview?.eligibleCount ||
            expired ||
            !!pending ||
            recovering,
        }}
        closable={!pending}
        maskClosable={!pending}
        keyboard={!pending}
        cancelButtonProps={{ disabled: !!pending }}
        onOk={() => void confirm()}
      >
        {error && <Alert type="error" showIcon title={error} />}
        {expired && !receipt && (
          <Alert
            type="warning"
            showIcon
            title="当前报告已更新，请重新预览本轮候选。"
            action={
              <Button
                size="small"
                onClick={() => void prepare()}
                disabled={!!pending || recovering}
              >
                重新预览
              </Button>
            }
          />
        )}
        <ReportReceiptControl
          recovery={previewRecovery}
          onCheck={() =>
            void previewRecovery.check(
              reportProblemBatchPreviewSchema,
              (value) => acceptPreview(value, previewRecovery.commandId),
              () => undefined,
            )
          }
        />
        <ReportReceiptControl
          recovery={confirmRecovery}
          onCheck={() =>
            void confirmRecovery.check(
              reportProblemBatchReceiptSchema,
              acceptReceipt,
              () => undefined,
            )
          }
        />
        {pending === 'preview' && <Skeleton active />}
        {preview && (
          <>
            <p>
              本轮报告 · 可转 {preview.eligibleCount} 项
              {preview.batchCount > 1 && ' · 分 ' + preview.batchCount + ' 批'}
              {' · '}转为待认领缺陷
            </p>
            <Table
              size="small"
              rowKey="resultId"
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={preview.items.filter((row) => row.reason === null)}
              columns={[
                {
                  title: '执行结果',
                  render: (_, row) => (
                    <div>
                      <strong>{row.title}</strong>
                      {row.observation && (
                        <p className="caption">{row.observation}</p>
                      )}
                    </div>
                  ),
                },
                {
                  title: receipt ? '提交结果' : '本次处理',
                  render: (_, row) => {
                    const result = row.problemId && results.get(row.problemId);
                    return result
                      ? resultText(result)
                      : (row.reason ?? '转为待认领');
                  },
                },
              ]}
            />
            {!receipt && excluded.length > 0 && (
              <details>
                <summary>查看未纳入的 {excluded.length} 项</summary>
                <ul>
                  {excluded.map((row) => (
                    <li key={row.resultId}>
                      {row.title} · {row.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {receipt && !preview && (
          <ul>
            {receipt.results.map((row) => (
              <li key={row.problemId}>{resultText(row)}</li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}
