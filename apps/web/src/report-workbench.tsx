import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  businessOptionLabel,
  businessNumber,
  routeLocation,
  publicLink,
} from './business-numbers';
import { executionProgress } from '../../../packages/contracts/src/execution-progress';
import './case-directory.css';
import './report-directory.css';
import { AppIcon } from './app-icon';
import { NightPaneGrip } from './night-pane';
import { groupDirectory } from './asset-directory';
import type { ReactNode } from 'react';
import {
  AimOutlined,
  LeftOutlined,
  RightOutlined,
  DownOutlined,
  FilterOutlined,
  BarChartOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Drawer,
  Empty,
  Table,
  Select,
  Typography,
} from 'antd';
import { z } from 'zod';
import type { reportDetailSchema } from '../../../packages/contracts/src/ui-results';
import type { ReportHandling } from '../../../packages/contracts/src/report-handling';
import type { ReportProblemReviewScope } from '../../../packages/contracts/src/issues';
import { EvidenceGallery } from './evidence-gallery';
import type { EvidenceGalleryItem } from './evidence-gallery';
import {
  ReportResultReview,
  savedReportRetestDraft,
  retestOptions,
} from './report-result-review';
import { ReportBatchActions } from './report-batch';
import { ResultDetailPanel } from './result-detail';
import {
  ReportBlockageContext,
  reportOutcomeLabel,
  ResultOutcomeTag,
} from './result-steps';
import { UI_BLOCKAGE_POLICY } from '../../../packages/contracts/src/ui-blockage-rules';
import { ReportReviewPanel, reportProblemLabel } from './report-review';
import { issueStateLabels } from './issue-context';
import type { Project } from './types';
import { BeijingTime } from './beijing-time';
import { runStateSchema } from '../../../packages/contracts/src/domain';
import {
  DeliveryStatusTag,
  StatusTag,
  executionStateLabels,
} from './semantic-status';
import { ResultFilters } from './result-list';
import { storedExplorerSetting, storeExplorerSetting } from './explorer-tree';

type Report = z.infer<typeof reportDetailSchema>['report'];
type Facts = Report['facts'];
type Item = Facts['items'][number];
type Candidate = ReportHandling['problems'][number];
type Filter = 'all' | 'exceptional' | keyof Facts['statistics']['reported'];
type ReviewFilter = 'all' | 'pending' | 'retest' | 'confirmed' | 'dismissed';
type ReportSelection = {
  id: string;
  revisionId?: string;
  initialStep?: number;
  initialAction?: number;
  returnTo?: string;
};

const statusKeys = [
  'passed',
  'failed',
  'inconclusive',
  'blocked',
  'notExecuted',
  'notReported',
] as const;
const readingSchema = z.object({
  filter: z.enum(['all', 'exceptional', ...statusKeys]).default('all'),
  reviewFilter: z
    .enum(['all', 'pending', 'retest', 'confirmed', 'dismissed'])
    .default('all'),
  scenario: z.string().nullable().default(null),
});
function savedReading(key: string) {
  try {
    return readingSchema.parse(JSON.parse(storedExplorerSetting(key) ?? '{}'));
  } catch {
    return readingSchema.parse({});
  }
}
const reviewFilters: { value: ReviewFilter; label: string }[] = [
  { value: 'all', label: '全部处理状态' },
  { value: 'pending', label: '待复核' },
  { value: 'retest', label: '待复测 / 已登记复测' },
  { value: 'confirmed', label: '已确认' },
  { value: 'dismissed', label: '已排除' },
];
const sourceLabels = {
  plan: '测试计划',
  retestPreparation: '正式缺陷复测',
  debug: '调试',
  uiArchive: '本地独立归档',
} as const;
const resultStatus = (item: Item) =>
  item.result?.reportedOutcome ?? 'notReported';
function frozenDirectory(item: Item) {
  return 'directory' in item.scopeItem ? item.scopeItem.directory : undefined;
}
function scenarioKey(item: Item) {
  const scope = item.scopeItem;
  return 'scenarioId' in scope
    ? JSON.stringify([
        requirementKey(item),
        frozenDirectory(item)?.module?.id,
        scope.scenarioId,
      ])
    : JSON.stringify([
        scope.requirementId,
        scope.requirementVersionId,
        scope.scenario.title,
      ]);
}
function requirementKey(item: Item) {
  const directory = frozenDirectory(item);
  return (
    item.scopeItem.requirementVersionId ??
    directory?.requirementId ??
    ('requirementId' in item.scopeItem ? item.scopeItem.requirementId : '')
  );
}
function moduleKey(item: Item) {
  return JSON.stringify([
    'module',
    requirementKey(item),
    frozenDirectory(item)?.module?.id,
  ]);
}
function branchKeys(item: Item) {
  return [
    'requirement:' + requirementKey(item),
    moduleKey(item),
    scenarioKey(item),
  ];
}
function revealPath(previous: Set<string>, item: Item) {
  const next = new Set(previous);
  for (const key of branchKeys(item)) next.add(key);
  return next;
}
function itemNumber(item: Item) {
  return '#' + String(item.scopeItem.ordinal + 1).padStart(2, '0');
}
function caseReference(item: Item) {
  return businessNumber(item.scopeItem.caseId, '');
}
function observed(item: Item) {
  return !!item.result && item.result.reportedOutcome !== 'notExecuted';
}
function matchesReview(problems: Candidate[], filter: ReviewFilter) {
  if (filter === 'all') return true;
  return problems.some((problem) => {
    if (filter === 'pending')
      return (
        problem.state === 'pendingConfirmation' && !problem.latestReviewRetest
      );
    if (filter === 'retest')
      return (
        problem.state === 'pendingConfirmation' && !!problem.latestReviewRetest
      );
    return problem.state === filter;
  });
}
function reportScope(
  reportId: string,
  reportRevisionId: string,
  item: Item,
): ReportProblemReviewScope | null {
  return item.result
    ? {
        reportId,
        reportRevisionId,
        resultId: item.result.id,
        resultRevisionId: item.result.revisionId,
      }
    : null;
}
function reviewStep(item: Item, requested?: number) {
  const content = item.scopeItem.content;
  if (content.kind !== 'UI' || !item.result) return undefined;
  const observations = item.result.content.stepObservations ?? [];
  const failedAssertion = item.result.content.assertionResults?.find(
    (entry) => entry.outcome === 'failed',
  );
  const failedStep =
    failedAssertion &&
    item.result.content.observations?.find(
      (entry) =>
        entry.assertionIds?.includes(failedAssertion.assertionId) &&
        entry.stepOrdinals?.length,
    )?.stepOrdinals?.[0];
  const ordinal =
    requested ??
    observations.find((step) => step.outcome === 'failed')?.ordinal ??
    failedStep;
  if (!ordinal || ordinal > 100) return undefined;
  return observations.some((step) => step.ordinal === ordinal) ||
    ('steps' in content && !!content.steps?.[ordinal - 1])
    ? ordinal
    : undefined;
}
function reportEvidenceCoverage(facts: Facts) {
  const missing = new Set(facts.missingFileIds);
  const files = new Map(
    facts.evidence.map((item) => [item.localEvidenceId, item]),
  );
  const available = (refs: readonly string[]) =>
    refs.some((ref) => {
      const file = files.get(ref);
      return (
        file?.lastKnownFileStatus === 'verified' &&
        file.fileAvailable !== false &&
        !missing.has(file.fileId)
      );
    });
  let steps = 0,
    observedSteps = 0,
    evidencedSteps = 0;
  let assertions = 0,
    observedAssertions = 0,
    evidencedAssertions = 0;
  let refs = 0,
    gaps = 0;
  const distinct = new Set<string>();
  let actionCount = 0,
    viewportCount = 0,
    legacyCount = 0;
  for (const row of facts.items) {
    const {
      scopeItem: { content },
      result,
    } = row;
    const stepsForItem =
      content.kind === 'UI' && 'steps' in content ? (content.steps ?? []) : [];
    const assertionsForItem =
      'assertions' in content ? (content.assertions ?? []) : [];
    const observations = result?.content.observations ?? [];
    const legacy = result?.content.stepObservations ?? [];
    steps += stepsForItem.length;
    assertions += assertionsForItem.length;
    for (const [index] of stepsForItem.entries()) {
      const ordinal = index + 1;
      const records = [
        ...legacy.filter((entry) => entry.ordinal === ordinal),
        ...observations.filter((entry) =>
          entry.stepOrdinals?.includes(ordinal),
        ),
      ];
      if (records.length) observedSteps++;
      if (records.some((entry) => available(entry.evidenceRefs ?? [])))
        evidencedSteps++;
    }
    for (const { id } of assertionsForItem) {
      const records = observations.filter((entry) =>
        entry.assertionIds?.includes(id),
      );
      if (records.length) observedAssertions++;
      if (records.some((entry) => available(entry.evidenceRefs ?? [])))
        evidencedAssertions++;
    }
    for (const ref of result?.content.evidenceRefs ?? []) {
      refs++;
      const file = files.get(ref);
      if (file) distinct.add(file.fileId);
    }
    gaps += result?.content.evidenceGaps?.length ?? 0;
    if (facts.kind === 'UI' && result) {
      const actions = result.content.actionEvidence?.actions;
      actionCount += result.content.actualActions?.length ?? 0;
      if (!actions) legacyCount += result.content.actualActions?.length ?? 0;
      for (const action of actions ?? []) {
        if (action.viewport && available([action.viewport.evidenceRef]))
          viewportCount++;
        gaps += action.gaps?.length ?? 0;
      }
    }
  }
  return {
    steps,
    observedSteps,
    evidencedSteps,
    assertions,
    observedAssertions,
    evidencedAssertions,
    refs,
    gaps,
    distinct: distinct.size,
    actionCount,
    viewportCount,
    legacyCount,
  };
}

export function ReportWorkbench({
  project,
  userId,
  report,
  facts,
  toolbar,
  originalOutcome,
  snapshotActions,
  archived,
  handling,
  selection,
  viewedRevisionId,
  onChanged,
  onPreview,
}: {
  project: Project;
  userId: string;
  report: Report;
  facts: Facts;
  toolbar: ReactNode;
  originalOutcome: string | null;
  snapshotActions: ReactNode;
  archived: boolean;
  handling: ReportHandling | null;
  selection: ReportSelection | null;
  viewedRevisionId: string;
  onChanged: () => Promise<void>;
  onPreview: (item: EvidenceGalleryItem) => void;
}) {
  const preference = 'aitesthub:report:' + userId + ':' + project.id;
  const readingKey =
    preference +
    ':' +
    report.id +
    ':' +
    (archived ? viewedRevisionId : 'current');
  const [initial] = useState(() => {
    const showSkipped =
      new URLSearchParams(routeLocation.hash.split('?')[1]).get('show') ===
      'notExecuted';
    if (showSkipped || selection || originalOutcome)
      return readingSchema.parse({
        filter: showSkipped ? 'notExecuted' : 'all',
      });
    return savedReading(readingKey);
  });
  const [filter, setFilter] = useState<Filter>(initial.filter);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>(
    initial.reviewFilter,
  );
  const [scenario, setScenario] = useState<string | null>(initial.scenario);
  const [search, setSearch] = useState('');
  const [opened, setOpened] = useState(() => new Set<string>());
  const [searchClosed, setSearchClosed] = useState(() => new Set<string>());
  const [unreportedItemId, setUnreportedItemId] = useState<string | null>(null);
  const [railClosed, setRailClosed] = useState(
    () => storedExplorerSetting(preference + ':rail') === 'closed',
  );
  const [locateRequest, setLocateRequest] = useState(0);
  const [directoryClosed, setDirectoryClosed] = useState(false);
  const [showMetrics, setShowMetrics] = useState(
    () =>
      new URLSearchParams(routeLocation.hash.split('?')[1]).get('snapshot') ===
      '1',
  );
  const [showFilters, setShowFilters] = useState(false);
  const [locked, setLocked] = useState(false);
  const [advance, setAdvance] = useState(false);
  const [submitted, setSubmitted] = useState<
    Map<string, keyof typeof retestOptions>
  >(() => new Map());
  const registered = useMemo(() => {
    const map = new Map<string, keyof typeof retestOptions>();
    if (!archived)
      for (const entry of report.humanRetests ?? [])
        map.set(entry.revisionId, entry.outcome);
    for (const [key, value] of submitted) map.set(key, value);
    return map;
  }, [submitted, report.humanRetests, archived]);
  const resultPane = useRef<HTMLElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);
  const railToggleRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const railActivation = useRef<'keyboard' | 'pointer' | null>(null);
  const railReturnY = useRef<number | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
    if (
      query.get('show') === 'notExecuted' &&
      query.get('reportId') === report.id
    ) {
      if (filter === 'notExecuted') return;
      query.delete('show');
      routeLocation.replaceState(window.history.state, '', '#reports?' + query);
    }
    storeExplorerSetting(
      readingKey,
      JSON.stringify({ filter, reviewFilter, scenario }),
    );
  }, [readingKey, report.id, filter, reviewFilter, scenario]);
  useLayoutEffect(() => {
    if (!locateRequest) return;
    activeRowRef.current?.focus({ preventScroll: true });
    activeRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [locateRequest, selection?.id, unreportedItemId]);
  useLayoutEffect(() => {
    const activation = railActivation.current;
    const button = railToggleRef.current;
    if (!activation || !button) return;
    railActivation.current = null;
    button.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 1040px)').matches) {
      if (!railClosed)
        button.closest('aside')?.scrollIntoView({ block: 'start' });
      else if (railReturnY.current !== null)
        window.scrollTo({ top: railReturnY.current, behavior: 'instant' });
      else button.scrollIntoView({ block: 'center' });
    }
    if (activation === 'keyboard') button.scrollIntoView({ block: 'nearest' });
    if (railClosed) railReturnY.current = null;
  }, [railClosed]);
  const [draftChanged, setDraftChanged] = useState(0);
  const excludeDraftResultIds = useMemo(
    () =>
      facts.items.flatMap(({ result }) =>
        result && savedReportRetestDraft(userId, project.id, result.revisionId)
          ? [result.id]
          : [],
      ),
    [facts.items, userId, project.id, draftChanged],
  );
  const byResult = useMemo(() => {
    const map = new Map<string, Candidate[]>();
    for (const problem of handling?.problems ?? [])
      for (const resultId of problem.resultIds) {
        const existing = map.get(resultId) ?? [];
        existing.push(problem);
        map.set(resultId, existing);
      }
    return map;
  }, [handling]);
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; rows: Item[] }>();
    for (const item of facts.items) {
      const key = scenarioKey(item);
      const group = map.get(key) ?? {
        label: item.scopeItem.scenario?.title ?? '独立单接口用例',
        rows: [],
      };
      group.rows.push(item);
      map.set(key, group);
    }
    return map;
  }, [facts.items]);
  const canReview = !archived && report.canReview === true;
  const needle = search.trim().toLocaleLowerCase();
  const matched = facts.items.filter(
    (item) =>
      (!scenario || scenarioKey(item) === scenario) &&
      (filter === 'all' ||
        (filter === 'exceptional'
          ? resultStatus(item) !== 'passed'
          : resultStatus(item) === filter)) &&
      matchesReview(
        item.result ? (byResult.get(item.result.id) ?? []) : [],
        reviewFilter,
      ) &&
      (!needle ||
        [
          item.scopeItem.content.title,
          item.result?.content.resultSummary?.title,
          frozenDirectory(item)?.module?.title,
          frozenDirectory(item)?.title,
          item.scopeItem.scenario?.title,
          itemNumber(item),
          caseReference(item),
          businessNumber(item.result?.id, ''),
          'dataRow' in item.scopeItem
            ? item.scopeItem.dataRow?.name
            : undefined,
        ].some((part) => part?.toLocaleLowerCase().includes(needle))),
  );
  const linked = selection
    ? facts.items.find((item) => item.result?.id === selection.id)
    : undefined;
  const requestedOriginal = originalOutcome !== null && !selection;
  const focused = requestedOriginal
    ? facts.items.find(
        (item) =>
          (item.result?.initialOutcome ?? 'notReported') === originalOutcome,
      )
    : (linked ??
      facts.items.find(
        (item) => item.scopeItem.runItemId === unreportedItemId,
      ) ??
      (filter === 'notExecuted' ? matched[0] : undefined) ??
      facts.items[0]);
  const originalLabel = statusKeys.find((key) => key === originalOutcome);
  useLayoutEffect(() => {
    const target = requestedOriginal ? focused : linked;
    if (!target) return;
    if (requestedOriginal || !matched.includes(target)) {
      setFilter('all');
      setReviewFilter('all');
      setScenario(null);
      setSearch('');
    }
    if (!needle || !matched.includes(target))
      setOpened((previous) => revealPath(previous, target));
    setLocateRequest((value) => value + 1);
  }, [
    requestedOriginal,
    originalOutcome,
    linked?.result?.id,
    selection?.initialStep,
    selection?.initialAction,
  ]);
  const focusedRevision = linked ? selection?.revisionId : undefined;
  const previousRevision =
    focusedRevision && focused?.result?.revisionId !== focusedRevision;
  const detached = selection && !linked;
  const writableDetail = canReview && !previousRevision && !detached;
  function locateFocused() {
    if (!focused) return;
    setDirectoryClosed(false);
    const index = matched.indexOf(focused);
    if (index < 0) {
      setFilter('all');
      setReviewFilter('all');
      setScenario(null);
      setSearch('');
    }
    setSearchClosed(new Set());
    setOpened((previous) => revealPath(previous, focused));
    setLocateRequest((value) => value + 1);
  }
  function toggleScene(id: string) {
    const toggle = needle ? setSearchClosed : setOpened;
    toggle((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleRail(keyboard: boolean) {
    railActivation.current = keyboard ? 'keyboard' : 'pointer';
    if (railClosed) railReturnY.current = window.scrollY;
    const next = !railClosed;
    storeExplorerSetting(preference + ':rail', next ? 'closed' : 'open');
    setRailClosed(next);
  }
  function setHash(update: (query: URLSearchParams) => void) {
    const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
    query.delete('originalOutcome');
    query.delete('snapshot');
    query.delete('show');
    update(query);
    routeLocation.hash = `reports?${query}`;
  }
  useLayoutEffect(() => {
    resultPane.current?.scrollTo(0, 0);
  }, [focused?.scopeItem.runItemId, focusedRevision]);
  function move(step: number) {
    if (!matched.length || locked) return;
    const current = focused ? matched.indexOf(focused) : -1;
    const destination =
      current < 0
        ? step < 0
          ? matched.length - 1
          : 0
        : (current + step + matched.length) % matched.length;
    const item = matched[destination];
    if (!item) return;

    setSearchClosed(new Set());
    if (!needle) setOpened((previous) => revealPath(previous, item));
    focus(item);
    setLocateRequest((n) => n + 1);
  }
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        !['j', 'k'].includes(event.key) ||
        locked ||
        showMetrics
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable=true],[role=combobox],[role=dialog],[role=menu],.ant-dropdown',
        )
      )
        return;
      if (
        document.querySelector(
          '.ant-modal-wrap:not([style*="display: none"]),.ant-drawer-open,.ant-dropdown:not(.ant-dropdown-hidden)',
        )
      )
        return;
      event.preventDefault();
      move(event.key === 'j' ? 1 : -1);
    }
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  });
  function focus(item: Item, afterReceipt = false) {
    if (locked && !afterReceipt) return;
    setUnreportedItemId(item.result ? null : item.scopeItem.runItemId);
    setHash((query) => {
      for (const key of [
        'resultId',
        'resultRevisionId',
        'step',
        'action',
        'returnTo',
        'fromIssueId',
      ])
        query.delete(key);
      if (item.result) query.set('resultId', item.result.id);
    });
  }
  function issueLink(id: string) {
    const current = new URLSearchParams(routeLocation.hash.split('?')[1]);
    current.delete('returnTo');
    current.delete('fromIssueId');
    current.delete('reportsBack');
    current.delete('originalOutcome');
    current.delete('snapshot');
    if (focused?.result) current.set('resultId', focused.result.id);
    return (
      '#issues?' +
      new URLSearchParams({
        projectId: project.id,
        issueId: id,
        reportReturn: '#reports?' + current,
      })
    );
  }
  function chooseResultRevision(resultId: string, revisionId: string | null) {
    setHash((query) => {
      query.set('resultId', resultId);
      if (revisionId) query.set('resultRevisionId', revisionId);
      else query.delete('resultRevisionId');
    });
  }
  function renderRow(item: Item) {
    const candidates = item.result ? (byResult.get(item.result.id) ?? []) : [];
    const active = focused?.scopeItem.runItemId === item.scopeItem.runItemId;
    return (
      <div
        key={item.scopeItem.runItemId}
        className={`report-item ${active ? 'report-item-selected' : ''}`}
      >
        <button
          disabled={locked}
          title={[
            item.scopeItem.content.title,
            'dataRow' in item.scopeItem && item.scopeItem.dataRow?.name,
            ...candidates.map(reportProblemLabel),
          ]
            .filter(Boolean)
            .join(' · ')}
          className="report-item-select"
          type="button"
          aria-current={active ? 'true' : undefined}
          ref={active ? activeRowRef : undefined}
          onClick={() => focus(item)}
        >
          <span className="night-report-no">
            {String(item.scopeItem.ordinal + 1).padStart(2, '0')}
          </span>
          {caseReference(item) && (
            <span className="report-case-number">{caseReference(item)}</span>
          )}
          <ResultOutcomeTag outcome={resultStatus(item)} />
          <span className="night-item-text">
            <strong>{item.scopeItem.content.title}</strong>
            {'dataRow' in item.scopeItem && item.scopeItem.dataRow && (
              <span>{item.scopeItem.dataRow.name}</span>
            )}
            {!!candidates.length && (
              <span>{candidates.map(reportProblemLabel).join('、')}</span>
            )}
          </span>
        </button>
      </div>
    );
  }
  function linkedIssues(resultId: string) {
    const candidates = byResult.get(resultId) ?? [];
    return (
      handling?.issues.filter(
        (issue) =>
          issue.resultIds.includes(resultId) ||
          candidates.some((candidate) => candidate.issueIds.includes(issue.id)),
      ) ?? []
    );
  }
  function detail(item: Item | undefined) {
    if (!item)
      return requestedOriginal ? (
        <Alert
          showIcon
          type="warning"
          title={
            originalLabel
              ? `本报告当前可读范围内没有原判为“${reportOutcomeLabel(originalLabel, usesBlockagePolicy)}”的执行项。`
              : '链接中的原判状态无效。'
          }
          action={
            <Button
              onClick={() => {
                setUnreportedItemId(null);
                setHash(() => {});
              }}
            >
              查看全部结果
            </Button>
          }
        />
      ) : null;
    const result = item.result;
    if (!result)
      return (
        <Card size="small" title={item.scopeItem.content.title}>
          <Alert
            type="info"
            showIcon
            title="未回传执行结果"
            description="此项在冻结范围内，当前没有收到执行事实。"
          />
          <p className="caption">
            {item.scopeItem.scenario
              ? `场景 · ${item.scopeItem.scenario.title}`
              : '独立单接口用例'}
          </p>
        </Card>
      );
    const scope = item.scopeItem;
    const retest = registered.get(result.revisionId);
    const issues = linkedIssues(result.id);
    return (
      <>
        <div className="night-result-path">
          {[
            frozenDirectory(item)?.title,
            frozenDirectory(item)?.versionNo
              ? 'v' + frozenDirectory(item)?.versionNo
              : null,
            frozenDirectory(item)?.module?.title,
            scope.scenario?.title,
            itemNumber(item),
            caseReference(item),
            previousRevision ? '历史采集修订' : '采集 r' + result.revisionNo,
          ]
            .filter(Boolean)
            .join(' / ')}
        </div>
        {facts.kind === 'API' && scope.caseId && scope.caseRevisionId && (
          <a
            href={publicLink(
              `#api-regression?${new URLSearchParams({
                projectId: project.id,
                caseId: scope.caseId,
                revisionId: scope.caseRevisionId,
                view: 'workbench',
              })}`,
            )}
          >
            查看本轮冻结用例修订
          </a>
        )}
        <ResultDetailPanel
          key={item.scopeItem.runItemId}
          project={project}
          resultId={result.id}
          executionKind={facts.kind}
          inline
          reportWorkbench
          reportBasisRevisionId={focusedRevision ?? result.revisionId}
          reportSummary={
            !previousRevision
              ? (onAssess) => (
                  <div className="report-review-status night-result-summary">
                    {(
                      [
                        ['执行原判', result.initialOutcome],
                        ['当前上报', result.reportedOutcome],
                        ['人工最终结论', result.finalOutcome],
                        ['当前有效', result.effectiveOutcome],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <span>
                          {label}
                          {label === '人工最终结论' && onAssess && (
                            <button
                              type="button"
                              className="night-assess"
                              onClick={onAssess}
                            >
                              登记
                            </button>
                          )}
                        </span>
                        {value ? (
                          <ResultOutcomeTag outcome={value} />
                        ) : (
                          <StatusTag>未登记</StatusTag>
                        )}
                      </div>
                    ))}
                    <div>
                      <span>人工复测</span>
                      <StatusTag>
                        {retest
                          ? retestOptions[retest]
                          : archived
                            ? '查看复测记录'
                            : '未登记'}
                      </StatusTag>
                    </div>
                    <div>
                      <span>关联缺陷</span>
                      {issues.length ? (
                        issues.map((issue) => (
                          <a
                            key={issue.id}
                            href={publicLink(issueLink(issue.id))}
                            title={issue.number + ' · ' + issue.title}
                          >
                            {issue.number} ·{' '}
                            {issue.mergedIntoId
                              ? '已合并'
                              : issueStateLabels[issue.state]}
                          </a>
                        ))
                      ) : (
                        <StatusTag>{handling ? '未关联' : '未保存'}</StatusTag>
                      )}
                    </div>
                  </div>
                )
              : undefined
          }
          {...(selection?.initialStep
            ? { initialStep: selection.initialStep }
            : {})}
          initialAction={selection?.initialAction}
          onActionSelect={(id) =>
            setHash((query) => {
              query.set('resultId', result.id);
              query.set('action', String(id));
              query.delete('step');
            })
          }
          {...(selection?.returnTo ? { returnTo: selection.returnTo } : {})}
          {...(archived
            ? {
                archivedAssessment: {
                  outcome: result.finalOutcome,
                  reason: result.assessmentReason,
                },
              }
            : {})}
          {...(reportScope(report.id, report.revisionId, item)
            ? { reportReview: reportScope(report.id, report.revisionId, item)! }
            : {})}
          readOnly={!writableDetail}
          onRevisionSelect={(id) =>
            chooseResultRevision(
              result.id,
              id === result.revisionId ? null : id,
            )
          }
          onStepSelect={(id) =>
            setHash((query) => {
              query.set('resultId', result.id);
              query.set('step', String(id));
              query.delete('action');
            })
          }
          onClose={() => undefined}
          onChanged={onChanged}
        />
      </>
    );
  }
  function review(item: Item | undefined) {
    if (!item) return null;
    if (!item.result)
      return <p className="caption">未回传的执行项无法复核。</p>;
    const result = item.result;
    const candidates = byResult.get(result.id) ?? [];
    const scope = reportScope(report.id, viewedRevisionId, item)!;
    if (focusedRevision) scope.resultRevisionId = focusedRevision;
    const action =
      selection?.initialAction ??
      result.content.resultSummary?.focusActionOrdinal;
    const mapped = (result.content.observations ?? []).filter(
      (entry) => action && entry.actionOrdinals?.includes(action),
    );
    const matching = new Set(
      mapped.flatMap((entry) => entry.stepOrdinals ?? []),
    );
    const step = action
      ? matching.size === 1
        ? reviewStep(item, [...matching][0])
        : undefined
      : reviewStep(item, selection?.initialStep);
    if (step) scope.stepOrdinal = step;
    const reason = archived
      ? '历史报告只读，可查看该来源的复测与缺陷。'
      : previousRevision
        ? '历史结果修订只读。返回当前结果后可登记复测和提缺陷。'
        : detached
          ? '请重新选择此报告的结果后处理。'
          : !canReview
            ? '仅有项目测试角色可登记复测、提单和指派。'
            : undefined;
    const draftKey = `${userId}:${project.id}:${scope.resultRevisionId}`;
    const issues = linkedIssues(result.id);
    return (
      <>
        <ReportResultReview
          key={draftKey}
          projectId={project.id}
          userId={userId}
          scope={scope}
          item={item}
          executionLabel={
            facts.kind === 'UI'
              ? 'AI 测试记录 · ' + (facts.environmentName ?? '')
              : '接口执行记录'
          }
          aiFiles={facts.evidence
            .filter((file) =>
              result.content.evidenceRefs.includes(file.localEvidenceId),
            )
            .map((file) => ({
              fileId: file.fileId,
              originalName: file.originalName,
              fileAvailable:
                file.fileAvailable ?? file.lastKnownFileStatus === 'verified',
              manifest: file.manifest,
              source: file.manifest.source,
            }))}
          issues={issues}
          issueHref={issueLink}
          onDraftChanged={() => setDraftChanged((value) => value + 1)}
          advance={advance}
          setAdvance={setAdvance}
          onRecorded={(revision, outcome) =>
            setSubmitted((previous) =>
              previous.get(revision) === outcome
                ? previous
                : new Map(previous).set(revision, outcome),
            )
          }
          advanceLabel="下一条未登记"
          onBusy={setLocked}
          onSubmitted={(advance) => {
            if (advance) nextFailure(result.id);
          }}
          canAdvance={targets.some((row) => row.result?.id !== result.id)}
          readOnlyReason={reason}
          onOpenFile={onPreview}
          onIssueSaved={() => {
            void onChanged();
          }}
        />
        {candidates.length > 0 && (
          <details className="report-review-history">
            <summary>候选问题与原处理记录 · {candidates.length}</summary>
            {candidates.map((candidate) => (
              <ReportReviewPanel
                key={candidate.id}
                candidate={candidate}
                project={project}
                userId={userId}
                item={item}
                facts={facts}
                scope={scope}
                readOnly={!writableDetail}
                snapshot={archived}
                onChanged={onChanged}
                onPreview={onPreview}
              />
            ))}
          </details>
        )}
      </>
    );
  }
  // Group only matching rows in a single pass. Never split a scene at a page boundary.
  // Use the full frozen scope so a filter cannot change the directory hierarchy.
  const showRequirements = new Set(facts.items.map(requirementKey)).size > 1;
  const sceneGroups = groupDirectory(matched, (item) => ({
    key: scenarioKey(item),
    title: item.scopeItem.scenario?.title ?? '独立单接口用例',
  })).map((group) => ({
    id: group.key,
    label: group.title,
    visible: group.rows,
  }));
  const expanded = (key: string) =>
    needle ? !searchClosed.has(key) : opened.has(key);
  const directoryCounts = new Map<string, number>();
  for (const item of matched) {
    for (const key of ['requirement:' + requirementKey(item), moduleKey(item)])
      directoryCounts.set(key, (directoryCounts.get(key) ?? 0) + 1);
  }
  function directoryButton(key: string, title: string, className: string) {
    return (
      <button
        type="button"
        className={className + ' night-directory-toggle'}
        title={title}
        aria-expanded={expanded(key)}
        onClick={() => toggleScene(key)}
      >
        <DownOutlined rotate={expanded(key) ? 0 : -90} />
        <AppIcon
          name={className === 'report-directory-module' ? 'stack' : 'file'}
        />
        <span>{title}</span>
        <small>{directoryCounts.get(key) ?? 0}</small>
      </button>
    );
  }
  const coverage = [...groups.values()].filter((group) =>
    group.rows.some(observed),
  ).length;
  const evidenceCoverage = useMemo(
    () => reportEvidenceCoverage(facts),
    [facts],
  );
  const progress = executionProgress({
    state: facts.executionState,
    totalItems: facts.statistics.denominator,
    reportedItems: facts.statistics.reportedItems,
    notExecutedItems: facts.statistics.reported.notExecuted,
    lastProgressItems: facts.lastProgressItems,
  });
  const failures = facts.items.filter(
    (item) => item.result?.reportedOutcome === 'failed',
  );
  const remaining = failures.filter((item) => {
    const r = item.result;
    if (
      !r ||
      (r.finalOutcome && !r.assessmentBasisChanged) ||
      registered.has(r.revisionId)
    )
      return false;
    const candidates = byResult.get(r.id) ?? [];
    return (
      !linkedIssues(r.id).length &&
      !candidates.some(
        (p) =>
          p.state !== 'pendingConfirmation' ||
          (p.latestReviewRetest?.resultId === r.id &&
            p.latestReviewRetest.resultRevisionId === r.revisionId),
      )
    );
  });
  const pendingFailures = remaining.filter(
    (row) =>
      row.result && matchesReview(byResult.get(row.result.id) ?? [], 'pending'),
  );
  const targets = remaining;
  const reviewedCount = failures.length - remaining.length;
  const reviewedPercent = failures.length
    ? (100 * reviewedCount) / failures.length
    : 0;
  function nextFailure(exclude?: string) {
    const others = targets.filter(
      (item) => item.result?.id !== (exclude ?? focused?.result?.id),
    );
    const priority = pendingFailures.filter((item) => others.includes(item));
    const available = priority.length ? priority : others;
    const target =
      available.find(
        (item) => item.scopeItem.ordinal > (focused?.scopeItem.ordinal ?? -1),
      ) ?? available[0];
    if (!target) return;
    setFilter('failed');
    setScenario(null);
    setSearch('');
    setReviewFilter('all');

    setOpened((previous) => revealPath(previous, target));
    focus(target, !!exclude);
    setLocateRequest((n) => n + 1);
  }
  const railLabel = railClosed ? '展开人工复核与缺陷' : '收起人工复核与缺陷';
  const railToggle = (
    <Button
      ref={railToggleRef}
      className="report-rail-toggle"
      aria-label={railLabel}
      aria-expanded={!railClosed}
      aria-controls="report-review-content"
      title={railLabel}
      size="small"
      icon={railClosed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
      onClick={(event) => toggleRail(event.detail === 0)}
    >
      {railClosed ? '人工复核与缺陷' : undefined}
    </Button>
  );
  const usesBlockagePolicy =
    'resultPolicy' in facts.scope &&
    facts.scope.resultPolicy === UI_BLOCKAGE_POLICY;
  const content = (
    <div className="report-workbench-content">
      <div className="report-workbench-heading">
        <Button
          size="small"
          aria-expanded={!directoryClosed}
          title={directoryClosed ? '展开结果目录' : '收起结果目录'}
          aria-label={directoryClosed ? '展开结果目录' : '收起结果目录'}
          icon={directoryClosed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          onClick={() => setDirectoryClosed((value) => !value)}
        />
        <div className="night-report-name">
          <Typography.Title level={2} ellipsis={{ tooltip: true }}>
            {'title' in facts.scope
              ? facts.scope.title
              : facts.kind === 'UI'
                ? 'UI 测试报告'
                : '接口测试报告'}
          </Typography.Title>
          <span className="report-workbench-meta">
            {facts.environmentName && (
              <span className="night-short-label" title={facts.environmentName}>
                {facts.environmentName}
              </span>
            )}
            <span>{sourceLabels[facts.scope.sourceType]}</span>
            <DeliveryStatusTag status={facts.deliveryStatus} />
          </span>
        </div>
        <div
          className="night-failed-count"
          title="按当前上报失败项统计。有复测记录（含待复测）、有效人工结论、关联缺陷或已处理的候选问题时计入已登记。登记不代表问题已解决。"
        >
          <span>
            失败项 <b>{failures.length}</b>
          </span>
          {!archived && (
            <>
              <progress
                aria-label="失败项登记进度"
                value={reviewedPercent}
                max={100}
              />
              <span>
                已登记 {reviewedCount} / {failures.length}
              </span>
            </>
          )}
          {pendingFailures.length > 0 && (
            <span>待确认 {pendingFailures.length}</span>
          )}
        </div>
        <div className="report-workbench-controls">
          {toolbar}
          <Button
            icon={<BarChartOutlined />}
            onClick={() => setShowMetrics(true)}
          >
            执行快照
          </Button>
          <ReportBatchActions
            projectId={project.id}
            reportId={report.id}
            reportRevisionId={viewedRevisionId}
            allowed={canReview}
            archived={archived}
            changedAt={handling?.capturedAt ?? facts.capturedAt}
            excludeDraftResultIds={excludeDraftResultIds}
            onChanged={onChanged}
            issueHref={issueLink}
          />
          {!archived && handling && (
            <Button
              className="night-next-review"
              disabled={locked || !targets.some((row) => row !== focused)}
              onClick={() => nextFailure()}
            >
              下一条未登记
            </Button>
          )}
          <div className="night-review-nav">
            <kbd>J / K</kbd>
            <Button
              title="上一条 (K)"
              aria-label="上一条"
              type="text"
              icon={<LeftOutlined />}
              disabled={locked || !matched.length}
              onClick={() => move(-1)}
            />
            <Button
              title="下一条 (J)"
              aria-label="下一条"
              type="text"
              icon={<RightOutlined />}
              disabled={locked || !matched.length}
              onClick={() => move(1)}
            />
            {railClosed && railToggle}
          </div>
        </div>
      </div>
      {detached && (
        <Alert
          type="warning"
          showIcon
          title="链接结果不属于此报告修订的范围"
          description="仍可在有权限时单独打开原链接结果。"
          action={
            <Button
              href={publicLink(
                `#reports?${new URLSearchParams({ projectId: project.id, resultId: selection.id, ...(selection.revisionId ? { resultRevisionId: selection.revisionId } : {}) })}`,
              )}
            >
              查看原结果
            </Button>
          }
        />
      )}
      <div
        className={[
          'report-desk-grid',
          railClosed ? 'report-desk-rail-closed' : '',
          directoryClosed ? 'night-left-closed' : '',
        ].join(' ')}
      >
        <section
          hidden={directoryClosed}
          className="report-case-list"
          aria-label="场景与用例"
        >
          <div className="report-pane-heading">
            <h2>
              执行结果 · {matched.length} / {facts.items.length}
            </h2>
            <Button
              aria-label="定位当前结果"
              title="定位当前结果"
              size="small"
              icon={<AimOutlined />}
              disabled={!focused}
              onClick={locateFocused}
            >
              定位当前
            </Button>
          </div>
          <div className="night-status-filter segmented" aria-label="上报状态">
            {(['all', 'failed', 'exceptional', 'passed'] as const).map(
              (key) => (
                <button
                  key={key}
                  type="button"
                  className={filter === key ? 'tab active' : 'tab'}
                  aria-pressed={filter === key}
                  title={
                    key === 'exceptional'
                      ? '包括失败、阻塞、证据不足、未执行及未回传'
                      : undefined
                  }
                  onClick={() => {
                    setFilter(key);
                  }}
                >
                  {key === 'all'
                    ? '全部'
                    : key === 'exceptional'
                      ? '异常'
                      : reportOutcomeLabel(key, usesBlockagePolicy)}
                </button>
              ),
            )}
            <Button
              type="text"
              size="small"
              aria-label="更多结果筛选"
              aria-expanded={showFilters}
              onClick={() => setShowFilters((open) => !open)}
              icon={<FilterOutlined />}
            />
          </div>
          <div
            className={
              showFilters ||
              scenario ||
              reviewFilter !== 'all' ||
              !['all', 'failed', 'exceptional', 'passed'].includes(filter)
                ? 'night-filter-expanded'
                : 'night-filter-condensed'
            }
          >
            <ResultFilters
              search={{
                label: '搜索范围、用例或场景',
                placeholder: '搜索编号、用例或场景',
                value: search,
                onChange: (value) => {
                  setSearchClosed(new Set());
                  setSearch(value);
                },
              }}
              onReset={() => {
                setFilter('all');
                setScenario(null);
                setReviewFilter('all');
                setSearch('');
              }}
              summary={`${matched.length}/${facts.statistics.denominator} 项`}
            >
              <Select<Filter>
                aria-label="按上报状态筛选"
                value={filter}
                options={[
                  { value: 'all', label: '全部上报状态' },
                  { value: 'exceptional', label: '异常（含全部非通过项）' },
                  ...statusKeys.map((key) => ({
                    value: key,
                    label: reportOutcomeLabel(key, usesBlockagePolicy),
                  })),
                ]}
                onChange={(value) => {
                  setFilter(value);
                }}
              />
              <Select
                labelRender={businessOptionLabel}
                aria-label="按场景筛选"
                allowClear
                placeholder="全部场景"
                value={scenario}
                options={[...groups].map(([id, group]) => ({
                  value: id,
                  label: group.label,
                }))}
                onChange={(value?: string) => {
                  setScenario(value ?? null);
                }}
              />
              <Select
                aria-label="人工处理状态"
                value={reviewFilter}
                options={reviewFilters}
                onChange={(value) => {
                  setReviewFilter(value);
                }}
              />
            </ResultFilters>
          </div>
          <div className="night-report-tree">
            {!sceneGroups.length && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="没有匹配结果"
              />
            )}
            {groupDirectory(sceneGroups, (group) => {
              const entry = group.visible[0];
              const directory = entry && frozenDirectory(entry);
              return directory && entry
                ? {
                    key:
                      entry.scopeItem.requirementVersionId ??
                      directory.requirementId,
                    title: directory.title + ' · v' + directory.versionNo,
                  }
                : entry && requirementKey(entry)
                  ? {
                      key: requirementKey(entry),
                      title: businessNumber(
                        requirementKey(entry),
                        '需求快照未记录名称',
                      ),
                    }
                  : undefined;
            }).map((requirement) => (
              <div
                key={requirement.key}
                className="report-requirement-group"
                data-nested={showRequirements && !!requirement.title}
              >
                {showRequirements &&
                  requirement.title &&
                  directoryButton(
                    'requirement:' + requirement.key,
                    requirement.title,
                    'report-directory-requirement',
                  )}
                {(!showRequirements ||
                  !requirement.title ||
                  expanded('requirement:' + requirement.key)) &&
                  groupDirectory(
                    requirement.rows,
                    (group) =>
                      group.visible[0] &&
                      frozenDirectory(group.visible[0])?.module,
                  ).map((module) => (
                    <div
                      key={module.key}
                      className={
                        module.title ? 'report-module-group' : undefined
                      }
                    >
                      {module.title &&
                        directoryButton(
                          JSON.stringify([
                            'module',
                            requirement.key,
                            module.key,
                          ]),
                          module.title,
                          'report-directory-module',
                        )}
                      {(!module.title ||
                        expanded(
                          JSON.stringify([
                            'module',
                            requirement.key,
                            module.key,
                          ]),
                        )) &&
                        module.rows.map((group) => (
                          <section key={group.id}>
                            <button
                              type="button"
                              className="report-scene-label"
                              data-current={
                                focused && scenarioKey(focused) === group.id
                              }
                              title={group.label}
                              aria-expanded={expanded(group.id)}
                              onClick={() => toggleScene(group.id)}
                            >
                              <DownOutlined
                                rotate={expanded(group.id) ? 0 : -90}
                              />
                              <AppIcon name="folder" />
                              <span>{group.label}</span>
                              <small
                                title={`已执行 ${group.visible.filter(observed).length}/${group.visible.length}`}
                              >
                                {group.visible.length}
                              </small>
                            </button>
                            {expanded(group.id) && (
                              <div className="case-directory-branch">
                                {group.visible.map(renderRow)}
                              </div>
                            )}
                          </section>
                        ))}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </section>
        {!directoryClosed && (
          <NightPaneGrip side="left" label="结果目录宽度" min={200} />
        )}
        <section
          className="report-result-pane"
          aria-label="执行结果"
          ref={resultPane}
        >
          {focused && !matched.includes(focused) && (
            <Alert
              className="section-alert"
              type="info"
              showIcon
              title={`当前结果不在筛选范围内，已匹配 ${matched.length} / ${facts.items.length} 项。`}
              action={
                <Button size="small" onClick={locateFocused}>
                  定位当前结果
                </Button>
              }
            />
          )}
          {requestedOriginal && originalLabel && focused && (
            <div className="night-original-target" role="status">
              已定位到第 {focused.scopeItem.ordinal + 1} 项 · 执行原判{' '}
              <ResultOutcomeTag outcome={originalLabel} />
              {focused.result &&
                focused.result.reportedOutcome !== originalLabel &&
                ' · 当前上报已更正'}
            </div>
          )}
          {filter === 'notExecuted' && matched.length > 0 && (
            <section className="report-skipped-summary" aria-label="未执行原因">
              <h3>未执行原因 · {matched.length} 项</h3>
              {matched.map((item) => (
                <article key={item.scopeItem.runItemId}>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      focus(item);
                      setOpened((previous) => revealPath(previous, item));
                      setLocateRequest((value) => value + 1);
                    }}
                  >
                    {itemNumber(item)} {caseReference(item)}{' '}
                    {item.scopeItem.content.title}
                  </button>
                  <p>
                    {item.result?.content.reason ||
                      item.result?.content.actualObservations ||
                      '未说明原因'}
                  </p>
                </article>
              ))}
            </section>
          )}
          {detail(focused)}
        </section>
        {!railClosed && (
          <NightPaneGrip side="right" label="复核区宽度" min={292} />
        )}
        <aside
          className="report-review-rail"
          aria-label="人工复核与缺陷"
          hidden={railClosed}
        >
          <div className="report-pane-heading">
            <h2>人工复核与缺陷</h2>
            {!railClosed && railToggle}
          </div>
          <div id="report-review-content">{review(focused)}</div>
        </aside>
      </div>

      <Drawer
        title="执行快照"
        width={780}
        footer={
          <div className="row wrap night-execution-footer">
            {snapshotActions}
            <Button onClick={() => setShowMetrics(false)}>关闭</Button>
          </div>
        }
        open={showMetrics}
        onClose={() => setShowMetrics(false)}
        className="night-execution-drawer"
      >
        <p className="caption">
          执行编号 {businessNumber(facts.runId, '未记录')} · 统计时间{' '}
          <BeijingTime value={facts.capturedAt} detail />
        </p>
        <p className="row wrap">
          <strong>{progress.label}</strong>
          {progress.lastReported && <span>{progress.lastReported}</span>}
          <span>{progress.returned}</span>
          <DeliveryStatusTag status={facts.deliveryStatus} />
        </p>
        <div className="report-metrics">
          <button
            type="button"
            aria-pressed={filter === 'all'}
            title={'已覆盖场景 ' + coverage + '/' + groups.size}
            onClick={() => {
              setFilter('all');
              setShowMetrics(false);
            }}
          >
            <span>执行范围</span>
            <strong>{facts.statistics.denominator}</strong>
          </button>
          {statusKeys.map((key) => (
            <button
              type="button"
              aria-pressed={filter === key}
              key={key}
              onClick={() => {
                setFilter(key);
                setShowMetrics(false);
              }}
            >
              <span>
                {key === 'passed' || key === 'failed' ? '当前 ' : ''}
                {reportOutcomeLabel(key, usesBlockagePolicy)}
              </span>
              <strong>{facts.statistics.reported[key]}</strong>
            </button>
          ))}
        </div>
        <div className="report-evidence-coverage" aria-label="观察与证据覆盖">
          {facts.kind === 'UI' && (
            <div>
              <span>视口主图可读的实际动作</span>
              <strong>
                {evidenceCoverage.viewportCount}/{evidenceCoverage.actionCount}{' '}
                步
              </strong>
              {evidenceCoverage.legacyCount > 0 && (
                <small>{evidenceCoverage.legacyCount} 步未登记主图来源</small>
              )}
            </div>
          )}
          <div>
            <span>关键观察</span>
            <strong>
              {evidenceCoverage.assertions
                ? `${evidenceCoverage.observedAssertions}/${evidenceCoverage.assertions} 个业务断言`
                : `${evidenceCoverage.observedSteps}/${evidenceCoverage.steps} 个冻结步骤`}
            </strong>
          </div>
          <div>
            <span>已核验证据</span>
            <strong>
              {evidenceCoverage.assertions
                ? `${evidenceCoverage.evidencedAssertions}/${evidenceCoverage.assertions} 个业务断言`
                : `${evidenceCoverage.evidencedSteps}/${evidenceCoverage.steps} 个冻结步骤`}
            </strong>
          </div>
          <div>
            <span>原件与引用</span>
            <strong>
              {evidenceCoverage.distinct} 件 · {evidenceCoverage.refs} 次引用
            </strong>
          </div>
          <div>
            <span>文件交付与采集</span>
            <strong>
              待核验 {facts.missingFileIds.length} 件 · 缺口{' '}
              {evidenceCoverage.gaps} 项
            </strong>
          </div>
        </div>
        <section className="night-snapshot-items">
          <h3>逐项判断 · {facts.items.length} 项</h3>
          <Table<Item>
            rowKey={(item) => item.scopeItem.runItemId}
            pagination={{
              pageSize: 10,
              hideOnSinglePage: true,
              showSizeChanger: false,
            }}
            size="small"
            tableLayout="fixed"
            dataSource={facts.items}
            columns={[
              {
                title: '用例',
                render: (_, item) => (
                  <button
                    type="button"
                    className="night-name"
                    disabled={locked}
                    onClick={() => {
                      setShowMetrics(false);
                      setFilter('all');
                      setReviewFilter('all');
                      setScenario(null);
                      setSearch('');

                      setOpened((previous) => revealPath(previous, item));
                      setDirectoryClosed(false);
                      focus(item);
                      setLocateRequest((value) => value + 1);
                    }}
                  >
                    {itemNumber(item)} {item.scopeItem.content.title}
                  </button>
                ),
              },
              {
                title: '执行原判',
                width: 94,
                render: (_, item) => (
                  <ResultOutcomeTag
                    outcome={item.result?.initialOutcome ?? 'notReported'}
                  />
                ),
              },
              {
                title: '当前上报',
                width: 94,
                render: (_, item) => (
                  <ResultOutcomeTag outcome={resultStatus(item)} />
                ),
              },
              {
                title: '人工最终结论',
                width: 110,
                render: (_, item) =>
                  item.result?.finalOutcome ? (
                    <ResultOutcomeTag outcome={item.result.finalOutcome} />
                  ) : (
                    '未登记'
                  ),
              },
              {
                title: '当前有效',
                width: 94,
                render: (_, item) => (
                  <ResultOutcomeTag
                    outcome={item.result?.effectiveOutcome ?? 'notReported'}
                  />
                ),
              },
            ]}
          />
        </section>
        <Collapse
          items={[
            {
              key: 'source',
              label: '执行来源、需求快照与交付',
              children: (
                <Descriptions
                  size="small"
                  column={{ xs: 1, sm: 2 }}
                  items={[
                    {
                      key: 'run',
                      label: '执行编号',
                      children: businessNumber(facts.runId),
                    },
                    {
                      key: 'source',
                      label: '来源修订',
                      children: businessNumber(facts.scope.sourceRevisionId),
                    },
                    {
                      key: 'build',
                      label: '验证构建',
                      children: facts.scope.productBuild ?? '未记录',
                    },
                    {
                      key: 'env',
                      label: '冻结环境',
                      children:
                        facts.environmentName ??
                        businessNumber(facts.scope.environmentId),
                    },
                    {
                      key: 'observations',
                      label: '全轮冻结步骤',
                      children: `${evidenceCoverage.steps} 步 · 已记录 ${evidenceCoverage.observedSteps} · 有可读证据 ${evidenceCoverage.evidencedSteps}`,
                    },
                    {
                      key: 'state',
                      label: '执行状态',
                      children: (() => {
                        const state = runStateSchema.safeParse(
                          facts.executionState,
                        );
                        return state.success
                          ? executionStateLabels[state.data]
                          : '未记录执行状态';
                      })(),
                    },
                    {
                      key: 'versions',
                      label: '需求修订',
                      children:
                        [
                          ...new Set(
                            facts.scope.items.flatMap((item) =>
                              item.requirementVersionId
                                ? [businessNumber(item.requirementVersionId)]
                                : [],
                            ),
                          ),
                        ].join('、') || '未记录',
                    },
                    {
                      key: 'file',
                      label: '附件核验',
                      children: facts.missingFileIds.length
                        ? `待补原件 ${facts.missingFileIds.length} 项`
                        : '无登记缺失附件',
                    },
                  ]}
                />
              ),
            },
          ]}
        />
        {facts.evidence.length > 0 && (
          <Collapse
            items={[
              {
                key: 'evidence',
                label: `报告证据清单 · ${facts.evidence.length} 件`,
                children: (
                  <EvidenceGallery
                    items={facts.evidence.map((row) => ({
                      fileId: row.fileId,
                      manifest: row.manifest,
                      originalName: row.originalName,
                      fileStatus: row.lastKnownFileStatus,
                      addition: row.addition,
                      ...(row.fileAvailable !== undefined
                        ? { fileAvailable: row.fileAvailable }
                        : {}),
                      source: row.manifest.source,
                    }))}
                    onOpen={onPreview}
                  />
                ),
              },
            ]}
          />
        )}
      </Drawer>
    </div>
  );
  return (
    <ReportBlockageContext.Provider value={usesBlockagePolicy}>
      {content}
    </ReportBlockageContext.Provider>
  );
}
