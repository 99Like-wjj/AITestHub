import { businessNumber, routeLocation } from './business-numbers';
import { queryPageSizeSchema } from '../../../packages/contracts/src/query-pagination';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Dropdown, Empty, Skeleton, Tooltip } from 'antd';
import { ExplorerTree, type ExplorerNode } from './explorer-tree';
import { uiLibraryContextSchema } from '../../../packages/contracts/src/ui-library';
import {
  useUiLibraryPage,
  useUiLibraryDirectory,
  type UiDirectoryEntry,
} from './use-ui-library';
import { groupDirectory } from './asset-directory';
import {
  EllipsisOutlined,
  ImportOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  assetDetailSchema,
  assetListSchema,
  assetNavigationSchema,
} from '../../../packages/contracts/src/assets';
import type { Asset } from '../../../packages/contracts/src/assets';
import { api, describeError } from './api';
import { AssetEditor } from './asset-editor';
import type { AssetEditorTarget } from './asset-editor';
import { reviewLabels } from './semantic-status';
import type { CaseScope } from './requirements';
import type { Project } from './types';
import { RequirementDirectory } from './requirement-directory';
import { PageHeading } from './page-heading';
import { UiCaseWorkbench } from './ui-case-workbench';
import { StandaloneWorkbenchHeader } from './standalone-workbench-header';
import { openUiScenarioDraft } from './ui-scenario-draft';
import { UiCaseImportDialog } from './ui-case-import-dialog';
import { UiAssetRemoval } from './ui-asset-removal';
import { UiCoverageCheck } from './ui-coverage-check';
import { UiCaseLibraryPane } from './ui-case-library-pane';
import { canEditProjectAssets } from './project-access';
import type { CoverageCheckpoint } from '../../../packages/contracts/src/coverage-checkpoints';

import { AssetDirectoryEditor } from './asset-directory-editor';
import {
  ModuleActionMenu,
  SceneActionMenu,
  type SceneAction,
} from './ui-case-actions';
import './night-assets.css';

type Navigation = z.infer<typeof assetNavigationSchema>;
type DirectoryEntry = UiDirectoryEntry;
const libraryOriginSchema = z.object({
  token: z.uuid(),
  hash: z.string().regex(/^#cases(?:\?|$)/),
  y: z.number().finite().nonnegative(),
  directorySearch: z.string(),
});
function libraryOrigin(key: string) {
  try {
    return libraryOriginSchema.safeParse(
      JSON.parse(sessionStorage.getItem(key) ?? 'null'),
    ).data;
  } catch {
    return undefined;
  }
}
function readListQuery() {
  const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
  const page = Number(query.get('page') ?? 1),
    size = Number(query.get('pageSize'));
  return {
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1000000 ? page : 1,
    size: queryPageSizeSchema.safeParse(size).data ?? 10,
    search: (query.get('search') ?? '').slice(0, 200),
  };
}
function caseWorkbenchRoute() {
  const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
  const view = query.get('view');
  const ids = z
    .object({
      caseId: z.uuid().optional(),
      sceneId: z.uuid().optional(),
      moduleId: z.uuid().optional(),
      revisionId: z.uuid().optional(),
    })
    .safeParse({
      caseId: query.get('caseId') ?? undefined,
      sceneId: query.get('sceneId') ?? undefined,
      moduleId: query.get('moduleId') ?? undefined,
      revisionId: query.get('assetRevisionId') ?? undefined,
    });
  return {
    projectId: z.uuid().safeParse(query.get('projectId')).data,
    requirementId: z.uuid().safeParse(query.get('requirementId')).data,
    mode: view === 'workbench' ? view : null,
    archived: query.get('archived') === '1',
    snapshot: query.get('basis') === 'snapshot',
    caseId: ids.success ? ids.data.caseId : undefined,
    sceneId: ids.success ? ids.data.sceneId : undefined,
    moduleId: ids.success ? ids.data.moduleId : undefined,
    revisionId: ids.success ? ids.data.revisionId : undefined,
    invalid: !ids.success,
  };
}
function reviewFromUrl() {
  const value = new URLSearchParams(routeLocation.hash.split('?')[1]).get(
    'review',
  );
  return value && ['unapproved', ...Object.keys(reviewLabels)].includes(value)
    ? value
    : 'all';
}
export function AssetsPage({
  project,
  userId,
  scope: linkedScope,
}: {
  project: Project;
  userId: string;
  scope: CaseScope | null;
}) {
  const { message } = App.useApp();
  const [coverage, setCoverage] = useState(false);
  const [caseRoute, setCaseRoute] = useState(caseWorkbenchRoute);
  const [importScope, setImportScope] = useState<CaseScope | null>(null);
  const [groupTarget, setGroupTarget] = useState<{
    scope: CaseScope;
    moduleId?: string;
  }>();
  const directoryAction = useRef<AbortController | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Asset | null>(null);
  const recentCase = useRef(new Map<string, string>());
  const readerWorkspace = caseRoute.mode === 'workbench';
  const kind = 'UI';
  const [navigation, setNavigation] = useState<Navigation>({
    requirements: [],
  });
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [search, setSearch] = useState(() => readListQuery().search);
  const [listPage, setListPage] = useState(() => readListQuery().page);
  const [pageSize, setPageSize] = useState<number>(() => readListQuery().size);
  const [revision, refreshQueries] = useState(0);
  const [basisVersions, setBasisVersions] = useState<
    { id: string; versionNo: number }[]
  >([]);
  const returnKey = 'ui-library-return:' + userId + ':' + project.id;
  const restoreY = useRef<number | null>(null);
  const [directorySearch, setDirectorySearch] = useState('');
  const [reviewFilter, setReviewFilter] = useState<string>(reviewFromUrl);
  const [includeArchivedRequirements, setIncludeArchivedRequirements] =
    useState(() => caseWorkbenchRoute().archived);
  const [editor, setEditor] = useState<AssetEditorTarget | null>(null);
  const loadEpoch = useRef(0);
  const browseContext = useRef<string | null>(null);
  const tester = project.roles.includes('tester');
  const canDraft = canEditProjectAssets(project);
  const requirementId =
    caseRoute.projectId === project.id ? caseRoute.requirementId : undefined;
  const selectedRequirement = navigation.requirements.find(
    (requirement) => requirement.id === requirementId,
  );
  const currentVersion = selectedRequirement?.versions.find(
    (version) => version.id === selectedRequirement.currentVersionId,
  );
  const pinnedVersion =
    linkedScope?.requirementId === requirementId && caseRoute.snapshot
      ? linkedScope
      : null;
  const currentScope =
    project && selectedRequirement && currentVersion
      ? ({
          projectId: project.id,
          requirementId: selectedRequirement.id,
          requirementVersionId: currentVersion.id,
          title: selectedRequirement.title,
          versionNo: currentVersion.versionNo,
          kind,
        } as const)
      : null;
  const scope = pinnedVersion ?? currentScope;
  const immersive = Boolean(requirementId) && readerWorkspace;
  const sceneId = readerWorkspace ? undefined : caseRoute.sceneId;
  const moduleId = readerWorkspace ? undefined : caseRoute.moduleId;
  const directoryQuery = useUiLibraryDirectory(
    project.id,
    requirementId,
    sceneId,
    pinnedVersion?.requirementVersionId,
    includeArchivedRequirements,
    directorySearch,
    revision,
    !readerWorkspace,
  );
  const directory = useMemo(() => {
    const rows = directoryQuery.entries;
    const byId = new Map(rows.map((row) => [row.id, row]));
    const scenes = new Map<string, DirectoryEntry[]>();
    const cases = new Map<string, DirectoryEntry[]>();
    for (const row of rows) {
      if (
        pinnedVersion?.requirementId === row.requirementId &&
        pinnedVersion.requirementVersionId !== row.requirementVersionId
      )
        continue;
      const groups = row.targetType === 'scenario' ? scenes : cases;
      const key =
        row.targetType === 'scenario' ? row.requirementId : row.parentId;
      if (!key) continue;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    return { byId, scenes, cases };
  }, [
    directoryQuery.entries,
    pinnedVersion?.requirementId,
    pinnedVersion?.requirementVersionId,
  ]);
  const writableScope = !caseRoute.snapshot && !selectedRequirement?.archived;
  const canWrite = canDraft && writableScope;
  const canReview = tester && writableScope;
  const scopeExists =
    requirementId === undefined ||
    Boolean(
      selectedRequirement?.versions.some(
        (version) => version.id === scope?.requirementVersionId,
      ),
    );
  const scenarios = assets.filter(
    (asset) =>
      asset.targetType === 'scenario' &&
      (!sceneId || asset.id === sceneId) &&
      (!moduleId || asset.module?.id === moduleId),
  );
  const scopeScenarios = assets.filter(
    (asset) => asset.targetType === 'scenario' && !asset.removedAt,
  );
  const pageQuery = new URLSearchParams({
    page: String(listPage),
    pageSize: String(pageSize),
    search,
    review: reviewFilter,
    includeArchivedRequirements: String(includeArchivedRequirements),
  });
  if (requirementId) pageQuery.set('requirementId', requirementId);
  if (pinnedVersion)
    pageQuery.set('requirementVersionId', pinnedVersion.requirementVersionId);
  if (sceneId) pageQuery.set('sceneId', sceneId);
  if (moduleId) pageQuery.set('moduleId', moduleId);
  const pageResult = useUiLibraryPage(
    project.id,
    pageQuery,
    !readerWorkspace && !loading,
    revision,
  );
  function updateList(
    page: number,
    size: number,
    text = search,
    stage = reviewFilter,
  ) {
    setListPage(page);
    setPageSize(size);
    setSearch(text);
    setReviewFilter(stage);
    const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
    for (const [key, val] of Object.entries({
      page: page === 1 ? '' : String(page),
      pageSize: size === 10 ? '' : String(size),
      search: text,
      review: stage === 'all' ? '' : stage,
    }))
      if (val) query.set(key, val);
      else query.delete(key);
    routeLocation.replaceState(
      history.state,
      '',
      '#cases' + (query.size ? '?' + query : ''),
    );
  }
  useLayoutEffect(() => {
    if (loading || !pageResult?.data || readerWorkspace) return;
    if (pageResult.data.page !== listPage) {
      updateList(pageResult.data.page, pageSize);
      return;
    }
    if (restoreY.current !== null) {
      const y = restoreY.current;
      restoreY.current = null;
      window.scrollTo(0, y);
    }
  }, [loading, pageResult, listPage, pageSize, readerWorkspace]);
  async function load(signal?: AbortSignal) {
    const epoch = ++loadEpoch.current;
    setLoading(true);
    try {
      const query = new URLSearchParams({
        kind,
        includeArchivedRequirements: String(includeArchivedRequirements),
      });
      if (pinnedVersion)
        query.set('requirementVersionId', pinnedVersion.requirementVersionId);
      else if (requirementId) query.set('requirementId', requirementId);
      const full = readerWorkspace || coverage;
      const [map, data, context] = await Promise.all([
        api(
          `/projects/${project.id}/assets/navigation?kind=${kind}&includeArchivedRequirements=${includeArchivedRequirements}`,
          signal ? { signal } : {},
          assetNavigationSchema,
        ),
        full && requirementId
          ? api(
              `/projects/${project.id}/assets/workbench?${query}`,
              signal ? { signal } : {},
              assetListSchema,
            )
          : undefined,
        !full && requirementId
          ? api(
              `/projects/${project.id}/assets/ui-library/context?${new URLSearchParams({ requirementId, includeArchivedRequirements: String(includeArchivedRequirements), ...(pinnedVersion ? { requirementVersionId: pinnedVersion.requirementVersionId } : {}) })}`,
              signal ? { signal } : {},
              uiLibraryContextSchema,
            )
          : undefined,
      ]);
      if (!signal?.aborted && epoch === loadEpoch.current) {
        setNavigation(map);
        setAssets(data?.assets ?? context?.scenarios ?? []);
        setBasisVersions(context?.basisVersions ?? []);
        refreshQueries((n) => n + 1);
        setError(undefined);
      }
    } catch (err) {
      if (!signal?.aborted && epoch === loadEpoch.current) {
        setAssets([]);
        setNavigation({ requirements: [] });
        setError(describeError(err));
      }
    } finally {
      if (!signal?.aborted && epoch === loadEpoch.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const context = `${project.id}:${kind}:${requirementId}:${pinnedVersion?.requirementVersionId}`;
    const changedContext = browseContext.current !== context;
    browseContext.current = context;
    setAssets([]);
    if (changedContext) {
      setGroupTarget(undefined);
      setEditor(null);
      const list = readListQuery();
      setSearch(list.search);
      setPageSize(list.size);
      setListPage(list.page);
      setReviewFilter(reviewFromUrl());
    }
    void load(controller.signal);
    return () => {
      controller.abort();
      directoryAction.current?.abort();
    };
  }, [
    project.id,
    kind,
    requirementId,
    pinnedVersion?.requirementVersionId,
    includeArchivedRequirements,
    readerWorkspace,
    coverage,
  ]);
  useEffect(() => {
    const update = () => {
      setReviewFilter(reviewFromUrl());
      const route = caseWorkbenchRoute();
      setCaseRoute(route);
      const list = readListQuery();
      setListPage(list.page);
      setPageSize(list.size);
      setSearch(list.search);
      if (!route.mode) readReturnPosition();

      if (route.archived) setIncludeArchivedRequirements(true);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    if (loading || readerWorkspace) return;
    const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
    const assetId = z.uuid().safeParse(query.get('assetId'));
    if (!assetId.success) return;
    const controller = new AbortController();
    void api(
      `/projects/${project.id}/assets/${assetId.data}`,
      { signal: controller.signal },
      assetDetailSchema,
    )
      .then(({ asset }) => {
        if (controller.signal.aborted) return;
        const next = scopeOf(asset);
        if (!next) return;
        const revision = query.get('assetRevisionId');
        openWorkspace(
          next,
          asset.targetType === 'case' ? asset.id : undefined,
          asset.targetType === 'scenario' ? asset.id : undefined,
        );
        if (asset.targetType === 'case' && revision)
          updateCaseLink(
            (params) => params.set('assetRevisionId', revision),
            true,
          );
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [project.id, loading, readerWorkspace, navigation]);

  function readReturnPosition() {
    const origin = libraryOrigin(returnKey);
    if (
      origin &&
      origin.token === window.history.state?.uiLibraryReturn &&
      origin.hash === routeLocation.hash
    ) {
      restoreY.current = origin.y;
      setDirectorySearch(origin.directorySearch);
    }
  }
  useEffect(() => {
    if (!readerWorkspace) readReturnPosition();
  }, []);
  function openScopedWorkbench() {
    if (!scope) return;
    if (sceneId) {
      openWorkspace(scope, undefined, sceneId);
      return;
    }
    const previous = recentCase.current.get(scope.requirementVersionId);
    const availablePrevious = [...directory.byId.values()].some(
      (row) =>
        row.id === previous &&
        (!moduleId ||
          (row.parentId &&
            directory.byId.get(row.parentId)?.module?.id === moduleId)),
    );
    const firstInModule = moduleId
      ? pageResult?.data?.items
          .map((item) => item.asset)
          .find(
            (row) =>
              row.targetType === 'case' &&
              !row.removedAt &&
              row.module?.id === moduleId,
          )
      : undefined;
    const initialCase = availablePrevious ? previous : firstInModule?.id;
    const initialScene =
      moduleId && !initialCase
        ? scopeScenarios.find((scene) => scene.module?.id === moduleId)?.id
        : undefined;
    openWorkspace(scope, initialCase, initialScene);
  }
  function selectRequirement(id: string) {
    if (id === 'all' || navigation.requirements.some((item) => item.id === id))
      changeScope(id === 'all' ? null : id);
  }
  function changeScope(
    nextRequirementId: string | null,
    selection?: { sceneId?: string; moduleId?: string },
  ) {
    setCoverage(false);
    setListPage(1);
    setSearch('');
    const query = new URLSearchParams({ projectId: project.id });
    if (pageSize !== 10) query.set('pageSize', String(pageSize));
    if (nextRequirementId) query.set('requirementId', nextRequirementId);
    if (selection?.sceneId) query.set('sceneId', selection.sceneId);
    if (selection?.moduleId) query.set('moduleId', selection.moduleId);
    if (reviewFilter !== 'all') query.set('review', reviewFilter);
    if (includeArchivedRequirements) query.set('archived', '1');
    routeLocation.hash = `cases?${query}`;
    setCaseRoute(caseWorkbenchRoute());
  }
  function updateCaseLink(
    change: (query: URLSearchParams) => void,
    replace = false,
  ) {
    const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
    change(query);
    const hash = 'cases' + (query.size ? '?' + query.toString() : '');
    if (replace) routeLocation.replaceState(null, '', '#' + hash);
    else routeLocation.hash = hash;
    setCaseRoute(caseWorkbenchRoute());
  }
  function openWorkspace(next: CaseScope, caseId?: string, sceneId?: string) {
    const origin = !immersive ? crypto.randomUUID() : undefined;
    if (!immersive) {
      routeLocation.replaceState(
        { ...window.history.state, uiLibraryReturn: origin },
        '',
        window.location.href,
      );
      try {
        sessionStorage.setItem(
          returnKey,
          JSON.stringify({
            token: origin,
            hash: routeLocation.hash,
            y: window.scrollY,
            directorySearch,
          }),
        );
      } catch {
        /* Browser storage is optional. */
      }
    }
    updateCaseLink((query) => {
      query.delete('assetId');
      query.delete('assetRevisionId');
      query.delete('caseId');
      query.delete('sceneId');
      query.delete('moduleId');
      query.set('view', 'workbench');
      if (origin) query.set('libraryReturn', origin);
      query.set('projectId', next.projectId);
      query.set('requirementId', next.requirementId);
      if (next.historical) {
        query.set('kind', 'UI');
        query.set('title', next.title);
        query.set('versionId', next.requirementVersionId);
        query.set('versionNo', String(next.versionNo));
        if (next.historical) query.set('basis', 'snapshot');
      } else {
        for (const name of ['kind', 'title', 'versionId', 'versionNo', 'basis'])
          query.delete(name);
      }
      if (includeArchivedRequirements) query.set('archived', '1');
      if (caseId) query.set('caseId', caseId);
      if (sceneId) query.set('sceneId', sceneId);
    });
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  function returnToLibrary() {
    const token = new URLSearchParams(routeLocation.hash.split('?')[1]).get(
      'libraryReturn',
    );
    const origin = libraryOrigin(returnKey);
    if (origin && origin.token === token) {
      routeLocation.hash = origin.hash;
      routeLocation.replaceState(
        { ...history.state, uiLibraryReturn: token },
        '',
        location.href,
      );
      setCaseRoute(caseWorkbenchRoute());
      readReturnPosition();
      return;
    }
    updateCaseLink((query) => {
      for (const name of [
        'view',
        'caseId',
        'sceneId',
        'assetRevisionId',
        'libraryReturn',
      ])
        query.delete(name);
      if (!caseRoute.snapshot) {
        for (const name of ['kind', 'title', 'versionId', 'versionNo', 'basis'])
          query.delete(name);
      }
    });
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  function browseCase(id: string) {
    if (scope) recentCase.current.set(scope.requirementVersionId, id);
    updateCaseLink((query) => {
      query.set('caseId', id);
      query.delete('sceneId');
      query.delete('assetRevisionId');
    }, true);
  }
  function browseScene(id: string) {
    updateCaseLink((query) => {
      query.delete('caseId');
      query.delete('assetRevisionId');
      query.set('sceneId', id);
    }, true);
  }
  function requirementScope(id: string, versionId?: string): CaseScope | null {
    const requirement = navigation.requirements.find((item) => item.id === id);
    const version = requirement?.versions.find(
      (item) => item.id === (versionId ?? requirement.currentVersionId),
    );
    if (!requirement || !version) return null;
    return {
      projectId: project.id,
      requirementId: requirement.id,
      requirementVersionId: version.id,
      title: requirement.title,
      versionNo: version.versionNo,
      kind,
      ...(caseRoute.snapshot && { historical: true }),
    };
  }
  function scopeOf(asset: Asset, exact = false): CaseScope | null {
    const requirement = navigation.requirements.find((item) =>
      item.versions.some(
        (version) => version.id === asset.requirementVersionId,
      ),
    );
    return requirement
      ? requirementScope(
          requirement.id,
          exact || caseRoute.snapshot ? asset.requirementVersionId : undefined,
        )
      : null;
  }
  function openCase(asset: Asset) {
    if (asset.kind !== 'UI' || asset.targetType !== 'case') return;
    const next = scopeOf(asset);
    if (!next) {
      void message.warning('此用例所属需求版本未在当前目录取得。');
      return;
    }
    recentCase.current.set(next.requirementVersionId, asset.id);
    openWorkspace(next, asset.id);
  }
  function selectDirectoryNode(key: string) {
    if (key === 'all') {
      selectRequirement(key);
      return;
    }
    const [type, id, selectedModule] = key.split(':');
    if (!id) return;
    if (type === 'requirement') {
      selectRequirement(id);
    } else if (type === 'module' && selectedModule) {
      changeScope(id, { moduleId: selectedModule });
    } else {
      const row = directory.byId.get(id);
      if (!row) return;
      if (row.targetType === 'scenario') {
        if (caseRoute.snapshot && scope?.requirementId === row.requirementId) {
          updateCaseLink((query) => {
            query.set('sceneId', row.id);
            query.delete('moduleId');
          });
        } else {
          changeScope(row.requirementId, { sceneId: row.id });
        }
      } else {
        const next = requirementScope(
          row.requirementId,
          pinnedVersion?.requirementId === row.requirementId
            ? row.requirementVersionId
            : undefined,
        );
        if (next) openWorkspace(next, row.id);
      }
    }
  }
  async function changed() {
    await load();
  }
  async function saved(asset: Asset) {
    if (editor?.requirementId && editor.requirementId !== requirementId) {
      changeScope(
        editor.requirementId,
        asset.targetType === 'scenario' ? { sceneId: asset.id } : undefined,
      );
    } else {
      if (asset.targetType === 'scenario' && editor) {
        updateCaseLink((query) => {
          query.set('sceneId', asset.id);
          query.delete('moduleId');
        }, true);
      }
      await load();
    }
    if (editor?.checkpoint) setCoverage(true);
  }
  function canEditAsset(asset: Asset) {
    const owner = scopeOf(asset);
    return (
      canWrite &&
      !asset.removedAt &&
      asset.kind === 'UI' &&
      asset.targetType !== 'set' &&
      Boolean(owner) &&
      !navigation.requirements.find((item) => item.id === owner?.requirementId)
        ?.archived
    );
  }
  function createScene(id: string, groupId?: string) {
    const target = requirementScope(id);
    if (
      !target ||
      !canWrite ||
      navigation.requirements.find((item) => item.id === id)?.archived
    )
      return;
    setEditor({
      targetType: 'scenario',
      ...(groupId && { moduleId: groupId }),
      requirementId: target.requirementId,
      requirementVersionId: target.requirementVersionId,
      requirementTitle: target.title,
    });
  }
  function createCase(scene?: Asset, checkpoint?: CoverageCheckpoint) {
    if (!canWrite || (scene && !canEditAsset(scene))) return;
    const target = scene ? scopeOf(scene) : scope;
    if (!target) return;
    const choices = scopeScenarios.filter(
      (item) =>
        scopeOf(item)?.requirementId === target.requirementId &&
        (!checkpoint ||
          item.requirementVersionId === checkpoint.requirementVersionId),
    );
    if (scene && !choices.some((item) => item.id === scene.id))
      choices.push(scene);
    if (!choices.length) {
      if (checkpoint) return;
      createScene(target.requirementId);
      return;
    }
    setEditor({
      targetType: 'case',
      requirementId: target.requirementId,
      requirementVersionId: target.requirementVersionId,
      requirementTitle: target.title,
      scenarios: choices,
      ...((scene?.id || checkpoint?.scenarioId) && {
        scenarioId: scene?.id ?? checkpoint?.scenarioId ?? '',
      }),
      ...(checkpoint && { checkpoint }),
    });
  }
  function edit(asset: Asset) {
    if (asset.targetType === 'set' || !canEditAsset(asset)) return;
    const target = scopeOf(asset);
    if (!target) return;
    setEditor({
      targetType: asset.targetType,
      requirementId: target.requirementId,
      requirementVersionId: target.requirementVersionId,
      requirementTitle: target.title,
      asset,
    });
  }
  function remove(asset: Asset) {
    if (tester && canEditAsset(asset)) setRemoveTarget(asset);
  }
  function generateFor(scene: Asset) {
    if (!canEditAsset(scene)) return;
    const target = scopeOf(scene);
    if (target) openUiScenarioDraft({ scope: target, scene, userId });
  }
  function openGroup(id: string, groupId?: string) {
    const owner = requirementScope(id);
    if (
      !owner ||
      !canWrite ||
      owner.historical ||
      navigation.requirements.find((r) => r.id === id)?.archived
    )
      return;
    setGroupTarget({ scope: owner, ...(groupId && { moduleId: groupId }) });
  }
  function handleScene(scene: Asset, op: SceneAction) {
    if (!canEditAsset(scene)) return;
    if (op === 'edit') edit(scene);
    if (op === 'add') createCase(scene);
    if (op === 'generate') generateFor(scene);
    if (op === 'remove') remove(scene);
  }
  async function fromDirectory(row: DirectoryEntry, op: SceneAction) {
    const scene = scopeScenarios.find((item) => item.id === row.id);
    if (scene) return handleScene(scene, op);
    directoryAction.current?.abort();
    const request = new AbortController();
    directoryAction.current = request;
    const href = routeLocation.hash;
    try {
      const { asset } = await api(
        '/projects/' + project.id + '/assets/' + row.id,
        { signal: request.signal },
        assetDetailSchema,
      );
      if (request.signal.aborted || href !== routeLocation.hash) return;
      if (
        asset.id !== row.id ||
        asset.projectId !== project.id ||
        scopeOf(asset)?.requirementId !== row.requirementId ||
        asset.targetType !== row.targetType ||
        !canEditAsset(asset)
      ) {
        void message.warning('目录对象已变化，请刷新后重新选择。');
        return;
      }
      if (asset.targetType === 'scenario') handleScene(asset, op);
      else if (op === 'edit') edit(asset);
      else if (op === 'remove') remove(asset);
    } catch (failure) {
      if (!request.signal.aborted) void message.error(describeError(failure));
    }
  }
  const tree = useMemo<ExplorerNode[]>(
    () => [
      {
        id: 'all',
        title: '全部需求',
        kind: 'all',
        icon: 'grid',
        count: navigation.requirements.reduce(
          (sum, item) => sum + item.caseCount,
          0,
        ),
      },
      ...navigation.requirements.map((requirement): ExplorerNode => {
        const rows = directory.scenes.get(requirement.id) ?? [];
        const children = groupDirectory(rows, (row) => row.module).flatMap(
          (group): ExplorerNode[] => {
            const scenes = group.rows.map((row): ExplorerNode => ({
              id: 'scenario:' + row.id,
              hasUnloadedChildren: row.caseCount > 0,
              icon: 'folder',
              count: row.caseCount,
              searchText: businessNumber(row.id, ''),
              title: row.title,
              children: (directory.cases.get(row.id) ?? []).map((asset) => ({
                id: 'case:' + asset.id,
                title: asset.title,
                kind: 'ui-case',
                caseNumber: businessNumber(asset.id),
              })),
            }));
            return group.title
              ? [
                  {
                    id: 'module:' + requirement.id + ':' + group.key,
                    title: group.title,
                    icon: 'stack',
                    count: group.rows[0]?.moduleCaseCount,
                    searchText: businessNumber(group.key, ''),
                    children: scenes,
                  },
                ]
              : scenes;
          },
        );
        return {
          id: 'requirement:' + requirement.id,
          hasUnloadedChildren: requirement.scenarioCount > 0,
          title: requirement.title,
          icon: 'file',
          searchText: [requirement.number, businessNumber(requirement.id, '')]
            .filter(Boolean)
            .join(' '),
          count:
            pinnedVersion?.requirementId === requirement.id
              ? requirement.versions.find(
                  (v) => v.id === pinnedVersion.requirementVersionId,
                )?.caseCount
              : requirement.caseCount,
          archived: requirement.archived,
          children,
        };
      }),
    ],
    [navigation.requirements, directory, pinnedVersion],
  );
  return (
    <>
      {immersive && !scope && (
        <>
          <StandaloneWorkbenchHeader
            title="用例评审"
            projectName={project.name}
            backLabel="用例管理"
            onBack={returnToLibrary}
          />
          <main className="ui-case-workbench-main">
            {loading ? (
              <Skeleton active />
            ) : (
              <Empty description={error ?? '未找到此需求。'} />
            )}
          </main>
        </>
      )}
      {readerWorkspace && scope && (
        <UiCaseWorkbench
          key={project.id + ':' + scope.requirementVersionId}
          scope={{ ...scope, title: selectedRequirement?.title ?? scope.title }}
          projectName={project.name}
          requirementNumber={
            selectedRequirement?.number ||
            businessNumber(scope.requirementId, '')
          }
          userId={userId}
          assets={assets}
          requestedCase={caseRoute.caseId}
          requestedScene={caseRoute.sceneId}
          requestedRevision={caseRoute.revisionId}
          archived={Boolean(selectedRequirement?.archived)}
          available={scopeExists && !caseRoute.invalid}
          loading={loading}
          error={caseRoute.invalid ? '用例工作台链接无效。' : error}
          tester={canReview}
          onBack={returnToLibrary}
          canWrite={canWrite}
          onGroup={(id) => openGroup(scope.requirementId, id)}
          onAddScene={(id) => createScene(scope.requirementId, id)}
          onSceneAction={handleScene}
          onAdd={createCase}
          onEdit={edit}
          onCase={browseCase}
          onScene={browseScene}
          onRevision={(id) =>
            updateCaseLink((query) => {
              if (id) query.set('assetRevisionId', id);
              else query.delete('assetRevisionId');
            }, true)
          }
          onChanged={changed}
        />
      )}
      {scope && (
        <>
          <UiCoverageCheck
            scope={scope}
            userId={userId}
            assets={assets}
            scenarioId={
              scopeScenarios.some(
                (item) =>
                  item.id === sceneId &&
                  item.requirementVersionId === scope.requirementVersionId,
              )
                ? sceneId
                : undefined
            }
            open={coverage && !loading}
            tester={canReview}
            onClose={() => setCoverage(false)}
            onCase={(asset) => {
              setCoverage(false);
              openCase(asset);
            }}
            onSupplement={(checkpoint) => {
              setCoverage(false);
              createCase(
                scopeScenarios.find(
                  (item) => item.id === checkpoint.scenarioId,
                ),
                checkpoint,
              );
            }}
          />
        </>
      )}
      <div hidden={immersive} className="ui-case-library">
        <PageHeading
          primaryLayout
          title="UI 用例管理"
          actions={
            scope &&
            canWrite &&
            scopeExists && (
              <>
                <Button
                  disabled={loading}
                  icon={<ImportOutlined />}
                  onClick={() => setImportScope(scope)}
                >
                  导入用例
                </Button>
                <Button
                  disabled={loading}
                  onClick={() => createScene(scope.requirementId)}
                >
                  新增场景
                </Button>
                <Button
                  disabled={loading || !scopeScenarios.length}
                  icon={<PlusOutlined />}
                  type="primary"
                  onClick={() =>
                    createCase(
                      scopeScenarios.find((item) => item.id === sceneId),
                    )
                  }
                >
                  新增用例
                </Button>
              </>
            )
          }
        />
        {(error || pageResult?.error || directoryQuery.error) && (
          <Alert
            type="error"
            showIcon
            title={error ?? pageResult?.error ?? directoryQuery.error}
            className="section-alert"
            action={<Button onClick={() => void load()}>刷新范围</Button>}
          />
        )}
        <div className="requirement-directory-layout">
          <RequirementDirectory
            includeArchived={includeArchivedRequirements}
            archiveDisabled={editor !== null}
            onIncludeArchivedChange={(value) => {
              loadEpoch.current += 1;
              if (!value && selectedRequirement?.archived) {
                selectRequirement('all');
              }
              setAssets([]);
              setNavigation({ requirements: [] });
              setLoading(true);
              setIncludeArchivedRequirements(value);
              setListPage(1);
              updateCaseLink((query) => {
                query.delete('page');
                if (value) query.set('archived', '1');
                else query.delete('archived');
              }, true);
            }}
            search={directorySearch}
            onSearchChange={setDirectorySearch}
            searchPlaceholder="搜索目录或编号"
          >
            {loading && !navigation.requirements.length ? (
              <Skeleton active />
            ) : (
              <ExplorerTree
                nodes={tree}
                label="UI 用例目录"
                search={directorySearch}
                storageKey={`explorer:ui-cases:${userId}:${project.id}`}
                renderAction={(node) => {
                  if (
                    node.id.startsWith('requirement:') &&
                    canWrite &&
                    !node.archived
                  ) {
                    return (
                      <Tooltip title="新增场景">
                        <Button
                          size="small"
                          type="text"
                          icon={<PlusOutlined />}
                          aria-label={`新增场景 · ${node.title}`}
                          onClick={() => createScene(node.id.slice(12))}
                        />
                      </Tooltip>
                    );
                  }
                  if (!canWrite || loading) return null;
                  const [type, id, groupId] = node.id.split(':');
                  if (!id) return null;
                  if (type === 'module' && groupId) {
                    if (
                      !navigation.requirements.some(
                        (item) => item.id === id && !item.archived,
                      )
                    )
                      return null;
                    return (
                      <ModuleActionMenu
                        title={node.title}
                        onGroup={() => openGroup(id, groupId)}
                        onAdd={() => createScene(id, groupId)}
                      />
                    );
                  }
                  const entry = directory.byId.get(id);
                  if (
                    !entry ||
                    !navigation.requirements.some(
                      (item) =>
                        item.id === entry.requirementId && !item.archived,
                    )
                  )
                    return null;
                  if (type === 'scenario')
                    return (
                      <SceneActionMenu
                        title={node.title}
                        tester={tester}
                        onAction={(op) => void fromDirectory(entry, op)}
                      />
                    );
                  if (type !== 'case') return null;
                  return (
                    <Dropdown
                      classNames={{ root: 'compact-action-menu' }}
                      trigger={['click']}
                      menu={{
                        items: [
                          { key: 'review', label: '打开用例评审' },
                          { key: 'edit', label: '编辑用例' },
                          ...(tester
                            ? [
                                {
                                  key: 'remove',
                                  label: '删除用例',
                                  danger: true,
                                },
                              ]
                            : []),
                        ],
                        onClick: ({ key }) => {
                          if (key === 'review') selectDirectoryNode(node.id);
                          else if (key === 'edit' || key === 'remove')
                            void fromDirectory(entry, key);
                        },
                      }}
                    >
                      <Button
                        type="text"
                        size="small"
                        icon={<EllipsisOutlined />}
                        aria-label={'用例操作 · ' + node.title}
                      />
                    </Dropdown>
                  );
                }}
                selected={
                  sceneId
                    ? `scenario:${sceneId}`
                    : scope && moduleId
                      ? 'module:' + scope.requirementId + ':' + moduleId
                      : scope
                        ? 'requirement:' + scope.requirementId
                        : 'all'
                }
                onExpandedIdsChange={directoryQuery.setExpanded}
                onSelect={selectDirectoryNode}
              />
            )}
          </RequirementDirectory>
          <UiCaseLibraryPane
            key={
              returnKey +
              ':' +
              (requirementId ?? 'all') +
              ':' +
              (moduleId ?? '') +
              ':' +
              (sceneId ?? '')
            }
            groupStorageKey={
              returnKey +
              ':groups:' +
              (requirementId ?? 'all') +
              ':' +
              (moduleId ?? '') +
              ':' +
              (sceneId ?? '')
            }
            onReset={() => updateList(1, pageSize, '', 'all')}
            scope={scope}
            requirement={selectedRequirement}
            requirements={navigation.requirements}
            available={scopeExists && !error && !pageResult?.error}
            loading={loading || !pageResult}
            scenarios={scenarios}
            pageData={pageResult?.data}
            pageSize={pageSize}
            onPage={(page, size) => {
              updateList(page, size);
              document
                .querySelector('.ui-case-library-list')
                ?.scrollIntoView({ block: 'start' });
            }}
            sceneId={sceneId}
            moduleTitle={
              scenarios.find((row) => row.module?.id === moduleId)?.module
                ?.title
            }
            sceneTotals={
              new Map(
                (directory.scenes.get(requirementId ?? '') ?? []).map((row) => [
                  row.id,
                  row.caseCount,
                ]),
              )
            }
            sceneCount={
              sceneId
                ? directory.byId.get(sceneId)?.caseCount
                : moduleId && requirementId
                  ? directory.scenes
                      .get(requirementId)
                      ?.find((scene) => scene.module?.id === moduleId)
                      ?.moduleCaseCount
                  : undefined
            }
            search={search}
            review={reviewFilter}
            canWrite={canWrite}
            basisVersions={basisVersions}
            onSearch={(text) => updateList(1, pageSize, text)}
            onReview={(stage) => updateList(1, pageSize, search, stage)}
            onVersion={(versionId) => {
              if (!scope || !selectedRequirement) return;
              if (versionId === selectedRequirement.currentVersionId) {
                selectRequirement(scope.requirementId);
                return;
              }
              const version = selectedRequirement.versions.find(
                (entry) => entry.id === versionId,
              );
              if (!version) return;
              updateCaseLink((query) => {
                for (const key of [
                  'page',
                  'sceneId',
                  'moduleId',
                  'assetId',
                  'caseId',
                  'assetRevisionId',
                ])
                  query.delete(key);
                query.set('projectId', project.id);
                query.set('requirementId', scope.requirementId);
                query.set('kind', 'UI');
                query.set('title', scope.title);
                query.set('versionId', version.id);
                query.set('versionNo', String(version.versionNo));
                query.set('basis', 'snapshot');
              });
            }}
            onCurrent={() => {
              if (scope) selectRequirement(scope.requirementId);
            }}
            onCoverage={() => setCoverage(true)}
            onOpen={openScopedWorkbench}
            onAdd={createCase}
            onSceneAction={handleScene}
            onGroup={() => {
              if (scope) openGroup(scope.requirementId, moduleId);
            }}
            onOpenCase={openCase}
            canEdit={canEditAsset}
            canRemove={(asset) => tester && canEditAsset(asset)}
            onEdit={edit}
            onRemove={remove}
          />
        </div>
      </div>
      {groupTarget && canWrite && (
        <AssetDirectoryEditor
          key={
            userId +
            ':' +
            project.id +
            ':' +
            groupTarget.scope.requirementVersionId
          }
          projectId={project.id}
          userId={userId}
          title={groupTarget.scope.title}
          moduleId={groupTarget.moduleId}
          requirementVersionId={groupTarget.scope.requirementVersionId}
          kind="UI"
          onClose={() => setGroupTarget(undefined)}
          onSaved={async () => {
            if (moduleId && requirementId === groupTarget.scope.requirementId)
              updateCaseLink((query) => {
                query.delete('moduleId');
                query.delete('page');
              }, true);
            await changed();
          }}
        />
      )}
      {importScope && (
        <UiCaseImportDialog
          key={importScope.requirementId}
          scope={importScope}
          userId={userId}
          scenes={scopeScenarios}
          onClose={() => setImportScope(null)}
          onImported={async () => changed()}
        />
      )}
      {removeTarget && (
        <UiAssetRemoval
          key={removeTarget.id}
          asset={removeTarget}
          userId={userId}
          onClose={() => setRemoveTarget(null)}
          onRemoved={async () => {
            if (sceneId === removeTarget.id)
              updateCaseLink((query) => query.delete('sceneId'), true);
            await load();
          }}
        />
      )}
      <AssetEditor
        userId={userId}
        projectId={project.id}
        target={editor}
        onClose={() => setEditor(null)}
        onSaved={saved}
      />
    </>
  );
}
