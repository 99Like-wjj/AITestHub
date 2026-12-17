import {
  businessOptionLabel,
  businessNumber,
  routeLocation,
  publicLink,
} from './business-numbers';
import {
  useLibraryRead,
  useLibraryPaging,
  ApiLibraryResults,
  ApiRevisionDetails,
} from './api-library-results';
import {
  automationDirectorySchema,
  automationPageSchema,
  automationCaseLinkSchema,
} from '../../../packages/contracts/src/api-library-query';
import { InlineNotice } from './inline-notice';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Input,
  Segmented,
  Select,
  Skeleton,
  Tag,
  Typography,
} from 'antd';
import {
  PlusOutlined,
  ThunderboltOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CodeOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  apiAutomationArchiveInputSchema,
  apiAutomationCreateCaseInputSchema,
  apiAutomationCreateScenarioInputSchema,
  apiAutomationGetInputSchema,
  apiAutomationReviseCaseInputSchema,
  apiAutomationReviseScenarioInputSchema,
  apiProjectAssetSchema,
  apiProjectCaseSchema,
  apiProjectScenarioSchema,
  type ApiProjectAsset,
  type ApiProjectCase,
  type ApiProjectScenario,
} from '../../../packages/contracts/src/api-automation';
import { apiCatalogGetResultSchema } from '../../../packages/contracts/src/api-catalog';
import { idSchema } from '../../../packages/contracts/src/base';
import { api, describeError } from './api';
import { CommandDialog, useBusinessCommand } from './business-command';
import {
  ExplorerTree,
  findExplorerPath,
  useExplorerSearch,
  type ExplorerNode,
} from './explorer-tree';
import { PageHeading } from './page-heading';
import {
  ResultFilters,
  ResultListState,
  noMatchingResultsHint,
} from './result-list';
import { RequirementDirectory } from './requirement-directory';
import {
  RequirementBasisNotice,
  RequirementBasisTag,
  requirementMaterialsHref,
} from './requirement-basis';
import { canEditProjectAssets } from './project-access';
import { requestNavigation } from './navigation-guard';
import { ApiAutomationEditor } from './api-automation-editor';
import { CaseCreateDrawer, type CaseSeed } from './api-case-create';
import { ApiCoverage, useCaseQualifications } from './api-coverage';
import { ApiBatchDiagnostics } from './api-batch-diagnostics';
import { KnownDiagnostic } from './api-draft-debugger';
import { AssetDirectoryEditor } from './asset-directory-editor';
import { groupDirectory } from './asset-directory';
import {
  ApiDirectoryActions,
  type ApiNodeAction,
} from './api-directory-actions';
import { StandaloneWorkbenchHeader } from './standalone-workbench-header';
import type { Project } from './types';
import './api-assets-workbench.css';
import './night-api.css';

const uuid = (value: string | null) => idSchema.safeParse(value).data;
type Navigation = z.output<typeof automationDirectorySchema>['requirements'];
type List = z.output<typeof automationDirectorySchema>;
const contextSchema = z.object({ cases: z.array(apiProjectCaseSchema) });
const emptyDirectory: List = {
  requirements: [],
  scenarios: [],
  cases: [],
  counts: {},
  tags: [],
  occupiedScenarioIds: [],
};
type CreateKind = 'single' | 'scenario';
type SceneDialogState = {
  session: string;
  scene?: ApiProjectScenario;
  requirementId?: string | null | undefined;
  moduleId?: string | undefined;
};
type CaseRow = ApiProjectCase & { recentRevisionAt?: string };
function onModule(rows: ApiProjectCase[], moduleId: string | undefined) {
  return moduleId ? rows.filter((item) => item.module?.id === moduleId) : rows;
}

function modulePage(
  cases: ApiProjectCase[],
  moduleId: string,
  page: number,
  size: number,
) {
  const rows = onModule(cases, moduleId);
  const groupCounts: Record<string, number> = {};
  for (const row of rows) {
    if (row.parentId)
      groupCounts[row.parentId] = (groupCounts[row.parentId] ?? 0) + 1;
  }
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  return {
    rows: rows.slice((current - 1) * size, current * size),
    total: rows.length,
    groupCounts,
    page: current,
  };
}

function routeState(projectId: string) {
  const url = new URLSearchParams(routeLocation.hash.split('?')[1]);
  const scoped = !url.has('projectId') || url.get('projectId') === projectId;
  const create = url.get('create');
  const debugRun = uuid(url.get('debugRunId'));
  const debugCommand = uuid(url.get('debugCommandId'));
  return {
    foreignDiagnostic: !scoped && Boolean(debugRun || debugCommand),
    caseId: scoped ? uuid(url.get('caseId')) : undefined,
    revisionId: scoped ? uuid(url.get('revisionId')) : undefined,
    sceneId: scoped ? uuid(url.get('sceneId')) : undefined,
    moduleId: scoped ? uuid(url.get('moduleId')) : undefined,
    requirementId: scoped ? uuid(url.get('requirementId')) : undefined,
    versionId: scoped ? uuid(url.get('versionId')) : undefined,
    snapshot: scoped && url.get('basis') === 'snapshot',
    folder: scoped ? url.get('folder') : null,
    interfaceId:
      scoped && create === 'debug' ? uuid(url.get('fromInterface')) : undefined,
    interfaceRevisionId:
      scoped && create === 'debug' ? uuid(url.get('fromRevision')) : undefined,
    history: scoped && url.get('history') === '1',
    revisions: scoped && url.get('pane') === 'revisions',
    create:
      scoped &&
      (create === 'single' || create === 'scenario' || create === 'debug')
        ? create
        : null,
    ...(scoped &&
      (debugRun || debugCommand) && {
        restore: debugRun
          ? { kind: 'run' as const, id: debugRun }
          : { kind: 'command' as const, id: debugCommand! },
      }),
  };
}

function caseNode(
  row: z.output<typeof automationCaseLinkSchema>,
  prefix = 'case:',
): ExplorerNode {
  return {
    id: prefix + row.id,
    title: row.title,
    detail: 'r' + row.revisionNo,
    searchText: row.tags.join(' '),
    archived: Boolean(row.removedAt),
  };
}
function navigationNodes(list: List, navigation: Navigation) {
  const childrenByScene = new Map<string | null, List['cases']>();
  for (const item of list.cases) {
    const group = childrenByScene.get(item.parentId);
    if (group) group.push(item);
    else childrenByScene.set(item.parentId, [item]);
  }
  const ownerByVersion = new Map(
    navigation.flatMap((req) =>
      req.versionIds.map((versionId) => [versionId, req.id] as const),
    ),
  );
  const scenesByOwner = new Map<string | null, ApiProjectScenario[]>();
  for (const scene of list.scenarios) {
    const owner = scene.requirementVersionId
      ? ownerByVersion.get(scene.requirementVersionId)
      : null;
    if (owner === undefined) continue;
    const group = scenesByOwner.get(owner);
    if (group) group.push(scene);
    else scenesByOwner.set(owner, [scene]);
  }
  const projectScenes = scenesByOwner.get(null) ?? [];
  const countCases = (items: ApiProjectScenario[]) =>
    items.reduce((count, item) => count + (list.counts[item.id] ?? 0), 0);
  const scenes = (rows: ApiProjectScenario[], prefix: string) =>
    rows.map((row): ExplorerNode => {
      const cases = childrenByScene.get(row.id) ?? [];
      return {
        id: prefix + row.id,
        title: row.title,
        archived: Boolean(row.removedAt),
        count: list.counts[row.id] ?? 0,
        hasUnloadedChildren: Boolean(list.counts[row.id]),
        children: cases.map((entry) =>
          caseNode(
            entry,
            prefix.startsWith('requirement-scene:')
              ? prefix.replace('requirement-scene:', 'requirement-case:')
              : 'case:',
          ),
        ),
      };
    });
  return [
    { id: 'all', title: '全部用例', count: list.counts.all ?? 0, kind: 'all' },
    {
      id: 'single',
      title: '单接口用例',
      count: list.counts.single ?? 0,
      hasUnloadedChildren: Boolean(list.counts.single),
      children: (childrenByScene.get(null) ?? []).map((row) => caseNode(row)),
    },
    {
      id: 'scenes',
      title: '场景用例',
      count: `${list.scenarios.length} 个场景`,
      children: [
        {
          id: 'project-scenes',
          title: '项目场景',
          count: `${projectScenes.length} 个场景`,
          children: scenes(projectScenes, 'scene:'),
        },
        ...navigation.map((requirement): ExplorerNode => {
          const owned = scenesByOwner.get(requirement.id) ?? [];
          const branches = (items: ApiProjectScenario[]) =>
            scenes(items, 'requirement-scene:' + requirement.id + ':');
          return {
            id: `requirement:${requirement.id}`,
            title: requirement.title,
            kind: 'requirement',
            archived: requirement.archived,
            count: countCases(owned),
            children: groupDirectory(owned, (row) => row.module).flatMap(
              (group): ExplorerNode[] =>
                group.title
                  ? [
                      {
                        id: 'module:' + requirement.id + ':' + group.key,
                        title: group.title,
                        count: countCases(group.rows),
                        children: branches(group.rows),
                      },
                    ]
                  : branches(group.rows),
            ),
          };
        }),
      ],
    },
  ] satisfies ExplorerNode[];
}

export function ApiAutomationPage({
  project,
  userId,
  onNavigate,
}: {
  project: Project;
  userId: string;
  onNavigate: (hash: string) => void;
}) {
  const [route, setRoute] = useState(() => routeState(project.id));
  const [search, setSearch] = useExplorerSearch(
    `explorer:automation:${userId}:${project.id}:search`,
  );
  const [tag, setTag] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const lastList = useRef<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);

  const [caseError, setCaseError] = useState<string>();
  const [endpointError, setEndpointError] = useState<string>();
  const [loadedCase, setActive] = useState<ApiProjectCase>();
  const active =
    loadedCase?.id === route.caseId &&
    (!route.revisionId || loadedCase?.revisionId === route.revisionId)
      ? loadedCase
      : undefined;
  const [endpoint, setEndpoint] =
    useState<z.output<typeof apiCatalogGetResultSchema>>();
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState<{
    kind: CreateKind;
    scenarioId: string | undefined;
  }>();
  const [seed, setSeed] = useState<CaseSeed>();
  const [coverage, setCoverage] = useState(false);
  const [sceneDialog, setSceneDialog] = useState<SceneDialogState>();
  const [grouping, setGrouping] = useState<{
    requirement: Navigation[number];
    moduleId?: string | undefined;
  }>();
  const [archiveTarget, setArchiveTarget] = useState<ApiProjectAsset>();
  const commit = useBusinessCommand(archiveTarget?.id ?? null);
  const path = `/projects/${project.id}/api-automation`;
  const tester = project.roles.includes('tester');
  const allowed = canEditProjectAssets(project);
  const writable = allowed && !route.snapshot;
  const diagnosticOnly = route.create === 'debug';
  const canOpenRequestedEditor = diagnosticOnly
    ? tester &&
      !route.snapshot &&
      Boolean(route.interfaceId && route.interfaceRevisionId)
    : writable;
  useEffect(() => {
    const listener = () => setRoute(routeState(project.id));
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, [project.id]);
  const branchIds = expanded.flatMap((key) => {
    const parts = key.split(':');
    const id = parts.at(-1);
    return (parts[0] === 'scene' || parts[0] === 'requirement-scene') && id
      ? id
      : [];
  });
  const directory = useLibraryRead(
    path + '/directory',
    {
      expanded: branchIds,
      singleExpanded: expanded.includes('single'),
      selectedId: route.caseId,
      includeArchived,
      search,
      tag: tag ?? undefined,
    },
    automationDirectorySchema,
    reload,
  );
  const list = directory.data ?? directory.previous ?? emptyDirectory;
  const loading = directory.pending && !directory.previous;
  const navigation = list.requirements;
  useEffect(() => {
    setActive(undefined);
    setCaseError(undefined);
    if (!route.caseId) return;
    const controller = new AbortController();
    const input = apiAutomationGetInputSchema.parse({
      assetId: route.caseId,
      ...(route.revisionId && { revisionId: route.revisionId }),
    });
    void api(
      path,
      {
        method: 'POST',
        readOnly: true,
        body: { op: 'get', ...input },
        signal: controller.signal,
      },
      apiProjectCaseSchema,
    ).then(
      (row) => {
        if (!controller.signal.aborted) setActive(row);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setCaseError(describeError(failure));
      },
    );
    return () => controller.abort();
  }, [path, route.caseId, route.revisionId, reload]);
  useEffect(() => {
    setEndpoint(undefined);
    setEndpointError(undefined);
    if (
      !canOpenRequestedEditor ||
      !route.interfaceId ||
      !route.interfaceRevisionId
    )
      return;
    const controller = new AbortController();
    void api(
      `/projects/${project.id}/api-catalog/nodes/${route.interfaceId}?revisionId=${route.interfaceRevisionId}`,
      { signal: controller.signal },
      apiCatalogGetResultSchema,
    ).then(
      (result) => {
        if (!controller.signal.aborted) setEndpoint(result);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setEndpointError(describeError(failure));
      },
    );
    return () => controller.abort();
  }, [
    project.id,
    route.interfaceId,
    route.interfaceRevisionId,
    canOpenRequestedEditor,
  ]);

  const scene = list.scenarios.find(
    (item) => item.id === (route.sceneId ?? active?.parentId),
  );
  const linkedAsset = active ?? scene;
  const owningRequirement = navigation.find((item) => {
    const authoredRequirementId = linkedAsset?.requirementBasis?.requirementId;
    if (authoredRequirementId) return item.id === authoredRequirementId;
    if (linkedAsset)
      return item.versionIds.some(
        (versionId) => versionId === linkedAsset.requirementVersionId,
      );
    return route.requirementId
      ? item.id === route.requirementId
      : item.versionIds.some((versionId) => versionId === route.versionId);
  });
  const ownerId = owningRequirement?.id;
  const missingRequirement = Boolean(route.requirementId && !owningRequirement);
  const sceneHasCases = Boolean(
    scene && list.occupiedScenarioIds.includes(scene.id),
  );
  const pinnedBasis = route.snapshot ? route.versionId : undefined;
  const tree = useMemo(() => {
    if (!pinnedBasis) return navigationNodes(list, navigation);
    const owners = navigation.filter((entry) =>
      entry.versionIds.includes(pinnedBasis),
    );
    const scenes = list.scenarios.filter(
      (entry) => entry.requirementVersionId === pinnedBasis,
    );
    const scoped = navigationNodes({ ...list, scenarios: scenes }, owners);
    return (
      scoped
        .find((node) => node.id === 'scenes')
        ?.children?.filter((node) => node.kind === 'requirement') ?? []
    );
  }, [list, navigation, pinnedBasis]);
  const folder =
    route.folder ??
    (owningRequirement ? 'requirement:' + owningRequirement.id : 'all');
  const selected = route.caseId
    ? (ownerId ? `requirement-case:${ownerId}:` : 'case:') + route.caseId
    : route.sceneId
      ? (ownerId ? `requirement-scene:${ownerId}:` : 'scene:') + route.sceneId
      : route.moduleId && ownerId
        ? 'module:' + ownerId + ':' + route.moduleId
        : folder;
  const crumbs = findExplorerPath(tree, selected);
  const missingModule = Boolean(route.moduleId && (!ownerId || !crumbs.length));
  const scopeFolder =
    folder === 'scenes' || folder === 'project-scenes' || folder === 'single'
      ? folder
      : 'all';
  const queryInput = {
    folder: scopeFolder,
    sceneId: route.sceneId,
    requirementId: route.requirementId ?? ownerId,
    versionId: pinnedBasis,
    includeArchived,
    search,
    tag: tag ?? undefined,
  };
  const browsing = !route.caseId && !route.create;
  useEffect(() => {
    if (browsing) setSeed(undefined);
    else {
      setCoverage(false);
      setCreating(undefined);
    }
  }, [browsing]);
  const qualifications = useCaseQualifications(project.id, browsing, reload);
  const coverageCases = useLibraryRead(
    path + '/case-context',
    { includeArchived, search, tag: tag ?? undefined },
    contextSchema,
    reload,
    browsing && coverage,
  );
  const paging = useLibraryPaging(
    { ...queryInput, moduleId: route.moduleId },
    browsing,
  );
  const pageResult = useLibraryRead(
    path + '/query',
    { ...queryInput, page: paging.page, pageSize: paging.size },
    automationPageSchema,
    reload,
    browsing && !missingRequirement && !route.moduleId,
  );
  // /query supports requirements and scenes. Filtering just one page by module
  // would omit matching items and give the wrong totals. Use the scoped full
  // context already exposed for diagnostics, without extending the wire schema.
  const moduleResult = useLibraryRead(
    path + '/case-context',
    queryInput,
    contextSchema,
    reload,
    browsing && !!route.moduleId && !missingRequirement && !missingModule,
  );
  const result = route.moduleId
    ? {
        pending: moduleResult.pending,
        error: moduleResult.error,
        data:
          moduleResult.data && !missingModule
            ? modulePage(
                moduleResult.data.cases,
                route.moduleId,
                paging.page,
                paging.size,
              )
            : undefined,
      }
    : pageResult;
  const editorContext = useLibraryRead(
    path + '/case-context',
    { includeArchived },
    contextSchema,
    reload,
    Boolean(route.caseId || route.create) && !diagnosticOnly,
  );
  const grouped =
    !route.sceneId &&
    (Boolean(route.requirementId || ownerId || pinnedBasis) ||
      folder === 'scenes' ||
      folder === 'project-scenes');
  const scopeSceneCount =
    scopeFolder === 'single'
      ? 0
      : (directory.data?.scenarios ?? []).filter(
          (candidate) =>
            (!route.sceneId || candidate.id === route.sceneId) &&
            (!route.moduleId || candidate.module?.id === route.moduleId) &&
            (!pinnedBasis || candidate.requirementVersionId === pinnedBasis) &&
            (!owningRequirement ||
              (candidate.requirementVersionId !== null &&
                owningRequirement.versionIds.includes(
                  candidate.requirementVersionId,
                ))) &&
            (scopeFolder !== 'project-scenes' ||
              candidate.requirementVersionId === null),
        ).length;
  function origin(row: ApiProjectCase) {
    const parent = list.scenarios.find((s) => s.id === row.parentId);
    if (!parent) return '项目独立用例';
    const req = navigation.find((r) =>
      r.versionIds.some((versionId) => versionId === row.requirementVersionId),
    );
    return [
      req?.title ?? (row.requirementVersionId ? '关联需求' : '项目场景'),
      parent.module?.title,
      parent.title,
    ]
      .filter(Boolean)
      .join(' / ');
  }
  const saveCase = async (
    content: ApiProjectCase['content'],
    commandId: string,
  ) => {
    const chosenScene = list.scenarios.find(
      (item) => item.id === content.scenarioId,
    );
    const requirement = navigation.find((item) =>
      item.versionIds.some(
        (versionId) => versionId === chosenScene?.requirementVersionId,
      ),
    );
    const body = active
      ? {
          op: 'revise-case',
          ...apiAutomationReviseCaseInputSchema.parse({
            commandId,
            assetId: active.id,
            baseRevisionId: active.revisionId,
            rowVersion: active.rowVersion,
            content,
          }),
        }
      : {
          op: 'create-case',
          ...apiAutomationCreateCaseInputSchema.parse({
            commandId,
            content,
            ...(requirement && {
              basisRequirementVersionId: requirement.currentVersionId,
            }),
          }),
        };
    return api(path, { method: 'POST', body }, apiProjectCaseSchema);
  };
  const cloneCase = (commandId: string, title: string) => {
    if (!active || active.removedAt) throw new Error('当前修订不能复制。');
    const chosenScene = list.scenarios.find(
      (item) => item.id === active.content.scenarioId,
    );
    const sceneVersionId = chosenScene?.requirementVersionId;
    const sourceBasis = active.requirementBasis;
    const sceneOwner = navigation.find((item) =>
      item.versionIds.some((versionId) => versionId === sceneVersionId),
    )?.id;
    const sceneBasis = chosenScene?.requirementBasis;
    const requirementId =
      sceneOwner ??
      (sceneBasis?.lockedVersionId === sceneVersionId
        ? sceneBasis?.requirementId
        : undefined);
    const basisRequirementVersionId =
      sceneVersionId &&
      sceneVersionId === active.requirementVersionId &&
      sourceBasis?.requirementId === requirementId
        ? sourceBasis?.basisVersionId
        : undefined;
    return api(
      path,
      {
        method: 'POST',
        body: {
          op: 'create-case',
          ...apiAutomationCreateCaseInputSchema.parse({
            commandId,
            content: { ...active.content, title },
            ...(basisRequirementVersionId && { basisRequirementVersionId }),
          }),
        },
      },
      apiProjectCaseSchema,
    );
  };
  function navigate(options: Record<string, string> = {}) {
    const hash = `#api-regression?${new URLSearchParams({ projectId: project.id, ...options })}`;
    if (hash !== routeLocation.hash) onNavigate(hash);
  }
  function openCase(
    id: string,
    revisionId?: string,
    requirementId = ownerId,
    pane?: 'history' | 'revisions',
  ) {
    if (browsing) {
      lastList.current = routeLocation.hash || '#api-regression?folder=all';
      paging.remember(id);
    }
    requestNavigation(() =>
      navigate({
        caseId: id,
        view: 'workbench',
        ...(pane === 'history' && { history: '1' }),
        ...(pane === 'revisions' && { pane }),
        ...(revisionId && { revisionId }),
        ...(requirementId && { requirementId }),
        ...(pinnedBasis && { versionId: pinnedBasis, basis: 'snapshot' }),
      }),
    );
  }
  function saved(row: ApiProjectCase) {
    setActive(row);
    if (route.caseId !== row.id || route.revisionId)
      navigate({ caseId: row.id, view: 'workbench' });
    setReload((count) => count + 1);
  }
  function select(key: string) {
    const snapshot: Record<string, string> = pinnedBasis
      ? { versionId: pinnedBasis, basis: 'snapshot' }
      : {};
    if (key.startsWith('case:')) {
      if (route.caseId !== key.slice(5)) openCase(key.slice(5));
      return;
    }
    if (key.startsWith('requirement-case:')) {
      const [, requirementId, caseId] = key.split(':');
      if (caseId && requirementId) openCase(caseId, undefined, requirementId);
      return;
    }
    requestNavigation(() => {
      if (key.startsWith('module:')) {
        const [, requirementId, moduleId] = key.split(':');
        if (requirementId && moduleId)
          navigate({ requirementId, moduleId, ...snapshot });
      } else if (key.startsWith('requirement-scene:')) {
        const [, requirementId, sceneId] = key.split(':');
        if (requirementId && sceneId)
          navigate({ requirementId, sceneId, ...snapshot });
      } else if (key.startsWith('scene:')) navigate({ sceneId: key.slice(6) });
      else if (key.startsWith('requirement:')) {
        navigate({ requirementId: key.slice(12), ...snapshot });
      } else navigate({ folder: key });
    });
  }
  const candidateScenes = list.scenarios.filter((item) => {
    if (item.removedAt) return false;
    if (!item.requirementVersionId) return !route.moduleId;
    const owner = navigation.find((r) =>
      r.versionIds.includes(item.requirementVersionId ?? ''),
    );
    return (
      !!owner &&
      !owner.archived &&
      (!route.moduleId ||
        (item.module?.id === route.moduleId && owner.id === ownerId))
    );
  });
  function create(kind: CreateKind, target?: ApiProjectScenario) {
    const scenarioId = target?.id ?? route.sceneId;
    setCreating({ kind, scenarioId });
  }
  function beginCase(value: CaseSeed) {
    const chosen = candidateScenes.find((item) => item.id === value.scenarioId);
    if (!writable || (value.scenarioId && !chosen)) return;
    const owner = navigation.find((item) =>
      item.versionIds.includes(chosen?.requirementVersionId ?? ''),
    );
    lastList.current = routeLocation.hash;
    setCreating(undefined);
    setSeed(value);
    navigate({
      create: chosen ? 'scenario' : 'single',
      ...(chosen && { sceneId: chosen.id }),
      ...(owner && { requirementId: owner.id }),
      ...(chosen && route.moduleId && { moduleId: route.moduleId }),
    });
  }
  function archive() {
    if (!archiveTarget) return;
    const input = (commandId: string) =>
      apiAutomationArchiveInputSchema.parse({
        assetId: archiveTarget.id,
        baseRevisionId: archiveTarget.revisionId,
        rowVersion: archiveTarget.rowVersion,
        commandId,
      });
    void commit
      .run((commandId) =>
        api(
          path,
          { method: 'POST', body: { op: 'archive', ...input(commandId) } },
          apiProjectAssetSchema,
        ),
      )
      .then((row) => {
        if (!row) return;
        setArchiveTarget(undefined);
        setReload((count) => count + 1);
        navigate();
      });
  }
  function sceneActions(node: ExplorerNode) {
    if (
      !writable ||
      !browsing ||
      node.archived ||
      directory.pending ||
      directory.error
    )
      return null;
    const [kind, subject, id] = node.id.split(':');
    const owner =
      kind === 'requirement' ||
      kind === 'module' ||
      kind === 'requirement-scene' ||
      kind === 'requirement-case'
        ? navigation.find((entry) => entry.id === subject)
        : undefined;
    if (owner?.archived) return null;
    const menu: ApiNodeAction[] = [];
    let add: ApiNodeAction | undefined;
    if (owner && (kind === 'requirement' || kind === 'module')) {
      const moduleId = kind === 'module' ? id : undefined;
      add = {
        label: '新增场景',
        run: () =>
          setSceneDialog({
            session: crypto.randomUUID(),
            requirementId: owner.id,
            moduleId,
          }),
      };
      menu.push({
        label: '需求资料',
        run: () =>
          requestNavigation(() => {
            location.href = publicLink(
              requirementMaterialsHref(project.id, owner.id),
            );
          }),
      });
      menu.push({
        label: '模块分组',
        run: () => setGrouping({ requirement: owner, moduleId }),
      });
    } else if (kind === 'project-scenes') {
      add = {
        label: '新增项目场景',
        run: () =>
          setSceneDialog({ session: crypto.randomUUID(), requirementId: null }),
      };
    } else if (kind === 'single') {
      add = { label: '新建单接口用例', run: () => create('single') };
    } else if (kind === 'scene' || kind === 'requirement-scene') {
      const target = list.scenarios.find((row) => row.id === (id ?? subject));
      if (!target || target.removedAt) return null;
      add = { label: '新增用例', run: () => create('scenario', target) };
      menu.push({
        label: '编辑场景',
        run: () =>
          setSceneDialog({ session: crypto.randomUUID(), scene: target }),
      });
      if (tester)
        menu.push({
          label: '归档场景',
          danger: true,
          disabled: list.occupiedScenarioIds.includes(target.id),
          run: () => setArchiveTarget(target),
        });
    } else if (kind === 'case' || kind === 'requirement-case') {
      const caseId = id ?? subject;
      if (!caseId) return null;
      menu.push({
        label: '打开用例构建',
        run: () => openCase(caseId, undefined, owner?.id),
      });
      menu.push({
        label: '诊断记录',
        run: () => {
          lastList.current = routeLocation.hash;
          paging.remember(caseId);
          navigate({ caseId, history: '1', view: 'workbench' });
        },
      });
    } else return null;
    return <ApiDirectoryActions title={node.title} create={add} menu={menu} />;
  }
  const sourceLoading = Boolean(
    canOpenRequestedEditor && route.interfaceId && !endpoint && !endpointError,
  );
  const showEditor = Boolean(
    (route.create &&
      canOpenRequestedEditor &&
      !sourceLoading &&
      !endpointError) ||
    active,
  );
  return (
    <>
      {!browsing ? (
        <StandaloneWorkbenchHeader
          title={diagnosticOnly ? '接口请求调试' : '接口用例构建'}
          projectName={project.name}
          objectLabel={
            active
              ? [businessNumber(active.id, ''), active.title]
                  .filter(Boolean)
                  .join(' · ')
              : ''
          }
          backLabel={diagnosticOnly ? '接口目录' : '自动化目录'}
          onBack={() =>
            requestNavigation(() => {
              if (diagnosticOnly) {
                onNavigate(
                  '#api-catalog?' +
                    new URLSearchParams({
                      projectId: project.id,
                      ...(route.interfaceId && {
                        endpointId: route.interfaceId,
                      }),
                      ...(route.interfaceRevisionId && {
                        revisionId: route.interfaceRevisionId,
                      }),
                    }),
                );
              } else
                onNavigate(
                  lastList.current ??
                    '#api-regression?' +
                      new URLSearchParams({
                        projectId: project.id,
                        ...(ownerId && { requirementId: ownerId }),
                        ...(route.sceneId && { sceneId: route.sceneId }),
                        ...(pinnedBasis && {
                          versionId: pinnedBasis,
                          basis: 'snapshot',
                        }),
                      }),
                );
            })
          }
        />
      ) : (
        <PageHeading
          primaryLayout
          title="自动化测试"
          actions={
            diagnosticOnly ? null : (
              <>
                <Button
                  icon={<CodeOutlined />}
                  onClick={() =>
                    requestNavigation(() =>
                      onNavigate(
                        '#api-catalog?' +
                          new URLSearchParams({ projectId: project.id }),
                      ),
                    )
                  }
                >
                  接口目录
                </Button>
                {tester &&
                  !missingRequirement &&
                  !route.snapshot &&
                  !showEditor && (
                    <ApiBatchDiagnostics
                      projectId={project.id}
                      available={Boolean(result.data?.total)}
                      loadCases={(signal) =>
                        api(
                          path + '/case-context',
                          {
                            method: 'POST',
                            readOnly: true,
                            signal,
                            body: { ...queryInput, includeArchived: false },
                          },
                          contextSchema,
                        ).then((value) => onModule(value.cases, route.moduleId))
                      }
                    />
                  )}
                <Button
                  disabled={
                    !writable ||
                    missingRequirement ||
                    missingModule ||
                    owningRequirement?.archived ||
                    !!scene?.removedAt
                  }
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    create(
                      scene ||
                        (folder !== 'single' &&
                          list.scenarios.some(
                            (item) =>
                              !item.removedAt &&
                              (!owningRequirement ||
                                owningRequirement.versionIds.some(
                                  (versionId) =>
                                    versionId === item.requirementVersionId,
                                )),
                          ))
                        ? 'scenario'
                        : 'single',
                    )
                  }
                >
                  新建用例
                </Button>
              </>
            )
          }
        />
      )}
      {browsing && !route.snapshot && (
        <div className="night-api-filter">
          <Segmented
            aria-label="用例类型"
            options={[
              { label: '全部用例', value: 'all' },
              { label: '单接口用例', value: 'single' },
              { label: '场景用例', value: 'scenes' },
            ]}
            value={
              folder === 'single'
                ? 'single'
                : folder === 'scenes' ||
                    folder === 'project-scenes' ||
                    ownerId ||
                    route.sceneId
                  ? 'scenes'
                  : 'all'
            }
            onChange={(next) => select(String(next))}
          />
          <div className="row wrap">
            {tester && (
              <Button
                href={publicLink(
                  '#plans?' +
                    new URLSearchParams({
                      projectId: project.id,
                      create: 'API',
                    }),
                )}
                icon={<CalendarOutlined />}
              >
                创建接口计划
              </Button>
            )}
            <Button
              icon={<CheckCircleOutlined />}
              onClick={() => setCoverage(true)}
            >
              用例覆盖
            </Button>
          </div>
        </div>
      )}
      <div
        className={
          browsing
            ? 'requirement-directory-layout api-assets-layout night-api-library'
            : 'night-api-desk'
        }
      >
        {browsing && (
          <RequirementDirectory
            title="自动化目录"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="搜索需求、场景、用例或标签"
            includeArchived={includeArchived}
            archiveLabel="显示已归档资产"
            onIncludeArchivedChange={setIncludeArchived}
            action={
              !diagnosticOnly && (
                <Button
                  aria-label="新建场景"
                  title="新建场景"
                  size="small"
                  icon={<PlusOutlined />}
                  disabled={
                    !writable ||
                    missingModule ||
                    missingRequirement ||
                    !!owningRequirement?.archived
                  }
                  onClick={() =>
                    requestNavigation(() =>
                      setSceneDialog({
                        session: crypto.randomUUID(),
                        moduleId: route.moduleId,
                      }),
                    )
                  }
                />
              )
            }
          >
            {loading ? (
              <Skeleton active />
            ) : (
              <ExplorerTree
                onExpandedIdsChange={setExpanded}
                label="接口自动化目录"
                nodes={tree}
                selected={selected}
                storageKey={`explorer:automation:${userId}:${project.id}`}
                onSelect={select}
                renderAction={sceneActions}
                search={search}
              />
            )}
          </RequirementDirectory>
        )}
        <div className="explorer-workspace-main api-catalog-stack">
          {browsing && crumbs.some((item) => item.kind !== 'all') && (
            <nav className="api-catalog-breadcrumb" aria-label="当前用例路径">
              <Button type="link" size="small" onClick={() => select('all')}>
                自动化目录
              </Button>
              {crumbs
                .filter((item) => item.kind !== 'all')
                .map((item) => (
                  <span key={item.id}>
                    {' '}
                    <span aria-hidden>›</span>{' '}
                    {item.id === selected ? (
                      <strong>{item.title}</strong>
                    ) : (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => select(item.id)}
                      >
                        {item.title}
                      </Button>
                    )}
                  </span>
                ))}
            </nav>
          )}
          {directory.error && (
            <Alert type="error" title={directory.error} showIcon />
          )}
          {editorContext.error && (
            <Alert type="error" title={editorContext.error} showIcon />
          )}
          {caseError && <Alert type="error" title={caseError} showIcon />}
          {endpointError && (
            <Alert type="error" title={endpointError} showIcon />
          )}
          {route.snapshot && (
            <InlineNotice
              title="资料快照用例范围 · 只读"
              action={
                ownerId && (
                  <Button
                    size="small"
                    onClick={() =>
                      requestNavigation(() =>
                        navigate({ requirementId: ownerId }),
                      )
                    }
                  >
                    返回需求用例
                  </Button>
                )
              }
            />
          )}
          {showEditor && editorContext.pending ? (
            <Skeleton active />
          ) : showEditor ? (
            <ApiAutomationEditor
              key={
                active
                  ? active.id + ':' + active.revisionId
                  : (route.create ?? '') +
                    ':' +
                    (endpoint?.revision?.id ?? 'manual')
              }
              projectId={project.id}
              userId={userId}
              asset={active}
              projectCases={editorContext.data?.cases ?? []}
              scenes={list.scenarios
                .filter(
                  (item) =>
                    !item.removedAt &&
                    (!route.moduleId ||
                      (item.module?.id === route.moduleId &&
                        owningRequirement?.versionIds.includes(
                          item.requirementVersionId ?? '',
                        ))),
                )
                .sort(
                  (left, right) =>
                    Number(right.requirementBasis?.requirementId === ownerId) -
                    Number(left.requirementBasis?.requirementId === ownerId),
                )}
              sceneId={route.sceneId}
              preferScenario={route.create === 'scenario'}
              endpoint={endpoint}
              diagnosticOnly={diagnosticOnly}
              writable={writable && !route.revisionId && !active?.removedAt}
              canDiagnose={
                tester &&
                !route.snapshot &&
                !route.revisionId &&
                !active?.removedAt
              }
              restoration={route.restore}
              openHistory={route.history}
              openRevisions={route.revisions}
              initialTitle={
                route.create &&
                !diagnosticOnly &&
                (seed?.scenarioId ?? undefined) === route.sceneId
                  ? seed?.title
                  : undefined
              }
              saveCase={saveCase}
              onSaved={saved}
              onClone={
                writable && active && !route.revisionId && !active.removedAt
                  ? cloneCase
                  : undefined
              }
              onArchive={
                active && tester && !route.snapshot && !route.revisionId
                  ? () => setArchiveTarget(active)
                  : undefined
              }
              onOpenRevision={(caseId, revisionId) =>
                openCase(caseId, revisionId)
              }
            />
          ) : (route.caseId && !caseError) || sourceLoading ? (
            <Card>
              <Skeleton active />
            </Card>
          ) : !browsing ? (
            !endpointError && !caseError ? (
              <Alert
                type="warning"
                title="当前权限或来源不支持此操作，请返回目录核对。"
                showIcon
              />
            ) : null
          ) : (
            <section className="card api-catalog-detail">
              <header className="api-catalog-section-head">
                <div>
                  <h2>
                    {missingRequirement
                      ? '指定需求不可用'
                      : (scene?.title ?? crumbs.at(-1)?.title ?? '全部用例')}
                  </h2>
                  {scene?.content.objective && (
                    <p className="caption">{scene.content.objective}</p>
                  )}
                </div>
                {ownerId && !route.snapshot && (
                  <Button
                    href={publicLink(
                      requirementMaterialsHref(project.id, ownerId),
                    )}
                  >
                    需求资料
                  </Button>
                )}
                {scene && writable && !scene.removedAt && (
                  <div className="row wrap">
                    <Button
                      onClick={() =>
                        setSceneDialog({ session: crypto.randomUUID(), scene })
                      }
                    >
                      编辑场景
                    </Button>
                    {tester && (
                      <>
                        <Button
                          disabled={sceneHasCases}
                          onClick={() => setArchiveTarget(scene)}
                        >
                          归档场景
                        </Button>
                        {sceneHasCases && <small>请先归档场景中的用例。</small>}
                      </>
                    )}
                  </div>
                )}
              </header>
              {scene && (
                <RequirementBasisNotice
                  projectId={project.id}
                  basis={scene.requirementBasis}
                  showLinks
                />
              )}
              {qualifications.error && (
                <Alert
                  type="warning"
                  showIcon
                  title={'回归资格未获取 · ' + qualifications.error}
                  action={
                    <Button onClick={() => setReload((v) => v + 1)}>
                      重新读取
                    </Button>
                  }
                />
              )}
              <ResultFilters
                onReset={() => setTag(null)}
                summary={
                  result.data ? `共 ${result.data.total} 条用例` : undefined
                }
              >
                <Select
                  aria-label="按用例标签筛选"
                  placeholder="全部标签"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  value={tag}
                  onChange={(value: string | undefined) =>
                    setTag(value ?? null)
                  }
                  options={[...list.tags].map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </ResultFilters>
              {missingRequirement || missingModule ? (
                <ResultListState
                  state="no-match"
                  title={
                    missingModule
                      ? '模块不可用，请在目录中重新选择。'
                      : '请在目录中选择需求，或开启显示已归档需求。'
                  }
                  size="compact"
                />
              ) : (
                <ApiLibraryResults<CaseRow>
                  reply={result}
                  paging={paging}
                  unit="条用例"
                  groupOf={grouped ? (row) => row.parentId : undefined}
                  groupTitle={(id) => {
                    const target = list.scenarios.find((s) => s.id === id);
                    return [
                      !route.moduleId && target?.module?.title,
                      target?.title,
                    ]
                      .filter(Boolean)
                      .join(' / ');
                  }}
                  emptyTitle={
                    tag || search.trim()
                      ? '没有匹配的自动化用例'
                      : scopeSceneCount > 0
                        ? `已有 ${scopeSceneCount} 个场景，暂无用例`
                        : '暂无自动化用例'
                  }
                  emptyDescription={
                    tag || search.trim() ? noMatchingResultsHint : undefined
                  }
                  columns={[
                    {
                      title: '用例',
                      render: (_value, row) => (
                        <div className="night-api-record">
                          <span
                            className="night-api-kind"
                            title={row.parentId ? '场景用例' : '单接口用例'}
                          >
                            <ThunderboltOutlined />
                          </span>
                          <div className="night-api-name">
                            <Button
                              type="link"
                              size="small"
                              title={row.title}
                              onClick={() => openCase(row.id)}
                            >
                              {row.title}
                            </Button>
                            <RequirementBasisTag basis={row.requirementBasis} />
                            {row.removedAt && <Tag>已归档</Tag>}
                            <small title={origin(row)}>
                              {row.parentId ? '场景用例' : '单接口用例'}
                              {row.parentId && !route.sceneId
                                ? ' · ' + origin(row)
                                : ''}
                            </small>
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: '标签',
                      width: '17%',
                      render: (_value, row) => {
                        const tags = row.content.tags ?? [];
                        return tags.length ? (
                          <span
                            className="night-api-tags"
                            title={tags.join('、')}
                          >
                            {tags.slice(0, 2).map((label) => (
                              <Tag key={label}>{label}</Tag>
                            ))}
                            {tags.length > 2 && (
                              <small>+{tags.length - 2}</small>
                            )}
                          </span>
                        ) : null;
                      },
                    },
                    {
                      title: '修订',
                      width: 70,
                      className: 'api-library-revision',
                      render: (_value, row) => (
                        <ApiRevisionDetails
                          title={row.title}
                          revision={row.revisionNo}
                          origin={origin(row)}
                          updated={row.recentRevisionAt}
                          tags={row.content.tags}
                          archived={!!row.removedAt}
                        />
                      ),
                    },
                    {
                      title: '当前修订资格',
                      width: 124,
                      render: (_, row) => {
                        if (row.removedAt) return <Tag>已归档</Tag>;
                        const current = qualifications.byCase?.get(row.id);
                        if (!qualifications.byCase)
                          return (
                            <Tag>
                              {qualifications.error
                                ? '资格未获取'
                                : '读取资格中'}
                            </Tag>
                          );
                        if (!current) return <Tag color="gold">未取得资格</Tag>;
                        if (current.revisionId !== row.revisionId)
                          return (
                            <Tag title="最新回归资格来自其他修订" color="gold">
                              资格在 r{current.revisionNo}
                            </Tag>
                          );
                        return (
                          <Tag
                            color="green"
                            title={
                              current.source === 'debugPassed'
                                ? '调试通过，已保存回归资格'
                                : '已保存回归资格'
                            }
                          >
                            可回归 r{current.revisionNo}
                          </Tag>
                        );
                      },
                    },
                    {
                      title: '操作',
                      width: 48,
                      render: (_, row) => (
                        <ApiDirectoryActions
                          title={row.title}
                          menu={[
                            {
                              label: '修订与资格',
                              run: () =>
                                openCase(
                                  row.id,
                                  undefined,
                                  ownerId,
                                  'revisions',
                                ),
                            },
                            {
                              label: '诊断记录',
                              run: () =>
                                openCase(row.id, undefined, ownerId, 'history'),
                            },
                            ...(tester && writable && !row.removedAt
                              ? [
                                  {
                                    label: '归档用例',
                                    danger: true,
                                    run: () => setArchiveTarget(row),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      ),
                    },
                  ]}
                />
              )}
            </section>
          )}
        </div>
      </div>
      {!route.caseId &&
        !route.create &&
        (route.restore ? (
          <KnownDiagnostic
            projectId={project.id}
            restoration={route.restore}
            onClose={() => {
              const query = new URLSearchParams(
                routeLocation.hash.split('?')[1],
              );
              query.delete('debugRunId');
              query.delete('debugCommandId');
              onNavigate('#api-regression?' + query);
            }}
          />
        ) : route.foreignDiagnostic ? (
          <Alert
            type="warning"
            showIcon
            title="链接项目与当前项目不同，请先选择原项目。"
          />
        ) : null)}
      {creating && writable && browsing && (
        <CaseCreateDrawer
          initial={creating}
          scenes={candidateScenes}
          ownerName={(item) =>
            [
              navigation.find((r) =>
                r.versionIds.includes(item.requirementVersionId ?? ''),
              )?.title ?? '项目场景',
              item.module?.title,
              item.title,
            ]
              .filter(Boolean)
              .join(' / ')
          }
          onClose={() => setCreating(undefined)}
          onCreate={beginCase}
        />
      )}
      {coverage && browsing && (
        <ApiCoverage
          projectId={project.id}
          cases={coverageCases.data?.cases ?? []}
          owners={navigation}
          qualifications={qualifications}
          pending={coverageCases.pending || directory.pending}
          contextError={coverageCases.error ?? directory.error}
          onShow={(key) => {
            setCoverage(false);
            select(key);
          }}
          onClose={() => setCoverage(false)}
        />
      )}
      {grouping && writable && (
        <AssetDirectoryEditor
          key={project.id + ':' + grouping.requirement.currentVersionId}
          projectId={project.id}
          userId={userId}
          requirementVersionId={grouping.requirement.currentVersionId}
          kind="API"
          title={grouping.requirement.title}
          moduleId={grouping.moduleId}
          onClose={() => setGrouping(undefined)}
          onSaved={() => {
            setReload((x) => x + 1);
            navigate({ requirementId: grouping.requirement.id });
          }}
        />
      )}
      {sceneDialog && (
        <SceneDialog
          key={sceneDialog.session}
          path={path}
          projectId={project.id}
          dialog={sceneDialog}
          navigation={navigation}
          scenarios={list.scenarios}
          suggestedRequirementId={
            sceneDialog.requirementId === null
              ? undefined
              : (sceneDialog.requirementId ?? ownerId)
          }
          onClose={() => setSceneDialog(undefined)}
          onSaved={(row) => {
            setSceneDialog(undefined);
            setReload((count) => count + 1);
            navigate({
              sceneId: row.id,
              ...(row.requirementBasis && {
                requirementId: row.requirementBasis.requirementId,
              }),
            });
          }}
        />
      )}
      {archiveTarget && (
        <CommandDialog
          title="归档接口自动化资产"
          command={commit}
          onClose={() => setArchiveTarget(undefined)}
          open
          dirty={false}
          saveLabel="归档"
          onSave={archive}
        >
          <Typography.Paragraph>
            {archiveTarget.title} · r{archiveTarget.revisionNo}
          </Typography.Paragraph>
        </CommandDialog>
      )}
    </>
  );
}

function SceneDialog({
  path,
  projectId,
  dialog,
  navigation,
  scenarios,
  suggestedRequirementId,
  onClose,
  onSaved,
}: {
  path: string;
  projectId: string;
  dialog: SceneDialogState;
  navigation: Navigation;
  scenarios: ApiProjectScenario[];
  suggestedRequirementId?: string | undefined;
  onClose: () => void;
  onSaved: (row: ApiProjectScenario) => void;
}) {
  const { scene } = dialog;
  const existingRequirement =
    scene?.requirementBasis?.requirementId ??
    navigation.find((requirement) =>
      requirement.versionIds.some(
        (versionId) => versionId === scene?.requirementVersionId,
      ),
    )?.id;
  const [title, setTitle] = useState(scene?.title ?? '');
  const [objective, setObjective] = useState(scene?.content.objective ?? '');
  const [preconditions, setPreconditions] = useState(
    scene?.content.sharedPreconditions.join('\n') ?? '',
  );
  const [requirementId, setRequirementId] = useState(
    scene ? existingRequirement : suggestedRequirementId,
  );
  const target = navigation.find((item) => item.id === requirementId);
  const [moduleId, setModuleId] = useState(dialog.moduleId);
  const chooseModule =
    !!target && (!scene || requirementId !== existingRequirement);
  const modules = chooseModule
    ? Array.from(
        new Map(
          scenarios
            .filter(
              (item) =>
                !item.removedAt &&
                target.versionIds.includes(item.requirementVersionId ?? ''),
            )
            .flatMap((item) =>
              item.module ? [[item.module.id, item.module] as const] : [],
            ),
        ).values(),
      )
    : [];
  const needsModule = modules.length > 0;
  const selectedModule = modules.find((item) => item.id === moduleId);
  const [dirty, setDirty] = useState(false);
  const command = useBusinessCommand(dialog.session);
  const disabled = command.pending || command.uncertain;
  async function submit() {
    const result = await command.run((commandId) => {
      const content = {
        title,
        objective,
        sharedPreconditions: preconditions
          .split('\n')
          .map((row) => row.trim())
          .filter(Boolean),
        basisRefs: scene?.content.basisRefs ?? [],
        requirementVersionId:
          scene && requirementId === existingRequirement
            ? scene.requirementVersionId
            : null,
      };
      const input = scene
        ? {
            op: 'revise-scenario',
            ...apiAutomationReviseScenarioInputSchema.parse({
              commandId,
              assetId: scene.id,
              baseRevisionId: scene.revisionId,
              rowVersion: scene.rowVersion,
              content,
              ...(requirementId &&
                requirementId !== existingRequirement && { requirementId }),
              ...(selectedModule && { moduleId: selectedModule.id }),
            }),
          }
        : {
            op: 'create-scenario',
            ...apiAutomationCreateScenarioInputSchema.parse({
              commandId,
              content,
              ...(requirementId && { requirementId }),
              ...(selectedModule && { moduleId: selectedModule.id }),
            }),
          };
      return api(
        path,
        { method: 'POST', body: input },
        apiProjectScenarioSchema,
      );
    });
    if (result) onSaved(result);
  }
  return (
    <CommandDialog
      open
      dirty={dirty}
      command={command}
      title={scene ? '编辑场景' : '新建项目场景'}
      onSave={() => void submit()}
      onClose={onClose}
      allowSave={Boolean(
        title.trim() && objective.trim() && (!needsModule || selectedModule),
      )}
    >
      <div className="api-catalog-stack">
        <label className="api-catalog-form-field">
          <span>场景名称</span>
          <Input
            disabled={disabled}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label className="api-catalog-form-field">
          <span>场景说明</span>
          <Input.TextArea
            disabled={disabled}
            value={objective}
            onChange={(event) => {
              setObjective(event.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label className="api-catalog-form-field">
          <span>公共前置条件</span>
          <Input.TextArea
            disabled={disabled}
            value={preconditions}
            onChange={(event) => {
              setPreconditions(event.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label className="api-catalog-form-field">
          <span>关联需求（可选）</span>
          <Select
            labelRender={businessOptionLabel}
            allowClear
            showSearch
            optionFilterProp="label"
            disabled={disabled}
            value={requirementId}
            options={navigation
              .filter(
                (item) => !item.archived || item.id === existingRequirement,
              )
              .map((item) => ({ value: item.id, label: item.title }))}
            onChange={(value: string | undefined) => {
              setRequirementId(value);
              setModuleId(undefined);
              setDirty(true);
            }}
          />
        </label>
        {needsModule && (
          <label className="api-catalog-form-field">
            <span>所属模块</span>
            <Select
              labelRender={businessOptionLabel}
              value={selectedModule?.id ?? null}
              placeholder="选择模块"
              disabled={disabled}
              onChange={(id: string) => {
                setModuleId(id);
                setDirty(true);
              }}
              options={modules.map((item) => ({
                value: item.id,
                label: item.title,
              }))}
            />
          </label>
        )}
        {scene && scene.module && !chooseModule && (
          <p className="caption">所属模块 · {scene.module.title}</p>
        )}
        {requirementId && (
          <Button
            href={publicLink(
              requirementMaterialsHref(projectId, requirementId),
            )}
          >
            查看当前需求资料
          </Button>
        )}
      </div>
    </CommandDialog>
  );
}
