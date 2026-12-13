import { api, describeError } from './api';
import { requirementPageSchema } from '../../../packages/contracts/src/requirements';
import { formalPageResponseSchema } from '../../../packages/contracts/src/issue-query';
import { createContext, useEffect, useState, type ReactNode } from 'react';
import { Button, Dropdown, Input, Modal, Tooltip } from 'antd';
import {
  ArrowLeftOutlined,
  LeftOutlined,
  RightOutlined,
  SafetyOutlined,
  SearchOutlined,
  TeamOutlined,
  ControlOutlined,
  ProjectOutlined,
  ThunderboltOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';
import { AppIcon } from './app-icon';

export const workbenchTools = createContext<ReactNode>(null);
export type RailMode = 'wide' | 'icons' | 'hidden';
const groups = [
  {
    name: '工作空间',
    routes: [
      { key: 'overview', label: '项目概览', icon: <AppIcon name="grid" /> },
      { key: 'workspace', label: 'AI 工作台', icon: <AppIcon name="spark" /> },
    ],
  },
  {
    name: '测试资产',
    routes: [
      { key: 'requirements', label: '需求管理', icon: <AppIcon name="file" /> },
      { key: 'cases', label: 'UI 用例管理', icon: <AppIcon name="check" /> },
      { key: 'api-catalog', label: '接口管理', icon: <AppIcon name="api" /> },
      {
        key: 'api-regression',
        label: '自动化测试',
        icon: <ThunderboltOutlined />,
      },
    ],
  },
  {
    name: '测试执行',
    routes: [
      { key: 'plans', label: '测试计划', icon: <AppIcon name="calendar" /> },
      { key: 'reports', label: '执行与报告', icon: <AppIcon name="chart" /> },
      { key: 'issues', label: '缺陷管理', icon: <AppIcon name="bug" /> },
    ],
  },
  {
    name: '项目',
    routes: [
      { key: 'knowledge', label: '项目知识', icon: <AppIcon name="book" /> },
      { key: 'settings', label: '项目设置', icon: <ControlOutlined /> },
    ],
  },
];
export const pages = groups.flatMap((group) => group.routes);
export const platformPages = [
  {
    key: 'platform-projects',
    label: '平台项目管理',
    icon: <ProjectOutlined />,
  },
  { key: 'platform-users', label: '平台账号管理', icon: <TeamOutlined /> },
  {
    key: 'platform-models',
    label: '平台模型设置',
    icon: <AppIcon name="spark" />,
  },
  { key: 'usage', label: 'AI 使用监控', icon: <AppIcon name="chart" /> },
];
export function NightBrand({ small = false }: { small?: boolean }) {
  return (
    <span className="night-brand">
      <svg width="30" height="30" viewBox="0 0 40 40" aria-hidden="true">
        <path fill="#563ab9" d="M4 13Q4 10 7 8L18 2Q21 0 24 2L34 8 4 26Z" />
        <path fill="#7866ff" d="M24 2 34 8Q37 10 37 13V29L29 35 24 32Z" />
        <path
          fill="#b5acff"
          d="M4 13Q4 17 9 19L29 30Q34 33 37 28Q37 31 34 33L24 38Q20 40 16 37L7 32Q4 30 4 26Z"
        />
      </svg>
      {!small && <strong>AITestHub</strong>}
    </span>
  );
}
export function ReturnToWork({ onBack }: { onBack: () => void }) {
  return (
    <Button
      type="text"
      className="night-return"
      icon={<ArrowLeftOutlined />}
      onClick={onBack}
    >
      返回工作空间
    </Button>
  );
}
interface Props {
  mode: RailMode;
  setMode: (mode: RailMode) => void;
  page: string;
  platform: boolean;
  canManage: boolean;
  go: (key: string) => void;
  onBack: () => void;
}
export function NightNavigation({
  mode,
  setMode,
  page,
  platform,
  canManage,
  go,
  onBack,
}: Props) {
  const wide = mode === 'wide';
  if (mode === 'hidden') return null;
  const items =
    platform && canManage
      ? [{ name: '平台管理', routes: platformPages }]
      : groups;
  const title = wide ? '收起导航' : '展开导航';
  function item({ key, label, icon }: (typeof pages)[number]) {
    return (
      <Tooltip
        key={key}
        title={wide ? undefined : label}
        placement="right"
        mouseEnterDelay={0.25}
      >
        <button
          type="button"
          className="night-route"
          aria-current={page === key ? 'page' : undefined}
          aria-label={label}
          onClick={() => go(key)}
        >
          {icon}
          {wide && <span>{label}</span>}
        </button>
      </Tooltip>
    );
  }
  return (
    <aside
      className={'night-rail ' + mode}
      aria-label={platform ? '平台管理' : '全站导航'}
    >
      <div className="night-brand-row">
        <NightBrand small={!wide} />
        <button
          type="button"
          aria-label={title}
          title={title}
          aria-expanded={wide}
          onClick={() => setMode(wide ? 'icons' : 'wide')}
        >
          <AppIcon name="panel" />
        </button>
      </div>
      {platform && wide && <ReturnToWork onBack={onBack} />}
      <nav aria-label="页面导航">
        {items.map((group) => (
          <div key={group.name} className="night-group">
            {wide && <div className="night-label">{group.name}</div>}
            {group.routes.map(item)}
          </div>
        ))}
      </nav>
      {canManage && !platform && (
        <div className="night-admin">
          <button
            type="button"
            title="平台管理"
            aria-label="平台管理"
            className="night-route"
            onClick={() => go('platform-projects')}
          >
            <SafetyOutlined />
            {wide && (
              <>
                <span>平台管理</span>
                <RightOutlined />
              </>
            )}
          </button>
        </div>
      )}
      <button
        className="night-hide"
        type="button"
        aria-label="完全隐藏导航"
        title="完全隐藏导航"
        onClick={() => setMode('hidden')}
      >
        <LeftOutlined />
        {wide && '完全隐藏导航'}
      </button>
    </aside>
  );
}
export function WorkbenchSwitch({ go }: { go: Props['go'] }) {
  const links = [
    { key: 'cases', label: '用例管理与评审', icon: <AppIcon name="check" /> },
    { key: 'reports', label: '执行与报告复核', icon: <AppIcon name="chart" /> },
    { key: 'issues', label: '缺陷管理', icon: <AppIcon name="bug" /> },
    {
      key: 'api-regression',
      label: '接口用例构建',
      icon: <AppIcon name="api" />,
    },
    { key: 'overview', label: '项目概览', icon: <AppIcon name="grid" /> },
  ];
  return (
    <Dropdown
      trigger={['click']}
      menu={{ items: links, onClick: ({ key }) => go(key) }}
    >
      <Button className="night-switch" icon={<AppstoreOutlined />}>
        工作台
        <AppIcon name="down" />
      </Button>
    </Dropdown>
  );
}
export function QuickSearch({
  go,
  projectId,
  canManage,
  open,
  change,
  onSettings,
}: {
  go: Props['go'];
  projectId: string | null;
  canManage: boolean;
  open: boolean;
  change: (v: boolean) => void;
  onSettings: () => void;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [matches, setMatches] = useState<{
    scope: string;
    rows: typeof pages;
    notice?: string;
  }>();
  const query = text.trim().slice(0, 200);
  const scope = JSON.stringify([projectId, query]);
  useEffect(() => {
    if (!open || !query || !projectId) {
      setMatches(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        search: query,
        page: '1',
        pageSize: '10',
      });
      const prefix = '/projects/' + projectId;
      const options = { signal: controller.signal };
      void Promise.allSettled([
        api(
          prefix + '/requirements/page?' + params,
          options,
          requirementPageSchema,
        ),
        api(
          prefix +
            '/issues/pages?' +
            params +
            '&scope=all&participationOnly=false&includeArchivedRequirements=false',
          options,
          formalPageResponseSchema,
        ),
      ]).then(([requirements, issues]) => {
        if (controller.signal.aborted) return;
        const rows: typeof pages = [];
        const messages: string[] = [];
        if (requirements.status === 'fulfilled')
          for (const r of requirements.value.requirements)
            rows.push({
              key:
                'requirements?projectId=' +
                projectId +
                '&requirementId=' +
                r.id,
              label: '需求 · ' + r.title,
              icon: <AppIcon name="file" />,
            });
        else messages.push(describeError(requirements.reason));
        if (issues.status === 'fulfilled')
          for (const i of issues.value.issues)
            rows.push({
              key: 'issues?projectId=' + projectId + '&issueId=' + i.id,
              label: '缺陷 · ' + i.title,
              icon: <AppIcon name="bug" />,
            });
        else messages.push(describeError(issues.reason));
        setMatches({ scope, rows, notice: messages.join(' · ') });
      });
    }, 230);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, projectId, scope]);
  const data = [
    ...pages,
    ...(canManage ? platformPages : []),
    {
      key: 'personal-settings',
      label: '个人设置',
      icon: <AppIcon name="user" />,
    },
    {
      key: 'external-mcp',
      label: '外部工具调用',
      icon: <AppIcon name="api" />,
    },
  ].filter((x) =>
    [x.label, x.key]
      .join(' ')
      .toLowerCase()
      .includes(text.trim().toLowerCase()),
  );
  if (query && projectId) {
    if (matches?.scope === scope) data.push(...matches.rows);
    data.push({
      key:
        'cases?projectId=' + projectId + '&search=' + encodeURIComponent(query),
      label: '在 UI 用例中搜索「' + query + '」',
      icon: <AppIcon name="check" />,
    });
  }
  function select(key: string) {
    change(false);
    if (key === 'personal-settings') onSettings();
    else go(key);
  }
  useEffect(() => {
    if (!open) {
      setText('');
      setActive(0);
    }
  }, [open]);
  useEffect(() => {
    if (open)
      document
        .getElementById('nav-match-' + active)
        ?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  return (
    <Modal
      title="搜索与跳转"
      className="night-search-modal"
      open={open}
      onCancel={() => change(false)}
      footer={null}
      destroyOnHidden
      afterOpenChange={(visible) => {
        if (visible) document.getElementById('night-q')?.focus();
      }}
    >
      <Input
        id="night-q"
        allowClear
        value={text}
        placeholder={
          projectId ? '搜索页面、需求、缺陷或用例' : '按名称搜索页面'
        }
        maxLength={200}
        prefix={<SearchOutlined />}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !data.length) return;
          if (e.key === 'Enter') {
            const target = data[active];
            if (target) select(target.key);
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(
              (active + data.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                data.length,
            );
          }
        }}
      />
      <div className="night-matches">
        {data.map((x, i) => (
          <button
            id={'nav-match-' + i}
            type="button"
            key={x.key}
            className={active === i ? 'chosen' : ''}
            onClick={() => select(x.key)}
          >
            {x.icon}
            {x.label}
          </button>
        ))}
        {matches?.scope === scope && matches.notice && (
          <p role="status">{matches.notice}</p>
        )}
        {!data.length && <p>未找到匹配页面</p>}
      </div>
    </Modal>
  );
}
export function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      className="night-search"
      icon={<SearchOutlined />}
      onClick={onOpen}
      aria-label="搜索与跳转"
    >
      搜索 <kbd>Ctrl K</kbd>
    </Button>
  );
}
