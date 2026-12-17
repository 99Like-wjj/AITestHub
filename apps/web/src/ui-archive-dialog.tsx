import { businessNumber } from './business-numbers';
import { useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Space, Table, Typography } from 'antd';
import { z } from 'zod';
import { resultSubmissionReceiptSchema } from '../../../packages/contracts/src/domain';
import {
  archiveLocalEvidenceSchema,
  archiveLocalResultSchema,
  uiArchiveInputSchema,
  uiArchivePreviewSchema,
  uiArchiveReceiptSchema,
  uiArchiveResultReceiptSchema,
  uiArchiveResultSubmissionSchema,
} from '../../../packages/contracts/src/ui-archives';
import { api, ApiError, describeError, isUncertainMutationError } from './api';
import { previewUploadMediaType } from '../../../packages/contracts/src/file-preview';
import { fileReceiptSchema } from '../../../packages/contracts/src/files';
import type { Project } from './types';
import { uploadProjectFile } from './file-channel';
import { identityContextEpoch, currentIdentityOwner } from './identity-context';

const importSchema = z.strictObject({
  execution: uiArchiveInputSchema,
  results: z.array(archiveLocalResultSchema).min(1).max(10000),
  evidence: z.array(archiveLocalEvidenceSchema).max(100).default([]),
});
const archiveError = (failure: unknown) =>
  failure instanceof z.ZodError ||
  (failure instanceof ApiError && failure.code === 'READ_SCHEMA_MISMATCH')
    ? '暂时无法核对归档，请稍后重试。'
    : describeError(failure);
type ArchiveReceipt = z.infer<typeof resultSubmissionReceiptSchema>;
function completeReceipt(
  receipt: ArchiveReceipt,
  expected: number,
): receipt is ArchiveReceipt & { reportId: string } {
  return (
    Boolean(receipt.reportId) &&
    receipt.resultsAccepted === expected &&
    receipt.perItemResults.length === expected &&
    receipt.perItemResults.every((row) => row.status === 'accepted')
  );
}
type Preview = {
  digest: string;
  input: z.infer<typeof importSchema>;
  reply: z.infer<typeof uiArchivePreviewSchema>;
  registrationId: string;
  submissionId: string;
  owner: string | null;
  epoch: number;
};
export function UiArchiveDialog({
  project,
  open,
  onClose,
  onSaved,
}: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [uncertain, setUncertain] = useState<'archive' | 'submission'>();
  const [partialReceipt, setPartialReceipt] = useState<ArchiveReceipt>();
  const fileStatus = useRef<Record<string, string>>({});
  const registration = useRef<
    z.infer<typeof uiArchiveReceiptSchema> | undefined
  >(undefined);
  const busy = useRef(false);
  const sourceGeneration = useRef(0);
  const [readingFile, setReadingFile] = useState(false);

  async function chooseJson(file: File | undefined) {
    if (!file || busy.current) return;
    const generation = ++sourceGeneration.current;
    if (file.size > 16 * 1024 * 1024) {
      setReadingFile(false);
      setFileName(file.name);
      setText('');
      setPreview(undefined);
      setError('单份归档 JSON 最大 16 MiB。');
      return;
    }
    setReadingFile(true);
    setError(undefined);
    try {
      const content = await file.text();
      if (generation !== sourceGeneration.current) return;
      setFileName(file.name);
      setText(content);
      setPreview(undefined);
      if (!content.trim())
        setError('所选文件没有归档内容，请重新选择或粘贴 JSON。');
    } catch {
      if (generation !== sourceGeneration.current) return;
      setText('');
      setFileName(file.name);
      setError('无法读取选中的文件，请重新选择。');
    } finally {
      if (generation === sourceGeneration.current) setReadingFile(false);
    }
  }
  async function prepare() {
    if (busy.current || readingFile) return;
    if (!text.trim()) {
      setError('请选择归档 JSON 文件，或粘贴归档内容。');
      return;
    }
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      setError('无法读取这份 JSON，请检查内容或重新导出。');
      return;
    }
    const parsed = importSchema.safeParse(input);
    if (!parsed.success) {
      setError('请选择本地测试 Skill 导出的 UI 归档 JSON。');
      return;
    }
    const archive = parsed.data;
    const valid = new Map(
      archive.execution.items.map((item) => [
        item.localItemId,
        item.originalOutcome,
      ]),
    );
    if (
      new Set(archive.results.map((item) => item.localItemId)).size !==
        valid.size ||
      archive.results.length !== valid.size ||
      archive.results.some(
        (item) => item.originalOutcome !== valid.get(item.localItemId),
      )
    ) {
      setError('归档清单与结果明细不一致，请重新导出同一轮归档。');
      return;
    }
    busy.current = true;
    setWorking(true);
    setError(undefined);
    try {
      const owner = currentIdentityOwner(),
        epoch = identityContextEpoch();
      const reply = await api(
        `/projects/${project.id}/ui-archives/preview`,
        { method: 'POST', body: archive.execution, readOnly: true },
        uiArchivePreviewSchema,
      );
      if (owner !== currentIdentityOwner() || epoch !== identityContextEpoch())
        throw new Error('账号已切换，请重新选择归档范围。');
      setPreview({
        digest: reply.previewDigest,
        input: archive,
        reply,
        registrationId: crypto.randomUUID(),
        submissionId: crypto.randomUUID(),
        owner,
        epoch,
      });
    } catch (failure) {
      setError(archiveError(failure));
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }
  async function confirm() {
    if (!preview || busy.current || partialReceipt) return;
    const p = preview;
    busy.current = true;
    setWorking(true);
    setError(undefined);
    const checkIdentity = () => {
      if (
        p.owner !== currentIdentityOwner() ||
        p.epoch !== identityContextEpoch()
      )
        throw new Error('当前账号已变化，请核对原归档及交付回执。');
    };
    let dispatched: 'archive' | 'submission' | undefined;
    try {
      checkIdentity();
      if (uncertain === 'submission') {
        const runId = registration.current?.runId;
        if (!runId) throw new Error('缺少原归档轮次，请核对原登记回执。');
        const { receipt } = await api(
          `/projects/${project.id}/ui-archives/${runId}/result-receipts/${p.submissionId}`,
          {},
          uiArchiveResultReceiptSchema,
        );
        checkIdentity();
        if (receipt.submissionId !== p.submissionId)
          throw new Error('回执与本次提交不匹配，请核对原提交结果。');
        if (completeReceipt(receipt, p.input.results.length)) {
          setUncertain(undefined);
          setPreview(undefined);
          setText('');
          setFileName(undefined);
          setFiles([]);
          fileStatus.current = {};
          registration.current = undefined;
          onSaved(receipt.reportId);
          return;
        }
        setPartialReceipt(receipt);
        setUncertain(undefined);
        return;
      }
      if (!registration.current && uncertain === 'archive') {
        registration.current = await api(
          `/projects/${project.id}/ui-archives/receipts/${p.registrationId}`,
          {},
          uiArchiveReceiptSchema,
        );
        checkIdentity();
        setUncertain(undefined);
        return;
      }
      if (!registration.current) dispatched = 'archive';
      const archived =
        registration.current ??
        (await api(
          `/projects/${project.id}/ui-archives`,
          {
            method: 'POST',
            body: {
              commandId: p.registrationId,
              input: p.input.execution,
              previewDigest: p.digest,
            },
          },
          uiArchiveReceiptSchema,
        ));
      registration.current = archived;
      dispatched = undefined;
      const evidenceManifest = [];
      for (const { filename, ...item } of p.input.evidence) {
        checkIdentity();
        const file = files.find((candidate) => candidate.name === filename);
        const key = item.localEvidenceId;
        const stored = fileStatus.current[key];
        const pending =
          !file && !stored
            ? await api(
                '/files/register',
                {
                  method: 'POST',
                  body: {
                    projectId: project.id,
                    ownerScope: 'project',
                    runId: archived.runId,
                    localFileId: key,
                    sha256: item.sha256,
                    bytes: item.bytes,
                    originalName: filename,
                    mediaType: previewUploadMediaType(filename, ''),
                  },
                },
                fileReceiptSchema,
              )
            : null;
        const fileId = file
          ? (await uploadProjectFile(project.id, file, key, archived.runId)).id
          : (stored ?? pending?.file.id);
        if (!fileId) throw new Error('原证据登记回执缺失，请核对原件。');
        fileStatus.current[key] = fileId;
        evidenceManifest.push({ ...item, fileId });
      }
      const ids = new Map(
        archived.scope.items.map((item) => [item.localItemId, item.runItemId]),
      );
      const input = uiArchiveResultSubmissionSchema.parse({
        schemaVersion: 'ath.ui-archive-results.v1',
        runId: archived.runId,
        submissionId: p.submissionId,
        snapshotDigest: archived.scope.snapshotDigest,
        endedAt: p.input.execution.endedAt,
        items: p.input.results.map(({ localItemId, ...item }) => ({
          ...item,
          runItemId: ids.get(localItemId),
        })),
        evidenceManifest,
      });
      checkIdentity();
      dispatched = 'submission';
      const receipt = await api(
        `/projects/${project.id}/ui-archives/results`,
        { method: 'POST', body: input },
        resultSubmissionReceiptSchema,
      );
      checkIdentity();
      if (receipt.submissionId !== p.submissionId) {
        setUncertain('submission');
        setError('回执与本次提交不匹配，请核对原提交结果。');
        return;
      }
      if (!completeReceipt(receipt, p.input.results.length)) {
        setPartialReceipt(receipt);
        return;
      }
      setText('');
      setFileName(undefined);
      setPreview(undefined);
      setFiles([]);
      fileStatus.current = {};
      registration.current = undefined;
      onSaved(receipt.reportId);
    } catch (failure) {
      if (dispatched && isUncertainMutationError(failure)) {
        setUncertain(dispatched);
        setError('本次导入结果待核对。');
      } else if (
        uncertain &&
        failure instanceof ApiError &&
        failure.status === 404
      ) {
        setError('暂未查到本次导入的回执。');
      } else {
        setError(archiveError(failure));
      }
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }
  function close() {
    if (working) return;
    if (readingFile) {
      sourceGeneration.current += 1;
      setReadingFile(false);
    }
    if (partialReceipt) {
      setPartialReceipt(undefined);
      setText('');
      setFileName(undefined);
      setPreview(undefined);
      setFiles([]);
      fileStatus.current = {};
      registration.current = undefined;
    }
    onClose();
  }
  return (
    <Modal
      open={open}
      title="上传本地 UI 独立归档"
      width={820}
      onCancel={close}
      footer={
        partialReceipt ? <Button onClick={close}>关闭</Button> : undefined
      }
      confirmLoading={working}
      onOk={() => void (preview ? confirm() : prepare())}
      okText={
        uncertain
          ? '核对本次导入结果'
          : registration.current
            ? '继续导入'
            : preview
              ? '确认导入'
              : '核对归档'
      }
      okButtonProps={{
        disabled:
          readingFile || (!preview && !text.trim() && Boolean(fileName)),
      }}
      cancelText="返回"
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        {!preview && (
          <>
            <Typography.Text>
              导入本地 Skill 导出的归档 JSON，原始结果和证据将单独归档。
            </Typography.Text>
            <label>
              选择 JSON 文件{' '}
              <input
                type="file"
                accept=".json,application/json"
                disabled={working}
                onChange={(event) => void chooseJson(event.target.files?.[0])}
              />
            </label>
            {fileName && (
              <Typography.Text type="secondary">
                已选文件 · {fileName}
              </Typography.Text>
            )}
            <Input.TextArea
              rows={5}
              value={text}
              disabled={working}
              onChange={(event) => {
                sourceGeneration.current += 1;
                setReadingFile(false);
                setText(event.target.value);
                setFileName(undefined);
                setPreview(undefined);
                setError(undefined);
              }}
              placeholder="也可粘贴本地归档 JSON"
            />
            {error && <Alert type="error" title={error} showIcon />}
          </>
        )}
        {partialReceipt && preview && (
          <>
            <Alert
              type="warning"
              showIcon
              title={`已接收 ${partialReceipt.resultsAccepted} / ${preview.input.results.length} 条归档结果`}
              description="请在执行与报告核对本次归档记录及条目结果。"
            />
            <details className="caption">
              <summary>提交回执详情</summary>
              <p>
                提交编号{' '}
                <Typography.Text code copyable>
                  {businessNumber(partialReceipt.submissionId)}
                </Typography.Text>
              </p>
              {registration.current?.archiveId && (
                <p>
                  归档编号{' '}
                  <Typography.Text code copyable>
                    {businessNumber(registration.current.archiveId)}
                  </Typography.Text>
                </p>
              )}
              {registration.current && (
                <p>
                  执行编号{' '}
                  <Typography.Text code copyable>
                    {businessNumber(registration.current.runId)}
                  </Typography.Text>
                </p>
              )}
            </details>
          </>
        )}
        {preview && !partialReceipt && (
          <>
            {error && (
              <Alert
                type={uncertain ? 'warning' : 'error'}
                title={error}
                showIcon
              />
            )}
            <Typography.Text strong>
              {preview.input.execution.title} · {preview.reply.environment.name}
            </Typography.Text>
            {!registration.current && !uncertain && (
              <Button
                type="link"
                disabled={working}
                onClick={() => {
                  setPreview(undefined);
                  setFiles([]);
                  setError(undefined);
                }}
              >
                返回修改归档内容
              </Button>
            )}
            <Table
              rowKey="localItemId"
              pagination={{ pageSize: 8 }}
              size="small"
              dataSource={preview.reply.items}
              columns={[
                { title: '本地条目', dataIndex: 'title' },
                { title: '需求', dataIndex: 'requirementTitle' },
                { title: '原始判断', dataIndex: 'originalOutcome' },
                {
                  title: '用例引用',
                  render: (_, r) =>
                    r.matched ? '已匹配' : (r.matchReason ?? '本地条目'),
                },
              ]}
            />
            {preview.input.evidence.length > 0 && (
              <div>
                <label>
                  选择清单中的证据文件{' '}
                  <input
                    type="file"
                    multiple
                    disabled={working}
                    onChange={(event) =>
                      setFiles(Array.from(event.target.files ?? []))
                    }
                  />
                </label>
                <ul>
                  {preview.input.evidence.map((item) => (
                    <li key={item.localEvidenceId}>
                      {item.filename}
                      {fileStatus.current[item.localEvidenceId] ||
                      files.some((f) => f.name === item.filename)
                        ? ' · 已选择'
                        : ' · 待选择'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!registration.current && !working && !uncertain && (
              <Button onClick={() => setPreview(undefined)}>
                返回调整范围
              </Button>
            )}
          </>
        )}
      </Space>
    </Modal>
  );
}
