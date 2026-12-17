import type { ResultItem } from '../../../contracts/src/domain.js';
import { evidenceManifestItemSchema } from '../../../contracts/src/domain.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { DomainError } from '../errors.js';

function invalid(reason: string): never {
  throw new DomainError('VALIDATION_ERROR', reason, 422);
}

export function assertActionOwnership(item: ResultItem) {
  const actions = item.actionEvidence?.actions;
  if (!actions) return;
  if (actions.length !== (item.actualActions?.length ?? 0))
    invalid('逐步证据须覆盖全部实际动作。');
  const evidence = new Set(item.evidenceRefs);
  const actionIds = new Set<string>();
  const captured = new Set<string>();
  const assigned = new Map<string, number>();
  const main = new Map<string, number>();
  for (const [index, action] of actions.entries()) {
    if (action.actionOrdinal !== index + 1 || actionIds.has(action.actionId))
      invalid('证据须按本轮实际动作顺序逐一登记，动作标识不能重复。');
    actionIds.add(action.actionId);
    const refs = new Set(action.evidenceRefs);
    for (const ref of refs) {
      if (!evidence.has(ref)) invalid('步骤证据须属于本条结果。');
      assigned.set(ref, (assigned.get(ref) ?? 0) + 1);
    }
    const view = action.viewport;
    if (view) {
      if (!refs.has(view.evidenceRef) || captured.has(view.captureId))
        invalid('每步主图须独立采集并关联本动作。');
      main.set(view.evidenceRef, action.actionOrdinal);
      captured.add(view.captureId);
    } else if (!action.gaps?.some((gap) => gap.kind === 'viewport'))
      invalid('缺少本步视口主图时须如实说明缺口。');
    const conversations = new Set<string>();
    for (const link of action.conversations ?? []) {
      if (!refs.has(link.evidenceRef) || conversations.has(link.evidenceRef))
        invalid('对话定位须唯一关联本动作的对话文件。');
      conversations.add(link.evidenceRef);
    }
  }
  for (const ref of main.keys()) {
    if (assigned.get(ref) !== 1) invalid('主图不能跨步骤复用。');
  }
  for (const observation of item.observations ?? []) {
    for (const ref of observation.evidenceRefs ?? []) {
      const ordinal = main.get(ref);
      if (
        ordinal !== undefined &&
        (observation.actionOrdinals?.length !== 1 ||
          observation.actionOrdinals[0] !== ordinal)
      )
        invalid('观察中的主图只能关联其所属实际动作。');
    }
  }
}

/** Validate against this run's immutable registrations, including segmented deliveries. */
export async function assertActionManifest(
  tx: SqlExecutor,
  runId: string,
  item: ResultItem,
) {
  const actions = item.actionEvidence?.actions;
  if (!actions?.length) return;
  const refs = new Set(item.evidenceRefs);
  if (!refs.size) return;
  const rows = await tx.query<{
    local_evidence_id: string;
    manifest: unknown;
    media_type: string;
  }>(
    `SELECT e.local_evidence_id,e.manifest,f.media_type FROM app.run_evidence e
       JOIN app.file_resources f ON f.id=e.file_id AND f.project_id=e.project_id
      WHERE e.run_id=$1 AND e.local_evidence_id=ANY($2::text[])`,
    [runId, [...refs]],
  );
  const entries = new Map(
    rows.rows.map((row) => [
      row.local_evidence_id,
      {
        manifest: evidenceManifestItemSchema.parse(row.manifest),
        mediaType: row.media_type.split(';')[0]?.trim().toLowerCase(),
      },
    ]),
  );
  const files = new Set<string>();
  const mapped = new Set<string>();
  for (const action of actions) {
    const view = action.viewport;
    if (view) {
      const row = entries.get(view.evidenceRef);
      if (
        !row ||
        row.manifest.type !== 'screenshot' ||
        row.manifest.source !== 'original' ||
        row.manifest.captureCompleteness !== 'viewport' ||
        !row.mediaType?.startsWith('image/') ||
        row.mediaType === 'image/svg+xml' ||
        files.has(row.manifest.fileId) ||
        !row.manifest.capturedAt ||
        Date.parse(row.manifest.capturedAt) !== Date.parse(view.capturedAt)
      )
        invalid('步骤主图须对应本轮独立采集的完整视口原图。');
      files.add(row.manifest.fileId);
      mapped.add(view.evidenceRef);
    }
    const linked = new Set(
      action.conversations?.map((link) => link.evidenceRef),
    );
    for (const ref of action.evidenceRefs) {
      const row = entries.get(ref);
      if (
        row?.manifest.type === 'conversation' &&
        row.manifest.captureCompleteness === 'full' &&
        !linked.has(ref)
      )
        invalid('完整对话须提供本动作消息位置。');
    }
    for (const link of action.conversations ?? []) {
      mapped.add(link.evidenceRef);
      const row = entries.get(link.evidenceRef);
      if (
        row?.manifest.type !== 'conversation' ||
        row.mediaType !== 'application/json'
      )
        invalid('消息定位须对应本轮登记的结构化对话文件。');
    }
  }
  for (const [ref, { manifest }] of entries) {
    if (
      ((manifest.type === 'screenshot' &&
        manifest.captureCompleteness === 'viewport') ||
        (manifest.type === 'conversation' &&
          manifest.captureCompleteness === 'full')) &&
      !mapped.has(ref)
    )
      invalid('独立主图及完整对话文件须提供本次实际动作的采集映射。');
  }
}
