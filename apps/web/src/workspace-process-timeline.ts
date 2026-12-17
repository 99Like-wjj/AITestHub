import type {
  AiTaskEvent,
  AiTaskStatus,
} from '../../../packages/contracts/src/conversations';
import { taskGuidanceEntries, type TaskGuidanceEntry } from './task-guidance';
type ToolEvent = Extract<AiTaskEvent, { type: 'ai.tool' }>['payload'];
type ToolState = ToolEvent['state'];
type ToolFailure = NonNullable<ToolEvent['failure']>;
export interface WorkspaceToolRow {
  id: string;
  name: string;
  state: ToolState;
  failure: ToolFailure | null;
  unknownEffect: boolean;
  confirmationId: string | null;
  startedAt: string;
  updatedAt: string;
  external: boolean;
  externalInvocationId?: string | undefined;
  sequence: string;
  operation?: string | undefined;
  sources: NonNullable<ToolEvent['knowledgeSources']>;
  sourceCount: number;
}

/** A tool response is a transport fact, not a claim that its business operation succeeded. */
export function aggregateWorkspaceTools(
  events: AiTaskEvent[],
): WorkspaceToolRow[] {
  const rows = new Map<string, WorkspaceToolRow>();
  for (const event of events) {
    if (event.type !== 'ai.tool') continue;
    const payload = event.payload;
    const previous = rows.get(payload.invocationId);
    const knowledgeSources = payload.sourceRefs?.filter(
      (source) => source.kind === 'knowledge',
    );
    rows.set(payload.invocationId, {
      id: payload.invocationId,
      name: payload.name,
      state: payload.state,
      failure: payload.failure ?? null,
      unknownEffect: payload.unknownEffect === true,
      confirmationId:
        payload.confirmationId ?? previous?.confirmationId ?? null,
      startedAt: previous?.startedAt ?? event.createdAt,
      updatedAt: event.createdAt,
      externalInvocationId:
        payload.externalInvocationId ?? previous?.externalInvocationId,
      external:
        payload.name.startsWith('ext_') ||
        payload.externalInvocationId !== undefined ||
        payload.sourceRefs?.some(
          (source) => source.kind === 'externalMcpInvocation',
        ) === true ||
        previous?.external === true,
      sequence: previous?.sequence ?? event.sequence,
      operation: payload.operation ?? previous?.operation,
      sources: payload.knowledgeSources ?? previous?.sources ?? [],
      sourceCount:
        payload.knowledgeSources?.length ??
        knowledgeSources?.length ??
        previous?.sourceCount ??
        0,
    });
  }
  return [...rows.values()];
}

type Presentation = NonNullable<AiTaskStatus['task']['presentation']>;
type Progress = Extract<AiTaskEvent, { type: 'ai.progress' }>['payload'];
type Row = { key: string; sequence: string | null } & (
  | { kind: 'commentary' | 'summary'; text: string }
  | { kind: 'progress'; progress: Progress }
  | { kind: 'tool'; tool: WorkspaceToolRow }
  | { kind: 'guidance'; entry: TaskGuidanceEntry }
  | { kind: 'tool-recovery'; mode: 'correction' | 'summary' }
);

export function workspaceProcessTimeline(
  presentation: Presentation | undefined,
  events: AiTaskEvent[],
  tools: WorkspaceToolRow[],
): Row[] {
  const rows: Row[] = [];
  const firstByCall = new Map(tools.map((tool) => [tool.id, tool]));
  const guidanceCalls = new Set<string>();
  let plan: Extract<Row, { kind: 'progress' }> | undefined;
  for (const event of events) {
    if (event.type === 'ai.progress') {
      if (plan) plan.progress = event.payload;
      else {
        plan = {
          key: event.sequence,
          sequence: event.sequence,
          kind: 'progress',
          progress: event.payload,
        };
        rows.push(plan);
      }
    } else if (event.type === 'ai.toolSelection' && event.payload.recovery) {
      rows.push({
        key: event.sequence,
        sequence: event.sequence,
        kind: 'tool-recovery',
        mode: event.payload.recovery,
      });
    } else if (event.type === 'ai.guidance.loaded') {
      const entry = taskGuidanceEntries(event)[0];
      if (!entry) continue;
      const id = event.payload.invocationId;
      if (id) guidanceCalls.add(id);
      const call = id ? firstByCall.get(id) : undefined;
      rows.push({
        key: id ?? event.sequence,
        sequence: call?.sequence ?? event.sequence,
        kind: 'guidance',
        entry,
      });
    }
  }
  for (const segment of presentation?.segments ?? []) {
    if (
      segment.phase === 'commentary' &&
      (segment.state === 'completed' || segment.state === 'streaming') &&
      segment.text
    )
      rows.push({
        kind: 'commentary',
        key: segment.id,
        sequence: segment.firstTextSequence ?? null,
        text: segment.text,
      });
  }
  for (const summary of presentation?.summaries ?? []) {
    if (summary.text)
      rows.push({
        kind: 'summary',
        key: summary.id,
        sequence: summary.firstSequence ?? null,
        text: summary.text,
      });
  }
  for (const tool of tools) {
    if (!guidanceCalls.has(tool.id))
      rows.push({ kind: 'tool', key: tool.id, sequence: tool.sequence, tool });
  }
  // Records without an anchor are historical fragments. Keep them visible without inventing a step.
  return rows.sort((a, b) =>
    a.sequence === b.sequence
      ? 0
      : a.sequence === null
        ? 1
        : b.sequence === null
          ? -1
          : BigInt(a.sequence) < BigInt(b.sequence)
            ? -1
            : 1,
  );
}
