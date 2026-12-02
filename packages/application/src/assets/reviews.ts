import { createHash, randomUUID } from 'node:crypto';
import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import {
  approvalSnapshotSchema,
  precisePreviewSchema,
} from '../../../contracts/src/domain.js';
import {
  addOpinionInputSchema,
  approvalContentSnapshotSchema,
  approvalPreviewInputSchema,
  approveCommitInputSchema,
  optimizationNotesInputSchema,
  removeOpinionInputSchema,
} from '../../../contracts/src/assets.js';
import {
  remainingCaseApprovalInputSchema,
  reopenCaseReviewInputSchema,
  reopenCaseReviewReceiptSchema,
  saveCaseSuggestionSchema,
  uiCaseReviewDetailSchema,
  uiCaseReviewStageListSchema,
  uiPendingSuggestionsSchema,
} from '../../../contracts/src/ui-reviews.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { audit } from '../events.js';
import { DomainError, stale } from '../errors.js';
import { canonicalJson, OperationService } from '../operations/service.js';
import { recordBusinessActivity } from '../requirements/service.js';
import { currentRequirementMaterialHead } from '../requirements/material-lock.js';
import {
  assetDto,
  currentOpinions,
  getAsset,
  invalidateDescendants,
  lockSet,
  reviewContext,
  type OpinionRow,
  type AssetRow,
} from './repository.js';

import {
  caseApprovalReasons,
  caseReviewRows,
  caseReviewStage,
  caseSuggestions,
  lockCaseReviewRequirements,
} from './case-review.js';

const storedApprovalContent = z.object(approvalContentSnapshotSchema.shape);

interface ApprovalRow extends QueryResultRow {
  id: string;
  project_id: string;
  kind: 'UI' | 'API';
  set_id: string;
  case_id: string;
  case_revision_id: string;
  scenario_id: string;
  scenario_revision_id: string;
  set_revision_id: string;
  opinion_context_digest: string;
  approved_by: string;
  approved_at: Date;
  snapshot: unknown;
}
const storedPreviewItemSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  kind: z.enum(['UI', 'API']),
  requirementVersionId: z.uuid(),
  activeRequirementVersionId: z.uuid().optional(),
  rowVersion: z.number().int(),
  revisionId: z.uuid(),
  eligible: z.boolean(),
  reasons: z.array(z.string()),
  contextDigest: z.string(),
});
async function caseReopenEvents(
  tx: SqlExecutor,
  projectId: string,
  caseId: string,
  limit = 100,
) {
  const result = await tx.query<{
    id: string;
    approval_snapshot_id: string;
    revision_id: string;
    actor_id: string;
    actor_name: string;
    created_at: Date;
  }>(
    `SELECT e.id,e.actor_id,u.display_name actor_name,e.created_at,
      e.payload->>'approvalSnapshotId' approval_snapshot_id,e.payload->>'revisionId' revision_id
    FROM app.audit_events e JOIN app.users u ON u.id=e.actor_id
    WHERE e.project_id=$1 AND e.object_id=$2 AND e.action='reviews.reopened'
    ORDER BY e.seq DESC LIMIT $3`,
    [projectId, caseId, limit],
  );
  return result.rows.map((row) => ({
    id: row.id,
    approvalSnapshotId: row.approval_snapshot_id,
    revisionId: row.revision_id,
    actorId: row.actor_id,
    actorName: row.actor_name,
    createdAt: row.created_at.toISOString(),
  }));
}
function approvalDto(row: ApprovalRow) {
  return approvalSnapshotSchema.parse({
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    caseId: row.case_id,
    caseRevisionId: row.case_revision_id,
    scenarioRevisionId: row.scenario_revision_id,
    setRevisionId: row.set_revision_id,
    opinionContextDigest: row.opinion_context_digest,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at.toISOString(),
  });
}

export class ReviewService {
  readonly operations: OperationService;
  constructor(readonly db: Database) {
    this.operations = new OperationService(db);
  }
  async caseStages(
    actor: ActorContext,
    projectId: string,
    scope: { requirementId: string } | { requirementVersionId: string },
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const items = await caseReviewRows(tx, projectId, scope);
      return uiCaseReviewStageListSchema.parse({
        items: items.map((row) => ({
          caseId: row.id,
          revisionId: row.revision_id,
          rowVersion: row.row_version,
          stage: caseReviewStage(row),
          reasons: caseApprovalReasons(row),
        })),
      });
    });
  }

  async pendingSuggestions(
    actor: ActorContext,
    projectId: string,
    requirementId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const pending = (
        await caseReviewRows(tx, projectId, { requirementId })
      ).filter((row) => !row.archived && row.needs_response);
      const opinions = await caseSuggestions(
        tx,
        projectId,
        pending.map((row) => row.id),
      );
      const byCase = new Map<
        string,
        Array<(typeof opinions)[number]['suggestion']>
      >();
      for (const { caseId, suggestion } of opinions) {
        if (suggestion.response !== null) continue;
        const list = byCase.get(caseId) ?? [];
        list.push(suggestion);
        byCase.set(caseId, list);
      }
      return uiPendingSuggestionsSchema.parse({
        cases: pending.flatMap((row) => {
          const suggestions = byCase.get(row.id);
          return suggestions?.length
            ? [
                {
                  caseId: row.id,
                  title: row.title,
                  revisionId: row.revision_id,
                  rowVersion: row.row_version,
                  suggestions,
                },
              ]
            : [];
        }),
      });
    });
  }

  async caseDetail(actor: ActorContext, projectId: string, id: string) {
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const asset = await getAsset(tx, projectId, id, true);
      if (asset.kind !== 'UI' || asset.target_type !== 'case')
        throw new DomainError('NOT_FOUND', '此范围内没有该 UI 用例。', 404);
      const set = await getAsset(tx, projectId, asset.set_id, true);
      const approval = (
        await tx.query<{
          id: string;
          case_revision_id: string;
          revision_no: number;
          approved_at: Date;
        }>(
          `SELECT p.id,p.case_revision_id,r.revision_no,p.approved_at FROM app.approval_snapshots p
         JOIN app.asset_revisions r ON r.id=p.case_revision_id WHERE p.project_id=$1 AND p.case_id=$2
         ORDER BY p.approval_sequence DESC LIMIT 1`,
          [projectId, id],
        )
      ).rows[0];
      const suggestions = await caseSuggestions(tx, projectId, [id]);
      return uiCaseReviewDetailSchema.parse({
        caseId: id,
        revisionId: asset.current_revision_id,
        suggestions: suggestions.map((row) => row.suggestion),
        setTitle: assetDto(set).title,
        reopens: await caseReopenEvents(tx, projectId, id),
        latestApproval: approval
          ? {
              id: approval.id,
              revisionId: approval.case_revision_id,
              revisionNo: approval.revision_no,
              approvedAt: approval.approved_at.toISOString(),
            }
          : null,
      });
    });
  }

  async opinions(
    actor: ActorContext,
    projectId: string,
    id: string,
    revisionId?: string,
  ) {
    return this.db.transaction(async (transaction) => {
      await requireProject(transaction, actor, projectId, 'project.read');
      const asset = await getAsset(transaction, projectId, id, true);
      const revision = revisionId ?? asset.current_revision_id;
      if (
        !(
          await transaction.query(
            'SELECT 1 FROM app.asset_revisions WHERE id=$1 AND asset_id=$2',
            [revision, id],
          )
        ).rowCount
      )
        throw new DomainError('NOT_FOUND', '没有该目标修订。', 404);
      const opinions = await transaction.query<OpinionRow>(
        'SELECT * FROM app.review_opinions WHERE asset_id=$1 AND revision_id=$2 ORDER BY created_at,id',
        [id, revision],
      );
      const notes = await transaction.query<{
        id: string;
        opinion_id: string;
        source_opinion_revision_id: string;
        target_revision_id: string;
        note: string;
        created_by: string;
        created_at: Date;
      }>(
        `SELECT n.*,COALESCE(n.source_opinion_revision_id,o.revision_id) source_opinion_revision_id,
          COALESCE(n.target_revision_id,o.revision_id) target_revision_id
        FROM app.optimization_notes n JOIN app.review_opinions o ON o.id=n.opinion_id
        WHERE n.asset_id=$1 AND (o.revision_id=$2 OR COALESCE(n.target_revision_id,o.revision_id)=$2)
        ORDER BY n.created_at,n.id`,
        [id, revision],
      );
      return {
        assetId: id,
        revisionId: revision,
        reviewState: asset.review_state,
        currentRevisionId: asset.current_revision_id,
        isCurrentRevision: revision === asset.current_revision_id,
        opinions: opinions.rows.map((row) => ({
          id: row.id,
          body: row.body,
          createdBy: row.created_by,
          createdAt: row.created_at.toISOString(),
          removedAt: row.removed_at?.toISOString() ?? null,
          rowVersion: row.row_version,
        })),
        optimizationNotes: notes.rows.map((row) => ({
          id: row.id,
          opinionId: row.opinion_id,
          sourceOpinionRevisionId: row.source_opinion_revision_id,
          targetRevisionId: row.target_revision_id,
          note: row.note,
          createdBy: row.created_by,
          createdAt: row.created_at.toISOString(),
        })),
      };
    });
  }
  async reopenCase(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = reopenCaseReviewInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.reopen-case',
      input.commandId,
      { id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'reviews.approve');
      },
      async (tx) => {
        const initial = await getAsset(tx, projectId, id);
        if (initial.kind !== 'UI' || initial.target_type !== 'case')
          throw new DomainError('NOT_FOUND', '此范围内没有该 UI 用例。', 404);
        await lockSet(tx, projectId, initial.set_id);
        await lockCaseReviewRequirements(tx, projectId, [id]);
        const asset = await getAsset(tx, projectId, id);
        const [review] = await caseReviewRows(tx, projectId, { caseIds: [id] });
        if (review?.archived)
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '需求已归档，仅可查阅评审记录。',
            422,
          );
        if (
          asset.row_version !== input.rowVersion ||
          asset.current_revision_id !== input.revisionId ||
          asset.review_state !== 'approved'
        )
          stale();
        const { approval } = await this.latestApprovedInTransaction(
          tx,
          projectId,
          id,
          'UI',
        );
        if (approval.id !== input.approvalSnapshotId) stale();
        const changed = await tx.query<{ row_version: number }>(
          "UPDATE app.test_assets SET review_state='pending',row_version=row_version+1 WHERE id=$1 RETURNING row_version",
          [id],
        );
        await recordBusinessActivity(
          tx,
          projectId,
          asset.requirement_version_id,
        );
        await audit(tx, actor, 'reviews.reopened', id, projectId, {
          approvalSnapshotId: approval.id,
          revisionId: asset.current_revision_id,
        });
        const [event] = await caseReopenEvents(tx, projectId, id, 1);
        return reopenCaseReviewReceiptSchema.parse({
          caseId: id,
          rowVersion: changed.rows[0]?.row_version,
          stage: 'pending',
          event,
        });
      },
      projectId,
    );
  }

  async saveCaseSuggestion(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = saveCaseSuggestionSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.save-case-suggestion',
      input.commandId,
      { id, ...input },
      async (tx) => {
        await requireProject(tx, actor, projectId, 'assets.write');
      },
      async (tx) => {
        const initial = await getAsset(tx, projectId, id);
        if (initial.kind !== 'UI' || initial.target_type !== 'case')
          throw new DomainError('NOT_FOUND', '此范围内没有该 UI 用例。', 404);
        await lockSet(tx, projectId, initial.set_id);
        return this.writeCaseSuggestion(
          tx,
          actor,
          await getAsset(tx, projectId, id),
          input,
        );
      },
      projectId,
    );
  }

  private async writeCaseSuggestion(
    tx: SqlExecutor,
    actor: ActorContext,
    asset: AssetRow,
    input: Omit<z.infer<typeof saveCaseSuggestionSchema>, 'commandId'>,
  ) {
    const { id, project_id: projectId } = asset;
    if (asset.current_revision_id !== input.targetRevisionId) stale();
    await lockCaseReviewRequirements(tx, projectId, [id]);
    const [row] = await caseReviewRows(tx, projectId, { caseIds: [id] });
    if (!row || row.archived || row.review_state === 'approved')
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '当前用例评审已结束或为只读。',
        422,
      );
    const current = (
      await tx.query<{ id: string; row_version: number; revision_id: string }>(
        `SELECT id,row_version,revision_id FROM app.review_opinions WHERE asset_id=$1
       AND removed_at IS NULL AND resolved_approval_id IS NULL
       ORDER BY edited_at DESC NULLS LAST,created_at DESC,id DESC LIMIT 1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (
      current?.id !== input.base?.id ||
      current?.row_version !== input.base?.rowVersion
    )
      stale();
    let opinionId: string;
    if (current?.revision_id === input.targetRevisionId) {
      opinionId = current.id;
      await tx.query(
        `UPDATE app.review_opinions SET body=$2,edited_by=$3,edited_at=clock_timestamp(),row_version=row_version+1 WHERE id=$1`,
        [opinionId, input.body, actor.userId],
      );
    } else {
      if (current)
        await tx.query(
          `UPDATE app.review_opinions SET removed_at=clock_timestamp(),removed_by=$2,row_version=row_version+1 WHERE id=$1`,
          [current.id, actor.userId],
        );
      opinionId = randomUUID();
      await tx.query(
        `INSERT INTO app.review_opinions(id,project_id,kind,set_id,asset_id,revision_id,body,created_by,edited_by,edited_at)
        VALUES($1,$2,'UI',$3,$4,$5,$6,$7,$7,clock_timestamp())`,
        [
          opinionId,
          projectId,
          asset.set_id,
          id,
          input.targetRevisionId,
          input.body,
          actor.userId,
        ],
      );
    }
    await tx.query(
      `UPDATE app.test_assets SET review_state='needsOptimization',row_version=row_version+1 WHERE id=$1`,
      [id],
    );
    await recordBusinessActivity(tx, projectId, asset.requirement_version_id);
    await audit(tx, actor, 'reviews.case-suggestion-saved', id, projectId, {
      opinionId,
      revisionId: input.targetRevisionId,
    });
    return { opinionId, asset: assetDto(await getAsset(tx, projectId, id)) };
  }

  async addOpinion(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = addOpinionInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.add-opinion',
      input.commandId,
      { id, ...input },
      async (transaction) => {
        await requireProject(transaction, actor, projectId, 'assets.write');
      },
      async (transaction) => {
        const initial = await getAsset(transaction, projectId, id);
        await lockSet(transaction, projectId, initial.set_id);
        const asset = await getAsset(transaction, projectId, id);
        if (asset.kind === 'UI' && asset.target_type === 'case')
          throw new DomainError(
            'VALIDATION_ERROR',
            'UI 用例使用共用评审建议。',
            422,
          );
        if (
          !(
            await transaction.query(
              'SELECT 1 FROM app.asset_revisions WHERE asset_id=$1 AND id=$2',
              [id, input.targetRevisionId],
            )
          ).rowCount
        )
          throw new DomainError('NOT_FOUND', '此目标没有该修订。', 404);
        const opinion = (
          await transaction.query<{ id: string }>(
            `INSERT INTO app.review_opinions(project_id,kind,set_id,asset_id,revision_id,body,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [
              projectId,
              asset.kind,
              asset.set_id,
              id,
              input.targetRevisionId,
              input.body,
              actor.userId,
            ],
          )
        ).rows[0];
        if (!opinion) throw new Error('Opinion insert returned no row');
        if (asset.current_revision_id === input.targetRevisionId) {
          await transaction.query(
            "UPDATE app.test_assets SET review_state='needsOptimization',row_version=row_version+1 WHERE id=$1",
            [id],
          );
          await invalidateDescendants(transaction, asset);
        }
        await recordBusinessActivity(
          transaction,
          projectId,
          asset.requirement_version_id,
        );
        await audit(
          transaction,
          actor,
          'reviews.opinion-added',
          id,
          projectId,
          { opinionId: opinion.id, revisionId: input.targetRevisionId },
        );
        return {
          opinionId: opinion.id,
          asset: assetDto(await getAsset(transaction, projectId, id)),
        };
      },
      projectId,
    );
  }
  async removeOpinion(
    actor: ActorContext,
    projectId: string,
    id: string,
    opinionId: string,
    raw: unknown,
  ) {
    const input = removeOpinionInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.remove-opinion',
      input.commandId,
      { id, opinionId, ...input },
      async (transaction) => {
        await requireProject(transaction, actor, projectId, 'reviews.approve');
      },
      async (transaction) => {
        const initial = await getAsset(transaction, projectId, id);
        await lockSet(transaction, projectId, initial.set_id);
        const asset = await getAsset(transaction, projectId, id);
        const opinion = (
          await transaction.query<OpinionRow>(
            'SELECT * FROM app.review_opinions WHERE id=$1 AND asset_id=$2 FOR UPDATE',
            [opinionId, id],
          )
        ).rows[0];
        if (!opinion)
          throw new DomainError('NOT_FOUND', '此目标没有该意见。', 404);
        if (opinion.row_version !== input.rowVersion || opinion.removed_at)
          stale();
        await transaction.query(
          'UPDATE app.review_opinions SET removed_at=clock_timestamp(),removed_by=$2,row_version=row_version+1 WHERE id=$1',
          [opinionId, actor.userId],
        );
        if (opinion.revision_id === asset.current_revision_id) {
          const remaining = await currentOpinions(transaction, asset);
          await transaction.query(
            'UPDATE app.test_assets SET review_state=$2,row_version=row_version+1 WHERE id=$1',
            [id, remaining.length ? 'needsOptimization' : 'pending'],
          );
          await invalidateDescendants(transaction, asset);
        }
        await recordBusinessActivity(
          transaction,
          projectId,
          asset.requirement_version_id,
        );
        await audit(
          transaction,
          actor,
          'reviews.opinion-removed',
          id,
          projectId,
          { opinionId },
        );
        return { asset: assetDto(await getAsset(transaction, projectId, id)) };
      },
      projectId,
    );
  }
  async optimizationNotes(
    actor: ActorContext,
    projectId: string,
    id: string,
    raw: unknown,
  ) {
    const input = optimizationNotesInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.optimization-notes',
      input.commandId,
      { id, ...input },
      async (transaction) => {
        await requireProject(transaction, actor, projectId, 'assets.write');
      },
      async (transaction) => {
        const initial = await getAsset(transaction, projectId, id);
        await lockSet(transaction, projectId, initial.set_id);
        const asset = await getAsset(transaction, projectId, id);
        if (
          input.rowVersion !== undefined &&
          input.rowVersion !== asset.row_version
        )
          stale();
        const target = (
          await transaction.query<{ revision_no: number }>(
            'SELECT revision_no FROM app.asset_revisions WHERE asset_id=$1 AND id=$2',
            [id, input.targetRevisionId],
          )
        ).rows[0];
        if (!target)
          throw new DomainError('NOT_FOUND', '此目标没有该处理说明修订。', 404);
        for (const note of input.notes) {
          const sourceRevisionId =
            note.sourceOpinionRevisionId ?? input.targetRevisionId;
          const opinion = (
            await transaction.query<{ revision_no: number }>(
              `SELECT r.revision_no FROM app.review_opinions o JOIN app.asset_revisions r ON r.id=o.revision_id
             WHERE o.id=$1 AND o.asset_id=$2 AND o.revision_id=$3 AND o.removed_at IS NULL`,
              [note.opinionId, id, sourceRevisionId],
            )
          ).rows[0];
          if (!opinion)
            throw new DomainError(
              'NOT_FOUND',
              '处理说明必须绑定此目标明确来源修订的有效意见。',
              404,
            );
          if (sourceRevisionId !== input.targetRevisionId) {
            if (input.rowVersion === undefined)
              throw new DomainError(
                'VALIDATION_ERROR',
                '跨修订处理说明必须携带当前rowVersion。',
                400,
              );
            if (opinion.revision_no >= target.revision_no)
              throw new DomainError(
                'VALIDATION_ERROR',
                '来源意见修订必须早于优化目标修订。',
                400,
              );
            if (asset.current_revision_id !== input.targetRevisionId) stale();
          }
          await transaction.query(
            'INSERT INTO app.optimization_notes(project_id,kind,set_id,asset_id,opinion_id,note,created_by,source_opinion_revision_id,target_revision_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
            [
              projectId,
              asset.kind,
              asset.set_id,
              id,
              note.opinionId,
              note.note,
              actor.userId,
              sourceRevisionId,
              input.targetRevisionId,
            ],
          );
        }
        if (asset.current_revision_id === input.targetRevisionId) {
          await transaction.query(
            "UPDATE app.test_assets SET review_state='aiOptimized',row_version=row_version+1 WHERE id=$1",
            [id],
          );
          await invalidateDescendants(transaction, asset);
        }
        await recordBusinessActivity(
          transaction,
          projectId,
          asset.requirement_version_id,
        );
        await audit(
          transaction,
          actor,
          'reviews.optimization-noted',
          id,
          projectId,
          {
            revisionId: input.targetRevisionId,
            sourceOpinionRevisionIds: [
              ...new Set(
                input.notes.map(
                  (note) =>
                    note.sourceOpinionRevisionId ?? input.targetRevisionId,
                ),
              ),
            ],
            count: input.notes.length,
          },
        );
        return {
          asset: assetDto(await getAsset(transaction, projectId, id)),
          approvalCreated: false,
        };
      },
      projectId,
    );
  }
  async preview(actor: ActorContext, projectId: string, raw: unknown) {
    return this.previewSelection(
      actor,
      projectId,
      approvalPreviewInputSchema.parse(raw),
    );
  }

  async previewRemaining(actor: ActorContext, projectId: string, raw: unknown) {
    return this.previewSelection(
      actor,
      projectId,
      remainingCaseApprovalInputSchema.parse(raw),
    );
  }

  private async previewSelection(
    actor: ActorContext,
    projectId: string,
    input:
      | z.infer<typeof approvalPreviewInputSchema>
      | z.infer<typeof remainingCaseApprovalInputSchema>,
  ) {
    const remaining = 'requirementId' in input ? input : null;
    const kind = 'kind' in input ? input.kind : 'UI';
    return this.operations.execute(
      actor,
      remaining ? 'reviews.preview-remaining' : 'reviews.preview',
      input.commandId,
      input,
      async (transaction) => {
        await requireProject(transaction, actor, projectId, 'reviews.approve');
      },
      async (transaction) => {
        if (kind === 'API')
          throw new DomainError(
            'PRECONDITIONS_MISSING',
            '接口用例通过完整调试后保存为可回归。',
            422,
          );
        if (remaining) {
          const head = await currentRequirementMaterialHead(
            transaction,
            projectId,
            remaining.requirementId,
          );
          if (head.id !== remaining.requirementVersionId) stale();
        }
        const items = [];
        const rows = await caseReviewRows(
          transaction,
          projectId,
          'objectIds' in input
            ? { caseIds: input.objectIds }
            : {
                requirementId: input.requirementId,
                selectedIds: input.baselines?.map((row) => row.id),
              },
        );
        const reviewable = new Map(rows.map((row) => [row.id, row]));
        const objectIds =
          'objectIds' in input ? input.objectIds : rows.map((row) => row.id);
        const baselines = new Map(input.baselines?.map((row) => [row.id, row]));
        const localDrafts = new Set(remaining?.excludeUnsavedCaseIds);
        for (const id of objectIds) {
          const candidate = reviewable.get(id);
          const baseline = baselines.get(id);
          if (
            remaining &&
            (!candidate ||
              localDrafts.has(id) ||
              caseApprovalReasons(candidate).length > 0 ||
              (baseline &&
                (baseline.revisionId !== candidate.revision_id ||
                  baseline.rowVersion !== candidate.row_version)))
          )
            continue;
          const asset = await getAsset(transaction, projectId, id);
          if (asset.kind !== kind)
            throw new DomainError('NOT_FOUND', '此类型范围内没有该目标。', 404);
          const context = await reviewContext(transaction, asset);
          const reasons = candidate
            ? caseApprovalReasons(candidate)
            : context.reasons;
          if (
            baseline &&
            (baseline.revisionId !== asset.current_revision_id ||
              baseline.rowVersion !== asset.row_version)
          )
            reasons.push('用例内容或评审信息已更新，请核对后重新审批。');
          if (remaining && reasons.length) continue;
          items.push({
            id,
            title: assetDto(asset).title,
            kind: asset.kind,
            requirementVersionId:
              remaining?.requirementVersionId ?? asset.requirement_version_id,
            ...(remaining
              ? { activeRequirementVersionId: remaining.requirementVersionId }
              : {}),
            rowVersion: asset.row_version,
            revisionId: asset.current_revision_id,
            eligible: reasons.length === 0,
            reasons,
            contextDigest: context.digest,
          });
        }
        const previewId = randomUUID();
        const scopeDigest = createHash('sha256')
          .update(canonicalJson(items))
          .digest('hex');
        const createdAt = new Date().toISOString();
        await transaction.query(
          'INSERT INTO app.approval_previews(id,actor_id,project_id,kind,scope_digest,items,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [
            previewId,
            actor.userId,
            projectId,
            kind,
            scopeDigest,
            JSON.stringify(items),
            createdAt,
          ],
        );
        return precisePreviewSchema.parse({
          previewId,
          scopeDigest,
          createdAt,
          items: items.map(
            ({
              contextDigest: _contextDigest,
              activeRequirementVersionId: _activeRequirementVersionId,
              ...item
            }) => item,
          ),
        });
      },
      projectId,
    );
  }
  async commit(actor: ActorContext, projectId: string, raw: unknown) {
    const input = approveCommitInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'reviews.approve',
      input.commandId,
      input,
      async (transaction) => {
        await requireProject(transaction, actor, projectId, 'reviews.approve');
      },
      async (transaction) => {
        const preview = (
          await transaction.query<{ items: unknown; scope_digest: string }>(
            'SELECT items,scope_digest FROM app.approval_previews WHERE id=$1 AND actor_id=$2 AND project_id=$3',
            [input.previewId, actor.userId, projectId],
          )
        ).rows[0];
        if (!preview)
          throw new DomainError('NOT_FOUND', '当前账号没有该评审预览。', 404);
        const items = storedPreviewItemSchema.array().parse(preview.items);
        if (
          preview.scope_digest !== input.scopeDigest ||
          canonicalJson([...input.objectIds].sort()) !==
            canonicalJson(items.map((item) => item.id).sort())
        )
          throw new DomainError(
            'BUSINESS_CONFLICT',
            '确认对象与预览不一致，请重新预览精确范围。',
            409,
          );
        const setIds = new Set<string>();
        for (const item of items) {
          const asset = await getAsset(transaction, projectId, item.id, true);
          if (!asset.removed_at) setIds.add(asset.set_id);
        }
        for (const id of [...setIds].sort())
          await lockSet(transaction, projectId, id);
        await lockCaseReviewRequirements(
          transaction,
          projectId,
          input.objectIds,
        );
        const reviewable = new Map(
          (
            await caseReviewRows(transaction, projectId, {
              caseIds: input.objectIds,
            })
          ).map((row) => [row.id, row]),
        );
        const validated = [];
        const results = [];
        for (const item of items) {
          const asset = await getAsset(transaction, projectId, item.id, true);
          if (asset.removed_at) {
            results.push({
              id: item.id,
              status: 'conflict',
              code: 'STALE_BASE_REVISION',
              statusCode: 412,
            });
            continue;
          }
          if (asset.kind === 'API')
            throw new DomainError(
              'PRECONDITIONS_MISSING',
              '接口用例通过完整调试后保存为可回归。',
              422,
            );
          const context = await reviewContext(transaction, asset);
          const candidate = reviewable.get(asset.id);
          validated.push({
            item,
            asset,
            context,
            reasons: candidate
              ? caseApprovalReasons(candidate)
              : context.reasons,
            stale:
              asset.row_version !== item.rowVersion ||
              asset.current_revision_id !== item.revisionId ||
              context.digest !== item.contextDigest ||
              (item.activeRequirementVersionId !== undefined &&
                candidate?.current_requirement_version_id !==
                  item.activeRequirementVersionId),
          });
        }
        for (const entry of validated) {
          const { item, asset, context, reasons } = entry;
          if (entry.stale) {
            results.push({
              id: item.id,
              status: 'conflict',
              code: 'STALE_BASE_REVISION',
              statusCode: 412,
            });
            continue;
          }
          if (!item.eligible || reasons.length) {
            results.push({
              id: item.id,
              status: 'skipped',
              code: 'PRECONDITIONS_MISSING',
              reasons: reasons.length ? reasons : item.reasons,
            });
            continue;
          }
          const snapshot = {
            target: assetDto(asset),
            context: context.chain.map(assetDto),
            opinions: context.context.opinions,
          };
          let approvalSnapshotId: string | null = null;
          if (asset.target_type === 'case') {
            const scenario = context.chain.find(
              (part) => part.target_type === 'scenario',
            );
            const set = context.chain.find(
              (part) => part.target_type === 'set',
            );
            if (!scenario || !set)
              throw new Error('Case approval ancestry is incomplete');
            const approved = (
              await transaction.query<{ id: string }>(
                `INSERT INTO app.approval_snapshots(project_id,kind,set_id,case_id,case_revision_id,scenario_id,scenario_revision_id,set_revision_id,opinion_context_digest,snapshot,approved_by)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
                [
                  projectId,
                  asset.kind,
                  asset.set_id,
                  asset.id,
                  asset.current_revision_id,
                  scenario.id,
                  scenario.current_revision_id,
                  set.current_revision_id,
                  context.digest,
                  JSON.stringify({
                    case: assetDto(asset),
                    scenario: assetDto(scenario),
                    set: assetDto(set),
                    opinions: context.context.opinions,
                  }),
                  actor.userId,
                ],
              )
            ).rows[0];
            if (!approved) throw new Error('Approval insert returned no row');
            approvalSnapshotId = approved.id;
            await transaction.query(
              `UPDATE app.review_opinions SET resolved_approval_id=$2
              WHERE asset_id=$1 AND resolved_approval_id IS NULL AND removed_at IS NULL`,
              [asset.id, approvalSnapshotId],
            );
          }
          await transaction.query(
            `INSERT INTO app.asset_context_approvals(project_id,kind,set_id,asset_id,revision_id,context_digest,snapshot,approved_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              projectId,
              asset.kind,
              asset.set_id,
              asset.id,
              asset.current_revision_id,
              context.digest,
              JSON.stringify(snapshot),
              actor.userId,
            ],
          );
          await transaction.query(
            "UPDATE app.test_assets SET review_state='approved',row_version=row_version+1 WHERE id=$1",
            [asset.id],
          );
          await recordBusinessActivity(
            transaction,
            projectId,
            asset.requirement_version_id,
          );
          await audit(
            transaction,
            actor,
            'reviews.approved',
            asset.id,
            projectId,
            { approvalSnapshotId, revisionId: asset.current_revision_id },
          );
          results.push({
            id: asset.id,
            status: 'approved',
            approvalSnapshotId,
          });
        }
        return {
          previewId: input.previewId,
          scopeDigest: input.scopeDigest,
          results,
        };
      },
      projectId,
    );
  }
  async latestApprovedInTransaction(
    transaction: SqlExecutor,
    projectId: string,
    caseId: string,
    kind: 'UI' | 'API',
  ) {
    if (kind !== 'UI')
      throw new DomainError(
        'VALIDATION_ERROR',
        '接口用例的回归资格由接口自动化维护。',
        400,
      );
    const asset = await getAsset(transaction, projectId, caseId);
    if (asset.target_type !== 'case' || asset.kind !== 'UI')
      throw new DomainError('NOT_FOUND', '没有此类型用例。', 404);
    const context = await reviewContext(transaction, asset);
    const [review] = await caseReviewRows(transaction, projectId, {
      caseIds: [caseId],
    });
    const row = (
      await transaction.query<ApprovalRow>(
        'SELECT * FROM app.approval_snapshots WHERE project_id=$1 AND kind=$2 AND case_id=$3 ORDER BY approval_sequence DESC LIMIT 1',
        [projectId, kind, caseId],
      )
    ).rows[0];
    if (context.reasons.length || review?.needs_response)
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        [
          ...context.reasons,
          ...(review?.needs_response ? ['还有修改建议待处理。'] : []),
        ].join(' '),
        422,
      );
    if (
      !row ||
      asset.review_state !== 'approved' ||
      row.case_revision_id !== asset.current_revision_id ||
      row.scenario_revision_id !==
        context.chain.find((item) => item.target_type === 'scenario')
          ?.current_revision_id ||
      row.set_revision_id !==
        context.chain.find((item) => item.target_type === 'set')
          ?.current_revision_id
    )
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '此 UI 用例当前修订或适用上下文尚未人工批准。',
        422,
      );
    return {
      approval: approvalDto(row),
      snapshot: storedApprovalContent.parse(row.snapshot),
    };
  }
  async getApprovalSnapshotInTransaction(
    transaction: SqlExecutor,
    projectId: string,
    id: string,
  ) {
    const row = (
      await transaction.query<ApprovalRow>(
        'SELECT * FROM app.approval_snapshots WHERE project_id=$1 AND id=$2',
        [projectId, id],
      )
    ).rows[0];
    if (!row) throw new DomainError('NOT_FOUND', '此项目没有该批准快照。', 404);
    if (row.kind !== 'UI')
      throw new DomainError('NOT_FOUND', '此项目没有该 UI 批准快照。', 404);
    return {
      approval: approvalDto(row),
      snapshot: storedApprovalContent.parse(row.snapshot),
    };
  }
  async getApprovalSnapshot(
    actor: ActorContext,
    projectId: string,
    id: string,
  ) {
    return this.db.transaction(async (transaction) => {
      await requireProject(transaction, actor, projectId, 'project.read');
      return this.getApprovalSnapshotInTransaction(transaction, projectId, id);
    });
  }
  async latestApproved(
    actor: ActorContext,
    projectId: string,
    caseId: string,
    kind: 'UI' | 'API',
  ) {
    return this.db.transaction(async (transaction) => {
      await requireProject(transaction, actor, projectId, 'project.read');
      return this.latestApprovedInTransaction(
        transaction,
        projectId,
        caseId,
        kind,
      );
    });
  }
}
