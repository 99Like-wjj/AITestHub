import {
  businessOptionLabel,
  humanText,
  diagnosticNumber,
  businessNumber,
  routeLocation,
  publicLink,
} from './business-numbers';
import { compactSelectAlign } from './compact-select';
import { createPortal } from 'react-dom';
import {
  useLibraryRead,
  useLibraryPaging,
  ApiLibraryResults,
  ApiRevisionDetails,
} from './api-library-results';
import {
  catalogDirectorySchema,
  catalogPageSchema,
} from '../../../packages/contracts/src/api-library-query';
import { InlineNotice } from './inline-notice';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Table,
  Tabs,
  Tag,
} from 'antd';
import {
  DownloadOutlined,
  EditOutlined,
  ClockCircleOutlined,
  ThunderboltOutlined,
  MoreOutlined,
  ReloadOutlined,
  PlusOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  apiCatalogCreateInputSchema,
  apiCatalogCloneDraftInputSchema,
  apiCatalogDiagnosticDraftInputSchema,
  apiCatalogSourceDraftSchema,
  apiCatalogGetResultSchema,
  apiCatalogMockResultSchema,
  apiCatalogMockInputSchema,
  apiCatalogNodeSchema,
  apiCatalogOrganizeInputSchema,
  apiCatalogReviseInputSchema,
  apiCatalogExportInputSchema,
  apiCatalogExportResultSchema,
  apiInterfaceMethodSchema,
  type ApiCatalogGetResult,
  type ApiCatalogNode,
  type ApiCatalogSourceDraft,
  type ApiInterfaceDefinition,
} from '../../../packages/contracts/src/api-catalog';
import { idSchema } from '../../../packages/contracts/src/base';
import { z } from 'zod';
import { api, describeError } from './api';
import { EditorDrawer } from './editor-drawer';
import { useConfirmation } from './confirmation';
import {
  ApiCatalogDefinitionEditor,
  buildCatalogDefinition,
  makeCatalogDraft,
  statusLabels,
} from './api-catalog-definition';
import { ApiCatalogImportDialog } from './api-catalog-import';
import { ApiDirectoryActions } from './api-directory-actions';
import { describeApiInputError } from './api-input-feedback';
import { ApiScriptLibraryPanel } from './api-script-library';
import { CatalogDiagnosticLookup } from './api-draft-debugger';
import { ApiStageFields } from './api-stage-fields';
import {
  apiNoStages,
  type ApiCatalogStageProvider,
  type ApiStageSettings,
} from '../../../packages/contracts/src/api-stage-actions';
import { CommandDialog, useBusinessCommand } from './business-command';
import {
  ExplorerTree,
  findExplorerPath,
  useExplorerSearch,
  type ExplorerNode,
} from './explorer-tree';
import {
  registerNavigationBlocker,
  requestNavigation,
} from './navigation-guard';
import { PageHeading } from './page-heading';
import { ResultFilters, noMatchingResultsHint } from './result-list';
import { RequirementDirectory } from './requirement-directory';
import { BeijingTime } from './beijing-time';
import type { Project } from './types';
import { canEditProjectAssets } from './project-access';
import './api-assets-workbench.css';
import './night-api.css';

type CatalogTab =
  'document' | 'edit' | 'debug' | 'cases' | 'mock' | 'revisions';
const allowedTabs: CatalogTab[] = [
  'document',
  'edit',
  'debug',
  'cases',
  'mock',
  'revisions',
];
type EditKind = ApiCatalogNode['kind'];
type ApiAssetView = 'catalog' | 'scripts' | 'database-reads';
const apiAssetViews: ApiAssetView[] = ['catalog', 'scripts', 'database-reads'];
type DiagnosticOrigin = { runId: string; attemptId: string };
type Dialog = { session: string } & (
  | {
      kind: 'create';
      nodeKind: EditKind;
      parentId?: string | undefined;
      source?: ApiCatalogSourceDraft;
    }
  | {
      kind: 'organize';
      node: ApiCatalogNode;
      directoryStages?: ApiStageSettings | null | undefined;
      directoryProviders?: ApiCatalogStageProvider[] | undefined;
    }
  | { kind: 'import' }
  | { kind: 'diagnostic'; origin: DiagnosticOrigin }
);

function query() {
  return new URLSearchParams(routeLocation.hash.split('?')[1]);
}
function readApiAssetView(): ApiAssetView {
  if (routeLocation.hash.split('?')[0] === '#api-scripts') return 'scripts';
  const value = query().get('assetTab');
  return apiAssetViews.find((view) => view === value) ?? 'catalog';
}
function apiAssetHash(projectId: string, view: ApiAssetView) {
  const params = query();
  params.set('projectId', projectId);
  params.set('assetTab', view);
  for (const key of [
    'nodeId',
    'endpointId',
    'revisionId',
    'tab',
    'diagnosticRunId',
    'diagnosticAttemptId',
  ])
    params.delete(key);
  return `#api-catalog?${params.toString()}`;
}
function routeState(projectId: string) {
  const location = query();
  if (location.has('projectId') && location.get('projectId') !== projectId)
    return {
      id: null,
      revisionId: undefined,
      tab: 'document' as CatalogTab,
      runId: undefined,
      attemptId: undefined,
    };
  const rawTab = location.get('tab');
  return {
    id:
      idSchema.safeParse(location.get('nodeId') ?? location.get('endpointId'))
        .data ?? null,
    revisionId: idSchema.safeParse(location.get('revisionId')).data,
    tab: allowedTabs.find((tab) => tab === rawTab) ?? 'document',
    runId: idSchema.safeParse(location.get('diagnosticRunId')).data,
    attemptId: idSchema.safeParse(location.get('diagnosticAttemptId')).data,
  };
}
function nodeTitle(kind: EditKind) {
  return kind === 'module'
    ? '产品模块'
    : kind === 'folder'
      ? '功能目录'
      : '接口';
}
function treeNodes(
  nodes: readonly ApiCatalogNode[],
  counts: Record<string, number>,
) {
  const byParent = new Map<string | null, ApiCatalogNode[]>();
  for (const node of nodes) {
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }
  function branch(parentId: string | null): ExplorerNode[] {
    return (byParent.get(parentId) ?? []).flatMap((node): ExplorerNode[] => {
      const core = {
        id: node.id,
        title: node.title,
        archived: node.archivedAt !== null,
      };
      if (node.kind === 'interface')
        return [
          {
            ...core,
            kind: 'endpoint',
            detail: node.method ?? '接口',
            searchText: [node.path, node.serviceKey, ...node.tags].join(' '),
          },
        ];
      const children = branch(node.id);
      const count = counts[node.id] ?? 0;
      return [{ ...core, count, children, hasUnloadedChildren: count > 0 }];
    });
  }
  return [
    {
      id: 'all',
      title: '全部接口',
      count: counts.all ?? 0,
      kind: 'all' as const,
    },
    ...branch(null),
  ];
}
function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = window.document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ApiCatalogPage({
  project,
  userId,
  onNavigate,
}: {
  project: Project;
  userId: string;
  onNavigate: (hash: string) => void;
}) {
  const [assetView, setAssetView] = useState(readApiAssetView);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const sync = () => setAssetView(readApiAssetView());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    if (routeLocation.hash.split('?')[0] !== '#api-scripts') return;
    onNavigate(apiAssetHash(project.id, 'scripts'));
  }, [onNavigate, project.id]);
  function changeAssetView(view: string) {
    const picked = apiAssetViews.find((item) => item === view);
    if (!picked) return;
    requestNavigation(() => {
      setAssetView(picked);
      onNavigate(apiAssetHash(project.id, picked));
    });
  }
  return (
    <>
      <PageHeading
        primaryLayout
        title="接口管理"
        actions={
          assetView === 'catalog' ? <div ref={setToolbarHost} /> : undefined
        }
      />
      <Tabs
        className="night-api-catalog-tabs"
        tabBarExtraContent={
          <Button
            icon={<ThunderboltOutlined />}
            onClick={() =>
              requestNavigation(() =>
                onNavigate(
                  '#api-regression?' +
                    new URLSearchParams({ projectId: project.id }),
                ),
              )
            }
          >
            自动化测试
          </Button>
        }
        activeKey={assetView}
        destroyOnHidden={false}
        onChange={changeAssetView}
        items={[
          {
            key: 'catalog',
            label: '接口目录',
            children: (
              <ApiCatalogView
                toolbarHost={toolbarHost}
                project={project}
                userId={userId}
                onNavigate={onNavigate}
              />
            ),
          },
          {
            key: 'scripts',
            label: '共享脚本',
            children: <ApiScriptLibraryPanel project={project} tab="scripts" />,
          },
          {
            key: 'database-reads',
            label: '数据库只读定义',
            children: (
              <ApiScriptLibraryPanel project={project} tab="database-reads" />
            ),
          },
        ]}
      />
    </>
  );
}

function ApiCatalogView({
  project,
  userId,
  onNavigate,
  toolbarHost,
}: {
  project: Project;
  userId: string;
  toolbarHost: HTMLDivElement | null;
  onNavigate: (hash: string) => void;
}) {
  const { message } = App.useApp();
  const confirm = useConfirmation();
  const [route, setRoute] = useState(() => routeState(project.id));
  const [search, setSearch] = useExplorerSearch(
    `explorer:catalog:${userId}:${project.id}:search`,
  );
  const [method, setMethod] = useState<ApiInterfaceDefinition['method']>();
  const [status, setStatus] = useState<ApiInterfaceDefinition['status']>();
  const [tag, setTag] = useState<string>();
  const filtered = Boolean(method || status || tag || search.trim());
  const [checked, setChecked] = useState<string[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const lastDirectory = useRef<string | null>(null);
  const selectionScope = useRef<string | null>(null);
  const [details, setDetails] = useState<ApiCatalogGetResult>();

  const [detailError, setDetailError] = useState<string>();
  const [savedRevision, setSavedRevision] = useState<ApiCatalogNode>();

  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const [history, setHistory] = useState(false);
  const [draft, setDraft] = useState(() => makeCatalogDraft());
  const [savedDraft, setSavedDraft] = useState(draft);
  const [restoredFrom, setRestoredFrom] =
    useState<NonNullable<ApiCatalogGetResult['revision']>>();
  const dirty =
    Boolean(restoredFrom) ||
    JSON.stringify(draft) !== JSON.stringify(savedDraft);
  const [cloning, setCloning] = useState(false);
  const revision = details?.revision;
  const base = `/projects/${project.id}/api-catalog`;
  const filters = { includeArchived, search, method, status, tag };
  const directory = useLibraryRead(
    base + '/directory',
    {
      ...filters,
      expanded: expanded.filter((id) => idSchema.safeParse(id).success),
      selectedId: route.id ?? undefined,
    },
    catalogDirectorySchema,
    reload,
  );
  const index = directory.data ?? directory.previous;
  const nodes = index?.nodes ?? [];
  const byId = useMemo(
    () => new Map(index?.nodes.map((node) => [node.id, node])),
    [index],
  );
  const loading = directory.pending && !index;
  const error = directory.error;
  const selected =
    nodes.find((node) => node.id === route.id) ??
    (details?.node.id === route.id ? details.node : undefined);
  const folder =
    selected?.kind === 'folder'
      ? selected.id
      : selected?.kind === 'interface'
        ? selected.parentId
        : undefined;
  const folders = nodes.filter(
    (node) => node.kind === 'folder' && !node.archivedAt,
  );
  const tester = project.roles.includes('tester');
  const allowed = canEditProjectAssets(project);

  const save = useBusinessCommand(
    revision
      ? `${project.id}:${revision.id}:${details?.node.rowVersion}`
      : null,
  );
  const tree = useMemo(
    () => treeNodes(index?.nodes ?? [], index?.counts ?? {}),
    [index],
  );
  const browsing =
    !route.id || Boolean(selected && selected.kind !== 'interface');
  const preview =
    selected?.kind === 'interface' &&
    route.tab === 'document' &&
    !route.revisionId &&
    !dirty;
  const showResults = browsing || preview;
  const directoryId = preview ? lastDirectory.current : route.id;
  const directoryNode = directoryId ? byId.get(directoryId) : undefined;
  const queryInput = { ...filters, directoryId: directoryId ?? undefined };
  const paging = useLibraryPaging(queryInput, showResults);
  const result = useLibraryRead(
    base + '/query',
    { ...queryInput, page: paging.page, pageSize: paging.size },
    catalogPageSchema,
    reload,
    showResults,
  );
  const resultsScope = JSON.stringify([
    paging.signature,
    paging.page,
    paging.size,
  ]);
  useEffect(() => {
    if (showResults && selectionScope.current !== resultsScope) {
      selectionScope.current = resultsScope;
      setChecked([]);
    }
  }, [showResults, resultsScope]);
  const crumbs = findExplorerPath(tree, route.id);

  useEffect(() => {
    const listener = () => setRoute(routeState(project.id));
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, [project.id]);
  useEffect(() => {
    setDetails(undefined);
    setDetailError(undefined);
    setRestoredFrom(undefined);
    if (!route.id) return;
    const controller = new AbortController();
    const version = route.revisionId
      ? `?revisionId=${encodeURIComponent(route.revisionId)}`
      : '';
    void api(
      `${base}/nodes/${route.id}${version}`,
      { signal: controller.signal },
      apiCatalogGetResultSchema,
    ).then(
      (result) => {
        if (!controller.signal.aborted) {
          setDetails(result);
          const loadedDraft = makeCatalogDraft(result.revision?.definition);
          setDraft(loadedDraft);
          setSavedDraft(loadedDraft);
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setDetailError(describeError(failure));
      },
    );
    return () => controller.abort();
  }, [base, route.id, route.revisionId, reload]);
  useEffect(() => {
    if (!dirty && !save.pending) return;
    return registerNavigationBlocker((proceed) => {
      if (save.pending) return;
      confirm({
        title: '放弃未保存的修改？',
        okText: '放弃修改',
        cancelText: '继续编辑',
        onOk: proceed,
      });
    });
  }, [dirty, save.pending, confirm]);

  function navigate(
    id: string | null,
    tab: CatalogTab = 'document',
    revisionId?: string,
  ) {
    const next = `#api-catalog?${new URLSearchParams({
      projectId: project.id,
      ...(id && { endpointId: id }),
      ...(revisionId && { revisionId }),
      ...(tab !== 'document' && { tab }),
    })}`;
    if (next !== routeLocation.hash) onNavigate(next);
  }
  function select(
    id: string | null,
    revisionId?: string,
    tab: CatalogTab = 'document',
  ) {
    if (
      id &&
      browsing &&
      (nodes.some((n) => n.id === id && n.kind === 'interface') ||
        result.data?.rows.some((n) => n.id === id))
    ) {
      lastDirectory.current = route.id;
      paging.remember(id);
    }
    if (id !== route.id || revisionId !== route.revisionId || tab !== route.tab)
      requestNavigation(() => navigate(id, tab, revisionId));
  }
  function create(nodeKind: EditKind, parentId?: string) {
    setDialog({
      kind: 'create',
      session: crypto.randomUUID(),
      nodeKind,
      parentId,
    });
  }
  // Opening a directory editor requires its own current stage definitions.
  // A context action must never borrow the currently selected node's settings.
  const [organizing, setOrganizing] = useState<string>();
  useEffect(() => {
    if (!organizing || !allowed) return;
    const controller = new AbortController();
    void api(
      base + '/nodes/' + organizing,
      { signal: controller.signal },
      apiCatalogGetResultSchema,
    ).then(
      (entry) => {
        if (controller.signal.aborted) return;
        setOrganizing(undefined);
        if (
          entry.node.id !== organizing ||
          entry.node.projectId !== project.id
        ) {
          void message.error('目录项已变化，请重新打开。');
          return;
        }
        setDialog({
          kind: 'organize',
          session: crypto.randomUUID(),
          node: entry.node,
          directoryStages: entry.directoryStages,
          directoryProviders: entry.directoryProviders,
        });
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setOrganizing(undefined);
        void message.error(describeError(failure));
      },
    );
    return () => controller.abort();
  }, [organizing, allowed, base, project.id, message]);
  useEffect(() => {
    setOrganizing(undefined);
  }, [route.id, route.revisionId]);
  function directoryActions(entry: ExplorerNode) {
    const node = byId.get(entry.id);
    if (!node || !allowed || save.pending || save.uncertain || route.revisionId)
      return null;
    const nextKind = node.kind === 'module' ? 'folder' : 'interface';
    function withDraft(action: () => void) {
      requestNavigation(() => {
        setDraft(savedDraft);
        setRestoredFrom(undefined);
        action();
      });
    }
    return (
      <ApiDirectoryActions
        title={node.title}
        create={
          node.kind !== 'interface' && !node.archivedAt
            ? {
                label: '新建' + nodeTitle(nextKind),
                run: () => withDraft(() => create(nextKind, node.id)),
              }
            : undefined
        }
        menu={[
          {
            label:
              node.kind === 'interface'
                ? '名称与归属'
                : '管理' + nodeTitle(node.kind),
            run: () => withDraft(() => setOrganizing(node.id)),
          },
          ...(node.kind === 'interface' && !node.archivedAt
            ? [
                {
                  label: '编辑接口定义',
                  run: () => select(node.id, undefined, 'edit'),
                },
              ]
            : []),
        ]}
      />
    );
  }
  function changed(node?: ApiCatalogNode) {
    setSavedDraft(draft);
    setRestoredFrom(undefined);
    setDialog(undefined);
    setReload((count) => count + 1);
    if (node) navigate(node.id, node.id === route.id ? route.tab : 'document');
  }
  async function saveRevision() {
    if (!details?.node.currentRevisionId || !revision) return;
    setSavedRevision(undefined);
    const result = await save.run((commandId) =>
      api(
        base,
        {
          method: 'POST',
          body: {
            op: 'revise',
            input: apiCatalogReviseInputSchema.parse({
              commandId,
              id: details.node.id,
              baseRevisionId: details.node.currentRevisionId,
              rowVersion: details.node.rowVersion,
              ...(restoredFrom && { restoredFromRevisionId: restoredFrom.id }),
              definition: buildCatalogDefinition(draft),
            }),
          },
        },
        apiCatalogNodeSchema,
      ),
    );
    if (result) {
      setSavedRevision(result);
      changed(result);
    }
  }
  function changeTab(tab: CatalogTab) {
    setRoute((prior) => ({ ...prior, tab }));
    const location = query();
    location.set('tab', tab);
    routeLocation.replaceState(null, '', '#api-catalog?' + location);
  }
  function restoreRevision(
    source: NonNullable<ApiCatalogGetResult['revision']>,
  ) {
    if (
      !allowed ||
      details?.node.archivedAt ||
      details?.node.id !== source.nodeId ||
      details.node.currentRevisionId === source.id ||
      save.pending ||
      save.uncertain
    )
      return;
    requestNavigation(() => {
      setRestoredFrom(source);
      setDraft(makeCatalogDraft(source.definition));
      changeTab('edit');
    });
  }
  function openRequestDebugger() {
    if (!details || !revision || !tester) return;
    const hash = `#api-regression?${new URLSearchParams({
      projectId: project.id,
      fromInterface: details.node.id,
      fromRevision: revision.id,
      create: 'debug',
    })}`;
    requestNavigation(() => onNavigate(hash));
  }
  const selectedPath = (node: ApiCatalogNode) => {
    const parent = nodes.find((item) => item.id === node.parentId);
    const module = nodes.find((item) => item.id === parent?.parentId);
    return [module?.title, parent?.title].filter(Boolean).join(' / ');
  };
  const isInterface = selected?.kind === 'interface';
  const isCurrent = Boolean(
    revision && revision.id === details?.node.currentRevisionId,
  );
  const tab = route.tab;
  useEffect(() => {
    if (allowed && !loading && folders.length && route.runId && route.attemptId)
      setDialog({
        session: crypto.randomUUID(),
        kind: 'diagnostic',
        origin: { runId: route.runId, attemptId: route.attemptId },
      });
  }, [allowed, loading, Boolean(folders.length), route.runId, route.attemptId]);
  function closeDiagnostic() {
    const location = query();
    location.delete('diagnosticRunId');
    location.delete('diagnosticAttemptId');
    routeLocation.replaceState(null, '', '#api-catalog?' + location);
    setRoute(routeState(project.id));
    setDialog(undefined);
  }
  function openSourceDraft(source: ApiCatalogSourceDraft) {
    closeDiagnostic();
    setDialog({
      session: crypto.randomUUID(),
      kind: 'create',
      nodeKind: 'interface',
      parentId: folder ?? undefined,
      source,
    });
  }
  async function cloneRevision() {
    if (!allowed || !revision || !details) return;
    const input = apiCatalogCloneDraftInputSchema.parse({
      interfaceId: details.node.id,
      revisionId: revision.id,
    });
    setCloning(true);
    try {
      openSourceDraft(
        await api(
          base,
          {
            method: 'POST',
            readOnly: true,
            body: { op: 'preview-clone', input },
          },
          apiCatalogSourceDraftSchema,
        ),
      );
    } catch (error) {
      void message.error(describeError(error));
    } finally {
      setCloning(false);
    }
  }
  return (
    <>
      {toolbarHost &&
        createPortal(
          <div className="toolbar api-asset-toolbar">
            <Button
              icon={<ClockCircleOutlined />}
              onClick={() => setHistory(true)}
            >
              请求历史
            </Button>
            <Button
              icon={<UploadOutlined />}
              disabled={!allowed || !folders.length}
              onClick={() =>
                setDialog({ kind: 'import', session: crypto.randomUUID() })
              }
            >
              导入 OpenAPI
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!allowed || !folders.length}
              onClick={() => create('interface', folder ?? undefined)}
            >
              新建接口
            </Button>
          </div>,
          toolbarHost,
        )}
      <div className="requirement-directory-layout api-assets-layout night-api-library">
        <RequirementDirectory
          title="接口目录"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="搜索模块、接口、方法或路径"
          archiveLabel="显示已归档接口"
          includeArchived={includeArchived}
          onIncludeArchivedChange={setIncludeArchived}
          action={
            <Button
              size="small"
              aria-label="新建产品模块"
              title="新建产品模块"
              icon={<PlusOutlined />}
              disabled={!allowed}
              onClick={() => create('module')}
            />
          }
        >
          {loading ? (
            <Skeleton active />
          ) : (
            <ExplorerTree
              onExpandedIdsChange={setExpanded}
              label="接口资产"
              nodes={tree}
              selected={route.id ?? 'all'}
              search={search}
              storageKey={`explorer:catalog:${userId}:${project.id}`}
              renderAction={directoryActions}
              onSelect={(id) => select(id === 'all' ? null : id)}
            />
          )}
        </RequirementDirectory>
        <div className="explorer-workspace-main api-catalog-stack">
          {isInterface && !preview && (
            <div>
              <Button
                size="small"
                onClick={() => select(lastDirectory.current)}
              >
                ← 返回查询结果
              </Button>
            </div>
          )}
          {crumbs.length > 0 && (
            <nav aria-label="当前接口路径" className="api-catalog-breadcrumb">
              <Button type="link" size="small" onClick={() => select(null)}>
                接口目录
              </Button>
              {crumbs.map((node) => (
                <span key={node.id}>
                  {' '}
                  <span aria-hidden>›</span>{' '}
                  {node.id === route.id ? (
                    <b>{node.title}</b>
                  ) : (
                    <Button
                      type="link"
                      size="small"
                      onClick={() => select(node.id)}
                    >
                      {node.title}
                    </Button>
                  )}
                </span>
              ))}
            </nav>
          )}
          {error && <Alert type="error" title={error} showIcon />}
          {detailError && (
            <Alert
              type={
                savedRevision?.id === route.id && !route.revisionId
                  ? 'warning'
                  : 'error'
              }
              title={
                savedRevision?.id === route.id && !route.revisionId
                  ? '接口已保存，页面暂未刷新。'
                  : detailError
              }
              showIcon
              action={
                savedRevision?.id === route.id &&
                !route.revisionId && (
                  <Button
                    size="small"
                    onClick={() => setReload((count) => count + 1)}
                  >
                    刷新接口
                  </Button>
                )
              }
            />
          )}
          {route.runId &&
            route.attemptId &&
            !loading &&
            (!allowed || !folders.length) && (
              <p className="caption">
                {!allowed
                  ? '创建接口需要项目测试角色。'
                  : '请先创建目标功能目录。'}
              </p>
            )}
          {showResults && (
            <section
              className="card api-catalog-detail night-api-query"
              data-preview={preview || undefined}
            >
              <header className="api-catalog-section-head">
                <div>
                  <h2 title={directoryNode?.title}>
                    {directoryNode?.title ?? '全部接口'}
                  </h2>
                </div>
                <Space wrap>
                  {directoryNode && (
                    <Button
                      disabled={!allowed || !!organizing}
                      onClick={() => setOrganizing(directoryNode.id)}
                    >
                      管理{nodeTitle(directoryNode.kind)}
                    </Button>
                  )}
                  {directoryNode && !directoryNode.archivedAt && (
                    <Button
                      icon={<PlusOutlined />}
                      disabled={!allowed}
                      onClick={() =>
                        create(
                          directoryNode.kind === 'module'
                            ? 'folder'
                            : 'interface',
                          directoryNode.id,
                        )
                      }
                    >
                      新建
                      {nodeTitle(
                        directoryNode.kind === 'module'
                          ? 'folder'
                          : 'interface',
                      )}
                    </Button>
                  )}
                  <Button
                    icon={<ReloadOutlined />}
                    loading={result.pending}
                    onClick={() => setReload((count) => count + 1)}
                  >
                    刷新
                  </Button>
                </Space>
              </header>
              <div className="api-catalog-stack">
                <ResultFilters
                  onReset={() => {
                    setMethod(undefined);
                    setStatus(undefined);
                    setTag(undefined);
                  }}
                  summary={
                    result.data ? `共 ${result.data.total} 个接口` : undefined
                  }
                >
                  <Select
                    allowClear
                    aria-label="按 HTTP 方法筛选"
                    classNames={{ popup: { root: 'compact-filter-options' } }}
                    popupMatchSelectWidth={140}
                    popupAlign={compactSelectAlign}
                    placeholder="HTTP 方法"
                    value={method}
                    onChange={setMethod}
                    options={apiInterfaceMethodSchema.options.map((value) => ({
                      value,
                      label: value,
                    }))}
                  />
                  <Select
                    allowClear
                    aria-label="按接口状态筛选"
                    classNames={{ popup: { root: 'compact-filter-options' } }}
                    popupMatchSelectWidth={148}
                    popupAlign={compactSelectAlign}
                    placeholder="状态"
                    value={status}
                    onChange={setStatus}
                    options={Object.entries(statusLabels).map(
                      ([value, label]) => ({ value, label }),
                    )}
                  />
                  <Select
                    allowClear
                    aria-label="按接口标签筛选"
                    classNames={{ popup: { root: 'compact-filter-options' } }}
                    popupMatchSelectWidth={178}
                    popupAlign={compactSelectAlign}
                    placeholder="标签"
                    value={tag}
                    onChange={setTag}
                    options={[...(index?.tags ?? [])].map((value) => ({
                      value,
                      label: value,
                    }))}
                  />
                  {checked.length > 0 && (
                    <Button type="link" onClick={() => setChecked([])}>
                      清空已选 {checked.length} 项
                    </Button>
                  )}
                </ResultFilters>
                <ApiLibraryResults<ApiCatalogNode>
                  activeId={preview ? route.id : null}
                  reply={result}
                  paging={paging}
                  unit="个接口"
                  groupOf={
                    directoryNode?.kind === 'module'
                      ? (row) => row.parentId
                      : undefined
                  }
                  groupTitle={(id) => nodes.find((n) => n.id === id)?.title}
                  checked={checked}
                  onChecked={setChecked}
                  emptyTitle={filtered ? '没有匹配的接口' : '暂无接口'}
                  emptyDescription={
                    filtered
                      ? noMatchingResultsHint
                      : !nodes.length && allowed
                        ? '点击接口目录旁的加号新建产品模块。'
                        : undefined
                  }
                  columns={[
                    {
                      title: '接口',
                      render: (_value, row) => (
                        <div className="night-api-record">
                          <span
                            className="night-api-method"
                            data-method={row.method}
                          >
                            {row.method}
                          </span>
                          <div className="night-api-name">
                            <Button
                              type="link"
                              size="small"
                              title={row.title}
                              onClick={() => select(row.id)}
                            >
                              {row.title}
                            </Button>
                            {row.archivedAt && <Tag>已归档</Tag>}
                            <small title={selectedPath(row)}>
                              {selectedPath(row)}
                            </small>
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: '路径',
                      width: '35%',
                      render: (_value, row) => (
                        <code
                          className="night-api-trim"
                          title={row.path ?? undefined}
                        >
                          {row.path}
                        </code>
                      ),
                    },
                    {
                      title: '修订',
                      width: 70,
                      className: 'api-library-revision',
                      render: (_value, row) => (
                        <ApiRevisionDetails
                          title={row.title}
                          revision={row.revisionNumber}
                          origin={selectedPath(row)}
                          request={[row.method, row.path]
                            .filter(Boolean)
                            .join(' ')}
                          updated={row.updatedAt}
                          tags={row.tags}
                          archived={!!row.archivedAt}
                        />
                      ),
                    },
                    ...(allowed
                      ? [
                          {
                            title: '操作',
                            width: 51,
                            render: (_value: unknown, row: ApiCatalogNode) =>
                              row.archivedAt ? null : (
                                <Button
                                  size="small"
                                  type="text"
                                  title="编辑接口"
                                  icon={<EditOutlined />}
                                  aria-label={`编辑接口：${row.title}`}
                                  onClick={() =>
                                    select(row.id, undefined, 'edit')
                                  }
                                />
                              ),
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            </section>
          )}
          {isInterface &&
            (details && details.node.id === route.id && revision ? (
              <section className="card api-catalog-detail">
                <header className="api-catalog-section-head">
                  <div>
                    <h2>{isCurrent ? details.node.title : revision.title}</h2>
                    <div className="row wrap caption">
                      <span
                        className="night-api-method"
                        data-method={revision.definition.method}
                      >
                        {revision.definition.method}
                      </span>
                      <code>{revision.definition.path}</code>
                      <Tag
                        color={
                          revision.definition.status === 'active'
                            ? 'green'
                            : 'default'
                        }
                      >
                        {statusLabels[revision.definition.status]}
                      </Tag>
                      r{revision.revisionNumber} ·{' '}
                      {revision.definition.serviceKey}
                      {dirty && <Tag color="gold">草稿未保存</Tag>}
                    </div>
                    {savedRevision?.id === details.node.id &&
                      savedRevision.currentRevisionId === revision.id &&
                      !dirty && (
                        <p className="caption" role="status">
                          接口已保存 · r{savedRevision.revisionNumber}
                        </p>
                      )}
                  </div>
                  <Space wrap>
                    {preview && (
                      <Button
                        type="text"
                        onClick={() => select(lastDirectory.current)}
                      >
                        收起文档
                      </Button>
                    )}
                    {allowed && (
                      <Dropdown
                        trigger={['click']}
                        menu={{
                          items: [
                            {
                              key: 'copy',
                              label: '复制此修订为接口草稿',
                              disabled:
                                !folders.length ||
                                save.pending ||
                                save.uncertain ||
                                cloning,
                              onClick: () =>
                                requestNavigation(() => void cloneRevision()),
                            },
                            {
                              key: 'rename',
                              label: '名称与归属',
                              disabled:
                                !isCurrent || save.pending || save.uncertain,
                              onClick: () =>
                                requestNavigation(() => {
                                  setDraft(savedDraft);
                                  setRestoredFrom(undefined);
                                  setDialog({
                                    session: crypto.randomUUID(),
                                    kind: 'organize',
                                    node: details.node,
                                  });
                                }),
                            },
                          ],
                        }}
                      >
                        <Button
                          icon={<MoreOutlined />}
                          loading={cloning}
                          aria-label="更多接口操作"
                        />
                      </Dropdown>
                    )}
                    {allowed &&
                      isCurrent &&
                      !details.node.archivedAt &&
                      tab !== 'edit' && (
                        <Button
                          type={dirty ? 'default' : 'primary'}
                          icon={<EditOutlined />}
                          onClick={() => {
                            if (preview) paging.remember(details.node.id);
                            changeTab('edit');
                          }}
                        >
                          编辑
                        </Button>
                      )}
                    {tab === 'edit' &&
                      allowed &&
                      !details.node.archivedAt &&
                      (isCurrent || restoredFrom) && (
                        <Button
                          disabled={save.pending || save.uncertain}
                          onClick={() =>
                            requestNavigation(() => {
                              setDraft(savedDraft);
                              setRestoredFrom(undefined);
                              changeTab('document');
                            })
                          }
                        >
                          取消编辑
                        </Button>
                      )}
                    {(tab === 'edit' || dirty) &&
                      allowed &&
                      !details.node.archivedAt &&
                      (isCurrent || restoredFrom) && (
                        <Button
                          type="primary"
                          disabled={
                            !allowed ||
                            details.node.archivedAt !== null ||
                            (!isCurrent && !restoredFrom) ||
                            !dirty ||
                            save.uncertain
                          }
                          loading={save.pending}
                          onClick={() => void saveRevision()}
                        >
                          保存接口
                        </Button>
                      )}
                  </Space>
                </header>
                <Tabs
                  activeKey={tab}
                  destroyOnHidden={false}
                  onChange={(key) => {
                    const picked = allowedTabs.find((tab) => tab === key);
                    if (picked) changeTab(picked);
                  }}
                  items={[
                    {
                      key: 'document',
                      label: '接口文档',
                      children: (
                        <div className="api-catalog-stack">
                          <DefinitionDocument
                            definition={revision.definition}
                            projectId={project.id}
                          />
                          <UsageList details={details} />
                          <CatalogExport
                            base={base}
                            nodeId={details.node.id}
                            revisionId={revision.id}
                          />
                        </div>
                      ),
                    },
                    {
                      key: 'edit',
                      label: '定义编辑',
                      children: (
                        <>
                          {save.error && !save.uncertain && (
                            <Alert type="error" title={save.error} showIcon />
                          )}
                          {save.uncertain && (
                            <Alert
                              type="warning"
                              title={humanText(
                                '原命令待核对 ' + save.commandId,
                              )}
                              description={save.error}
                              showIcon
                            />
                          )}
                          {(isCurrent || restoredFrom) &&
                          !details.node.archivedAt ? (
                            <>
                              {restoredFrom && (
                                <InlineNotice
                                  title={
                                    '恢复草稿来自 r' +
                                    restoredFrom.revisionNumber
                                  }
                                  description="保存后生成新修订。"
                                />
                              )}
                              <ApiCatalogDefinitionEditor
                                projectId={project.id}
                                draft={draft}
                                stageProviders={(restoredFrom
                                  ? details.directoryProviders
                                  : revision.stageProviders
                                ).filter(
                                  (provider) => provider.kind !== 'interface',
                                )}
                                disabled={
                                  !allowed || save.pending || save.uncertain
                                }
                                onChange={(value) => {
                                  setDraft(value);
                                }}
                              />
                            </>
                          ) : (
                            <InlineNotice title="当前为只读接口修订。" />
                          )}
                        </>
                      ),
                    },
                    {
                      key: 'debug',
                      label: '请求调试',
                      children: (
                        <div className="api-catalog-stack">
                          <div>
                            <Button
                              disabled={
                                !tester || Boolean(details.node.archivedAt)
                              }
                              type="primary"
                              onClick={openRequestDebugger}
                            >
                              配置并调试
                            </Button>
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'cases',
                      label: '单接口用例',
                      children: <UsageList details={details} single />,
                    },
                    {
                      key: 'mock',
                      label: 'Mock',
                      children: (
                        <CatalogMock
                          key={revision.id}
                          base={base}
                          details={details}
                        />
                      ),
                    },
                    {
                      key: 'revisions',
                      label: '修订与引用',
                      children: (
                        <div className="api-catalog-stack">
                          <section>
                            <h3>接口修订</h3>
                            <div className="row wrap">
                              {details.revisions.map((item) => (
                                <Button
                                  key={item.id}
                                  type={
                                    item.id === revision.id
                                      ? 'primary'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    select(details.node.id, item.id)
                                  }
                                >
                                  r{item.revisionNumber} ·{' '}
                                  <BeijingTime value={item.createdAt} />
                                </Button>
                              ))}
                            </div>
                          </section>
                          <CatalogRevisionComparison
                            key={revision.id}
                            path={base}
                            details={details}
                            {...(allowed &&
                              !details.node.archivedAt && {
                                onRestore: restoreRevision,
                              })}
                          />
                          <UsageList details={details} />
                          <CatalogExport
                            base={base}
                            nodeId={details.node.id}
                            revisionId={revision.id}
                          />
                        </div>
                      ),
                    },
                  ]}
                />
              </section>
            ) : (
              !detailError && (
                <Card>
                  <Skeleton active />
                </Card>
              )
            ))}
        </div>
      </div>
      {dialog?.kind === 'import' && (
        <ApiCatalogImportDialog
          key={dialog.session}
          session={dialog.session}
          path={base}
          projectId={project.id}
          folders={folders}
          parentId={folder ?? undefined}
          onClose={() => setDialog(undefined)}
          onApplied={(created) => changed(created[0])}
        />
      )}
      {organizing && (
        <Modal
          open
          title="读取目录项"
          footer={null}
          onCancel={() => setOrganizing(undefined)}
        >
          <Skeleton active />
        </Modal>
      )}
      {dialog?.kind === 'diagnostic' && (
        <CatalogDiagnosticSourceDialog
          key={dialog.session}
          base={base}
          origin={dialog.origin}
          onClose={closeDiagnostic}
          onDraft={openSourceDraft}
        />
      )}
      {dialog && (dialog.kind === 'create' || dialog.kind === 'organize') && (
        <CatalogNodeDialog
          projectId={project.id}
          canArchive={tester}
          key={dialog.session}
          dialog={dialog}
          base={base}
          nodes={nodes}
          onClose={() => setDialog(undefined)}
          onSaved={changed}
        />
      )}
      {history && (
        <EditorDrawer
          open
          title="请求历史"
          width={850}
          onCancel={() => setHistory(false)}
          footer={<Button onClick={() => setHistory(false)}>关闭</Button>}
        >
          {details?.usage.length ? (
            <div className="api-catalog-stack">
              <h3>使用此接口的用例</h3>
              {[
                ...new Map(
                  details.usage.map((item) => [item.caseId, item]),
                ).values(),
              ].map((item) => (
                <div className="api-catalog-usage-row" key={item.caseId}>
                  <span>{item.title}</span>
                  <Button
                    type="link"
                    href={publicLink(
                      `#api-regression?${new URLSearchParams({ projectId: item.projectId, caseId: item.caseId, history: '1', view: 'workbench' })}`,
                    )}
                  >
                    查看诊断记录
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <CatalogDiagnosticLookup
            onLookup={(kind, id) =>
              requestNavigation(() =>
                onNavigate(
                  '#api-regression?' +
                    new URLSearchParams({
                      projectId: project.id,
                      [kind === 'run' ? 'debugRunId' : 'debugCommandId']: id,
                    }),
                ),
              )
            }
          />
        </EditorDrawer>
      )}
    </>
  );
}

const revisionFieldLabels: Record<
  keyof ApiInterfaceDefinition | 'title' | 'stageProviders',
  string
> = {
  title: '接口名称',
  serviceKey: '服务键',
  method: '请求方法',
  path: '接口路径',
  status: '发布状态',
  description: '端点说明',
  tags: '标签',
  ownerId: '接口负责人',
  requirementVersionId: '关联需求版本',
  auth: '认证设置',
  parameters: '请求参数',
  requestBodies: '请求体',
  responses: '响应规范',
  models: '数据模型',
  mocks: 'Mock 规则',
  basisRefs: '来源依据',
  stageSettings: '前置与后置操作',
  stageProviders: '冻结的前后置策略',
};

function CatalogRevisionComparison({
  path,
  details,
  onRestore,
}: {
  path: string;
  details: ApiCatalogGetResult;
  onRestore?: (revision: NonNullable<ApiCatalogGetResult['revision']>) => void;
}) {
  const [target, setTarget] = useState<string | undefined>(() =>
    details.revision?.id !== details.node.currentRevisionId
      ? (details.node.currentRevisionId ?? undefined)
      : details.revisions.find((item) => item.id !== details.revision?.id)?.id,
  );
  const [compare, setCompare] = useState<ApiCatalogGetResult['revision']>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const revision = details.revision;
  useEffect(() => {
    setCompare(null);
    setError(undefined);
    setLoading(Boolean(target));
    if (!target) return;
    const controller = new AbortController();
    void api(
      `${path}/nodes/${details.node.id}?revisionId=${target}`,
      {
        signal: controller.signal,
      },
      apiCatalogGetResultSchema,
    )
      .then(
        (result) => {
          if (!controller.signal.aborted) setCompare(result.revision);
        },
        (failure: unknown) => {
          if (!controller.signal.aborted) setError(describeError(failure));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, details.node.id, target]);
  if (!revision || details.revisions.length < 2) return null;
  const snapshot = (item: NonNullable<ApiCatalogGetResult['revision']>) => ({
    title: item.title,
    ...item.definition,
    stageProviders: item.stageProviders,
  });
  const current = snapshot(revision);
  const other = compare ? snapshot(compare) : undefined;
  const keys = Object.keys(revisionFieldLabels) as Array<
    keyof typeof revisionFieldLabels
  >;
  const fields = other
    ? keys.filter(
        (key) => JSON.stringify(current[key]) !== JSON.stringify(other[key]),
      )
    : [];
  const restoreSource =
    revision.id !== details.node.currentRevisionId
      ? revision
      : compare?.id !== details.node.currentRevisionId
        ? compare
        : null;
  return (
    <section className="api-catalog-stack">
      <label className="api-catalog-form-field">
        <span>对比当前查看的 r{revision.revisionNumber}</span>
        <Select
          labelRender={businessOptionLabel}
          allowClear
          aria-label="选择对比修订"
          value={target}
          onChange={setTarget}
          loading={loading}
          placeholder="选择对比修订"
          options={details.revisions
            .filter((item) => item.id !== revision.id)
            .map((item) => ({
              value: item.id,
              label: 'r' + item.revisionNumber + ' · ' + item.title,
            }))}
        />
      </label>
      {onRestore && restoreSource && (
        <Button
          icon={<PlusOutlined />}
          onClick={() => onRestore(restoreSource)}
        >
          以此恢复为草稿 · r{restoreSource.revisionNumber}
        </Button>
      )}
      {error && <Alert type="error" title={error} />}
      {compare &&
        other &&
        (!fields.length ? (
          <p className="caption">定义及冻结策略无差异。</p>
        ) : (
          <>
            <p className="caption">
              r{compare.revisionNumber} 与 r{revision.revisionNumber}有{' '}
              {fields.length} 项差异
            </p>
            {fields.map((key) => (
              <details key={key}>
                <summary>{revisionFieldLabels[key]}</summary>
                <div className="api-catalog-form-grid">
                  <div>
                    <span className="caption">r{compare.revisionNumber}</span>
                    <pre className="api-catalog-result">
                      {humanText(
                        JSON.stringify(other[key], null, 2) ?? '未设置',
                      )}
                    </pre>
                  </div>
                  <div>
                    <span className="caption">r{revision.revisionNumber}</span>
                    <pre className="api-catalog-result">
                      {humanText(
                        JSON.stringify(current[key], null, 2) ?? '未设置',
                      )}
                    </pre>
                  </div>
                </div>
              </details>
            ))}
          </>
        ))}
    </section>
  );
}

function BodyDocumentation({
  body,
}: {
  body: ApiInterfaceDefinition['requestBodies'][number];
}) {
  return (
    <div className="stack">
      <b>{body.mediaType}</b>
      {body.schema !== undefined && (
        <pre className="api-catalog-result">
          {humanText(JSON.stringify(body.schema, null, 2))}
        </pre>
      )}
      {body.examples.map((example, index) => (
        <details key={example.name + ':' + index}>
          <summary>示例 · {example.name}</summary>
          {example.description && (
            <p className="caption">{example.description}</p>
          )}
          <pre className="api-catalog-result">
            {humanText(JSON.stringify(example.value, null, 2))}
          </pre>
        </details>
      ))}
    </div>
  );
}

function DefinitionDocument({
  definition,
  projectId,
}: {
  definition: ApiInterfaceDefinition;
  projectId: string;
}) {
  return (
    <div className="api-catalog-stack">
      <div className="api-catalog-summary">{definition.description || '—'}</div>
      <div className="api-catalog-form-grid">
        <div className="api-catalog-stack">
          <h3>请求定义</h3>
          <div className="row wrap">
            <span className="caption">
              {definition.auth.mode === 'inherit'
                ? '继承待配置（不选取环境中的其他账号）'
                : definition.auth.mode === 'none'
                  ? '无需认证'
                  : '项目账号用途'}
            </span>
          </div>
          <Table
            size="small"
            rowKey={(item) => item.location + ':' + item.name}
            dataSource={definition.parameters}
            pagination={false}
            columns={[
              { title: '来源', dataIndex: 'location' },
              { title: '参数', dataIndex: 'name' },
              {
                title: '类型',
                render: (_value, row) =>
                  row.schema &&
                  typeof row.schema !== 'boolean' &&
                  typeof row.schema.type === 'string'
                    ? row.schema.type
                    : '—',
              },
              {
                title: '必填',
                render: (_value, row) => (row.required ? '是' : '否'),
              },
              {
                title: '示例',
                render: (_value, row) =>
                  row.examples[0] ? (
                    <code title={row.description}>
                      {humanText(JSON.stringify(row.examples[0].value))}
                    </code>
                  ) : (
                    '—'
                  ),
              },
            ]}
          />
          {definition.requestBodies.map((body) => (
            <BodyDocumentation body={body} key={body.mediaType} />
          ))}
        </div>
        <div className="api-catalog-stack">
          <h3>响应规范</h3>
          {definition.responses.length ? (
            definition.responses.map((response) => (
              <div key={response.code}>
                <Tag color="green">{response.code}</Tag>
                {response.description}
                {response.headers.length > 0 && (
                  <div className="caption">
                    响应头：
                    {response.headers.map((header) => header.name).join('、')}
                  </div>
                )}
                {response.content.map((body) => (
                  <BodyDocumentation body={body} key={body.mediaType} />
                ))}
              </div>
            ))
          ) : (
            <p className="caption">暂无响应声明</p>
          )}
        </div>
      </div>
      {Object.entries(definition.models).map(([name, model]) => (
        <details key={name}>
          <summary>公共模型 · {name}</summary>
          <pre className="api-catalog-result">
            {humanText(JSON.stringify(model, null, 2))}
          </pre>
        </details>
      ))}
      {definition.basisRefs.length > 0 && (
        <section>
          <h3>定义来源</h3>
          <ul>
            {definition.basisRefs.map((basis, index) => (
              <li key={index}>
                {basis.description}{' '}
                {basis.kind === 'interfaceRevision' ? (
                  <a
                    href={publicLink(
                      '#api-catalog?' +
                        new URLSearchParams({
                          projectId,
                          endpointId: basis.interfaceId,
                          revisionId: basis.revisionId,
                        }),
                    )}
                  >
                    查看固定接口修订
                  </a>
                ) : basis.kind === 'diagnostic' ? (
                  <>
                    <a
                      href={publicLink(
                        '#api-regression?' +
                          new URLSearchParams({
                            projectId,
                            debugRunId: basis.runId,
                          }),
                      )}
                    >
                      查看原诊断
                    </a>{' '}
                    <code title={businessNumber(basis.attemptId)}>
                      步骤事实 {businessNumber(basis.attemptId)}
                    </code>
                  </>
                ) : basis.kind === 'material' ? (
                  <code title={businessNumber(basis.requirementVersionId)}>
                    需求材料 {businessNumber(basis.materialId)}
                  </code>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function UsageList({
  details,
  single = false,
}: {
  details: ApiCatalogGetResult;
  single?: boolean;
}) {
  const usage = details.usage.filter(
    (row) => !single || row.caseType === 'single',
  );
  return (
    <section>
      <h3>使用此接口的用例</h3>
      {usage.length ? (
        usage.map((item) => (
          <div
            key={item.caseId + ':' + item.interfaceRevisionId}
            className="api-catalog-usage-row"
          >
            <a
              href={publicLink(
                `#api-regression?${new URLSearchParams({ projectId: item.projectId, caseId: item.caseId, revisionId: item.caseRevisionId, view: 'workbench' })}`,
              )}
            >
              {item.title}
            </a>
            <code>{businessNumber(item.interfaceRevisionId)}</code>
          </div>
        ))
      ) : (
        <p className="caption">暂无用例引用。</p>
      )}
    </section>
  );
}

function CatalogDiagnosticSourceDialog({
  base,
  origin,
  onClose,
  onDraft,
}: {
  base: string;
  origin: DiagnosticOrigin;
  onClose: () => void;
  onDraft: (draft: ApiCatalogSourceDraft) => void;
}) {
  const [serviceKey, setServiceKey] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  async function read() {
    setPending(true);
    setError(undefined);
    try {
      const input = apiCatalogDiagnosticDraftInputSchema.parse({
        ...origin,
        serviceKey: serviceKey.trim(),
      });
      const draft = await api(
        base,
        {
          method: 'POST',
          readOnly: true,
          body: { op: 'preview-diagnostic', input },
        },
        apiCatalogSourceDraftSchema,
      );
      onDraft(draft);
    } catch (error) {
      setError(describeError(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal
      open
      title="从诊断创建接口草稿"
      okText="读取并预览"
      onOk={() => void read()}
      onCancel={onClose}
      confirmLoading={pending}
      closable={!pending}
      maskClosable={!pending}
      okButtonProps={{ disabled: !serviceKey.trim() }}
    >
      <div className="api-catalog-stack">
        {error && <Alert type="error" title={error} showIcon />}
        <p className="caption">
          诊断 {diagnosticNumber(origin.runId)} · 步骤事实{' '}
          {businessNumber(origin.attemptId)}
        </p>
        <label className="api-catalog-form-field">
          <span>应用到项目服务键</span>
          <Input
            aria-label="诊断接口服务键"
            autoComplete="off"
            maxLength={100}
            placeholder="例如 default"
            disabled={pending}
            value={serviceKey}
            onChange={(event) => setServiceKey(event.target.value)}
          />
        </label>
      </div>
    </Modal>
  );
}

function CatalogNodeDialog({
  dialog,
  base,
  projectId,
  canArchive,
  nodes,
  onSaved,
  onClose,
}: {
  dialog: Extract<Dialog, { kind: 'create' | 'organize' }>;
  base: string;
  projectId: string;
  canArchive: boolean;
  nodes: readonly ApiCatalogNode[];
  onSaved: (node: ApiCatalogNode) => void;
  onClose: () => void;
}) {
  const node = dialog.kind === 'organize' ? dialog.node : null;
  const nodeKind =
    dialog.kind === 'create' ? dialog.nodeKind : dialog.node.kind;
  const source = dialog.kind === 'create' ? dialog.source : undefined;
  const [title, setTitle] = useState(node?.title ?? source?.title ?? '');
  const [parent, setParent] = useState(
    (dialog.kind === 'create' ? dialog.parentId : dialog.node.parentId) ??
      undefined,
  );
  const [archived, setArchived] = useState(Boolean(node?.archivedAt));
  const [directoryStages, setDirectoryStages] = useState<ApiStageSettings>(
    () =>
      (dialog.kind === 'organize' ? dialog.directoryStages : null) ??
      apiNoStages,
  );
  const [stagesChanged, setStagesChanged] = useState(false);
  const [draft, setDraft] = useState(() =>
    makeCatalogDraft(source?.definition),
  );
  const [edited, setEdited] = useState(false);
  const command = useBusinessCommand(dialog.session);
  const busy = command.pending || command.uncertain;
  const options = nodes.filter(
    (item) =>
      !item.archivedAt &&
      item.kind === (nodeKind === 'folder' ? 'module' : 'folder'),
  );
  async function submit() {
    const response = await command.run((commandId) => {
      const input = node
        ? apiCatalogOrganizeInputSchema.parse({
            id: node.id,
            rowVersion: node.rowVersion,
            commandId,
            ...(title.trim() !== node.title && { title }),
            ...(parent !== undefined &&
              parent !== node.parentId && { parentId: parent }),
            ...(archived !== Boolean(node.archivedAt) && { archived }),
            ...(stagesChanged && { directoryStages }),
          })
        : apiCatalogCreateInputSchema.parse({
            commandId,
            kind: nodeKind,
            title,
            ...(nodeKind !== 'module' && { parentId: parent }),
            ...(nodeKind === 'interface' && {
              definition: buildCatalogDefinition(draft),
            }),
            ...(nodeKind !== 'interface' &&
              stagesChanged && { directoryStages }),
          });
      return api(
        base,
        { method: 'POST', body: { op: node ? 'organize' : 'create', input } },
        apiCatalogNodeSchema,
      );
    });
    if (response) onSaved(response);
  }
  return (
    <CommandDialog
      drawer
      open
      title={
        source
          ? '保存接口草稿'
          : node && nodeKind === 'interface'
            ? '名称与归属'
            : `${node ? '管理' : '新建'}${nodeTitle(nodeKind)}`
      }
      command={command}
      dirty={edited}
      width={nodeKind === 'interface' ? 850 : 590}
      onClose={onClose}
      onSave={() => void submit()}
      allowSave={Boolean(
        title.trim() && (nodeKind === 'module' || parent) && (!node || edited),
      )}
      saveLabel={
        node
          ? nodeKind === 'interface'
            ? '保存名称与归属'
            : '保存目录变更'
          : '创建'
      }
    >
      <div className="api-catalog-stack">
        {source &&
          (source.warnings.length ? (
            <InlineNotice
              title="请核对来源差异"
              description={source.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            />
          ) : (
            <small>来源修订已固定</small>
          ))}
        <label className="api-catalog-form-field">
          <span>{nodeTitle(nodeKind)}名称</span>
          <Input
            maxLength={200}
            disabled={busy}
            value={title}
            onChange={(event) => {
              setEdited(true);
              setTitle(event.target.value);
            }}
          />
        </label>
        {nodeKind !== 'module' && (
          <label className="api-catalog-form-field">
            <span>所属{nodeKind === 'folder' ? '产品模块' : '功能目录'}</span>
            <Select
              labelRender={businessOptionLabel}
              showSearch
              optionFilterProp="label"
              disabled={busy}
              value={parent ?? null}
              options={options.map((item) => ({
                value: item.id,
                label: [
                  nodes.find((parent) => parent.id === item.parentId)?.title,
                  item.title,
                ]
                  .filter(Boolean)
                  .join(' / '),
              }))}
              onChange={(value: string) => {
                setEdited(true);
                setParent(value);
              }}
            />
          </label>
        )}
        {node ? (
          <Checkbox
            checked={archived}
            disabled={busy || !canArchive}
            onChange={(event) => {
              setEdited(true);
              setArchived(event.target.checked);
            }}
          >
            归档此目录项
          </Checkbox>
        ) : (
          nodeKind === 'interface' && (
            <ApiCatalogDefinitionEditor
              projectId={projectId}
              draft={draft}
              disabled={busy}
              onChange={(value) => {
                setEdited(true);
                setDraft(value);
              }}
            />
          )
        )}
        {nodeKind !== 'interface' && (
          <ApiStageFields
            projectId={projectId}
            value={directoryStages}
            {...(dialog.kind === 'organize' &&
              dialog.directoryProviders && {
                providers: dialog.directoryProviders.filter(
                  (provider) => provider.id !== dialog.node.id,
                ),
              })}
            disabled={busy}
            onChange={(value) => {
              setDirectoryStages(value);
              setStagesChanged(true);
              setEdited(true);
            }}
          />
        )}
      </div>
    </CommandDialog>
  );
}

function CatalogMock({
  base,
  details,
}: {
  base: string;
  details: ApiCatalogGetResult;
}) {
  const definition = details.revision?.definition;
  const [path, setPath] = useState(definition?.path ?? '/');
  const [method, setMethod] = useState<ApiInterfaceDefinition['method']>(
    definition?.method ?? 'GET',
  );
  const [args, setArgs] = useState('{}');
  const [result, setResult] =
    useState<z.output<typeof apiCatalogMockResultSchema>>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  async function preview() {
    setPending(true);
    setResult(undefined);
    setError(undefined);
    try {
      const payload: unknown = JSON.parse(args);
      const params = z
        .strictObject({
          query: z.record(z.string(), z.string()).optional(),
          headers: z.record(z.string(), z.string()).optional(),
          body: z.json().optional(),
        })
        .parse(payload);
      const input = apiCatalogMockInputSchema.parse({
        ...params,
        path,
        method,
        revisionId: details.revision?.id,
      });
      const response = await api(
        base,
        {
          method: 'POST',
          readOnly: true,
          body: { op: 'preview-mock', id: details.node.id, input },
        },
        apiCatalogMockResultSchema,
      );
      setResult(response);
    } catch (failure) {
      setError(describeApiInputError(failure));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="api-catalog-stack">
      <h3>Mock 期望</h3>
      <ul>
        {definition?.mocks.map((item) => (
          <li key={item.name}>
            {item.name} · {item.enabled ? '启用' : '停用'} · 优先级{' '}
            {item.priority}
          </li>
        ))}
      </ul>
      <div className="row wrap">
        <Select
          aria-label="Mock 方法"
          value={method}
          onChange={setMethod}
          options={apiInterfaceMethodSchema.options.map((value) => ({
            value,
            label: value,
          }))}
        />
        <Input
          aria-label="Mock 路径"
          className="grow"
          value={path}
          onChange={(event) => setPath(event.target.value)}
        />
        <Button loading={pending} type="primary" onClick={() => void preview()}>
          预览模拟响应
        </Button>
      </div>
      <label className="api-catalog-form-field">
        <span>请求参数（query、headers、body）</span>
        <Input.TextArea
          className="api-catalog-code"
          value={args}
          autoSize={{ minRows: 3, maxRows: 10 }}
          onChange={(event) => setArgs(event.target.value)}
        />
      </label>
      {error && <Alert type="error" title={error} showIcon />}
      {result && (
        <>
          <Tag color="blue">
            Mock · {result.status} · {result.mediaType}
          </Tag>
          <pre className="api-catalog-result">
            {humanText(JSON.stringify(result.body, null, 2))}
          </pre>
        </>
      )}
    </div>
  );
}

function CatalogExport({
  base,
  nodeId,
  revisionId,
}: {
  base: string;
  nodeId: string;
  revisionId: string;
}) {
  const { message } = App.useApp();
  const [format, setFormat] =
    useState<z.output<typeof apiCatalogExportInputSchema>['format']>('openapi');
  const [pending, setPending] = useState(false);
  async function exportDefinition() {
    setPending(true);
    try {
      const result = await api(
        base,
        {
          method: 'POST',
          body: {
            op: 'export',
            id: nodeId,
            input: apiCatalogExportInputSchema.parse({ format, revisionId }),
          },
        },
        apiCatalogExportResultSchema,
      );
      download(result.fileName, result.mediaType, result.content);
    } catch (failure) {
      void message.error(describeError(failure));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="row wrap">
      <Select
        aria-label="导出接口格式"
        disabled={pending}
        value={format}
        onChange={setFormat}
        options={[
          { value: 'openapi', label: 'OpenAPI' },
          { value: 'markdown', label: 'Markdown' },
          { value: 'curl', label: 'cURL' },
        ]}
      />
      <Button
        icon={<DownloadOutlined />}
        loading={pending}
        onClick={() => void exportDefinition()}
      >
        导出此修订
      </Button>
    </div>
  );
}
