import {
  useLibraryRead,
  useLibraryPaging,
  ApiLibraryResults,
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
  Select,
  Skeleton,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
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
import { BeijingListTime } from './beijing-time';
import { ApiBatchDiagnostics } from './api-batch-diagnostics';
import { KnownDiagnostic } from './api-draft-debugger';
import type { Project } from './types';
import './api-assets-workbench.css';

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
type CreateKind = 'single' | 'scenario' | 'debug';

function routeState(projectId: string) {
  const url = new URLSearchParams(window.location.hash.split('?')[1]);
  const scoped = !url.has('projectId') || url.get('projectId') === projectId;
  const create = url.get('create');
  const debugRun = uuid(url.get('debugRunId'));
  const debugCommand = uuid(url.get('debugCommandId'));
  return {
    foreignDiagnostic: !scoped && Boolean(debugRun || debugCommand),
    caseId: scoped ? uuid(url.get('caseId')) : undefined,
    revisionId: scoped ? uuid(url.get('revisionId')) : undefined,
    sceneId: scoped ? uuid(url.get('sceneId')) : undefined,
    requirementId: scoped ? uuid(url.get('requirementId')) : undefined,
    versionId: scoped ? uuid(url.get('versionId')) : undefined,
    snapshot: scoped && url.get('basis') === 'snapshot',
    folder: scoped ? url.get('folder') : null,
    interfaceId:
      scoped && create === 'debug' ? uuid(url.get('fromInterface')) : undefined,
    interfaceRevisionId:
      scoped && create === 'debug' ? uuid(url.get('fromRevision')) : undefined,
    history: scoped && url.get('history') === '1',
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
function navigationNodes(
  list: List,
  navigation: Navigation,
  selectedRequirementId: string | undefined,
) {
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
        ...navigation
          .filter(
            (requirement) =>
              requirement.id === selectedRequirementId ||
              scenesByOwner.has(requirement.id),
          )
          .map((requirement): ExplorerNode => ({
            id: `requirement:${requirement.id}`,
            title: requirement.title,
            archived: requirement.archived,
            children: scenes(
              scenesByOwner.get(requirement.id) ?? [],
              `requirement-scene:${requirement.id}:`,
            ),
          })),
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
  const [sceneDialog, setSceneDialog] = useState<{
    session: string;
    scene?: ApiProjectScenario;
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
  const tree = useMemo(
    () => navigationNodes(list, navigation, ownerId),
    [list, navigation, ownerId],
  );
  const folder =
    route.folder ??
    (owningRequirement ? 'requirement:' + owningRequirement.id : 'all');
  const selected = route.caseId
    ? (ownerId ? `requirement-case:${ownerId}:` : 'case:') + route.caseId
    : route.sceneId
      ? (ownerId ? `requirement-scene:${ownerId}:` : 'scene:') + route.sceneId
      : folder;
  const crumbs = findExplorerPath(tree, selected);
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
  const paging = useLibraryPaging(queryInput, browsing);
  const result = useLibraryRead(
    path + '/query',
    { ...queryInput, page: paging.page, pageSize: paging.size },
    automationPageSchema,
    reload,
    browsing && !missingRequirement,
  );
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
      parent.title,
    ].join(' / ');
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
    if (hash !== window.location.hash) onNavigate(hash);
  }
  function openCase(id: string, revisionId?: string, requirementId = ownerId) {
    if (browsing) {
      lastList.current = location.hash || '#api-regression?folder=all';
      paging.remember(id);
    }
    requestNavigation(() =>
      navigate({
        caseId: id,
        view: 'workbench',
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
      if (key.startsWith('requirement-scene:')) {
        const [, requirementId, sceneId] = key.split(':');
        if (requirementId && sceneId) navigate({ requirementId, sceneId });
      } else if (key.startsWith('scene:')) navigate({ sceneId: key.slice(6) });
      else if (key.startsWith('requirement:')) {
        navigate({ requirementId: key.slice(12) });
      } else navigate({ folder: key });
    });
  }
  function create(kind: CreateKind) {
    requestNavigation(() =>
      navigate({
        create: kind,
        ...(route.sceneId && { sceneId: route.sceneId }),
        ...(ownerId && { requirementId: ownerId }),
      }),
    );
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
  useEffect(() => {
    if (route.caseId || route.create) window.scrollTo(0, 0);
  }, [route.caseId, route.create]);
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
      <PageHeading
        primaryLayout
        title="自动化测试"
        actions={
          diagnosticOnly ? null : (
            <>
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
                      ).then((value) => value.cases)
                    }
                  />
                )}
              <Button
                disabled={!writable || missingRequirement}
                icon={<PlusOutlined />}
                onClick={() =>
                  requestNavigation(() =>
                    setSceneDialog({ session: crypto.randomUUID() }),
                  )
                }
              >
                新建场景
              </Button>
              <Button
                disabled={!writable || missingRequirement}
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
      <div className="requirement-directory-layout api-assets-layout">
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
                size="small"
                icon={<PlusOutlined />}
                disabled={!writable}
                onClick={() =>
                  requestNavigation(() =>
                    setSceneDialog({ session: crypto.randomUUID() }),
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
              search={search}
            />
          )}
        </RequirementDirectory>
        <div className="explorer-workspace-main api-catalog-stack">
          {crumbs.some((item) => item.kind !== 'all') && (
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
          {(route.caseId || route.create) && (
            <div>
              <Button
                size="small"
                onClick={() =>
                  requestNavigation(() =>
                    onNavigate(
                      lastList.current ?? '#api-regression?folder=all',
                    ),
                  )
                }
              >
                ← 返回查询结果
              </Button>
            </div>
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
                    onClick={() => select('requirement:' + ownerId)}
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
                .filter((item) => !item.removedAt)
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
                  <Button href={requirementMaterialsHref(project.id, ownerId)}>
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
              {missingRequirement ? (
                <ResultListState
                  state="no-match"
                  title="请在目录中选择需求，或开启显示已归档需求。"
                  size="compact"
                />
              ) : (
                <ApiLibraryResults<
                  z.output<typeof automationPageSchema>['rows'][number]
                >
                  reply={result}
                  paging={paging}
                  unit="条用例"
                  groupOf={grouped ? (row) => row.parentId : undefined}
                  groupTitle={(id) =>
                    list.scenarios.find((s) => s.id === id)?.title
                  }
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
                        <>
                          <Button type="link" onClick={() => openCase(row.id)}>
                            {row.title}
                          </Button>
                          <RequirementBasisTag basis={row.requirementBasis} />
                          {!grouped &&
                            !route.sceneId &&
                            folder !== 'single' && (
                              <small className="api-library-origin">
                                {origin(row)}
                              </small>
                            )}
                        </>
                      ),
                    },
                    {
                      title: '类型',
                      width: 110,
                      render: (_value, row) => (
                        <Tag>{row.parentId ? '场景用例' : '单接口用例'}</Tag>
                      ),
                    },
                    {
                      title: '标签',
                      render: (_value, row) =>
                        (row.content.tags ?? []).map((label) => (
                          <Tag key={label}>{label}</Tag>
                        )),
                    },
                    {
                      title: '编辑修订',
                      width: 84,
                      className: 'api-library-revision',
                      render: (_value, row) => 'r' + row.revisionNo,
                    },
                    {
                      title: '最近修订',
                      width: 152,
                      render: (_value, row) => (
                        <BeijingListTime value={row.recentRevisionAt} />
                      ),
                    },
                    ...(writable
                      ? [
                          {
                            title: '操作',
                            width: 94,
                            render: (_value: unknown, row: ApiProjectCase) =>
                              row.removedAt ? null : (
                                <Button
                                  size="small"
                                  type="link"
                                  aria-label={`编辑用例：${row.title}`}
                                  onClick={() => openCase(row.id)}
                                >
                                  编辑用例
                                </Button>
                              ),
                          },
                        ]
                      : []),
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
              const query = new URLSearchParams(location.hash.split('?')[1]);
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
      {sceneDialog && (
        <SceneDialog
          key={sceneDialog.session}
          path={path}
          projectId={project.id}
          dialog={sceneDialog}
          navigation={navigation}
          suggestedRequirementId={ownerId}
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
  suggestedRequirementId,
  onClose,
  onSaved,
}: {
  path: string;
  projectId: string;
  dialog: { session: string; scene?: ApiProjectScenario };
  navigation: Navigation;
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
            }),
          }
        : {
            op: 'create-scenario',
            ...apiAutomationCreateScenarioInputSchema.parse({
              commandId,
              content,
              ...(requirementId && { requirementId }),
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
      allowSave={Boolean(title.trim() && objective.trim())}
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
              setDirty(true);
            }}
          />
        </label>
        {requirementId && (
          <Button href={requirementMaterialsHref(projectId, requirementId)}>
            查看当前需求资料
          </Button>
        )}
      </div>
    </CommandDialog>
  );
}
