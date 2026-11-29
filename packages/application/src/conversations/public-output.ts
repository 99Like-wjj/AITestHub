import {
  applyAiPresentationEvent,
  emptyAiTaskPresentation,
  type AiTaskPresentation,
} from '../../../contracts/src/ai-presentation.js';
import type { SqlExecutor } from '../../../persistence/src/database.js';

type AttemptBoundary = {
  id: string;
  state: string;
  visibleText: string;
  prefixLength: number | null;
};

function discarded(state: string) {
  return state === 'failed' || state === 'retryWait' || state === 'cancelled';
}

function incomplete(status: string | null) {
  return (
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'interrupted' ||
    status === 'unknown'
  );
}

export function publicAssistantOutput(
  raw: AiTaskPresentation,
  status: string | null,
  content: string,
  attempts: readonly AttemptBoundary[],
) {
  const invalid = new Set(
    attempts.filter((attempt) => discarded(attempt.state)).map(({ id }) => id),
  );
  const segments = raw.segments.map((segment) => {
    if (
      segment.state === 'interrupted' ||
      segment.state === 'cancelled' ||
      (incomplete(status) && segment.state === 'streaming') ||
      invalid.has(segment.id)
    ) {
      invalid.add(segment.id);
      return { ...segment, text: '' };
    }
    return segment;
  });
  const presentation = {
    ...raw,
    segments,
    summaries: raw.summaries.filter(({ segmentId }) => !invalid.has(segmentId)),
  };
  if (segments.length) {
    return {
      presentation,
      content: segments
        .filter((segment) => segment.phase !== 'commentary' && segment.text)
        .map((segment) => segment.text)
        .join('\n\n'),
    };
  }
  if (!incomplete(status)) return { presentation, content };

  const last = attempts.at(-1);
  const basis = last?.prefixLength ?? null;
  const prefixMatches =
    last &&
    discarded(last.state) &&
    basis !== null &&
    basis <= content.length &&
    (content.length === basis ||
      (last.visibleText && content.slice(basis) === last.visibleText));
  return {
    presentation,
    content: prefixMatches ? content.slice(0, basis) : '',
  };
}

type MessageOutput = {
  id: string;
  role: string;
  task_id: string | null;
  task_state: string | null;
  content: string;
};

export async function readPublicAssistantBodies(
  tx: SqlExecutor,
  messages: readonly MessageOutput[],
) {
  const targets = messages.filter(
    ({ role, task_id }) => role === 'assistant' && task_id !== null,
  );
  const ids = [
    ...new Set(targets.flatMap(({ task_id }) => (task_id ? [task_id] : []))),
  ];
  const projected = new Map<string, string>();
  if (!ids.length) return projected;
  const events = await tx.query<{
    task_id: string;
    sequence: string;
    event_type: string;
    payload: unknown;
    created_at: Date;
  }>(
    `SELECT task_id,sequence::text,event_type,payload,created_at FROM app.ai_task_events
       WHERE task_id=ANY($1::uuid[]) AND event_type IN
       ('ai.segment.started','ai.segment','ai.text','task.finished','task.interrupted')
       ORDER BY task_id,sequence`,
    [ids],
  );
  const presentations = new Map<string, AiTaskPresentation>();
  for (const event of events.rows) {
    presentations.set(
      event.task_id,
      applyAiPresentationEvent(
        presentations.get(event.task_id) ?? emptyAiTaskPresentation(),
        {
          sequence: event.sequence,
          type: event.event_type,
          payload: event.payload,
          createdAt: event.created_at.toISOString(),
        },
      ),
    );
  }
  const attempts = await tx.query<{
    task_id: string;
    id: string;
    state: string;
    visible_text: string;
    prefix_length: number | null;
  }>(
    `SELECT task_id,id,state,CASE WHEN content_redacted_at IS NULL THEN visible_text ELSE '' END visible_text,prefix_length
       FROM app.ai_model_attempts WHERE task_id=ANY($1::uuid[]) ORDER BY task_id,ordinal,attempt_no,id`,
    [ids],
  );
  const grouped = new Map<string, AttemptBoundary[]>();
  for (const row of attempts.rows) {
    const list = grouped.get(row.task_id) ?? [];
    list.push({
      id: row.id,
      state: row.state,
      visibleText: row.visible_text,
      prefixLength: row.prefix_length,
    });
    grouped.set(row.task_id, list);
  }
  for (const message of targets) {
    const taskId = message.task_id!;
    projected.set(
      message.id,
      publicAssistantOutput(
        presentations.get(taskId) ?? emptyAiTaskPresentation(),
        message.task_state,
        message.content,
        grouped.get(taskId) ?? [],
      ).content,
    );
  }
  return projected;
}
