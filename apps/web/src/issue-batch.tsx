import {
  businessOptionLabel,
  businessNumber,
  humanText,
  publicLink,
} from './business-numbers';
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Collapse,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { z } from 'zod';
import { issueSeveritySchema } from '../../../packages/contracts/src/domain';
import {
  lifecyclePreviewInputSchema,
  lifecycleCommitInputSchema,
  issueLifecyclePreviewSchema,
  issueLifecycleCommitReceiptSchema,
  mergeIssuesInputSchema,
  mergeIssuesReceiptSchema,
  unmergeIssueInputSchema,
  unmergeIssueReceiptSchema,
  previewProblemBatchInputSchema,
  commitProblemBatchInputSchema,
  problemBatchPreviewSchema,
  problemBatchReceiptSchema,
  issueListResponseSchema,
} from '../../../packages/contracts/src/issues';
import type { Issue, Problem } from '../../../packages/contracts/src/issues';
import { api, ApiError, describeError } from './api';
import { CommandDialog, useBusinessCommand } from './business-command';
import type { IssueNavigation, IssueMember } from './issue-context';
import { severityLabels, problemStateLabels } from './issue-context';

export interface LifecycleTarget {
  session: string;
  action: 'close' | 'reopen';
  issues: Issue[];
}
export function IssueLifecycleBatch({
  projectId,
  target,
  onClose,
  onSaved,
}: {
  projectId: string;
  target: LifecycleTarget | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const previewCommand = useBusinessCommand(
    target ? target.session + ':preview' : null,
  );
  const commitCommand = useBusinessCommand(
    target ? target.session + ':commit' : null,
  );
  const [preview, setPreview] = useState<z.infer<
    typeof issueLifecyclePreviewSchema
  > | null>(null);
  const [receipt, setReceipt] = useState<z.infer<
    typeof issueLifecycleCommitReceiptSchema
  > | null>(null);
  useEffect(() => {
    setPreview(null);
    setReceipt(null);
    if (target) void readPreview();
  }, [target]);
  async function readPreview() {
    if (!target) return;
    const response = await previewCommand.run(async (commandId) => {
      const value = await api(
        `/projects/${projectId}/issues/lifecycle-previews`,
        {
          method: 'POST',
          body: lifecyclePreviewInputSchema.parse({
            commandId,
            action: target.action,
            objectIds: target.issues.map((row) => row.id),
          }),
        },
        issueLifecyclePreviewSchema,
      );
      if (
        JSON.stringify(value.items.map((row) => row.id).sort()) !==
        JSON.stringify(target.issues.map((row) => row.id).sort())
      )
        throw new ApiError(
          '预览范围与明确选择不一致，未提交状态改变。',
          502,
          'PREVIEW_SCOPE_MISMATCH',
        );
      return value;
    });
    if (response) setPreview(response);
  }
  async function submit() {
    if (!target || !preview || receipt) return;
    const response = await commitCommand.run((commandId) =>
      api(
        `/projects/${projectId}/issues/lifecycle-commit`,
        {
          method: 'POST',
          body: lifecycleCommitInputSchema.parse({
            commandId,
            previewId: preview.previewId,
            scopeDigest: preview.scopeDigest,
            objectIds: preview.items.map((row) => row.id),
          }),
        },
        issueLifecycleCommitReceiptSchema,
      ),
    );
    if (response) {
      setReceipt(response);
      await onSaved();
    }
  }
  const command = preview ? commitCommand : previewCommand;
  return (
    <CommandDialog
      open={target !== null}
      title={`批量${target?.action === 'reopen' ? '重新打开' : '关闭'}`}
      command={command}
      dirty={false}
      onClose={onClose}
      onSave={() => void (preview ? submit() : readPreview())}
      saveLabel={
        receipt
          ? '已处理'
          : preview
            ? `确认${target?.action === 'reopen' ? '重开' : '关闭'} ${preview.items.filter((row) => row.eligible).length} 条`
            : previewCommand.error
              ? '重新核对'
              : '正在核对'
      }
      allowSave={
        !receipt &&
        (preview
          ? preview.items.some((row) => row.eligible)
          : !!previewCommand.error)
      }
      width={1000}
    >
      {preview ? (
        <>
          <Typography.Paragraph>
            已选 {preview.items.length} 条，可处理{' '}
            {preview.items.filter((row) => row.eligible).length} 条。
          </Typography.Paragraph>
          <Table
            rowKey="id"
            dataSource={preview.items}
            pagination={false}
            scroll={{ x: 850 }}
            columns={[
              {
                title: '对象',
                render: (_, row) => `${row.number} ${row.title}`,
              },
              {
                title: '处理条件',
                render: (_, row) => (row.eligible ? '可处理' : row.reason),
              },
              {
                title: '实际回执',
                render: (_, row) => {
                  const actual = receipt?.results.find(
                    (item) => item.objectId === row.id,
                  );
                  return actual
                    ? {
                        accepted: '已处理',
                        skipped: '已跳过：不符合处理条件',
                        conflict: '未处理：记录或复测结论已变化',
                      }[actual.status]
                    : '尚未提交';
                },
              },
            ]}
          />
        </>
      ) : (
        <p role="status">
          {previewCommand.error ? '预览未取得' : '正在读取缺陷状态…'}
        </p>
      )}
    </CommandDialog>
  );
}

export type MergeTarget =
  | { session: string; kind: 'merge'; issues: Issue[] }
  | {
      session: string;
      kind: 'unmerge';
      merge: {
        id: string;
        masterId: string;
        sourceId: string;
        rowVersion: number;
      };
    };
export function IssueMergeDialog({
  projectId,
  target,
  onClose,
  onSaved,
}: {
  projectId: string;
  target: MergeTarget | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const command = useBusinessCommand(target?.session ?? null);
  const [master, setMaster] = useState<string | null>(null);
  useEffect(() => setMaster(null), [target]);
  async function submit() {
    if (!target) return;
    const response = await command.run(async (commandId) => {
      if (target.kind === 'unmerge')
        return api(
          `/projects/${projectId}/issues/unmerge`,
          {
            method: 'POST',
            body: unmergeIssueInputSchema.parse({
              commandId,
              mergeId: target.merge.id,
              rowVersion: target.merge.rowVersion,
            }),
          },
          unmergeIssueReceiptSchema,
        );
      const main = target.issues.find((row) => row.id === master);
      if (!main) throw new Error('请明确选择主项。');
      const sources = target.issues.filter((row) => row.id !== main.id);
      return api(
        `/projects/${projectId}/issues/merge`,
        {
          method: 'POST',
          body: mergeIssuesInputSchema.parse({
            commandId,
            masterId: main.id,
            masterRowVersion: main.rowVersion,
            sourceIds: sources.map((row) => row.id),
            sourceRowVersions: Object.fromEntries(
              sources.map((row) => [row.id, row.rowVersion]),
            ),
          }),
        },
        mergeIssuesReceiptSchema,
      );
    });
    if (response) {
      await onSaved();
      onClose();
    }
  }
  return (
    <CommandDialog
      open={target !== null}
      title={target?.kind === 'unmerge' ? '解除合并关系' : '合并重复缺陷'}
      command={command}
      dirty={Boolean(master)}
      onClose={onClose}
      onSave={() => void submit()}
      saveLabel={target?.kind === 'unmerge' ? '解除关联' : '确认合并'}
      allowSave={target?.kind === 'unmerge' || Boolean(master)}
      width={900}
    >
      {target?.kind === 'unmerge' && (
        <p>解除当前主从关系，保留各自的处理记录。</p>
      )}
      {target?.kind === 'merge' ? (
        <>
          <Typography.Paragraph>
            已选 {target.issues.length}{' '}
            条缺陷，请选择团队后续跟进的主缺陷。其他缺陷保留原编号、证据和历史，之后可以解除关联。
          </Typography.Paragraph>
          <Select
            labelRender={businessOptionLabel}
            aria-label="选择主缺陷"
            value={master}
            style={{ width: '100%' }}
            onChange={setMaster}
            options={target.issues
              .filter((row) => !row.mergedIntoId)
              .map((row) => ({
                value: row.id,
                label: `${row.number} · ${row.title}`,
              }))}
          />
          <Table
            rowKey="id"
            pagination={false}
            dataSource={target.issues}
            columns={[
              {
                title: '合并关系',
                render: (_, row) =>
                  !master
                    ? '待选择'
                    : row.id === master
                      ? '主缺陷'
                      : '并入主缺陷',
              },
              {
                title: '正式缺陷',
                render: (_, row) => `${row.number} ${row.title}`,
              },
            ]}
          />
          <details>
            <summary>查看所选缺陷标识和版本</summary>
            <ul>
              {target.issues.map((row) => (
                <li key={row.id}>
                  {row.number} · v{row.rowVersion}
                </li>
              ))}
            </ul>
          </details>
        </>
      ) : (
        target && (
          <Typography.Paragraph>
            主项 {businessNumber(target.merge.masterId)} · 从项{' '}
            {businessNumber(target.merge.sourceId)} · 关系版本{' '}
            {target.merge.rowVersion}
          </Typography.Paragraph>
        )
      )}
    </CommandDialog>
  );
}

interface DecisionDraft {
  target: 'new' | 'existing';
  title: string;
  description: string;
  severity: Issue['severity'];
  requirementId: string;
  requirementVersionId: string | null;
  assigneeId: string | null;
  issueId: string | null;
  issueRowVersion: number | null;
}
export interface ProblemBatchTarget {
  session: string;
  problems: Problem[];
}
export function ProblemConfirmationBatch({
  projectId,
  target,
  requirements,
  members,
  onClose,
  onSaved,
}: {
  projectId: string;
  target: ProblemBatchTarget | null;
  requirements: IssueNavigation;
  members: IssueMember[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Record<string, DecisionDraft>>({});
  const [initialDrafts, setInitialDrafts] = useState<
    Record<string, DecisionDraft>
  >({});
  const [preview, setPreview] = useState<z.infer<
    typeof problemBatchPreviewSchema
  > | null>(null);
  const [receipt, setReceipt] = useState<z.infer<
    typeof problemBatchReceiptSchema
  > | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<Issue[]>([]);
  const [candidateError, setCandidateError] = useState<string>();
  const previewCommand = useBusinessCommand(
    target ? `${target.session}:preview:${previewVersion}` : null,
  );
  const commitCommand = useBusinessCommand(
    target ? `${target.session}:commit:${preview?.previewId ?? 'none'}` : null,
  );
  useEffect(() => {
    if (!target) return;
    setPreview(null);
    setReceipt(null);
    setPreviewVersion(0);
    setQuery('');
    setCandidates([]);
    const initial: Record<string, DecisionDraft> = Object.fromEntries(
      target.problems.map((problem) => [
        problem.id,
        {
          target: 'new',
          title: problem.title,
          description: problem.description,
          severity: problem.suggestedSeverity,
          requirementId: problem.requirementId,
          requirementVersionId: problem.requirementVersionId,
          assigneeId: null,
          issueId: null,
          issueRowVersion: null,
        },
      ]),
    );
    setInitialDrafts(initial);
    setDrafts(initial);
  }, [target]);
  useEffect(() => {
    if (!target || preview) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api(
        `/projects/${projectId}/issues?participationOnly=false&search=${encodeURIComponent(query)}`,
        { signal: controller.signal },
        issueListResponseSchema,
      )
        .then((result) => {
          if (!controller.signal.aborted) {
            setCandidates((previous) => [
              ...previous.filter(
                (row) => !result.issues.some((item) => item.id === row.id),
              ),
              ...result.issues,
            ]);
            setCandidateError(undefined);
          }
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted)
            setCandidateError(describeError(failure));
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [target?.session, projectId, query, preview]);
  function change(id: string, values: Partial<DecisionDraft>) {
    setDrafts((previous) => {
      const row = previous[id];
      return row ? { ...previous, [id]: { ...row, ...values } } : previous;
    });
  }
  async function submit() {
    if (!target || receipt) return;
    if (!preview) {
      const response = await previewCommand.run(async (commandId) => {
        const decisions = target.problems.map((problem) => {
          const row = drafts[problem.id];
          if (!row) throw new Error('问题确认草稿尚未就绪。');
          return {
            problemId: problem.id,
            decision:
              row.target === 'existing'
                ? {
                    target: 'existing',
                    rowVersion: problem.rowVersion,
                    issueId: row.issueId,
                    issueRowVersion: row.issueRowVersion,
                  }
                : {
                    target: 'new',
                    rowVersion: problem.rowVersion,
                    requirementId: row.requirementId,
                    requirementVersionId: row.requirementVersionId,
                    title: row.title,
                    description: row.description,
                    severity: row.severity,
                    assigneeId: row.assigneeId,
                  },
          };
        });
        const input = previewProblemBatchInputSchema.parse({
          commandId,
          decisions,
        });
        const request = async () => {
          const result = await api(
            `/projects/${projectId}/problems/confirmation-previews`,
            {
              method: 'POST',
              body: input,
            },
            problemBatchPreviewSchema,
          );
          if (
            result.previewId !== commandId ||
            JSON.stringify(result.items.map((row) => row.problem.id).sort()) !==
              JSON.stringify(target.problems.map((row) => row.id).sort())
          )
            throw new ApiError(
              '预览问题集合与明确选择不一致。',
              502,
              'PREVIEW_SCOPE_MISMATCH',
            );
          return result;
        };
        return request();
      });
      if (response) setPreview(response);
      return;
    }
    const response = await commitCommand.run((commandId) => {
      const request = async () => {
        const receipt = await api(
          `/projects/${projectId}/problems/confirm-batch`,
          {
            method: 'POST',
            body: commitProblemBatchInputSchema.parse({
              commandId,
              previewId: preview.previewId,
              scopeDigest: preview.scopeDigest,
              problemIds: preview.items.map((row) => row.problem.id),
            }),
          },
          problemBatchReceiptSchema,
        );
        if (
          receipt.previewId !== preview.previewId ||
          receipt.scopeDigest !== preview.scopeDigest ||
          JSON.stringify(receipt.results.map((row) => row.problemId).sort()) !==
            JSON.stringify(preview.items.map((row) => row.problem.id).sort())
        )
          throw new ApiError(
            '批量回执未绑定本次预览。',
            502,
            'RECEIPT_SCOPE_MISMATCH',
          );
        return receipt;
      };
      return request();
    });
    if (response) {
      setReceipt(response);
      await onSaved();
    }
  }
  const command = preview ? commitCommand : previewCommand;
  return (
    <CommandDialog
      open={target !== null}
      title="批量确认问题"
      command={command}
      dirty={
        !preview && JSON.stringify(drafts) !== JSON.stringify(initialDrafts)
      }
      onClose={onClose}
      onSave={() => void submit()}
      allowSave={
        !receipt && (!preview || preview.items.some((row) => row.eligible))
      }
      saveLabel={
        receipt
          ? '已取得逐项回执'
          : preview
            ? '确认处理所选问题'
            : '核对确认范围'
      }
      width={1100}
    >
      {candidateError && (
        <Alert type="warning" showIcon title={candidateError} />
      )}
      {preview ? (
        <>
          <Typography.Paragraph>
            预览摘要 {preview.scopeDigest}
          </Typography.Paragraph>
          <Table
            rowKey={(row) => row.problem.id}
            pagination={false}
            dataSource={preview.items}
            scroll={{ x: 950 }}
            columns={[
              {
                title: '原问题/决定',
                render: (_, row) => (
                  <Space direction="vertical">
                    <Typography.Text>
                      {row.problem.title} / {businessNumber(row.problem.id)}
                    </Typography.Text>
                    <Tag>{problemStateLabels[row.problem.state]}</Tag>
                    <Typography.Text>
                      {row.problem.decisionNote}
                    </Typography.Text>
                  </Space>
                ),
              },
              {
                title: '固定目标',
                render: (_, row) =>
                  row.decision.target === 'existing'
                    ? `关联 ${businessNumber(row.decision.issueId)} / v${row.decision.issueRowVersion}`
                    : `新建 ${row.decision.title} / 需求${row.decision.requirementId}`,
              },
              {
                title: '资格',
                render: (_, row) => (row.eligible ? '可确认' : row.reason),
              },
              {
                title: '实际回执',
                render: (_, row) => {
                  const result = receipt?.results.find(
                    (item) => item.problemId === row.problem.id,
                  );
                  if (!result) return '尚未提交';
                  const label = {
                    confirmed:
                      row.decision.target === 'existing' ? '已关联' : '已新建',
                    alreadyConfirmed: '此前已确认',
                    conflict: '并发冲突',
                    skipped: '已跳过',
                  }[result.status];
                  return (
                    <Space wrap>
                      {label}
                      {result.code ? ` / ${result.code}` : ''}
                      {result.issue && (
                        <a
                          href={publicLink(
                            `#issues?${new URLSearchParams({ projectId, issueId: result.issue.id })}`,
                          )}
                        >
                          {result.issue.number}
                        </a>
                      )}
                    </Space>
                  );
                },
              },
            ]}
          />
          {!receipt && (
            <Button
              disabled={commitCommand.pending || commitCommand.uncertain}
              onClick={() => {
                setPreview(null);
                setPreviewVersion((value) => value + 1);
              }}
            >
              放弃此预览，重新准备
            </Button>
          )}
        </>
      ) : receipt ? (
        <Table
          rowKey="problemId"
          size="small"
          pagination={false}
          dataSource={receipt.results}
          columns={[
            {
              title: '原候选',
              dataIndex: 'problemId',
              render: (value: string | null) => businessNumber(value, '—'),
            },
            { title: '回执', dataIndex: 'status' },
            {
              title: '正式缺陷',
              render: (_, result) =>
                result.issue && (
                  <a
                    href={publicLink(
                      `#issues?${new URLSearchParams({ projectId, issueId: result.issue.id })}`,
                    )}
                  >
                    {result.issue.number}
                  </a>
                ),
            },
          ]}
        />
      ) : (
        <Collapse
          items={(target?.problems ?? []).map((problem) => {
            const row = drafts[problem.id];
            return {
              key: problem.id,
              label: `${problem.title} · ${problemStateLabels[problem.state]}`,
              children: row ? (
                <Space direction="vertical" style={{ width: '100%' }}>
                  {problem.state === 'dismissed' && (
                    <Alert
                      type="warning"
                      showIcon
                      title="本项将明确纠正此前非缺陷决定"
                      description={`原说明：${problem.decisionNote || '未填写'}；原决定人/时间保留。`}
                    />
                  )}
                  <Select
                    labelRender={businessOptionLabel}
                    aria-label={humanText(`问题 ${problem.id} 确认目标`)}
                    style={{ width: '100%' }}
                    value={row.target}
                    disabled={command.pending}
                    options={[
                      { value: 'new', label: '新建正式缺陷' },
                      { value: 'existing', label: '关联现有正式缺陷' },
                    ]}
                    onChange={(value: DecisionDraft['target']) =>
                      change(problem.id, { target: value })
                    }
                  />
                  {row.target === 'existing' ? (
                    <Select
                      labelRender={businessOptionLabel}
                      aria-label={humanText(`问题 ${problem.id} 现有正式缺陷`)}
                      style={{ width: '100%' }}
                      showSearch
                      filterOption={false}
                      disabled={command.pending}
                      value={row.issueId}
                      onSearch={setQuery}
                      options={candidates.map((issue) => ({
                        value: issue.id,
                        label: `${issue.number} ${issue.title} / v${issue.rowVersion}`,
                      }))}
                      onSelect={(id: string) => {
                        const issue = candidates.find(
                          (candidate) => candidate.id === id,
                        );
                        if (issue)
                          change(problem.id, {
                            issueId: issue.id,
                            issueRowVersion: issue.rowVersion,
                          });
                      }}
                    />
                  ) : (
                    <>
                      <Typography.Text>正式需求 / 可选版本</Typography.Text>
                      <Select
                        labelRender={businessOptionLabel}
                        style={{ width: '100%' }}
                        value={row.requirementId}
                        disabled={command.pending}
                        options={requirements.map((requirement) => ({
                          value: requirement.id,
                          label: requirement.title,
                        }))}
                        onChange={(id: string) =>
                          change(problem.id, {
                            requirementId: id,
                            requirementVersionId: null,
                          })
                        }
                      />
                      <Select
                        labelRender={businessOptionLabel}
                        allowClear
                        style={{ width: '100%' }}
                        value={row.requirementVersionId}
                        disabled={command.pending}
                        options={(
                          requirements.find(
                            (requirement) =>
                              requirement.id === row.requirementId,
                          )?.versions ?? []
                        ).map((version) => ({
                          value: version.id,
                          label: `v${version.versionNo}`,
                        }))}
                        onChange={(id: string | undefined) =>
                          change(problem.id, {
                            requirementVersionId: id ?? null,
                          })
                        }
                      />
                      <Input
                        aria-label={humanText(`问题 ${problem.id} 缺陷标题`)}
                        value={row.title}
                        maxLength={200}
                        disabled={command.pending}
                        onChange={(event) =>
                          change(problem.id, { title: event.target.value })
                        }
                      />
                      <Input.TextArea
                        aria-label={humanText(`问题 ${problem.id} 缺陷说明`)}
                        value={row.description}
                        rows={4}
                        disabled={command.pending}
                        onChange={(event) =>
                          change(problem.id, {
                            description: event.target.value,
                          })
                        }
                      />
                      <Select
                        labelRender={businessOptionLabel}
                        aria-label={humanText(`问题 ${problem.id} 严重程度`)}
                        value={row.severity}
                        disabled={command.pending}
                        options={issueSeveritySchema.options.map((value) => ({
                          value,
                          label: severityLabels[value],
                        }))}
                        onChange={(value: Issue['severity']) =>
                          change(problem.id, { severity: value })
                        }
                      />
                      <Select
                        labelRender={businessOptionLabel}
                        aria-label={humanText(`问题 ${problem.id} 负责人`)}
                        value={row.assigneeId}
                        allowClear
                        disabled={command.pending}
                        style={{ width: '100%' }}
                        placeholder="可留待认领"
                        options={members.map((member) => ({
                          value: member.id,
                          label: `${member.displayName}（${member.account}）`,
                        }))}
                        onChange={(id: string | undefined) =>
                          change(problem.id, { assigneeId: id ?? null })
                        }
                      />
                    </>
                  )}
                  <Typography.Text type="secondary">
                    原问题ID {businessNumber(problem.id)} / 基准v
                    {problem.rowVersion}
                  </Typography.Text>
                </Space>
              ) : null,
            };
          })}
        />
      )}
    </CommandDialog>
  );
}
