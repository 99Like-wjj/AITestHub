import { routeLocation, publicLink } from './business-numbers';
import { nightTablePagination } from './table-pagination';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Skeleton,
  Table,
  Tag,
  Typography,
} from 'antd';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base';
import { resultDetailSchema } from '../../../packages/contracts/src/ui-results';
import type {
  issueDetailSchema,
  ReportProblemReviewScope,
} from '../../../packages/contracts/src/issues';
import { api, describeError } from './api';
import { BeijingTime } from './beijing-time';
import { EvidenceCanvasPreview } from './evidence-canvas';
import { EvidenceGallery, type EvidenceType } from './evidence-gallery';
import { actionOwnership } from '../../../packages/contracts/src/evidence-ownership';
import { ResultUiSteps, EvidenceGapList, outcomeLabels } from './result-steps';
import { RequirementQuotes } from './requirement-quotes';

type IssueResultLink = {
  resultId: string;
  revisionId?: string;
};
type IssueEvidence = z.infer<typeof issueDetailSchema>['evidence'];
type IssueReviewEvidence = NonNullable<
  z.infer<typeof issueDetailSchema>['reviewEvidence']
>;
type ReviewedResult = z.infer<typeof resultDetailSchema>['result'];

export function resultLocation(
  projectId: string,
  link: IssueResultLink,
  ordinal?: number,
  report?: ReportProblemReviewScope,
) {
  const returnTo = routeLocation.hash;
  const params = new URLSearchParams({
    projectId,
    resultId: link.resultId,
    returnTo,
  });
  const issueId = idSchema.safeParse(
    new URLSearchParams(returnTo.split('?')[1]).get('issueId'),
  );
  if (issueId.success) params.set('fromIssueId', issueId.data);
  if (link.revisionId) params.set('resultRevisionId', link.revisionId);
  if (ordinal !== undefined) params.set('step', String(ordinal));
  if (report) {
    params.set('reportId', report.reportId);
    params.set('revisionId', report.reportRevisionId);
  }
  return `#reports?${params}`;
}

export function HumanReviewEvidence({
  projectId,
  entries,
  describeActor,
  onOpen,
}: {
  projectId: string;
  entries: IssueReviewEvidence;
  describeActor: (id: string) => string;
  onOpen: (id: string, evidenceType?: EvidenceType) => void;
}) {
  const manual = entries.filter(
    (entry) =>
      entry.retest || entry.retestNote || entry.note || entry.images.length,
  );
  if (!manual.length) return null;
  return (
    <section className="issue-human-review-evidence" aria-label="首次人工核验">
      <h2>首次人工核验</h2>
      {manual.map((entry) => (
        <Card
          key={entry.eventId}
          size="small"
          title={
            <>
              {entry.retest?.actorName ?? describeActor(entry.actorId)}{' '}
              {entry.retest?.source === 'draft' && <Tag>复测草稿</Tag>}
            </>
          }
          extra={
            <Typography.Text type="secondary">
              {entry.retest?.outcome && (
                <span>
                  {
                    (
                      {
                        reproduced: '已复现',
                        notReproduced: '未复现',
                        inconclusive: '证据不足',
                      } as const
                    )[entry.retest.outcome]
                  }{' '}
                  ·{' '}
                </span>
              )}
              <BeijingTime
                value={entry.retest?.observedAt ?? entry.createdAt}
                detail
              />
            </Typography.Text>
          }
        >
          {entry.retest?.record && (
            <EvidenceCanvasPreview
              value={{
                body: entry.retest.record.body,
                files: entry.retest.files ?? [],
              }}
            />
          )}
          {!entry.retest?.record && entry.retestNote && (
            <div className="issue-review-evidence-text">
              <label>复测观察</label>
              <p className="preserve-lines">{entry.retestNote}</p>
            </div>
          )}
          {!entry.retest?.record && entry.note && (
            <div className="issue-review-evidence-text">
              <label>复核说明</label>
              <p className="preserve-lines">{entry.note}</p>
            </div>
          )}
          {entry.resultId && (
            <a
              href={publicLink(
                resultLocation(
                  projectId,
                  {
                    resultId: entry.resultId,
                    ...(entry.resultRevisionId
                      ? { revisionId: entry.resultRevisionId }
                      : {}),
                  },
                  entry.reportReview?.stepOrdinal,
                  entry.reportReview,
                ),
              )}
              className="text-link-button"
            >
              {entry.reportReview?.stepOrdinal
                ? `定位来源第 ${entry.reportReview.stepOrdinal} 步`
                : '打开复核来源报告'}
            </a>
          )}
          {entry.images.length > 0 && (
            <EvidenceGallery
              items={entry.images.map((image) => ({
                fileId: image.fileId,
                originalName: image.originalName,
                fileAvailable: image.fileAvailable,
                source: 'manualAddition',
                manifest: {
                  localEvidenceId: image.fileId,
                  type: 'screenshot',
                  captureCompleteness: 'full',
                  capturedAt: entry.createdAt,
                },
              }))}
              onOpen={(image) => onOpen(image.fileId, 'screenshot')}
            />
          )}
        </Card>
      ))}
    </section>
  );
}

export function IssueDescription({
  projectId,
  text,
}: {
  projectId: string;
  text: string;
}) {
  return (
    <p className="preserve-lines">
      {text.split(/(https?:\/\/[^\s<>"']+)/u).map((part, index) => {
        if (index % 2 === 0) return part;
        try {
          const url = new URL(part);
          if (
            url.origin !== window.location.origin ||
            !url.hash.startsWith('#reports?')
          )
            return part;
          const query = new URLSearchParams(url.hash.slice('#reports?'.length));
          const candidate = idSchema.safeParse(query.get('resultId'));
          if (!candidate.success || query.get('projectId') !== projectId)
            return part;
          const revision = idSchema.safeParse(query.get('resultRevisionId'));
          const link = {
            resultId: candidate.data,
            ...(revision.success ? { revisionId: revision.data } : {}),
          };
          return (
            <a
              key={`${index}:${candidate.data}`}
              href={publicLink(resultLocation(projectId, link))}
              className="text-link-button"
            >
              打开关联测试结果
            </a>
          );
        } catch {
          return part;
        }
      })}
    </p>
  );
}

type SourceState = { detail?: ReviewedResult; error?: string };
export function useIssueResultSources(
  projectId: string,
  links: readonly IssueResultLink[],
) {
  const [sources, setSources] = useState<Map<string, SourceState>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    setSources(new Map());
    for (const id of new Set(links.map((link) => link.resultId))) {
      const store = (source: SourceState) => {
        if (!controller.signal.aborted)
          setSources((previous) => new Map(previous).set(id, source));
      };
      void api(
        `/projects/${projectId}/results/${id}`,
        { signal: controller.signal },
        resultDetailSchema,
      )
        .then(({ result }) => store({ detail: result }))
        .catch((failure: unknown) => store({ error: describeError(failure) }));
    }
    return () => controller.abort();
  }, [projectId, links]);
  return sources;
}
function sourceRevision(
  link: IssueResultLink | undefined,
  detail: ReviewedResult | undefined,
) {
  const id = link?.resultId;
  const requested =
    detail?.id === id && link?.revisionId
      ? detail?.history.find((row) => row.id === link.revisionId)
      : undefined;
  const originalContent =
    requested?.content ??
    (detail?.id === id && !link?.revisionId ? detail?.content : undefined);
  const scope = detail?.id === id ? detail?.scopeItem : undefined;
  return { requested, originalContent, scope };
}
export function IssueSourceSummary({
  link,
  source,
}: {
  link: IssueResultLink;
  source?: SourceState | undefined;
}) {
  const { originalContent, scope } = sourceRevision(link, source?.detail);
  if (source?.error) return <Alert type="warning" title={source.error} />;
  if (!source?.detail) return <Skeleton active paragraph={{ rows: 1 }} />;
  if (!originalContent)
    return <p className="caption">无法读取所关联的采集修订。</p>;
  const observed =
    originalContent.actualObservations ||
    originalContent.observations?.map((entry) => entry.actual).join('\n') ||
    originalContent.reason;
  const quotes = scope?.basisRefs?.filter((ref) => ref.quote) ?? [];
  return (
    <div className="result-reading-summary">
      <div className="result-review-comparison">
        <div>
          <span className="result-review-muted">预期结果</span>
          <p className="preserve-lines">
            {scope?.expected || '此修订未记录整体预期。'}
          </p>
        </div>
        <div
          className={
            originalContent.originalOutcome === 'failed'
              ? 'result-review-actual-failed'
              : undefined
          }
        >
          <span className="result-review-muted">
            实际观察 · {scope?.kind === 'API' ? '接口执行' : '来源执行'}
          </span>
          <p className="preserve-lines">
            {observed || '此修订未记录实际观察。'}
          </p>
        </div>
      </div>
      <details>
        <summary>需求原文</summary>
        <RequirementQuotes
          refs={quotes.length ? quotes : (originalContent.basis ?? [])}
        />
      </details>
    </div>
  );
}
export function LinkedResultEvidence({
  projectId,
  link,
  items,
  source,
  report,
  onOpen,
}: {
  projectId: string;
  link: IssueResultLink | undefined;
  items: IssueEvidence;
  source?: SourceState | undefined;
  report?: ReportProblemReviewScope | undefined;
  onOpen: (fileId: string, evidenceType?: EvidenceType) => void;
}) {
  const id = link?.resultId;
  const detail = source?.detail;
  const loadError = source?.error;
  const { requested, originalContent, scope } = sourceRevision(link, detail);
  const originEvidence = (
    detail && detail.id === id ? detail.evidence : []
  ).filter((file) =>
    originalContent?.evidenceRefs.includes(file.manifest.localEvidenceId),
  );
  const ownership = originalContent
    ? actionOwnership(originalContent)
    : undefined;
  const evidence = items
    .filter((file) =>
      originEvidence.some((expected) => expected.id === file.evidenceId),
    )
    .map((item) => ({
      ...item,
      source: item.manifest.source,
      relatedActions: ownership?.owners.get(item.manifest.localEvidenceId),
    }));
  return (
    <Card
      size="small"
      className="issue-execution-evidence"
      title={
        scope?.kind === 'API'
          ? '接口原始执行记录'
          : scope?.kind === 'UI'
            ? 'UI 原始测试记录'
            : '原始测试记录'
      }
      extra={
        link && (
          <a
            href={publicLink(
              resultLocation(projectId, link, undefined, report),
            )}
          >
            打开关联结果 ↗
          </a>
        )
      }
    >
      {id && !detail && !loadError && (
        <Skeleton active paragraph={{ rows: 2 }} />
      )}
      {loadError && <Alert type="warning" title={loadError} />}
      {detail && link?.revisionId && !requested && (
        <Alert type="warning" title="关联采集修订暂不可读取" />
      )}
      {originalContent && (
        <>
          {originalContent.resultSummary?.title &&
            originalContent.resultSummary.title !== scope?.title && (
              <strong>{originalContent.resultSummary.title}</strong>
            )}
          <div className="row wrap issue-review-snapshot">
            {requested && <Tag>结果 r{requested.revisionNo}</Tag>}
            {scope?.revisionNo && <Tag>用例 r{scope.revisionNo}</Tag>}
            <Tag>{outcomeLabels[originalContent.originalOutcome]}</Tag>
            <span className="caption">
              人工最终结论 ·{' '}
              {
                outcomeLabels[
                  detail?.assessments.find(
                    (row) => row.id === detail.assessmentRevisionId,
                  )?.finalOutcome ?? 'notAssessed'
                ]
              }
            </span>
          </div>
          {ownership?.notice && <Alert type="info" title={ownership.notice} />}
          {evidence.length > 0 ? (
            <div className="result-step-evidence night-linked-files">
              <EvidenceGallery
                items={evidence}
                onOpen={(item) => onOpen(item.fileId, item.manifest.type)}
              />
            </div>
          ) : (
            <p className="caption">
              {originalContent.evidenceRefs.length
                ? '关联证据当前不可读取。'
                : '这条采集记录未关联执行文件。'}
            </p>
          )}
          <EvidenceGapList gaps={originalContent.evidenceGaps ?? []} />
          <details
            className="night-source-detail"
            open={!!originalContent.actionEvidence}
          >
            <summary>实际动作、断言与步骤</summary>
            {scope?.kind === 'UI' ? (
              <ResultUiSteps
                content={originalContent}
                scope={scope}
                evidence={evidence}
                onOpen={(item) => onOpen(item.fileId, item.manifest.type)}
              />
            ) : (
              <>
                <p className="preserve-lines">
                  {originalContent.actualObservations}
                </p>
              </>
            )}
          </details>
        </>
      )}
    </Card>
  );
}

export function IssueEvidenceFiles({
  items,
  onEvidence,
}: {
  items: IssueEvidence;
  onEvidence: (id: string, type?: EvidenceType) => void;
}) {
  return (
    <Collapse
      items={[
        {
          key: 'all-evidence',
          label: '证据文件明细',
          children: (
            <Table
              rowKey="evidenceId"
              dataSource={items}
              pagination={nightTablePagination(items.length)}
              scroll={{ x: 800 }}
              columns={[
                {
                  title: '原件',
                  render: (_, row) => (
                    <Button
                      type="link"
                      onClick={() => onEvidence(row.fileId, row.manifest.type)}
                    >
                      {row.originalName}
                    </Button>
                  ),
                },
                { title: '字节状态', dataIndex: 'fileStatus' },
                {
                  title: '当前可用',
                  render: (_, row) =>
                    row.fileAvailable
                      ? '可按当前权限读取'
                      : '尚未验证/已不可用',
                },
                {
                  title: '来源/完整性',
                  render: (_, row) =>
                    `${row.manifest.source} / ${row.manifest.captureCompleteness}`,
                },
              ]}
            />
          ),
        },
      ]}
    />
  );
}
