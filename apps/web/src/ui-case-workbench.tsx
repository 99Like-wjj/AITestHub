import {
  businessNumber,
  businessReference,
  routeLocation,
} from './business-numbers';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NightPaneGrip } from './night-pane';
import { EditorDrawer } from './editor-drawer';
import {
  ModuleActionMenu,
  SceneActionMenu,
  type SceneAction,
} from './ui-case-actions';
import {
  FullscreenOutlined,
  FullscreenExitOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  LeftOutlined,
  RightOutlined,
  MoreOutlined,
} from '@ant-design/icons';
import { groupDirectory } from './asset-directory';
import './case-directory.css';
import {
  readSuggestionDrafts,
  writeSuggestionDrafts,
  type CaseSuggestionDraft,
} from './ui-case-suggestion-draft';
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  Modal,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  AimOutlined,
  CalendarOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { z } from 'zod';
import {
  approvalCommitReceiptSchema,
  assetDetailSchema,
  caseSupplementOriginResultSchema,
  type Asset,
} from '../../../packages/contracts/src/assets';
import {
  uiCaseReviewStageListSchema,
  uiCaseReviewDetailSchema,
} from '../../../packages/contracts/src/ui-reviews';
import { uiPlanEligibilitySchema } from '../../../packages/contracts/src/plans';
import { precisePreviewSchema } from '../../../packages/contracts/src/domain';
import { api, describeError, isUncertainMutationError } from './api';
import { formatBeijingTime } from './beijing-time';
import { StandaloneWorkbenchHeader } from './standalone-workbench-header';
import { AppIcon } from './app-icon';
import { UiCaseReader } from './ui-case-reader';
import { UiCaseReviewPane } from './ui-case-review-pane';
import type { CaseScope } from './requirements';
import { UiRequirementBasis } from './ui-requirement-basis';
import { AssetReviewPanel } from './asset-review-panel';
import {
  matchingApproval,
  uiPlanHandoffHash,
  type UiPlanEligibility,
} from './ui-case-plan-handoff';
import {
  assertApprovalReceipt,
  forgetApproval,
  readApprovalRecovery,
  recoveredApprovalSchema,
  rememberApproval,
  type ApprovalRecovery,
} from './ui-case-approval';
import './ui-case-workbench.css';

type CaseReview = z.infer<typeof uiCaseReviewDetailSchema>;
type ApprovalReceipt = z.infer<typeof approvalCommitReceiptSchema>;
type ApprovalConfirmation = { id: string; title: string; outside: boolean }[];
type Detail = z.infer<typeof assetDetailSchema>;
type SavedOrigin = z.infer<typeof caseSupplementOriginResultSchema>['origin'];
type CaseStage = z.infer<typeof uiCaseReviewStageListSchema>['items'][number];
type Filter = 'all' | CaseStage['stage'];
const filters: Record<Filter, string> = {
  all: '全部用例',
  pending: '待评审',
  needsOptimization: '待修改',
  waitingHuman: '待人工复审',
  approved: '已通过',
};

export function uiStageForReviewState(
  state: Asset['reviewState'],
): CaseStage['stage'] {
  return state === 'aiOptimized' ? 'waitingHuman' : state;
}

export function useUiCaseStages(
  scope: CaseScope | null,
  assets: Asset[],
  enabled: boolean,
) {
  const [stages, setStages] = useState<CaseStage[]>([]);
  const [error, setError] = useState<string>();
  const projectId = scope?.projectId;
  const basisId = scope?.historical
    ? scope.requirementVersionId
    : scope?.requirementId;
  const basisField = scope?.historical
    ? 'requirementVersionId'
    : 'requirementId';
  useEffect(() => {
    if (
      !enabled ||
      !projectId ||
      !basisId ||
      !assets.some((asset) => asset.targetType === 'case')
    )
      return;
    const controller = new AbortController();
    setError(undefined);
    const query = new URLSearchParams({ [basisField]: basisId });
    void api(
      '/projects/' + projectId + '/assets/ui-case-review-stages?' + query,
      { signal: controller.signal },
      uiCaseReviewStageListSchema,
    )
      .then(({ items }) => {
        if (!controller.signal.aborted) setStages(items);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setStages([]);
          setError(describeError(failure));
        }
      });
    return () => controller.abort();
  }, [projectId, basisField, basisId, enabled, assets]);
  const stageByCase = useMemo(
    () => new Map(stages.map((item) => [item.caseId, item])),
    [stages],
  );
  function statusOf(asset: Asset) {
    const entry = enabled ? stageByCase.get(asset.id) : undefined;
    return entry?.revisionId === asset.revisionId &&
      entry.rowVersion === asset.rowVersion
      ? entry
      : undefined;
  }
  return {
    statusOf,
    error,
    stageOf: (asset: Asset) =>
      statusOf(asset)?.stage ?? uiStageForReviewState(asset.reviewState),
  };
}

export function UiCaseStageBadge({ stage }: { stage: CaseStage['stage'] }) {
  return (
    <span className="ui-case-stage" data-stage={stage}>
      {filters[stage]}
    </span>
  );
}

export function UiCaseWorkbench({
  scope,
  projectName,
  requirementNumber,
  userId,
  assets,
  requestedCase,
  requestedScene,
  requestedRevision,
  archived,
  available,
  loading,
  error,
  tester,
  onBack,
  onCase,
  onScene,
  onRevision,
  onChanged,
  canWrite,
  onGroup,
  onSceneAction,
  onAddScene,
  onAdd,
  onEdit,
}: {
  scope: CaseScope;
  projectName: string;
  requirementNumber: string;
  userId: string;
  assets: Asset[];
  requestedCase: string | undefined;
  requestedScene: string | undefined;
  requestedRevision: string | undefined;
  archived: boolean;
  available: boolean;
  loading: boolean;
  error: string | undefined;
  tester: boolean;
  onBack: () => void;
  onCase: (caseId: string) => void;
  onScene: (sceneId: string) => void;
  onRevision: (revisionId?: string) => void;
  onChanged: () => Promise<void>;
  canWrite: boolean;
  onGroup: (id?: string) => void;
  onSceneAction: (scene: Asset, op: SceneAction) => void;
  onAddScene: (id: string) => void;
  onAdd: (scene?: Asset) => void;
  onEdit: (asset: Asset) => void;
}) {
  const [parentReview, setParentReview] = useState<Asset>();
  const [wide, setWide] = useState(false);
  const [directoryHidden, setDirectoryHidden] = useState(false);
  const [tools, setTools] = useState(false);
  const [readerTab, setReaderTab] = useState('body');
  const [opinionFooter, setOpinionFooter] = useState<HTMLSpanElement | null>(
    null,
  );
  const [opinionBusy, setOpinionBusy] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [batchOpen, setBatchOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<Detail>();
  const [removedLink, setRemovedLink] = useState<Detail>();
  const [caseReviewRecord, setCaseReviewRecord] = useState<{
    data: CaseReview;
    rowVersion: number;
  }>();
  const [selectedCases, setSelectedCases] = useState<string[]>([]);
  const draftNamespace =
    'aitesthub:ui-case-suggestions:' + userId + ':' + scope.projectId;
  const [drafts, setDrafts] = useState(() =>
    readSuggestionDrafts(draftNamespace),
  );
  useEffect(
    () => setDrafts(readSuggestionDrafts(draftNamespace)),
    [draftNamespace],
  );
  const reopenFocus = useRef<string | undefined>(undefined);
  const [approving, setApproving] = useState(false);
  const approvalInFlight = useRef(false);
  const approvalMounted = useRef(true);
  const approvalDecision = useRef<(confirmed: boolean) => void>(undefined);
  const [approvalConfirmation, setApprovalConfirmation] =
    useState<ApprovalConfirmation>();
  useLayoutEffect(() => {
    approvalMounted.current = true;
    return () => {
      approvalMounted.current = false;
      approvalDecision.current?.(false);
      approvalDecision.current = undefined;
    };
  }, []);
  const approvalKey =
    'aitesthub:asset-approval:' + userId + ':' + scope.projectId + ':UI';
  const [recovery, setRecovery] = useState<ApprovalRecovery>();
  const [approvalError, setApprovalError] = useState<string>();
  const [approvalIssues, setApprovalIssues] = useState<string[]>([]);
  useEffect(() => {
    try {
      setRecovery(readApprovalRecovery(approvalKey) ?? undefined);
    } catch (failure: unknown) {
      setApprovalError(describeError(failure));
    }
  }, [approvalKey]);
  const [originRecord, setOriginRecord] = useState<{
    assetId: string;
    origin: SavedOrigin;
  }>();
  const [originError, setOriginError] = useState<{
    assetId: string;
    message: string;
  }>();
  const [readError, setReadError] = useState<string>();
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [scopePlan, setScopePlan] = useState(false);
  const [planItems, setPlanItems] = useState<UiPlanEligibility[]>();
  const [planError, setPlanError] = useState<string>();
  const [choice, setChoice] = useState<string[]>([]);
  const linkedRemoved =
    removedLink?.asset.id === requestedCase ? removedLink : undefined;
  const readonly =
    archived || Boolean(scope.historical) || Boolean(linkedRemoved);
  const cases = useMemo(
    () =>
      assets.filter(
        (asset) =>
          asset.kind === 'UI' &&
          asset.targetType === 'case' &&
          !asset.removedAt,
      ),
    [assets],
  );
  const sceneAssets = useMemo(
    () =>
      assets.filter(
        (asset) => asset.targetType === 'scenario' && !asset.removedAt,
      ),
    [assets],
  );
  const scenarios = new Map(
    sceneAssets.map((asset) => [asset.id, asset.title]),
  );
  const sceneModules = new Map(
    sceneAssets.map((asset) => [asset.id, asset.module]),
  );
  const needsLinkedRead = Boolean(
    requestedCase &&
    !cases.some((item) => item.id === requestedCase) &&
    available &&
    !loading,
  );
  useEffect(() => {
    if (!needsLinkedRead || !requestedCase) return;
    const controller = new AbortController();
    void api(
      `/projects/${scope.projectId}/assets/${requestedCase}`,
      { signal: controller.signal },
      assetDetailSchema,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const { asset } = result;
        if (
          asset.targetType !== 'case' ||
          asset.kind !== 'UI' ||
          !asset.removedAt
        )
          return;
        const sameScope =
          scope.historical || !asset.requirementBasis
            ? asset.requirementVersionId === scope.requirementVersionId
            : asset.requirementBasis.requirementId === scope.requirementId;
        if (sameScope) setRemovedLink(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setReadError(describeError(failure));
      });
    return () => controller.abort();
  }, [
    needsLinkedRead,
    requestedCase,
    readAttempt,
    scope.projectId,
    scope.requirementId,
    scope.requirementVersionId,
    scope.historical,
  ]);
  const {
    stageOf: caseStage,
    statusOf,
    error: stageError,
  } = useUiCaseStages(scope, cases, available);
  const activeScene = requestedScene
    ? sceneAssets.find((asset) => asset.id === requestedScene)
    : !requestedCase && !cases.length
      ? sceneAssets[0]
      : undefined;
  const active = activeScene
    ? undefined
    : requestedCase
      ? (cases.find((asset) => asset.id === requestedCase) ??
        linkedRemoved?.asset)
      : cases[0];
  const planVersionId = scope.requirementVersionId;
  const planCases = cases;
  const activeId = active?.id;
  useEffect(() => setReaderTab('body'), [activeId]);
  const activeRevision = active?.revisionId;
  const activeRowVersion = active?.rowVersion;
  const matches = cases.filter(
    (asset) =>
      (filter === 'all' || caseStage(asset) === filter) &&
      [
        asset.title,
        businessNumber(asset.id, ''),
        businessNumber(asset.parentId, ''),
        businessNumber(
          (asset.module ?? sceneModules.get(asset.parentId ?? ''))?.id,
          '',
        ),
        scenarios.get(asset.parentId ?? '') ?? '',
        asset.module?.title ?? '',
      ].some((value) =>
        value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
      ),
  );
  const sceneOrder = new Map(sceneAssets.map((asset, i) => [asset.id, i]));
  const displayedRows = groupDirectory(
    matches,
    (asset) => asset.module ?? sceneModules.get(asset.parentId ?? ''),
  ).flatMap((group) =>
    group.rows.sort(
      (a, b) =>
        (sceneOrder.get(a.parentId ?? '') ?? Infinity) -
        (sceneOrder.get(b.parentId ?? '') ?? Infinity),
    ),
  );
  const position = displayedRows.findIndex((asset) => asset.id === activeId);
  const visibleSceneIds = new Set(displayedRows.map((asset) => asset.parentId));
  if (filter === 'all') {
    for (const scene of sceneAssets) {
      if (
        [
          scene.title,
          businessNumber(scene.id, ''),
          businessNumber(scene.module?.id, ''),
          scene.module?.title ?? '',
        ].some((part) =>
          part.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
        )
      )
        visibleSceneIds.add(scene.id);
    }
  }
  useEffect(() => {
    if (requestedScene) setReadError(undefined);
  }, [requestedScene]);
  useEffect(() => {
    if (!activeId || !available) return;
    const controller = new AbortController();
    void api(
      `/projects/${scope.projectId}/assets/${activeId}/supplement-origin`,
      { signal: controller.signal },
      caseSupplementOriginResultSchema,
    )
      .then(({ origin }) => {
        if (!controller.signal.aborted) {
          setOriginRecord({ assetId: activeId, origin });
          setOriginError(undefined);
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setOriginError({
            assetId: activeId,
            message: describeError(failure),
          });
      });
    return () => controller.abort();
  }, [scope.projectId, activeId, available]);

  useEffect(() => {
    if (!activeId || activeRowVersion === undefined || !available) return;
    const controller = new AbortController();
    void api(
      `/projects/${scope.projectId}/assets/${activeId}/case-review`,
      { signal: controller.signal },
      uiCaseReviewDetailSchema,
    )
      .then((data) => {
        if (!controller.signal.aborted)
          setCaseReviewRecord({ data, rowVersion: activeRowVersion });
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setReadError(describeError(failure));
      });
    return () => controller.abort();
  }, [activeId, activeRowVersion, available, scope.projectId, readAttempt]);
  useEffect(() => {
    if (linkedRemoved || !activeId || !activeRevision || !available) return;
    const controller = new AbortController();
    setReadError(undefined);
    setDetail((entry) =>
      entry?.asset.id === activeId &&
      entry.asset.rowVersion === activeRowVersion
        ? entry
        : undefined,
    );
    void api(
      `/projects/${scope.projectId}/assets/${activeId}`,
      { signal: controller.signal },
      assetDetailSchema,
    )
      .then((response) => {
        if (controller.signal.aborted) return;
        if (
          response.asset.requirementVersionId !==
            active?.requirementVersionId ||
          response.asset.kind !== 'UI' ||
          response.asset.targetType !== 'case'
        ) {
          setReadError('此链接未定位到当前需求版本的 UI 用例。');
          return;
        }
        setDetail(response);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setReadError(describeError(failure));
      });
    return () => controller.abort();
  }, [
    linkedRemoved,
    readAttempt,
    activeId,
    activeRevision,
    activeRowVersion,
    available,
    scope.projectId,
    scope.requirementVersionId,
  ]);
  useEffect(() => {
    if (!scopePlan) return;
    const controller = new AbortController();
    setPlanItems(undefined);
    setPlanError(undefined);
    setChoice([]);
    void api(
      `/projects/${scope.projectId}/plans/ui-eligibility`,
      { signal: controller.signal },
      uiPlanEligibilitySchema,
    )
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        setPlanItems(items);
        setChoice(
          planCases
            .filter((asset) =>
              items.some((item) => Boolean(matchingApproval(asset, item))),
            )
            .map((asset) => asset.id),
        );
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setPlanError(describeError(failure));
      });
    return () => controller.abort();
  }, [scopePlan, scope.projectId, planCases]);

  const focusedDetail =
    linkedRemoved ?? (detail?.asset.id === activeId ? detail : undefined);
  const currentAsset = focusedDetail?.asset;
  const currentRowVersion = currentAsset?.rowVersion;
  useEffect(() => {
    if (
      activeRowVersion === undefined ||
      currentRowVersion === undefined ||
      currentRowVersion <= activeRowVersion
    )
      return;
    let activeRead = true;
    void onChanged().catch((failure: unknown) => {
      if (activeRead) setReadError(describeError(failure));
    });
    return () => {
      activeRead = false;
    };
  }, [activeId, activeRowVersion, currentRowVersion]);
  const revisions = focusedDetail?.revisions ?? [];
  const latestRevision = focusedDetail?.asset.revisionId;
  const revisionId = requestedRevision ?? latestRevision;
  const earlier = Boolean(
    requestedRevision && requestedRevision !== latestRevision,
  );
  const writable = tester && !readonly && !earlier && !currentAsset?.removedAt;
  const displayedReview =
    caseReviewRecord?.data.caseId === activeId &&
    caseReviewRecord?.data.revisionId === currentAsset?.revisionId &&
    caseReviewRecord?.rowVersion === activeRowVersion
      ? caseReviewRecord?.data
      : undefined;
  const draftKey = (asset: Asset) => asset.id + ':' + asset.revisionId;
  function updateDraft(
    key: string,
    value: CaseSuggestionDraft | undefined,
    matchingBody?: string,
  ) {
    setDrafts((previous) => {
      if (matchingBody !== undefined && previous[key]?.body !== matchingBody)
        return previous;
      const next = { ...previous };
      if (value) next[key] = value;
      else delete next[key];
      writeSuggestionDrafts(draftNamespace, next);
      return next;
    });
  }
  const eligibleForReview = writable
    ? cases.filter(
        (asset) =>
          statusOf(asset)?.reasons.length === 0 && !drafts[draftKey(asset)],
      )
    : [];
  const eligibleIds = new Set(eligibleForReview.map((asset) => asset.id));
  const selected = eligibleForReview.filter((asset) =>
    selectedCases.includes(asset.id),
  );
  const matchingApprovalIds = new Set(
    displayedRows
      .filter((asset) => !activeScene || asset.parentId === activeScene.id)
      .map((asset) => asset.id),
  );
  const selectedSet = new Set(selected.map((asset) => asset.id));
  const allSelected =
    eligibleForReview.length > 0 &&
    selected.length === eligibleForReview.length;
  const selectedOutsideFilter = selected.filter(
    (asset) => !matchingApprovalIds.has(asset.id),
  ).length;
  const currentApprovalFilter = useRef(matchingApprovalIds);
  currentApprovalFilter.current = matchingApprovalIds;
  const eligibility = new Map(planItems?.map((item) => [item.caseId, item]));
  const eligible = planCases.flatMap((asset) => {
    const approvalSnapshotId = matchingApproval(
      asset,
      eligibility.get(asset.id),
    );
    return approvalSnapshotId ? [{ asset, approvalSnapshotId }] : [];
  });
  const chosenApprovals = choice.flatMap(
    (id) => eligible.find(({ asset }) => asset.id === id) ?? [],
  );
  const blocked =
    planItems &&
    planCases.filter(
      (asset) => !matchingApproval(asset, eligibility.get(asset.id)),
    );
  const [eligibleCount, setEligibleCount] = useState<number>();
  useEffect(() => {
    if (readonly || !available || !tester || !planCases.length) {
      setEligibleCount(undefined);
      return;
    }
    const controller = new AbortController();
    void api(
      '/projects/' + scope.projectId + '/plans/ui-eligibility',
      { signal: controller.signal },
      uiPlanEligibilitySchema,
    )
      .then(({ items }) => {
        if (!controller.signal.aborted)
          setEligibleCount(
            planCases.filter((row) =>
              items.some((item) => Boolean(matchingApproval(row, item))),
            ).length,
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setEligibleCount(undefined);
      });
    return () => controller.abort();
  }, [readonly, available, tester, planCases, scope.projectId]);
  const origin =
    originRecord?.assetId === activeId ? originRecord?.origin : undefined;
  const sourceInScope =
    origin && cases.some((asset) => asset.id === origin.caseId);
  const openedRevision = revisions.find((entry) => entry.id === revisionId);
  const activeParents =
    active && !earlier && !readonly
      ? assets.filter(
          (item) =>
            !item.removedAt &&
            ((item.targetType === 'scenario' && item.id === active.parentId) ||
              (item.targetType === 'set' && item.id === active.setId)),
        )
      : [];
  const displayTitle = openedRevision?.content.title ?? active?.title;
  const nextCandidate = displayedRows[position + 1];
  const previousCandidate = displayedRows[position - 1];

  function select(id: string) {
    if (!busy && !approving) onCase(id);
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        busy ||
        approving ||
        loading ||
        scopePlan ||
        approvalConfirmation
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable=true],[role=combobox],.ant-dropdown,.ant-modal,.ant-drawer',
        )
      )
        return;
      if (
        document.querySelector(
          '.ant-modal-wrap:not([style*="display: none"]), .ant-drawer-open, .ant-dropdown:not(.ant-dropdown-hidden)',
        )
      )
        return;
      const candidate =
        event.key.toLowerCase() === 'j'
          ? nextCandidate
          : event.key.toLowerCase() === 'k'
            ? previousCandidate
            : undefined;
      if (candidate) {
        event.preventDefault();
        onCase(candidate.id);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [
    nextCandidate,
    previousCandidate,
    busy,
    approving,
    loading,
    scopePlan,
    approvalConfirmation,
    onCase,
  ]);
  useLayoutEffect(() => {
    if (loading) return;
    const reader = document.querySelector<HTMLElement>(
      '[data-ui-case-workbench] .ui-case-reader-content',
    );
    if (reader) reader.scrollTop = 0;
    const item = document.querySelector<HTMLElement>(
      '[data-ui-case-workbench] .ui-case-tree [aria-current="true"]',
    );
    for (
      let group = item?.closest('details');
      group;
      group = group.parentElement?.closest('details')
    )
      group.open = true;
    item?.scrollIntoView({ block: 'nearest' });
  }, [activeId, activeScene?.id, loading, wide]);
  async function acceptReceipt(
    record: ApprovalRecovery,
    result: ApprovalReceipt,
    omitted: string[] = [],
  ) {
    assertApprovalReceipt(record, result);
    if (
      record.discard &&
      result.results.some(
        (row) => row.id === record.discard?.id && row.status === 'approved',
      )
    )
      updateDraft(record.discard.key, undefined, record.discard.body);
    forgetApproval(approvalKey);
    setRecovery(undefined);
    const issues = result.results.flatMap((item) => {
      if (item.status === 'approved') return [];
      const title =
        cases.find((asset) => asset.id === item.id)?.title ?? item.id;
      const reason =
        item.status === 'conflict'
          ? '用例或评审信息已更新，请重新核对。'
          : item.reasons.join(' ');
      return [title + ' · ' + reason];
    });
    setApprovalIssues([...omitted, ...issues]);
    setSelectedCases([]);
    await onChanged();
  }

  async function approveCases(
    targets: Asset[],
    mode: 'selected' | 'remaining' | 'single' = 'selected',
  ) {
    if (
      approvalInFlight.current ||
      !writable ||
      busy ||
      recovery ||
      !targets.length
    )
      return;
    approvalInFlight.current = true;
    setApproving(true);
    setApprovalError(undefined);
    setApprovalIssues([]);
    try {
      const pending = readApprovalRecovery(approvalKey);
      if (pending) {
        setRecovery(pending);
        return;
      }
      const baselines = targets.map((asset) => ({
        id: asset.id,
        revisionId: asset.revisionId,
        rowVersion: asset.rowVersion,
      }));
      const remaining = mode === 'remaining';
      const commandId = crypto.randomUUID();
      const preview = await api(
        '/projects/' +
          scope.projectId +
          '/assets/' +
          (remaining ? 'remaining-approval-preview' : 'approval-previews'),
        {
          method: 'POST',
          body: remaining
            ? {
                commandId,
                requirementId: scope.requirementId,
                requirementVersionId: scope.requirementVersionId,
                baselines,
              }
            : {
                commandId,
                kind: 'UI',
                objectIds: targets.map((asset) => asset.id),
                baselines,
              },
        },
        precisePreviewSchema,
      );
      const requested = new Map(targets.map((asset) => [asset.id, asset]));
      const objectIds = preview.items.map((item) => item.id);
      const included = new Set(objectIds);
      if (
        included.size !== objectIds.length ||
        (!remaining && included.size !== requested.size) ||
        preview.items.some((item) => {
          const source = requested.get(item.id);
          return (
            !source ||
            (remaining &&
              (!item.eligible ||
                item.requirementVersionId !== scope.requirementVersionId ||
                item.revisionId !== source.revisionId ||
                item.rowVersion !== source.rowVersion))
          );
        })
      )
        throw new Error('审批范围已变化，请重新选择用例。');
      const omitted = targets
        .filter((asset) => !included.has(asset.id))
        .map((asset) => asset.title + ' · 当前状态或修订已变化，请重新核对。');
      if (!objectIds.length) {
        setApprovalIssues(omitted);
        await onChanged();
        return;
      }
      if (!approvalMounted.current) return;
      if (mode !== 'single') {
        const eligibleItems = preview.items
          .filter((item) => item.eligible)
          .map((item) => ({
            id: item.id,
            title: item.title,
            outside: !currentApprovalFilter.current.has(item.id),
          }));
        if (
          eligibleItems.some((item) => item.outside) &&
          !(await new Promise<boolean>((resolve) => {
            approvalDecision.current = resolve;
            setApprovalConfirmation(eligibleItems);
          }))
        )
          return;
      }
      if (!approvalMounted.current) return;
      const unresolved = readApprovalRecovery(approvalKey);
      if (unresolved) {
        setRecovery(unresolved);
        return;
      }
      const target = mode === 'single' ? targets[0] : undefined;
      const draft = target && drafts[draftKey(target)];
      const record = {
        commandId: crypto.randomUUID(),
        scopeDigest: preview.scopeDigest,
        objectIds,
        ...(target && draft
          ? {
              discard: {
                id: target.id,
                key: draftKey(target),
                body: draft.body,
              },
            }
          : {}),
      };
      rememberApproval(approvalKey, userId, record);
      let result;
      try {
        result = await api(
          `/projects/${scope.projectId}/assets/approve`,
          {
            method: 'POST',
            body: {
              commandId: record.commandId,
              scopeDigest: record.scopeDigest,
              objectIds,
              previewId: preview.previewId,
            },
          },
          approvalCommitReceiptSchema,
        );
      } catch (failure: unknown) {
        if (isUncertainMutationError(failure)) setRecovery(record);
        else forgetApproval(approvalKey);
        throw failure;
      }
      setRecovery(record);
      await acceptReceipt(record, result, omitted);
      if (
        mode === 'single' &&
        autoNext &&
        activeId &&
        result.results.some(
          (row) => row.id === activeId && row.status === 'approved',
        ) &&
        approvalMounted.current
      ) {
        const pending = [
          ...displayedRows.slice(position + 1),
          ...displayedRows.slice(0, Math.max(0, position)),
        ].find((row) => row.id !== activeId && caseStage(row) !== 'approved');
        if (pending) onCase(pending.id);
      }
    } catch (failure: unknown) {
      setApprovalError(describeError(failure));
    } finally {
      approvalInFlight.current = false;
      if (approvalMounted.current) setApproving(false);
    }
  }

  function finishApprovalConfirmation(confirmed: boolean) {
    const decision = approvalDecision.current;
    approvalDecision.current = undefined;
    setApprovalConfirmation(undefined);
    decision?.(confirmed);
  }

  async function recoverApproval() {
    if (!recovery || approvalInFlight.current) return;
    approvalInFlight.current = true;
    setApproving(true);
    try {
      const result = await api(
        `/projects/${scope.projectId}/assets/approval-receipts/${recovery.commandId}`,
        {},
        recoveredApprovalSchema,
      );
      if (result.status === 'completed' && result.response) {
        setApprovalError(undefined);
        await acceptReceipt(recovery, result.response);
      } else if (result.status === 'failed') {
        forgetApproval(approvalKey);
        setRecovery(undefined);
        setApprovalError('原审批未完成，请刷新用例后重新选择。');
      } else setApprovalError('原审批结果暂未返回，请稍后核对。');
    } catch (failure: unknown) {
      setApprovalError(describeError(failure));
    } finally {
      approvalInFlight.current = false;
      setApproving(false);
    }
  }

  function locate() {
    setFilter('all');
    setSearch('');
    requestAnimationFrame(() => {
      const node = document.querySelector<HTMLElement>(
        '[data-ui-case-workbench] .ui-case-tree [aria-current="true"]',
      );
      for (
        let group = node?.closest('details');
        group;
        group = group.parentElement?.closest('details')
      )
        group.open = true;
      node?.scrollIntoView({ block: 'nearest' });
      node?.focus({ preventScroll: true });
    });
  }

  const planDisabled =
    !tester || readonly || earlier || busy || approving || !cases.length;
  const addCase = () =>
    onAdd(
      activeScene ?? sceneAssets.find((row) => row.id === active?.parentId),
    );
  const canAdd = canWrite && !readonly && !earlier;
  const canEdit = canAdd && active && !active.removedAt;
  const readerTools = canEdit && (
    <Button
      size="small"
      type="text"
      title="编辑用例"
      aria-label="编辑用例"
      icon={<AppIcon name="edit" />}
      disabled={busy || approving}
      onClick={() => onEdit(active)}
    />
  );
  function showTab(tab: string) {
    setReaderTab(tab);
    document
      .querySelector('[data-ui-case-workbench] .ui-case-reader-content')
      ?.scrollTo(0, 0);
  }
  return (
    <section
      className="ui-case-workbench"
      data-ui-case-workbench
      data-reading={wide}
    >
      {wide && (
        <Modal
          title="用例工具"
          open={tools}
          width={480}
          centered
          onCancel={() => setTools(false)}
          footer={null}
        >
          <div
            className="night-case-tools"
            onClick={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest('button:not(:disabled)')
              )
                setTools(false);
            }}
          >
            <Button
              type="text"
              icon={<AppIcon name="check" />}
              onClick={onBack}
              disabled={busy || approving}
            >
              用例管理与覆盖
            </Button>
            <Button
              type="text"
              icon={<AimOutlined />}
              disabled={!active}
              onClick={() => {
                setWide(false);
                setDirectoryHidden(false);
                locate();
              }}
            >
              定位当前用例
            </Button>
            {active && (
              <>
                <Button
                  type="text"
                  icon={<AppIcon name="clock" />}
                  onClick={() => showTab('history')}
                >
                  修订与评审记录
                </Button>
                <Button
                  type="text"
                  icon={<AppIcon name="file" />}
                  onClick={() => showTab('basis')}
                >
                  查看编写依据
                </Button>
              </>
            )}
            {activeParents.map((row) => (
              <Button
                key={row.id}
                type="text"
                icon={
                  <AppIcon
                    name={row.targetType === 'set' ? 'stack' : 'folder-closed'}
                  />
                }
                disabled={busy || approving}
                onClick={() => setParentReview(row)}
              >
                {row.targetType === 'set' ? '测试集意见' : '场景意见'}
              </Button>
            ))}
            {canEdit && (
              <Button
                type="text"
                icon={<AppIcon name="edit" />}
                disabled={busy || approving}
                onClick={() => onEdit(active)}
              >
                编辑用例
              </Button>
            )}
            {canAdd && (
              <Button
                type="text"
                icon={<PlusOutlined />}
                disabled={busy || approving || !sceneAssets.length}
                onClick={addCase}
              >
                新增用例
              </Button>
            )}
            {writable && (
              <Button
                type="text"
                icon={<AppIcon name="check" />}
                disabled={busy || approving}
                onClick={() => {
                  setWide(false);
                  setDirectoryHidden(false);
                  setBatchOpen(true);
                }}
              >
                批量审批{selected.length ? ' · ' + selected.length : ''}
              </Button>
            )}
            <Button
              type="text"
              icon={<CalendarOutlined />}
              disabled={planDisabled}
              onClick={() => setScopePlan(true)}
            >
              预览执行范围
              {eligibleCount === undefined ? '' : ' · ' + eligibleCount}
            </Button>
          </div>
        </Modal>
      )}
      {parentReview && (
        <EditorDrawer
          open
          title={
            (parentReview.targetType === 'set' ? '测试集意见' : '场景意见') +
            ' · ' +
            parentReview.title
          }
          footer={
            <>
              <Button
                disabled={opinionBusy}
                onClick={() => setParentReview(undefined)}
              >
                关闭
              </Button>
              <span ref={setOpinionFooter} />
            </>
          }
          onCancel={() => {
            if (!opinionBusy) setParentReview(undefined);
          }}
          mask={{ closable: false }}
          keyboard={!opinionBusy}
          closable={!opinionBusy}
          width={590}
        >
          <AssetReviewPanel
            key={parentReview.id + parentReview.revisionId}
            projectId={scope.projectId}
            footer={opinionFooter}
            onBusy={setOpinionBusy}
            asset={parentReview}
            revisionId={parentReview.revisionId}
            tester={
              tester &&
              !readonly &&
              !earlier &&
              activeParents.some(
                (p) =>
                  p.id === parentReview.id &&
                  p.revisionId === parentReview.revisionId,
              )
            }
            onChanged={async () => {
              await onChanged();
              setParentReview(undefined);
            }}
          />
        </EditorDrawer>
      )}
      {wide ? (
        <header className="night-reading-heading">
          <div>
            <h1>用例评审</h1>
            <p>
              {scope.title} · v{scope.versionNo}
              {readonly ? ' · 只读' : ''}
            </p>
          </div>
          <Button
            icon={<FullscreenExitOutlined />}
            onClick={() => setWide(false)}
          >
            退出全宽
          </Button>
        </header>
      ) : (
        <StandaloneWorkbenchHeader
          title="用例评审"
          projectName={projectName}
          objectLabel={[requirementNumber, scope.title, 'v' + scope.versionNo]
            .filter(Boolean)
            .join(' · ')}
          backLabel="用例管理"
          onBack={onBack}
          backDisabled={busy || approving}
        />
      )}
      <div className="ui-case-workbench-main">
        <header className="ui-case-workbench-heading">
          {wide ? (
            <Button
              icon={<MoreOutlined />}
              aria-expanded={tools}
              onClick={() => setTools(true)}
            >
              用例工具
            </Button>
          ) : (
            <div className="night-review-progress">
              <Button
                size="small"
                type="text"
                icon={
                  directoryHidden ? (
                    <MenuUnfoldOutlined />
                  ) : (
                    <MenuFoldOutlined />
                  )
                }
                aria-label={directoryHidden ? '展开目录' : '收起目录'}
                onClick={() => setDirectoryHidden(!directoryHidden)}
              />
              <strong>评审进度</strong>
              <progress
                value={cases.filter((c) => caseStage(c) === 'approved').length}
                max={Math.max(1, cases.length)}
              />
              <span>
                {cases.filter((c) => caseStage(c) === 'approved').length} /{' '}
                {cases.length} 已通过
              </span>
              {scope.historical && <Tag>资料快照 v{scope.versionNo}</Tag>}
              {readonly && <Tag>只读</Tag>}
              <UiRequirementBasis scope={scope} cases={cases} />
            </div>
          )}
          <div className="night-review-actions">
            {!wide && (
              <>
                {writable && (
                  <Button
                    size="small"
                    icon={<MoreOutlined />}
                    aria-expanded={batchOpen}
                    onClick={() => setBatchOpen(!batchOpen)}
                  >
                    批量审批{selected.length ? ' · ' + selected.length : ''}
                  </Button>
                )}
                <Button
                  size="small"
                  icon={<FullscreenOutlined />}
                  onClick={() => setWide(true)}
                >
                  全宽阅读
                </Button>
                {canAdd && (
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={busy || approving || !sceneAssets.length}
                    onClick={addCase}
                  >
                    新增用例
                  </Button>
                )}
                <Button
                  size="small"
                  className="night-case-secondary"
                  icon={<CalendarOutlined />}
                  aria-label="预览执行范围"
                  disabled={planDisabled}
                  onClick={() => setScopePlan(true)}
                >
                  预览执行范围
                  {eligibleCount === undefined ? '' : ' · ' + eligibleCount}
                </Button>
              </>
            )}
            <kbd>J / K</kbd>
            <Button
              size="small"
              type="text"
              aria-label="上一条"
              title="上一条 · K"
              icon={<LeftOutlined />}
              disabled={busy || approving || position <= 0}
              onClick={() => previousCandidate && select(previousCandidate.id)}
            />
            <span>
              {position < 0 ? '—' : position + 1} / {displayedRows.length}
            </span>
            <Button
              size="small"
              type="text"
              aria-label="下一条"
              title="下一条 · J"
              icon={<RightOutlined />}
              disabled={busy || approving || position < 0 || !nextCandidate}
              onClick={() => nextCandidate && select(nextCandidate.id)}
            />
          </div>
        </header>
        {!wide && writable && !loading && available && batchOpen && (
          <div className="ui-case-batch-actions" aria-label="批量审批">
            <Checkbox
              checked={allSelected}
              indeterminate={selected.length > 0 && !allSelected}
              disabled={
                !eligibleForReview.length || busy || approving || !!recovery
              }
              onChange={(event) =>
                setSelectedCases(
                  event.target.checked
                    ? eligibleForReview.map((asset) => asset.id)
                    : [],
                )
              }
            >
              全选本需求可审批用例
            </Checkbox>
            <span role="status" className="caption">
              已选 {selected.length} 条 · 可审批 {eligibleForReview.length} 条
              {selectedOutsideFilter > 0 &&
                ' · 其中 ' + selectedOutsideFilter + ' 条在当前筛选外'}
            </span>
            {selected.length > 0 && (
              <details className="ui-case-selected-list">
                <summary>查看已选名单</summary>
                <ul>
                  {selected.map((asset) => (
                    <li key={asset.id}>{asset.title}</li>
                  ))}
                </ul>
              </details>
            )}
            <Button
              size="small"
              loading={approving}
              disabled={!selected.length || busy || !!recovery}
              onClick={() => void approveCases(selected)}
            >
              通过所选（{selected.length}）
            </Button>
            <Button
              size="small"
              disabled={
                !eligibleForReview.length || busy || approving || !!recovery
              }
              onClick={() => void approveCases(eligibleForReview, 'remaining')}
            >
              评审通过本需求版本剩余用例（{eligibleForReview.length}）
            </Button>
          </div>
        )}
        {stageError && (
          <Alert
            type="error"
            showIcon
            title={'审批资格读取失败。' + stageError}
          />
        )}
        {(approvalError || recovery) && (
          <Alert
            type={recovery ? 'warning' : 'error'}
            showIcon
            title={approvalError ?? '请核对原审批结果。'}
            action={
              recovery ? (
                <Button
                  size="small"
                  loading={approving}
                  onClick={() => void recoverApproval()}
                >
                  查询原结果
                </Button>
              ) : undefined
            }
          />
        )}
        {approvalIssues.length > 0 && (
          <Alert
            type="warning"
            showIcon
            closable
            onClose={() => setApprovalIssues([])}
            title="以下用例未能通过本次审批"
            description={
              <ul className="ui-case-approval-skips">
                {approvalIssues.map((issue, index) => (
                  <li key={index}>{issue}</li>
                ))}
              </ul>
            }
          />
        )}
        {(error || readError) && (
          <Alert
            type="error"
            showIcon
            title={error ?? readError}
            action={
              <Button
                size="small"
                onClick={() => {
                  setReadError(undefined);
                  setReadAttempt((value) => value + 1);
                  void onChanged().catch((failure: unknown) =>
                    setReadError(describeError(failure)),
                  );
                }}
              >
                重试读取
              </Button>
            }
          />
        )}
        {!loading && !available && !error && !readError && (
          <Alert
            type="info"
            showIcon
            title="此需求不在当前浏览范围。"
            action={
              <Button size="small" onClick={onBack}>
                返回 UI 用例管理
              </Button>
            }
          />
        )}
        {loading && !cases.length ? (
          <Skeleton active />
        ) : available && !activeScene && !requestedCase && !cases.length ? (
          error || readError ? null : (
            <Empty description="此需求暂无 UI 用例。" />
          )
        ) : (
          available && (
            <>
              <div
                className="ui-case-workbench-grid"
                data-wide={wide || directoryHidden}
              >
                <aside
                  className="ui-case-workbench-column ui-case-directory"
                  aria-label="场景与用例"
                >
                  <header className="ui-case-column-head">
                    <h2>场景与用例</h2>
                    {canWrite &&
                      !readonly &&
                      !earlier &&
                      sceneAssets.length >= 2 && (
                        <Button
                          size="small"
                          type="text"
                          onClick={() => onGroup()}
                          disabled={busy || approving}
                        >
                          模块分组
                        </Button>
                      )}
                    <span aria-live="polite" className="caption">
                      {displayedRows.length} / {cases.length} 条
                    </span>
                  </header>
                  <div className="ui-case-directory-search">
                    <Input
                      size="small"
                      allowClear
                      prefix={<SearchOutlined />}
                      aria-label="搜索用例目录"
                      placeholder="搜索场景、编号或标题"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    <Button
                      size="small"
                      icon={<AimOutlined />}
                      title="定位当前用例"
                      aria-label="定位当前用例"
                      onClick={locate}
                    />
                  </div>
                  <div className="ui-case-metrics">
                    {(Object.entries(filters) as [Filter, string][]).map(
                      ([key, label]) => (
                        <button
                          type="button"
                          key={key}
                          aria-pressed={filter === key}
                          onClick={() => setFilter(key)}
                        >
                          <span className="ui-case-measure">{label}</span>
                          <strong>
                            {key === 'all'
                              ? cases.length
                              : cases.filter(
                                  (asset) => caseStage(asset) === key,
                                ).length}
                          </strong>
                        </button>
                      ),
                    )}
                  </div>
                  <div className="ui-case-pane-scroll ui-case-tree">
                    {groupDirectory([...visibleSceneIds], (id) =>
                      id ? sceneModules.get(id) : undefined,
                    ).map((module) => (
                      <div className="night-scene-group" key={module.key}>
                        {module.title && (
                          <h3 className="ui-case-directory-module">
                            <span>
                              <AppIcon name="stack" />
                              {module.title}
                            </span>
                            {canWrite && !readonly && !earlier && (
                              <ModuleActionMenu
                                title={module.title}
                                disabled={busy || approving}
                                onGroup={() => onGroup(module.key)}
                                onAdd={() => onAddScene(module.key)}
                              />
                            )}
                          </h3>
                        )}
                        {module.rows.map((parentId) => {
                          const scene = sceneAssets.find(
                            (entry) => entry.id === parentId,
                          );
                          const group = displayedRows.filter(
                            (asset) => asset.parentId === parentId,
                          );
                          return (
                            <details
                              key={JSON.stringify([
                                parentId,
                                Boolean(search.trim()),
                              ])}
                              open
                            >
                              <summary>
                                <AppIcon name="folder" />
                                {parentId ? (
                                  <button
                                    type="button"
                                    className="ui-case-directory-scene"
                                    aria-current={parentId === activeScene?.id}
                                    disabled={busy}
                                    onClick={(event) => {
                                      event.preventDefault();
                                      onScene(parentId);
                                    }}
                                  >
                                    {scenarios.get(parentId) ?? '用例场景'}
                                  </button>
                                ) : (
                                  (scenarios.get(parentId ?? '') ?? '用例场景')
                                )}{' '}
                                <small>{group.length}</small>
                                {scene && canWrite && !readonly && !earlier && (
                                  <span
                                    className="night-actions"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <SceneActionMenu
                                      title={scene.title}
                                      tester={tester}
                                      disabled={busy || approving}
                                      onAction={(op) =>
                                        onSceneAction(scene, op)
                                      }
                                    />
                                  </span>
                                )}
                              </summary>
                              <div className="case-directory-branch">
                                {group.map((asset) => (
                                  <div
                                    className="ui-case-directory-entry"
                                    key={asset.id}
                                  >
                                    {eligibleIds.has(asset.id) && (
                                      <Checkbox
                                        aria-label={'选择' + asset.title}
                                        checked={selectedSet.has(asset.id)}
                                        disabled={
                                          busy || approving || Boolean(recovery)
                                        }
                                        onChange={(event) =>
                                          setSelectedCases((previous) =>
                                            event.target.checked
                                              ? [...previous, asset.id]
                                              : previous.filter(
                                                  (id) => id !== asset.id,
                                                ),
                                          )
                                        }
                                      />
                                    )}
                                    <button
                                      type="button"
                                      className="ui-case-directory-case"
                                      aria-current={asset.id === activeId}
                                      disabled={busy || approving}
                                      onClick={() => select(asset.id)}
                                    >
                                      <AppIcon name="file" />
                                      <strong>{asset.title}</strong>
                                      <span className="ui-case-directory-revision">
                                        {businessNumber(asset.id)} · r
                                        {asset.revisionNo}
                                      </span>
                                      <UiCaseStageBadge
                                        stage={caseStage(asset)}
                                      />
                                    </button>
                                  </div>
                                ))}
                              </div>
                              {!group.length && (
                                <p className="caption ui-case-library-no-rows">
                                  该场景暂无用例。
                                </p>
                              )}
                            </details>
                          );
                        })}
                      </div>
                    ))}
                    {!visibleSceneIds.size && (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="没有匹配用例。"
                      />
                    )}
                  </div>
                  <footer className="ui-case-column-foot">
                    {writable && (
                      <Button
                        size="small"
                        type="primary"
                        loading={approving}
                        disabled={!selected.length || busy || !!recovery}
                        onClick={() => void approveCases(selected)}
                      >
                        批量通过{selected.length ? ' ' + selected.length : ''}
                      </Button>
                    )}
                    <span>
                      {activeId && position < 0
                        ? '当前用例在筛选之外'
                        : sceneAssets.length + ' 个场景'}
                    </span>
                    {(search || filter !== 'all') && (
                      <Button
                        size="small"
                        type="text"
                        onClick={() => {
                          setFilter('all');
                          setSearch('');
                        }}
                      >
                        清除筛选
                      </Button>
                    )}
                  </footer>
                </aside>
                <NightPaneGrip side="left" label="场景与用例目录宽度" />
                <section
                  className="ui-case-workbench-column ui-case-workbench-reader"
                  aria-label="用例内容"
                >
                  <div
                    className="ui-case-pane-scroll ui-case-reader-content"
                    tabIndex={0}
                  >
                    {activeScene && 'objective' in activeScene.content ? (
                      <>
                        <h2 className="ui-case-reading-title">
                          {activeScene.title}
                        </h2>
                        <p className="caption">
                          {
                            cases.filter(
                              (item) => item.parentId === activeScene.id,
                            ).length
                          }{' '}
                          条用例
                        </p>
                        <h3>场景测试目标</h3>
                        <p className="preserve-lines">
                          {activeScene.content.objective}
                        </p>
                        {activeScene.content.sharedPreconditions.length > 0 && (
                          <section>
                            <h3>共享前置条件</h3>
                            <ul>
                              {activeScene.content.sharedPreconditions.map(
                                (condition, index) => (
                                  <li key={index}>{condition}</li>
                                ),
                              )}
                            </ul>
                          </section>
                        )}
                        {activeScene.content.basisRefs.length > 0 && (
                          <section>
                            <h3>资料依据</h3>
                            <ul>
                              {activeScene.content.basisRefs.map(
                                (basis, index) => (
                                  <li key={index}>
                                    {basis.description}
                                    {basis.locator && ' · ' + basis.locator}
                                  </li>
                                ),
                              )}
                            </ul>
                          </section>
                        )}
                      </>
                    ) : active ? (
                      <>
                        {latestRevision && revisionId && revisions.length ? (
                          <UiCaseReader
                            key={active.id}
                            tools={readerTools}
                            tab={readerTab}
                            onTab={showTab}
                            heading={
                              <>
                                <div className="ui-case-reading-meta">
                                  <span>
                                    {[
                                      active.module?.title ??
                                        sceneModules.get(active.parentId ?? '')
                                          ?.title,
                                      scenarios.get(active.parentId ?? '') ??
                                        '用例场景',
                                    ]
                                      .filter(Boolean)
                                      .join(' / ')}
                                  </span>
                                  <Typography.Text
                                    title={businessReference(active.id)}
                                    copyable={{
                                      text: businessReference(active.id),
                                      tooltips: ['复制用例编号', '已复制'],
                                    }}
                                  >
                                    {businessNumber(active.id)}
                                  </Typography.Text>
                                  {earlier ? (
                                    <Tag>历史修订</Tag>
                                  ) : (
                                    <UiCaseStageBadge
                                      stage={caseStage(currentAsset ?? active)}
                                    />
                                  )}
                                </div>
                                <h2 className="ui-case-reading-title">
                                  {displayTitle}
                                </h2>
                              </>
                            }
                            revisions={[...revisions].sort(
                              (a, b) => b.revisionNo - a.revisionNo,
                            )}
                            currentRevisionId={latestRevision}
                            revisionId={revisionId}
                            onRevision={(id) => {
                              if (!busy)
                                onRevision(
                                  id === latestRevision ? undefined : id,
                                );
                            }}
                            timeline={
                              <Space
                                direction="vertical"
                                className="ui-case-history"
                              >
                                {displayedReview && (
                                  <>
                                    <Typography.Text type="secondary">
                                      所属测试集 · {displayedReview.setTitle}
                                    </Typography.Text>
                                    {displayedReview.latestApproval && (
                                      <Typography.Text>
                                        最近审批通过 r
                                        {
                                          displayedReview.latestApproval
                                            .revisionNo
                                        }{' '}
                                        ·{' '}
                                        {formatBeijingTime(
                                          displayedReview.latestApproval
                                            .approvedAt,
                                          true,
                                        )}
                                      </Typography.Text>
                                    )}
                                  </>
                                )}
                                {displayedReview?.reopens
                                  .filter(
                                    (entry) => entry.revisionId === revisionId,
                                  )
                                  .map((entry) => (
                                    <Typography.Text key={entry.id}>
                                      {entry.actorName} 继续评审 ·{' '}
                                      {formatBeijingTime(entry.createdAt, true)}
                                    </Typography.Text>
                                  ))}
                                {origin && (
                                  <article>
                                    <strong>补充来源</strong>
                                    <p className="preserve-lines">
                                      {origin.note}
                                    </p>
                                    {sourceInScope && (
                                      <Button
                                        size="small"
                                        onClick={() => {
                                          onCase(origin.caseId);
                                          onRevision(origin.revisionId);
                                        }}
                                      >
                                        查看源用例修订
                                      </Button>
                                    )}
                                  </article>
                                )}
                                {originError?.assetId === active.id && (
                                  <Alert
                                    type="error"
                                    showIcon
                                    title={originError.message}
                                  />
                                )}
                                <AssetReviewPanel
                                  key={active.id + ':' + revisionId}
                                  projectId={scope.projectId}
                                  asset={currentAsset ?? active}
                                  revisionId={revisionId}
                                  tester={false}
                                  onChanged={onChanged}
                                />
                              </Space>
                            }
                          />
                        ) : readError ? null : (
                          <Skeleton active />
                        )}
                      </>
                    ) : error || readError ? null : (
                      <Empty
                        description={
                          requestedCase
                            ? '所选用例不在此范围。'
                            : '此需求版本暂无 UI 用例。'
                        }
                      >
                        {requestedCase && (
                          <Button size="small" onClick={onBack}>
                            返回 UI 用例管理
                          </Button>
                        )}
                      </Empty>
                    )}
                  </div>
                </section>
                <NightPaneGrip side="right" label="评审记录栏宽度" />
                <aside
                  className="ui-case-workbench-column ui-case-workbench-review"
                  aria-label={activeScene ? '场景意见' : '用例评审'}
                >
                  <header className="ui-case-column-head">
                    <h2>{activeScene ? '场景意见' : '评审记录'}</h2>
                    {(readonly || earlier) && <Tag>只读</Tag>}
                  </header>
                  <div className="ui-case-pane-scroll ui-case-review-content">
                    {activeScene ? (
                      <AssetReviewPanel
                        key={activeScene.id + ':' + activeScene.revisionId}
                        projectId={scope.projectId}
                        asset={activeScene}
                        revisionId={activeScene.revisionId}
                        tester={tester && !readonly}
                        onChanged={onChanged}
                      />
                    ) : earlier ? (
                      <Button size="small" onClick={() => onRevision()}>
                        切到当前修订
                      </Button>
                    ) : currentAsset && displayedReview ? (
                      <UiCaseReviewPane
                        key={draftKey(currentAsset)}
                        asset={currentAsset}
                        review={displayedReview}
                        draft={drafts[draftKey(currentAsset)]}
                        writable={writable && !recovery}
                        approving={approving}
                        approvalReasons={statusOf(currentAsset)?.reasons}
                        onDraft={(value) =>
                          updateDraft(draftKey(currentAsset), value)
                        }
                        autoNext={autoNext}
                        onAutoNext={setAutoNext}
                        onBusy={setBusy}
                        onApprove={() =>
                          void approveCases([currentAsset], 'single')
                        }
                        onReopened={async () => {
                          reopenFocus.current = currentAsset.id;
                          await onChanged();
                        }}
                        focusOnOpen={reopenFocus.current === currentAsset.id}
                        onSuggestionFocus={() => {
                          reopenFocus.current = undefined;
                        }}
                        onChanged={onChanged}
                      />
                    ) : active && !readError ? (
                      <Skeleton active paragraph={{ rows: 2 }} />
                    ) : null}
                    {activeParents.length > 0 && (
                      <div className="night-parent-opinions">
                        {activeParents.map((parent) => (
                          <Button
                            key={parent.id}
                            size="small"
                            type="link"
                            disabled={busy || approving}
                            title={parent.title}
                            onClick={() => setParentReview(parent)}
                          >
                            {parent.targetType === 'set'
                              ? '测试集意见'
                              : '场景意见'}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                </aside>
              </div>
            </>
          )
        )}
      </div>
      <Modal
        className="night-case-confirmation"
        destroyOnHidden
        title="审批包含筛选外用例？"
        open={Boolean(approvalConfirmation)}
        onCancel={() => finishApprovalConfirmation(false)}
        onOk={() => finishApprovalConfirmation(true)}
        cancelText="取消"
        okText={`确认通过 ${approvalConfirmation?.length ?? 0} 条`}
      >
        {approvalConfirmation && (
          <div className="stack">
            <p>
              {scope.title} · v{scope.versionNo}
            </p>
            <p>
              可审批 {approvalConfirmation.length} 条，其中{' '}
              {approvalConfirmation.filter((item) => item.outside).length}{' '}
              条在当前筛选外。
            </p>
            <details className="ui-case-selected-list">
              <summary>查看将通过的用例</summary>
              <ul>
                {approvalConfirmation.map((item) => (
                  <li key={item.id}>
                    {item.title}
                    {item.outside && '（筛选外）'}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </Modal>
      <EditorDrawer
        width={590}
        title="预览 UI 计划执行范围"
        open={scopePlan}
        onCancel={() => setScopePlan(false)}
        okText="带入计划"
        okButtonProps={{
          disabled: chosenApprovals.length === 0,
        }}
        onOk={() => {
          if (!chosenApprovals.length) return;
          routeLocation.hash = uiPlanHandoffHash(
            scope.projectId,
            planVersionId,
            chosenApprovals,
          );
        }}
      >
        {planError ? (
          <Alert type="error" showIcon title={planError} />
        ) : !planItems ? (
          <Skeleton active />
        ) : (
          <>
            <p className="caption">本轮需求资料 · v{scope.versionNo}</p>
            {eligible.length ? (
              <Checkbox.Group
                className="ui-case-plan-list"
                aria-label="计划用例"
                value={choice}
                onChange={setChoice}
              >
                {eligible.map(({ asset }) => (
                  <Checkbox key={asset.id} value={asset.id}>
                    {asset.title} · r{asset.revisionNo}
                    {asset.requirementBasis &&
                      asset.requirementBasis.basisVersionId !==
                        planVersionId && (
                        <small className="caption">
                          {' '}
                          · 编写依据 v{asset.requirementBasis.basisVersionNo} ·
                          本轮 v{scope.versionNo}
                        </small>
                      )}
                  </Checkbox>
                ))}
              </Checkbox.Group>
            ) : (
              <p>当前范围暂无可带入计划的批准修订。</p>
            )}
            {blocked && blocked.length > 0 && (
              <details className="ui-case-diff">
                <summary>暂无计划资格 · {blocked.length} 条</summary>
                {blocked.map((asset) => (
                  <article key={asset.id}>
                    <b>
                      {asset.title} · r{asset.revisionNo}
                    </b>
                    <p className="caption">
                      {eligibility.get(asset.id)?.reasons.join('；') ||
                        (eligibility.get(asset.id)?.eligible
                          ? '计划资格中的批准修订与当前用例不一致，请刷新范围核对。'
                          : '本次未取得可纳入计划的依据。')}
                    </p>
                  </article>
                ))}
              </details>
            )}
          </>
        )}
      </EditorDrawer>
    </section>
  );
}
