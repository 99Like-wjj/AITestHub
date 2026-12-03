import { useEffect, useRef, useState } from 'react';
import {
  conversationSidebarPageSchema,
  type ConversationSidebar,
  type ConversationSidebarPage,
} from '../../../packages/contracts/src/conversations';
import { api, describeError } from './api';

export type SidebarSection = 'pinned' | 'recent' | `requirement:${string}`;
export type SidebarItems = ConversationSidebarPage['conversations'];
export interface SidebarWindow extends ConversationSidebarPage {
  loadingMore?: boolean;
  error?: string;
}

const pageSize = 20;
const requirementPrefix = 'requirement:';
export const requirementSection = (id: string): SidebarSection =>
  `requirement:${id}`;

function matchesSection(item: SidebarItems[number], section: SidebarSection) {
  if (item.pinnedAt) return section === 'pinned';
  if (!item.projectId && !item.requirementId) return section === 'recent';
  return Boolean(
    item.requirementId && requirementSection(item.requirementId) === section,
  );
}

function createScope(projectId: string | null) {
  return {
    projectId,
    windows: new Map<SidebarSection, SidebarWindow>(),
    reads: new Map<
      SidebarSection,
      { controller: AbortController; append: boolean }
    >(),
  };
}

export function useWorkspaceSidebarPages(
  projectId: string | null,
  sidebar: ConversationSidebar | null,
) {
  const scope = useRef(createScope(projectId));
  const [, setRevision] = useState(0);

  useEffect(() => {
    const context = createScope(projectId);
    scope.current = context;
    return () => {
      for (const request of context.reads.values()) request.controller.abort();
    };
  }, [projectId]);

  async function read(section: SidebarSection, append: boolean) {
    const context = scope.current;
    const previous = context.windows.get(section);
    if (context.projectId !== projectId) return;
    if (append && !previous?.nextCursor) return;
    const running = context.reads.get(section);
    if (running) {
      if (!append || running.append) return;
      running.controller.abort();
    }

    const request = new AbortController();
    context.reads.set(section, { controller: request, append });
    if (append && previous) {
      context.windows.set(section, { ...previous, loadingMore: true });
      setRevision((value) => value + 1);
    }

    const stillCurrent = () =>
      scope.current === context && !request.signal.aborted;
    const query = new URLSearchParams();
    if (context.projectId) query.set('projectId', context.projectId);
    if (section.startsWith(requirementPrefix)) {
      query.set('section', 'requirement');
      query.set('requirementId', section.slice(requirementPrefix.length));
    } else query.set('section', section);

    const rows = append ? [...(previous?.conversations ?? [])] : [];
    const seen = new Set(rows.map(({ id }) => id));
    let remaining = append
      ? pageSize
      : Math.max(pageSize, previous?.conversations.length ?? 0);
    let cursor = append ? (previous?.nextCursor ?? null) : null;
    try {
      while (remaining > 0) {
        const limit = Math.min(100, remaining);
        if (cursor) query.set('cursor', cursor);
        query.set('limit', String(limit));
        const result = await api(
          `/me/conversations/sidebar/page?${query}`,
          { signal: request.signal },
          conversationSidebarPageSchema,
        );
        if (!stillCurrent()) return;
        for (const item of result.conversations) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          rows.push(item);
        }
        cursor = result.nextCursor;
        remaining -= limit;
        if (!cursor) break;
      }
      context.windows.set(section, { conversations: rows, nextCursor: cursor });
    } catch (error) {
      if (!stillCurrent()) return;
      context.windows.set(section, {
        conversations: previous?.conversations ?? [],
        nextCursor: previous?.nextCursor ?? null,
        error: describeError(error),
      });
    } finally {
      if (context.reads.get(section)?.controller === request)
        context.reads.delete(section);
      if (stillCurrent()) setRevision((value) => value + 1);
    }
  }

  useEffect(() => {
    if (!sidebar || sidebar.projectId !== projectId) return;
    void read('pinned', false);
    void read('recent', false);
    for (const group of sidebar.groups) {
      const section = requirementSection(group.requirementId);
      if (group.expanded && group.conversationCount) void read(section, false);
    }
  }, [projectId, sidebar]);

  function windowFor(section: SidebarSection) {
    if (
      scope.current.projectId !== projectId ||
      sidebar?.projectId !== projectId
    )
      return undefined;
    return scope.current.windows.get(section);
  }

  function itemsFor(
    section: SidebarSection,
    focusedOnly = false,
  ): SidebarItems {
    const focused =
      sidebar?.projectId === projectId
        ? sidebar.focused.filter((item) => matchesSection(item, section))
        : [];
    if (focusedOnly) return focused;
    const fetched = windowFor(section)?.conversations ?? [];
    const focusedById = new Map(
      sidebar?.focused.map((item) => [item.id, item]),
    );
    const visibleIds = new Set(fetched.map((item) => item.id));
    return [
      ...focused.filter((item) => !visibleIds.has(item.id)),
      ...fetched.flatMap((item) => {
        const current = focusedById.get(item.id) ?? item;
        return matchesSection(current, section) ? [current] : [];
      }),
    ];
  }

  return {
    itemsFor,
    windowFor,
    loadMore: (section: SidebarSection) => read(section, true),
    refresh: (section: SidebarSection) => read(section, false),
  };
}

export type WorkspaceSidebarPages = ReturnType<typeof useWorkspaceSidebarPages>;
