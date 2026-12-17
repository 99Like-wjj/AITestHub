import { readableToolNames } from '../../contracts/src/reading-identifiers.js';
import { webBusinessNumbersSchema } from '../../contracts/src/web-business-numbers.js';
import {
  businessNumberQuerySchema,
  businessNumberResultSchema,
  normalizedIdentifier,
  platformIdentifier,
  type BusinessNumber,
} from '../../contracts/src/business-numbers.js';
import type { ActorContext } from '../../contracts/src/identity.js';
import type { Database, SqlExecutor } from '../../persistence/src/database.js';
import { currentUser, permitsPersonalData } from './access/policy.js';

// Lookups never grant object access. Do not turn a guessable locator into an
// unscoped directory of people, private conversations, files or recovery keys.
export async function lookupBusinessNumbers(
  db: Database,
  actor: ActorContext,
  raw: unknown,
) {
  const { references } = businessNumberQuerySchema.parse(raw);
  return db.transaction(async (tx) =>
    businessNumberResultSchema.parse({
      numbers: await visibleBusinessNumbers(tx, actor, references),
    }),
  );
}
export async function lookupWebNumbers(
  db: Database,
  actor: ActorContext,
  raw: unknown,
) {
  const { references } = businessNumberQuerySchema.parse(raw);
  return db.transaction(async (tx) => {
    const numbers = await visibleBusinessNumbers(tx, actor, references);
    const ids = numbers.flatMap((n) =>
      /^(?:RUN|DBG)-/.test(n.code) ? [n.id] : [],
    );
    const diagnostics = ids.length
      ? (
          await tx.query<{ runId: string; code: string }>(
            'SELECT d.run_id AS "runId",n.code FROM app.api_debug_drafts d JOIN app.business_numbers n ON n.id=d.id AND n.project_id=d.project_id WHERE d.id=ANY($1::uuid[]) OR d.run_id=ANY($1::uuid[])',
            [ids],
          )
        ).rows
      : [];
    return webBusinessNumbersSchema.parse({ numbers, diagnostics });
  });
}
export async function visibleBusinessNumbers(
  tx: SqlExecutor,
  actor: ActorContext,
  refs: readonly string[],
  onlyProject?: string,
) {
  if (!refs.length) return [];
  const user = await currentUser(tx, actor);
  const web = actor.entrypoint === 'web';
  const admin = web && user.is_platform_admin;
  const allowed = actor.allowedCapabilities;
  const projects = !allowed || allowed.includes('project.read');
  const personal = permitsPersonalData(actor);
  const ids = refs.filter((s) => /^[0-9a-f-]{36}$/i.test(s));
  const { rows } = await tx.query<BusinessNumber>(
    `WITH input_keys AS (
      SELECT k::text k FROM unnest($1::uuid[]) k
    ), receipts AS (
      SELECT c.id,c.key AS lookup FROM app.commands c WHERE c.actor_id=$3 AND c.key IN (SELECT k FROM input_keys)
      UNION ALL
      SELECT s.id,s.submission_id FROM app.result_submissions s WHERE s.actor_id=$3 AND s.submission_id IN (SELECT k FROM input_keys)
    ), hits AS (
      SELECT object.*, object.id locator FROM app.business_numbers object WHERE id=ANY($1::uuid[])
      UNION ALL
      SELECT object.*, CASE WHEN coalesce(s.submission_id,c.key) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN coalesce(s.submission_id,c.key)::uuid ELSE object.id END
      FROM app.business_numbers object
      LEFT JOIN app.commands c ON c.id=object.id AND c.actor_id=$3
      LEFT JOIN app.result_submissions s ON s.id=object.id AND s.actor_id=$3
      WHERE object.reference=ANY($2::text[]) AND NOT object.id=ANY($1::uuid[])
      UNION ALL
      SELECT object.*, r.lookup::uuid FROM (SELECT lookup,min(id::text)::uuid id FROM receipts GROUP BY lookup HAVING count(*)=1) r
      JOIN app.business_numbers object ON object.id=r.id
      WHERE NOT EXISTS(SELECT 1 FROM app.business_numbers conflicting WHERE conflicting.id=r.lookup::uuid)
      UNION ALL
      SELECT object.*, t.request_id FROM app.business_request_numbers t
      JOIN app.business_numbers object ON object.id=t.first_event
      WHERE t.owner_id=$3 AND t.request_id=ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM app.business_numbers existing WHERE existing.id=t.request_id)
        AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.lookup=t.request_id::text)
    ), accessible AS MATERIALIZED (
      SELECT p.id FROM app.projects p
      WHERE $5 AND p.active AND ($4 OR EXISTS(SELECT 1 FROM app.project_members m WHERE m.project_id=p.id AND m.user_id=$3 AND m.active))
    )
    SELECT b.locator id,b.code,b.reference FROM hits b
    WHERE ($11::uuid IS NULL OR b.project_id=$11) AND (b.project_id IS NULL OR b.project_id IN (SELECT id FROM accessible))
    AND CASE
      WHEN b.category IN ('CHAT','MSG','MEM','TASK','NOTE','KEY') THEN $6 AND b.owner_id=$3
       AND (b.category<>'CHAT' OR EXISTS (SELECT 1 FROM app.ai_conversations c WHERE c.id=b.id AND c.owner_id=$3 AND c.deleted_at IS NULL))
       AND (b.category<>'MSG' OR EXISTS (SELECT 1 FROM app.ai_messages m JOIN app.ai_conversations c ON c.id=m.conversation_id WHERE m.id=b.id AND c.owner_id=$3 AND c.deleted_at IS NULL AND m.deleted_at IS NULL))
      WHEN b.category='ACT' THEN b.owner_id=$3 AND EXISTS (SELECT 1 FROM app.business_confirmations c WHERE c.id=b.id AND c.key_id IS NOT DISTINCT FROM $9::uuid)
      WHEN b.owner_id IS NOT NULL THEN b.owner_id=$3 AND ($6 OR b.category IN ('SUB','BATCH'))
      WHEN b.category='USR' THEN b.id=$3 OR ($7 AND ($4 OR EXISTS(
        SELECT 1 FROM app.project_members m WHERE m.user_id=b.id AND m.active AND m.project_id IN (SELECT id FROM accessible))))
      WHEN b.category IN ('ENV','PUR','ACC','AUTH','BIND') THEN $8
      WHEN b.category='DB' THEN $10
      WHEN b.project_id IS NOT NULL THEN true
      ELSE $4
    END`,
    [
      ids,
      refs,
      actor.userId,
      admin,
      projects,
      personal,
      web,
      !allowed || allowed.includes('test-configuration.read'),
      actor.keyId ?? null,
      !allowed || allowed.includes('database-connections.metadata.read'),
      onlyProject ?? null,
    ],
  );
  return rows;
}

// Resolve only the text used for reading. Never change signed payloads, file
// bytes, stored markdown, replay arguments or immutable source facts.
export async function readingCopy(
  tx: SqlExecutor,
  actor: ActorContext,
  text: string,
) {
  const readable = readableToolNames(text);
  const ids = [
    ...new Set(
      (readable.match(platformIdentifier) ?? []).map(normalizedIdentifier),
    ),
  ];
  const map = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 2000) {
    for (const row of await visibleBusinessNumbers(
      tx,
      actor,
      ids.slice(i, i + 2000),
    ))
      map.set(row.id, row.reference);
  }
  return readable.replace(
    platformIdentifier,
    (token) => map.get(normalizedIdentifier(token)) ?? '[标识已隐藏]',
  );
}
