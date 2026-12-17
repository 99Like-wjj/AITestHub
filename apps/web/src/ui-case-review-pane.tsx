import { businessNumber } from './business-numbers';
import { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Space, Typography } from 'antd';
import { z } from 'zod';
import {
  assetSchema,
  type Asset,
} from '../../../packages/contracts/src/assets';
import { idSchema } from '../../../packages/contracts/src/base';
import {
  reopenCaseReviewReceiptSchema,
  uiCaseReviewDetailSchema,
} from '../../../packages/contracts/src/ui-reviews';
import { api, ApiError, describeError } from './api';
import { formatBeijingTime } from './beijing-time';
import type { CaseSuggestionDraft } from './ui-case-suggestion-draft';

type ReviewDetail = z.infer<typeof uiCaseReviewDetailSchema>;
type Suggestion = ReviewDetail['suggestions'][number];
const savedOpinionSchema = z.strictObject({
  opinionId: idSchema,
  asset: assetSchema,
});
const basis = (entry: Suggestion | undefined) =>
  entry?.rowVersion ? { id: entry.id, rowVersion: entry.rowVersion } : null;

export function UiCaseReviewPane({
  asset,
  review,
  draft,
  writable,
  approving,
  approvalReasons,
  autoNext,
  onAutoNext,
  onDraft,
  onBusy,
  onApprove,
  onReopened,
  focusOnOpen,
  onSuggestionFocus,
  onChanged,
}: {
  asset: Asset;
  review: ReviewDetail;
  draft: CaseSuggestionDraft | undefined;
  writable: boolean;
  approving: boolean;
  approvalReasons: string[] | undefined;
  autoNext: boolean;
  onAutoNext: (checked: boolean) => void;
  onDraft: (value: CaseSuggestionDraft | undefined) => void;
  onBusy: (busy: boolean) => void;
  onApprove: () => void;
  onReopened: () => Promise<void>;
  focusOnOpen: boolean;
  onSuggestionFocus: () => void;
  onChanged: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState<ReviewDetail>();
  const savingRef = useRef(false);
  const reopenCommand = useRef<{ id: string; approvalId: string } | undefined>(
    undefined,
  );
  const command = useRef<{ id: string; fingerprint: string } | undefined>(
    undefined,
  );
  const latest = (conflict ?? review).suggestions[0];
  const editing = writable && asset.reviewState !== 'approved';
  const text = draft?.body ?? latest?.body ?? '';
  const path = `/projects/${asset.projectId}/assets/${asset.id}/case-review`;
  function type(body: string) {
    if (body === (latest?.body ?? '')) onDraft(undefined);
    else onDraft({ body, base: draft ? draft.base : basis(latest) });
  }
  async function save() {
    const body = draft?.body.trim();
    if (!draft || !body || !editing || savingRef.current || approving) return;
    savingRef.current = true;
    setSaving(true);
    onBusy(true);
    setError(undefined);
    const fingerprint = JSON.stringify([body, draft.base]);
    if (command.current?.fingerprint !== fingerprint)
      command.current = { id: crypto.randomUUID(), fingerprint };
    try {
      await api(
        path,
        {
          method: 'POST',
          body: {
            commandId: command.current.id,
            body,
            targetRevisionId: asset.revisionId,
            base: draft.base,
          },
        },
        savedOpinionSchema,
      );
      command.current = undefined;
      setConflict(undefined);
      onDraft(undefined);
      await onChanged();
    } catch (failure: unknown) {
      setError(describeError(failure));
      if (failure instanceof ApiError && failure.status === 412) {
        try {
          setConflict(await api(path, {}, uiCaseReviewDetailSchema));
        } catch (readFailure: unknown) {
          setError(describeError(readFailure));
        }
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
      onBusy(false);
    }
  }

  async function reopen() {
    const approval = review.latestApproval;
    if (
      !approval ||
      approval.revisionId !== asset.revisionId ||
      !writable ||
      approving ||
      savingRef.current
    )
      return;
    savingRef.current = true;
    setSaving(true);
    onBusy(true);
    setError(undefined);
    if (reopenCommand.current?.approvalId !== approval.id)
      reopenCommand.current = {
        id: crypto.randomUUID(),
        approvalId: approval.id,
      };
    try {
      await api(
        path + '/reopen',
        {
          method: 'POST',
          body: {
            commandId: reopenCommand.current.id,
            approvalSnapshotId: approval.id,
            revisionId: asset.revisionId,
            rowVersion: asset.rowVersion,
          },
        },
        reopenCaseReviewReceiptSchema,
      );
      reopenCommand.current = undefined;
      await onReopened();
    } catch (failure: unknown) {
      setError(describeError(failure));
    } finally {
      savingRef.current = false;
      setSaving(false);
      onBusy(false);
    }
  }

  return (
    <>
      {editing && (
        <div className="ui-case-opinion-editor">
          <label htmlFor="ui-case-suggestion">修改建议</label>
          <Input.TextArea
            id="ui-case-suggestion"
            rows={5}
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                (event.ctrlKey || event.metaKey) &&
                event.key === 'Enter'
              ) {
                event.preventDefault();
                void save();
              }
            }}
            autoFocus={focusOnOpen}
            onFocus={onSuggestionFocus}
            value={text}
            maxLength={10000}
            placeholder="填写需要更正的步骤、条件或预期结果"
            disabled={saving || approving}
            onChange={(event) => type(event.target.value)}
          />
          {latest?.editedAt && (
            <div className="ui-case-last-editor">
              最后编辑 ·{' '}
              {latest.editedByName ??
                businessNumber(latest.createdBy, '无权查看')}{' '}
              · {formatBeijingTime(latest.editedAt, true)}
            </div>
          )}
          <div className="night-suggestion-actions">
            <span className="caption">
              {businessNumber(asset.id)} · r{asset.revisionNo}
            </span>
            <Button
              size="small"
              className="night-case-secondary"
              title="Ctrl + Enter 保存建议"
              disabled={!draft?.body.trim() || approving}
              loading={saving}
              onClick={() => void save()}
            >
              保存建议
            </Button>
          </div>
        </div>
      )}
      {conflict && (
        <Alert
          type="warning"
          showIcon
          title="当前建议已更新"
          description={
            <p className="preserve-lines">
              {latest?.body ?? '当前没有共用建议。'}
            </p>
          }
          action={
            <Button
              size="small"
              disabled={conflict.revisionId !== asset.revisionId}
              onClick={() => {
                onDraft({ body: text, base: basis(latest) });
                setError(undefined);
              }}
            >
              使用最新基准
            </Button>
          }
        />
      )}
      {error && !conflict && <Alert type="error" showIcon title={error} />}
      {editing && Boolean(approvalReasons?.length) && (
        <Typography.Text type="secondary">
          {approvalReasons?.join(' ')}
        </Typography.Text>
      )}
      {editing && (
        <div className="night-approval-dock">
          <Checkbox
            checked={autoNext}
            onChange={(event) => onAutoNext(event.target.checked)}
            disabled={saving || approving}
          >
            通过后自动切到下一条待评审用例
          </Checkbox>
          <Button
            type="primary"
            block
            loading={approving}
            disabled={saving || approvalReasons?.length !== 0}
            onClick={onApprove}
          >
            {draft ? '放弃草稿并通过' : '审批通过'}
          </Button>
        </div>
      )}
      {asset.reviewState === 'approved' && review.latestApproval && (
        <Space direction="vertical" size={6}>
          <Typography.Text>
            已审批通过 r{review.latestApproval.revisionNo}
          </Typography.Text>
          {writable &&
            review.latestApproval.revisionId === asset.revisionId && (
              <Button
                size="small"
                disabled={approving}
                loading={saving}
                onClick={() => void reopen()}
              >
                继续评审
              </Button>
            )}
        </Space>
      )}
      {latest?.response && (
        <div className="ui-case-review-response">
          <strong>处理说明 · 建议来自 r{latest.sourceRevisionNo}</strong>
          <p className="preserve-lines">{latest.response}</p>
        </div>
      )}
    </>
  );
}
