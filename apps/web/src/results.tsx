import { executionProgress } from '../../../packages/contracts/src/execution-progress';
import {
  businessOptionLabel,
  businessNumber,
  humanText,
  resolveBusinessNumber,
  routeLocation,
} from './business-numbers';
import {
  MoreOutlined,
  SearchOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { compactSelectAlign } from './compact-select';
import { useCopyFeedback } from './use-copy-feedback';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Dropdown,
  Modal,
  Form,
  Input,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base';
import { runStateSchema } from '../../../packages/contracts/src/domain';
import {
  reportDetailSchema,
  reportRevisionSchema,
  runStatusSchema,
  resultReceiptStatusSchema,
} from '../../../packages/contracts/src/ui-results';
import { api, ApiError, describeError } from './api';
import { ResultDetailPanel } from './result-detail';
import { ReportWorkbench } from './report-workbench';
import { StandaloneWorkbenchHeader } from './standalone-workbench-header';
import './report-workbench.css';
import './night-delivery.css';
import { EvidenceViewer } from './evidence-viewer';
import type { EvidenceGalleryItem } from './evidence-gallery';
import type { Project } from './types';
import { PageHeading } from './page-heading';
import { ExecutionRecords } from './execution-records';
import { UiArchiveDialog } from './ui-archive-dialog';
import { UiDeliveryPanel } from './ui-delivery-panel';
import { BeijingTime, formatBeijingTime } from './beijing-time';
import { DeliveryStatusTag, ExecutionStateTag } from './semantic-status';
import {
  currentIdentityOwner,
  identityContextEpoch,
  subscribeIdentityChanges,
} from './identity-context';
import {
  ReportRecoveryQueryGuard,
  type ReportRecoveryKind,
  type ReportRecoveryQuery,
  type ReportRecoveryRequest,
} from './report-recovery-query';

type Report = z.infer<typeof reportDetailSchema>['report'];
const reportReasons: Record<string, string> = {
  'result-submission': '结果提交',
  'manual-export': '手动导出',
  'authorized-export-snapshot': '手动导出',
  'manual-assessment': '人工结论登记',
  'manual-evidence-addition': '人工补充证据',
  'result-amendment': '采集说明修订',
  'ui-result-amendment': 'UI采集说明修订',
  'file-verified': '文件验证完成',
};
type Facts = Report['facts'];
type Run = z.infer<typeof runStatusSchema>;
type Receipt = z.infer<typeof resultReceiptStatusSchema>;
function initialReportId() {
  const value = idSchema.safeParse(
    new URLSearchParams(routeLocation.hash.split('?')[1]).get('reportId'),
  );
  return value.success ? value.data : null;
}
function reportRevisionFromUrl() {
  const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
  if (!query.has('reportId')) return 'current';
  const parsed = idSchema.safeParse(query.get('revisionId'));
  return parsed.success ? parsed.data : 'current';
}
function issueReturnLink(query: URLSearchParams, projectId: string) {
  const issueId = idSchema.safeParse(query.get('fromIssueId'));
  const path = query.get('returnTo');
  if (path?.startsWith('#issues?')) {
    const origin = new URLSearchParams(path.slice('#issues?'.length));
    if (
      origin.get('projectId') === projectId &&
      (!issueId.success || origin.get('issueId') === issueId.data)
    )
      return `#issues?${origin.toString()}`;
  }
  if (issueId.success)
    return `#issues?${new URLSearchParams({ projectId, issueId: issueId.data })}`;
  return undefined;
}

export function ResultsPage({
  project,
  userId,
  onViewPlans,
}: {
  project: Project;
  userId: string;
  onViewPlans: () => void;
}) {
  const [recordsVersion, setRecordsVersion] = useState(0);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [originalOutcome, setOriginalOutcome] = useState(() =>
    new URLSearchParams(routeLocation.hash.split('?')[1]).get(
      'originalOutcome',
    ),
  );
  const [reportId, setReportId] = useState<string | null>(initialReportId);
  const [report, setReport] = useState<Report | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string>();
  const [revisionId, setRevisionId] = useState(reportRevisionFromUrl);
  const [historical, setHistorical] = useState<z.infer<
    typeof reportRevisionSchema
  > | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string>();
  const [historyRetry, setHistoryRetry] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [copied, markCopied] = useCopyFeedback();
  const [reportNotice, setReportNotice] = useState<string>();
  useEffect(() => setReportNotice(undefined), [reportId, revisionId]);
  const [selectedResult, setSelectedResult] = useState<{
    id: string;
    revisionId?: string;
    kind?: 'UI' | 'API';
    lookupRequest?: ReportRecoveryRequest;
    initialStep?: number;
    initialAction?: number;
    returnTo?: string;
    linked?: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<EvidenceGalleryItem | null>(null);
  const [lookupForm] = Form.useForm<{
    kind: ReportRecoveryKind;
    id: string;
  }>();
  const [lookupFeedback, setLookupFeedback] = useState<{
    request: ReportRecoveryRequest;
    loading: boolean;
    error?: string;
    run?: Run;
    receipt?: Receipt;
  }>();
  const detailEpoch = useRef(0);
  const historyEpoch = useRef(0);
  const lookupGuard = useRef(new ReportRecoveryQueryGuard());
  const lookupContext = useRef({ ownerId: userId, projectId: project.id });
  lookupContext.current = { ownerId: userId, projectId: project.id };
  function currentLookupQuery(): ReportRecoveryQuery | null {
    const { ownerId, projectId } = lookupContext.current;
    if (!projectId || currentIdentityOwner() !== ownerId) return null;
    const values = lookupForm.getFieldsValue(true);
    return {
      ownerId,
      identityEpoch: identityContextEpoch(),
      projectId,
      kind: values.kind ?? 'run',
      value: values.id ?? '',
    };
  }
  function clearLookup() {
    lookupGuard.current.invalidate();
    setLookupFeedback(undefined);
    setSelectedResult((value) => (value?.lookupRequest ? null : value));
  }
  const currentQuery = currentLookupQuery();
  const feedback =
    lookupFeedback &&
    lookupGuard.current.accepts(lookupFeedback.request, currentQuery)
      ? lookupFeedback
      : undefined;
  const run = feedback?.run;
  const receipt = feedback?.receipt;
  const visibleResult =
    selectedResult?.lookupRequest &&
    !lookupGuard.current.accepts(selectedResult.lookupRequest, currentQuery)
      ? null
      : selectedResult;
  const queryProject = new URLSearchParams(
    routeLocation.hash.split('?')[1],
  ).get('projectId');
  const contextMatches = !queryProject || queryProject === project.id;
  function load() {
    setRecordsVersion((value) => value + 1);
  }
  async function loadReport(signal?: AbortSignal) {
    const epoch = ++detailEpoch.current;
    if (!reportId || !contextMatches) return;
    setDetailLoading(true);
    try {
      const response = await api(
        `/projects/${project.id}/reports/${reportId}`,
        signal ? { signal } : {},
        reportDetailSchema,
      );
      if (!signal?.aborted && epoch === detailEpoch.current) {
        setReport(response.report);
        setDetailError(undefined);
      }
    } catch (failure) {
      if (!signal?.aborted && epoch === detailEpoch.current) {
        setReport(null);
        setDetailError(describeError(failure));
      }
    } finally {
      if (!signal?.aborted && epoch === detailEpoch.current)
        setDetailLoading(false);
    }
  }
  useEffect(() => {
    setReport(null);
    setSelectedResult(null);
    setPreview(null);
    clearLookup();
    return () => lookupGuard.current.invalidate();
  }, [project.id, userId]);
  useEffect(() => subscribeIdentityChanges(clearLookup), []);
  useEffect(() => {
    function update() {
      setOriginalOutcome(
        new URLSearchParams(routeLocation.hash.split('?')[1]).get(
          'originalOutcome',
        ),
      );
      setReportId(initialReportId());
      setRevisionId(reportRevisionFromUrl());
    }
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setReport(null);
    setHistorical(null);
    setRevisionId(reportRevisionFromUrl());
    setDetailError(undefined);
    void loadReport(controller.signal);
    return () => controller.abort();
  }, [project.id, reportId, contextMatches]);
  useEffect(() => {
    const epoch = ++historyEpoch.current;
    const controller = new AbortController();
    setHistorical(null);
    setHistoryLoading(false);
    setHistoryError(undefined);
    if (revisionId === 'current' || !project || !reportId) return;
    setHistoryLoading(true);
    void api(
      `/projects/${project.id}/reports/${reportId}/revisions/${revisionId}`,
      { signal: controller.signal },
      reportRevisionSchema,
    )
      .then((response) => {
        if (!controller.signal.aborted && epoch === historyEpoch.current) {
          setHistorical(response);
          setHistoryError(undefined);
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted && epoch === historyEpoch.current)
          setHistoryError(describeError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted && epoch === historyEpoch.current)
          setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [revisionId, project.id, reportId, historyRetry]);
  useEffect(() => {
    function followLinkedRecord() {
      const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
      if (query.get('projectId') && query.get('projectId') !== project.id)
        return;
      const runId = idSchema.safeParse(query.get('runId'));
      const resultId = idSchema.safeParse(query.get('resultId'));
      if (resultId.success) {
        const revision = idSchema.safeParse(query.get('resultRevisionId'));
        const step = Number(query.get('step'));
        const action = Number(query.get('action'));
        const returnTo = issueReturnLink(query, project.id);
        setSelectedResult({
          id: resultId.data,
          linked: true,
          ...(revision.success ? { revisionId: revision.data } : {}),
          ...(Number.isInteger(step) && step > 0 && step <= 1000
            ? { initialStep: step }
            : {}),
          ...(Number.isInteger(action) && action > 0 && action <= 1000
            ? { initialAction: action }
            : {}),
          ...(returnTo ? { returnTo } : {}),
        });
      } else if (runId.success) {
        setDeliveryOpen(false);
        setLookupOpen(true);
        const code = businessNumber(runId.data, '');
        lookupForm.setFieldsValue({ kind: 'run', id: code });
        void lookup({ kind: 'run', id: code });
      } else setSelectedResult((active) => (active?.linked ? null : active));
    }
    followLinkedRecord();
    window.addEventListener('hashchange', followLinkedRecord);
    return () => window.removeEventListener('hashchange', followLinkedRecord);
  }, [project.id, userId]);
  function closeResult() {
    if (visibleResult?.linked) {
      const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
      if (!query.has('reportId')) query.delete('revisionId');
      for (const key of [
        'resultId',
        'resultRevisionId',
        'step',
        'fromIssueId',
        'returnTo',
      ])
        query.delete(key);
      routeLocation.replaceState(
        null,
        '',
        `#reports${query.size ? `?${query}` : ''}`,
      );
    }
    setSelectedResult(null);
  }
  async function lookup(values: { kind: ReportRecoveryKind; id: string }) {
    if (currentIdentityOwner() !== userId) return;
    const request = lookupGuard.current.begin({
      ownerId: userId,
      identityEpoch: identityContextEpoch(),
      projectId: project.id,
      kind: values.kind,
      value: values.id,
    });
    setLookupFeedback({ request, loading: false });
    setSelectedResult((value) => (value?.lookupRequest ? null : value));
    const prefix = { run: 'RUN', result: 'RES', submission: 'SUB' }[
      values.kind
    ];
    const code = values.id.trim().toUpperCase();
    const parsed = idSchema.safeParse(
      code.startsWith(prefix + '-')
        ? await resolveBusinessNumber(code).catch(() => null)
        : null,
    );
    if (!lookupGuard.current.accepts(request, currentLookupQuery())) return;
    if (!parsed.success) {
      setLookupFeedback({
        request,
        loading: false,
        error: '请输入有效的原轮次、结果或提交编号。',
      });
      return;
    }
    setLookupFeedback({ request, loading: true });
    try {
      if (values.kind === 'result') {
        if (lookupGuard.current.accepts(request, currentLookupQuery()))
          setSelectedResult({ id: parsed.data, lookupRequest: request });
        return;
      }
      if (values.kind === 'run') {
        const response = await api(
          `/projects/${project.id}/ui-executions/${parsed.data}`,
          { signal: request.signal },
          runStatusSchema,
        );
        if (response.projectId !== project.id || response.runId !== parsed.data)
          throw Error('执行进度与查询的项目或轮次不匹配，请重新核对编号。');
        if (lookupGuard.current.accepts(request, currentLookupQuery()))
          setLookupFeedback({ request, loading: false, run: response });
      } else {
        const response = await api(
          `/projects/${project.id}/result-submissions/${parsed.data}`,
          { signal: request.signal },
          resultReceiptStatusSchema,
        );
        if (lookupGuard.current.accepts(request, currentLookupQuery()))
          setLookupFeedback({ request, loading: false, receipt: response });
      }
    } catch (failure) {
      if (lookupGuard.current.accepts(request, currentLookupQuery()))
        setLookupFeedback({
          request,
          loading: false,
          error: describeError(failure),
        });
    } finally {
      if (lookupGuard.current.accepts(request, currentLookupQuery()))
        setLookupFeedback((value) =>
          value?.request === request ? { ...value, loading: false } : value,
        );
    }
  }
  function openReport(id: string, snapshot = false, notExecuted = false) {
    if (project) {
      const params = new URLSearchParams({
        projectId: project.id,
        reportId: id,
      });
      if (snapshot) params.set('snapshot', '1');
      if (notExecuted) params.set('show', 'notExecuted');
      if (!initialReportId()) params.set('reportsBack', routeLocation.hash);
      routeLocation.hash = `reports?${params}`;
    }
  }
  async function exportReport(
    targetId = reportId,
    targetRevision = revisionId,
  ) {
    if (!targetId || exporting) return;
    const notify = reportId ? setDetailError : setReportNotice;
    const ownerEpoch = identityContextEpoch();
    setExporting(true);
    notify(undefined);
    try {
      const response = await fetch(
        `/api/v1/projects/${project.id}/reports/${targetId}/export${targetRevision === 'current' ? '' : `?revisionId=${encodeURIComponent(targetRevision)}`}`,
        { credentials: 'same-origin', signal: AbortSignal.timeout(60000) },
      );
      if (ownerEpoch !== identityContextEpoch())
        throw new ApiError(
          '当前身份已变化，旧身份导出回执未采用，请切回原身份核对。',
          0,
          'IDENTITY_CONTEXT_CHANGED',
        );
      if (!response.ok) {
        if (response.status === 401)
          window.dispatchEvent(new Event('aitesthub:session-expired'));
        throw new ApiError(
          `报告下载失败（HTTP ${response.status}）。`,
          response.status,
          'EXPORT_UNCONFIRMED',
        );
      }
      if (!response.headers.get('content-type')?.includes('text/html'))
        throw new ApiError(
          '导出内容类型与报告契约不一致。',
          502,
          'EXPORT_SCHEMA_MISMATCH',
        );
      const blob = await response.blob();
      if (ownerEpoch !== identityContextEpoch())
        throw new ApiError(
          '当前身份已变化，未下载旧身份的报告。',
          0,
          'IDENTITY_CONTEXT_CHANGED',
        );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `aitesthub-report-${businessNumber(targetRevision === 'current' ? targetId : targetRevision, 'snapshot')}.html`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (targetId === reportId && targetRevision === 'current')
        await loadReport();
      else load();
    } catch (failure) {
      notify(
        targetRevision === 'current' &&
          (!(failure instanceof ApiError) ||
            !failure.status ||
            failure.status >= 500)
          ? `${describeError(failure)} 请刷新后核对是否已创建报告快照。`
          : describeError(failure),
      );
    } finally {
      setExporting(false);
    }
  }
  const facts: Facts | null =
    revisionId === 'current'
      ? (report?.facts ?? null)
      : (historical?.facts ?? null);
  const explicitResult = idSchema.safeParse(
    new URLSearchParams(routeLocation.hash.split('?')[1]).get('resultId'),
  );
  const runProgress =
    run &&
    executionProgress({
      ...run,
      lastProgressItems:
        run.lastProgressAt || run.kind === 'API'
          ? run.completedItems
          : undefined,
    });
  const standalone = !!reportId || explicitResult.success;
  const hashParams = new URLSearchParams(routeLocation.hash.split('?')[1]);
  const prior = hashParams.get('reportsBack');
  const priorQuery = new URLSearchParams(prior?.split('?')[1]);
  const returnHash =
    prior?.startsWith('#reports?') &&
    (!priorQuery.has('projectId') ||
      priorQuery.get('projectId') === project.id) &&
    !priorQuery.has('reportId') &&
    !priorQuery.has('resultId')
      ? `#reports?${priorQuery}`
      : `#reports?${new URLSearchParams({ projectId: project.id })}`;
  const detailPanel = () => (
    <ResultDetailPanel
      project={project}
      {...(visibleResult?.kind ? { executionKind: visibleResult.kind } : {})}
      inline={standalone}
      readOnly={Boolean(
        visibleResult?.revisionId || visibleResult?.lookupRequest,
      )}
      resultId={visibleResult?.id ?? null}
      {...(visibleResult?.revisionId
        ? { reportBasisRevisionId: visibleResult.revisionId }
        : {})}
      initialAction={visibleResult?.initialAction}
      {...(visibleResult?.initialStep
        ? { initialStep: visibleResult.initialStep }
        : {})}
      {...(visibleResult?.returnTo ? { returnTo: visibleResult.returnTo } : {})}
      onClose={closeResult}
      onChanged={async () => {
        await loadReport();
        load();
      }}
    />
  );
  function copyReportLink() {
    if (!navigator.clipboard?.writeText) {
      setReportNotice('当前浏览器未开放复制，请从地址栏复制当前报告链接。');
      return;
    }
    const url = new URL(window.location.href);
    const query = new URLSearchParams(url.hash.split('?')[1]);
    query.delete('fromIssueId');
    query.delete('returnTo');
    query.delete('reportsBack');
    query.delete('snapshot');
    url.hash = `reports?${query}`;
    void navigator.clipboard
      .writeText(url.toString())
      .then(() => {
        setReportNotice(undefined);
        markCopied(reportId + ':' + revisionId);
      })
      .catch(() => setReportNotice('链接未能复制，请从地址栏复制当前链接。'));
  }
  const snapshotActions = (
    <>
      <Button onClick={copyReportLink}>
        {copied === reportId + ':' + revisionId ? '已复制' : '复制链接'}
      </Button>
      <Button
        loading={exporting}
        disabled={revisionId !== 'current' && !historical}
        onClick={() => void exportReport()}
      >
        下载 HTML 快照
      </Button>
    </>
  );
  const reportControls = report ? (
    <>
      <Select
        labelRender={businessOptionLabel}
        aria-label="报告视图"
        optionLabelProp="shortLabel"
        classNames={{ popup: { root: 'context-detail-options' } }}
        popupMatchSelectWidth={300}
        popupAlign={compactSelectAlign}
        value={revisionId}
        onChange={(id: string) => {
          const query = new URLSearchParams(routeLocation.hash.split('?')[1]);
          if (id !== 'current') query.set('revisionId', id);
          else query.delete('revisionId');
          query.delete('resultRevisionId');
          routeLocation.hash = `reports?${query}`;
        }}
        options={[
          { value: 'current', label: '当前汇总', shortLabel: '当前汇总' },
          ...report.history.map((row) => ({
            value: row.id,
            shortLabel: '历史 r' + row.revisionNo + ' · 只读',
            label: `历史 r${row.revisionNo} · ${formatBeijingTime(row.createdAt, true)} · ${reportReasons[row.reason] ?? '已保存快照'}`,
          })),
        ]}
      />
      <Dropdown
        classNames={{ root: 'compact-action-menu' }}
        trigger={['click']}
        menu={{
          items: [
            {
              key: 'copy',
              label:
                copied === reportId + ':' + revisionId ? '已复制' : '复制链接',
            },
            {
              key: 'export',
              label: '下载 HTML 快照',
              disabled: exporting || (revisionId !== 'current' && !historical),
            },
          ],
          onClick: ({ key }) => {
            if (key === 'copy') copyReportLink();
            else if (key === 'export') void exportReport();
          },
        }}
      >
        <Button
          icon={<MoreOutlined />}
          loading={exporting}
          aria-label="报告更多操作"
          title="报告更多操作"
        />
      </Dropdown>
    </>
  ) : null;
  return (
    <>
      {standalone && (
        <section className="report-workbench">
          <StandaloneWorkbenchHeader
            title={reportId ? '报告复核' : '结果与证据'}
            objectLabel={
              facts
                ? (report?.executionName ??
                  ('title' in facts.scope
                    ? facts.scope.title
                    : facts.scope.sourceType === 'debug'
                      ? '接口调试'
                      : facts.kind === 'UI'
                        ? 'UI 测试报告'
                        : '接口测试报告'))
                : businessNumber(visibleResult?.id, '')
            }
            projectName={project.name}
            backLabel="执行记录"
            backHref={returnHash}
          />
          <main className="report-workbench-body">
            {!contextMatches ? (
              <Alert
                type="warning"
                showIcon
                title="报告或结果链接属于当前无权读取的项目。"
              />
            ) : reportId ? (
              <>
                {reportNotice && (
                  <p className="caption mb" role="status">
                    {reportNotice}
                  </p>
                )}
                {(detailLoading && !report) || historyLoading ? (
                  <Skeleton active />
                ) : null}
                {detailError && (
                  <Alert
                    type="error"
                    showIcon
                    title={detailError}
                    action={
                      <Button
                        loading={detailLoading}
                        onClick={() => void loadReport()}
                      >
                        重新读取报告
                      </Button>
                    }
                  />
                )}
                {historyError && (
                  <Alert
                    type="error"
                    showIcon
                    title={`所选报告修订未取得：${historyError}`}
                    action={
                      <Button
                        onClick={() => setHistoryRetry((value) => value + 1)}
                      >
                        重新读取此修订
                      </Button>
                    }
                  />
                )}
                {report && facts && (
                  <ReportWorkbench
                    key={`${report.id}:${revisionId}`}
                    project={project}
                    userId={userId}
                    report={report}
                    facts={facts}
                    toolbar={reportControls}
                    snapshotActions={snapshotActions}
                    originalOutcome={originalOutcome}
                    archived={revisionId !== 'current'}
                    viewedRevisionId={
                      revisionId === 'current' ? report.revisionId : revisionId
                    }
                    handling={
                      revisionId === 'current'
                        ? report.currentHandling
                        : (historical?.handlingAtCapture ?? null)
                    }
                    selection={visibleResult?.linked ? visibleResult : null}
                    onChanged={async () => {
                      await loadReport();
                      load();
                    }}
                    onPreview={setPreview}
                  />
                )}
              </>
            ) : (
              detailPanel()
            )}
          </main>
        </section>
      )}
      <div className="results-page" hidden={standalone}>
        <PageHeading
          primaryLayout
          title="执行与报告"
          actions={
            <Space wrap>
              <Button
                icon={<SearchOutlined />}
                onClick={() => {
                  setDeliveryOpen(false);
                  setLookupOpen(true);
                }}
              >
                查询原记录
              </Button>
              {project.roles.includes('tester') && (
                <Button
                  type="primary"
                  icon={<UploadOutlined />}
                  onClick={() => setArchiveOpen(true)}
                >
                  上传本地独立归档
                </Button>
              )}
            </Space>
          }
        />
        <UiArchiveDialog
          key={project.id}
          project={project}
          open={archiveOpen}
          onClose={() => setArchiveOpen(false)}
          onSaved={(id) => {
            setArchiveOpen(false);
            setRecordsVersion((x) => x + 1);
            openReport(id);
          }}
        />
        {!standalone && reportNotice && (
          <Alert
            type="error"
            showIcon
            title={reportNotice}
            className="section-alert"
          />
        )}
        <ExecutionRecords
          userId={userId}
          project={project}
          refreshKey={recordsVersion}
          onReport={openReport}
          onExport={(id) => void exportReport(id, 'current')}
          exporting={exporting}
          onViewPlans={onViewPlans}
          onRun={(id, delivery = false) => {
            setDeliveryOpen(delivery);
            setLookupOpen(true);
            const code = businessNumber(id, '');
            lookupForm.setFieldsValue({ kind: 'run', id: code });
            void lookup({ kind: 'run', id: code });
          }}
        />
        <Modal
          title={deliveryOpen ? '补传与证据缺口' : '查询原记录'}
          centered
          className="night-origin-lookup"
          width={deliveryOpen || run || receipt ? 760 : 480}
          open={lookupOpen && !standalone}
          onCancel={() => setLookupOpen(false)}
          forceRender
          footer={null}
          styles={{
            body: {
              overflow: 'auto',
              maxHeight: 'min(75dvh, calc(100dvh - 130px))',
            },
          }}
        >
          <Form
            hidden={deliveryOpen}
            layout="vertical"
            form={lookupForm}
            initialValues={{ kind: 'run' }}
            onValuesChange={clearLookup}
            onFinish={(values) => void lookup(values)}
          >
            <Form.Item name="kind" label="记录类型">
              <Select
                options={[
                  { value: 'run', label: '原执行轮次编号' },
                  { value: 'result', label: '原结果编号' },
                  { value: 'submission', label: '本人结果提交编号' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="id"
              label="原记录编号"
              rules={[{ required: true, message: '请输入原记录编号' }]}
            >
              <Input
                placeholder="输入 RUN、RES 或 SUB 编号"
                autoComplete="off"
              />
            </Form.Item>
            <Form.Item className="recovery-query-submit">
              <Button
                type="primary"
                htmlType="submit"
                loading={feedback?.loading ?? false}
              >
                查询原记录
              </Button>
            </Form.Item>
          </Form>
          {feedback?.error && (
            <Alert type="error" title={feedback.error} showIcon />
          )}
          {deliveryOpen && feedback?.loading && <Skeleton active />}
          {deliveryOpen && run && (
            <Space wrap>
              <DeliveryStatusTag status={run.deliveryStatus} />
              <span className="caption">
                执行编号 {businessNumber(run.runId)}
              </span>
              {run.reportId && (
                <Button
                  onClick={() => {
                    if (run.reportId) openReport(run.reportId, true);
                  }}
                >
                  查看报告与证据覆盖
                </Button>
              )}
              <Button onClick={() => setDeliveryOpen(false)}>
                查看执行进度
              </Button>
            </Space>
          )}
          {run && !deliveryOpen && (
            <Descriptions
              column={1}
              bordered
              items={[
                {
                  key: 'id',
                  label: '原执行',
                  children: businessNumber(run.runId),
                },
                {
                  key: 'state',
                  label: '执行状态',
                  children: (() => {
                    const state = runStateSchema.safeParse(run.state);
                    return state.success ? (
                      <ExecutionStateTag state={state.data} />
                    ) : (
                      run.state
                    );
                  })(),
                },
                {
                  key: 'progress',
                  label: '用例进度',
                  children: (
                    <Space wrap>
                      {runProgress?.label}
                      {runProgress?.lastReported}
                      <span>{runProgress?.returned}</span>
                      {run.reportId && run.notExecutedItems > 0 ? (
                        <Button
                          type="link"
                          onClick={() => openReport(run.reportId!, false, true)}
                        >
                          未执行 {run.notExecutedItems}
                        </Button>
                      ) : (
                        <span>未执行 {run.notExecutedItems}</span>
                      )}
                      <span>未回传 {run.totalItems - run.reportedItems}</span>
                    </Space>
                  ),
                },
                {
                  key: 'last-progress',
                  label: '最后上报',
                  children: run.lastProgressAt ? (
                    <BeijingTime value={run.lastProgressAt} detail />
                  ) : (
                    '尚未收到进度'
                  ),
                },
                ...(run.progressClosedAt
                  ? [
                      {
                        key: 'closed-progress',
                        label: '进度展示',
                        children: (
                          <>
                            已关闭 ·{' '}
                            <BeijingTime value={run.progressClosedAt} detail />
                            <div className="caption">
                              平台仍可接收进度和结果。
                            </div>
                          </>
                        ),
                      },
                    ]
                  : []),
                {
                  key: 'progress-reference',
                  label: '进度记录',
                  children: (
                    <details>
                      <summary>查看上报序号</summary>
                      {run.progressSequence}
                    </details>
                  ),
                },
                {
                  key: 'delivery',
                  label: '交付状态',
                  children: <DeliveryStatusTag status={run.deliveryStatus} />,
                },
                {
                  key: 'kind',
                  label: '测试类型',
                  children: run.kind === 'API' ? '接口测试' : 'UI 测试',
                },
                {
                  key: 'report',
                  label: '实际报告',
                  children: run.reportId ? (
                    <Button
                      type="link"
                      onClick={() => openReport(run.reportId!)}
                    >
                      打开已存在报告
                    </Button>
                  ) : (
                    '尚无报告，进度/文件本身不生成报告'
                  ),
                },
                {
                  key: 'scope',
                  label: '固定范围',
                  children: `${run.scope.items.length}项 · ${run.scope.snapshotDigest}`,
                },
              ]}
            />
          )}
          {run?.kind === 'UI' && run.scope.sourceType !== 'uiArchive' && (
            <UiDeliveryPanel
              key={run.runId}
              projectId={project.id}
              runId={run.runId}
              scopeItems={run.scope.items}
            />
          )}
          {receipt && (
            <Card
              size="small"
              title={humanText(`本人原提交 ${receipt.receipt.submissionId}`)}
            >
              <Space wrap>
                <Tag>当时接收 {receipt.receipt.resultsAccepted} 项</Tag>
                <span className="caption">原回执</span>
                <DeliveryStatusTag status={receipt.receipt.deliveryStatus} />
                <span className="caption">当前状态</span>
                <DeliveryStatusTag status={receipt.currentDelivery.status} />
              </Space>
              <Typography.Paragraph>
                当前缺失文件：
                {receipt.currentDelivery.missingFileIds.length
                  ? receipt.currentDelivery.missingFileIds
                      .map((id) => businessNumber(id))
                      .join('、')
                  : '无登记缺失文件'}
              </Typography.Paragraph>
              <Table
                rowKey="objectId"
                pagination={false}
                dataSource={receipt.receipt.perItemResults}
                columns={[
                  {
                    title: '固定对象',
                    dataIndex: 'objectId',
                    render: (value: string | null) =>
                      businessNumber(value, '—'),
                  },
                  { title: '原处理状态', dataIndex: 'status' },
                  { title: '说明', dataIndex: 'message' },
                ]}
              />
            </Card>
          )}
        </Modal>
      </div>
      {!standalone && detailPanel()}
      <EvidenceViewer
        fileId={preview?.fileId ?? null}
        evidenceType={preview?.manifest.type}
        source={preview?.source}
        onClose={() => setPreview(null)}
      />
    </>
  );
}
