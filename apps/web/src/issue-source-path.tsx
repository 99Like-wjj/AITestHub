import { publicLink } from './business-numbers';
import { useEffect, useState } from 'react';
import { Alert, Button, Skeleton } from 'antd';
import type { z } from 'zod';
import {
  issueDetailSchema,
  type Issue,
} from '../../../packages/contracts/src/issues';
import { runStatusSchema } from '../../../packages/contracts/src/ui-results';
import { api, describeError } from './api';
import { resultLocation, useIssueResultSources } from './issue-detail-evidence';

type Link = z.infer<typeof issueDetailSchema>['resultLinks'][number];
type Sources = ReturnType<typeof useIssueResultSources>;
type PathState = { path: string[] } | { error: string };

function FrozenPath({
  projectId,
  runId,
  runItemId,
}: {
  projectId: string;
  runId: string;
  runItemId: string;
}) {
  const [state, setState] = useState<PathState>();
  useEffect(() => {
    const controller = new AbortController();
    void api(
      `/projects/${projectId}/ui-executions/${runId}`,
      { signal: controller.signal },
      runStatusSchema,
    )
      .then((run) => {
        if (controller.signal.aborted) return;
        const item = run.scope.items.find((x) => x.runItemId === runItemId);
        if (run.projectId !== projectId || run.runId !== runId || !item) {
          setState({ error: '该执行项不在原冻结范围内。' });
          return;
        }
        const directory = 'directory' in item ? item.directory : undefined;
        const path = [
          directory
            ? `${directory.title} · v${directory.versionNo}`
            : undefined,
          directory?.module?.title,
          item.scenario?.title,
          item.content.title,
          'dataRow' in item ? item.dataRow?.name : undefined,
        ].filter((part): part is string => Boolean(part));
        setState({ path });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({ error: describeError(error) });
      });
    return () => controller.abort();
  }, [projectId, runId, runItemId]);
  if (!state) return <small className="caption">正在读取执行范围…</small>;
  if ('error' in state)
    return (
      <span className="caption" role="alert">
        冻结路径不可读取 · {state.error}
      </span>
    );
  return (
    <span className="night-source-path" title={state.path.join(' / ')}>
      {state.path.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </span>
  );
}

export function IssueSourcePath({
  projectId,
  link,
  sources,
}: {
  projectId: string;
  link: Link;
  sources: Sources;
}) {
  const source = sources.get(link.resultId),
    detail = source?.detail;
  if (source?.error) return <span role="alert">{source.error}</span>;
  if (!detail) return <small>正在读取关联结果…</small>;
  const revision = detail.history.find((row) => row.id === link.revisionId);
  if (detail.id !== link.resultId || !revision)
    return <small>所关联的采集修订不可读取</small>;
  return (
    <>
      <FrozenPath
        key={detail.runItemId}
        projectId={projectId}
        runId={detail.runId}
        runItemId={detail.runItemId}
      />
      <small>采集 r{revision.revisionNo}</small>
    </>
  );
}

// The list endpoint has ownership, not a project-wide index of execution paths.
// Read only the selected issue. Multiple links never imply multiple defects.
function SelectedSources({
  projectId,
  issue,
}: {
  projectId: string;
  issue: Issue;
}) {
  const [links, setLinks] = useState<Link[]>();
  const [error, setError] = useState<string>();
  const sources = useIssueResultSources(projectId, links ?? noLinks);
  useEffect(() => {
    const controller = new AbortController();
    void api(
      `/projects/${projectId}/issues/${issue.id}`,
      { signal: controller.signal },
      issueDetailSchema,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data.issue.projectId !== projectId || data.issue.id !== issue.id) {
          setError('返回的缺陷与当前选择不一致。');
          return;
        }
        setLinks(data.resultLinks);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeError(failure));
      });
    return () => controller.abort();
  }, [projectId, issue.id]);
  if (error) return <Alert type="warning" title={error} />;
  if (!links) return <Skeleton active paragraph={{ rows: 1 }} />;
  return links.length ? (
    <div className="night-source-items">
      {links.map((link) => (
        <a
          key={link.resultId + link.revisionId}
          href={publicLink(resultLocation(projectId, link))}
        >
          <IssueSourcePath
            projectId={projectId}
            sources={sources}
            link={link}
          />
        </a>
      ))}
    </div>
  ) : (
    <p className="caption">未关联测试结果</p>
  );
}
const noLinks: Link[] = [];

export function IssueSourceList({
  projectId,
  issues,
  search,
  onOpen,
}: {
  projectId: string;
  issues: Issue[];
  search: string;
  onOpen: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const rows = issues.filter((row) =>
    [row.number, row.title].some((t) =>
      t.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    ),
  );
  return (
    <div className="night-source-list">
      <p className="caption">本页缺陷 · 展开查看冻结来源</p>
      {rows.map((issue) => (
        <div key={issue.id}>
          <button
            type="button"
            aria-expanded={expanded === issue.id}
            onClick={() =>
              setExpanded(expanded === issue.id ? undefined : issue.id)
            }
          >
            {issue.number} · {issue.title}
          </button>
          {expanded === issue.id && (
            <>
              <SelectedSources
                key={issue.id}
                projectId={projectId}
                issue={issue}
              />
              <Button size="small" type="link" onClick={() => onOpen(issue.id)}>
                查看缺陷
              </Button>
            </>
          )}
        </div>
      ))}
      {!rows.length && <p className="caption">本页没有匹配的缺陷</p>}
    </div>
  );
}
