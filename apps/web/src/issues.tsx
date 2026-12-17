import {
  businessOptionLabel,
  businessNumber,
  resolveBusinessNumber,
  routeLocation,
} from './business-numbers';
import { queryPageSizeSchema } from '../../../packages/contracts/src/query-pagination';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Select,
  Dropdown,
  Tabs,
  Popover,
  Tag,
} from 'antd';
import { idSchema } from '../../../packages/contracts/src/base';
import {
  issueStateSchema,
  issueSeveritySchema,
  problemStateSchema,
} from '../../../packages/contracts/src/domain';
import {
  issueListQuerySchema,
  problemListQuerySchema,
  reportProblemInputSchema,
  problemResponseSchema,
  issueCountsQuerySchema,
} from '../../../packages/contracts/src/issues';
import type { Issue, Problem } from '../../../packages/contracts/src/issues';
import type { Me, Project } from './types';
import { api, describeError } from './api';
import {
  useIssueContext,
  issueStateLabels,
  severityLabels,
  problemStateLabels,
  issueSourceLabels,
} from './issue-context';
import type { IssueNavigation } from './issue-context';
import {
  IssueEditor,
  IssueActionEditor,
  RequirementFields,
} from './issue-forms';
import type {
  EditorTarget,
  ActionTarget,
  IssueActionFeedback,
} from './issue-forms';
import {
  IssueLifecycleBatch,
  IssueMergeDialog,
  ProblemConfirmationBatch,
} from './issue-batch';
import type {
  LifecycleTarget,
  MergeTarget,
  ProblemBatchTarget,
} from './issue-batch';
import { IssueDetailPanel } from './issue-detail';
import type { IssueSelection } from './issue-detail';
import { ResultDetailPanel } from './result-detail';
import { EvidenceViewer } from './evidence-viewer';
import type { EvidenceType } from './evidence-gallery';
import { RetestPreparationDialog, RetestHistory } from './retests';
import type { RetestTarget } from './retests';
import { CommandDialog, useBusinessCommand } from './business-command';
import { PageHeading } from './page-heading';
import { AppIcon } from './app-icon';
import {
  IssueStateTag,
  IssueSeverityTag,
  ProblemStateTag,
} from './semantic-status';
import { BeijingTime } from './beijing-time';
import { IssueDirectory } from './issue-directory';
import { issueGroups, IssueResultTable } from './issue-result-table';
import {
  formalPageResponseSchema,
  problemPageResponseSchema,
} from '../../../packages/contracts/src/issue-query';
import { useIssueCounts, useIssueReadScope } from './issues-counts';

import {
  FilterSearch,
  QueryPagination,
  ResultListState,
  noMatchingResultsHint,
} from './result-list';
import './issues-readability.css';
import './night-delivery.css';

type Scope = 'participated' | 'mine' | 'all';
type Tab = 'formal' | 'unassigned' | 'problems' | 'retest' | 'triage';
const problemTab = (tab: Tab) => tab === 'problems' || tab === 'triage';
const issueUrlQuery = () =>
  new URLSearchParams(routeLocation.hash.split('?')[1]);
function selectionFromUrl(): IssueSelection | null {
  const q = new URLSearchParams(routeLocation.hash.split('?')[1]);
  for (const [field, kind] of [
    ['issueId', 'issue'],
    ['problemId', 'problem'],
  ] as const) {
    const value = idSchema.safeParse(q.get(field));
    if (value.success) return { kind, id: value.data };
  }
  return null;
}
function retestCommandFromUrl() {
  const value = idSchema.safeParse(
    new URLSearchParams(routeLocation.hash.split('?')[1]).get(
      'retestCommandId',
    ),
  );
  return value.success ? value.data : undefined;
}
function ExtraFinding({
  projectId,
  session,
  requirements,
  onClose,
  onSaved,
}: {
  projectId: string;
  session: string | null;
  requirements: IssueNavigation;
  onClose: () => void;
  onSaved: (problem: Problem) => Promise<void>;
}) {
  const [form] = Form.useForm<{
    runId: string;
    requirementId: string;
    requirementVersionId: string | null;
    title: string;
    description: string;
    suggestedSeverity: Issue['severity'];
    resultIds: string[];
    localEvidenceIds: string;
  }>();
  const command = useBusinessCommand(session);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!session) return;
    form.resetFields();
    setDirty(false);
    const run = idSchema.safeParse(
      new URLSearchParams(routeLocation.hash.split('?')[1]).get('runId'),
    );
    form.setFieldsValue({
      ...(run.success ? { runId: businessNumber(run.data, '') } : {}),
      suggestedSeverity: 'normal',
      resultIds: [],
      localEvidenceIds: '',
    });
  }, [session, form]);
  async function submit() {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    let runId: string | null;
    const resultIds: string[] = [];
    try {
      runId = await resolveBusinessNumber(values.runId);
      if (!runId || !/^RUN-/i.test(values.runId.trim())) {
        form.setFields([
          { name: 'runId', errors: ['请填写有权查看的执行编号。'] },
        ]);
        return;
      }
      for (const number of values.resultIds ?? []) {
        const id = await resolveBusinessNumber(number);
        if (!id || !/^RES-\d{8}-\d+$/i.test(number.trim())) {
          form.setFields([
            { name: 'resultIds', errors: ['请填写有效的结果编号。'] },
          ]);
          return;
        }
        resultIds.push(id);
      }
    } catch {
      form.setFields([
        { name: 'runId', errors: ['编号暂时无法核对，请重试。'] },
      ]);
      return;
    }
    const result = await command.run((commandId) =>
      api(
        `/projects/${projectId}/problems`,
        {
          method: 'POST',
          body: reportProblemInputSchema.parse({
            commandId,
            ...values,
            requirementVersionId: values.requirementVersionId ?? null,
            runId,
            resultIds,
            localEvidenceIds: (values.localEvidenceIds ?? '')
              .split('\n')
              .map((value) => value.trim())
              .filter(Boolean),
          }),
        },
        problemResponseSchema,
      ),
    );
    if (result) {
      setDirty(false);
      await onSaved(result.problem);
      onClose();
    }
  }
  return (
    <CommandDialog
      drawer
      width={590}
      open={session !== null}
      title="上报原执行中的其他发现 · 待测试确认"
      command={command}
      dirty={dirty}
      onClose={onClose}
      onSave={() => void submit()}
      saveLabel="保存为待确认问题"
    >
      <Form
        className="manual-issue-create-form night-extra-finding"
        form={form}
        layout="vertical"
        onValuesChange={() => setDirty(true)}
      >
        <Form.Item name="runId" label="原执行编号" rules={[{ required: true }]}>
          <Input disabled={command.pending} />
        </Form.Item>
        <RequirementFields
          requirements={requirements}
          disabled={command.pending}
        />
        <Form.Item
          name="title"
          label="发现标题"
          rules={[{ required: true, whitespace: true, max: 200 }]}
        >
          <Input disabled={command.pending} />
        </Form.Item>
        <Form.Item
          name="description"
          label="观察、预期与可用依据"
          rules={[{ required: true, whitespace: true }]}
        >
          <Input.TextArea
            autoSize={{ minRows: 3, maxRows: 8 }}
            disabled={command.pending}
          />
        </Form.Item>
        <Form.Item
          name="suggestedSeverity"
          className="issue-form-paired"
          label="建议严重程度"
        >
          <Select
            disabled={command.pending}
            options={issueSeveritySchema.options.map((value) => ({
              value,
              label: severityLabels[value],
            }))}
          />
        </Form.Item>
        <Form.Item
          name="resultIds"
          className="issue-form-paired"
          label="可选关联原结果编号"
        >
          <Select
            mode="tags"
            disabled={command.pending}
            tokenSeparators={[',', ' ']}
          />
        </Form.Item>
        <Form.Item
          name="localEvidenceIds"
          label="原执行已登记的本地证据ID（可选，每行一项）"
        >
          <Input.TextArea rows={3} disabled={command.pending} />
        </Form.Item>
      </Form>
    </CommandDialog>
  );
}

export function IssuesPage({ me, project }: { me: Me; project: Project }) {
  const [includeArchivedRequirements, setIncludeArchivedRequirements] =
    useState(() => issueUrlQuery().get('archived') === '1');
  const context = useIssueContext(
    project.id,
    includeArchivedRequirements,
    me.user.id,
  );
  const [scope, setScope] = useState<Scope>(() => {
    const value = new URLSearchParams(routeLocation.hash.split('?')[1]).get(
      'scope',
    );
    return value === 'mine' || value === 'participated' ? value : 'all';
  });
  const [tab, setTab] = useState<Tab>(() => {
    const value = new URLSearchParams(routeLocation.hash.split('?')[1]).get(
      'tab',
    );
    return value === 'problems' ||
      value === 'unassigned' ||
      value === 'retest' ||
      value === 'triage'
      ? value
      : 'formal';
  });
  const requirementScope = JSON.stringify([me.user.id, project.id]);
  const [requirementSelection, setRequirementSelection] = useState<{
    scope: string;
    id: string | null;
    moduleId: string | null;
  }>(() => ({
    scope: requirementScope,
    id: idSchema.safeParse(issueUrlQuery().get('requirementId')).data ?? null,
    moduleId: idSchema.safeParse(issueUrlQuery().get('moduleId')).data ?? null,
  }));
  const [requirementVersion, setRequirementVersion] = useState(
    () =>
      issueListQuerySchema.shape.requirementVersion.safeParse(
        issueUrlQuery().get('requirementVersion'),
      ).data ?? '',
  );
  const [requirementSearch, setRequirementSearch] = useState('');
  const requirementId =
    requirementSelection.scope === requirementScope
      ? requirementSelection.id
      : null;
  const moduleId = requirementId ? requirementSelection.moduleId : null;
  const setRequirementId = (
    id: string | null,
    selectedModuleId: string | null = null,
  ) => {
    setRequirementSelection({
      scope: requirementScope,
      id,
      moduleId: selectedModuleId,
    });
    setRequirementVersion('');
  };
  const [search, setSearch] = useState(
    () => issueUrlQuery().get('search')?.slice(0, 200) ?? '',
  );
  const [composing, setComposing] = useState(false);
  const [state, setState] = useState<Issue['state'] | null>(
    () => issueStateSchema.safeParse(issueUrlQuery().get('state')).data ?? null,
  );
  const [severity, setSeverity] = useState<Issue['severity'] | null>(
    () =>
      issueSeveritySchema.safeParse(issueUrlQuery().get('severity')).data ??
      null,
  );
  const [assignee, setAssignee] = useState<string | null>(
    () => idSchema.safeParse(issueUrlQuery().get('assignee')).data ?? null,
  );
  const [submitter, setSubmitter] = useState<string | null>(
    () => idSchema.safeParse(issueUrlQuery().get('submitter')).data ?? null,
  );
  const [includeMerged, setIncludeMerged] = useState(
    () => issueUrlQuery().get('merged') !== '0',
  );
  const [problemState, setProblemState] = useState<Problem['state'] | null>(
    () =>
      problemStateSchema.safeParse(issueUrlQuery().get('decision')).data ??
      'pendingConfirmation',
  );
  const [extraFilters, setExtraFilters] = useState(false);
  const [directoryClosed, setDirectoryClosed] = useState(false);
  const [pageSize, setPageSize] = useState<number>(() => {
    const n = Number(issueUrlQuery().get('pageSize'));
    return queryPageSizeSchema.safeParse(n).data ?? 10;
  });
  const signature = JSON.stringify([
    project.id,
    me.user.id,
    project.roles,
    scope,
    tab,
    requirementId,
    requirementVersion,
    moduleId,
    search,
    state,
    severity,
    assignee,
    submitter,
    includeMerged,
    includeArchivedRequirements,
    problemState,
    pageSize,
  ]);
  const [position, setPosition] = useState(() => ({
    signature,
    page: Math.max(
      1,
      Math.min(
        2147483647,
        Number.parseInt(issueUrlQuery().get('page') ?? '1', 10) || 1,
      ),
    ),
  }));
  const page = position.signature === signature ? position.page : 1;
  const resultStart = useRef<HTMLDivElement>(null),
    scrollPending = useRef(false),
    returnY = useRef<number | null>(null),
    previousFilters = useRef(signature);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const listScope = useIssueReadScope(
    JSON.stringify([signature, page]),
    me.user.id,
  );
  const [listRecord, setListRecord] = useState<{
    key: object | null;
    issues: Issue[];
    problems: Problem[];
    total: number;
    moduleCounts: { moduleId: string | null; count: number }[];
    loading: boolean;
    error: string | undefined;
  }>({
    key: null,
    issues: [],
    problems: [],
    total: 0,
    moduleCounts: [],
    loading: false,
    error: undefined,
  });
  const listCurrent = listRecord.key === listScope.key && listScope.isCurrent();
  const issues = listCurrent ? listRecord.issues : [],
    problems = listCurrent ? listRecord.problems : [],
    loading = !listCurrent || listRecord.loading,
    listError = listCurrent ? listRecord.error : undefined;
  const aggregate = useIssueCounts(
    project.id,
    issueCountsQuerySchema.parse({
      scope:
        scope === 'mine' ? 'mine' : tab === 'unassigned' ? 'unassigned' : 'all',
      participationOnly: scope === 'participated',
      includeMerged: true,
      includeArchivedRequirements,
      unassignedOnly: tab === 'unassigned',
    }),
    me.user.id,
  );
  const [selectedIssues, setSelectedIssues] = useState<string[]>([]);
  const [selectedProblems, setSelectedProblems] = useState<string[]>([]);
  const [selection, setSelection] = useState<IssueSelection | null>(
    selectionFromUrl,
  );
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [action, setAction] = useState<ActionTarget | null>(null);
  const [actionFeedback, setActionFeedback] = useState<
    IssueActionFeedback & { projectId: string; stale: boolean }
  >();
  const [lifecycle, setLifecycle] = useState<LifecycleTarget | null>(null);
  const [merge, setMerge] = useState<MergeTarget | null>(null);
  const [problemBatch, setProblemBatch] = useState<ProblemBatchTarget | null>(
    null,
  );
  const [retest, setRetest] = useState<RetestTarget | null>(null);
  const [historyOpen, setHistoryOpen] = useState(
    Boolean(retestCommandFromUrl()),
  );
  const [extraFinding, setExtraFinding] = useState<string | null>(null);
  const [resultSelection, setResultSelection] = useState<{
    id: string;
    revisionId: string;
  } | null>(null);
  const [evidenceSelection, setEvidenceSelection] = useState<{
    fileId: string;
    evidenceType?: EvidenceType;
  } | null>(null);
  const epoch = useRef(0);
  const refreshDetail = useRef<() => Promise<boolean>>(async () => true);
  const registerRefresh = useCallback((refresh: () => Promise<boolean>) => {
    refreshDetail.current = refresh;
  }, []);
  const tester = project.roles.includes('tester');
  const canCreate = tester || project.roles.includes('product');
  function queryForPage(page: number) {
    const pageQuery = problemTab(tab)
      ? problemListQuerySchema.parse({
          participationOnly: scope === 'participated',
          search,
          includeArchivedRequirements,
          ...(requirementId ? { requirementId } : {}),
          ...(requirementId && requirementVersion
            ? { requirementVersion }
            : {}),
          ...(moduleId ? { moduleId } : {}),
          ...(tab === 'triage'
            ? {
                decidedOnly: true,
                ...(problemState && problemState !== 'pendingConfirmation'
                  ? { state: problemState }
                  : {}),
              }
            : { state: 'pendingConfirmation' }),
        })
      : issueListQuerySchema.parse({
          scope:
            scope === 'mine'
              ? 'mine'
              : tab === 'unassigned'
                ? 'unassigned'
                : 'all',
          participationOnly: scope === 'participated',
          search,
          ...(requirementId ? { requirementId } : {}),
          ...(requirementId && requirementVersion
            ? { requirementVersion }
            : {}),
          ...(moduleId ? { moduleId } : {}),
          ...(tab === 'retest'
            ? { state: 'awaitingRetest' }
            : state
              ? { state }
              : {}),
          ...(severity ? { severity } : {}),
          ...(assignee ? { assigneeId: assignee } : {}),
          ...(submitter ? { submittedBy: submitter } : {}),
          includeMerged,
          includeArchivedRequirements,
        });
    return new URLSearchParams(
      Object.entries({ ...pageQuery, page, pageSize }).map(([k, v]) => [
        k,
        String(v),
      ]),
    );
  }
  async function load(signal?: AbortSignal) {
    if (!listScope.isCurrent()) return;
    const current = ++epoch.current;
    const live = () =>
      !signal?.aborted && current === epoch.current && listScope.isCurrent();
    setListRecord((previous) =>
      live()
        ? {
            key: listScope.key,
            issues: previous.key === listScope.key ? previous.issues : [],
            problems: previous.key === listScope.key ? previous.problems : [],
            total: previous.key === listScope.key ? previous.total : 0,
            moduleCounts:
              previous.key === listScope.key ? previous.moduleCounts : [],
            loading: true,
            error: undefined,
          }
        : previous,
    );
    const query = queryForPage(page);
    try {
      const result = problemTab(tab)
        ? await api(
            `/projects/${project.id}/problems/pages?${query}`,
            signal ? { signal } : {},
            problemPageResponseSchema,
          )
        : scope === 'mine' && tab === 'unassigned'
          ? { issues: [], page: 1, total: 0, moduleCounts: [] }
          : await api(
              `/projects/${project.id}/issues/pages?${query}`,
              signal ? { signal } : {},
              formalPageResponseSchema,
            );
      if (!live()) return;
      if (result.page !== page) {
        setPosition({ signature, page: result.page });
        return;
      }
      const newIssues = 'issues' in result ? result.issues : [],
        newProblems = 'problems' in result ? result.problems : [];
      setListRecord({
        key: listScope.key,
        issues: newIssues,
        problems: newProblems,
        total: result.total,
        moduleCounts: result.moduleCounts,
        error: undefined,
        loading: false,
      });
      setSelectedIssues((prev) =>
        prev.filter((id) => newIssues.some((r) => r.id === id)),
      );
      setSelectedProblems((prev) =>
        prev.filter((id) =>
          newProblems.some((r) => r.id === id && r.state !== 'confirmed'),
        ),
      );
      return true;
    } catch (error) {
      if (!live()) return;
      setListRecord({
        key: listScope.key,
        issues: [],
        problems: [],
        total: 0,
        moduleCounts: [],
        loading: false,
        error: describeError(error),
      });
      return false;
    }
  }
  useLayoutEffect(() => {
    setSelectedIssues([]);
    setSelectedProblems([]);
    if (previousFilters.current !== signature) {
      previousFilters.current = signature;
      const top = resultStart.current?.getBoundingClientRect().top;
      if (top !== undefined && (top < 0 || top > window.innerHeight))
        scrollPending.current = true;
    }
    if (position.signature !== signature) setPosition({ signature, page: 1 });
  }, [listScope.key]);
  useLayoutEffect(() => {
    if (!loading && !selection && returnY.current !== null) {
      window.scrollTo(0, returnY.current);
      returnY.current = null;
    }
    if (!loading && !selection && scrollPending.current) {
      resultStart.current?.scrollIntoView({ block: 'start' });
      scrollPending.current = false;
    }
  }, [loading, selection, listScope.key]);
  useEffect(() => {
    if (composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [composing, listScope.key]);
  useEffect(() => {
    function follow() {
      setSelection(selectionFromUrl());
      if (retestCommandFromUrl()) setHistoryOpen(true);
    }
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  async function refreshIssueViews() {
    if (!listScope.isCurrent()) return false;
    aggregate.refresh();
    setDirectoryRevision((n) => n + 1);
    const reads = await Promise.allSettled([load(), refreshDetail.current()]);
    return reads.every(
      (read) => read.status === 'fulfilled' && read.value === true,
    );
  }

  async function refresh() {
    await refreshIssueViews();
  }

  async function acceptIssueAction(feedback?: IssueActionFeedback) {
    const refreshed = await refreshIssueViews();
    if (feedback && listScope.isCurrent())
      setActionFeedback({
        ...feedback,
        projectId: project.id,
        stale: !refreshed,
      });
  }

  async function retryIssueActionRefresh() {
    if (!actionFeedback) return;
    const refreshed = await refreshIssueViews();
    if (refreshed && listScope.isCurrent())
      setActionFeedback((current) =>
        current === actionFeedback ? { ...current, stale: false } : current,
      );
  }

  function clearResultFilters() {
    setSearch('');
    setState(null);
    setSeverity(null);
    setAssignee(null);
    setSubmitter(null);
    setIncludeMerged(true);
    setProblemState('pendingConfirmation');
  }
  function emptyFeedback(
    record: '问题' | '正式缺陷',
    failure: string | undefined,
  ) {
    if (loading)
      return (
        <ResultListState state="loading" title={`正在读取${record}列表`} />
      );
    if (failure)
      return (
        <ResultListState
          state="error"
          title={`${record}列表读取失败`}
          description={failure}
          action={<Button onClick={() => void refresh()}>重新读取</Button>}
        />
      );
    if (scope === 'mine' && (problemTab(tab) || tab === 'unassigned')) {
      return (
        <ResultListState
          state="empty"
          title={
            problemTab(tab) ? '待确认问题尚无负责人' : '待认领缺陷尚无负责人'
          }
          action={<Button onClick={() => setScope('all')}>查看全部范围</Button>}
        />
      );
    }
    return hasResultFilters ? (
      <ResultListState
        state="no-match"
        title={`没有符合条件的${record}`}
        description={noMatchingResultsHint}
      />
    ) : (
      <ResultListState state="empty" title={`当前范围暂无${record}`} />
    );
  }
  function updateUrl(selected: IssueSelection | null, destination = page) {
    const query = new URLSearchParams({ projectId: project.id, scope, tab });
    if (requirementId) query.set('requirementId', requirementId);
    if (requirementId && requirementVersion)
      query.set('requirementVersion', requirementVersion);
    if (moduleId) query.set('moduleId', moduleId);
    if (search) query.set('search', search);
    if (state) query.set('state', state);
    if (severity) query.set('severity', severity);
    if (assignee) query.set('assignee', assignee);
    if (submitter) query.set('submitter', submitter);
    if (problemState) query.set('decision', problemState);
    if (!includeMerged) query.set('merged', '0');
    if (includeArchivedRequirements) query.set('archived', '1');
    if (destination !== 1) query.set('page', String(destination));
    if (pageSize !== 10) query.set('pageSize', String(pageSize));
    if (selected)
      query.set(
        selected.kind === 'issue' ? 'issueId' : 'problemId',
        selected.id,
      );
    routeLocation.hash = 'issues?' + query.toString();
  }
  function openSelection(selected: IssueSelection) {
    if (!selection && selected.kind === 'issue')
      returnY.current = window.scrollY;
    setSelection(selected);
    updateUrl(selected);
    if (selected.kind === 'issue') window.scrollTo(0, 0);
  }
  function closeSelection() {
    setSelection(null);
    updateUrl(null);
  }
  const chosenIssues = issues.filter((issue) =>
    selectedIssues.includes(issue.id),
  );
  const chosenProblems = problems.filter((problem) =>
    selectedProblems.includes(problem.id),
  );
  const name = (id: string | null) =>
    id
      ? (context.members.find((member) => member.id === id)?.displayName ??
        '无权查看')
      : '待认领';
  const memberOptions = context.members.map((member) => ({
    value: member.id,
    label: `${member.displayName}（${member.account}）`,
  }));
  const actorOptions = [
    ...memberOptions,
    ...[
      ...new Set(
        issues
          .flatMap((issue) => [issue.assigneeId, issue.submittedBy])
          .filter((id): id is string => Boolean(id)),
      ),
    ]
      .filter((id) => !memberOptions.some((member) => member.value === id))
      .map((id) => ({
        value: id,
        label: `历史账号 ${businessNumber(id, '无权查看')}`,
      })),
  ];
  const counts = new Map(
    aggregate.data?.requirements.map((row) => [row.requirementId, row]) ?? [],
  );
  const directoryBase = new URLSearchParams({
    participationOnly: String(scope === 'participated'),
    includeArchivedRequirements: String(includeArchivedRequirements),
  });
  if (problemTab(tab)) {
    if (tab === 'triage') directoryBase.set('decidedOnly', 'true');
    else directoryBase.set('state', 'pendingConfirmation');
  } else {
    directoryBase.set(
      'scope',
      tab === 'unassigned' ? 'unassigned' : scope === 'mine' ? 'mine' : 'all',
    );
    if (tab === 'retest') directoryBase.set('state', 'awaitingRetest');
    if (tab === 'unassigned' && scope === 'mine')
      directoryBase.set('assigneeId', me.user.id);
  }
  const requirementCounts = requirementId
    ? counts.get(requirementId)
    : undefined;
  const selectedModule = requirementCounts?.modules.find(
    (module) => module.id === moduleId,
  );
  const selectedCounts = requirementId
    ? (selectedModule ?? requirementCounts)
    : aggregate.data?.totals;
  const requirementOf = (id: string) =>
    context.requirements.find((r) => r.id === id);
  const versionLabel = (row: {
    requirementId: string;
    requirementVersionId: string | null;
  }) => {
    if (!row.requirementVersionId) return '未指定版本';
    const version = requirementOf(row.requirementId)?.versions.find(
      (v) => v.id === row.requirementVersionId,
    );
    return version ? 'v' + version.versionNo : row.requirementVersionId;
  };
  const groupByModule =
    !!requirementId &&
    !moduleId &&
    (requirementCounts?.modules.length ?? 0) > 1;
  const visibleIssues = (rows: Issue[]) =>
    [...issueGroups(rows, groupByModule).values()].flat();
  const ordered = visibleIssues(issues);
  const activeIndex = ordered.findIndex(
    (row) => selection?.kind === 'issue' && row.id === selection.id,
  );
  const itemNumber = (page - 1) * pageSize + activeIndex + 1;
  const adjacentRequest = useRef<AbortController | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [navigationError, setNavigationError] = useState('');
  useEffect(() => {
    setBrowsing(false);
    setNavigationError('');
    return () => adjacentRequest.current?.abort();
  }, [listScope.key, selection?.id]);
  async function moveIssue(step: -1 | 1) {
    if (activeIndex < 0 || loading || browsing || !listScope.isCurrent())
      return;
    const row = ordered[activeIndex + step];
    if (row) {
      openSelection({ kind: 'issue', id: row.id });
      return;
    }
    const destination = page + step;
    if (destination < 1 || (destination - 1) * pageSize >= listRecord.total)
      return;
    adjacentRequest.current?.abort();
    const request = new AbortController();
    adjacentRequest.current = request;
    const active = () => !request.signal.aborted && listScope.isCurrent();
    setBrowsing(true);
    setNavigationError('');
    try {
      const next = await api(
        `/projects/${project.id}/issues/pages?${queryForPage(destination)}`,
        { signal: request.signal },
        formalPageResponseSchema,
      );
      if (!active()) return;
      const target = visibleIssues(next.issues).at(step === 1 ? 0 : -1);
      if (next.page !== destination || !target || target.id === selection?.id) {
        setNavigationError('筛选结果已变化，请返回列表重新定位。');
        return;
      }
      const selected: IssueSelection = { kind: 'issue', id: target.id };
      setPosition({ signature, page: destination });
      setSelection(selected);
      updateUrl(selected, destination);
    } catch (error) {
      if (active()) setNavigationError(describeError(error));
    } finally {
      if (active()) setBrowsing(false);
    }
  }
  const hasResultFilters =
    search.trim() ||
    (problemTab(tab)
      ? tab === 'triage' &&
        problemState &&
        problemState !== 'pendingConfirmation'
      : state || severity || assignee || submitter || !includeMerged);
  const batchCount = problemTab(tab)
    ? chosenProblems.length
    : chosenIssues.length;
  const unit = problemTab(tab) ? '条问题' : '条缺陷';
  function bulk(action: string) {
    const session = crypto.randomUUID();
    if (action === 'problem')
      setProblemBatch({ session, problems: chosenProblems });
    if (action === 'retest') setRetest({ session, issues: chosenIssues });
    if (action === 'close' || action === 'reopen')
      setLifecycle({ session, action, issues: chosenIssues });
    if (action === 'merge')
      setMerge({ session, kind: 'merge', issues: chosenIssues });
  }
  const displayCount = (value: string | undefined) =>
    aggregate.status === 'loading'
      ? '…'
      : aggregate.status === 'error'
        ? '—'
        : (value ?? '—');
  return (
    <div className="issues-page">
      {selection?.kind !== 'issue' && (
        <>
          <PageHeading
            primaryLayout
            title="缺陷管理"
            description={
              <span className="night-issue-counts">
                {[
                  ['正式缺陷', displayCount(selectedCounts?.formal)],
                  ['待认领', displayCount(selectedCounts?.unassigned)],
                  [
                    scope === 'mine' ? '项目待测试确认' : '待测试确认',
                    displayCount(selectedCounts?.pendingTestConfirmation),
                  ],
                ].map(([label, count]) => (
                  <span className="mini-stat" key={label}>
                    <strong>{count}</strong>
                    <span>{label}</span>
                  </span>
                ))}
              </span>
            }
            actions={
              <>
                {tester && (
                  <Button onClick={() => setExtraFinding(crypto.randomUUID())}>
                    登记待确认发现
                  </Button>
                )}
                <Button onClick={() => setHistoryOpen(true)}>
                  复测范围与回执
                </Button>
                {canCreate && (
                  <Button
                    type="primary"
                    icon={<AppIcon name="plus" />}
                    onClick={() =>
                      setEditor({
                        session: crypto.randomUUID(),
                        kind: 'new',
                        ...(requirementId
                          ? {
                              requirementId,
                              requirementVersionId:
                                idSchema.safeParse(requirementVersion).data ??
                                null,
                            }
                          : {}),
                      })
                    }
                  >
                    新建缺陷
                  </Button>
                )}
              </>
            }
          />
          {context.error && (
            <Alert
              type="warning"
              title={`需求/有效成员目录未完整取得：${context.error}`}
              showIcon
            />
          )}
          <div className="night-issue-toolbar">
            <Tabs
              className="issue-query-tabs"
              activeKey={tab}
              onChange={(value) => {
                if (
                  value === 'formal' ||
                  value === 'unassigned' ||
                  value === 'retest' ||
                  value === 'triage' ||
                  value === 'problems'
                ) {
                  setTab(value);
                  if (problemTab(value) && scope === 'mine') setScope('all');
                  setState(null);
                  setProblemState(
                    value === 'triage' ? null : 'pendingConfirmation',
                  );
                }
              }}
              items={[
                { key: 'formal', label: '全部缺陷' },
                { key: 'problems', label: '待确认问题' },
                { key: 'unassigned', label: '待认领' },
                { key: 'retest', label: '待复测' },
                { key: 'triage', label: '分诊记录' },
              ]}
            />
            <div className="issue-query-toolbar">
              <FilterSearch
                label="搜索问题或缺陷"
                placeholder="输入编号、标题或描述"
                value={search}
                onChange={setSearch}
                onCompositionChange={setComposing}
              />
              <Select
                labelRender={businessOptionLabel}
                aria-label="负责人筛选"
                value={assignee}
                allowClear
                disabled={problemTab(tab)}
                showSearch
                optionFilterProp="label"
                placeholder="全部负责人"
                options={actorOptions}
                onChange={(value: string | undefined) =>
                  setAssignee(value ?? null)
                }
              />
              <Button
                aria-expanded={extraFilters}
                onClick={() => setExtraFilters(!extraFilters)}
              >
                更多筛选
              </Button>
            </div>
          </div>
          <div
            className={
              'requirement-directory-layout night-issue-list' +
              (directoryClosed ? ' delivery-directory-closed' : '')
            }
          >
            <IssueDirectory
              key={JSON.stringify([
                project.id,
                me.user.id,
                project.roles,
                listScope.key.identity,
                directoryRevision,
                tab,
                scope,
                includeArchivedRequirements,
              ])}
              projectId={project.id}
              userId={me.user.id}
              issues={issues}
              family={problemTab(tab) ? 'problems' : 'issues'}
              triage={tab === 'triage'}
              baseQuery={directoryBase.toString()}
              requirements={context.requirements}
              counts={aggregate.data}
              selected={
                selection
                  ? 'record:' + selection.id
                  : requirementId
                    ? moduleId
                      ? 'module:' + requirementId + ':' + moduleId
                      : 'requirement:' + requirementId
                    : 'all'
              }
              selectedRequirement={requirementId}
              archived={includeArchivedRequirements}
              setArchived={(value) => {
                if (
                  !value &&
                  requirementId &&
                  requirementOf(requirementId)?.archived
                )
                  setRequirementId(null);
                setIncludeArchivedRequirements(value);
              }}
              search={requirementSearch}
              setSearch={setRequirementSearch}
              onSelect={(key) => {
                const [kind, id, mod] = key.split(':');
                if (key === 'all') setRequirementId(null);
                if (kind === 'requirement' && id) setRequirementId(id);
                if (kind === 'module' && id && mod) setRequirementId(id, mod);
                if (kind === 'record' && id)
                  openSelection({
                    id,
                    kind: problemTab(tab) ? 'problem' : 'issue',
                  });
              }}
            />
            <section className="issue-query-pane card">
              <div className="issue-list-summary">
                <div className="issue-directory-results-header">
                  <div className="night-issue-heading">
                    <Button
                      className="delivery-directory-toggle"
                      size="small"
                      aria-label={
                        directoryClosed ? '展开缺陷目录' : '收起缺陷目录'
                      }
                      aria-expanded={!directoryClosed}
                      onClick={() => setDirectoryClosed((value) => !value)}
                    >
                      {directoryClosed ? '展开目录' : '收起目录'}
                    </Button>
                    {requirementId && (
                      <span
                        title={
                          requirementOf(requirementId)?.title ??
                          businessNumber(requirementId)
                        }
                        className="night-short-label"
                      >
                        {requirementOf(requirementId)?.title ??
                          businessNumber(requirementId)}
                        {selectedModule && ' · ' + selectedModule.title}
                        {requirementVersion &&
                          ' · 历史资料 ' +
                            versionLabel({
                              requirementId,
                              requirementVersionId: requirementVersion,
                            })}
                      </span>
                    )}
                  </div>
                  <div className="issue-query-utilities">
                    {hasResultFilters && (
                      <Button size="small" onClick={clearResultFilters}>
                        清空结果筛选
                      </Button>
                    )}
                    {!problemTab(tab) && (
                      <Checkbox
                        checked={includeMerged}
                        onChange={(e) => setIncludeMerged(e.target.checked)}
                      >
                        含已合并记录
                      </Checkbox>
                    )}
                    <span className="caption" role="status">
                      {loading
                        ? '正在读取'
                        : listError
                          ? '读取失败'
                          : `共 ${listRecord.total} ${unit}`}
                    </span>
                  </div>

                  {batchCount ? (
                    <div className="issue-selected-actions">
                      <span role="status">已选 {batchCount} 条</span>
                      {problemTab(tab) ? (
                        <Button
                          type="primary"
                          disabled={!tester || batchCount > 100}
                          title={
                            batchCount > 100
                              ? '一次最多确认 100 条问题'
                              : undefined
                          }
                          onClick={() => bulk('problem')}
                        >
                          批量确认
                        </Button>
                      ) : (
                        <>
                          <Button
                            type="primary"
                            disabled={!tester}
                            onClick={() => bulk('retest')}
                          >
                            发起复测
                          </Button>
                          <Dropdown
                            classNames={{ root: 'compact-action-menu' }}
                            trigger={['click']}
                            menu={{
                              items: [
                                {
                                  key: 'close',
                                  label: '批量关闭',
                                  disabled: !tester,
                                },
                                {
                                  key: 'reopen',
                                  label: '批量重开',
                                  disabled: !tester,
                                },
                                {
                                  key: 'merge',
                                  label: '合并重复缺陷',
                                  disabled:
                                    !tester ||
                                    batchCount < 2 ||
                                    chosenIssues.some(
                                      (r) => r.mergedIntoId !== null,
                                    ),
                                },
                              ],
                              onClick: ({ key }) => bulk(key),
                            }}
                          >
                            <Button>更多操作</Button>
                          </Dropdown>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="row wrap issue-directory-results-controls">
                      <div className="segmented" aria-label="责任范围">
                        {(
                          [
                            ['participated', '参与需求'],
                            ['mine', '我负责的'],
                            ['all', '项目全部'],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            type="button"
                            className={`tab ${scope === value ? 'active' : ''}`}
                            key={value}
                            aria-pressed={scope === value}
                            onClick={() => {
                              setScope(value);
                              if (value === 'mine' && problemTab(tab))
                                setTab('formal');
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {requirementVersion && (
                        <Button
                          size="small"
                          onClick={() => setRequirementVersion('')}
                        >
                          查看需求下全部记录
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {scope === 'mine' && (
                  <p className="caption">
                    待确认问题按需求统计，不计入本人负责的正式缺陷。
                  </p>
                )}
                {aggregate.status === 'error' && (
                  <Alert
                    type="error"
                    showIcon
                    title={`完整统计未取得：${aggregate.error ?? '读取失败'}`}
                    action={
                      <Button size="small" onClick={aggregate.refresh}>
                        重读统计
                      </Button>
                    }
                  />
                )}
              </div>
              {extraFilters && (
                <div className="issue-extra-filters">
                  <Select
                    aria-label="正式状态筛选"
                    value={state}
                    allowClear
                    disabled={problemTab(tab) || tab === 'retest'}
                    placeholder="全部正式状态"
                    options={issueStateSchema.options.map((value) => ({
                      value,
                      label: issueStateLabels[value],
                    }))}
                    onChange={(value: Issue['state'] | undefined) =>
                      setState(value ?? null)
                    }
                  />

                  <Select
                    aria-label="严重程度筛选"
                    value={severity}
                    allowClear
                    disabled={problemTab(tab)}
                    placeholder="全部严重程度"
                    options={issueSeveritySchema.options.map((value) => ({
                      value,
                      label: severityLabels[value],
                    }))}
                    onChange={(value: Issue['severity'] | undefined) =>
                      setSeverity(value ?? null)
                    }
                  />
                  <Select
                    labelRender={businessOptionLabel}
                    aria-label="提交人筛选"
                    value={submitter}
                    allowClear
                    disabled={problemTab(tab)}
                    showSearch
                    optionFilterProp="label"
                    placeholder="全部提交人"
                    options={actorOptions}
                    onChange={(value: string | undefined) =>
                      setSubmitter(value ?? null)
                    }
                  />
                  {tab === 'triage' && (
                    <Select
                      aria-label="问题决定筛选"
                      value={problemState}
                      allowClear
                      style={{ width: 260 }}
                      options={problemStateSchema.options
                        .filter((value) => value !== 'pendingConfirmation')
                        .map((value) => ({
                          value,
                          label: problemStateLabels[value],
                        }))}
                      onChange={(value: Problem['state'] | undefined) =>
                        setProblemState(value ?? null)
                      }
                    />
                  )}
                </div>
              )}
              <div ref={resultStart} className="issue-query-results">
                {problemTab(tab) ? (
                  <IssueResultTable
                    key={'problem:' + listScope.key.signature}
                    rows={problems}
                    selection={selectedProblems}
                    onChange={setSelectedProblems}
                    grouped={groupByModule}
                    moduleCounts={listRecord.moduleCounts}
                    unit="问题"
                    selectable={(r) => r.state !== 'confirmed'}
                    empty={emptyFeedback('问题', listError)}
                    columns={[
                      {
                        title: '问题',
                        render: (r) => (
                          <>
                            <Button
                              className="text-link-button"
                              title={r.title}
                              type="link"
                              onClick={() =>
                                openSelection({ kind: 'problem', id: r.id })
                              }
                            >
                              {r.title}
                            </Button>
                            <div
                              className="caption"
                              title={[
                                requirementOf(r.requirementId)?.title,
                                r.responsibilityModule?.title,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            >
                              {requirementOf(r.requirementId)?.title}{' '}
                              {r.responsibilityModule?.title}
                            </div>
                          </>
                        ),
                      },
                      {
                        title: '决定',
                        render: (r) => <ProblemStateTag state={r.state} />,
                      },
                      {
                        title: '建议严重程度',
                        render: (r) => (
                          <IssueSeverityTag severity={r.suggestedSeverity} />
                        ),
                      },
                      {
                        title: '来源',
                        render: (r) => <Tag>{issueSourceLabels[r.source]}</Tag>,
                      },
                      { title: '决定说明', render: (r) => r.decisionNote },
                    ]}
                  />
                ) : (
                  <IssueResultTable
                    key={'formal:' + listScope.key.signature}
                    rows={issues}
                    selection={selectedIssues}
                    onChange={setSelectedIssues}
                    grouped={groupByModule}
                    moduleCounts={listRecord.moduleCounts}
                    unit="缺陷"
                    empty={emptyFeedback('正式缺陷', listError)}
                    columns={[
                      {
                        title: '缺陷',
                        render: (r) => (
                          <>
                            <Button
                              type="link"
                              className="text-link-button"
                              title={r.title}
                              onClick={() =>
                                openSelection({ kind: 'issue', id: r.id })
                              }
                            >
                              {r.title}
                            </Button>
                            <div
                              className="caption"
                              title={[
                                r.number,
                                requirementOf(r.requirementId)?.title,
                                versionLabel(r),
                                r.responsibilityModule?.title,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            >
                              {r.number}
                              {!requirementId &&
                                ' · ' +
                                  (requirementOf(r.requirementId)?.title ??
                                    r.requirementId)}
                              {r.requirementVersionId &&
                                ' · ' + versionLabel(r)}
                              {!selectedModule &&
                                r.responsibilityModule &&
                                ' · ' + r.responsibilityModule.title}
                              {r.mergedIntoId && (
                                <span className="badge">已合并</span>
                              )}
                            </div>
                          </>
                        ),
                      },
                      {
                        title: '状态',
                        render: (r) => <IssueStateTag state={r.state} />,
                      },
                      {
                        title: '严重程度',
                        render: (r) => (
                          <IssueSeverityTag severity={r.severity} />
                        ),
                      },
                      {
                        title: '负责人',
                        render: (r) => (
                          <>
                            {name(r.assigneeId)}
                            {r.assigneeId && !r.assigneeActive && (
                              <span className="badge amber">权限失效</span>
                            )}
                            {project.roles.includes('developer') &&
                              !r.assigneeId &&
                              r.state !== 'closed' && (
                                <Button
                                  size="small"
                                  onClick={() =>
                                    setAction({
                                      session: crypto.randomUUID(),
                                      kind: 'handling',
                                      action: 'claim',
                                      issue: r,
                                    })
                                  }
                                >
                                  认领
                                </Button>
                              )}
                          </>
                        ),
                      },
                      {
                        title: '操作',
                        render: (r) => (
                          <div className="night-issue-actions">
                            <Button
                              size="small"
                              type="link"
                              onClick={() =>
                                openSelection({ kind: 'issue', id: r.id })
                              }
                            >
                              详情
                            </Button>
                            <Popover
                              placement="bottomRight"
                              trigger={['click']}
                              title="来源与最近处理"
                              content={
                                <div className="night-issue-history">
                                  <div>{issueSourceLabels[r.source]}</div>
                                  {r.latestHandling ? (
                                    <>
                                      {name(r.latestHandling.actorId)} ·{' '}
                                      <BeijingTime
                                        value={r.latestHandling.createdAt}
                                      />
                                    </>
                                  ) : (
                                    '尚无责任变更'
                                  )}
                                  <div>
                                    更新时间 <BeijingTime value={r.updatedAt} />
                                  </div>
                                </div>
                              }
                            >
                              <Button
                                size="small"
                                type="text"
                                aria-label={'来源与最近处理 · ' + r.number}
                                title="来源与最近处理"
                              >
                                …
                              </Button>
                            </Popover>
                          </div>
                        ),
                      },
                    ]}
                  />
                )}
              </div>
              {listCurrent && !loading && (
                <QueryPagination
                  page={page}
                  pageSize={pageSize}
                  total={listRecord.total}
                  unit={unit}
                  onChange={(next, size) => {
                    scrollPending.current = true;
                    setSelectedIssues([]);
                    setSelectedProblems([]);
                    if (size !== pageSize) setPageSize(size);
                    else setPosition({ signature, page: next });
                  }}
                />
              )}
            </section>
          </div>
        </>
      )}
      <IssueDetailPanel
        project={project}
        userId={me.user.id}
        selection={selection}
        adjacent={
          activeIndex >= 0 && !listError ? (
            <div className="night-issue-adjacent" aria-label="筛选后的缺陷">
              <Button
                size="small"
                disabled={loading || browsing || itemNumber <= 1}
                onClick={() => void moveIssue(-1)}
              >
                上一条
              </Button>
              <span role="status">
                {itemNumber} / {listRecord.total}
              </span>
              <Button
                size="small"
                disabled={loading || browsing || itemNumber >= listRecord.total}
                onClick={() => void moveIssue(1)}
              >
                下一条
              </Button>
              {navigationError && <span role="alert">{navigationError}</span>}
            </div>
          ) : null
        }
        requirements={context.requirements}
        members={context.members}
        onClose={closeSelection}
        onFileIndependent={(issue) =>
          setEditor({
            session: crypto.randomUUID(),
            kind: 'new',
            requirementId: issue.requirementId,
            requirementVersionId: issue.requirementVersionId,
          })
        }
        onSelect={openSelection}
        onEdit={setEditor}
        onAction={(target) => {
          setActionFeedback(undefined);
          setAction(target);
        }}
        onUnmerge={setMerge}
        onRetest={(issues) =>
          setRetest({ session: crypto.randomUUID(), issues })
        }
        onResult={(id, revisionId) => setResultSelection({ id, revisionId })}
        onEvidence={(fileId, evidenceType) =>
          setEvidenceSelection({
            fileId,
            ...(evidenceType ? { evidenceType } : {}),
          })
        }
        onRegisterRefresh={registerRefresh}
        actionFeedback={
          actionFeedback?.projectId === project.id ? actionFeedback : undefined
        }
        onRetryActionRefresh={() => void retryIssueActionRefresh()}
      />
      <IssueEditor
        project={project}
        target={editor}
        requirements={context.requirements}
        members={context.members}
        onClose={() => setEditor(null)}
        onSaved={async (issue) => {
          await refresh();
          openSelection({ kind: 'issue', id: issue.id });
        }}
      />
      <IssueActionEditor
        project={project}
        target={action}
        members={context.members}
        onClose={() => setAction(null)}
        onSaved={acceptIssueAction}
      />
      <IssueLifecycleBatch
        projectId={project.id}
        target={lifecycle}
        onClose={() => setLifecycle(null)}
        onSaved={refresh}
      />
      <IssueMergeDialog
        projectId={project.id}
        target={merge}
        onClose={() => setMerge(null)}
        onSaved={refresh}
      />
      <ProblemConfirmationBatch
        projectId={project.id}
        target={problemBatch}
        requirements={context.requirements}
        members={context.members}
        onClose={() => setProblemBatch(null)}
        onSaved={refresh}
      />
      <RetestPreparationDialog
        project={project}
        target={retest}
        requirements={context.requirements}
        onClose={() => setRetest(null)}
        onPrepared={refresh}
      />
      <RetestHistory
        project={project}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        {...(retestCommandFromUrl()
          ? { initialCommandId: retestCommandFromUrl()! }
          : {})}
      />
      <ExtraFinding
        projectId={project.id}
        session={extraFinding}
        requirements={context.requirements}
        onClose={() => setExtraFinding(null)}
        onSaved={async (problem) => {
          await refresh();
          openSelection({ kind: 'problem', id: problem.id });
        }}
      />
      <ResultDetailPanel
        project={project}
        resultId={resultSelection?.id ?? null}
        {...(resultSelection
          ? { reportBasisRevisionId: resultSelection.revisionId }
          : {})}
        onClose={() => setResultSelection(null)}
        onChanged={refresh}
      />
      <EvidenceViewer
        fileId={evidenceSelection?.fileId ?? null}
        {...(evidenceSelection?.evidenceType
          ? { evidenceType: evidenceSelection.evidenceType }
          : {})}
        onClose={() => setEvidenceSelection(null)}
      />
    </div>
  );
}
