import { z } from 'zod';
import { idSchema, timestampSchema } from '../../../contracts/src/base.js';
import type { conversationSidebarPageQuerySchema } from '../../../contracts/src/conversations.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';
import { DomainError } from '../errors.js';
import {
  conversationDto,
  conversationRequirementTitleSql,
  type ConversationRow,
} from './common.js';
import { conversationFirstUserTitleSql } from './title.js';

type PageQuery = z.infer<typeof conversationSidebarPageQuerySchema>;

const visibleParent = `EXISTS (
  SELECT 1 FROM app.ai_requirement_groups g
  JOIN app.requirement_participants rp ON rp.requirement_id=g.requirement_id AND rp.user_id=g.owner_id AND rp.active
  WHERE g.owner_id=$1 AND g.project_id=c.project_id AND g.requirement_id=c.requirement_id
    AND NOT g.hidden AND g.archived_at IS NULL
)`;
// Suppress only empty legacy placeholders, without rewriting their history.
// Use the same predicate before ordering, counting and pagination.
export const hasConversationHistory = `(
  c.alias IS NOT NULL OR c.default_title NOT IN ('新聊天','新对话') OR c.pinned_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM app.ai_messages h WHERE h.conversation_id=c.id AND h.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM app.ai_tasks h WHERE h.conversation_id=c.id)
  OR EXISTS (SELECT 1 FROM app.ai_workspace_drafts h WHERE h.owner_id=c.owner_id AND h.conversation_id=c.id)
  OR EXISTS (SELECT 1 FROM app.resource_references h WHERE h.reference_type='conversation' AND h.reference_id=c.id)
  OR EXISTS (SELECT 1 FROM app.agent_workspace_entries h WHERE h.conversation_id=c.id AND h.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM app.agent_schedules h WHERE h.conversation_id=c.id)
  OR EXISTS (SELECT 1 FROM app.agent_schedule_occurrences h WHERE h.conversation_id=c.id)
)`;
const unarchived = `c.owner_id=$1 AND ${hasConversationHistory} AND c.deleted_at IS NULL AND c.archived_at IS NULL
  AND (c.project_id=$2 OR c.project_id IS NULL)`;
const personal = 'c.project_id IS NULL AND c.requirement_id IS NULL';
const taskJoin = `LEFT JOIN app.ai_tasks t ON t.conversation_id=c.id AND t.owner_id=$1
  AND t.state IN ('accepted','running','cancelling')`;
const projection = `c.*,${conversationRequirementTitleSql},${conversationFirstUserTitleSql},t.state active_task_status,
  (c.requirement_id IS NOT NULL AND c.pinned_at IS NOT NULL AND NOT ${visibleParent}) parent_hidden`;
const cursorSchema = z.strictObject({
  id: idSchema,
  sortAt: timestampSchema,
  updatedAt: timestampSchema,
});

interface EntryRow extends ConversationRow {
  parent_hidden: boolean;
}
interface PageRow extends EntryRow {
  sort_at: string;
  updated_at_cursor: string;
}

function entry(row: EntryRow) {
  return { ...conversationDto(row), parentHidden: row.parent_hidden };
}

function parseCursor(raw: string | undefined) {
  if (!raw) return null;
  try {
    return cursorSchema.parse(
      JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')),
    );
  } catch {
    throw new DomainError('VALIDATION_ERROR', '会话分页位置无效。', 400);
  }
}

export async function readSidebarFocus(
  tx: SqlExecutor,
  actor: ActorContext,
  projectId?: string,
  focusId?: string,
) {
  const rows = await tx.query<EntryRow>(
    `SELECT ${projection} FROM app.ai_conversations c ${taskJoin}
     WHERE ${unarchived} AND (c.id=$3 OR t.id IS NOT NULL)
       AND (c.pinned_at IS NOT NULL OR (${personal}) OR ${visibleParent})
     ORDER BY c.pinned_at DESC NULLS LAST,c.updated_at DESC,c.id`,
    [actor.userId, projectId ?? null, focusId ?? null],
  );
  return rows.rows.map(entry);
}

export async function readSidebarPage(
  tx: SqlExecutor,
  actor: ActorContext,
  query: PageQuery,
) {
  const cursor = parseCursor(query.cursor);
  const pinned = query.section === 'pinned';
  const scope = pinned
    ? 'c.pinned_at IS NOT NULL'
    : `c.pinned_at IS NULL AND ${query.section === 'recent' ? personal : `(c.requirement_id=$3 AND ${visibleParent})`}`;
  const sort = pinned ? 'c.pinned_at' : 'c.updated_at';
  const exactTime = (column: string) =>
    `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const { rows } = await tx.query<PageRow>(
    `SELECT ${projection},${exactTime(sort)} sort_at,${exactTime('c.updated_at')} updated_at_cursor
     FROM app.ai_conversations c ${taskJoin}
     WHERE ${unarchived} AND (${scope}) AND ($3::uuid IS NULL OR c.requirement_id=$3)
       AND ($4::timestamptz IS NULL OR ${sort}<$4 OR (${sort}=$4 AND (c.updated_at<$5 OR (c.updated_at=$5 AND c.id>$6))))
     ORDER BY ${sort} DESC,c.updated_at DESC,c.id LIMIT $7`,
    [
      actor.userId,
      query.projectId ?? null,
      query.requirementId ?? null,
      cursor?.sortAt ?? null,
      cursor?.updatedAt ?? null,
      cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  const last = rows[query.limit - 1];
  return {
    conversations: rows.slice(0, query.limit).map(entry),
    nextCursor:
      rows.length > query.limit && last
        ? Buffer.from(
            JSON.stringify({
              id: last.id,
              sortAt: last.sort_at,
              updatedAt: last.updated_at_cursor,
            }),
          ).toString('base64url')
        : null,
  };
}
