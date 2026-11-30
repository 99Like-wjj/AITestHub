import {
  resultItemSchema,
  type ResultItem,
} from '../../../contracts/src/domain.js';
import {
  blockageError,
  supportsFailedSource,
  UI_BLOCKAGE_POLICY,
  type UiBlockageSource,
} from '../../../contracts/src/ui-blockage-rules.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { DomainError } from '../errors.js';

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message, 422);
}

async function verifySource(
  tx: SqlExecutor,
  projectId: string,
  runId: string,
  item: ResultItem,
  source: UiBlockageSource,
) {
  if (source.kind === 'resultRevision') {
    const row = (
      await tx.query<{
        content: unknown;
        snapshot: { content?: { assertions?: unknown[] } };
      }>(
        `SELECT v.content,i.snapshot FROM app.results r
       JOIN app.result_revisions v ON v.result_id=r.id AND v.id=r.current_revision_id
       JOIN app.run_items i ON i.id=r.run_item_id AND i.run_id=r.run_id
       WHERE r.project_id=$1 AND r.run_id=$2 AND r.id=$3 AND v.id=$4 AND r.run_item_id<>$5`,
        [projectId, runId, source.resultId, source.revisionId, item.runItemId],
      )
    ).rows[0];
    if (
      !row ||
      (!source.assertionId && row.snapshot.content?.assertions?.length) ||
      !supportsFailedSource(
        resultItemSchema.parse(row.content),
        source.assertionId,
        source.evidenceRefs,
      )
    )
      invalid(
        '上游结果须是同轮另一项可核对的当前失败修订，并引用证明该违反的原观察。',
      );
  }
  // Markers in a manifest alone do not prove that the original file is available.
  const evidence = await tx.query(
    `SELECT e.local_evidence_id FROM app.run_evidence e
     JOIN app.file_resources f ON f.id=e.file_id AND f.project_id=e.project_id
     WHERE e.project_id=$1 AND e.run_id=$2 AND e.local_evidence_id=ANY($3::text[])
       AND f.deleted_at IS NULL AND f.status='verified'
       AND e.manifest->>'source'='original' AND e.manifest->>'captureCompleteness' NOT IN ('missing','summary')
       AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM app.result_evidence_links l
         WHERE l.result_id=$4 AND l.evidence_id=e.id AND l.source='original'))
       AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM app.problem_candidates p
         JOIN app.problem_evidence_links l ON l.problem_id=p.id AND l.project_id=p.project_id
         WHERE p.id=$5 AND p.project_id=e.project_id AND p.run_id=e.run_id
           AND p.source='extraFinding' AND p.state<>'dismissed' AND l.evidence_id=e.id
           AND NOT EXISTS (SELECT 1 FROM app.results self WHERE self.id=p.source_result_id AND self.run_item_id=$6)))`,
    [
      projectId,
      runId,
      source.evidenceRefs,
      source.kind === 'resultRevision' ? source.resultId : null,
      source.kind === 'finding' ? source.problemId : null,
      item.runItemId,
    ],
  );
  if (evidence.rows.length !== source.evidenceRefs.length)
    invalid('阻塞来源必须关联本项目本轮可读的原始证据。');
}

export async function assertUiBlockage(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId: string,
  runId: string,
  item: ResultItem,
  frozenIds: string[],
) {
  const row = (
    await tx.query<{ policy: string | null }>(
      "SELECT scope_snapshot->>'resultPolicy' AS policy FROM app.runs WHERE project_id=$1 AND id=$2 AND kind='UI'",
      [projectId, runId],
    )
  ).rows[0];
  const error = blockageError(
    row?.policy === UI_BLOCKAGE_POLICY ? UI_BLOCKAGE_POLICY : undefined,
    item,
    frozenIds,
  );
  if (error) invalid(error);
  if (!item.blockages?.length) return;
  await requireProject(tx, actor, projectId, 'project.read');
  for (const entry of item.blockages) {
    for (const source of entry.sources)
      await verifySource(tx, projectId, runId, item, source);
  }
}
