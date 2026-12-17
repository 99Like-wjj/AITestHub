import { humanText, businessNumber, publicLink } from './business-numbers';
import { useState } from 'react';
import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoreOutlined,
} from '@ant-design/icons';
import { NightPaneGrip } from './night-pane';
import { IssueSourcePath } from './issue-source-path';
import { Button, Dropdown, Space, Tag, type MenuProps } from 'antd';
import type { z } from 'zod';
import type {
  Issue,
  issueDetailSchema,
} from '../../../packages/contracts/src/issues';
import type { IssueSelection } from './issue-detail';
import {
  isVerificationObservation,
  type EditorTarget,
  type ActionTarget,
  type HandlingAction,
} from './issue-forms';
import type { MergeTarget } from './issue-batch';
import type { EvidenceType } from './evidence-gallery';
import type { Project } from './types';
import { BeijingTime } from './beijing-time';
import { IssueSeverityTag, IssueStateTag } from './semantic-status';
import { outcomeLabels } from './result-steps';
import { issueSourceLabels, issueStateLabels } from './issue-context';
import { AuxiliaryAction } from './auxiliary-action';
import { EvidenceCanvasPreview } from './evidence-canvas';
import { RequirementQuotes } from './requirement-quotes';
import {
  HumanReviewEvidence,
  IssueDescription,
  IssueEvidenceFiles,
  IssueSourceSummary,
  LinkedResultEvidence,
  type useIssueResultSources,
} from './issue-detail-evidence';

type Detail = z.infer<typeof issueDetailSchema>;
interface Props {
  adjacent?: React.ReactNode;
  data: Detail;
  project: Project;
  userId: string;
  sources: ReturnType<typeof useIssueResultSources>;
  requirementTitle: string;
  versionLabel: string;
  describeActor: (id: string | null) => string;
  returnReport: string | undefined;
  refreshing: boolean;
  actionFeedback?: { message: string; stale: boolean } | undefined;
  onRefresh: () => void | Promise<boolean>;
  onSelect: (selection: IssueSelection) => void;
  onEdit: (target: EditorTarget) => void;
  onAction: (target: ActionTarget) => void;
  onRetest: (issues: Issue[]) => void;
  onUnmerge: (target: MergeTarget) => void;
  onEvidence: (id: string, type?: EvidenceType) => void;
  onFileIndependent?: ((issue: Issue) => void) | undefined;
}

const actionNames: Record<string, string> = {
  created: '创建缺陷',
  edited: '更新标题或说明',
  'details-edited': '更新标题或说明',
  'severity-changed': '调整严重程度',
  claim: '认领缺陷',
  assign: '指派负责人',
  transfer: '转交缺陷',
  return: '退回待认领',
  takeover: '接替处理',
  'start-processing': '开始处理',
  'ready-for-retest': '提交处理，等待复测',
  'manual-verification': '登记人工复测',
  closed: '关闭缺陷',
  reopened: '重新打开',
  severity: '调整严重程度',
  merged: '合并重复缺陷',
  unmerged: '解除合并',
  'merge-sources-added': '加入合并关系',
  'report-source-linked': '关联来源报告',
  'problem-confirmed': '确认候选问题',
};
function stateText(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(issueStateLabels, value)
    ? issueStateLabels[value as Issue['state']]
    : null;
}
function IssueHistory({
  events,
  describeActor,
}: {
  events: Detail['events'];
  describeActor: Props['describeActor'];
}) {
  return (
    <section className="issue-pane">
      <div className="issue-pane-heading">
        <h2>流转记录</h2>
        <small>{events.length} 条</small>
      </div>
      <ol className="issue-timeline">
        {[...events].reverse().map((event) => {
          const previous = stateText(event.payload.previousState),
            next = stateText(event.payload.newState);
          const note =
            typeof event.payload.note === 'string' ? event.payload.note : '';
          return (
            <li key={event.id}>
              <small>
                <BeijingTime value={event.createdAt} />
              </small>
              <strong>
                {describeActor(event.actorId)} ·{' '}
                {actionNames[event.action] ?? event.action}
              </strong>
              {event.previousOwnerId !== event.newOwnerId && (
                <p>
                  {event.previousOwnerId
                    ? describeActor(event.previousOwnerId)
                    : '待认领'}{' '}
                  →{' '}
                  {event.newOwnerId
                    ? describeActor(event.newOwnerId)
                    : '待认领'}
                </p>
              )}
              {previous && next && previous !== next && (
                <p>
                  {previous} → {next}
                </p>
              )}
              {event.action === 'manual-verification' && (
                <p>
                  {event.payload.outcome === 'passed' ? '通过' : '未通过'}
                  {stateText(event.payload.state) &&
                    ' · ' + stateText(event.payload.state)}
                </p>
              )}
              {note && <p className="preserve-lines">{note}</p>}
              <details>
                <summary>变更明细</summary>
                <pre className="code">
                  {humanText(JSON.stringify(event.payload, null, 2))}
                </pre>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
function VerificationBody({
  verification,
  projectId,
  onEvidence,
}: {
  verification: Detail['verifications'][number];
  projectId: string;
  onEvidence: Props['onEvidence'];
}) {
  return (
    <div className="issue-round-content">
      {verification.scopeSnapshot && (
        <p className="caption">
          {[
            verification.scopeSnapshot.requirementVersionNo &&
              '需求 v' + verification.scopeSnapshot.requirementVersionNo,
            verification.scopeSnapshot.scopeDescription,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {verification.record && (
        <EvidenceCanvasPreview value={verification.record} />
      )}
      {verification.method === 'manual' && verification.note && (
        <p className="preserve-lines">{verification.note}</p>
      )}
      {verification.attachmentFileIds.map((id, i) => (
        <Button key={id} size="small" onClick={() => onEvidence(id)}>
          查看当次附件 {i + 1}
        </Button>
      ))}
      {verification.runId && (
        <a
          href={publicLink(
            '#reports?' +
              new URLSearchParams({ projectId, runId: verification.runId }),
          )}
        >
          查看本轮执行记录 ↗
        </a>
      )}
      {verification.method !== 'manual' && verification.note && (
        <details>
          <summary>本轮结论依据</summary>
          <pre className="code">{verification.note}</pre>
        </details>
      )}
    </div>
  );
}
function locateIssueVerification(id: string) {
  const row = document.getElementById('issue-round-' + id);
  if (row instanceof HTMLDetailsElement) row.open = true;
  row?.scrollIntoView({ block: 'start' });
  row?.focus({ preventScroll: true });
}

function IssueRounds({
  data,
  project,
  describeActor,
  onEvidence,
  onFileIndependent,
}: Pick<
  Props,
  'data' | 'project' | 'describeActor' | 'onEvidence' | 'onFileIndependent'
>) {
  if (!data.verifications.length) return null;
  const basis = data.repairClosure;
  const basisIndex = data.verifications.findIndex(
    (verification) => verification.id === basis.verificationId,
  );
  const usedBasis =
    data.issue.state === 'closed'
      ? data.events.findLast((event) => event.action === 'closed')?.payload
          .verificationId
      : null;
  return (
    <section className="issue-pane">
      <div className="issue-pane-heading">
        <h2>复测记录</h2>
        <small>共 {data.verifications.length} 轮</small>
      </div>
      <div className="issue-pane-body">
        {data.issue.state === 'awaitingRetest' && basisIndex > 0 && (
          <div className="issue-closure-basis">
            <span>
              第 {data.verifications.length - basisIndex}{' '}
              轮是本次提修的最新有效复测。
              {basis.eligible ? '可按已修复关闭。' : basis.reason + '。'}
            </span>
            <Button
              type="link"
              size="small"
              onClick={() => {
                if (basis.verificationId)
                  locateIssueVerification(basis.verificationId);
              }}
            >
              查看该轮
            </Button>
          </div>
        )}
        {data.verifications.map((verification, index) => {
          const header = (
            <>
              <b>第 {data.verifications.length - index} 轮</b>
              {(verification.id === basis.verificationId ||
                verification.id === usedBasis) && (
                <Tag>
                  {basis.eligible || verification.id === usedBasis
                    ? '修复关闭依据'
                    : '本次提修判定'}
                </Tag>
              )}
              <Tag
                color={
                  verification.outcome === 'passed'
                    ? 'green'
                    : verification.outcome === 'failed'
                      ? 'red'
                      : 'default'
                }
              >
                {verification.outcome === 'failed'
                  ? '未通过'
                  : outcomeLabels[verification.outcome]}
              </Tag>
              <small>
                {
                  { manual: '人工复测', UI: '本地 UI 复测', API: '接口复测' }[
                    verification.method
                  ]
                }{' '}
                · {describeActor(verification.actorId)} ·{' '}
                <BeijingTime value={verification.createdAt} />
              </small>
            </>
          );
          const body = (
            <VerificationBody
              verification={verification}
              projectId={project.id}
              onEvidence={onEvidence}
            />
          );
          return index === 0 ? (
            <article
              key={verification.id}
              id={'issue-round-' + verification.id}
              tabIndex={-1}
            >
              <div className="issue-round-title">{header}</div>
              {body}
            </article>
          ) : (
            <details
              key={verification.id}
              className="issue-earlier-round"
              id={'issue-round-' + verification.id}
              tabIndex={-1}
            >
              <summary>{header}</summary>
              {body}
            </details>
          );
        })}
        {(project.roles.includes('tester') ||
          project.roles.includes('product')) &&
          onFileIndependent && (
            <Button type="link" onClick={() => onFileIndependent(data.issue)}>
              发现独立问题，另行提单 ↗
            </Button>
          )}
      </div>
    </section>
  );
}

function issueActions({
  data,
  project,
  userId,
  onEdit,
  onAction,
  onRetest,
  onRefresh,
  refreshing,
  onFileIndependent,
  requirementTitle,
  versionLabel,
}: Props) {
  const issue = data.issue,
    tester = project.roles.includes('tester'),
    developer = project.roles.includes('developer'),
    product = project.roles.includes('product');
  const open = issue.state !== 'closed',
    hasOwner = Boolean(issue.assigneeId),
    owns = issue.assigneeId === userId;
  const handler = tester || developer,
    canManage = tester || (developer && owns);
  const choices: { key: string; label: string; run: () => void }[] = [];
  const requirementLabel = requirementTitle + ' · ' + versionLabel;
  const action = (key: 'severity' | 'verification' | 'reopen', label: string) =>
    choices.push({
      key,
      label,
      run: () =>
        onAction({
          session: crypto.randomUUID(),
          kind: key,
          issue,
          requirementLabel,
        }),
    });
  const handle = (key: HandlingAction, label: string) =>
    choices.push({
      key,
      label,
      run: () =>
        onAction({
          session: crypto.randomUUID(),
          kind: 'handling',
          action: key,
          issue,
        }),
    });
  if (open && handler && !hasOwner) handle('claim', '认领并开始处理');
  if (open && canManage && hasOwner && issue.state !== 'inProgress')
    handle('start-processing', '开始处理');
  if (open && canManage && hasOwner && issue.state !== 'awaitingRetest')
    handle('ready-for-retest', '提交处理，等待复测');
  if (tester)
    action(
      'verification',
      isVerificationObservation(issue) ? '登记复测观察' : '登记人工复测',
    );
  if (tester && open)
    choices.push({
      key: 'close',
      label: data.repairClosure.eligible ? '按已修复关闭' : '关闭缺陷',
      run: () =>
        onAction({
          session: crypto.randomUUID(),
          kind: 'close',
          issue,
          repair: data,
          onSubmitRepair: (updatedIssue) =>
            onAction({
              session: crypto.randomUUID(),
              kind: 'handling',
              action: 'ready-for-retest',
              issue: updatedIssue,
            }),
          onVerify: (updatedIssue) =>
            onAction({
              session: crypto.randomUUID(),
              kind: 'verification',
              issue: updatedIssue,
              requirementLabel,
            }),
          onViewVerification: (id) => {
            void (async () => {
              if (!document.getElementById('issue-round-' + id))
                await onRefresh();
              requestAnimationFrame(() => locateIssueVerification(id));
            })();
          },
        }),
    });
  if (tester && !open) action('reopen', '重新打开');
  if (open && canManage && hasOwner) handle('transfer', '转交');
  if (tester && open) handle('assign', '指派');
  if (open && canManage && hasOwner) handle('return', '退回待认领');
  if (open && handler && hasOwner && !owns) handle('takeover', '接替处理');
  if (
    tester ||
    (product &&
      issue.source === 'manualProduct' &&
      issue.submittedBy === userId)
  )
    choices.push({
      key: 'edit',
      label: '编辑缺陷',
      run: () =>
        onEdit({
          session: crypto.randomUUID(),
          kind: 'edit',
          issue,
          ...(data.descriptionFiles && {
            descriptionFiles: data.descriptionFiles,
          }),
        }),
    });
  if (canManage) action('severity', '调整严重程度');
  if (tester)
    choices.push({
      key: 'prepare',
      label: '发起场景或用例复测',
      run: () => onRetest([issue]),
    });
  if ((tester || product) && onFileIndependent)
    choices.push({
      key: 'new',
      label: '独立问题另行提单',
      run: () => onFileIndependent(issue),
    });
  choices.push({ key: 'refresh', label: '刷新详情', run: onRefresh });
  const nextKey =
    issue.state === 'closed'
      ? 'reopen'
      : issue.state === 'awaitingRetest'
        ? data.repairClosure.eligible
          ? 'close'
          : 'verification'
        : !hasOwner
          ? 'claim'
          : issue.state === 'pending'
            ? 'start-processing'
            : 'ready-for-retest';
  const primary = choices.find((item) => item.key === nextKey),
    secondary = choices.find(
      (item) => item.key === (hasOwner ? 'transfer' : 'assign'),
    );
  const remaining = choices.filter(
    (item) => item !== primary && item !== secondary,
  );
  const menu: MenuProps = {
    items: remaining.map(({ key, label }) => ({ key, label })),
    onClick: ({ key }) => remaining.find((item) => item.key === key)?.run(),
  };
  const footer = choices.filter(
    (item) => item.key === 'verification' || item.key === 'close',
  );
  return {
    footer: footer.length > 0 && (
      <footer className="night-evidence-actions">
        {footer.map((item) => (
          <Button
            key={item.key}
            disabled={refreshing}
            type={item.key === 'verification' ? 'primary' : 'default'}
            onClick={item.run}
          >
            {item.label}
          </Button>
        ))}
      </footer>
    ),
    header: (
      <Space wrap>
        {secondary && (
          <Button onClick={secondary.run}>{secondary.label}</Button>
        )}
        {primary && (
          <Button type="primary" onClick={primary.run}>
            {primary.label}
          </Button>
        )}
        <Dropdown
          classNames={{ root: 'compact-action-menu' }}
          menu={menu}
          trigger={['click']}
        >
          <Button
            aria-label="更多操作"
            title="更多操作"
            loading={refreshing}
            icon={<MoreOutlined />}
          />
        </Dropdown>
      </Space>
    ),
  };
}
export function IssueWorkbench(props: Props) {
  const {
    data,
    project,
    sources,
    requirementTitle,
    versionLabel,
    describeActor,
    returnReport,
    onSelect,
    onUnmerge,
    onEvidence,
    onFileIndependent,
  } = props;
  const issue = data.issue,
    tester = project.roles.includes('tester');
  const [infoClosed, setInfoClosed] = useState(false);
  const [sourceId, setSourceId] = useState<string>();
  const actions = issueActions(props);
  const activeLink =
    data.resultLinks.find((link) => link.revisionId === sourceId) ??
    data.resultLinks[0];
  return (
    <>
      <header className="issue-hero">
        <div>
          <div className="issue-round-title">
            <Button
              size="small"
              aria-expanded={!infoClosed}
              title={infoClosed ? '展开缺陷信息' : '收起缺陷信息'}
              aria-label={infoClosed ? '展开缺陷信息' : '收起缺陷信息'}
              icon={infoClosed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setInfoClosed((v) => !v)}
            />
            <b>{issue.number}</b>
            <IssueStateTag state={issue.state} />
            <IssueSeverityTag severity={issue.severity} />
          </div>
        </div>
        <div>
          <div className="row wrap">
            {actions.header}
            {props.adjacent}
          </div>
          {props.actionFeedback && (
            <div className="row wrap caption mt" role="status">
              <span>
                {props.actionFeedback.message}
                {props.actionFeedback.stale && '，列表或详情暂未刷新。'}
              </span>
              {props.actionFeedback.stale && (
                <Button
                  type="link"
                  size="small"
                  loading={props.refreshing}
                  onClick={props.onRefresh}
                >
                  重新读取
                </Button>
              )}
            </div>
          )}
        </div>
      </header>
      <div
        className={
          'night-issue-grid' + (infoClosed ? ' night-left-closed' : '')
        }
      >
        <aside hidden={infoClosed} className="issue-workbench-side">
          <section className="issue-pane">
            <div className="issue-pane-heading">
              <h2>缺陷信息</h2>
            </div>
            <dl className="issue-properties">
              <dt>责任模块</dt>
              <dd title={issue.responsibilityModule?.title}>
                {issue.responsibilityModule?.title ?? '未分配'}
              </dd>
              <dt>负责人</dt>
              <dd>
                {issue.assigneeId ? describeActor(issue.assigneeId) : '待认领'}
                {issue.assigneeId && !issue.assigneeActive && '（权限已失效）'}
              </dd>
              <dt>提交人</dt>
              <dd title={describeActor(issue.submittedBy)}>
                {describeActor(issue.submittedBy)}
              </dd>
              <dt>创建时间</dt>
              <dd>
                <BeijingTime value={issue.createdAt} />
              </dd>
              <dt>最近更新</dt>
              <dd>
                <BeijingTime value={issue.updatedAt} />
              </dd>
              <dt>关联需求</dt>
              <dd title={requirementTitle + ' · ' + versionLabel}>
                {requirementTitle} · {versionLabel}
              </dd>
              {issue.mergedIntoId && (
                <>
                  <dt>主缺陷</dt>
                  <dd>
                    <Button
                      type="link"
                      onClick={() =>
                        onSelect({ kind: 'issue', id: issue.mergedIntoId! })
                      }
                    >
                      查看主缺陷
                    </Button>
                  </dd>
                </>
              )}
            </dl>
          </section>
          <IssueHistory events={data.events} describeActor={describeActor} />
        </aside>
        {!infoClosed && (
          <NightPaneGrip side="left" label="缺陷信息宽度" min={190} />
        )}
        <section className="night-issue-files" aria-label="证据与附件">
          <div className="issue-pane-heading">
            <h2>证据与附件</h2>
            {returnReport && (
              <a href={publicLink(returnReport)}>返回来源测试报告</a>
            )}
          </div>
          <div className="night-issue-evidence-scroll">
            {activeLink ? (
              <LinkedResultEvidence
                key={activeLink.resultId + activeLink.revisionId}
                projectId={project.id}
                link={activeLink}
                source={sources.get(activeLink.resultId)}
                report={
                  data.reviewEvidence?.find(
                    (x) =>
                      x.reportReview?.resultId === activeLink.resultId &&
                      x.reportReview.resultRevisionId === activeLink.revisionId,
                  )?.reportReview
                }
                items={data.evidence}
                onOpen={onEvidence}
              />
            ) : !data.reviewEvidence?.length &&
              !data.evidence.length &&
              !data.descriptionFiles?.length ? (
              <p className="night-issue-empty caption">
                此缺陷没有关联的执行结果或附件。
              </p>
            ) : null}
            {!activeLink && data.descriptionFiles?.length ? (
              <div className="night-manual-files">
                <h3>问题描述附件</h3>
                {data.descriptionFiles.map((file) => (
                  <Button
                    key={file.fileId}
                    type="link"
                    onClick={() => onEvidence(file.fileId)}
                  >
                    {file.originalName}
                  </Button>
                ))}
              </div>
            ) : null}
            <HumanReviewEvidence
              projectId={project.id}
              entries={data.reviewEvidence ?? []}
              describeActor={describeActor}
              onOpen={onEvidence}
            />
            {!!data.evidence.length && (
              <IssueEvidenceFiles
                items={data.evidence}
                onEvidence={onEvidence}
              />
            )}
          </div>
          {actions.footer}
        </section>
        <NightPaneGrip
          side="right"
          label="问题描述宽度"
          min={310}
          maxFraction={0.46}
        />
        <div className="issue-workbench-reading">
          <div className="night-issue-title">
            <p
              className="caption night-short-label"
              title={requirementTitle + ' · ' + versionLabel}
            >
              {issue.number} · {issueSourceLabels[issue.source]} ·{' '}
              {requirementTitle}
            </p>
            <h1 title={issue.title}>{issue.title}</h1>
            {issue.state === 'awaitingRetest' &&
              !data.repairClosure.verificationId && (
                <p className="caption">{data.repairClosure.reason}</p>
              )}
          </div>
          <section className="issue-pane">
            <div className="issue-pane-heading">
              <h2>问题描述</h2>
            </div>
            <div className="issue-pane-body">
              {data.descriptionFiles?.length ? (
                <EvidenceCanvasPreview
                  value={{
                    body: issue.description,
                    files: data.descriptionFiles,
                  }}
                />
              ) : (
                <IssueDescription
                  projectId={project.id}
                  text={issue.description}
                />
              )}
              {data.reviewEvidence?.map(
                (entry) =>
                  entry.supplement && (
                    <section key={entry.eventId}>
                      <h3>提单补充 · {entry.supplement.authorName}</h3>
                      <EvidenceCanvasPreview
                        value={{
                          body: entry.supplement.record.body,
                          files: entry.supplement.files,
                        }}
                      />
                    </section>
                  ),
              )}
              {activeLink && (
                <>
                  <h3>测试来源 · {data.resultLinks.length} 条结果</h3>
                  <div className="night-source-items">
                    {data.resultLinks.map((link, i) => (
                      <button
                        type="button"
                        key={link.resultId + link.revisionId}
                        aria-pressed={link === activeLink}
                        onClick={() => setSourceId(link.revisionId)}
                      >
                        {link !== activeLink && (
                          <span
                            className="night-short-label"
                            title={
                              sources.get(link.resultId)?.detail?.scopeItem
                                ?.title
                            }
                          >
                            {i + 1}.{' '}
                            {sources.get(link.resultId)?.detail?.scopeItem
                              ?.title ?? '关联测试结果'}
                          </span>
                        )}
                        {link === activeLink && (
                          <IssueSourcePath
                            projectId={project.id}
                            link={link}
                            sources={sources}
                          />
                        )}
                      </button>
                    ))}
                  </div>
                  <IssueSourceSummary
                    key={activeLink.resultId + activeLink.revisionId}
                    link={activeLink}
                    source={sources.get(activeLink.resultId)}
                  />
                </>
              )}
              {!data.resultLinks.length && (
                <>
                  <h3>需求原文</h3>
                  <RequirementQuotes refs={[]} />
                </>
              )}
            </div>
          </section>
          <IssueRounds
            data={data}
            project={project}
            describeActor={describeActor}
            onEvidence={onEvidence}
            onFileIndependent={onFileIndependent}
          />
          <details className="issue-pane issue-related">
            <summary>关联记录与其他资料</summary>
            <div className="issue-pane-body">
              <Space wrap>
                <AuxiliaryAction
                  label="AI 严重程度建议"
                  source={() => ({
                    purpose: 'issueAdvice',
                    projectId: project.id,
                    issueId: issue.id,
                    mode: 'severity',
                  })}
                />
                <AuxiliaryAction
                  label="AI 分析可能方向"
                  source={() => ({
                    purpose: 'issueAdvice',
                    projectId: project.id,
                    issueId: issue.id,
                    mode: 'direction',
                  })}
                />
              </Space>
              {data.problemLinks.map((row) => (
                <p key={row.problemId}>
                  <Button
                    onClick={() =>
                      onSelect({ kind: 'problem', id: row.problemId })
                    }
                  >
                    查看原问题决定 {businessNumber(row.problemId)}
                  </Button>
                </p>
              ))}
              {data.mergedChildren.map((row) => (
                <p key={row.id}>
                  <Button
                    onClick={() => onSelect({ kind: 'issue', id: row.id })}
                  >
                    保留记录 {row.number} · {row.title}
                  </Button>
                </p>
              ))}
              {data.merges.map((row) => (
                <div key={row.id}>
                  <small>
                    合并关系 · {businessNumber(row.sourceId)} →{' '}
                    {businessNumber(row.masterId)}
                  </small>
                  {row.undoneAt ? (
                    <p>
                      已解除 · <BeijingTime value={row.undoneAt} detail />
                    </p>
                  ) : tester ? (
                    <Button
                      size="small"
                      onClick={() =>
                        onUnmerge({
                          session: crypto.randomUUID(),
                          kind: 'unmerge',
                          merge: row,
                        })
                      }
                    >
                      解除此关系
                    </Button>
                  ) : (
                    <span>当前有效</span>
                  )}
                </div>
              ))}
              <p className="caption">
                对象标识 {businessNumber(issue.id)} · 数据版本{' '}
                {issue.rowVersion}
              </p>
            </div>
          </details>
        </div>
      </div>
    </>
  );
}
