import { useState } from 'react';
import type { UiLibraryPage } from '../../../packages/contracts/src/ui-library';
import { Button, Dropdown, Select, Skeleton } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';
import { z } from 'zod';
import {
  assetNavigationSchema,
  type Asset,
} from '../../../packages/contracts/src/assets';
import type { CaseScope } from './requirements';
import { UiCaseStageBadge } from './ui-case-workbench';
import { UiRequirementBasis } from './ui-requirement-basis';
import {
  QueryPagination,
  ResultFilters,
  ResultListState,
  noMatchingResultsHint,
} from './result-list';

type Requirement = z.infer<
  typeof assetNavigationSchema
>['requirements'][number];

export function UiCaseLibraryPane({
  scope,
  requirement,
  requirements,
  available,
  loading,
  scenarios,
  pageData,
  pageSize,
  onPage,
  sceneId,
  moduleTitle,
  sceneCount,
  search,
  review,
  canWrite,
  groupStorageKey,
  basisVersions,
  onReset,
  onSearch,
  onReview,
  onCurrent,
  onCoverage,
  onOpen,
  onAdd,
  onImport,
  onOpenCase,
  canEdit,
  canRemove,
  onEdit,
  onRemove,
}: {
  scope: CaseScope | null;
  requirement: Requirement | undefined;
  requirements: Requirement[];
  available: boolean;
  loading: boolean;
  scenarios: Asset[];
  pageData: UiLibraryPage | undefined;
  pageSize: number;
  onPage: (page: number, size: number) => void;
  sceneId: string | undefined;
  moduleTitle: string | undefined;
  sceneCount: number | undefined;
  search: string;
  review: string;
  canWrite: boolean;
  groupStorageKey: string;
  basisVersions: { id: string; versionNo: number }[];
  onReset: () => void;
  onSearch: (value: string) => void;
  onReview: (value: string) => void;
  onCurrent: () => void;
  onCoverage: () => void;
  onOpen: () => void;
  onAdd: () => void;
  onImport: () => void;
  onOpenCase: (asset: Asset) => void;
  canEdit: (asset: Asset) => boolean;
  canRemove: (asset: Asset) => boolean;
  onEdit: (asset: Asset) => void;
  onRemove: (asset: Asset) => void;
}) {
  const groupPage = JSON.stringify([pageData?.page, pageSize, search, review]);
  const [folding, setFolding] = useState(() => {
    try {
      return z
        .object({ page: z.string(), ids: z.array(z.uuid()) })
        .safeParse(
          JSON.parse(sessionStorage.getItem(groupStorageKey) ?? 'null'),
        ).data;
    } catch {
      return undefined;
    }
  });
  const closed = new Set(folding?.page === groupPage ? folding.ids : []);
  const canUseScope = Boolean(scope) && available && !loading;
  const currentVersion = requirement?.versions.find(
    (version) => version.id === scope?.requirementVersionId,
  );
  const currentScene = scenarios.find((scene) => scene.id === sceneId);
  const items = pageData?.items ?? [];
  const groups = new Map<string, UiLibraryPage['items']>();
  for (const item of items) {
    const id = item.asset.parentId ?? item.asset.id;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  const grouped = Boolean(scope && !sceneId);
  const filtered = Boolean(search.trim() || review !== 'all');
  const scopeMeta = scope
    ? [
        scope.historical ? `资料快照 v${scope.versionNo} · 只读` : '',
        requirement?.archived ? '已归档需求' : '',
        currentScene?.title ?? moduleTitle ?? '',
        (sceneCount ??
          (scope.historical
            ? currentVersion?.caseCount
            : requirement?.caseCount) ??
          pageData?.total ??
          0) + ' 条用例',
      ]
        .filter(Boolean)
        .join(' · ')
    : '当前项目全部 UI 用例';

  function toggle(id: string) {
    if (closed.has(id)) closed.delete(id);
    else closed.add(id);
    const next = { page: groupPage, ids: [...closed] };
    setFolding(next);
    try {
      sessionStorage.setItem(groupStorageKey, JSON.stringify(next));
    } catch {
      /* Storage is optional. */
    }
  }

  function renderCase(item: UiLibraryPage['items'][number]) {
    const asset = item.asset;
    return (
      <div className="ui-case-library-row" key={asset.id}>
        <div className="ui-case-library-row-detail">
          <strong>{asset.title}</strong>
          <span className="ui-case-asset-code" title={asset.id}>
            {!scope
              ? item.requirementTitle + ' · ' + item.sceneTitle + ' · '
              : ''}
            r{asset.revisionNo}
            {asset.removedAt ? ' · 已移除，历史保留' : ''}
          </span>
        </div>
        <UiCaseStageBadge stage={item.stage} />
        <div className="row">
          <Button size="small" onClick={() => onOpenCase(asset)}>
            {asset.removedAt ? '查看历史' : '打开用例'}{' '}
            <span aria-hidden="true">›</span>
          </Button>
          {canEdit(asset) && (
            <Dropdown
              classNames={{ root: 'compact-action-menu' }}
              trigger={['click']}
              menu={{
                items: [
                  { key: 'edit', label: '编辑用例' },
                  ...(canRemove(asset)
                    ? [
                        {
                          key: 'remove',
                          label: '删除用例',
                          danger: true,
                        },
                      ]
                    : []),
                ],
                onClick: ({ key }) =>
                  key === 'edit' ? onEdit(asset) : onRemove(asset),
              }}
            >
              <Button
                size="small"
                icon={<EllipsisOutlined />}
                aria-label={`用例操作 · ${asset.title}`}
              />
            </Dropdown>
          )}
        </div>
      </div>
    );
  }
  return (
    <section className="ui-case-library-pane" aria-label="用例列表">
      <div className="ui-case-library-scope">
        <div>
          <div className="row wrap">
            <h2>{requirement?.title ?? scope?.title ?? '全部需求'}</h2>
            {scope && (
              <UiRequirementBasis scope={scope} versions={basisVersions} />
            )}
          </div>
          <p className="caption">{scopeMeta}</p>
        </div>
        {scope && (
          <div className="ui-case-library-scope-controls">
            {scope.historical && (
              <Button size="small" onClick={onCurrent}>
                返回需求用例
              </Button>
            )}
            <Button size="small" disabled={!canUseScope} onClick={onCoverage}>
              用例覆盖检查
            </Button>
            <Button
              size="small"
              type="primary"
              disabled={
                !canUseScope ||
                !(scope.historical
                  ? currentVersion?.scenarioCount
                  : requirement?.scenarioCount)
              }
              onClick={onOpen}
            >
              打开工作台
            </Button>
          </div>
        )}
      </div>
      <div className="ui-case-library-list">
        {canUseScope && canWrite && (
          <div className="ui-case-library-actions">
            <Button size="small" onClick={onAdd}>
              新增用例
            </Button>
            <Button size="small" onClick={onImport}>
              导入用例
            </Button>
          </div>
        )}
        <ResultFilters
          search={{
            label: '搜索用例',
            placeholder: '搜索场景或用例',
            value: search,
            onChange: onSearch,
          }}
          onReset={onReset}
          summary={loading ? '正在读取' : `共 ${pageData?.total ?? 0} 条用例`}
        >
          <Select
            aria-label="评审状态筛选"
            value={review}
            onChange={onReview}
            options={[
              { value: 'all', label: '全部评审状态' },
              { value: 'unapproved', label: '全部待评审' },
              { value: 'pending', label: '待评审' },
              { value: 'needsOptimization', label: '待修改' },
              { value: 'aiOptimized', label: '待人工复审' },
              { value: 'approved', label: '已通过' },
            ]}
          />
        </ResultFilters>
        <div className="ui-case-library-scenes">
          {loading ? (
            <Skeleton active />
          ) : !available ? (
            <ResultListState
              state="empty"
              title="当前需求不在所选范围"
              description="可在需求目录显示已归档需求，或重新选择需求。"
            />
          ) : items.length ? (
            grouped ? (
              [...groups].map(([id, group]) => (
                <section className="ui-case-library-scene" key={id}>
                  <header>
                    <button
                      type="button"
                      className="ui-case-scene-toggle"
                      aria-expanded={!closed.has(id)}
                      onClick={() => toggle(id)}
                    >
                      {group[0]!.sceneTitle}
                    </button>
                    <span>
                      本页 {group.length} 条 · 匹配 {group[0]!.sceneMatches} 条
                    </span>
                  </header>
                  {!closed.has(id) && group.map(renderCase)}
                </section>
              ))
            ) : (
              items.map(renderCase)
            )
          ) : (
            <ResultListState
              state={filtered ? 'no-match' : 'empty'}
              title={filtered ? '没有匹配的 UI 用例' : '暂无 UI 用例'}
              description={
                filtered
                  ? noMatchingResultsHint
                  : scope && canWrite
                    ? '可以从需求目录新增场景，再添加用例。'
                    : !requirements.length
                      ? '可以先在需求管理中查看或维护需求。'
                      : undefined
              }
              action={
                !scope && !filtered && !requirements.length ? (
                  <Button href="#requirements">前往需求管理</Button>
                ) : undefined
              }
            />
          )}
        </div>
        {pageData && (
          <QueryPagination
            page={pageData.page}
            pageSize={pageSize}
            total={pageData.total}
            unit="条用例"
            onChange={onPage}
          />
        )}
      </div>
    </section>
  );
}
