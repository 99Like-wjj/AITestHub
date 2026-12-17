import {
  businessOptionLabel,
  businessNumber,
  publicLink,
} from './business-numbers';
import { useEffect, useState } from 'react';
import { AppIcon } from './app-icon';
import { EditorDrawer } from './editor-drawer';
import { UiCaseReader } from './ui-case-reader';
import { AssetReviewPanel } from './asset-review-panel';
import { api, describeError } from './api';
import type { UiLibraryPage } from '../../../packages/contracts/src/ui-library';
import { Alert, Button, Dropdown, Select, Skeleton } from 'antd';
import {
  EllipsisOutlined,
  PlusOutlined,
  RightOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  assetNavigationSchema,
  assetDetailSchema,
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

import { SceneActionMenu, type SceneAction } from './ui-case-actions';
import { groupDirectory } from './asset-directory';
import { requirementMaterialsHref } from './requirement-basis';

type Requirement = z.infer<
  typeof assetNavigationSchema
>['requirements'][number];

function CasePreview({
  asset,
  onClose,
  onReview,
}: {
  asset: Asset;
  onClose: () => void;
  onReview: () => void;
}) {
  const [detail, setDetail] = useState<z.infer<typeof assetDetailSchema>>();
  const [revisionId, setRevisionId] = useState(asset.revisionId);
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState('body');
  useEffect(() => {
    const controller = new AbortController();
    void api(
      '/projects/' + asset.projectId + '/assets/' + asset.id,
      { signal: controller.signal },
      assetDetailSchema,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const row = result.asset;
        if (
          row.id !== asset.id ||
          row.projectId !== asset.projectId ||
          row.targetType !== 'case' ||
          row.kind !== 'UI' ||
          row.requirementVersionId !== asset.requirementVersionId
        )
          throw Error('当前用例范围已变化，请刷新列表。');
        setDetail(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [asset.id, asset.projectId, asset.requirementVersionId]);
  const revision = detail?.revisions.find((item) => item.id === revisionId);
  return (
    <EditorDrawer
      open
      title="用例详情"
      width={850}
      onCancel={onClose}
      cancelText="关闭"
      okText="进入评审"
      onOk={onReview}
      okButtonProps={{ disabled: !detail }}
    >
      {error ? (
        <Alert type="error" title={error} />
      ) : detail ? (
        <div className="ui-case-reader-content night-case-preview">
          <UiCaseReader
            tab={tab}
            onTab={setTab}
            revisions={[...detail.revisions].sort(
              (a, b) => b.revisionNo - a.revisionNo,
            )}
            currentRevisionId={detail.asset.revisionId}
            revisionId={revisionId}
            onRevision={setRevisionId}
            heading={
              <>
                <p className="caption">
                  用例编号 · {businessNumber(asset.id)}
                  {detail.asset.removedAt && ' · 已移除，历史保留'}
                </p>
                <h2>{revision?.content.title}</h2>
              </>
            }
            timeline={
              <AssetReviewPanel
                key={revisionId}
                projectId={asset.projectId}
                asset={detail.asset}
                revisionId={revisionId}
                tester={false}
              />
            }
          />
        </div>
      ) : (
        <Skeleton active />
      )}
    </EditorDrawer>
  );
}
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
  sceneTotals,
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
  onGroup,
  onVersion,
  onSceneAction,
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
  sceneTotals: ReadonlyMap<string, number>;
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
  onAdd: (asset?: Asset) => void;
  onGroup: () => void;
  onVersion: (versionId: string) => void;
  onSceneAction: (scene: Asset, op: SceneAction) => void;
  onOpenCase: (asset: Asset) => void;
  canEdit: (asset: Asset) => boolean;
  canRemove: (asset: Asset) => boolean;
  onEdit: (asset: Asset) => void;
  onRemove: (asset: Asset) => void;
}) {
  const [previewId, setPreviewId] = useState<string>();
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
  const preview = items.find((item) => item.asset.id === previewId)?.asset;
  const groups = new Map<string, UiLibraryPage['items']>();
  for (const item of items) {
    const id = item.asset.parentId ?? item.asset.id;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  const byScene = new Map(scenarios.map((asset) => [asset.id, asset]));
  const grouped = Boolean(scope && !sceneId);
  const filtered = Boolean(search.trim() || review !== 'all');
  if (grouped && !filtered && pageData?.page === 1) {
    for (const scene of scenarios) {
      if (!scene.removedAt && sceneTotals.get(scene.id) === 0)
        groups.set(scene.id, []);
    }
  }
  const scopeMeta = scope
    ? [
        scope.historical
          ? `资料快照 v${scope.versionNo} · 只读`
          : `当前资料 v${scope.versionNo}`,
        requirement?.archived ? '已归档需求' : '',
        !currentScene && !moduleTitle && currentVersion
          ? currentVersion.scenarioCount + ' 个场景'
          : '',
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
        <button
          className="ui-case-library-row-detail"
          type="button"
          onClick={() => setPreviewId(asset.id)}
        >
          <span className="ui-case-business-number">
            {businessNumber(asset.id)}
          </span>
          <strong title={asset.title}>{asset.title}</strong>
          {'testPoint' in asset.content &&
            asset.content.kind === 'UI' &&
            (asset.content.testPoint !== asset.title ||
              asset.content.expected !== asset.title) && (
              <small
                title={
                  asset.content.testPoint !== asset.title
                    ? asset.content.testPoint
                    : asset.content.expected
                }
              >
                {asset.content.testPoint !== asset.title
                  ? asset.content.testPoint
                  : asset.content.expected}
              </small>
            )}
          {!scope && (
            <small className="ui-case-library-context">
              {[item.requirementTitle, asset.module?.title, item.sceneTitle]
                .filter(Boolean)
                .join(' / ')}
            </small>
          )}
          <span className="ui-case-asset-code">
            r{asset.revisionNo}
            {asset.removedAt ? ' · 已移除，历史保留' : ''}
          </span>
        </button>
        <UiCaseStageBadge stage={item.stage} />
        <div className="row">
          {canEdit(asset) && (
            <Button
              size="small"
              type="text"
              icon={<AppIcon name="edit" />}
              aria-label={'编辑用例 · ' + asset.title}
              title="编辑用例"
              onClick={() => onEdit(asset)}
            />
          )}
          <Button
            size="small"
            type="text"
            aria-label={
              (asset.removedAt ? '查看历史 · ' : '打开用例 · ') + asset.title
            }
            title={asset.removedAt ? '查看历史' : '进入评审'}
            onClick={() => onOpenCase(asset)}
          >
            <RightOutlined />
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
                type="text"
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
      {preview && (
        <CasePreview
          key={preview.id + ':' + preview.revisionId}
          asset={preview}
          onClose={() => setPreviewId(undefined)}
          onReview={() => {
            setPreviewId(undefined);
            onOpenCase(preview);
          }}
        />
      )}
      <div className="ui-case-library-scope">
        <div>
          <div className="row wrap">
            <h2>
              <AppIcon name={scope ? 'file' : 'grid'} />
              {requirement?.title ?? scope?.title ?? '全部需求'}
            </h2>
            {moduleTitle && (
              <span className="ui-case-scope-level">
                <AppIcon name="stack" />
                {moduleTitle}
              </span>
            )}
            {currentScene && (
              <span className="ui-case-scope-level">
                <AppIcon name="folder" />
                {currentScene.title}
              </span>
            )}
            {scope && (
              <UiRequirementBasis scope={scope} versions={basisVersions} />
            )}
          </div>
          <p className="caption">{scopeMeta}</p>
        </div>
        {scope && (
          <div className="ui-case-library-scope-controls">
            <Button
              size="small"
              type="link"
              href={publicLink(
                requirementMaterialsHref(
                  scope.projectId,
                  scope.requirementId,
                  scope.historical ? scope.requirementVersionId : undefined,
                ),
              )}
            >
              需求资料
            </Button>
            {canWrite &&
              !scope.historical &&
              requirement &&
              requirement.scenarioCount >= 2 && (
                <Button
                  size="small"
                  type="link"
                  disabled={!canUseScope}
                  onClick={onGroup}
                >
                  模块分组
                </Button>
              )}
            {currentScene && canEdit(currentScene) && (
              <SceneActionMenu
                title={currentScene.title}
                tester={canRemove(currentScene)}
                onAction={(op) => onSceneAction(currentScene, op)}
              />
            )}
            {scope.historical && (
              <Button size="small" onClick={onCurrent}>
                返回需求用例
              </Button>
            )}
            <Button
              className="night-case-scope-action"
              icon={<AppIcon name="check" />}
              disabled={!canUseScope}
              onClick={onCoverage}
            >
              用例覆盖检查
            </Button>
            <Button
              className="night-case-scope-action"
              icon={<AppIcon name="panel" />}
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
        <ResultFilters
          search={{
            label: '搜索用例',
            placeholder: '搜索模块、场景、用例或编号',
            value: search,
            onChange: onSearch,
          }}
          onReset={onReset}
          summary={
            loading
              ? '正在读取'
              : (filtered ? '匹配 ' : '共 ') +
                (pageData?.total ?? 0) +
                ' 条用例'
          }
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
          {scope && requirement && (
            <Select
              labelRender={businessOptionLabel}
              aria-label="需求资料版本"
              value={scope.requirementVersionId}
              onChange={onVersion}
              options={[...requirement.versions]
                .sort((a, b) => b.versionNo - a.versionNo)
                .map((v) => ({
                  value: v.id,
                  label:
                    '资料 v' +
                    v.versionNo +
                    (v.id === requirement.currentVersionId
                      ? ' · 当前'
                      : ' · 历史'),
                }))}
            />
          )}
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
          ) : groups.size ? (
            grouped ? (
              groupDirectory(
                [...groups],
                ([id, rows]) =>
                  byScene.get(id)?.module ?? rows[0]?.asset.module,
              ).map((module) => (
                <div key={module.key} className="night-case-module">
                  {module.title && !moduleTitle && (
                    <h3>
                      <AppIcon name="stack" />
                      {module.title}
                    </h3>
                  )}
                  {module.rows.map(([id, group]) => {
                    const first = group[0],
                      scene = byScene.get(id);
                    if (!first && !scene) return null;
                    return (
                      <section className="ui-case-library-scene" key={id}>
                        <header>
                          <button
                            type="button"
                            className="ui-case-scene-toggle"
                            aria-expanded={!closed.has(id)}
                            onClick={() => toggle(id)}
                          >
                            <RightOutlined />
                            <AppIcon name="folder" />
                            {first?.sceneTitle ?? scene?.title}
                          </button>
                          <small>
                            {!first || first.sceneMatches === group.length
                              ? group.length + ' 条'
                              : '本页 ' +
                                group.length +
                                ' 条 · 匹配 ' +
                                first.sceneMatches +
                                ' 条'}
                          </small>
                          {scene && canEdit(scene) && (
                            <div className="night-scene-tools">
                              <Button
                                aria-label={'新增用例 · ' + scene.title}
                                title="手动新增用例"
                                type="text"
                                size="small"
                                icon={<PlusOutlined />}
                                onClick={() => onAdd(scene)}
                              />
                              <SceneActionMenu
                                title={scene.title}
                                tester={canRemove(scene)}
                                onAction={(op) => onSceneAction(scene, op)}
                              />
                            </div>
                          )}
                        </header>
                        {!closed.has(id) &&
                          (group.length ? (
                            group.map(renderCase)
                          ) : (
                            <p className="caption ui-case-library-no-rows">
                              此场景暂无用例
                            </p>
                          ))}
                      </section>
                    );
                  })}
                </div>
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
