import type { ActorContext } from '../../../contracts/src/identity.js';
import { aiToolEventPayloadSchema } from '../../../contracts/src/conversations.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { listProjectAccess } from '../access/policy.js';

/** Hydrate display metadata against today's access and the exact historical revision. */
export async function taskToolDisplayPayloads(
  tx: SqlExecutor,
  actor: ActorContext,
  events: readonly { sequence: string; event_type: string; payload: unknown }[],
) {
  const tools = events.flatMap((event) => {
    if (event.event_type !== 'ai.tool') return [];
    const tool = aiToolEventPayloadSchema.parse(event.payload);
    const sources =
      tool.sourceRefs?.filter((source) => source.kind === 'knowledge') ?? [];
    return sources.length ? [{ sequence: event.sequence, tool, sources }] : [];
  });
  const payloads = new Map<string, unknown>();
  if (!tools.length) return payloads;
  const projects =
    actor.allowedCapabilities &&
    !actor.allowedCapabilities.includes('project.read')
      ? []
      : await listProjectAccess(tx, actor);
  const revisionIds = [
    ...new Set(
      tools.flatMap(({ sources }) =>
        sources.map((source) => source.revisionId),
      ),
    ),
  ];
  const { rows } = await tx.query<{
    id: string;
    entry_id: string;
    title: string;
    revision_no: number;
  }>(
    `SELECT r.id,r.entry_id,r.content->>'title' AS title,r.revision_no
     FROM app.knowledge_revisions r JOIN app.knowledge_entries e ON e.id=r.entry_id AND e.project_id=r.project_id
     WHERE r.id=ANY($1::uuid[]) AND r.project_id=ANY($2::uuid[]) AND NOT e.deleted AND NOT r.deleted
       AND jsonb_typeof(r.content->'title')='string' AND trim(r.content->>'title')<>''`,
    [revisionIds, projects.map((project) => project.id)],
  );
  const readable = new Map(
    rows.map((row) => [`${row.entry_id}:${row.id}`, row]),
  );
  for (const { sequence, tool, sources } of tools) {
    const unique = new Map(
      sources.map((source) => [
        `${source.entryId}:${source.revisionId}`,
        source,
      ]),
    );
    payloads.set(sequence, {
      ...tool,
      sourceRefs: tool.sourceRefs?.filter(
        (source) =>
          source.kind !== 'knowledge' ||
          readable.has(`${source.entryId}:${source.revisionId}`),
      ),
      knowledgeSources: [...unique.keys()].map((key) => {
        const row = readable.get(key);
        return row
          ? {
              availability: 'available',
              entryId: row.entry_id,
              revisionId: row.id,
              title: row.title,
              revisionNo: row.revision_no,
            }
          : { availability: 'unavailable' };
      }),
    });
  }
  return payloads;
}
