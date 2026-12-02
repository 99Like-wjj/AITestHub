import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import {
  uiLibraryDirectorySchema,
  uiLibraryPageSchema,
  type UiLibraryPage,
} from '../../../packages/contracts/src/ui-library';
import { api, describeError } from './api';

export function useUiLibraryPage(
  projectId: string,
  query: URLSearchParams,
  enabled: boolean,
  revision: number,
) {
  const params = query.toString();
  const key = JSON.stringify([projectId, params, revision]);
  const [result, setResult] = useState<{
    key: string;
    data?: UiLibraryPage;
    error?: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setResult(undefined);
    void api(
      '/projects/' + projectId + '/assets/ui-library/page?' + params,
      { signal: controller.signal },
      uiLibraryPageSchema,
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setResult({ key, error: describeError(err) });
      });
    return () => controller.abort();
  }, [projectId, params, key, enabled]);
  return enabled && result?.key === key ? result : undefined;
}
export type UiDirectoryEntry = z.infer<
  typeof uiLibraryDirectorySchema
>['entries'][number];
const emptyEntries: UiDirectoryEntry[] = [];
export function useUiLibraryDirectory(
  projectId: string,
  selected: string | undefined,
  scene: string | undefined,
  version: string | undefined,
  archived: boolean,
  search: string,
  revision: number,
  enabled: boolean,
) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const request = useMemo(() => {
    const requirements = new Set<string>(),
      scenes = new Set<string>();
    for (const key of expanded) {
      const [type, id] = key.split(':');
      if (!id) continue;
      if (type === 'requirement' || type === 'module') requirements.add(id);
      if (type === 'scenario') scenes.add(id);
    }
    if (selected) requirements.add(selected);
    if (scene) scenes.add(scene);
    return {
      requirements: [...requirements],
      scenes: [...scenes],
      requirementVersionId: version,
      includeArchivedRequirements: archived,
      search: search.trim(),
    };
  }, [expanded, selected, scene, version, archived, search]);
  const viewKey = JSON.stringify([projectId, version, archived, search]);
  const [data, setData] = useState<{
    key: string;
    entries: UiDirectoryEntry[];
    error?: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void api(
      '/projects/' + projectId + '/assets/ui-library/directory',
      {
        method: 'POST',
        body: request,
        readOnly: true,
        signal: controller.signal,
      },
      uiLibraryDirectorySchema,
    )
      .then((value) => {
        if (!controller.signal.aborted)
          setData({ key: viewKey, entries: value.entries });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setData({ key: viewKey, entries: [], error: describeError(err) });
      });
    return () => controller.abort();
  }, [projectId, request, viewKey, revision, enabled]);
  return {
    entries: data?.key === viewKey ? data.entries : emptyEntries,
    error: data?.key === viewKey ? data.error : undefined,
    setExpanded,
  };
}
