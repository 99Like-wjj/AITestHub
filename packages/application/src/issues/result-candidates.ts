import { z } from 'zod';
import { idSchema, timestampSchema } from '../../../contracts/src/base.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import {
  issueResultCandidatePageSchema,
  issueResultCandidateQuerySchema,
} from '../../../contracts/src/issue-query.js';
import { uiOutcomeSchema } from '../../../contracts/src/domain.js';
import type { Database } from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { DomainError } from '../errors.js';

const cursorSchema = z.strictObject({ at: timestampSchema, id: idSchema });

function parseCursor(value: string) {
  try {
    return cursorSchema.parse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
  } catch {
    throw new DomainError(
      'VALIDATION_ERROR',
      '执行结果列表已变化，请从第一页重新查找。',
    );
  }
}

export async function readIssueResultCandidates(
  db: Database,
  actor: ActorContext,
  projectId: string,
  raw: unknown,
) {
  const query = issueResultCandidateQuerySchema.parse(raw);
  return db.transaction(async (tx) => {
    await requireProject(tx, actor, projectId, 'project.read');
    await requireProject(tx, actor, projectId, 'issues.create');
    const cursor = query.cursor ? parseCursor(query.cursor) : null;
    const rows = (
      await tx.query<{
        id: string;
        title: string;
        run_name: string;
        ordinal: number;
        execution_at: Date;
        kind: 'UI' | 'API';
        outcome: string | null;
        requirement_title: string | null;
        requirement_number: string | null;
        cursor_at: string;
      }>(
        `SELECT res.id, summary.title, summary.run_name,item.ordinal,
         COALESCE(run.started_at,run.created_at) execution_at,run.kind,
         revision.content->>'originalOutcome' outcome,req.title requirement_title,
         req.business_number requirement_number,
         to_char(res.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at
       FROM app.results res
       JOIN app.runs run ON run.project_id=res.project_id AND run.id=res.run_id
       JOIN app.run_items item ON item.project_id=res.project_id AND item.run_id=res.run_id AND item.id=res.run_item_id
       JOIN app.result_revisions revision ON revision.result_id=res.id AND revision.id=res.current_revision_id
       LEFT JOIN app.plan_revisions plan ON plan.project_id=res.project_id AND plan.id=run.source_revision_id
       LEFT JOIN app.retest_groups retest ON retest.project_id=res.project_id AND retest.id=run.source_revision_id
       LEFT JOIN app.retest_preparations prep ON prep.project_id=res.project_id AND prep.id=retest.preparation_id
       LEFT JOIN app.requirement_versions ver ON ver.project_id=res.project_id AND ver.id=(item.snapshot->>'requirementVersionId')::uuid
       LEFT JOIN app.requirements req ON req.project_id=res.project_id AND req.id=ver.requirement_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(NULLIF(item.snapshot#>>'{content,title}',''),'未记录用例名称') title,
         COALESCE(plan.name,prep.name,NULLIF(run.scope_snapshot->>'title',''),
           CASE WHEN run.source='uiArchive' THEN 'UI 独立归档' WHEN run.kind='UI' THEN '本地 UI 执行' ELSE '接口回归' END) run_name
       ) summary
       WHERE res.project_id=$1 AND ($2::uuid IS NULL OR req.id=$2)
         AND ($3::text IS NULL OR run.kind=$3)
         AND ($4='' OR strpos(lower(concat_ws(' ',summary.title,summary.run_name,req.title,req.business_number)),lower($4))>0
           OR EXISTS (SELECT 1 FROM app.issue_result_links link JOIN app.issues issue
             ON issue.project_id=link.project_id AND issue.id=link.issue_id
             WHERE link.project_id=res.project_id AND link.result_id=res.id
               AND strpos(lower('BUG-'||lpad(issue.number::text,GREATEST(5,length(issue.number::text)),'0')),lower($4))>0))
         AND ($5::timestamptz IS NULL OR (res.created_at,res.id)<($5,$6::uuid))
       ORDER BY res.created_at DESC,res.id DESC LIMIT $7`,
        [
          projectId,
          query.requirementId ?? null,
          query.kind ?? null,
          query.search,
          cursor?.at ?? null,
          cursor?.id ?? null,
          query.limit + 1,
        ],
      )
    ).rows;
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return issueResultCandidatePageSchema.parse({
      items: page.map((row) => ({
        id: row.id,
        title: row.title,
        runName: row.run_name,
        position: row.ordinal + 1,
        executionAt: row.execution_at.toISOString(),
        kind: row.kind,
        outcome: uiOutcomeSchema.safeParse(row.outcome).data ?? null,
        requirementTitle: row.requirement_title,
        requirementNumber: row.requirement_number,
      })),
      nextCursor:
        last && rows.length > page.length
          ? Buffer.from(
              JSON.stringify({ at: last.cursor_at, id: last.id }),
            ).toString('base64url')
          : null,
    });
  });
}
