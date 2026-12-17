import { businessNumber, humanText } from './business-numbers';
import { ActionEvidence } from './action-evidence';
import { InlineNotice } from './inline-notice';
import { createContext, useContext, useState } from 'react';
import { Alert, Card, Collapse, Tag, Typography } from 'antd';
import type { z } from 'zod';
import type {
  resultItemSchema,
  resultEvidenceGapSchema,
} from '../../../packages/contracts/src/domain';
import type { resultScopeItemSchema } from '../../../packages/contracts/src/ui-results';
import { EvidenceGallery } from './evidence-gallery';
import type { EvidenceGalleryItem } from './evidence-gallery';
import { StatusTag } from './semantic-status';
import { AppIcon } from './app-icon';

type Content = z.infer<typeof resultItemSchema>;
type Scope = z.infer<typeof resultScopeItemSchema>;
type Gap = z.infer<typeof resultEvidenceGapSchema>;

export const outcomeLabels: Record<string, string> = {
  passed: '通过',
  failed: '失败',
  blocked: '受阻',
  inconclusive: '证据不足',
  notExecuted: '未执行',
  notReported: '未回传',
  notAssessed: '尚无人工最终结论',
};
const gapLabels: Record<Gap['state'], string> = {
  notCaptured: '未采集',
  pendingUpload: '已采集待上传',
  uploadFailed: '上传失败',
};
export const ReportBlockageContext = createContext(false);
export function reportOutcomeLabel(
  outcome: string,
  usesBlockagePolicy: boolean,
) {
  return outcome === 'blocked' && usesBlockagePolicy
    ? '阻塞'
    : (outcomeLabels[outcome] ?? outcome);
}
export function ResultOutcomeTag({ outcome }: { outcome: string }) {
  const usesBlockagePolicy = useContext(ReportBlockageContext);
  return (
    <StatusTag
      tone={
        outcome === 'passed'
          ? 'success'
          : outcome === 'failed'
            ? 'error'
            : outcome === 'blocked' || outcome === 'inconclusive'
              ? 'warning'
              : 'neutral'
      }
    >
      {reportOutcomeLabel(outcome, usesBlockagePolicy)}
    </StatusTag>
  );
}

export function EvidenceGapList({ gaps }: { gaps: readonly Gap[] }) {
  if (!gaps.length) return null;
  return (
    <div className="result-evidence-gaps">
      {gaps.map((gap, index) => (
        <article className="result-evidence-gap" key={index}>
          <Tag
            color={
              gap.state === 'uploadFailed'
                ? 'error'
                : gap.state === 'pendingUpload'
                  ? 'processing'
                  : 'warning'
            }
          >
            {gapLabels[gap.state]}
          </Tag>
          <strong>{gap.label}</strong>
          {gap.ordinal && (
            <span className="result-review-muted">步骤 {gap.ordinal}</span>
          )}
          {gap.assertionIds?.length ? (
            <span className="result-review-muted">
              断言 {humanText(gap.assertionIds.join('、'))}
            </span>
          ) : null}
          <p className="result-review-lines">{gap.reason}</p>
        </article>
      ))}
    </div>
  );
}

function BusinessAssertions({
  scope,
  content,
  evidence,
  onOpen,
}: {
  scope: Scope | undefined;
  content: Content;
  evidence: readonly EvidenceGalleryItem[];
  onOpen: (item: EvidenceGalleryItem) => void;
}) {
  const records = content.observations ?? [];
  const assertions = scope?.assertions ?? [];
  const looseRecords = records.filter(
    (entry) => !entry.assertionIds?.length && !entry.stepOrdinals?.length,
  );
  if (!assertions.length && !looseRecords.length) return null;
  return (
    <section
      className="result-business-assertions"
      aria-label="业务断言与实际观察"
    >
      <h3>业务断言与实际观察</h3>
      {assertions.map((assertion, index) => {
        const judgment = content.assertionResults?.find(
          (entry) => entry.assertionId === assertion.id,
        );
        const observations = records.filter((entry) =>
          entry.assertionIds?.includes(assertion.id),
        );
        const refs = new Set(
          observations.flatMap((entry) => entry.evidenceRefs ?? []),
        );
        const gaps = (content.evidenceGaps ?? []).filter((entry) =>
          entry.assertionIds?.includes(assertion.id),
        );
        return (
          <article className="result-review-panel" key={assertion.id}>
            <div className="result-review-header">
              <span className="result-review-muted">断言 {index + 1}</span>
              {judgment ? (
                <ResultOutcomeTag outcome={judgment.outcome} />
              ) : (
                <Tag>未记录断言结论</Tag>
              )}
            </div>
            <div className="result-review-comparison">
              <div>
                <span className="result-review-muted">可核对预期</span>
                <p className="result-review-lines">{assertion.expected}</p>
              </div>
              <div
                className={
                  judgment?.outcome === 'failed'
                    ? 'result-review-actual-failed'
                    : undefined
                }
              >
                <span className="result-review-muted">实际观察</span>
                {observations.length ? (
                  observations.map((entry, ordinal) => (
                    <div key={ordinal} className="result-review-lines">
                      <p>{entry.actual}</p>
                      {!!entry.actionOrdinals?.length && (
                        <small className="caption">
                          实际操作 {entry.actionOrdinals.join('、')}
                        </small>
                      )}
                    </div>
                  ))
                ) : (
                  <p>{judgment?.reason || '该断言没有对应实际观察。'}</p>
                )}
              </div>
            </div>
            {judgment?.reason && observations.length > 0 && (
              <p className="result-review-lines caption">{judgment.reason}</p>
            )}
            <EvidenceGallery
              items={evidence.filter((item) =>
                refs.has(item.manifest.localEvidenceId),
              )}
              onOpen={onOpen}
              emptyText={null}
            />
            <EvidenceGapList gaps={gaps} />
          </article>
        );
      })}
      {looseRecords.map((entry, index) => (
        <article key={index} className="result-review-panel">
          <h4>其它现场观察</h4>
          <p className="result-review-lines">{entry.actual}</p>
          <EvidenceGallery
            items={evidence.filter((item) =>
              entry.evidenceRefs?.includes(item.manifest.localEvidenceId),
            )}
            onOpen={onOpen}
            emptyText={null}
          />
        </article>
      ))}
    </section>
  );
}

export function ResultUiSteps({
  content,
  scope,
  evidence,
  initialStep,
  initialAction,
  onStepSelect,
  onActionSelect,
  onOpen,
  imageReading = false,
}: {
  content: Content;
  scope?: Scope | undefined;
  evidence: readonly EvidenceGalleryItem[];
  initialStep?: number | undefined;
  initialAction?: number | undefined;
  onStepSelect?: ((ordinal: number) => void) | undefined;
  onActionSelect?: ((ordinal: number) => void) | undefined;
  onOpen: (item: EvidenceGalleryItem) => void;
  imageReading?: boolean;
}) {
  const steps = scope?.steps ?? [];
  const observations = content.stepObservations ?? [];
  const actions = content.actualActions ?? [];
  const byAction = actions.length > 0;
  const observedOnly = !steps.length && observations.length > 0;
  const entries = byAction
    ? actions.map((label, index) => ({ ordinal: index + 1, label }))
    : steps.length
      ? steps.map((step, index) => ({ ordinal: index + 1, label: step.action }))
      : [...observations]
          .sort((left, right) => left.ordinal - right.ordinal)
          .map((step) => ({
            ordinal: step.ordinal,
            label: '实录步骤 ' + step.ordinal,
          }));
  const fromFrozen =
    initialStep === undefined
      ? undefined
      : content.observations?.find((observation) =>
          observation.stepOrdinals?.includes(initialStep),
        )?.actionOrdinals?.[0];
  const originalStep =
    (byAction
      ? (initialAction ??
        fromFrozen ??
        content.resultSummary?.focusActionOrdinal)
      : (initialStep ??
        observations.find((step) => step.outcome === 'failed')?.ordinal)) ??
    entries[0]?.ordinal ??
    1;
  const [picked, setPicked] = useState<number>();
  const ordinal =
    (byAction ? initialAction : initialStep) ?? picked ?? originalStep;
  const selected = entries.find((entry) => entry.ordinal === ordinal);
  const linked = (content.observations ?? []).filter((entry) =>
    (byAction ? entry.actionOrdinals : entry.stepOrdinals)?.includes(ordinal),
  );
  const linkedSteps = new Set(
    linked.flatMap((entry) => entry.stepOrdinals ?? []),
  );
  const step = byAction ? undefined : steps[ordinal - 1];
  const observation = byAction
    ? undefined
    : observations.find((entry) => entry.ordinal === ordinal);
  const assertionIds = new Set(
    linked.flatMap((entry) => entry.assertionIds ?? []),
  );
  const assertions =
    scope?.assertions?.filter((entry) => assertionIds.has(entry.id)) ?? [];
  const outcome =
    observation?.outcome ??
    (byAction &&
    content.assertionResults?.some(
      (entry) =>
        assertionIds.has(entry.assertionId) && entry.outcome === 'failed',
    )
      ? 'failed'
      : undefined);
  const refs = new Set([
    ...(observation?.evidenceRefs ?? []),
    ...linked.flatMap((entry) => entry.evidenceRefs ?? []),
  ]);
  const uniqueActual = [
    ...new Set([
      ...(observation ? [observation.actual] : []),
      ...linked.map((entry) => entry.actual),
    ]),
  ];
  function select(value: number) {
    setPicked(value);
    if (byAction) onActionSelect?.(value);
    else onStepSelect?.(value);
  }
  return (
    <div className="result-review-content">
      {entries.length > 0 ? (
        <div className="result-review-layout">
          <aside className="result-review-panel" aria-label="执行步骤">
            <div className="result-review-header">
              <h3>
                {byAction
                  ? '本轮实际操作'
                  : observedOnly
                    ? '实录步骤'
                    : '参考步骤'}
              </h3>
              <small className="result-review-muted">
                共 {entries.length} 步
              </small>
            </div>
            <ol className="result-review-ordered">
              {entries.map((entry) => (
                <li key={entry.ordinal}>
                  <button
                    type="button"
                    className="result-review-step-button"
                    aria-current={
                      ordinal === entry.ordinal ? 'step' : undefined
                    }
                    aria-label={
                      `步骤 ${entry.ordinal}，${entry.label}` +
                      (byAction &&
                      content.resultSummary?.focusActionOrdinal ===
                        entry.ordinal
                        ? '，问题步骤'
                        : '')
                    }
                    onClick={() => select(entry.ordinal)}
                  >
                    <span className="result-review-step-number">
                      {entry.ordinal}
                    </span>
                    <strong
                      className="result-review-step-title"
                      title={entry.label}
                    >
                      {entry.label}
                    </strong>
                    {byAction &&
                      content.resultSummary?.focusActionOrdinal ===
                        entry.ordinal && (
                        <span
                          className="result-review-step-issue"
                          title="问题步骤"
                        >
                          <AppIcon name="bug" />
                        </span>
                      )}
                  </button>
                </li>
              ))}
            </ol>
          </aside>
          <section
            className="result-review-panel result-review-content"
            aria-label="步骤观察"
          >
            {selected ? (
              <>
                <div className="result-review-header">
                  <div>
                    <small className="result-review-muted">
                      {byAction
                        ? '实际操作'
                        : observedOnly
                          ? '归档观察'
                          : '冻结步骤'}{' '}
                      · 步骤 {ordinal}
                    </small>
                    <h3>{selected.label}</h3>
                  </div>
                  {outcome && <ResultOutcomeTag outcome={outcome} />}
                </div>
                <div className="result-review-comparison">
                  {(step || assertions.length > 0) && (
                    <div>
                      <span className="result-review-muted">预期结果</span>
                      {step && (
                        <p className="result-review-lines">
                          {step.expected ?? '该步骤没有单独预期'}
                        </p>
                      )}
                      {assertions.map((entry) => (
                        <p key={entry.id} className="result-review-lines">
                          {entry.expected}
                        </p>
                      ))}
                    </div>
                  )}
                  <div
                    className={
                      outcome === 'failed'
                        ? 'result-review-actual-failed'
                        : undefined
                    }
                  >
                    <span className="result-review-muted">实际观察</span>
                    {uniqueActual.map((text) => (
                      <p key={text} className="result-review-lines">
                        {text}
                      </p>
                    ))}
                    {!uniqueActual.length && <p>该步骤未单独记录实际观察。</p>}
                  </div>
                </div>
                {byAction ? (
                  <ActionEvidence
                    key={ordinal}
                    content={content}
                    ordinal={ordinal}
                    evidence={evidence}
                    onOpen={onOpen}
                  />
                ) : (
                  <div
                    className={
                      imageReading ? 'result-step-evidence' : undefined
                    }
                  >
                    <h3>步骤证据</h3>
                    <EvidenceGallery
                      items={evidence.filter((item) =>
                        refs.has(item.manifest.localEvidenceId),
                      )}
                      onOpen={onOpen}
                      emptyText="该步骤没有关联文件"
                    />
                  </div>
                )}
                <EvidenceGapList
                  gaps={(content.evidenceGaps ?? []).filter((gap) =>
                    byAction
                      ? (gap.ordinal !== undefined &&
                          linkedSteps.has(gap.ordinal)) ||
                        gap.assertionIds?.some((id) => assertionIds.has(id))
                      : gap.ordinal === ordinal,
                  )}
                />
              </>
            ) : (
              <Alert
                type="warning"
                showIcon
                title={`此结果未记录步骤 ${ordinal}。`}
              />
            )}
          </section>
        </div>
      ) : (
        <InlineNotice
          title="原版本未记录分步"
          description="此结果保留整体观察和原执行动作。"
        />
      )}
      {scope && (
        <Collapse
          size="small"
          items={[
            {
              key: 'scope',
              label: '用例依据与参考步骤',
              children: (
                <div className="result-review-content">
                  <p className="caption">
                    冻结用例修订 ·{' '}
                    {scope.revisionNo
                      ? 'r' + scope.revisionNo
                      : businessNumber(scope.revisionId, '未记录修订')}
                  </p>
                  {scope.preconditions.length > 0 && (
                    <div>
                      <strong>前置条件</strong>
                      <ul>
                        {scope.preconditions.map((condition, index) => (
                          <li key={index}>{condition}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {scope.expected && (
                    <div>
                      <strong>整体预期</strong>
                      <p className="result-review-lines">{scope.expected}</p>
                    </div>
                  )}
                  {steps.length > 0 && (
                    <ol>
                      {steps.map((entry, index) => (
                        <li key={index}>
                          {entry.action}
                          {entry.expected && (
                            <p className="caption">{entry.expected}</p>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}
      {scope?.assertions?.length || content.assertionResults?.length ? (
        <Collapse
          size="small"
          items={[
            {
              key: 'assertions',
              label: '业务断言与取证',
              children: (
                <BusinessAssertions
                  scope={scope}
                  content={content}
                  evidence={evidence}
                  onOpen={onOpen}
                />
              ),
            },
          ]}
        />
      ) : null}
      <OverallObservation content={content} hideActions />
      {content.evidenceGaps?.length ? (
        <EvidenceGapList gaps={content.evidenceGaps} />
      ) : null}
    </div>
  );
}

export function OverallObservation({
  content,
  hideActions = false,
}: {
  content: Content;
  hideActions?: boolean;
}) {
  return (
    <Card
      size="small"
      title={hideActions ? '用例级整体观察' : '整体观察与实际动作'}
    >
      <Typography.Paragraph className="message-prose">
        {content.actualObservations}
      </Typography.Paragraph>
      {content.reason && (
        <Typography.Paragraph className="message-prose">
          {content.reason}
        </Typography.Paragraph>
      )}
      {!hideActions && content.actualActions?.length ? (
        <ol>
          {content.actualActions.map((action, index) => (
            <li className="result-review-lines" key={index}>
              {action}
            </li>
          ))}
        </ol>
      ) : null}
      {content.basis?.length ? (
        <Collapse
          items={[
            {
              key: 'basis',
              label: '资料依据',
              children: (
                <pre className="message-code">
                  {humanText(JSON.stringify(content.basis, null, 2))}
                </pre>
              ),
            },
          ]}
        />
      ) : null}
    </Card>
  );
}
