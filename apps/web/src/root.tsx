import {
  businessOptionLabel,
  prepareBusinessRoute,
  routeLocation,
} from './business-numbers';
import { compactSelectAlign } from './compact-select';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ComponentRef, ErrorInfo, ReactNode } from 'react';
import {
  App as AntApp,
  Avatar,
  Button,
  ConfigProvider,
  Dropdown,
  Layout,
  Result,
  Select,
  Skeleton,
  Space,
  Typography,
  theme,
} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
  LogoutOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { meSchema } from '../../../packages/contracts/src/identity';
import { idSchema } from '../../../packages/contracts/src/base';
import { workspaceDraftKeySchema } from '../../../packages/contracts/src/workspace-drafts';
import {
  api,
  describeError,
  isSessionDenial,
  sessionDenialReason,
} from './api';
import {
  announceIdentityChange,
  subscribeIdentityChanges,
  setIdentityOwner,
  lastIdentityChangeReason,
  identityChangeNotice,
} from './identity-context';
import { useSessionRenewal } from './session-renewal';
import { AuthPage } from './auth';
import { IdentityCommandRecovery } from './identity-command-recovery';
import { roleLabels } from './types';
import type { Me } from './types';
import type { CaseScope } from './requirements';
import { NotificationBell, NotificationPanel } from './notifications';
import { ConfirmationProvider } from './confirmation';
import { projectSwitchOptions } from './project-switch-options';
import { AppIcon } from './app-icon';
import { AppearanceToggle } from './appearance-toggle';
import { saveWorkspacePreference } from './workspace-preferences';
import { nightTheme } from './night-theme';
import { hasNavigationBlocker, requestNavigation } from './navigation-guard';
import {
  ProjectRequiredPage,
  projectAvailability,
  projectAvailabilityTitle,
} from './project-availability';

const PersonalSettings = lazy(() =>
  import('./personal-settings').then((module) => ({
    default: module.PersonalSettings,
  })),
);
const ProjectConfigurationPage = lazy(() =>
  import('./test-configuration').then((module) => ({
    default: module.ProjectConfigurationPage,
  })),
);
const CreateProjectDialog = lazy(() =>
  import('./project-settings').then((module) => ({
    default: module.CreateProjectDialog,
  })),
);
const PlatformProjects = lazy(() =>
  import('./project-settings').then((module) => ({
    default: module.PlatformProjects,
  })),
);
const PlatformUsers = lazy(() =>
  import('./platform-users').then((module) => ({
    default: module.PlatformUsers,
  })),
);
const RequirementsPage = lazy(() =>
  import('./requirements').then((module) => ({
    default: module.RequirementsPage,
  })),
);
const PlatformModelSettings = lazy(() =>
  import('./model-settings').then((module) => ({
    default: module.PlatformModelSettings,
  })),
);
const AssetsPage = lazy(() =>
  import('./assets').then((module) => ({ default: module.AssetsPage })),
);
const PlansPage = lazy(() =>
  import('./plans').then((module) => ({ default: module.PlansPage })),
);
const ResultsPage = lazy(() =>
  import('./results').then((module) => ({ default: module.ResultsPage })),
);
const IssuesPage = lazy(() =>
  import('./issues').then((module) => ({ default: module.IssuesPage })),
);
const KnowledgePage = lazy(() =>
  import('./knowledge').then((module) => ({ default: module.KnowledgePage })),
);
const OverviewPage = lazy(() =>
  import('./overview').then((module) => ({ default: module.OverviewPage })),
);
const ExternalMcpDecisionsPage = lazy(() =>
  import('./external-mcp-settings').then((module) => ({
    default: module.ExternalMcpDecisionsPage,
  })),
);
const ApiWorkbenchPage = lazy(() =>
  import('./api-automation-page').then((module) => ({
    default: module.ApiAutomationPage,
  })),
);
const ApiCatalogPage = lazy(() =>
  import('./api-catalog-page').then((module) => ({
    default: module.ApiCatalogPage,
  })),
);
const PlatformUsagePanel = lazy(() =>
  import('./usage').then((module) => ({ default: module.PlatformUsagePanel })),
);

import {
  NightNavigation,
  pages,
  platformPages,
  ReturnToWork,
  SearchTrigger,
  QuickSearch,
  WorkbenchSwitch,
  workbenchTools,
  type RailMode,
} from './night-navigation';
const projectScopedPages = new Set([
  'overview',
  'requirements',
  'cases',
  'api-catalog',
  'api-regression',
  'plans',
  'reports',
  'issues',
  'knowledge',
  'settings',
]);
const pageKeys = new Set([
  ...pages.map(({ key }) => key),
  'platform-projects',
  'platform-users',
  'platform-models',
  'usage',
  'business-confirmations',
  'external-mcp',
  'personal-settings',
]);

const personalSettingsTabs = new Set([
  'memory',
  'agent-schedules',
  'profile',
  'security',
  'appearance',
  'chat-defaults',
  'usage',
  'archive',
  'resources',
  'keys',
  'models',
  'mcp',
  'external-keys',
]);

function readSettingsTab() {
  const tab = new URLSearchParams(routeLocation.hash.split('?')[1]).get('tab');
  return tab === null ? 'profile' : personalSettingsTabs.has(tab) ? tab : null;
}

function workspaceReturnHash(value: string | null) {
  const hash = value?.replace(/^#\/?/, '') ?? 'workspace';
  if (hash.split('?')[0] !== 'workspace') return '#workspace';
  const query = new URLSearchParams(hash.split('?')[1]);
  const result = new URLSearchParams();
  for (const key of ['conversationId', 'projectId']) {
    const id = idSchema.safeParse(query.get(key));
    if (id.success) result.set(key, id.data);
  }
  const draft = workspaceDraftKeySchema.safeParse(query.get('draft'));
  if (
    !result.has('conversationId') &&
    draft.success &&
    draft.data.startsWith('new:')
  )
    result.set('draft', draft.data);
  return `#workspace${result.size ? '?' + result.toString() : ''}`;
}

function readPage() {
  const candidate = routeLocation.hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  if (candidate === 'api-scripts') return 'api-catalog';
  if (
    candidate === 'cases' &&
    new URLSearchParams(routeLocation.hash.split('?')[1]).get('kind') === 'API'
  )
    return 'api-regression';
  return !candidate
    ? 'overview'
    : pageKeys.has(candidate)
      ? candidate
      : 'unavailable';
}
function readLinkedProjectId() {
  const parsed = idSchema.safeParse(
    new URLSearchParams(routeLocation.hash.split('?')[1]).get('projectId'),
  );
  return parsed.success ? parsed.data : null;
}

function readStandaloneRoute():
  | { kind: 'report' }
  | { kind: 'case' | 'issue' | 'builder'; projectId: string }
  | null {
  const page = readPage();
  const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
  if (page === 'reports')
    return ['reportId', 'resultId'].some(
      (key) => idSchema.safeParse(query.get(key)).success,
    )
      ? { kind: 'report' }
      : null;

  if (
    page === 'api-regression' &&
    (idSchema.safeParse(query.get('caseId')).success ||
      ['single', 'scenario', 'debug'].includes(query.get('create') ?? ''))
  ) {
    const projectId = idSchema.safeParse(query.get('projectId'));
    if (projectId.success)
      return { kind: 'builder', projectId: projectId.data };
  }
  const view = query.get('view');
  if (page === 'issues' && idSchema.safeParse(query.get('issueId')).success) {
    const projectId = idSchema.safeParse(query.get('projectId'));
    if (projectId.success) return { kind: 'issue', projectId: projectId.data };
  }
  if (page === 'cases' && (view === 'workbench' || view === 'meeting')) {
    const projectId = idSchema.safeParse(query.get('projectId'));
    const requirementId = idSchema.safeParse(query.get('requirementId'));
    if (projectId.success && requirementId.success)
      return { kind: 'case', projectId: projectId.data };
  }
  return null;
}

function readCaseScope(): CaseScope | null {
  if (readPage() !== 'cases') return null;
  const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
  const projectId = idSchema.safeParse(query.get('projectId'));
  const requirementId = idSchema.safeParse(query.get('requirementId'));
  const requirementVersionId = idSchema.safeParse(query.get('versionId'));
  const versionNo = Number(query.get('versionNo'));
  const kind = query.get('kind');
  const title = query.get('title');
  if (
    !projectId.success ||
    !requirementId.success ||
    !requirementVersionId.success ||
    !Number.isSafeInteger(versionNo) ||
    versionNo < 1 ||
    (kind !== 'UI' && kind !== 'API') ||
    !title ||
    title.length > 200
  )
    return null;
  return {
    projectId: projectId.data,
    requirementId: requirementId.data,
    requirementVersionId: requirementVersionId.data,
    versionNo,
    kind,
    title,
    ...(query.get('basis') === 'snapshot' && { historical: true }),
  };
}

const Workspace = lazy(() =>
  import('./workspace').then((module) => ({ default: module.Workspace })),
);

function SignedIn({
  dark,
  me,
  onRefresh,
  projectReadError,
  onProjectCreated,
  takeCreatedProject,
  onLogout,
  onPasswordChanged,
}: {
  dark: boolean;
  me: Me;
  onRefresh: () => Promise<void>;
  projectReadError: string | undefined;
  onProjectCreated: (projectId: string) => Promise<void>;
  takeCreatedProject: (account: Me) => string | undefined;
  onLogout: () => Promise<void>;
  onPasswordChanged: () => void;
}) {
  const [page, setPage] = useState(() =>
    !routeLocation.hash && !me.projects.length ? 'workspace' : readPage(),
  );
  const [standaloneRoute, setStandaloneRoute] = useState(readStandaloneRoute);
  const currentHash = useRef(routeLocation.hash);
  const workspaceMounted = useRef(page === 'workspace');
  const navigationGranted = useRef(false);
  const [projectId, setProjectId] = useState<string | null>(() => {
    const scope = readCaseScope();
    const linked = scope?.projectId ?? readLinkedProjectId();
    if (linked && me.projects.some((project) => project.id === linked))
      return linked;
    return me.workspacePreferences.projectId ?? me.projects[0]?.id ?? null;
  });
  const [workspacePersonal, setWorkspacePersonal] = useState(false);
  const projectVersion = useRef(me.workspacePreferences.projectVersion);
  const projectWrites = useRef(Promise.resolve());
  const selectionIntent = useRef(0);
  const [projectPreferenceError, setProjectPreferenceError] =
    useState<string>();
  useEffect(() => {
    projectVersion.current = Math.max(
      projectVersion.current,
      me.workspacePreferences.projectVersion,
    );
  }, [me.workspacePreferences.projectVersion]);
  const [createProjectOpen, setCreateProjectOpen] = useState<boolean>();
  const [projectSelectorOpen, setProjectSelectorOpen] = useState(false);
  const projectSelector = useRef<ComponentRef<typeof Select>>(null);
  const [refreshingProjects, setRefreshingProjects] = useState(false);
  const [workMode, setWorkMode] = useState<RailMode>('icons');
  const [platformMode, setPlatformMode] = useState<RailMode>('wide');
  const [searchOpen, setSearchOpen] = useState(false);
  const workReturn = useRef('#overview');
  useEffect(() => {
    const shortcut = (ev: KeyboardEvent) => {
      if (
        (ev.ctrlKey || ev.metaKey) &&
        ev.key.toLowerCase() === 'k' &&
        !ev.isComposing &&
        !document.querySelector(
          '.ant-modal-wrap:not([style*="display: none"]), .ant-drawer-open',
        )
      ) {
        ev.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const [settingsInitialTab, setSettingsInitialTab] = useState(readSettingsTab);
  const lastWorkspaceHash = useRef(
    readPage() === 'workspace'
      ? workspaceReturnHash(routeLocation.hash)
      : workspaceReturnHash(
          new URLSearchParams(routeLocation.hash.split('?')[1]).get('returnTo'),
        ),
  );
  const restoreWorkspaceFocus = useRef(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationUnread, setNotificationUnread] = useState<number | null>(
    null,
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [appearancePending, setAppearancePending] = useState(false);
  const appearanceSaving = useRef(false);
  const [caseScope, setCaseScope] = useState<CaseScope | null>(readCaseScope);
  const { message } = AntApp.useApp();
  const isWorkspace = page === 'workspace';
  const isPersonalSettings = page === 'personal-settings';
  const isPersonalToolPage =
    page === 'business-confirmations' || page === 'external-mcp';
  const selectedProject =
    me.projects.find((project) => project.id === projectId) ?? null;
  const standaloneWorkspace =
    (standaloneRoute?.kind === 'report' && selectedProject !== null) ||
    ((standaloneRoute?.kind === 'case' ||
      standaloneRoute?.kind === 'issue' ||
      standaloneRoute?.kind === 'builder') &&
      standaloneRoute.projectId === selectedProject?.id);
  const availability = projectAvailability(
    me.user.isPlatformAdmin,
    me.projects.length > 0,
  );
  const isPlatformPage = platformPages.some((item) => item.key === page);
  const railMode = isPlatformPage ? platformMode : workMode;
  const setRailMode = isPlatformPage ? setPlatformMode : setWorkMode;
  const currentLabel =
    pages.find(({ key }) => key === page)?.label ??
    {
      'platform-projects': '平台项目管理',
      'platform-users': '平台账号管理',
      'platform-models': '平台模型设置',
      usage: 'AI 使用监控',
      'business-confirmations': '个人空间',
      'external-mcp': '外部工具调用',
      'personal-settings': '个人设置',
    }[page] ??
    'AITestHub';

  useEffect(() => {
    const listener = () => {
      const nextHash = routeLocation.hash;
      if (
        !navigationGranted.current &&
        nextHash !== currentHash.current &&
        hasNavigationBlocker()
      ) {
        routeLocation.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}${currentHash.current}`,
        );
        requestNavigation(() => {
          navigationGranted.current = true;
          routeLocation.hash = nextHash;
        });
        return;
      }
      navigationGranted.current = false;
      const nextPage = readPage();
      const from =
        currentHash.current.replace(/^#\/?/, '').split('?')[0] || 'overview';
      if (
        platformPages.some((x) => x.key === nextPage) &&
        pageKeys.has(from) &&
        !platformPages.some((x) => x.key === from)
      )
        workReturn.current = currentHash.current || '#overview';
      currentHash.current = nextHash;

      setPage(nextPage);
      setStandaloneRoute(readStandaloneRoute());
      if (nextPage === 'workspace') workspaceMounted.current = true;
      else if (
        nextPage !== 'personal-settings' &&
        !platformPages.some((x) => x.key === nextPage)
      )
        workspaceMounted.current = false;
      if (nextPage === 'workspace')
        lastWorkspaceHash.current = workspaceReturnHash(nextHash);
      if (nextPage === 'personal-settings') {
        setSettingsInitialTab(readSettingsTab());
        lastWorkspaceHash.current = workspaceReturnHash(
          new URLSearchParams(nextHash.split('?')[1]).get('returnTo'),
        );
      }
      const scope = readCaseScope();
      if (
        scope &&
        me.projects.some((project) => project.id === scope.projectId)
      ) {
        setProjectId(scope.projectId);
        setCaseScope(scope);
      } else setCaseScope(null);
      const linked = readLinkedProjectId();
      if (linked && me.projects.some((project) => project.id === linked)) {
        setProjectId(linked);
        setWorkspacePersonal(false);
      }
    };
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, [me.projects]);
  useEffect(() => {
    function followPersonalTarget() {
      const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
      if (readPage() === 'workspace' && query.get('panel') === 'resources') {
        openSettings('resources');
      }
    }
    followPersonalTarget();
    window.addEventListener('hashchange', followPersonalTarget);
    return () => window.removeEventListener('hashchange', followPersonalTarget);
  }, []);
  useEffect(() => {
    if (!isWorkspace || !restoreWorkspaceFocus.current) return;
    restoreWorkspaceFocus.current = false;
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-workspace-account]')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isWorkspace]);
  useEffect(() => {
    if (projectId && !me.projects.some((project) => project.id === projectId))
      setProjectId(
        me.workspacePreferences.projectId ?? me.projects[0]?.id ?? null,
      );
  }, [me.projects, me.workspacePreferences.projectId, projectId]);
  useEffect(() => {
    setCaseScope((scope) => (scope?.projectId === projectId ? scope : null));
  }, [projectId]);

  function navigate(key: string, scope?: CaseScope | null) {
    const selectedScope =
      scope === undefined ? (key === 'cases' ? caseScope : null) : scope;
    requestNavigation(() => {
      const nextHash =
        key === 'cases' && selectedScope
          ? `${selectedScope.kind === 'API' ? 'api-regression' : key}?${new URLSearchParams(
              {
                projectId: selectedScope.projectId,
                requirementId: selectedScope.requirementId,
                ...(selectedScope.historical && {
                  versionId: selectedScope.requirementVersionId,
                  title: selectedScope.title,
                  versionNo: String(selectedScope.versionNo),
                  kind: selectedScope.kind,
                  basis: 'snapshot',
                }),
              },
            )}`
          : key;
      if (routeLocation.hash === `#${nextHash}`) return;
      navigationGranted.current = true;
      routeLocation.hash = nextHash;
    });
  }
  function openSettings(tab = 'profile') {
    requestNavigation(() => {
      const selectedTab = personalSettingsTabs.has(tab) ? tab : 'profile';
      if (readPage() === 'workspace')
        lastWorkspaceHash.current = workspaceReturnHash(routeLocation.hash);
      setSettingsInitialTab(selectedTab);
      const query = new URLSearchParams({
        tab: selectedTab,
        returnTo: lastWorkspaceHash.current.slice(1),
      });
      const hash = `#personal-settings?${query.toString()}`;
      if (routeLocation.hash === hash) return;
      navigationGranted.current = true;
      routeLocation.hash = hash;
    });
  }
  async function toggleAppearance() {
    if (appearanceSaving.current) return;
    appearanceSaving.current = true;
    setAppearancePending(true);
    try {
      await api('/me', {
        method: 'PUT',
        body: {
          displayName: me.user.displayName,
          theme: dark ? 'light' : 'dark',
          rowVersion: me.user.rowVersion,
        },
      });
      await onRefresh();
    } catch (error) {
      void message.error(describeError(error));
    } finally {
      appearanceSaving.current = false;
      setAppearancePending(false);
    }
  }
  function closeSettings() {
    requestNavigation(() => {
      restoreWorkspaceFocus.current = true;
      navigationGranted.current = true;
      routeLocation.hash = lastWorkspaceHash.current;
    });
  }
  function changeSettingsTab(tab: string) {
    if (!personalSettingsTabs.has(tab)) return;
    setSettingsInitialTab(tab);
    const query = new URLSearchParams({
      tab,
      returnTo: lastWorkspaceHash.current.slice(1),
    });
    const hash = `#personal-settings?${query.toString()}`;
    currentHash.current = hash;
    routeLocation.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${hash}`,
    );
  }
  function changeProject(value: string | null, explicit = false) {
    if (value !== null && !me.projects.some((project) => project.id === value))
      return;
    requestNavigation(() => {
      setWorkspacePersonal(value === null);
      if (value === null) return;
      setProjectId(value);
      if (explicit) {
        setProjectPreferenceError(undefined);
        const sequence = ++selectionIntent.current;
        const latest = () => sequence === selectionIntent.current;
        projectWrites.current = projectWrites.current.then(async () => {
          try {
            const receipt = await saveWorkspacePreference(
              me.user.id,
              { kind: 'project', projectId: value },
              projectVersion.current,
              latest,
            );
            if (receipt)
              projectVersion.current = Math.max(
                projectVersion.current,
                receipt.version,
              );
          } catch (failure) {
            if (latest())
              setProjectPreferenceError(
                '项目已切换，上次项目偏好保存失败。' + describeError(failure),
              );
          }
        });
      }
      const linked = readLinkedProjectId();
      if (page === 'cases') setCaseScope(null);
      if (
        page === 'cases' ||
        (explicit && page !== 'workspace' && linked && linked !== value) ||
        (explicit && standaloneRoute?.kind === 'report' && !selectedProject)
      ) {
        routeLocation.hash = page;
      }
    });
  }
  useEffect(() => {
    const created = takeCreatedProject(me);
    if (created) changeProject(created, true);
  }, [me, takeCreatedProject]);

  async function retryProjects() {
    setRefreshingProjects(true);
    try {
      await onRefresh();
    } catch {
      // Root retains the last confirmed account and displays the read error.
    } finally {
      setRefreshingProjects(false);
    }
  }

  const projectSelect = me.projects.length ? (
    <Select
      labelRender={businessOptionLabel}
      ref={projectSelector}
      aria-label="当前项目"
      className="project-select"
      classNames={{ popup: { root: 'project-switch-options' } }}
      variant="borderless"
      suffixIcon={<AppIcon name="down" />}
      value={selectedProject?.id ?? null}
      options={projectSwitchOptions(me.projects).map(
        ({ id, label, description }) => ({
          value: id,
          name: label,
          label: description ? `${label} · ${description}` : label,
          description,
        }),
      )}
      optionLabelProp="name"
      optionRender={({ data }) => (
        <span className="project-switch-option" title={data.label}>
          <span>{data.name}</span>
          {data.description && <small>{data.description}</small>}
        </span>
      )}
      popupMatchSelectWidth={256}
      popupAlign={compactSelectAlign}
      listHeight={224}
      showSearch={{
        filterOption: (query, option) =>
          option?.label
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()) ?? false,
      }}
      notFoundContent="未找到匹配项目"
      placeholder={projectAvailabilityTitle('select')}
      onChange={(value: string) => changeProject(value, true)}
      open={projectSelectorOpen}
      onOpenChange={setProjectSelectorOpen}
    />
  ) : (
    <span className="project-context-status">
      {projectReadError
        ? '项目暂不可读取'
        : projectAvailabilityTitle(availability)}
    </span>
  );

  const accountMenu = [
    { key: 'settings', label: '个人设置', icon: <SettingOutlined /> },
    {
      key: 'external-mcp',
      label: '外部工具调用',
      icon: <AppIcon name="api" />,
    },
    ...(me.user.isPlatformAdmin
      ? [
          {
            key: 'platform-projects',
            label: '平台管理',
            icon: <AppIcon name="panel" />,
          },
        ]
      : []),

    {
      key: 'logout',
      label: '退出登录',
      icon: <LogoutOutlined />,
      disabled: loggingOut,
    },
  ];

  let content: ReactNode = null;
  const notificationBell = (
    <NotificationBell
      compact={!isWorkspace}
      unreadCount={notificationUnread}
      onClick={() => setNotificationsOpen(true)}
    />
  );
  if (page === 'workspace') content = null;
  else if (
    page === 'unavailable' ||
    (isPersonalSettings && settingsInitialTab === null)
  )
    content = (
      <Result
        status="404"
        title="此页面不可用"
        extra={
          <Button
            type="primary"
            icon={
              <AppIcon name="arrow" style={{ transform: 'rotate(180deg)' }} />
            }
            onClick={() => navigate('workspace')}
          >
            返回 AI 工作台
          </Button>
        }
      />
    );
  else if (isPersonalSettings && settingsInitialTab !== null)
    content = (
      <PersonalSettings
        initialTab={settingsInitialTab}
        onTabChange={changeSettingsTab}
        user={me.user}
        onClose={closeSettings}
        onRefresh={onRefresh}
        onPasswordChanged={() => {
          navigationGranted.current = true;
          routeLocation.hash = lastWorkspaceHash.current;
          onPasswordChanged();
        }}
        onLogout={onLogout}
        projects={me.projects}
      />
    );
  else if (!selectedProject && projectScopedPages.has(page))
    content = (
      <ProjectRequiredPage
        title={currentLabel}
        availability={availability}
        readError={projectReadError}
        refreshing={refreshingProjects}
        onRetry={() => void retryProjects()}
        onSelect={() => {
          projectSelector.current?.focus();
          setProjectSelectorOpen(true);
        }}
        onCreate={() => setCreateProjectOpen(true)}
        onWorkspace={() => navigate('workspace')}
      />
    );
  else if (page === 'requirements' && selectedProject)
    content = (
      <RequirementsPage
        key={selectedProject.id}
        me={me}
        project={selectedProject}
        onOpenCases={(scope) => {
          setCaseScope(scope);
          navigate('cases', scope);
        }}
      />
    );
  else if (page === 'cases' && selectedProject)
    content = (
      <AssetsPage
        key={selectedProject.id}
        userId={me.user.id}
        project={selectedProject}
        scope={caseScope}
      />
    );
  else if (page === 'plans' && selectedProject)
    content = (
      <PlansPage
        key={selectedProject.id}
        userId={me.user.id}
        project={selectedProject}
      />
    );
  else if (page === 'knowledge' && selectedProject)
    content = (
      <KnowledgePage key={selectedProject.id} project={selectedProject} />
    );
  else if (page === 'issues' && selectedProject)
    content = (
      <IssuesPage key={selectedProject.id} me={me} project={selectedProject} />
    );
  else if (page === 'reports' && selectedProject)
    content = (
      <ResultsPage
        key={selectedProject.id}
        userId={me.user.id}
        project={selectedProject}
        onViewPlans={() => navigate('plans')}
      />
    );
  else if (page === 'api-catalog' && selectedProject)
    content = (
      <ApiCatalogPage
        key={selectedProject.id}
        userId={me.user.id}
        project={selectedProject}
        onNavigate={(hash) => {
          if (
            !/^#(?:api-catalog|api-regression)(?:\?|$)/.test(hash) ||
            routeLocation.hash === hash
          )
            return;
          navigationGranted.current = true;
          routeLocation.hash = hash;
        }}
      />
    );
  else if (page === 'api-regression' && selectedProject)
    content = (
      <ApiWorkbenchPage
        key={selectedProject.id}
        userId={me.user.id}
        project={selectedProject}
        onNavigate={(hash) => {
          if (
            !/^#(?:api-catalog|api-regression)(?:\?|$)/.test(hash) ||
            routeLocation.hash === hash
          )
            return;
          navigationGranted.current = true;
          routeLocation.hash = hash;
        }}
      />
    );
  else if (page === 'settings' && selectedProject)
    content = (
      <ProjectConfigurationPage
        project={selectedProject}
        onMembershipChanged={onRefresh}
      />
    );
  else if (page === 'platform-projects' && me.user.isPlatformAdmin)
    content = (
      <PlatformProjects
        onRefresh={onRefresh}
        onEnter={(id) =>
          navigate('overview?projectId=' + encodeURIComponent(id))
        }
      />
    );
  else if (page === 'platform-users' && me.user.isPlatformAdmin)
    content = <PlatformUsers onRefresh={onRefresh} />;
  else if (page === 'platform-models' && me.user.isPlatformAdmin)
    content = <PlatformModelSettings />;
  else if (page === 'usage' && me.user.isPlatformAdmin)
    content = <PlatformUsagePanel />;
  else if (page === 'business-confirmations')
    content = (
      <section className="night-expired">
        <h1>业务确认</h1>
        <Result
          className="card"
          icon={<AppIcon name="folder-closed" />}
          title="此确认链接已失效"
          subTitle="请回到对应对话，在原AI回复下的操作卡查看当前结果。此页面不提供执行或取消入口。"
          extra={
            <Button
              type="primary"
              icon={
                <AppIcon name="arrow" style={{ transform: 'rotate(180deg)' }} />
              }
              onClick={() => navigate('workspace')}
            >
              返回 AI 工作台
            </Button>
          }
        />
      </section>
    );
  else if (page === 'external-mcp') content = <ExternalMcpDecisionsPage />;
  else if (isPlatformPage && !me.user.isPlatformAdmin)
    content = (
      <Result
        status="403"
        title="无权限访问此页面"
        subTitle="此入口需要当前平台管理员权限。"
      />
    );
  else if (page === 'overview' && selectedProject)
    content = (
      <OverviewPage
        onNotifications={() => setNotificationsOpen(true)}
        key={selectedProject?.id ?? 'none'}
        project={selectedProject}
      />
    );

  const goPage = (key: string) => navigate(key, null);
  const backToWork = () =>
    navigate(workReturn.current.replace(/^#\/?/, '') || 'overview', null);
  const openSearch = () => setSearchOpen(true);
  const appearance = (
    <AppearanceToggle
      dark={dark}
      pending={appearancePending}
      onToggle={() => void toggleAppearance()}
    />
  );
  const account = (
    <Dropdown
      classNames={{ root: 'compact-action-menu' }}
      menu={{
        items: accountMenu,
        onClick: ({ key }) => {
          if (key === 'settings') openSettings();
          else if (key === 'external-mcp' || key === 'platform-projects')
            goPage(key);
          else if (key === 'logout') {
            setLoggingOut(true);
            void onLogout()
              .catch((err: unknown) => message.error(describeError(err)))
              .finally(() => setLoggingOut(false));
          }
        },
      }}
      trigger={['click']}
    >
      <Button
        type="text"
        className="profile-button"
        data-account-menu
        aria-label="打开个人设置菜单"
      >
        <Avatar size={isWorkspace ? 32 : 34}>
          {isWorkspace
            ? me.user.displayName.slice(0, 2)
            : Array.from(me.user.displayName.trim()).at(-1)}
        </Avatar>
        <span className="profile-caption">
          <b>{me.user.displayName}</b>
          <small>
            {me.user.isPlatformAdmin
              ? '平台管理员'
              : [
                  selectedProject?.isAdmin ? '项目管理员' : '',
                  ...(selectedProject?.roles.map((role) => roleLabels[role]) ??
                    []),
                ]
                  .filter(Boolean)
                  .join(' · ') || '个人账号'}
          </small>
        </span>
        <AppIcon name="down" />
      </Button>
    </Dropdown>
  );
  const restore =
    railMode === 'hidden' && !standaloneWorkspace ? (
      <Button
        type="text"
        className="night-restore"
        icon={<AppIcon name="panel" />}
        aria-label="展开导航"
        onClick={() => setRailMode('wide')}
      />
    ) : null;
  return (
    <Layout
      hasSider
      className="app-shell night-shell"
      data-page={page}
      data-rail={railMode}
    >
      {!standaloneWorkspace && (
        <NightNavigation
          page={page}
          mode={railMode}
          setMode={setRailMode}
          canManage={me.user.isPlatformAdmin}
          platform={isPlatformPage}
          go={goPage}
          onBack={backToWork}
        />
      )}
      {(isWorkspace || isPersonalSettings) && restore && (
        <div className="night-edge">{restore}</div>
      )}
      <Layout className="night-body">
        {!isWorkspace && !isPersonalSettings && !standaloneWorkspace && (
          <Layout.Header className="night-header" aria-label={currentLabel}>
            <div className="night-location">
              {restore}
              {!isPlatformPage && !isPersonalToolPage ? (
                <>
                  <span className="night-project-icon">
                    <AppIcon name="stack" />
                  </span>
                  {projectSelect}
                  <span className="night-trail">/　{currentLabel}</span>
                  {projectPreferenceError && (
                    <small className="caption" role="status">
                      {projectPreferenceError}
                    </small>
                  )}
                </>
              ) : isPlatformPage ? (
                <>
                  <Typography.Text strong>平台管理</Typography.Text>
                  {railMode !== 'wide' && <ReturnToWork onBack={backToWork} />}
                </>
              ) : (
                <Typography.Text strong>{currentLabel}</Typography.Text>
              )}
            </div>
            <Space size={6}>
              {page === 'overview' && selectedProject && (
                <WorkbenchSwitch go={goPage} />
              )}
              <SearchTrigger onOpen={openSearch} />
              {appearance}
              {notificationBell}
              {account}
            </Space>
          </Layout.Header>
        )}
        <IdentityCommandRecovery userId={me.user.id} />
        <workbenchTools.Provider
          value={
            <div className="night-desk-tools">
              <WorkbenchSwitch go={goPage} />
              <SearchTrigger onOpen={openSearch} />
              {appearance}
              {account}
            </div>
          }
        >
          <Layout.Content
            className={
              isWorkspace
                ? 'workspace-container'
                : isPersonalSettings
                  ? 'personal-settings-container'
                  : standaloneWorkspace
                    ? 'standalone-workspace-container'
                    : 'page-content'
            }
          >
            {(isWorkspace ||
              ((isPersonalSettings || isPlatformPage) &&
                workspaceMounted.current)) && (
              <div hidden={!isWorkspace} className="workspace-route">
                <Suspense fallback={<Skeleton active />}>
                  <Workspace
                    dark={dark}
                    onAppearance={() => void toggleAppearance()}
                    appearancePending={appearancePending}
                    notificationBell={notificationBell}
                    me={me}
                    project={workspacePersonal ? null : selectedProject}
                    onProjectChange={changeProject}
                    projectPreferenceError={projectPreferenceError}
                    onSettings={() => openSettings()}
                  />
                </Suspense>
              </div>
            )}
            {isPlatformPage && me.user.isPlatformAdmin && (
              <header className="night-platform-title">
                <h1>{currentLabel}</h1>
                <p>
                  {page === 'platform-projects'
                    ? '管理平台内的项目、项目管理员和成员。'
                    : page === 'platform-users'
                      ? '查看已注册的 ATH 账号，管理平台权限和账号状态。'
                      : page === 'platform-models'
                        ? '管理模型服务、系统辅助模型和外部 MCP 服务。'
                        : '按模型、账号及调用用途查看全平台用量。'}
                </p>
              </header>
            )}
            {!isWorkspace && (
              <Suspense fallback={<Skeleton active />}>{content}</Suspense>
            )}
          </Layout.Content>
        </workbenchTools.Provider>
        <QuickSearch
          projectId={
            isPlatformPage || (isWorkspace && workspacePersonal)
              ? null
              : (selectedProject?.id ?? null)
          }
          open={searchOpen}
          change={setSearchOpen}
          canManage={me.user.isPlatformAdmin}
          go={goPage}
          onSettings={() => openSettings()}
        />
      </Layout>
      {createProjectOpen !== undefined && me.user.isPlatformAdmin && (
        <Suspense fallback={null}>
          <CreateProjectDialog
            open={createProjectOpen}
            onClose={() => setCreateProjectOpen(false)}
            onCreated={(project) => onProjectCreated(project.id)}
            onRefresh={onRefresh}
          />
        </Suspense>
      )}
      <NotificationPanel
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        onUnreadCount={setNotificationUnread}
        onNavigate={(targetProjectId, path) => {
          if (
            targetProjectId &&
            !me.projects.some((project) => project.id === targetProjectId)
          ) {
            void message.error(
              '此通知的原项目当前不可访问，请刷新本人权限后核对。',
            );
            return;
          }
          if (targetProjectId) setProjectId(targetProjectId);
          setNotificationsOpen(false);
          const target = new URL(path, window.location.origin);
          routeLocation.hash = target.hash;
          if (
            target.hash.split('?')[0] === '#workspace' &&
            new URLSearchParams(target.hash.split('?')[1]).get('panel') ===
              'resources'
          )
            openSettings('resources');
        }}
      />
    </Layout>
  );
}

class RenderBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    /* Do not persist private page state in client logs. */
  }
  render() {
    return this.state.failed ? (
      <Result
        status="error"
        title="页面未能正常显示"
        subTitle="重新加载会读取当前服务状态。未收到回执的操作请先核对记录。"
        extra={
          <Button
            icon={<ReloadOutlined />}
            onClick={() => window.location.reload()}
          >
            重新加载
          </Button>
        }
      />
    ) : (
      this.props.children
    );
  }
}

export function Root() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [authNotice, setAuthNotice] = useState<string>();
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  const epoch = useRef(0);
  const meRequest = useRef(0),
    ownerScope = useRef<string | null>(null);
  const createdProject = useRef<{ ownerId: string; projectId: string } | null>(
    null,
  );
  const takeCreatedProject = useCallback((account: Me) => {
    const creation = createdProject.current;
    if (!creation) return undefined;
    if (creation.ownerId !== account.user.id) {
      createdProject.current = null;
      return undefined;
    }
    if (!account.projects.some((project) => project.id === creation.projectId))
      return undefined;
    createdProject.current = null;
    return creation.projectId;
  }, []);
  useSessionRenewal(me?.user.id ?? null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const requestEpoch = epoch.current;
    const serial = ++meRequest.current;
    try {
      const response = await api('/me', signal ? { signal } : {}, meSchema);
      await prepareBusinessRoute();
      if (
        !signal?.aborted &&
        requestEpoch === epoch.current &&
        serial === meRequest.current
      ) {
        const scope = JSON.stringify([
          response.user.id,
          response.user.isPlatformAdmin,
          response.projects
            .map((project) => [
              project.id,
              project.isAdmin,
              [...project.roles].sort(),
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        ]);
        if (ownerScope.current !== null && ownerScope.current !== scope) {
          announceIdentityChange('account-security-changed');
          return response;
        }
        ownerScope.current = scope;
        setIdentityOwner(response.user.id);
        setMe(response);
        setError(undefined);
        setAuthNotice(undefined);
        return response;
      }
    } catch (err) {
      if (
        signal?.aborted ||
        requestEpoch !== epoch.current ||
        serial !== meRequest.current
      )
        return;
      if (isSessionDenial(err)) {
        if (ownerScope.current !== null) {
          announceIdentityChange(sessionDenialReason(err));
          return;
        }
        setMe(null);
        ownerScope.current = null;
        setIdentityOwner(null);
        setError(undefined);
      } else {
        setError(describeError(err));
        throw err;
      }
    } finally {
      if (
        !signal?.aborted &&
        requestEpoch === epoch.current &&
        serial === meRequest.current
      )
        setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (event: MediaQueryListEvent) =>
      setSystemDark(event.matches);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);
  useEffect(() => {
    return subscribeIdentityChanges(() => {
      if (lastIdentityChangeReason() !== 'account-security-changed')
        createdProject.current = null;
      epoch.current += 1;
      ownerScope.current = null;
      setMe(null);
      setLoading(true);
      setError(undefined);
      setAuthNotice(identityChangeNotice(lastIdentityChangeReason()));
      void refresh().catch(() => undefined);
    });
  }, [refresh]);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible')
        void refresh().catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [refresh]);
  useEffect(() => {
    const listener = (event: Event) => {
      const reason: unknown =
        event instanceof CustomEvent ? event.detail?.reason : undefined;
      announceIdentityChange(
        reason === 'session-expired'
          ? 'session-expired'
          : reason === 'session-invalidated'
            ? 'account-security-changed'
            : 'session-unknown',
      );
    };
    window.addEventListener('aitesthub:session-expired', listener);
    return () =>
      window.removeEventListener('aitesthub:session-expired', listener);
  }, []);
  const mode = me?.user.theme ?? 'light';
  const dark = mode === 'dark' || (mode === 'system' && systemDark);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    createdProject.current = null;
    epoch.current += 1;
    ownerScope.current = null;
    setMe(null);
    setLoading(false);
    setAuthNotice(undefined);
    setError(undefined);
  }

  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      drawer={{
        closable: { placement: 'end' },
        closeIcon: <AppIcon name="x" />,
      }}
      modal={{ closeIcon: <AppIcon name="x" /> }}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        ...nightTheme(dark, reducedMotion),
      }}
    >
      <AntApp>
        <RenderBoundary>
          {loading ? (
            <main className="loading-screen">
              <img src="/ath-night.svg" alt="AITestHub" />
              <Skeleton active paragraph={{ rows: 3 }} title />
            </main>
          ) : error && !me ? (
            <Result
              status="error"
              title="无法读取登录状态"
              subTitle={error}
              extra={
                <Button
                  type="primary"
                  onClick={() => {
                    setLoading(true);
                    void refresh().catch(() => undefined);
                  }}
                >
                  重新连接
                </Button>
              }
            />
          ) : me ? (
            <ConfirmationProvider key={me.user.id}>
              <SignedIn
                dark={dark}
                key={me.user.id}
                me={me}
                onRefresh={async () => {
                  await refresh();
                }}
                projectReadError={error}
                takeCreatedProject={takeCreatedProject}
                onProjectCreated={async (projectId) => {
                  createdProject.current = { ownerId: me.user.id, projectId };
                  const account = await refresh();
                  if (
                    account?.user.id !== me.user.id ||
                    !account.projects.some(
                      (project) => project.id === projectId,
                    )
                  )
                    throw new Error('暂时无法确认新项目可访问。');
                }}
                onLogout={logout}
                onPasswordChanged={() => {
                  createdProject.current = null;
                  epoch.current += 1;
                  ownerScope.current = null;
                  setMe(null);
                  setLoading(false);
                  setAuthNotice('密码已修改，请重新登录。');
                }}
              />
            </ConfirmationProvider>
          ) : (
            <AuthPage
              onLogin={async () => {
                await refresh();
              }}
              {...(authNotice ? { initialMessage: authNotice } : {})}
            />
          )}
        </RenderBoundary>
      </AntApp>
    </ConfigProvider>
  );
}
