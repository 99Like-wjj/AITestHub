import { businessOptionLabel, publicLink } from './business-numbers';
import { useEffect, useState } from 'react';

import {
  Alert,
  Button,
  Checkbox,
  Collapse,
  Form,
  Input,
  Radio,
  Modal,
  Select,
  Space,
  Tag,
} from 'antd';
import { BugOutlined, LinkOutlined } from '@ant-design/icons';
import { z } from 'zod';
import {
  fileReportIssueInputSchema,
  reportRetestDraftSchema,
  fileReportIssueReceiptSchema,
  issueListResponseSchema,
  reportIssueAssigneesSchema,
  resultRetestInputSchema,
  resultRetestListSchema,
  resultRetestReceiptSchema,
  type ReportProblemReviewScope,
} from '../../../packages/contracts/src/issues';
import type { reportFactsSchema } from '../../../packages/contracts/src/ui-results';
import type { ReportHandling } from '../../../packages/contracts/src/report-handling';
import { api, describeError } from './api';
import { BeijingTime } from './beijing-time';
import { CommandDialog, useBusinessCommand } from './business-command';
import { EvidenceGallery, type EvidenceGalleryItem } from './evidence-gallery';
import { evidenceDocumentFileSchema } from '../../../packages/contracts/src/evidence-document';
import {
  EvidenceCanvasEditor,
  EvidenceCanvasPreview,
  canvasFileReference,
  emptyCanvas,
  type CanvasValue,
} from './evidence-canvas';
import { severityLabels, useIssueContext } from './issue-context';
import {
  ReportReceiptControl,
  useReportCommandRecovery,
} from './report-command-recovery';
import { IssueStateTag } from './semantic-status';

type Retest = z.infer<typeof resultRetestListSchema>['retests'][number];
type FactItem = z.infer<typeof reportFactsSchema>['items'][number];
type Issue = ReportHandling['issues'][number];
type IssueMode = 'new' | 'existing';
export const retestOptions = {
  reproduced: '已复现',
  notReproduced: '未复现',
  inconclusive: '证据不足',
} as const;
const draftSchema = z.object({
  outcome: z.enum(['reproduced', 'notReproduced', 'inconclusive']).optional(),
  value: z.strictObject({
    body: z.string(),
    files: z.array(evidenceDocumentFileSchema),
  }),
  step: z.number().int().min(1).max(100).optional(),
  time: z.string(),
  base: z.uuid().nullable(),
});
type Draft = z.infer<typeof draftSchema>;

function reportRetestDraftKey(
  userId: string,
  projectId: string,
  revisionId: string,
) {
  return (
    'aitesthub:human-retest:draft:v2:' +
    userId +
    ':' +
    projectId +
    ':' +
    revisionId
  );
}

export function savedReportRetestDraft(
  userId: string,
  projectId: string,
  revisionId: string,
) {
  try {
    const key = reportRetestDraftKey(userId, projectId, revisionId);
    return draftSchema.safeParse(
      JSON.parse(localStorage.getItem(key) ?? 'null'),
    ).data;
  } catch {
    return undefined;
  }
}

const localDateTime = () => {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
};

function retestCanvas(entry: Retest): CanvasValue {
  if (entry.record)
    return { body: entry.record.body, files: entry.files ?? [] };
  return {
    body: [
      entry.reproduction,
      entry.note,
      ...entry.images.map((image) => canvasFileReference(image)),
    ]
      .filter(Boolean)
      .join('\n\n'),
    files: entry.images,
  };
}

function ReportIssueDialog({
  projectId,
  userId,
  scope,
  mode,
  defaultTitle,
  aiDescription,
  aiFiles,
  onOpenFile,
  retest,
  draft,
  needsRequirement,
  onClose,
  onSaved,
}: {
  projectId: string;
  userId: string;
  scope: ReportProblemReviewScope;
  mode: IssueMode;
  defaultTitle: string;
  aiDescription: string;
  aiFiles: EvidenceGalleryItem[];
  onOpenFile: (item: EvidenceGalleryItem) => void;
  retest?: Retest | undefined;
  draft?: Draft | undefined;
  needsRequirement: boolean;
  onClose: () => void;
  onSaved: (
    issue: z.infer<typeof fileReportIssueReceiptSchema>['issue'],
  ) => void;
}) {
  const [title, setTitle] = useState(defaultTitle);
  const [supplement, setSupplement] = useState(emptyCanvas);
  const [uploading, setUploading] = useState(false);
  const [attachDraft, setAttachDraft] = useState(false);
  const [severity, setSeverity] = useState<'severe' | 'normal' | 'minor'>(
    'normal',
  );
  const [assigneeId, setAssignee] = useState<string>();
  const [requirementId, setRequirement] = useState<string>();
  const [requirementVersionId, setRequirementVersion] = useState<string>();
  const requirementContext = useIssueContext(
    mode === 'new' && needsRequirement ? projectId : null,
    false,
    userId,
  );
  const selectedRequirement = requirementContext.requirements.find(
    (option) => option.id === requirementId,
  );
  const [issueId, setIssue] = useState<string>();
  const [assignees, setAssignees] = useState<
    z.infer<typeof reportIssueAssigneesSchema>['users']
  >([]);
  const [issues, setIssues] = useState<
    z.infer<typeof issueListResponseSchema>['issues']
  >([]);
  const [loadError, setLoadError] = useState<string>();
  const command = useBusinessCommand(mode);
  const recovery = useReportCommandRecovery(
    projectId,
    'issues.file-from-report',
    scope.resultRevisionId,
  );
  const sending = command.pending || Boolean(recovery.commandId);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const loading =
      mode === 'new'
        ? api(
            `/projects/${projectId}/issues/report-assignees`,
            options,
            reportIssueAssigneesSchema,
          ).then((value) => {
            if (!controller.signal.aborted) setAssignees(value.users);
          })
        : api(
            `/projects/${projectId}/issues?scope=all&participationOnly=false&includeMerged=false`,
            options,
            issueListResponseSchema,
          ).then((value) => {
            if (!controller.signal.aborted) setIssues(value.issues);
          });
    void loading.catch((error) => {
      if (!controller.signal.aborted) setLoadError(describeError(error));
    });
    return () => controller.abort();
  }, [mode, projectId]);
  function accept(receipt: z.infer<typeof fileReportIssueReceiptSchema>) {
    if (
      receipt.source.resultId !== scope.resultId ||
      receipt.source.resultRevisionId !== scope.resultRevisionId
    )
      throw new Error('原提单回执不属于此结果修订。');
    command.confirmRecoveredReceipt();
    onSaved(receipt.issue);
  }
  async function save() {
    const target = issues.find((issue) => issue.id === issueId);
    const filingScope = { ...scope };
    if (attachDraft && draft) {
      delete filingScope.stepOrdinal;
      if (draft.step) filingScope.stepOrdinal = draft.step;
    } else if (retest) {
      delete filingScope.stepOrdinal;
      if (retest.reportReview.stepOrdinal)
        filingScope.stepOrdinal = retest.reportReview.stepOrdinal;
    }
    const receipt = await command.run((commandId) => {
      const body = fileReportIssueInputSchema.parse({
        commandId,
        reportReview: filingScope,
        ...(attachDraft && draft
          ? {
              retestDraft: reportRetestDraftSchema.parse({
                record: { body: draft.value.body },
                outcome: draft.outcome,
                ...(draft.time && Number.isFinite(Date.parse(draft.time))
                  ? { observedAt: new Date(draft.time).toISOString() }
                  : {}),
                ...(draft.base ? { baseRetestId: draft.base } : {}),
              }),
            }
          : retest
            ? { retestId: retest.id }
            : {}),
        ...(mode === 'new'
          ? {
              target: mode,
              title,
              description: supplement.body.trim()
                ? '见提单补充说明。'
                : '见关联的测试记录。',
              ...(supplement.body.trim()
                ? { supplement: { body: supplement.body } }
                : {}),
              assigneeId,
              severity,
              ...(needsRequirement && requirementId ? { requirementId } : {}),
              ...(needsRequirement && requirementVersionId
                ? { requirementVersionId }
                : {}),
            }
          : {
              target: mode,
              issueId: target?.id,
              issueRowVersion: target?.rowVersion,
            }),
      });
      return recovery.send(commandId, () =>
        api(
          `/projects/${projectId}/issues/file-from-report`,
          { method: 'POST', body },
          fileReportIssueReceiptSchema,
        ),
      );
    });
    if (receipt) accept(receipt);
  }
  return (
    <CommandDialog
      hasRecoveryControl
      open
      title={mode === 'new' ? '提缺陷并指派' : '关联已有缺陷'}
      command={command}
      dirty={Boolean(
        title !== defaultTitle ||
        supplement.body ||
        attachDraft ||
        assigneeId ||
        issueId ||
        requirementId,
      )}
      width={840}
      busy={uploading}
      onClose={onClose}
      onSave={() => void save()}
      saveLabel={mode === 'new' ? '确认提单并指派' : '确认关联'}
      allowSave={
        !sending &&
        (mode === 'new'
          ? Boolean(
              title.trim() &&
              assigneeId &&
              (!needsRequirement || selectedRequirement),
            )
          : Boolean(issueId))
      }
    >
      <ReportReceiptControl
        recovery={recovery}
        onCheck={() => {
          if (recovery.commandId)
            void recovery.check(fileReportIssueReceiptSchema, accept, () =>
              command.closeRecoveredReceipt(recovery.commandId!),
            );
        }}
      />
      {loadError && <Alert type="error" showIcon title={loadError} />}
      {requirementContext.error && (
        <Alert type="error" showIcon title={requirementContext.error} />
      )}
      <section className="report-source-card" aria-label="测试执行记录">
        <h3>{aiFiles.length || aiDescription ? '测试执行记录' : '报告来源'}</h3>
        <p className="preserve-lines">{aiDescription}</p>
        {aiFiles.length > 0 && (
          <EvidenceGallery items={aiFiles} onOpen={onOpenFile} />
        )}
      </section>
      <section className="report-source-card" aria-label="人工复测记录">
        <h3>人工复测记录</h3>
        {retest && (
          <>
            <div className="caption">
              已提交复核 · {retest.actorName} ·{' '}
              <BeijingTime value={retest.observedAt} detail />
            </div>
            <EvidenceCanvasPreview value={retestCanvas(retest)} compact />
          </>
        )}
        {draft && (
          <>
            <Checkbox
              checked={attachDraft}
              onChange={(e) => setAttachDraft(e.target.checked)}
            >
              随缺陷附上复测草稿
            </Checkbox>
            <EvidenceCanvasPreview value={draft.value} compact />
          </>
        )}
        {!retest && !draft && <p className="caption">尚无人工复测记录。</p>}
      </section>
      <Form layout="vertical">
        {mode === 'new' ? (
          <>
            {needsRequirement && (
              <>
                <Form.Item label="缺陷归属需求" required>
                  <Select
                    labelRender={businessOptionLabel}
                    aria-label="缺陷归属需求"
                    showSearch={{ optionFilterProp: 'label' }}
                    value={requirementId}
                    onChange={(id) => {
                      setRequirement(id);
                      setRequirementVersion(undefined);
                    }}
                    disabled={sending}
                    placeholder="选择项目中的实际需求"
                    notFoundContent="项目中暂无可选需求"
                    options={requirementContext.requirements.map((entry) => ({
                      value: entry.id,
                      label: entry.title,
                    }))}
                  />
                </Form.Item>
                <Form.Item label="需求版本（可选）">
                  <Select
                    labelRender={businessOptionLabel}
                    aria-label="缺陷归属需求版本"
                    allowClear
                    value={requirementVersionId}
                    onChange={setRequirementVersion}
                    disabled={sending || !selectedRequirement}
                    options={
                      selectedRequirement?.versions.map((entry) => ({
                        value: entry.id,
                        label: `版本 ${entry.versionNo}`,
                      })) ?? []
                    }
                  />
                </Form.Item>
              </>
            )}
            <Form.Item label="缺陷标题" htmlFor="report-issue-title" required>
              <Input
                id="report-issue-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="写清实际异常与触发条件"
                disabled={sending}
              />
            </Form.Item>
            <Collapse
              size="small"
              ghost
              items={[
                {
                  key: 'supplement',
                  label: '提单补充说明（选填）',
                  children: (
                    <EvidenceCanvasEditor
                      projectId={projectId}
                      id="report-issue-supplement"
                      label="提单补充说明"
                      value={supplement}
                      onChange={setSupplement}
                      onBusy={setUploading}
                      disabled={sending}
                    />
                  ),
                },
              ]}
            />
            <Space orientation="vertical" className="report-result-form-fields">
              <Form.Item label="严重程度">
                <Select
                  aria-label="严重程度"
                  value={severity}
                  onChange={setSeverity}
                  disabled={sending}
                  options={Object.entries(severityLabels).map(
                    ([value, label]) => ({ value, label }),
                  )}
                />
              </Form.Item>
              <Form.Item label="指派给" required>
                <Select
                  labelRender={businessOptionLabel}
                  aria-label="指派给"
                  showSearch={{ optionFilterProp: 'label' }}
                  value={assigneeId}
                  onChange={setAssignee}
                  disabled={sending}
                  placeholder="选择项目成员"
                  options={assignees.map((user) => ({
                    value: user.id,
                    label: `${user.displayName}${user.developer ? ' · 开发' : ''}`,
                  }))}
                />
              </Form.Item>
            </Space>
          </>
        ) : (
          <Form.Item label="已有缺陷" required>
            <Select
              labelRender={businessOptionLabel}
              aria-label="已有缺陷"
              showSearch={{ optionFilterProp: 'label' }}
              value={issueId}
              onChange={setIssue}
              disabled={sending}
              placeholder="按编号或标题搜索"
              options={issues.map((issue) => ({
                value: issue.id,
                label: `${issue.number} · ${issue.title}`,
              }))}
            />
          </Form.Item>
        )}
      </Form>
    </CommandDialog>
  );
}

export function ReportResultReview({
  projectId,
  userId,
  scope,
  item,
  executionLabel,
  aiFiles,
  issues,
  issueHref,
  onBusy,
  advance,
  setAdvance,
  onRecorded,
  advanceLabel,
  onSubmitted,
  canAdvance,
  readOnlyReason,
  onDraftChanged,
  onOpenFile,
  onIssueSaved,
}: {
  projectId: string;
  userId: string;
  scope: ReportProblemReviewScope;
  item: FactItem;
  executionLabel: string;
  aiFiles: EvidenceGalleryItem[];
  issues: readonly Issue[];
  issueHref: (id: string) => string;
  onBusy: (busy: boolean) => void;
  advance: boolean;
  setAdvance: (next: boolean) => void;
  onRecorded: (revision: string, outcome: Retest['outcome']) => void;
  advanceLabel: string;
  onSubmitted: (advance: boolean) => void;
  canAdvance: boolean;
  onDraftChanged: () => void;
  readOnlyReason?: string | undefined;
  onOpenFile: (item: EvidenceGalleryItem) => void;
  onIssueSaved: (
    issue: z.infer<typeof fileReportIssueReceiptSchema>['issue'],
  ) => void;
}) {
  const current = item.result!;
  const content = item.scopeItem.content;
  const steps =
    content.kind === 'UI' && 'steps' in content ? (content.steps ?? []) : [];
  const key = reportRetestDraftKey(userId, projectId, scope.resultRevisionId);
  const [savedDraft, setSavedDraft] = useState(() =>
    savedReportRetestDraft(userId, projectId, scope.resultRevisionId),
  );
  const [draft, setDraft] = useState<Draft>();
  const [retests, setRetests] = useState<Retest[]>();
  const [discard, setDiscard] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [reload, setReload] = useState(0);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [issueMode, setIssueMode] = useState<IssueMode>();
  const [detail, setDetail] = useState(false);
  const latest = retests?.[0];
  const reproduced = latest?.outcome === 'reproduced' ? latest : undefined;
  const command = useBusinessCommand(
    draft ? scope.resultRevisionId + ':' + (draft.base ?? '') : null,
  );
  const recovery = useReportCommandRecovery(
    projectId,
    'results.human-retest',
    scope.resultRevisionId,
  );
  const resultPath = `/projects/${projectId}/results/${scope.resultId}/human-retests`;
  const query = new URLSearchParams({
    reportId: scope.reportId,
    reportRevisionId: scope.reportRevisionId,
    resultRevisionId: scope.resultRevisionId,
  });
  const canFile =
    !readOnlyReason &&
    (latest?.outcome === 'reproduced' ||
      (current.content.originalOutcome === 'failed' &&
        Boolean(
          current.content.actualObservations.trim() ||
          current.content.stepObservations?.length ||
          current.content.observations?.length,
        )));
  useEffect(() => {
    const controller = new AbortController();
    setLoadError(undefined);
    void api(
      `${resultPath}?${query}`,
      { signal: controller.signal },
      resultRetestListSchema,
    )
      .then(({ retests: found }) => {
        if (!controller.signal.aborted) {
          setRetests(found);
          if (found[0]) onRecorded(scope.resultRevisionId, found[0].outcome);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoadError(describeError(error));
      });
    return () => controller.abort();
  }, [resultPath, query.toString(), reload]);
  function cache(value: Draft, explicit = false) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      setSavedDraft(value);
      if (!savedDraft) onDraftChanged();
      setStorageError(false);
      setNotice(explicit ? '已保存复测草稿。' : '');
    } catch {
      setStorageError(true);
      setNotice('浏览器无法保存草稿，当前编辑内容仍可提交。');
    }
  }
  function discardDraft() {
    try {
      localStorage.removeItem(key);
      setStorageError(false);
      setNotice('');
      setSavedDraft(undefined);
      setDraft(undefined);
      setDiscard(false);
      onDraftChanged();
    } catch {
      setNotice('当前浏览器无法清除草稿，请先保留原内容。');
      setDiscard(false);
    }
  }
  function change(patch: Partial<Draft>) {
    if (!draft) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    cache(next);
  }
  function startReview() {
    if (readOnlyReason || !retests || recovery.commandId) return;
    setNotice('');
    const step = latest?.reportReview.stepOrdinal ?? scope.stepOrdinal;
    setDraft(
      savedDraft ?? {
        value: emptyCanvas,
        time: localDateTime(),
        base: latest?.id ?? null,
        ...(step ? { step } : {}),
      },
    );
  }
  useEffect(() => {
    if (
      !readOnlyReason &&
      retests &&
      !draft &&
      !recovery.commandId &&
      !loadError &&
      (!latest || savedDraft)
    )
      startReview();
  }, [retests, readOnlyReason, recovery.commandId, loadError]);
  const busy = command.pending || attachmentBusy || storageError || discard;
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  function accept(receipt: z.infer<typeof resultRetestReceiptSchema>) {
    if (receipt.retest.reportReview.resultRevisionId !== scope.resultRevisionId)
      throw new Error('原复测回执不属于此结果修订。');
    onRecorded(scope.resultRevisionId, receipt.retest.outcome);
    setRetests((current) => [
      receipt.retest,
      ...(current ?? []).filter((entry) => entry.id !== receipt.retest.id),
    ]);
    try {
      localStorage.removeItem(key);
    } catch {
      /* The accepted receipt is authoritative. */
    }
    setDraft(undefined);
    setSavedDraft(undefined);
    onDraftChanged();
    setNotice('');
    setStorageError(false);
    command.confirmRecoveredReceipt();
  }
  const disabled = Boolean(
    readOnlyReason ||
    command.pending ||
    command.uncertain ||
    recovery.commandId,
  );
  async function save() {
    if (!draft || disabled || attachmentBusy) return;
    const source = { ...scope };
    delete source.stepOrdinal;
    const receipt = await command.run((commandId) => {
      const body = resultRetestInputSchema.parse({
        commandId,
        reportReview: {
          ...source,
          ...(draft.step ? { stepOrdinal: draft.step } : {}),
        },
        baseRetestId: draft.base,
        outcome: draft.outcome,
        record: { body: draft.value.body },
        observedAt: new Date(draft.time).toISOString(),
      });
      return recovery.send(commandId, () =>
        api(resultPath, { method: 'POST', body }, resultRetestReceiptSchema),
      );
    });
    if (receipt) {
      accept(receipt);
      onSubmitted(advance && canAdvance);
    }
  }
  const actual =
    current.content.actualObservations ||
    current.content.observations?.map(({ actual }) => actual).join('\n');
  const issueDescription = [
    executionLabel,
    actual,
    current.content.resultSummary?.impact,
  ]
    .filter(Boolean)
    .join('\n');
  const preview = latest ? retestCanvas(latest) : undefined;
  const editable = !readOnlyReason && Boolean(retests) && !recovery.commandId;
  return (
    <div className="report-result-review">
      {readOnlyReason && <p className="caption">{readOnlyReason}</p>}
      {!readOnlyReason && !canFile && !issues.length && (
        <p className="caption">登记已复现的观察后可提缺陷或关联已有缺陷。</p>
      )}
      {loadError && (
        <Alert
          type="warning"
          showIcon
          title={loadError}
          action={
            <Button size="small" onClick={() => setReload((n) => n + 1)}>
              重新读取
            </Button>
          }
        />
      )}
      <ReportReceiptControl
        recovery={recovery}
        onCheck={() => {
          if (recovery.commandId)
            void recovery.check(resultRetestReceiptSchema, accept, () =>
              command.closeRecoveredReceipt(recovery.commandId!),
            );
        }}
      />
      {notice && (
        <p className="caption" role="status">
          {notice}
        </p>
      )}
      {!draft && (
        <div className="report-retest-preview">
          <div className="report-retest-preview-heading">
            <strong>人工复测记录</strong>
            {latest && <Tag>{retestOptions[latest.outcome]}</Tag>}
          </div>
          {preview ? (
            <EvidenceCanvasPreview value={preview} compact />
          ) : (
            <p className="caption">
              {retests ? '尚无人工复测记录。' : '正在读取复测记录。'}
            </p>
          )}
          {editable && (
            <Button onClick={startReview}>
              {savedDraft
                ? '继续编辑草稿'
                : latest
                  ? '登记新的复测'
                  : '登记人工复测'}
            </Button>
          )}
        </div>
      )}
      {discard && (
        <Modal
          open
          title="放弃本条复测草稿？"
          okText="放弃草稿"
          cancelText="继续编辑"
          onCancel={() => setDiscard(false)}
          onOk={discardDraft}
          okButtonProps={{ danger: true, disabled: disabled || attachmentBusy }}
        >
          <p>
            仅清除当前结果修订在此浏览器保存的复测草稿，已提交记录仍会保留。
          </p>
        </Modal>
      )}
      {draft && (
        <div className="night-retest-form">
          <div className="night-retest-scroll">
            <div className="night-retest-field">
              <strong>复测结论</strong>
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                aria-label="复测结论"
                value={draft.outcome}
                disabled={disabled || attachmentBusy}
                onChange={(event) => {
                  const parsed = draftSchema.shape.outcome.safeParse(
                    event.target.value,
                  );
                  if (parsed.success) change({ outcome: parsed.data });
                }}
                options={Object.entries(retestOptions).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </div>
            {steps.length > 0 && (
              <label className="night-retest-field">
                <strong>关联步骤</strong>
                <Select
                  aria-label="关联步骤"
                  allowClear
                  placeholder="不指定参考步骤"
                  value={draft.step}
                  disabled={disabled || attachmentBusy}
                  onChange={(value: number | undefined) =>
                    change({ step: value })
                  }
                  options={steps.slice(0, 100).map((step, index) => ({
                    value: index + 1,
                    label: index + 1 + ' · ' + step.action,
                  }))}
                />
              </label>
            )}
            <div className="night-retest-field">
              <div className="night-retest-caption">
                <strong>复测记录</strong>
                {(savedDraft || storageError) && (
                  <Button
                    size="small"
                    type="text"
                    disabled={disabled || attachmentBusy}
                    onClick={() => setDiscard(true)}
                  >
                    放弃草稿
                  </Button>
                )}
              </div>
              <EvidenceCanvasEditor
                projectId={projectId}
                id="report-retest-note"
                label="复测记录"
                value={draft.value}
                onChange={(value) => change({ value })}
                onBusy={setAttachmentBusy}
                placeholder="记录实际操作和环境差异，可粘贴截图…"
                disabled={disabled}
              />
            </div>
            <label className="night-retest-field">
              <strong>复测时间</strong>
              <Input
                aria-label="复测时间"
                type="datetime-local"
                value={draft.time}
                disabled={disabled || attachmentBusy}
                onChange={(e) => change({ time: e.target.value })}
              />
            </label>
            {command.error && (
              <Alert
                type="error"
                showIcon
                title={command.error}
                action={
                  <Button size="small" onClick={() => setReload((n) => n + 1)}>
                    核对现有复测
                  </Button>
                }
              />
            )}
            {draft.base !== (latest?.id ?? null) && (
              <Alert
                type="warning"
                showIcon
                title="已有新的复测记录，请核对后继续。"
                action={
                  <Button
                    size="small"
                    onClick={() => change({ base: latest?.id ?? null })}
                  >
                    使用最新基准
                  </Button>
                }
              />
            )}
          </div>
          <div className="night-retest-submit">
            <div className="night-retest-save">
              <Checkbox
                checked={advance}
                disabled={!canAdvance || disabled}
                onChange={(e) => setAdvance(e.target.checked)}
              >
                提交后跳到{advanceLabel}
              </Checkbox>
              <Button
                type="link"
                disabled={disabled || attachmentBusy}
                onClick={() => cache(draft, true)}
              >
                保存草稿
              </Button>
            </div>
            <Button
              block
              type="primary"
              loading={command.pending}
              disabled={
                disabled ||
                attachmentBusy ||
                !draft.value.body.trim() ||
                !draft.outcome ||
                !Number.isFinite(Date.parse(draft.time)) ||
                draft.base !== (latest?.id ?? null)
              }
              onClick={() => void save()}
            >
              提交复核
            </Button>
          </div>
        </div>
      )}
      <div className="report-result-actions">
        <Button
          icon={<LinkOutlined />}
          disabled={busy || !canFile || issues.length > 0}
          onClick={() => setIssueMode('existing')}
        >
          关联已有
        </Button>
        {issues.length ? (
          <Button
            type="primary"
            icon={<BugOutlined />}
            onClick={() => setDetail(true)}
          >
            查看缺陷
          </Button>
        ) : (
          <Button
            type="primary"
            icon={<BugOutlined />}
            disabled={busy || !canFile}
            onClick={() => setIssueMode('new')}
          >
            提缺陷并指派
          </Button>
        )}
      </div>
      {latest && (
        <details className="report-review-history">
          <summary>已提交复测 · {retests?.length} 条</summary>
          {retests?.map((entry) => (
            <article key={entry.id}>
              <p className="caption">
                {entry.actorName} · {retestOptions[entry.outcome]} ·{' '}
                <BeijingTime value={entry.observedAt} detail />
                {entry.reportReview.stepOrdinal
                  ? ' · 参考步骤 ' + entry.reportReview.stepOrdinal
                  : ' · 用例级'}
              </p>
              <EvidenceCanvasPreview value={retestCanvas(entry)} />
            </article>
          ))}
        </details>
      )}
      {detail && (
        <Modal
          open
          title="关联缺陷"
          footer={null}
          onCancel={() => setDetail(false)}
        >
          {issues.map((issue) => (
            <article key={issue.id} className="report-linked-issue">
              <a href={publicLink(issueHref(issue.id))}>
                {issue.number} · {issue.title}
              </a>
              <div>
                <IssueStateTag state={issue.state} /> 负责人{' '}
                {issue.assignee?.displayName ?? '未指派'}
              </div>
            </article>
          ))}
        </Modal>
      )}
      {issueMode && (
        <ReportIssueDialog
          projectId={projectId}
          userId={userId}
          mode={issueMode}
          scope={scope}
          defaultTitle={current.content.resultSummary?.title ?? content.title}
          aiDescription={issueDescription}
          aiFiles={aiFiles}
          onOpenFile={onOpenFile}
          retest={reproduced}
          draft={savedDraft}
          needsRequirement={
            content.kind === 'API' &&
            item.scopeItem.requirementVersionId === null
          }
          onClose={() => setIssueMode(undefined)}
          onSaved={(issue) => {
            setIssueMode(undefined);
            setNotice('');
            onIssueSaved(issue);
          }}
        />
      )}
    </div>
  );
}
