import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  problemSchema,
  problemListQuerySchema,
  problemListResponseSchema,
  problemDetailSchema,
  reportProblemInputSchema,
  webReportProblemInputSchema,
  confirmProblemInputSchema,
  webConfirmProblemInputSchema,
  dismissProblemInputSchema,
  webDismissProblemInputSchema,
  recordProblemReviewRetestInputSchema,
  problemReviewRetestReceiptSchema,
  problemOperationLookupSchema,
  problemConfirmationReceiptSchema,
  problemDismissalReceiptSchema,
  previewProblemBatchInputSchema,
  commitProblemBatchInputSchema,
  problemBatchPreviewSchema,
  problemBatchReceiptSchema,
  reportProblemBatchScopeSchema,
  reportProblemBatchPreviewInputSchema,
  reportProblemBatchPreviewSchema,
  reportProblemBatchCommitSchema,
  reportProblemBatchReceiptSchema,
  type Problem,
} from '../../../contracts/src/issues.js';
import {
  resultItemSchema,
  scopeItemSchema,
} from '../../../contracts/src/domain.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { OperationService, canonicalJson } from '../operations/service.js';
import { DomainError, stale } from '../errors.js';
import { audit } from '../events.js';
import { assertSafeResultContent } from '../results/safety.js';
import { recordRequirementActivity } from '../requirements/service.js';
import { createIssueInTransaction } from './service.js';
import {
  issueRow,
  issueDto,
  issueEvent,
  lockIssueProject,
  requireRequirement,
  requireAssignee,
  evidenceDtos,
} from './common.js';
import { semanticDigest } from '../ui-executions/service.js';
import {
  assertReportConfirmation,
  latestReviewRetest,
  linkReviewImages,
  lockCurrentReport,
  lockReportResult,
  lockReportReview,
  projectReviewRetest,
  savedReviewRetests,
} from './review-evidence.js';

type ReviewConfirmation = ReturnType<typeof webConfirmProblemInputSchema.parse>;
type ReportBatchItem = z.infer<
  typeof reportProblemBatchPreviewSchema
>['items'][number];
const reportBatchSize = 100;

type ReportBatchRow = {
  result_id: string;
  current_revision_id: string;
  source_revision_id: string | null;
  title: string;
  observation: string;
  outcome: string;
  problem_id: string | null;
  row_version: number | null;
  state: ProblemRow['state'] | null;
  is_archived: boolean;
  already_linked: boolean;
  reviewed: boolean;
  has_evidence: boolean;
};

function reportBatchExclusion(
  row: ReportBatchRow,
  drafts: ReadonlySet<string>,
) {
  if (row.already_linked || row.state === 'confirmed') return '已有正式缺陷。';
  if (row.state === 'dismissed') return '此候选已排除。';
  if (row.is_archived) return '所属需求已归档。';
  if (
    row.outcome !== 'failed' ||
    (row.source_revision_id &&
      row.source_revision_id !== row.current_revision_id)
  )
    return '采集结果已更正，请逐条核对。';
  if (row.reviewed || drafts.has(row.result_id))
    return '已有人工复核或复测记录，请逐条处理。';
  if (!row.problem_id) return '缺少明确的候选和需求归属，请逐条处理。';
  if (!row.observation.trim() && !row.has_evidence)
    return '缺少实际观察及已核验的证据。';
  return null;
}

async function reportBatchRows(
  tx: SqlExecutor,
  projectId: string,
  runId: string,
  resultId?: string,
) {
  const rows = await tx.query<ReportBatchRow>(
    `SELECT r.id result_id,r.current_revision_id,p.source_result_revision_id source_revision_id,
      COALESCE(p.title,rr.content#>>'{resultSummary,title}',i.snapshot#>>'{content,title}','执行结果') title,
      COALESCE(rr.content->>'actualObservations','') observation,rr.content->>'originalOutcome' outcome,
      p.id problem_id,p.row_version,p.state,req.archived_at IS NOT NULL is_archived,
      EXISTS(SELECT 1 FROM app.issue_result_links l JOIN app.issues existing ON existing.id=l.issue_id
        WHERE l.project_id=r.project_id AND l.result_id=r.id
          AND l.source_revision_id=r.current_revision_id AND existing.merged_into_id IS NULL) already_linked,
      (r.current_assessment_revision_id IS NOT NULL OR EXISTS(
        SELECT 1 FROM app.audit_events e WHERE e.project_id=r.project_id AND (
          (e.action='problem.review-retest' AND e.object_id=p.id) OR
          (e.action='result.human-retest' AND e.object_id=r.id
            AND e.payload#>>'{reportReview,resultRevisionId}'=r.current_revision_id::text)
        )
      )) reviewed,
      EXISTS(SELECT 1 FROM app.result_evidence_links l JOIN app.run_evidence e ON e.id=l.evidence_id
        JOIN app.file_resources f ON f.id=e.file_id AND f.project_id=r.project_id
        WHERE l.result_id=r.id AND rr.content->'evidenceRefs' ? e.local_evidence_id
          AND f.status='verified' AND f.deleted_at IS NULL) has_evidence
    FROM app.results r JOIN app.run_items i ON i.id=r.run_item_id
    JOIN app.result_revisions rr ON rr.result_id=r.id AND rr.id=r.current_revision_id
    LEFT JOIN app.problem_candidates p ON p.project_id=r.project_id AND p.source_result_id=r.id
    LEFT JOIN app.requirements req ON req.project_id=p.project_id AND req.id=p.requirement_id
    WHERE r.project_id=$1 AND r.run_id=$2 AND ($3::uuid IS NULL OR r.id=$3)
      AND (p.id IS NOT NULL OR rr.content->>'originalOutcome'='failed')
    ORDER BY i.ordinal,r.id`,
    [projectId, runId, resultId ?? null],
  );
  return rows.rows;
}

interface ProblemRow {
  id: string;
  project_id: string;
  requirement_id: string;
  requirement_version_id: string | null;
  module_id: string | null;
  module_title: string | null;
  run_id: string;
  source_result_id: string | null;
  source_result_revision_id: string | null;
  title: string;
  description: string;
  suggested_severity: 'severe' | 'normal' | 'minor';
  source: 'uiResult' | 'apiResult' | 'extraFinding';
  state: 'pendingConfirmation' | 'confirmed' | 'dismissed';
  created_by: string;
  row_version: number;
  decision_note: string;
  created_at: Date;
  updated_at: Date;
  issue_id: string | null;
  execution_provenance:
    'local-ai' | 'protocol-synthetic' | 'unknown' | 'platform-api';
}
const problemSelect = `SELECT p.*,l.issue_id,r.execution_provenance FROM app.problem_candidates p JOIN app.runs r ON r.id=p.run_id LEFT JOIN app.issue_problem_links l ON l.problem_id=p.id`;
const dto = (row: ProblemRow): Problem =>
  problemSchema.parse({
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    requirementVersionId: row.requirement_version_id,
    ...(row.module_id && row.module_title
      ? { responsibilityModule: { id: row.module_id, title: row.module_title } }
      : {}),
    runId: row.run_id,
    sourceResultId: row.source_result_id,
    sourceResultRevisionId: row.source_result_revision_id,
    title: row.title,
    description: row.description,
    suggestedSeverity: row.suggested_severity,
    source: row.source,
    state: row.state,
    createdBy: row.created_by,
    rowVersion: row.row_version,
    decisionNote: row.decision_note,
    confirmedIssueId: row.issue_id,
    sourceExecutionProvenance: row.execution_provenance,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
async function problemRow(
  tx: SqlExecutor,
  projectId: string,
  id: string,
  lock = false,
): Promise<ProblemRow> {
  if (
    lock &&
    !(
      await tx.query(
        'SELECT id FROM app.problem_candidates WHERE project_id=$1 AND id=$2 FOR UPDATE',
        [projectId, id],
      )
    ).rowCount
  )
    throw new DomainError('NOT_FOUND', '此项目内没有该待确认问题。', 404);
  const row = (
    await tx.query<ProblemRow>(
      `${problemSelect} WHERE p.project_id=$1 AND p.id=$2`,
      [projectId, id],
    )
  ).rows[0];
  if (!row)
    throw new DomainError('NOT_FOUND', '此项目内没有该待确认问题。', 404);
  return row;
}
async function linkProblemResults(
  tx: SqlExecutor,
  projectId: string,
  problemId: string,
  resultIds: readonly string[],
  runId?: string,
): Promise<void> {
  for (const resultId of [...new Set(resultIds)].sort()) {
    const result = (
      await tx.query<{ current_revision_id: string; run_id: string }>(
        'SELECT current_revision_id,run_id FROM app.results WHERE project_id=$1 AND id=$2',
        [projectId, resultId],
      )
    ).rows[0];
    if (!result || (runId && result.run_id !== runId))
      throw new DomainError(
        'NOT_FOUND',
        '关联结果须属于此项目及明确来源执行。',
        404,
      );
    await tx.query(
      'INSERT INTO app.problem_result_links(project_id,problem_id,result_id,source_revision_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [projectId, problemId, resultId, result.current_revision_id],
    );
    await tx.query(
      `INSERT INTO app.problem_evidence_links(project_id,problem_id,evidence_id) SELECT $1,$2,evidence_id FROM app.result_evidence_links WHERE result_id=$3 ON CONFLICT DO NOTHING`,
      [projectId, problemId, resultId],
    );
  }
}

/** Only known failed formal facts create a pending candidate; never an official issue or a manual verdict. */
export async function ensureFailedProblemInTransaction(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  resultId: string,
  revisionId: string,
): Promise<string | null> {
  const source = (
    await tx.query<{
      run_id: string;
      kind: 'UI' | 'API';
      scope_snapshot: { schemaVersion?: string };
      snapshot: unknown;
      content: unknown;
    }>(
      `SELECT a.run_id,r.kind,r.scope_snapshot,i.snapshot,v.content FROM app.results a JOIN app.result_revisions v ON v.id=$3 AND v.result_id=a.id
    JOIN app.run_items i ON i.id=a.run_item_id JOIN app.runs r ON r.id=a.run_id WHERE a.project_id=$1 AND a.id=$2`,
      [projectId, resultId, revisionId],
    )
  ).rows[0];
  if (!source)
    throw new DomainError('NOT_FOUND', '失败事实的来源修订不存在。', 404);
  const content = resultItemSchema.parse(source.content);
  if (
    content.originalOutcome !== 'failed' ||
    source.scope_snapshot.schemaVersion !== 'ath.execution-scope.v1'
  )
    return null;
  const item = scopeItemSchema.parse(source.snapshot);
  if (source.kind === 'API' && item.requirementVersionId === null) return null; // Formal run remains readable; an explicit candidate can pick a real requirement.
  const version = (
    await tx.query<{ requirement_id: string }>(
      'SELECT requirement_id FROM app.requirement_versions WHERE project_id=$1 AND id=$2',
      [projectId, item.requirementVersionId],
    )
  ).rows[0];
  if (!version)
    throw new DomainError(
      'BUSINESS_CONFLICT',
      '固定失败范围缺少实际需求版本，未伪造问题归属。',
      409,
    );
  const id = randomUUID();
  const inserted = (
    await tx.query<{ id: string }>(
      `INSERT INTO app.problem_candidates(id,project_id,requirement_id,requirement_version_id,run_id,source_result_id,source_result_revision_id,title,description,suggested_severity,source,created_by,module_id,module_title)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'normal',$10,$11,$12,$13) ON CONFLICT(source_result_id) WHERE source_result_id IS NOT NULL DO NOTHING RETURNING id`,
      [
        id,
        projectId,
        version.requirement_id,
        item.requirementVersionId,
        source.run_id,
        resultId,
        revisionId,
        content.resultSummary?.title ?? item.content.title,
        content.actualObservations ||
          '此原始结果判断为失败，但未提供观察正文；只登记待确认，不推断正式缺陷。',
        source.kind === 'API' ? 'apiResult' : 'uiResult',
        actor.userId,
        item.directory?.requirementId === version.requirement_id
          ? (item.directory.module?.id ?? null)
          : null,
        item.directory?.requirementId === version.requirement_id
          ? (item.directory.module?.title ?? null)
          : null,
      ],
    )
  ).rows[0];
  if (!inserted)
    return (
      (
        await tx.query<{ id: string }>(
          'SELECT id FROM app.problem_candidates WHERE source_result_id=$1',
          [resultId],
        )
      ).rows[0]?.id ?? null
    );
  await tx.query(
    'INSERT INTO app.problem_result_links(project_id,problem_id,result_id,source_revision_id) VALUES($1,$2,$3,$4)',
    [projectId, id, resultId, revisionId],
  );
  await tx.query(
    `INSERT INTO app.problem_evidence_links(project_id,problem_id,evidence_id) SELECT $1,$2,evidence_id FROM app.result_evidence_links WHERE result_id=$3 ON CONFLICT DO NOTHING`,
    [projectId, id, resultId],
  );
  await audit(tx, actor, 'problem.pending-from-result', id, projectId, {
    resultId,
    sourceRevisionId: revisionId,
    runId: source.run_id,
  });
  return id;
}

export class ProblemService {
  readonly operations: OperationService;
  constructor(readonly db: Database) {
    this.operations = new OperationService(db);
  }
  async operationStatus(actor: ActorContext, projectId: string, raw: unknown) {
    const lookup = problemOperationLookupSchema.parse(raw);
    const result = await this.operations.get(actor, lookup);
    if (result.command.projectId !== projectId)
      throw new DomainError('NOT_FOUND', '本项目没有该原操作回执。', 404);
    return result;
  }
  async list(actor: ActorContext, projectId: string, raw: unknown = {}) {
    const input = problemListQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const rows = await tx.query<ProblemRow>(
        `${problemSelect} WHERE p.project_id=$1 AND ($2::text IS NULL OR p.state=$2) AND ($3::uuid IS NULL OR p.requirement_id=$3) AND ($4::uuid IS NULL OR p.run_id=$4)
      AND (NOT $5 OR EXISTS(SELECT 1 FROM app.requirement_participants rp WHERE rp.requirement_id=p.requirement_id AND rp.user_id=$6 AND rp.active)) AND ($7='' OR position(lower($7) in lower(p.title||' '||p.description))>0) AND ($8 OR NOT EXISTS(SELECT 1 FROM app.requirements ar WHERE ar.id=p.requirement_id AND ar.project_id=p.project_id AND ar.archived_at IS NOT NULL)) AND ($9::text IS NULL OR ($9='unspecified' AND p.requirement_version_id IS NULL) OR p.requirement_version_id::text = $9) AND (NOT $10::boolean OR p.state<>'pendingConfirmation') AND ($11::uuid IS NULL OR p.module_id=$11) ORDER BY p.created_at DESC,p.id LIMIT 200`,
        [
          projectId,
          input.state ?? null,
          input.requirementId ?? null,
          input.runId ?? null,
          input.participationOnly,
          actor.userId,
          input.search,
          input.includeArchivedRequirements,
          input.requirementVersion ?? null,
          input.decidedOnly ?? false,
          input.moduleId ?? null,
        ],
      );
      return problemListResponseSchema.parse({ problems: rows.rows.map(dto) });
    });
  }
  async detail(actor: ActorContext, projectId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const problem = await problemRow(tx, projectId, id);
      const results = await tx.query<{
        result_id: string;
        source_revision_id: string;
        run_id: string;
        current_revision_id: string;
        source_content: unknown;
        current_content: unknown;
        final_outcome: unknown;
      }>(
        `SELECT l.result_id,l.source_revision_id,r.run_id,r.current_revision_id,s.content source_content,v.content current_content,a.final_outcome FROM app.problem_result_links l JOIN app.results r ON r.id=l.result_id
        JOIN app.result_revisions s ON s.id=l.source_revision_id JOIN app.result_revisions v ON v.id=r.current_revision_id LEFT JOIN app.result_assessments a ON a.id=r.current_assessment_revision_id WHERE l.project_id=$1 AND l.problem_id=$2 ORDER BY r.created_at,r.id`,
        [projectId, id],
      );
      const evidence = await tx.query<{ evidence_id: string }>(
        'SELECT evidence_id FROM app.problem_evidence_links WHERE project_id=$1 AND problem_id=$2',
        [projectId, id],
      );
      const history = await tx.query<{
        id: string;
        action: string;
        actor_id: string;
        payload: unknown;
        created_at: Date;
      }>(
        "SELECT id,action,actor_id,payload,created_at FROM app.audit_events WHERE project_id=$1 AND object_id=$2 AND action IN ('problem.pending-from-result','problem.extra-reported','problem.dismissed','problem.decision-history','problem.confirmed','problem.review-retest') ORDER BY seq",
        [projectId, id],
      );
      return problemDetailSchema.parse({
        problem: dto(problem),
        results: results.rows.map((row) => ({
          resultId: row.result_id,
          revisionId: row.source_revision_id,
          runId: row.run_id,
          currentRevisionId: row.current_revision_id,
          sourceOutcome: resultItemSchema.parse(row.source_content)
            .originalOutcome,
          currentReportedOutcome: resultItemSchema.parse(row.current_content)
            .originalOutcome,
          finalOutcome: row.final_outcome,
        })),
        evidence: await evidenceDtos(
          tx,
          projectId,
          evidence.rows.map((row) => row.evidence_id),
        ),
        history: history.rows.map((event) => ({
          id: event.id,
          action: event.action,
          actorId: event.actor_id,
          payload: event.payload,
          createdAt: event.created_at.toISOString(),
        })),
        ...(actor.entrypoint === 'web'
          ? {
              reviewRetests: await savedReviewRetests(
                tx,
                projectId,
                history.rows,
              ),
            }
          : {}),
      });
    });
  }
  async report(actor: ActorContext, projectId: string, raw: unknown) {
    assertSafeResultContent(raw);
    const input: ReturnType<typeof webReportProblemInputSchema.parse> = (
      actor.entrypoint === 'web'
        ? webReportProblemInputSchema
        : reportProblemInputSchema
    ).parse(raw);
    return this.operations.execute(
      actor,
      'problems.report-extra',
      input.commandId,
      { projectId, ...input },
      async (tx) => {
        await requireProject(
          tx,
          actor,
          projectId,
          input.reportReview ? 'reviews.approve' : 'results.submit',
        );
        if (input.reportReview) await lockIssueProject(tx, projectId);
      },
      async (tx) => {
        const reviewSource = input.reportReview
          ? await lockReportResult(tx, projectId, input.reportReview)
          : undefined;
        if (
          input.reportReview &&
          (reviewSource?.runId !== input.runId ||
            input.resultIds.length !== 1 ||
            input.resultIds[0] !== input.reportReview.resultId)
        )
          throw new DomainError(
            'BUSINESS_CONFLICT',
            '登记候选必须绑定所选报告的准确结果。',
            409,
          );
        await requireRequirement(
          tx,
          projectId,
          input.requirementId,
          input.requirementVersionId,
        );
        const run = (
          await tx.query<{ scope_snapshot: { schemaVersion?: string } }>(
            'SELECT scope_snapshot FROM app.runs WHERE id=$1 AND project_id=$2',
            [input.runId, projectId],
          )
        ).rows[0];
        if (
          !run ||
          !['ath.execution-scope.v1', 'ath.ui-archive-scope.v1'].includes(
            run.scope_snapshot.schemaVersion ?? '',
          )
        )
          throw new DomainError(
            'NOT_FOUND',
            '额外发现须关联此项目的正式执行或独立 UI 归档。',
            404,
          );
        const archive =
          run.scope_snapshot.schemaVersion === 'ath.ui-archive-scope.v1';
        const anchoredResultId =
          input.reportReview?.resultId ??
          (archive ? input.resultIds[0] : undefined);
        let anchoredRevisionId = input.reportReview?.resultRevisionId ?? null;
        if (archive) {
          if (!anchoredResultId || input.resultIds.length !== 1)
            throw new DomainError(
              'PRECONDITIONS_MISSING',
              '独立归档登记问题时须选一条真实结果。',
              422,
            );
          const source = (
            await tx.query<{
              current_revision_id: string;
              req: string;
              ver: string | null;
            }>(
              `SELECT r.current_revision_id, i.snapshot->>'requirementId' req, i.snapshot->>'requirementVersionId' ver
              FROM app.results r JOIN app.run_items i ON i.id=r.run_item_id
              WHERE r.project_id=$1 AND r.run_id=$2 AND r.id=$3 FOR SHARE OF r`,
              [projectId, input.runId, anchoredResultId],
            )
          ).rows[0];
          if (
            !source ||
            source.req !== input.requirementId ||
            source.ver !== input.requirementVersionId
          )
            throw new DomainError(
              'BUSINESS_CONFLICT',
              '所选归档条目的需求归属与登记不一致。',
              409,
            );
          anchoredRevisionId = source.current_revision_id;
        } else if (reviewSource) {
          const item = scopeItemSchema.parse(reviewSource.snapshot);
          if (
            (item.content.kind !== 'API' ||
              item.requirementVersionId !== null) &&
            item.requirementVersionId !== input.requirementVersionId
          )
            throw new DomainError(
              'BUSINESS_CONFLICT',
              '候选必须保留执行项的冻结需求版本。',
              409,
            );
        }
        const directory = reviewSource
          ? scopeItemSchema.parse(reviewSource.snapshot).directory
          : undefined;
        const module =
          directory?.requirementId === input.requirementId
            ? directory.module
            : undefined;
        const id = randomUUID();
        const inserted = await tx.query(
          `INSERT INTO app.problem_candidates(id,project_id,requirement_id,requirement_version_id,run_id,title,description,suggested_severity,source,created_by,source_result_id,source_result_revision_id,module_id,module_title) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'extraFinding',$9,$10,$11,$12,$13)
          ON CONFLICT(source_result_id) WHERE source_result_id IS NOT NULL DO NOTHING RETURNING id`,
          [
            id,
            projectId,
            input.requirementId,
            input.requirementVersionId,
            input.runId,
            input.title,
            input.description,
            input.suggestedSeverity,
            actor.userId,
            anchoredResultId ?? null,
            anchoredRevisionId,
            module?.id ?? null,
            module?.title ?? null,
          ],
        );
        if (!inserted.rowCount && anchoredResultId) {
          const prior = (
            await tx.query<{ id: string }>(
              'SELECT id FROM app.problem_candidates WHERE project_id=$1 AND source_result_id=$2',
              [projectId, anchoredResultId],
            )
          ).rows[0];
          if (prior)
            return { problem: dto(await problemRow(tx, projectId, prior.id)) };
        }
        await linkProblemResults(
          tx,
          projectId,
          id,
          input.resultIds,
          input.runId,
        );
        for (const localId of new Set(input.localEvidenceIds)) {
          const evidence = (
            await tx.query<{ id: string }>(
              'SELECT id FROM app.run_evidence WHERE run_id=$1 AND project_id=$2 AND local_evidence_id=$3',
              [input.runId, projectId, localId],
            )
          ).rows[0];
          if (!evidence)
            throw new DomainError(
              'NOT_FOUND',
              '额外发现引用的证据标识不属于此执行；本地路径不等于已提交证据。',
              404,
            );
          await tx.query(
            'INSERT INTO app.problem_evidence_links(project_id,problem_id,evidence_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [projectId, id, evidence.id],
          );
        }
        await recordRequirementActivity(tx, projectId, input.requirementId);
        await audit(tx, actor, 'problem.extra-reported', id, projectId, {
          runId: input.runId,
          resultCount: input.resultIds.length,
        });
        return { problem: dto(await problemRow(tx, projectId, id)) };
      },
      projectId,
    );
  }
  private async confirmInTransaction(
    tx: SqlExecutor,
    actor: ActorContext,
    projectId: string,
    id: string,
    input: ReviewConfirmation,
    bulk = false,
  ) {
    const scope = input.reportReview;
    const source = scope && (await lockReportReview(tx, projectId, id, scope));
    const row = await problemRow(tx, projectId, id, true);
    if (row.state === 'confirmed') {
      if (!row.issue_id)
        throw new DomainError(
          'BUSINESS_CONFLICT',
          '问题确认关联缺失，不能重复造缺陷。',
          409,
        );
      if (input.target === 'existing' && input.issueId !== row.issue_id)
        throw new DomainError(
          'BUSINESS_CONFLICT',
          '此问题已确认到另一个正式缺陷，不能重新分配或重复创建。',
          409,
        );
      return problemConfirmationReceiptSchema.parse({
        problem: dto(row),
        issue: issueDto(await issueRow(tx, projectId, row.issue_id)),
        alreadyConfirmed: true,
      });
    }
    if (row.row_version !== input.rowVersion) stale();
    const fileIds = input.reviewAttachmentFileIds ?? [];
    if (scope && bulk && row.state !== 'pendingConfirmation')
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '该候选不再符合批量确认条件。',
        422,
      );
    const previous =
      row.state === 'dismissed'
        ? (
            await tx.query<{
              actor_id: string;
              created_at: Date;
              result_revision_id: string | null;
            }>(
              "SELECT actor_id,created_at,payload#>>'{reportReview,resultRevisionId}' result_revision_id FROM app.audit_events WHERE project_id=$1 AND object_id=$2 AND action='problem.dismissed' ORDER BY seq DESC LIMIT 1",
              [projectId, id],
            )
          ).rows[0]
        : undefined;
    if (scope && source && row.state === 'dismissed') {
      const excludedRevision =
        previous?.result_revision_id ?? source.originalRevisionId;
      if (
        !input.reviewNote ||
        (!fileIds.length && excludedRevision === scope.resultRevisionId)
      )
        throw new DomainError(
          'PRECONDITIONS_MISSING',
          '重新确认已排除的候选须填写改判依据，并附新的复核截图或核对更新的结果。',
          422,
        );
    }
    const retest =
      scope && source && row.state !== 'dismissed'
        ? await assertReportConfirmation(
            tx,
            projectId,
            id,
            scope,
            source,
            bulk,
            fileIds.length > 0,
          )
        : null;
    if (!scope && (await latestReviewRetest(tx, projectId, id)))
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '已有人工复测记录，请回到测试报告核对准确结果后确认。',
        422,
      );
    if (
      scope &&
      input.target === 'new' &&
      (input.requirementId !== row.requirement_id ||
        input.requirementVersionId !== row.requirement_version_id)
    )
      throw new DomainError(
        'BUSINESS_CONFLICT',
        '新建缺陷必须保留候选的需求与执行版本。',
        409,
      );
    const review = scope
      ? {
          id: randomUUID(),
          reportReview: scope,
          note: input.reviewNote ?? '',
          reviewAttachmentFileIds: fileIds,
          ...(retest ? { retestId: retest.id } : {}),
        }
      : undefined;
    if (review)
      await linkReviewImages(tx, actor, projectId, review.id, fileIds);
    if (row.state === 'dismissed') {
      await audit(tx, actor, 'problem.decision-history', id, projectId, {
        previousState: 'dismissed',
        previousNote: row.decision_note,
        previousActorId: previous?.actor_id ?? null,
        previousDecidedAt:
          previous?.created_at.toISOString() ?? row.updated_at.toISOString(),
        transition: 'confirmed',
        ...(scope ? { reportReview: scope, reason: input.reviewNote } : {}),
      });
    }
    let issue;
    if (input.target === 'new')
      issue = await createIssueInTransaction(tx, actor, projectId, {
        ...input,
        responsibilityModule:
          input.requirementId === row.requirement_id &&
          row.module_id &&
          row.module_title
            ? { id: row.module_id, title: row.module_title }
            : undefined,
        source: 'confirmedProblem',
        resultIds: [],
      });
    else {
      const target = await issueRow(tx, projectId, input.issueId, true);
      if (target.row_version !== input.issueRowVersion) stale();
      issue = issueDto(target);
    }
    await tx.query(
      'INSERT INTO app.issue_problem_links(project_id,issue_id,problem_id) VALUES($1,$2,$3)',
      [projectId, issue.id, id],
    );
    // Preserve the exact original problem/result source revision, even if raw reporting was later amended.
    await tx.query(
      `INSERT INTO app.issue_result_links(project_id,issue_id,result_id,source_revision_id) SELECT project_id,$1,result_id,source_revision_id FROM app.problem_result_links WHERE problem_id=$2 ON CONFLICT DO NOTHING`,
      [issue.id, id],
    );
    await tx.query(
      "UPDATE app.problem_candidates SET state='confirmed',decision_note='',row_version=row_version+1,updated_at=clock_timestamp() WHERE id=$1",
      [id],
    );
    if (input.target === 'existing' && !bulk)
      await tx.query(
        'UPDATE app.issues SET row_version=row_version+1,updated_at=clock_timestamp() WHERE id=$1',
        [issue.id],
      );
    const target = await issueRow(tx, projectId, issue.id);
    await issueEvent(
      tx,
      actor,
      target,
      'problem-confirmed',
      target.assignee_id,
      target.assignee_id,
      {
        problemId: id,
        sourceResultId: row.source_result_id,
        sourceResultRevisionId: row.source_result_revision_id,
        ...(review ? { review } : {}),
      },
    );
    await recordRequirementActivity(tx, projectId, row.requirement_id);
    await audit(tx, actor, 'problem.confirmed', id, projectId, {
      issueId: issue.id,
      sourceResultId: row.source_result_id,
      previousState: row.state,
      ...(scope ? { reportReview: scope } : {}),
    });
    return problemConfirmationReceiptSchema.parse({
      problem: dto(await problemRow(tx, projectId, id)),
      issue: issueDto(target),
      alreadyConfirmed: false,
    });
  }
  async confirm(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    assertSafeResultContent(raw);
    const input: ReviewConfirmation = (
      actor.entrypoint === 'web'
        ? webConfirmProblemInputSchema
        : confirmProblemInputSchema
    ).parse(raw);
    return this.operations.execute(
      actor,
      'problems.confirm',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
        await lockIssueProject(tx, projectId);
      },
      (tx) => this.confirmInTransaction(tx, actor, projectId, id, input),
      projectId,
    );
  }
  async dismiss(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    assertSafeResultContent(raw);
    const input: ReturnType<typeof webDismissProblemInputSchema.parse> = (
      actor.entrypoint === 'web'
        ? webDismissProblemInputSchema
        : dismissProblemInputSchema
    ).parse(raw);
    return this.operations.execute(
      actor,
      'problems.dismiss',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
        await lockIssueProject(tx, projectId);
      },
      async (tx) => {
        if (input.reportReview)
          await lockReportReview(tx, projectId, id, input.reportReview);
        const row = await problemRow(tx, projectId, id, true);
        if (row.state === 'confirmed')
          throw new DomainError(
            'BUSINESS_CONFLICT',
            '已确认的正式缺陷使用独立生命周期，不通过非缺陷操作抹去原确认。',
            409,
          );
        if (row.state === 'dismissed')
          return problemDismissalReceiptSchema.parse({
            problem: dto(row),
            alreadyDecided: true,
          });
        if (row.row_version !== input.rowVersion) stale();
        await tx.query(
          "UPDATE app.problem_candidates SET state='dismissed',decision_note=$2,row_version=row_version+1,updated_at=clock_timestamp() WHERE id=$1",
          [id, input.note],
        );
        await audit(tx, actor, 'problem.dismissed', id, projectId, {
          state: 'dismissed',
          note: input.note,
          ...(input.reportReview
            ? { reportReview: input.reportReview, category: input.category }
            : {}),
        });
        await recordRequirementActivity(tx, projectId, row.requirement_id);
        return problemDismissalReceiptSchema.parse({
          problem: dto(await problemRow(tx, projectId, id)),
          alreadyDecided: false,
        });
      },
      projectId,
    );
  }
  async recordReviewRetest(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    if (actor.entrypoint !== 'web')
      throw new DomainError(
        'FORBIDDEN',
        '报告人工复测必须使用本人网页会话。',
        403,
      );
    assertSafeResultContent(raw);
    const input = recordProblemReviewRetestInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'problems.review-retest',
      input.commandId,
      { projectId, id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
        await lockIssueProject(tx, projectId);
      },
      async (tx) => {
        await lockReportReview(tx, projectId, id, input.reportReview);
        const row = await problemRow(tx, projectId, id, true);
        if (row.row_version !== input.rowVersion) stale();
        if (row.state !== 'pendingConfirmation')
          throw new DomainError(
            'BUSINESS_CONFLICT',
            '已确认或排除的候选不能追加当前复测。',
            409,
          );
        const fact = {
          id: randomUUID(),
          reportReview: input.reportReview,
          outcome: input.outcome,
          note: input.note,
          reviewAttachmentFileIds: input.reviewAttachmentFileIds ?? [],
        };
        await linkReviewImages(
          tx,
          actor,
          projectId,
          fact.id,
          fact.reviewAttachmentFileIds,
        );
        await tx.query(
          'UPDATE app.problem_candidates SET row_version=row_version+1,updated_at=clock_timestamp() WHERE id=$1',
          [id],
        );
        await audit(tx, actor, 'problem.review-retest', id, projectId, fact);
        await recordRequirementActivity(tx, projectId, row.requirement_id);
        const event = (
          await tx.query<{
            actor_id: string;
            created_at: Date;
            payload: unknown;
          }>(
            "SELECT actor_id,created_at,payload FROM app.audit_events WHERE project_id=$1 AND object_id=$2 AND action='problem.review-retest' AND payload->>'id'=$3",
            [projectId, id, fact.id],
          )
        ).rows[0];
        if (!event) throw new Error('Review retest event missing after insert');
        return problemReviewRetestReceiptSchema.parse({
          problem: dto(await problemRow(tx, projectId, id)),
          reviewRetest: await projectReviewRetest(tx, projectId, event),
        });
      },
      projectId,
    );
  }
  async reportBatchCount(actor: ActorContext, projectId: string, raw: unknown) {
    const scope = reportProblemBatchScopeSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'reviews.approve');
      const runId = await lockCurrentReport(tx, projectId, scope);
      const rows = await reportBatchRows(tx, projectId, runId);
      const drafts = new Set<string>();
      const resultIds = rows
        .filter((row) => !reportBatchExclusion(row, drafts))
        .map((row) => row.result_id);
      return { eligibleCount: resultIds.length, resultIds };
    });
  }

  async previewReportBatch(
    actor: ActorContext,
    projectId: string,
    raw: unknown,
  ) {
    const input = reportProblemBatchPreviewInputSchema.parse(raw);
    const { reportId, reportRevisionId } = input;
    return this.operations.execute(
      actor,
      'problems.preview-report-batch',
      input.commandId,
      input,
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
      },
      async (tx) => {
        const runId = await lockCurrentReport(tx, projectId, input);
        const drafts = new Set(input.excludeDraftResultIds);
        const items = (await reportBatchRows(tx, projectId, runId)).map(
          (row): ReportBatchItem => ({
            resultId: row.result_id,
            resultRevisionId: row.current_revision_id,
            title: row.title,
            observation: row.observation.slice(0, 240),
            problemId: row.problem_id,
            rowVersion: row.row_version,
            reason: reportBatchExclusion(row, drafts),
          }),
        );
        const eligibleCount = items.filter(
          (item) => item.reason === null,
        ).length;
        return reportProblemBatchPreviewSchema.parse({
          previewId: input.commandId,
          reportId,
          reportRevisionId,
          scopeDigest: semanticDigest({
            projectId,
            reportId,
            reportRevisionId,
            items,
          }),
          items,
          eligibleCount,
          batchCount: Math.ceil(eligibleCount / reportBatchSize),
        });
      },
      projectId,
    );
  }

  private async reportBatchSelection(
    tx: SqlExecutor,
    actor: ActorContext,
    projectId: string,
    input: z.infer<typeof reportProblemBatchCommitSchema>,
  ) {
    const stored = await tx.query<{ response: unknown }>(
      "SELECT response FROM app.commands WHERE actor_id=$1 AND project_id=$2 AND operation='problems.preview-report-batch' AND key=$3 AND status='completed'",
      [actor.userId, projectId, input.previewId],
    );
    const row = stored.rows[0];
    if (!row)
      throw new DomainError('NOT_FOUND', '没有本人对本轮报告的批量预览。', 404);
    const preview = reportProblemBatchPreviewSchema.parse(row.response);
    if (preview.scopeDigest !== input.scopeDigest) stale();
    if (!preview.eligibleCount)
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '本轮没有可批量转缺陷的失败项。',
        422,
      );
    return preview;
  }

  async reportBatchConfirmation(
    actor: ActorContext,
    projectId: string,
    raw: unknown,
  ) {
    const input = reportProblemBatchCommitSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'reviews.approve');
      return this.reportBatchSelection(tx, actor, projectId, input);
    });
  }

  async confirmReportBatch(
    actor: ActorContext,
    projectId: string,
    raw: unknown,
  ) {
    const input = reportProblemBatchCommitSchema.parse(raw);
    return this.operations.execute(
      actor,
      'problems.confirm-report-batch',
      input.commandId,
      input,
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
        await lockIssueProject(tx, projectId);
      },
      async (tx) => {
        const preview = await this.reportBatchSelection(
          tx,
          actor,
          projectId,
          input,
        );
        const scope = {
          reportId: preview.reportId,
          reportRevisionId: preview.reportRevisionId,
        };
        const runId = await lockCurrentReport(tx, projectId, scope);
        const picked = preview.items.filter((item) => item.reason === null);
        const drafts = new Set<string>();
        const results: z.infer<
          typeof reportProblemBatchReceiptSchema
        >['results'] = [];
        for (
          let offset = 0;
          offset < picked.length;
          offset += reportBatchSize
        ) {
          for (const item of picked.slice(offset, offset + reportBatchSize)) {
            const { problemId, resultId, resultRevisionId, rowVersion } = item;
            if (!problemId || rowVersion === null)
              throw new Error(
                'The stored report preview has no candidate baseline',
              );
            await tx.query('SAVEPOINT report_batch_item');
            try {
              await tx.query(
                'SELECT id FROM app.results WHERE id=$1 FOR UPDATE',
                [resultId],
              );
              const [row] = await reportBatchRows(
                tx,
                projectId,
                runId,
                resultId,
              );
              if (
                !row ||
                row.problem_id !== problemId ||
                row.current_revision_id !== resultRevisionId
              )
                stale();
              const problem = await problemRow(tx, projectId, problemId);
              const reason = reportBatchExclusion(row, drafts);
              if (reason && problem.state !== 'confirmed')
                throw new DomainError('PRECONDITIONS_MISSING', reason, 422);
              const receipt = await this.confirmInTransaction(
                tx,
                actor,
                projectId,
                problemId,
                {
                  target: 'new',
                  commandId: input.commandId,
                  rowVersion,
                  title: problem.title,
                  description: problem.description,
                  severity: problem.suggested_severity,
                  assigneeId: null,
                  requirementId: problem.requirement_id,
                  requirementVersionId: problem.requirement_version_id,
                  reportReview: { ...scope, resultId, resultRevisionId },
                },
                true,
              );
              results.push({
                problemId,
                issue: receipt.issue,
                status: receipt.alreadyConfirmed
                  ? 'alreadyConfirmed'
                  : 'confirmed',
                code: null,
              });
              await tx.query('RELEASE SAVEPOINT report_batch_item');
            } catch (failure: unknown) {
              await tx.query('ROLLBACK TO SAVEPOINT report_batch_item');
              await tx.query('RELEASE SAVEPOINT report_batch_item');
              if (!(failure instanceof DomainError)) throw failure;
              results.push({
                problemId,
                issue: null,
                status: 'conflict',
                code: failure.code,
              });
            }
          }
        }
        return reportProblemBatchReceiptSchema.parse({
          ...scope,
          previewId: preview.previewId,
          scopeDigest: preview.scopeDigest,
          results,
        });
      },
      projectId,
    );
  }

  async previewBatch(actor: ActorContext, projectId: string, raw: unknown) {
    assertSafeResultContent(raw);
    const input = previewProblemBatchInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'problems.preview-confirm',
      input.commandId,
      { projectId, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
      },
      async (tx) => {
        const items = [];
        for (const requested of input.decisions) {
          const row = await problemRow(tx, projectId, requested.problemId);
          let reason =
            row.state === 'confirmed'
              ? '此问题已确认到正式缺陷。'
              : row.row_version !== requested.decision.rowVersion
                ? '问题基准已变化。'
                : '';
          if (!reason) {
            try {
              const decision = requested.decision;
              if (await latestReviewRetest(tx, projectId, row.id))
                throw new DomainError(
                  'PRECONDITIONS_MISSING',
                  '已有人工复测记录，请在报告中单条复核。',
                  422,
                );
              if (decision.target === 'existing') {
                const target = await issueRow(tx, projectId, decision.issueId);
                if (target.row_version !== decision.issueRowVersion)
                  reason = '目标正式缺陷基准已变化。';
              } else {
                await requireRequirement(
                  tx,
                  projectId,
                  decision.requirementId,
                  decision.requirementVersionId,
                );
                await requireAssignee(tx, projectId, decision.assigneeId);
              }
            } catch (error: unknown) {
              if (!(error instanceof DomainError)) throw error;
              reason = error.message;
            }
          }
          items.push({
            problem: dto(row),
            decision: requested.decision,
            eligible: !reason,
            reason,
          });
        }
        const createdAt = new Date().toISOString();
        const scopeDigest = semanticDigest({ projectId, items });
        return problemBatchPreviewSchema.parse({
          previewId: input.commandId,
          scopeDigest,
          items,
          createdAt,
        });
      },
      projectId,
    );
  }
  async batchPreview(
    actor: ActorContext,
    projectId: string,
    previewId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'reviews.approve');
      const row = (
        await tx.query<{ response: unknown }>(
          "SELECT response FROM app.commands WHERE actor_id=$1 AND project_id=$2 AND operation='problems.preview-confirm' AND key=$3 AND status='completed'",
          [actor.userId, projectId, previewId],
        )
      ).rows[0];
      if (!row)
        throw new DomainError(
          'NOT_FOUND',
          '没有本人在此项目的原问题确认预览。',
          404,
        );
      return problemBatchPreviewSchema.parse(row.response);
    });
  }
  async batchSelectionPreview(
    actor: ActorContext,
    projectId: string,
    raw: unknown,
  ) {
    const input = commitProblemBatchInputSchema.parse(raw);
    const preview = await this.batchPreview(actor, projectId, input.previewId);
    if (
      preview.scopeDigest !== input.scopeDigest ||
      canonicalJson([...input.problemIds].sort()) !==
        canonicalJson(preview.items.map((item) => item.problem.id).sort())
    )
      throw new DomainError(
        'BUSINESS_CONFLICT',
        '提交不是原预览的精确问题集合。',
        409,
      );
    return preview;
  }
  async confirmBatch(actor: ActorContext, projectId: string, raw: unknown) {
    const input = commitProblemBatchInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'problems.confirm-batch',
      input.commandId,
      { projectId, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
        await lockIssueProject(tx, projectId);
      },
      async (tx) => {
        const stored = (
          await tx.query<{ response: unknown }>(
            "SELECT response FROM app.commands WHERE actor_id=$1 AND project_id=$2 AND operation='problems.preview-confirm' AND key=$3 AND status='completed'",
            [actor.userId, projectId, input.previewId],
          )
        ).rows[0];
        if (!stored)
          throw new DomainError('NOT_FOUND', '没有本人原问题确认预览。', 404);
        const preview = problemBatchPreviewSchema.parse(stored.response);
        if (
          preview.scopeDigest !== input.scopeDigest ||
          canonicalJson([...input.problemIds].sort()) !==
            canonicalJson(preview.items.map((item) => item.problem.id).sort())
        )
          throw new DomainError(
            'BUSINESS_CONFLICT',
            '提交不是原预览的精确问题集合；未扩大筛选。',
            409,
          );
        const results = [];
        const touchedIssues = new Set<string>();
        for (const [index, item] of preview.items.entries()) {
          if (!item.eligible) {
            results.push({
              problemId: item.problem.id,
              status: 'skipped' as const,
              issue: null,
              code: 'NOT_ELIGIBLE',
            });
            continue;
          }
          await tx.query(`SAVEPOINT problem_item_${index}`);
          try {
            const receipt = await this.confirmInTransaction(
              tx,
              actor,
              projectId,
              item.problem.id,
              { ...item.decision, commandId: input.commandId },
              true,
            );
            if (
              item.decision.target === 'existing' &&
              !receipt.alreadyConfirmed
            )
              touchedIssues.add(receipt.issue.id);
            results.push({
              problemId: item.problem.id,
              status: receipt.alreadyConfirmed
                ? ('alreadyConfirmed' as const)
                : ('confirmed' as const),
              issue: receipt.issue,
              code: null,
            });
            await tx.query(`RELEASE SAVEPOINT problem_item_${index}`);
          } catch (error: unknown) {
            await tx.query(`ROLLBACK TO SAVEPOINT problem_item_${index}`);
            await tx.query(`RELEASE SAVEPOINT problem_item_${index}`);
            if (!(error instanceof DomainError)) throw error;
            results.push({
              problemId: item.problem.id,
              status: 'conflict' as const,
              issue: null,
              code: error.code,
            });
          }
        }
        for (const id of touchedIssues)
          await tx.query(
            'UPDATE app.issues SET row_version=row_version+1,updated_at=clock_timestamp() WHERE id=$1',
            [id],
          );
        for (const result of results)
          if (result.issue && touchedIssues.has(result.issue.id))
            result.issue = issueDto(
              await issueRow(tx, projectId, result.issue.id),
            );
        return problemBatchReceiptSchema.parse({
          previewId: preview.previewId,
          scopeDigest: preview.scopeDigest,
          results,
        });
      },
      projectId,
    );
  }
}
