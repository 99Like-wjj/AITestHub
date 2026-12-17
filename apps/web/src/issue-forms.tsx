import { businessOptionLabel, businessNumber } from './business-numbers';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Select,
  Space,
  Typography,
} from 'antd';
import { z } from 'zod';
import { issueSeveritySchema } from '../../../packages/contracts/src/domain';
import {
  createIssueInputSchema,
  issueDescriptionLimit,
  issueEditInputSchema,
  confirmProblemInputSchema,
  webConfirmProblemInputSchema,
  issueResponseSchema,
  problemConfirmationReceiptSchema,
  issueListResponseSchema,
  dismissProblemInputSchema,
  problemDismissalReceiptSchema,
  issueHandlingInputSchema,
  issueSeverityInputSchema,
  manualVerificationInputSchema,
  manualVerificationReceiptSchema,
  webSingleIssueLifecycleInputSchema,
  issueDetailSchema,
} from '../../../packages/contracts/src/issues';
import type {
  Issue,
  Problem,
  ReportProblemReviewScope,
} from '../../../packages/contracts/src/issues';
import type { Project } from './types';
import type { IssueNavigation, IssueMember } from './issue-context';
import { issueStateLabels, severityLabels } from './issue-context';
import { ApiError, api, describeError } from './api';
import { CommandDialog, useBusinessCommand } from './business-command';
import { EvidenceCanvasEditor, type CanvasValue } from './evidence-canvas';
import {
  evidenceDocumentReferences,
  type EvidenceDocumentFile,
} from '../../../packages/contracts/src/evidence-document';
import { ReviewImageAttachments } from './review-image-attachments';
import { IssueResultPicker } from './issue-result-picker';
import { BeijingTime } from './beijing-time';
import { outcomeLabels } from './result-steps';
import { useConfirmation } from './confirmation';
import {
  ReportReceiptControl,
  useReportCommandRecovery,
} from './report-command-recovery';

interface IssueFields {
  title: string;
  description: string;
  descriptionCanvas?: CanvasValue;
  severity: Issue['severity'];
  requirementId: string;
  requirementVersionId: string | null;
  assigneeId: string | null;
  resultIds: string[];
  target: 'new' | 'existing';
  existingIssueId: string;
  reviewNote: string;
  note: string;
  scopeDescription: string;
  outcome: 'passed' | 'failed';
  verificationCanvas?: CanvasValue;
  returnToInProgress: boolean;
  resolution: 'fixed' | 'notDefect' | 'cannotReproduce';
}
export function RequirementFields({
  requirements,
  disabled,
}: {
  requirements: IssueNavigation;
  disabled: boolean;
}) {
  const form = Form.useFormInstance<IssueFields>();
  const requirementId = Form.useWatch('requirementId', form) as
    string | undefined;
  const versionId = Form.useWatch('requirementVersionId', form) as
    string | undefined;
  const options = requirements.map((row) => ({
    value: row.id,
    label: `${row.title}${row.archived ? '（已归档）' : ''}`,
  }));
  if (requirementId && !options.some((row) => row.value === requirementId))
    options.push({
      value: requirementId,
      label: `原需求 ${businessNumber(requirementId)}（目录未取得）`,
    });
  const versions =
    requirements
      .find((row) => row.id === requirementId)
      ?.versions.map((row) => ({
        value: row.id,
        label: `v${row.versionNo} · ${businessNumber(row.id)}`,
      })) ?? [];
  if (versionId && !versions.some((row) => row.value === versionId))
    versions.push({
      value: versionId,
      label: `原版本 ${businessNumber(versionId)}（目录未取得）`,
    });
  return (
    <>
      <Form.Item
        name="requirementId"
        className="issue-form-paired"
        label="正式需求归属"
        rules={[{ required: true, message: '请选择本项目正式需求' }]}
      >
        <Select
          labelRender={businessOptionLabel}
          disabled={disabled}
          showSearch
          optionFilterProp="label"
          options={options}
          onChange={() => form.setFieldValue('requirementVersionId', null)}
        />
      </Form.Item>
      <Form.Item
        name="requirementVersionId"
        className="issue-form-paired"
        label="需求版本（手工发现可留空）"
      >
        <Select
          labelRender={businessOptionLabel}
          disabled={disabled || !requirementId}
          allowClear
          options={versions}
        />
      </Form.Item>
    </>
  );
}
function AssigneeField({
  members,
  disabled,
  required = false,
}: {
  members: IssueMember[];
  disabled: boolean;
  required?: boolean;
}) {
  const form = Form.useFormInstance<IssueFields>();
  const selected = Form.useWatch('assigneeId', form) as string | undefined;
  const options = members.map((row) => ({
    value: row.id,
    label: `${row.displayName}（${row.account}）`,
    disabled: false,
  }));
  if (selected && !options.some((row) => row.value === selected))
    options.push({
      value: selected,
      label: `原负责人 ${selected}（当前不在有效候选）`,
      disabled: true,
    });
  return (
    <Form.Item
      name="assigneeId"
      className="issue-form-paired"
      label={
        required ? '明确转交给本项目有效成员' : '负责人（可空，进入待认领池）'
      }
      rules={required ? [{ required: true }] : []}
    >
      <Select
        labelRender={businessOptionLabel}
        disabled={disabled}
        allowClear
        showSearch
        optionFilterProp="label"
        options={options}
      />
    </Form.Item>
  );
}
export type EditorTarget =
  | {
      session: string;
      kind: 'new';
      requirementId?: string;
      requirementVersionId?: string | null;
    }
  | {
      session: string;
      kind: 'edit';
      issue: Issue;
      descriptionFiles?: EvidenceDocumentFile[];
    }
  | { session: string; kind: 'confirm'; problem: Problem };
export function IssueEditor({
  project,
  target,
  requirements,
  members,
  reportReview,
  onClose,
  onSaved,
}: {
  project: Project;
  target: EditorTarget | null;
  requirements: IssueNavigation;
  members: IssueMember[];
  reportReview?: ReportProblemReviewScope;
  onClose: () => void;
  onSaved: (issue: Issue) => Promise<void>;
}) {
  const [form] = Form.useForm<IssueFields>();
  const command = useBusinessCommand(target?.session ?? null);
  const [dirty, setDirty] = useState(false);
  const initial = useRef('');
  const [query, setQuery] = useState('');
  const [existing, setExisting] = useState<Issue[]>([]);
  const [chosen, setChosen] = useState<Issue | null>(null);
  const [reviewImages, setReviewImages] = useState<string[]>([]);
  const [imagesBusy, setImagesBusy] = useState(false);
  const [descriptionBusy, setDescriptionBusy] = useState(false);
  const recovery = useReportCommandRecovery(
    project.id,
    'problems.confirm',
    reportReview && target?.kind === 'confirm' ? target.problem.id : null,
  );
  const choice = Form.useWatch('target', form) as
    IssueFields['target'] | undefined;
  const selectedRequirementId = Form.useWatch('requirementId', form) as
    string | undefined;
  useEffect(() => {
    if (!target) return;
    form.resetFields();
    setDirty(false);
    setChosen(null);
    setQuery('');
    setExisting([]);
    setReviewImages([]);
    setImagesBusy(false);
    setDescriptionBusy(false);
    const basis =
      target.kind === 'edit'
        ? target.issue
        : target.kind === 'confirm'
          ? target.problem
          : null;
    form.setFieldsValue({
      title: basis?.title ?? '',
      description: basis?.description ?? '',
      descriptionCanvas: {
        body: basis?.description ?? '',
        files: target.kind === 'edit' ? (target.descriptionFiles ?? []) : [],
      },
      severity:
        basis && 'severity' in basis
          ? basis.severity
          : basis && 'suggestedSeverity' in basis
            ? basis.suggestedSeverity
            : 'normal',
      requirementId:
        basis?.requirementId ??
        (target.kind === 'new' ? (target.requirementId ?? '') : ''),
      requirementVersionId:
        basis?.requirementVersionId ??
        (target.kind === 'new' ? (target.requirementVersionId ?? null) : null),
      assigneeId: target.kind === 'edit' ? target.issue.assigneeId : null,
      resultIds: [],
      target: 'new',
      reviewNote: '',
    });
    initial.current = JSON.stringify(form.getFieldsValue(true));
  }, [project.id, target, form]);
  useEffect(() => {
    if (target?.kind !== 'confirm' || choice !== 'existing') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api(
        `/projects/${project.id}/issues?participationOnly=false&search=${encodeURIComponent(query)}`,
        { signal: controller.signal },
        issueListResponseSchema,
      )
        .then((result) => {
          if (!controller.signal.aborted) setExisting(result.issues);
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted)
            command.setError(
              failure instanceof Error
                ? failure.message
                : '正式缺陷搜索未完成。',
            );
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [target?.session, choice, query, project.id]);
  async function save(values: IssueFields) {
    if (!target || imagesBusy || descriptionBusy || recovery.commandId) return;
    const description =
      target.kind === 'confirm'
        ? values.description
        : (values.descriptionCanvas?.body ?? '');
    const response = await command.run(async (commandId) => {
      if (target.kind === 'confirm') {
        let body: unknown;
        const fields = reportReview
          ? {
              reportReview,
              reviewNote: values.reviewNote ?? '',
              reviewAttachmentFileIds: reviewImages,
            }
          : {};
        const schema = reportReview
          ? webConfirmProblemInputSchema
          : confirmProblemInputSchema;
        if (values.target === 'existing') {
          if (!chosen || chosen.id !== values.existingIssueId)
            throw new Error('请搜索并明确选择现有正式缺陷；不会猜测目标版本。');
          body = schema.parse({
            target: 'existing',
            commandId,
            rowVersion: target.problem.rowVersion,
            issueId: chosen.id,
            issueRowVersion: chosen.rowVersion,
            ...fields,
          });
        } else
          body = schema.parse({
            target: 'new',
            commandId,
            rowVersion: target.problem.rowVersion,
            requirementId: values.requirementId,
            requirementVersionId: values.requirementVersionId ?? null,
            title: values.title,
            description,
            severity: values.severity,
            assigneeId: values.assigneeId ?? null,
            ...fields,
          });
        const request = () =>
          api(
            `/projects/${project.id}/problems/${target.problem.id}/confirm`,
            { method: 'POST', body },
            problemConfirmationReceiptSchema,
          );
        return (
          await (reportReview ? recovery.send(commandId, request) : request())
        ).issue;
      }
      if (target.kind === 'edit')
        return (
          await api(
            `/projects/${project.id}/issues/${target.issue.id}`,
            {
              method: 'PUT',
              body: issueEditInputSchema.parse({
                commandId,
                rowVersion: target.issue.rowVersion,
                title: values.title,
                description,
                severity: values.severity,
              }),
            },
            issueResponseSchema,
          )
        ).issue;
      try {
        return (
          await api(
            `/projects/${project.id}/issues`,
            {
              method: 'POST',
              body: createIssueInputSchema.parse({
                commandId,
                requirementId: values.requirementId,
                requirementVersionId: values.requirementVersionId ?? null,
                title: values.title,
                description,
                severity: values.severity,
                assigneeId: values.assigneeId ?? null,
                manualOrigin: project.roles.includes('tester')
                  ? 'tester'
                  : 'product',
                resultIds: values.resultIds ?? [],
              }),
            },
            issueResponseSchema,
          )
        ).issue;
      } catch (failure) {
        if (
          failure instanceof ApiError &&
          failure.details?.field === 'resultIds'
        ) {
          form.setFields([{ name: 'resultIds', errors: [failure.message] }]);
          return null;
        }
        throw failure;
      }
    });
    if (response) {
      setDirty(false);
      await onSaved(response);
      onClose();
    }
  }
  function recover() {
    if (target?.kind !== 'confirm' || !recovery.commandId) return;
    const original = recovery.commandId;
    void recovery.check(
      problemConfirmationReceiptSchema,
      async (response) => {
        if (response.problem.id !== target.problem.id)
          throw new Error('原确认回执不属于当前候选。');
        command.confirmRecoveredReceipt();
        setDirty(false);
        await onSaved(response.issue);
        onClose();
      },
      () => command.closeRecoveredReceipt(original),
    );
  }
  const existingOptions = existing.map((row) => ({
    value: row.id,
    label: `${row.number} · ${row.title} · v${row.rowVersion}`,
  }));
  if (chosen && !existingOptions.some((row) => row.value === chosen.id))
    existingOptions.push({
      value: chosen.id,
      label: `${chosen.number} · ${chosen.title} · 已选基准v${chosen.rowVersion}`,
    });
  return (
    <CommandDialog
      drawer={target?.kind === 'new'}
      width={target?.kind === 'new' ? 590 : 750}
      hasRecoveryControl={!!reportReview}
      open={target !== null}
      inline={!!reportReview}
      title={
        target?.kind === 'confirm'
          ? target.problem.state === 'dismissed'
            ? '明确改为正式缺陷'
            : '测试确认问题'
          : target?.kind === 'edit'
            ? '编辑正式缺陷'
            : '手工创建正式缺陷'
      }
      command={command}
      dirty={dirty || reviewImages.length > 0}
      busy={imagesBusy || descriptionBusy}
      allowSave={!recovery.commandId}
      onClose={onClose}
      onSave={() => form.submit()}
      saveLabel={
        target?.kind === 'confirm'
          ? reportReview
            ? '确认缺陷'
            : '明确确认此关联/正式缺陷'
          : '保存正式缺陷'
      }
    >
      {reportReview && (
        <ReportReceiptControl recovery={recovery} onCheck={recover} />
      )}
      {target?.kind === 'confirm' && target.problem.state === 'dismissed' && (
        <Alert
          type="warning"
          showIcon
          title="此前已判定非缺陷；本次是主动纠正为正式缺陷"
          description={`此前说明：${target.problem.decisionNote || '未填写说明'}。原决定及操作者/时间保留在业务历史。`}
          className="section-alert"
        />
      )}
      <Form
        form={form}
        layout="vertical"
        className={
          target?.kind === 'new' ? 'manual-issue-create-form' : undefined
        }
        onValuesChange={() =>
          setDirty(
            JSON.stringify(form.getFieldsValue(true)) !== initial.current,
          )
        }
        onFinish={(values) => void save(values)}
      >
        {target?.kind === 'confirm' && (
          <Form.Item name="target" label="本次明确决定">
            <Select
              disabled={command.pending}
              options={[
                { value: 'new', label: '新建正式缺陷' },
                {
                  value: 'existing',
                  label: '关联现有正式缺陷，不重开/复制目标',
                },
              ]}
            />
          </Form.Item>
        )}
        {target?.kind === 'confirm' && choice === 'existing' ? (
          <>
            <Form.Item
              name="existingIssueId"
              label="搜索现有正式缺陷"
              rules={[{ required: true }]}
            >
              <Select
                labelRender={businessOptionLabel}
                disabled={command.pending}
                showSearch
                filterOption={false}
                onSearch={setQuery}
                options={existingOptions}
                onSelect={(id: string) =>
                  setChosen(
                    existing.find((row) => row.id === id) ??
                      (chosen?.id === id ? chosen : null),
                  )
                }
              />
            </Form.Item>
            <Typography.Text type="secondary">
              按当前项目编号/标题/描述搜索，选择时固定目标并发版本；不按名称自动合并。
            </Typography.Text>
          </>
        ) : (
          <>
            {target?.kind !== 'edit' && (
              <RequirementFields
                requirements={requirements}
                disabled={command.pending}
              />
            )}
            <Form.Item
              name="title"
              label="标题"
              rules={[{ required: true, whitespace: true, max: 200 }]}
            >
              <Input maxLength={200} disabled={command.pending} />
            </Form.Item>
            {target?.kind === 'confirm' ? (
              <Form.Item
                name="description"
                label="实际现象、业务预期与说明"
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    max: issueDescriptionLimit,
                  },
                ]}
              >
                <Input.TextArea rows={6} disabled={command.pending} />
              </Form.Item>
            ) : (
              <Form.Item
                name="descriptionCanvas"
                htmlFor="issue-description-canvas"
                label="实际现象、业务预期与说明"
                required
                rules={[
                  {
                    async validator(_rule, value?: CanvasValue) {
                      const body = value?.body ?? '';
                      const text = evidenceDocumentReferences(body).reduceRight(
                        (content, reference) =>
                          content.slice(0, reference.start) +
                          content.slice(reference.end),
                        body,
                      );
                      if (!text.trim())
                        throw new Error('请填写实际现象和业务预期。');
                    },
                  },
                ]}
              >
                <EvidenceCanvasEditor
                  id="issue-description-canvas"
                  projectId={project.id}
                  label="实际现象、业务预期与说明"
                  large
                  bodyLimit={issueDescriptionLimit}
                  placeholder="填写实际现象和业务预期，可在对应位置插入截图。"
                  attachmentsLabel="添加附件或录像"
                  disabled={command.pending}
                  onBusy={setDescriptionBusy}
                />
              </Form.Item>
            )}
            <Form.Item
              name="severity"
              className="issue-form-paired"
              label="严重程度"
              rules={[{ required: true }]}
            >
              <Select
                disabled={command.pending}
                options={issueSeveritySchema.options.map((value) => ({
                  value,
                  label: severityLabels[value],
                }))}
              />
            </Form.Item>
            {target?.kind !== 'edit' && (
              <AssigneeField members={members} disabled={command.pending} />
            )}
            {target?.kind === 'new' && (
              <Form.Item name="resultIds" label="关联执行结果（可选）">
                <IssueResultPicker
                  key={`${project.id}:${target.session}`}
                  projectId={project.id}
                  defaultRequirementId={selectedRequirementId}
                  requirements={requirements}
                  disabled={command.pending}
                />
              </Form.Item>
            )}
          </>
        )}
        {reportReview && target?.kind === 'confirm' && (
          <ReviewImageAttachments
            projectId={project.id}
            runId={target.problem.runId}
            disabled={command.pending || Boolean(recovery.commandId)}
            value={reviewImages}
            onChange={setReviewImages}
            onBusyChange={setImagesBusy}
          >
            {target.problem.state === 'dismissed' && (
              <Typography.Text type="secondary">
                改判需说明依据，并提交新截图或使用更新后的采集修订。
              </Typography.Text>
            )}
            <Form.Item
              name="reviewNote"
              label="复核说明"
              rules={
                reviewImages.length > 0 || target.problem.state === 'dismissed'
                  ? [
                      {
                        required: true,
                        whitespace: true,
                        message: '请记录现场、复核或改判依据。',
                      },
                    ]
                  : []
              }
            >
              <Input.TextArea
                rows={3}
                maxLength={10000}
                disabled={command.pending || Boolean(recovery.commandId)}
              />
            </Form.Item>
          </ReviewImageAttachments>
        )}
      </Form>
    </CommandDialog>
  );
}

export type HandlingAction = z.infer<typeof issueHandlingInputSchema>['action'];
type RepairReview = Pick<
  z.infer<typeof issueDetailSchema>,
  'issue' | 'verifications' | 'repairClosure'
>;
export type IssueActionFeedback = { issueId: string; message: string };
export type ActionTarget =
  | { session: string; issue: Issue; kind: 'handling'; action: HandlingAction }
  | {
      session: string;
      issue: Issue;
      kind: 'severity' | 'verification' | 'reopen';
      requirementLabel?: string;
    }
  | {
      session: string;
      kind: 'close';
      issue: Issue;
      repair: RepairReview;
      onVerify: (issue: Issue) => void;
      onSubmitRepair: (issue: Issue) => void;
      onViewVerification: (verificationId: string) => void;
    }
  | { session: string; problem: Problem; kind: 'dismiss' };

export function isVerificationObservation(issue: Issue) {
  return issue.state === 'pending' || issue.state === 'inProgress';
}
const actionLabels: Record<HandlingAction, string> = {
  claim: '主动认领',
  assign: '组织指派',
  transfer: '转交',
  return: '退回待认领池',
  takeover: '接替他人负责',
  'start-processing': '开始处理',
  'ready-for-retest': '提交处理，等待复测',
};

function RepairReviewMessage({
  target,
  review,
  index,
  members,
  canAct,
  disabled,
  onClose,
  onLeave,
}: {
  target: Extract<ActionTarget, { kind: 'close' }>;
  review: RepairReview;
  index: number;
  members: IssueMember[];
  canAct: boolean;
  disabled: boolean;
  onClose: () => void;
  onLeave: (action: () => void) => void;
}) {
  const issue = review.issue;
  if (issue.state !== 'awaitingRetest') {
    return (
      <div className="row wrap caption">
        <span>
          {issue.assigneeId
            ? '请先由处理方提交处理，再验证本次修复。'
            : '请先认领或指派缺陷，再提交处理。'}
        </span>
        {canAct && issue.assigneeId && (
          <Button
            type="link"
            size="small"
            disabled={disabled}
            onClick={() => onLeave(() => target.onSubmitRepair(issue))}
          >
            提交处理
          </Button>
        )}
      </div>
    );
  }
  const basis = review.verifications[index];
  return (
    <div className="row wrap caption">
      {basis ? (
        <>
          <span>
            {review.repairClosure.eligible ? '关闭依据' : '最新有效复测'}：第{' '}
            {review.verifications.length - index} 轮 ·{' '}
            {members.find((member) => member.id === basis.actorId)
              ?.displayName ?? '原复测人员'}{' '}
            · <BeijingTime value={basis.createdAt} /> ·{' '}
            {outcomeLabels[basis.outcome]}
          </span>
          <Button
            type="link"
            size="small"
            disabled={disabled}
            onClick={() =>
              onLeave(() => {
                onClose();
                target.onViewVerification(basis.id);
              })
            }
          >
            查看该轮
          </Button>
        </>
      ) : (
        <span>本次提修后还没有有效复测记录。</span>
      )}
      {!review.repairClosure.eligible && canAct && (
        <Button
          type="link"
          size="small"
          disabled={disabled}
          onClick={() => onLeave(() => target.onVerify(issue))}
        >
          登记人工复测
        </Button>
      )}
    </div>
  );
}

export function IssueActionEditor({
  project,
  target,
  members,
  onClose,
  onSaved,
}: {
  project: Project;
  target: ActionTarget | null;
  members: IssueMember[];
  onClose: () => void;
  onSaved: (feedback?: IssueActionFeedback) => Promise<void>;
}) {
  const [form] = Form.useForm<IssueFields>();
  const command = useBusinessCommand(target?.session ?? null);
  const confirm = useConfirmation();
  const [dirty, setDirty] = useState(false);
  const initial = useRef('');
  const [uploading, setUploading] = useState(false);
  const [handlingBasis, setHandlingBasis] = useState<Issue | null>(null);
  const [comparison, setComparison] = useState<Issue | null>(null);
  const [repairReview, setRepairReview] = useState<RepairReview>();
  const [repairRefreshNeeded, setRepairRefreshNeeded] = useState(false);
  const [repairRefreshed, setRepairRefreshed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string>();
  const currentTarget = useRef(target);
  currentTarget.current = target;
  const refreshController = useRef<AbortController | null>(null);
  const staleHandling =
    target?.kind === 'handling' && command.errorCode === 'STALE_BASE_REVISION';
  const outcome = Form.useWatch('outcome', form) as string | undefined;
  const resolution = Form.useWatch('resolution', form) as
    IssueFields['resolution'] | undefined;
  const needsBasis =
    target?.kind === 'close' &&
    resolution !== undefined &&
    resolution !== 'fixed';
  const closeReview =
    target?.kind === 'close' ? (repairReview ?? target.repair) : undefined;
  const verificationIndex =
    closeReview?.verifications.findIndex(
      (row) => row.id === closeReview.repairClosure.verificationId,
    ) ?? -1;
  const verificationBasis = closeReview?.verifications[verificationIndex];
  const verificationObservation =
    target?.kind === 'verification' && isVerificationObservation(target.issue);
  const cannotClose = Boolean(
    closeReview &&
    (closeReview.issue.state === 'closed' ||
      repairRefreshNeeded ||
      (!needsBasis &&
        (!closeReview.repairClosure.eligible || !verificationBasis))),
  );
  useEffect(() => {
    refreshController.current?.abort();
    setHandlingBasis(null);
    setComparison(null);
    setRepairReview(undefined);
    setRepairRefreshNeeded(false);
    setRepairRefreshed(false);
    setSaved(false);
    setRefreshing(false);
    setRefreshError(undefined);
    if (!target) return;
    form.resetFields();
    setDirty(false);
    setUploading(false);
    form.setFieldsValue({
      note: '',
      assigneeId: target.kind === 'handling' ? target.issue.assigneeId : null,
      severity: 'issue' in target ? target.issue.severity : 'normal',
      returnToInProgress: false,
      resolution: 'fixed',
    });
    initial.current = JSON.stringify(form.getFieldsValue(true));
    return () => refreshController.current?.abort();
  }, [target, form]);

  async function refreshCloseReview() {
    if (target?.kind !== 'close' || refreshing) return;
    const captured = target;
    const controller = new AbortController();
    refreshController.current?.abort();
    refreshController.current = controller;
    const current = () =>
      !controller.signal.aborted && currentTarget.current === captured;
    setRefreshing(true);
    setRefreshError(undefined);
    setRepairRefreshNeeded(true);
    try {
      const result = await api(
        `/projects/${project.id}/issues/${captured.issue.id}`,
        { signal: controller.signal },
        issueDetailSchema,
      );
      if (current()) {
        setRepairReview(result);
        setRepairRefreshed(true);
        setRepairRefreshNeeded(false);
      }
    } catch (failure) {
      if (current()) setRefreshError(describeError(failure));
    } finally {
      if (current()) setRefreshing(false);
    }
  }
  async function refreshHandling() {
    if (target?.kind !== 'handling' || refreshing || command.pending) return;
    const captured = target;
    const controller = new AbortController();
    refreshController.current?.abort();
    refreshController.current = controller;
    setRefreshing(true);
    setRefreshError(undefined);
    setComparison(null);
    try {
      const result = await api(
        `/projects/${project.id}/issues/${target.issue.id}`,
        { signal: controller.signal },
        issueDetailSchema,
      );
      if (!controller.signal.aborted && currentTarget.current === captured)
        setComparison(result.issue);
    } catch (failure) {
      if (!controller.signal.aborted && currentTarget.current === captured)
        setRefreshError(describeError(failure));
    } finally {
      if (!controller.signal.aborted && currentTarget.current === captured)
        setRefreshing(false);
    }
  }
  function memberName(id: string | null) {
    if (id === null) return '待认领';
    const member = members.find((row) => row.id === id);
    return member ? `${member.displayName}（${member.account}）` : id;
  }
  function leaveCloseReview(continueAction: () => void) {
    if (!dirty) {
      continueAction();
      return;
    }
    confirm({
      title: '放弃未保存的关闭说明？',
      okText: '放弃并继续',
      cancelText: '继续编辑',
      onOk: continueAction,
    });
  }
  async function save(values: IssueFields) {
    if (
      !target ||
      uploading ||
      refreshing ||
      staleHandling ||
      cannotClose ||
      saved
    )
      return;
    const response = await command.run(async (commandId) => {
      if (target.kind === 'dismiss')
        return api(
          `/projects/${project.id}/problems/${target.problem.id}/dismiss`,
          {
            method: 'POST',
            body: dismissProblemInputSchema.parse({
              commandId,
              rowVersion: target.problem.rowVersion,
              note: values.note ?? '',
            }),
          },
          problemDismissalReceiptSchema,
        );
      const base = {
        commandId,
        rowVersion:
          target.kind === 'handling'
            ? (handlingBasis ?? target.issue).rowVersion
            : (closeReview?.issue ?? target.issue).rowVersion,
      };
      if (target.kind === 'handling')
        return api(
          `/projects/${project.id}/issues/${target.issue.id}/handling`,
          {
            method: 'POST',
            body: issueHandlingInputSchema.parse({
              ...base,
              action: target.action,
              note: values.note ?? '',
              ...(['assign', 'transfer'].includes(target.action)
                ? { assigneeId: values.assigneeId ?? null }
                : {}),
            }),
          },
          issueResponseSchema,
        );
      if (target.kind === 'severity')
        return api(
          `/projects/${project.id}/issues/${target.issue.id}/severity`,
          {
            method: 'POST',
            body: issueSeverityInputSchema.parse({
              ...base,
              severity: values.severity,
            }),
          },
          issueResponseSchema,
        );
      if (target.kind === 'verification')
        return api(
          `/projects/${project.id}/issues/${target.issue.id}/manual-verification`,
          {
            method: 'POST',
            body: manualVerificationInputSchema.parse({
              ...base,
              outcome: values.outcome,
              ...(values.verificationCanvas?.body.trim() && {
                record: { body: values.verificationCanvas.body },
              }),
              scopeDescription: values.scopeDescription ?? '',
              returnToInProgress:
                values.outcome === 'failed' && values.returnToInProgress,
            }),
          },
          manualVerificationReceiptSchema,
        );
      try {
        return await api(
          `/projects/${project.id}/issues/${target.issue.id}/lifecycle`,
          {
            method: 'POST',
            body: webSingleIssueLifecycleInputSchema.parse({
              ...base,
              action: target.kind,
              resolution: values.resolution ?? 'fixed',
              note: values.note ?? '',
              ...(target.kind === 'close' &&
                (values.resolution ?? 'fixed') === 'fixed' &&
                verificationBasis && {
                  expectedVerificationId: verificationBasis.id,
                }),
            }),
          },
          issueResponseSchema,
        );
      } catch (failure) {
        if (
          target.kind === 'close' &&
          failure instanceof ApiError &&
          (failure.code === 'STALE_BASE_REVISION' ||
            failure.code === 'PRECONDITIONS_MISSING')
        ) {
          await refreshCloseReview();
          return null;
        }
        throw failure;
      }
    });
    if (response) {
      setSaved(true);
      setDirty(false);
      const message =
        target.kind === 'handling' && target.action === 'ready-for-retest'
          ? '已提交处理，等待复测'
          : target.kind === 'verification'
            ? verificationObservation
              ? '已登记复测观察'
              : '已登记复测'
            : target.kind === 'close'
              ? '缺陷已关闭'
              : undefined;
      await onSaved(
        message && 'issue' in target
          ? { issueId: target.issue.id, message }
          : undefined,
      );
      if (currentTarget.current === target) onClose();
    }
  }
  const title =
    target?.kind === 'handling'
      ? actionLabels[target.action]
      : target?.kind === 'dismiss'
        ? '测试判定非缺陷'
        : target?.kind === 'verification'
          ? verificationObservation
            ? '登记复测观察'
            : '登记人工复测'
          : target?.kind === 'severity'
            ? '调整严重程度'
            : target?.kind === 'close'
              ? '关闭缺陷'
              : '明确重新打开正式缺陷';
  return (
    <CommandDialog
      open={target !== null}
      title={title}
      command={command}
      dirty={dirty}
      busy={uploading || refreshing || saved}
      allowSave={!staleHandling && !cannotClose}
      onClose={onClose}
      onSave={() => form.submit()}
      saveLabel={
        target?.kind === 'close'
          ? '确认关闭'
          : verificationObservation
            ? '保存观察'
            : title
      }
    >
      {staleHandling && (
        <Alert
          type="warning"
          showIcon
          className="section-alert"
          title="指派基准已变化，当前负责人选择和说明草稿已保留"
          description={
            <Space direction="vertical">
              <span>
                请先只读刷新并比较最新状态，再明确采用新基准；不会自动覆盖或提交。
              </span>
              <Button
                loading={refreshing}
                disabled={command.pending || command.uncertain}
                onClick={() => void refreshHandling()}
              >
                保留草稿并刷新最新状态
              </Button>
              {refreshError && (
                <Typography.Text type="danger">{refreshError}</Typography.Text>
              )}
              {comparison && target?.kind === 'handling' && (
                <>
                  <span>
                    编辑基准 v{(handlingBasis ?? target.issue).rowVersion}：
                    {memberName((handlingBasis ?? target.issue).assigneeId)}
                    ；最新 v{comparison.rowVersion}：
                    {memberName(comparison.assigneeId)} ·{' '}
                    {issueStateLabels[comparison.state]}
                  </span>
                  <Button
                    onClick={() => {
                      setHandlingBasis(comparison);
                      setComparison(null);
                      command.setError(undefined);
                    }}
                  >
                    采用最新基准，保留草稿继续编辑
                  </Button>
                </>
              )}
            </Space>
          }
        />
      )}
      {!staleHandling && handlingBasis && (
        <p className="caption">
          已采用最新指派版本 v{handlingBasis.rowVersion}
        </p>
      )}
      {verificationObservation && (
        <p className="caption">
          处理人提交复测后，需要重新验证才能按已修复关闭。
        </p>
      )}
      <Form
        form={form}
        layout="vertical"
        onValuesChange={() =>
          setDirty(
            JSON.stringify(form.getFieldsValue(true)) !== initial.current,
          )
        }
        onFinish={(values) => void save(values)}
      >
        {target?.kind === 'handling' &&
          ['assign', 'transfer'].includes(target.action) && (
            <AssigneeField
              members={members}
              disabled={command.pending}
              required={target.action === 'transfer'}
            />
          )}
        {target?.kind === 'severity' ? (
          <Form.Item name="severity" label="严重程度">
            <Select
              disabled={command.pending}
              options={issueSeveritySchema.options.map((value) => ({
                value,
                label: severityLabels[value],
              }))}
            />
          </Form.Item>
        ) : (
          <>
            {target?.kind === 'verification' && (
              <>
                <p className="caption">
                  {target.requirementLabel ??
                    (target.issue.requirementVersionId
                      ? '沿用缺陷关联需求版本'
                      : '未指定需求版本')}
                </p>
                <Form.Item
                  name="scopeDescription"
                  label="本次实际复测范围（可补充具体场景、用例或被测构建）"
                  rules={[{ max: 10000 }]}
                >
                  <Input.TextArea
                    rows={2}
                    maxLength={10000}
                    disabled={command.pending}
                    placeholder="留空表示沿用缺陷关联需求版本，未额外声明用例范围"
                  />
                </Form.Item>
                <Form.Item
                  name="outcome"
                  label="人工复测结论"
                  rules={[{ required: true }]}
                >
                  <Select
                    disabled={command.pending}
                    options={[
                      { value: 'passed', label: '通过' },
                      { value: 'failed', label: '未通过' },
                    ]}
                  />
                </Form.Item>
                <Form.Item name="verificationCanvas" label="复测过程与证据">
                  <EvidenceCanvasEditor
                    id="issue-verification-evidence"
                    label="复测过程与证据"
                    projectId={project.id}
                    disabled={command.pending}
                    onBusy={setUploading}
                    placeholder="写下本轮操作和观察，可在对应位置粘贴截图或拖入文件。"
                    pasteOnly
                    large
                  />
                </Form.Item>
                {outcome === 'failed' && target.issue.state !== 'closed' && (
                  <Form.Item name="returnToInProgress" valuePropName="checked">
                    <Checkbox disabled={command.pending}>
                      {target.issue.assigneeId
                        ? '退回处理中，由 ' +
                          memberName(target.issue.assigneeId) +
                          ' 继续处理'
                        : '退回待处理，等待认领'}
                    </Checkbox>
                  </Form.Item>
                )}
              </>
            )}
            {target?.kind === 'close' && (
              <>
                <Form.Item name="resolution" label="关闭原因">
                  <Select
                    disabled={command.pending}
                    options={[
                      { value: 'fixed', label: '已修复' },
                      { value: 'notDefect', label: '非缺陷' },
                      { value: 'cannotReproduce', label: '无法复现' },
                    ]}
                  />
                </Form.Item>
                {repairRefreshNeeded ? (
                  <p className="caption" role="status">
                    {refreshing
                      ? '正在核对最新缺陷状态和复测记录。'
                      : refreshError}
                    {!refreshing && (
                      <Button
                        type="link"
                        onClick={() => void refreshCloseReview()}
                      >
                        重新读取
                      </Button>
                    )}
                  </p>
                ) : (
                  closeReview && (
                    <div className="mb">
                      {repairRefreshed && (
                        <p className="caption" role="status">
                          状态或复测依据已变化，请查看最新信息后提交。
                        </p>
                      )}
                      {closeReview.issue.state === 'closed' ? (
                        <p className="caption">此缺陷已关闭。</p>
                      ) : (
                        !needsBasis && (
                          <RepairReviewMessage
                            target={target}
                            review={closeReview}
                            index={verificationIndex}
                            members={members}
                            canAct={project.roles.includes('tester')}
                            disabled={command.pending || command.uncertain}
                            onClose={onClose}
                            onLeave={leaveCloseReview}
                          />
                        )
                      )}
                    </div>
                  )
                )}
              </>
            )}
            {target?.kind !== 'verification' && (
              <Form.Item
                name="note"
                label={needsBasis ? '关闭依据' : '说明（可留空）'}
                rules={
                  needsBasis
                    ? [
                        {
                          required: true,
                          whitespace: true,
                          message: '请填写实际判断依据',
                        },
                      ]
                    : []
                }
              >
                <Input.TextArea
                  rows={4}
                  maxLength={10000}
                  disabled={command.pending}
                />
              </Form.Item>
            )}
          </>
        )}
      </Form>
    </CommandDialog>
  );
}
