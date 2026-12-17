import type { ActorContext } from '../../../contracts/src/identity.js';
import type {
  SqlExecutor,
  Database,
} from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';

export type RecordFilter = {
  where: string;
  values: (string | boolean | null)[];
};
type Family = 'issues' | 'problems';
const sources = {
  issues: {
    table: 'app.issues i',
    alias: 'i',
    order: 'i.updated_at DESC,i.id',
    number:
      "'BUG-'||lpad(i.number::text,greatest(5,length(i.number::text)),'0')",
  },
  problems: {
    table: 'app.problem_candidates p',
    alias: 'p',
    order: 'p.created_at DESC,p.id',
    number: 'NULL::text',
  },
} as const;
type RecordReader<T> = (
  tx: SqlExecutor,
  clause: string,
  values: (string | boolean | number | null)[],
) => Promise<T>;
function readSlice<T>(
  tx: SqlExecutor,
  family: Family,
  filter: RecordFilter,
  page: number,
  pageSize: number,
  read: RecordReader<T>,
) {
  const values = [...filter.values, pageSize, (page - 1) * pageSize];
  const clause = ` WHERE ${filter.where} ORDER BY ${sources[family].order} LIMIT $${values.length - 1} OFFSET $${values.length}`;
  return read(tx, clause, values);
}
/** Pickers and MCP consumers request a bounded record list without aggregates. */
export function readRecordList<T>(
  db: Database,
  actor: ActorContext,
  projectId: string,
  family: Family,
  filter: RecordFilter,
  read: RecordReader<T>,
) {
  return db.transaction(async (tx) => {
    await requireProject(tx, actor, projectId, 'project.read');
    return readSlice(tx, family, filter, 1, 200, read);
  });
}
export async function readRecordPage<T>(
  db: Database,
  actor: ActorContext,
  projectId: string,
  family: Family,
  filter: RecordFilter,
  paging: { page: number; pageSize: number },
  read: RecordReader<T>,
) {
  return db.transaction(async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await requireProject(tx, actor, projectId, 'project.read');
    const src = sources[family];
    const groups = await tx.query<{ module_id: string | null; count: string }>(
      `SELECT ${src.alias}.module_id,COUNT(*)::text AS count FROM ${src.table} WHERE ${filter.where} GROUP BY ${src.alias}.module_id`,
      filter.values,
    );
    const moduleCounts = groups.rows.map((g) => ({
      moduleId: g.module_id,
      count: Number(g.count),
    }));
    const total = moduleCounts.reduce((sum, g) => sum + g.count, 0),
      pageSize = paging.pageSize;
    const page = Math.min(
      paging.page,
      Math.max(1, Math.ceil(total / pageSize)),
    );
    const rows = await readSlice(tx, family, filter, page, pageSize, read);
    return { rows, total, page, pageSize, moduleCounts };
  });
}
export async function readDirectoryPage(
  db: Database,
  actor: ActorContext,
  projectId: string,
  family: Family,
  filter: RecordFilter,
  paging: { page: number; pageSize: number },
  search: string,
) {
  const { table, alias, number } = sources[family];
  const values = [...filter.values, search];
  const term = '$' + values.length;
  const where = `(${filter.where}) AND (${term}='' OR position(lower(${term}) in lower(concat_ws(' ',${alias}.title,app.business_code(${alias}.id),${number},${alias}.module_title)))>0 OR EXISTS (SELECT 1 FROM app.requirements req WHERE req.id=${alias}.requirement_id AND position(lower(${term}) in lower(req.title))>0))`;
  const result = await readRecordPage(
    db,
    actor,
    projectId,
    family,
    { where, values },
    paging,
    async (tx, clause, args) => {
      const rows = await tx.query<{
        id: string;
        requirement_id: string;
        module_id: string | null;
        title: string;
        number: string | null;
      }>(
        `SELECT ${alias}.id,${alias}.requirement_id,${alias}.module_id,${alias}.title,${number} AS number FROM ${table}${clause}`,
        args,
      );
      return rows.rows.map((r) => ({
        id: r.id,
        requirementId: r.requirement_id,
        moduleId: r.module_id,
        title: r.title,
        number: r.number,
      }));
    },
  );
  return {
    records: result.rows,
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
  };
}
