import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  Pagination,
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
import type { Project } from './types';
import { BeijingTime } from './beijing-time';
import { DeliveryStatusTag, StatusTag } from './semantic-status';
import { ResultFilters, ResultPagination } from './result-list';
import { storedExplorerSetting, storeExplorerSetting } from './explorer-tree';

type Report = z.infer<typeof reportDetailSchema>['report'];
type Facts = Report['facts'];
type Item = Facts['items'][number];
type Candidate = ReportHandling['problems'][number];
type Filter = 'all' | keyof Facts['statistics']['reported'];
type ReviewFilter = 'all' | 'pending' | 'retest' | 'confirmed' | 'dismissed';
type ReportSelection = {
  id: string;
  revisionId?: string;
  initialStep?: number;
  initialAction?: number;
  returnTo?: string;
};

const pageSize = 20;
const statusKeys = [
  'passed',
  'failed',
  'inconclusive',
  'blocked',
  'notExecuted',
  'notReported',
] as const;
const readingSchema = z.object({
  filter: z.enum(['all', ...statusKeys]).default('all'),
  reviewFilter: z
    .enum(['all', 'pending', 'retest', 'confirmed', 'dismissed'])
    .default('all'),
  scenario: z.string().nullable().default(null),
  search: z.string().default(''),
  page: z.number().int().positive().default(1),
  closed: z.array(z.string()).default([]),
  unreported: z.string().nullable().default(null),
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
const provenanceLabels = {
  'local-ai': '本地 AI 执行',
  'protocol-synthetic': '合成协议执行',
  unknown: '执行来源未确认',
  'platform-api': '平台接口 Worker',
} as const;
const resultStatus = (item: Item) =>
  item.result?.reportedOutcome ?? 'notReported';
function frozenDirectory(item: Item) {
  return 'directory' in item.scopeItem ? item.scopeItem.directory : undefined;
}
function scenarioKey(item: Item) {
  const scope = item.scopeItem;
  return 'scenarioId' in scope
    ? JSON.stringify([scope.requirementVersionId, scope.scenarioId])
    : JSON.stringify([
        scope.requirementId,
        scope.requirementVersionId,
        scope.scenario.title,
      ]);
}
function itemNumber(item: Item) {
  return `#${item.scopeItem.ordinal + 1}`;
}
function caseReference(item: Item) {
  const scope = item.scopeItem;
  return 'localItemId' in scope ? scope.localItemId : scope.caseId;
}
function observed(item: Item) {
  return (
    !!item.result &&
    item.result.reportedOutcome !== 'notExecuted' &&
    (item.result.content.actualObservations.trim().length > 0 ||
      (item.result.content.stepObservations?.length ?? 0) > 0 ||
      (item.result.content.observations?.length ?? 0) > 0 ||
      (item.result.content.actualActions?.length ?? 0) > 0 ||
      item.result.content.evidenceRefs.length > 0)
  );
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
function displayCoverage(rows: Item[]) {
  const covered = rows.filter(observed).length;
  return `${covered}/${rows.length} 已执行`;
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
  };
}

export function ReportWorkbench({
  project,
  userId,
  report,
  facts,
  toolbar,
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
  const [initial] = useState(() => savedReading(readingKey));
  const [filter, setFilter] = useState<Filter>(initial.filter);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>(
    initial.reviewFilter,
  );
  const [scenario, setScenario] = useState<string | null>(initial.scenario);
  const [search, setSearch] = useState(initial.search);
  const [page, setPage] = useState(initial.page);
  const [closed, setClosed] = useState(() => new Set(initial.closed));
  const [unreportedItemId, setUnreportedItemId] = useState<string | null>(
    initial.unreported,
  );
  const [railClosed, setRailClosed] = useState(
    () => storedExplorerSetting(preference + ':rail') === 'closed',
  );
  const [locateRequest, setLocateRequest] = useState(0);
  const [directoryClosed, setDirectoryClosed] = useState(false);
  const [showMetrics, setShowMetrics] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [locked, setLocked] = useState(false);
  const [advance, setAdvance] = useState(false);
  const [submitted, setSubmitted] = useState<Set<string>>(() => new Set());
  const resultPane = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);
  const railToggleRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const railActivation = useRef<'keyboard' | 'pointer' | null>(null);
  const railReturnY = useRef<number | null>(null);
  useEffect(() => {
    storeExplorerSetting(
      readingKey,
      JSON.stringify({
        filter,
        reviewFilter,
        scenario,
        search,
        page,
        closed: [...closed],
        unreported: unreportedItemId,
      }),
    );
  }, [
    readingKey,
    filter,
    reviewFilter,
    scenario,
    search,
    page,
    closed,
    unreportedItemId,
  ]);
  useLayoutEffect(() => {
    if (listRef.current)
      listRef.current.scrollTop = Number(
        storedExplorerSetting(readingKey + ':scroll') ?? '0',
      );
  }, [readingKey]);
  useLayoutEffect(() => {
    if (!locateRequest) return;
    activeRowRef.current?.focus({ preventScroll: true });
    activeRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [locateRequest]);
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
      (filter === 'all' || resultStatus(item) === filter) &&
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
          item.result?.id,
          'dataRow' in item.scopeItem
            ? item.scopeItem.dataRow?.name
            : undefined,
        ].some((part) => part?.toLocaleLowerCase().includes(needle))),
  );
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(matched.length / pageSize)),
  );
  const pageItems = matched.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const linked = selection
    ? facts.items.find((item) => item.result?.id === selection.id)
    : undefined;
  const focused =
    linked ??
    facts.items.find((item) => item.scopeItem.runItemId === unreportedItemId) ??
    facts.items[0];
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
    const destination = index < 0 ? facts.items.indexOf(focused) : index;
    setPage(Math.floor(destination / pageSize) + 1);
    setClosed((previous) => {
      const next = new Set(previous);
      next.delete(scenarioKey(focused));
      return next;
    });
    setLocateRequest((value) => value + 1);
  }
  function toggleScene(id: string) {
    setClosed((previous) => {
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
    const query = new URLSearchParams(window.location.hash.split('?')[1]);
    update(query);
    window.location.hash = `reports?${query}`;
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
    setPage(1 + Math.floor(destination / pageSize));
    setClosed((previous) => {
      const next = new Set(previous);
      next.delete(scenarioKey(item));
      return next;
    });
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
    const current = new URLSearchParams(window.location.hash.split('?')[1]);
    current.delete('returnTo');
    current.delete('fromIssueId');
    current.delete('reportsBack');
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
          <span className="night-report-no">{item.scopeItem.ordinal + 1}</span>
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
        <ResultOutcomeTag outcome={resultStatus(item)} />
      </div>
    );
  }
  function detail(item: Item | undefined) {
    if (!item) return null;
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
            previousRevision ? '历史采集修订' : '采集 r' + result.revisionNo,
          ]
            .filter(Boolean)
            .join(' / ')}
        </div>
        {facts.kind === 'API' && scope.caseId && scope.caseRevisionId && (
          <a
            href={`#api-regression?${new URLSearchParams({
              projectId: project.id,
              caseId: scope.caseId,
              revisionId: scope.caseRevisionId,
              view: 'workbench',
            })}`}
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
            !previousRevision ? (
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
                    <span>{label}</span>
                    {value ? (
                      <ResultOutcomeTag outcome={value} />
                    ) : (
                      <StatusTag>未登记</StatusTag>
                    )}
                  </div>
                ))}
              </div>
            ) : undefined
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
    if (!item?.result)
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
    const issues =
      handling?.issues.filter(
        (issue) =>
          issue.resultIds.includes(result.id) ||
          candidates.some((candidate) => candidate.issueIds.includes(issue.id)),
      ) ?? [];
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
              source: 'original',
            }))}
          issues={issues}
          issueHref={issueLink}
          onDraftChanged={() => setDraftChanged((value) => value + 1)}
          advance={advance}
          setAdvance={setAdvance}
          onRecorded={(recorded) =>
            setSubmitted((previous) =>
              previous.has(recorded)
                ? previous
                : new Set(previous).add(recorded),
            )
          }
          advanceLabel={
            pendingFailures.length ? '下一条待复核' : '下一条失败项'
          }
          onBusy={setLocked}
          onSubmitted={(advance) => {
            setSubmitted((previous) =>
              new Set(previous).add(result.revisionId),
            );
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
  const scenePageGroups = [...groups]
    .map(([id, group]) => ({
      id,
      label: group.label,
      total: group.rows,
      visible: pageItems.filter((row) => scenarioKey(row) === id),
    }))
    .filter((group) => group.visible.length > 0);
  const coverage = [...groups.values()].filter((group) =>
    group.rows.some(observed),
  ).length;
  const evidenceCoverage = reportEvidenceCoverage(facts);
  const failures = facts.items.filter(
    (item) => item.result?.reportedOutcome === 'failed',
  );
  const remaining = failures.filter((item) => {
    const r = item.result;
    if (!r || r.finalOutcome || submitted.has(r.revisionId)) return false;
    const candidates = byResult.get(r.id) ?? [];
    return (
      !handling?.issues.some((issue) => issue.resultIds.includes(r.id)) &&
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
  const targets = pendingFailures.length ? pendingFailures : remaining;
  function nextFailure(exclude?: string) {
    const available = targets.filter((item) => item.result?.id !== exclude);
    const target =
      available.find(
        (item) => item.scopeItem.ordinal > (focused?.scopeItem.ordinal ?? -1),
      ) ?? available[0];
    if (!target) return;
    setFilter('failed');
    setScenario(null);
    setSearch('');
    setReviewFilter('all');
    setPage(Math.floor(failures.indexOf(target) / pageSize) + 1);
    setClosed((prev) => {
      const next = new Set(prev);
      next.delete(scenarioKey(target));
      return next;
    });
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
            <span
              className="night-short-label"
              title={
                facts.environmentName ?? sourceLabels[facts.scope.sourceType]
              }
            >
              {facts.environmentName ?? sourceLabels[facts.scope.sourceType]}
            </span>
            <span>{provenanceLabels[facts.executionProvenance]}</span>
            <DeliveryStatusTag status={facts.deliveryStatus} />
          </span>
        </div>
        <div className="night-failed-count">
          <span>失败项</span>
          <b>{failures.length}</b>
          {pendingFailures.length > 0 && (
            <span>待复核 {pendingFailures.length}</span>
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
              type="primary"
              disabled={locked || !targets.length}
              onClick={() => nextFailure()}
            >
              {pendingFailures.length ? '下一条待复核' : '下一条失败项'}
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
              href={`#reports?${new URLSearchParams({ projectId: project.id, resultId: selection.id, ...(selection.revisionId ? { resultRevisionId: selection.revisionId } : {}) })}`}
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
            <h2>执行结果 · {matched.length}</h2>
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
            {(['all', 'failed', 'passed'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={filter === key ? 'tab active' : 'tab'}
                aria-pressed={filter === key}
                onClick={() => {
                  setPage(1);
                  setFilter(key);
                }}
              >
                {key === 'all'
                  ? '全部'
                  : reportOutcomeLabel(key, usesBlockagePolicy)}
              </button>
            ))}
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
              !['all', 'failed', 'passed'].includes(filter)
                ? 'night-filter-expanded'
                : 'night-filter-condensed'
            }
          >
            <ResultFilters
              search={{
                label: '搜索范围、用例或场景',
                placeholder: '搜索用例或场景',
                value: search,
                onChange: (value) => {
                  setSearch(value);
                  setPage(1);
                },
              }}
              onReset={() => {
                setFilter('all');
                setScenario(null);
                setReviewFilter('all');
                setSearch('');
                setPage(1);
              }}
              summary={`${matched.length}/${facts.statistics.denominator} 项`}
            >
              <Select<Filter>
                aria-label="按上报状态筛选"
                value={filter}
                options={[
                  { value: 'all', label: '全部上报状态' },
                  ...statusKeys.map((key) => ({
                    value: key,
                    label: reportOutcomeLabel(key, usesBlockagePolicy),
                  })),
                ]}
                onChange={(value) => {
                  setFilter(value);
                  setPage(1);
                }}
              />
              <Select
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
                  setPage(1);
                }}
              />
              <Select
                aria-label="人工处理状态"
                value={reviewFilter}
                options={reviewFilters}
                onChange={(value) => {
                  setReviewFilter(value);
                  setPage(1);
                }}
              />
            </ResultFilters>
          </div>
          <div
            className="night-report-tree"
            ref={listRef}
            onScroll={(event) =>
              storeExplorerSetting(
                readingKey + ':scroll',
                String(event.currentTarget.scrollTop),
              )
            }
          >
            {!scenePageGroups.length && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="没有匹配结果"
              />
            )}
            {groupDirectory(scenePageGroups, (group) => {
              const entry = group.visible[0];
              const directory = entry && frozenDirectory(entry);
              return directory && entry
                ? {
                    key:
                      entry.scopeItem.requirementVersionId ??
                      directory.requirementId,
                    title: directory.title + ' · v' + directory.versionNo,
                  }
                : undefined;
            }).map((requirement) => (
              <div key={requirement.key} className="report-requirement-group">
                {requirement.title && (
                  <h3
                    className="report-directory-requirement"
                    title={requirement.title}
                  >
                    {requirement.title}
                  </h3>
                )}
                {groupDirectory(
                  requirement.rows,
                  (group) =>
                    group.visible[0] &&
                    frozenDirectory(group.visible[0])?.module,
                ).map((module) => (
                  <div
                    key={module.key}
                    className={module.title ? 'report-module-group' : undefined}
                  >
                    {module.title && (
                      <h4
                        className="report-directory-module"
                        title={module.title}
                      >
                        {module.title}
                      </h4>
                    )}
                    {module.rows.map((group) => (
                      <section key={group.id}>
                        <button
                          type="button"
                          className="report-scene-label"
                          title={group.label}
                          aria-expanded={!closed.has(group.id)}
                          onClick={() => toggleScene(group.id)}
                        >
                          <DownOutlined
                            rotate={closed.has(group.id) ? -90 : 0}
                          />
                          <span>{group.label}</span>
                          <small>{displayCoverage(group.total)}</small>
                        </button>
                        {!closed.has(group.id) && group.visible.map(renderRow)}
                      </section>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {matched.length > pageSize && (
            <ResultPagination summary={`共 ${matched.length} 项结果`}>
              <Pagination
                size="small"
                simple
                current={currentPage}
                pageSize={pageSize}
                total={matched.length}
                showSizeChanger={false}
                onChange={(value) => {
                  setPage(value);
                  listRef.current?.scrollTo(0, 0);
                }}
              />
            </ResultPagination>
          )}
        </section>
        {!directoryClosed && (
          <NightPaneGrip side="left" label="结果目录宽度" min={200} />
        )}
        <section
          className="report-result-pane"
          aria-label="执行结果"
          ref={resultPane}
        >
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
        width={740}
        open={showMetrics}
        onClose={() => setShowMetrics(false)}
        className="night-execution-drawer"
      >
        <p className="caption">
          统计时间 <BeijingTime value={facts.capturedAt} detail />
        </p>
        <div className="report-metrics">
          <button
            type="button"
            aria-pressed={filter === 'all'}
            title={'已覆盖场景 ' + coverage + '/' + groups.size}
            onClick={() => {
              setFilter('all');
              setShowMetrics(false);
              setPage(1);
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
                setPage(1);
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
                    { key: 'run', label: '执行编号', children: facts.runId },
                    {
                      key: 'source',
                      label: '来源修订',
                      children: facts.scope.sourceRevisionId,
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
                        facts.environmentName ?? facts.scope.environmentId,
                    },
                    {
                      key: 'observations',
                      label: '全轮冻结步骤',
                      children: `${evidenceCoverage.steps} 步 · 已记录 ${evidenceCoverage.observedSteps} · 有可读证据 ${evidenceCoverage.evidencedSteps}`,
                    },
                    {
                      key: 'state',
                      label: '执行状态',
                      children: facts.executionState,
                    },
                    {
                      key: 'versions',
                      label: '需求修订',
                      children:
                        [
                          ...new Set(
                            facts.scope.items.flatMap((item) =>
                              item.requirementVersionId
                                ? [item.requirementVersionId]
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
