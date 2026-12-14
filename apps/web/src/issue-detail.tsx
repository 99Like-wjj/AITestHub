import { nightTablePagination } from './table-pagination';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base';
import {
  issueDetailSchema,
  problemDetailSchema,
  type Issue,
} from '../../../packages/contracts/src/issues';
import { api, describeError } from './api';
import {
  useRequirementMetadata,
  issueSourceLabels,
  problemExecutionProvenanceLabels,
  type IssueMember,
  type IssueNavigation,
} from './issue-context';
import { IssueSeverityTag, ProblemStateTag } from './semantic-status';
import { DetailDrawer } from './detail-drawer';
import type {
  ActionTarget,
  EditorTarget,
  IssueActionFeedback,
} from './issue-forms';
import type { MergeTarget } from './issue-batch';
import type { Project } from './types';
import { outcomeLabels } from './result-steps';
import type { EvidenceType } from './evidence-gallery';
import { InlineNotice } from './inline-notice';
import { StandaloneWorkbenchHeader } from './standalone-workbench-header';
import { IssueWorkbench } from './issue-workbench';
import {
  IssueDescription,
  LinkedResultEvidence,
  IssueEvidenceFiles,
  useIssueResultSources,
} from './issue-detail-evidence';
import './issue-workbench.css';

const emptyLinks: { resultId: string; revisionId?: string }[] = [];
export type IssueSelection = { kind: 'issue' | 'problem'; id: string };
function reportReturnLink(projectId: string, issueId: string) {
  const query = new URLSearchParams(window.location.hash.split('?')[1]);
  const origin = query.get('reportReturn');
  if (query.get('issueId') !== issueId || !origin?.startsWith('#reports?'))
    return;
  const report = new URLSearchParams(origin.slice('#reports?'.length));
  if (
    report.get('projectId') !== projectId ||
    !idSchema.safeParse(report.get('reportId')).success
  )
    return;
  return '#reports?' + report.toString();
}

export function IssueDetailPanel({
  project,
  userId,
  selection,
  adjacent,
  members,
  requirements,
  onClose,
  onSelect,
  onEdit,
  onAction,
  onUnmerge,
  onRetest,
  onResult,
  onEvidence,
  onFileIndependent,
  onRegisterRefresh,
  actionFeedback,
  onRetryActionRefresh,
}: {
  project: Project;
  userId: string;
  selection: IssueSelection | null;
  adjacent?: React.ReactNode;
  members: IssueMember[];
  requirements: IssueNavigation;
  onClose: () => void;
  onSelect: (selection: IssueSelection) => void;
  onEdit: (target: EditorTarget) => void;
  onAction: (target: ActionTarget) => void;
  onUnmerge: (target: MergeTarget) => void;
  onRetest: (issues: Issue[]) => void;
  onResult: (id: string, revisionId: string) => void;
  onEvidence: (id: string, evidenceType?: EvidenceType) => void;
  onFileIndependent?: ((issue: Issue) => void) | undefined;
  onRegisterRefresh: (refresh: () => Promise<boolean>) => void;
  actionFeedback?: (IssueActionFeedback & { stale: boolean }) | undefined;
  onRetryActionRefresh?: (() => void) | undefined;
}) {
  const [issue, setIssue] = useState<z.infer<typeof issueDetailSchema> | null>(
    null,
  );
  const [loadedProblem, setProblem] = useState<z.infer<
    typeof problemDetailSchema
  > | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const epoch = useRef(0);
  async function load(signal?: AbortSignal) {
    const current = ++epoch.current;
    if (!selection) return true;
    setLoading(true);
    setError(undefined);
    try {
      if (selection.kind === 'issue') {
        const response = await api(
          `/projects/${project.id}/issues/${selection.id}`,
          signal ? { signal } : {},
          issueDetailSchema,
        );
        if (!signal?.aborted && current === epoch.current) setIssue(response);
      } else {
        const response = await api(
          `/projects/${project.id}/problems/${selection.id}`,
          signal ? { signal } : {},
          problemDetailSchema,
        );
        if (!signal?.aborted && current === epoch.current) setProblem(response);
      }
      return !signal?.aborted && current === epoch.current;
    } catch (failure) {
      if (!signal?.aborted && current === epoch.current) {
        setIssue(null);
        setProblem(null);
        setError(describeError(failure));
      }
      return false;
    } finally {
      if (!signal?.aborted && current === epoch.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setIssue(null);
    setProblem(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [project.id, selection?.kind, selection?.id]);
  useEffect(
    () => onRegisterRefresh(() => load()),
    [project.id, selection?.kind, selection?.id, onRegisterRefresh],
  );
  const tester = project.roles.includes('tester');
  const problem =
    selection?.kind === 'problem' &&
    loadedProblem?.problem.id === selection.id &&
    loadedProblem.problem.projectId === project.id
      ? loadedProblem
      : null;
  const activeIssue =
    selection?.kind === 'issue' &&
    issue?.issue.id === selection.id &&
    issue.issue.projectId === project.id
      ? issue.issue
      : undefined;
  const userName = (id: string | null) =>
    id
      ? (members.find((member) => member.id === id)?.displayName ??
        `历史/当前账号 ${id}`)
      : '无负责人';
  const base = activeIssue ?? problem?.problem;
  const requirementMetadata = useRequirementMetadata(
    project.id,
    base?.requirementId ?? null,
    requirements,
  );
  const version = requirementMetadata.requirement?.versions.find(
    (entry) => entry.id === base?.requirementVersionId,
  );
  const sources = useIssueResultSources(
    project.id,
    selection?.kind === 'issue'
      ? activeIssue && issue
        ? issue.resultLinks
        : emptyLinks
      : (problem?.results ?? emptyLinks),
  );
  if (selection?.kind === 'issue') {
    const feedback =
      actionFeedback?.issueId === selection.id ? actionFeedback : undefined;
    const requirementTitle =
      requirementMetadata.requirement?.title ??
      (requirementMetadata.loading ? '正在读取需求名称…' : '需求名称暂不可用');
    const versionLabel = activeIssue?.requirementVersionId
      ? version
        ? 'v' + version.versionNo
        : '需求版本资料暂不可用'
      : '未指定需求版本';
    const returnReport = reportReturnLink(project.id, selection.id);
    return (
      <div className="issue-standalone">
        <StandaloneWorkbenchHeader
          title="缺陷详情"
          projectName={
            activeIssue
              ? [
                  project.name,
                  activeIssue.number,
                  requirementTitle,
                  versionLabel,
                ].join(' · ')
              : project.name
          }
          backLabel="返回缺陷列表"
          onBack={onClose}
        />
        <div className="issue-workbench">
          {feedback && !activeIssue && (
            <p className="caption" role="status">
              {feedback.message}
              {feedback.stale && '，列表或详情暂未刷新。'}
            </p>
          )}
          {error && (
            <Alert
              type="error"
              title={error}
              action={
                <Button
                  onClick={() => {
                    if (feedback?.stale && onRetryActionRefresh)
                      onRetryActionRefresh();
                    else void load();
                  }}
                >
                  重新加载
                </Button>
              }
            />
          )}
          {(!activeIssue || !issue) && !error && <Skeleton active />}
          {activeIssue && issue && (
            <IssueWorkbench
              key={activeIssue.id}
              adjacent={adjacent}
              data={issue}
              project={project}
              userId={userId}
              sources={sources}
              requirementTitle={requirementTitle}
              versionLabel={versionLabel}
              describeActor={userName}
              returnReport={returnReport}
              refreshing={loading}
              actionFeedback={feedback}
              onRefresh={() => {
                requirementMetadata.refresh();
                if (feedback?.stale && onRetryActionRefresh)
                  onRetryActionRefresh();
                else return load();
              }}
              onSelect={onSelect}
              onEdit={onEdit}
              onAction={onAction}
              onRetest={onRetest}
              onUnmerge={onUnmerge}
              onEvidence={onEvidence}
              onFileIndependent={onFileIndependent}
            />
          )}
        </div>
      </div>
    );
  }
  if (selection?.kind !== 'problem') return null;
  return (
    <DetailDrawer
      open
      title={base?.title ?? '待确认问题'}
      meta={
        base && (
          <>
            待确认问题 · {base.id.slice(0, 8)} ·{' '}
            <span title={base.requirementId}>
              {requirementMetadata.requirement?.title ??
                (requirementMetadata.loading
                  ? '正在读取需求名称…'
                  : '需求名称暂不可用')}
            </span>{' '}
            ·{' '}
            {base.responsibilityModule && (
              <>责任模块 {base.responsibilityModule.title} · </>
            )}
            {base.requirementVersionId
              ? version
                ? `v${version.versionNo}`
                : requirementMetadata.loading
                  ? '正在读取版本…'
                  : '需求版本资料暂不可用'
              : '未指定需求版本'}{' '}
            · {issueSourceLabels[base.source]}
          </>
        )
      }
      wide
      extra={
        <Space wrap>
          <Button
            size="small"
            onClick={() => {
              requirementMetadata.refresh();
              void load();
            }}
            loading={loading}
          >
            刷新
          </Button>
        </Space>
      }
      onClose={onClose}
    >
      {loading && <Skeleton active />}
      {error && <Alert type="error" title={error} showIcon />}
      <>
        {problem && (
          <>
            <Space wrap size={10} className="row wrap mt">
              <ProblemStateTag state={problem.problem.state} />

              <IssueSeverityTag severity={problem.problem.suggestedSeverity} />
              <Tag>
                {
                  problemExecutionProvenanceLabels[
                    problem.problem.sourceExecutionProvenance
                  ]
                }
              </Tag>
            </Space>
            <div className="divider" />
            <h3>问题描述</h3>
            <IssueDescription
              projectId={project.id}
              text={problem.problem.description}
            />
            <LinkedResultEvidence
              projectId={project.id}
              link={problem.results[0]}
              source={
                problem.results[0]
                  ? sources.get(problem.results[0].resultId)
                  : undefined
              }
              items={problem.evidence}
              onOpen={onEvidence}
            />
            <div className="divider" />

            <h3>处理操作</h3>
            {problem.problem.decisionNote && (
              <InlineNotice
                tone={
                  problem.problem.state === 'dismissed' ? 'warning' : 'info'
                }

                title={`当前人工决定说明：${problem.problem.decisionNote}`}
              />
            )}
            <Space wrap size={10} className="row wrap mt">
              <Button
                disabled={!tester || problem.problem.state === 'confirmed'}
                onClick={() =>
                  onEdit({
                    session: crypto.randomUUID(),
                    kind: 'confirm',
                    problem: problem.problem,
                  })
                }
              >
                {problem.problem.state === 'dismissed'
                  ? '明确改为正式缺陷'
                  : '测试确认新建/关联正式缺陷'}
              </Button>
              <Button
                disabled={
                  !tester || problem.problem.state !== 'pendingConfirmation'
                }
                onClick={() =>
                  onAction({
                    session: crypto.randomUUID(),
                    kind: 'dismiss',
                    problem: problem.problem,
                  })
                }
              >
                判定非缺陷
              </Button>
              {problem.problem.confirmedIssueId && (
                <Button
                  onClick={() =>
                    onSelect({
                      kind: 'issue',
                      id: problem.problem.confirmedIssueId!,
                    })
                  }
                >
                  查看已关联正式缺陷
                </Button>
              )}
            </Space>
            <Table
              rowKey="resultId"
              pagination={nightTablePagination(problem.results.length)}
              dataSource={problem.results}
              scroll={{ x: 900 }}
              columns={[
                { title: '来源结果', dataIndex: 'resultId' },
                {
                  title: '来源采集判断',
                  render: (_, row) => outcomeLabels[row.sourceOutcome],
                },
                {
                  title: '当前采集判断',
                  render: (_, row) => outcomeLabels[row.currentReportedOutcome],
                },
                {
                  title: '独立人工最终结论',
                  render: (_, row) =>
                    row.finalOutcome
                      ? outcomeLabels[row.finalOutcome]
                      : '尚无人工最终结论',
                },
                {
                  title: '版本/事实',
                  render: (_, row) => (
                    <Space direction="vertical">
                      {row.revisionId !== row.currentRevisionId && (
                        <Typography.Text type="warning">
                          当前采集修订已变化，来源修订保留
                        </Typography.Text>
                      )}
                      <Button
                        onClick={() => onResult(row.resultId, row.revisionId)}
                      >
                        查看独立结果历史
                      </Button>
                    </Space>
                  ),
                },
              ]}
            />
            <Card size="small" title="人工决定保留历史">
              <Table
                rowKey="id"
                pagination={nightTablePagination(problem.history.length)}
                dataSource={problem.history}
                columns={[
                  { title: '动作', dataIndex: 'action' },
                  {
                    title: '操作者',
                    render: (_, row) => userName(row.actorId),
                  },
                  { title: '时间', dataIndex: 'createdAt' },
                  {
                    title: '原决定与说明',
                    render: (_, row) => (
                      <pre className="message-code">
                        {JSON.stringify(row.payload, null, 2)}
                      </pre>
                    ),
                  },
                ]}
              />
            </Card>
          </>
        )}
        {problem && (
          <IssueEvidenceFiles
            items={problem.evidence}
            onEvidence={onEvidence}
          />
        )}
        {base && (
          <details className="caption mt">
            <summary>对象标识与版本信息</summary>
            <p>
              {base.id} · 当前版本 {base.rowVersion}
            </p>
          </details>
        )}
      </>
    </DetailDrawer>
  );
}
