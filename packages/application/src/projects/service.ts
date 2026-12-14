import {
  createProjectInputSchema,
  deleteProjectInputSchema,
  projectDeletionPreviewSchema,
  updateMemberInputSchema,
  updateProjectInputSchema,
  type ActorContext,
  type ProjectRole,
} from '../../../contracts/src/identity.js';
import { createHash } from 'node:crypto';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import {
  listProjectAccess,
  requirePlatformAdmin,
  requireProject,
} from '../access/policy.js';
import { audit } from '../events.js';
import { DomainError, stale } from '../errors.js';
import { canonicalJson, OperationService } from '../operations/service.js';

interface MemberRow {
  user_id: string;
  account: string;
  display_account: string;
  display_name: string;
  active: boolean;
  is_admin: boolean;
  roles: ProjectRole[];
  row_version: number;
}

const projectSystemTables = new Set([
  'projects',
  'project_members',
  'audit_events',
  'commands',
  'outbox',
  'notifications',
  'user_workspace_preferences',
  'recovery_operation_fences',
  'agent_retrieval_indexes',
]);

function projectDataCategory(table: string): string {
  if (table === 'file_resources') return '文件资源';
  if (table.startsWith('requirement')) return '需求';
  if (table.startsWith('issue')) return '缺陷与复测';
  if (
    table.startsWith('asset') ||
    table.startsWith('approval') ||
    table === 'coverage_checkpoints'
  )
    return 'UI/API 资产';
  if (table.startsWith('knowledge')) return '项目知识';
  if (table.includes('schedule')) return '定时任务';
  if (
    table === 'test_plans' ||
    table === 'plan_revisions' ||
    table === 'api_start_previews'
  )
    return '测试计划';
  if (
    table.startsWith('run') ||
    table.startsWith('result') ||
    table.startsWith('report') ||
    table === 'ui_execution_archives'
  )
    return '执行与报告';
  if (
    table.startsWith('test_configuration') ||
    table.startsWith('api_') ||
    table === 'api_catalog_nodes' ||
    table === 'api_database_reads'
  )
    return '接口与测试配置';
  return '其他项目数据';
}

export class ProjectService {
  readonly operations: OperationService;

  constructor(readonly db: Database) {
    this.operations = new OperationService(db);
  }

  async list(actor: ActorContext) {
    return this.db.transaction(async (tx) => {
      const projects = await listProjectAccess(tx, actor);
      return {
        projects: projects.map(
          ({
            memberVersion: _memberVersion,
            inheritsPlatformAdmin: _inherited,
            ...project
          }) => project,
        ),
      };
    });
  }

  async adminDirectory(actor: ActorContext) {
    return this.db.transaction(async (tx) => {
      if (actor.entrypoint !== 'web')
        throw new DomainError('FORBIDDEN', '仅平台管理页面可用。', 403);
      await requirePlatformAdmin(tx, actor);
      const visible = await listProjectAccess(tx, actor);
      const { rows } = await tx.query<{
        project_id: string;
        member_count: number;
        administrators: string[];
      }>(
        `SELECT m.project_id, count(*)::int AS member_count,
         COALESCE(array_agg(u.display_name::text ORDER BY u.display_name,u.id) FILTER(WHERE m.is_admin),ARRAY[]::text[]) AS administrators
       FROM app.project_members m JOIN app.users u ON u.id=m.user_id
       WHERE m.active AND u.active AND m.project_id=ANY($1::uuid[]) GROUP BY m.project_id`,
        [visible.map((p) => p.id)],
      );
      const aggregate = new Map(rows.map((r) => [r.project_id, r]));
      return {
        projects: visible.map(({ id, name, isAdmin, roles, rowVersion }) => {
          const summary = aggregate.get(id);
          return {
            id,
            name,
            isAdmin,
            roles,
            rowVersion,
            memberCount: summary?.member_count ?? 0,
            administrators: summary?.administrators ?? [],
          };
        }),
      };
    });
  }
  async create(actor: ActorContext, raw: unknown) {
    const input = createProjectInputSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requirePlatformAdmin(tx, actor);
      const users = await tx.query<{ id: string }>(
        'SELECT id FROM app.users WHERE id=ANY($1::uuid[]) AND active FOR SHARE',
        [input.administratorIds],
      );
      if (users.rowCount !== input.administratorIds.length) {
        throw new DomainError(
          'PRECONDITIONS_MISSING',
          '项目管理员必须是已注册的有效账号。',
          422,
        );
      }
      const project = (
        await tx.query<{ id: string; name: string; row_version: number }>(
          'INSERT INTO app.projects(name,created_by) VALUES($1,$2) RETURNING id,name,row_version',
          [input.name, actor.userId],
        )
      ).rows[0];
      if (!project) throw new Error('Project insert returned no row');
      for (const user of users.rows) {
        await tx.query(
          'INSERT INTO app.project_members(project_id,user_id,is_admin) VALUES($1,$2,true)',
          [project.id, user.id],
        );
      }
      await audit(tx, actor, 'project.created', project.id, project.id, {
        administratorIds: input.administratorIds,
      });
      return {
        project: {
          id: project.id,
          name: project.name,
          rowVersion: project.row_version,
          isAdmin: true,
          roles: [],
        },
      };
    });
  }

  async rename(actor: ActorContext, projectId: string, raw: unknown) {
    const input = updateProjectInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'project.rename',
      input.commandId,
      { projectId, name: input.name, rowVersion: input.rowVersion },
      (tx) => requirePlatformAdmin(tx, actor),
      async (tx) => {
        const current = (
          await tx.query<{
            id: string;
            name: string;
            row_version: number;
          }>(
            'SELECT id,name,row_version FROM app.projects WHERE id=$1 AND active AND deleted_at IS NULL FOR UPDATE',
            [projectId],
          )
        ).rows[0];
        if (!current) throw new DomainError('NOT_FOUND', '项目不存在。', 404);
        if (current.row_version !== input.rowVersion) stale();
        const updated = (
          await tx.query<{
            id: string;
            name: string;
            row_version: number;
          }>(
            `UPDATE app.projects
             SET name=$2,row_version=row_version+1,updated_at=clock_timestamp()
             WHERE id=$1 RETURNING id,name,row_version`,
            [projectId, input.name],
          )
        ).rows[0]!;
        await audit(tx, actor, 'project.renamed', projectId, projectId, {
          previousName: current.name,
          name: updated.name,
        });
        return {
          project: {
            id: updated.id,
            name: updated.name,
            rowVersion: updated.row_version,
            isAdmin: true,
            roles: [] as ProjectRole[],
          },
        };
      },
      projectId,
    );
  }

  async deletionPreview(actor: ActorContext, projectId: string) {
    return this.db.transaction(async (tx) => {
      await requirePlatformAdmin(tx, actor);
      const row = (
        await tx.query<{
          id: string;
          name: string;
          row_version: number;
          created_by: string;
        }>(
          'SELECT id,name,row_version,created_by FROM app.projects WHERE id=$1 AND active AND deleted_at IS NULL FOR SHARE',
          [projectId],
        )
      ).rows[0];
      if (!row) throw new DomainError('NOT_FOUND', '项目不存在。', 404);
      return projectDeletionPreviewSchema.parse(
        await this.projectDeletionPreviewInTransaction(tx, {
          id: row.id,
          name: row.name,
          rowVersion: row.row_version,
          createdBy: row.created_by,
        }),
      );
    });
  }

  async deactivate(actor: ActorContext, projectId: string, raw: unknown) {
    const input = deleteProjectInputSchema.parse(raw);
    return this.operations.execute(
      actor,
      'project.delete',
      input.commandId,
      { projectId, ...input },
      (tx) => requirePlatformAdmin(tx, actor),
      async (tx) => {
        const row = (
          await tx.query<{
            id: string;
            name: string;
            row_version: number;
            created_by: string;
          }>(
            'SELECT id,name,row_version,created_by FROM app.projects WHERE id=$1 AND active AND deleted_at IS NULL FOR UPDATE',
            [projectId],
          )
        ).rows[0];
        if (!row) throw new DomainError('NOT_FOUND', '项目不存在。', 404);
        if (row.row_version !== input.rowVersion) stale();
        const preview = await this.projectDeletionPreviewInTransaction(tx, {
          id: row.id,
          name: row.name,
          rowVersion: row.row_version,
          createdBy: row.created_by,
        });
        if (preview.scopeDigest !== input.scopeDigest)
          throw new DomainError(
            'STALE_BASE_REVISION',
            '项目数据状态已变化，请重新读取删除影响。',
            409,
          );
        if (!preview.canDelete)
          throw new DomainError(
            'PROJECT_NOT_EMPTY',
            '项目仍有其他成员或业务数据，不能删除。',
            409,
          );
        const deleted = (
          await tx.query<{ deleted_at: Date }>(
            `UPDATE app.projects
             SET active=false,deleted_at=clock_timestamp(),deleted_by=$2,
               row_version=row_version+1,updated_at=clock_timestamp()
             WHERE id=$1 AND active AND deleted_at IS NULL RETURNING deleted_at`,
            [projectId, actor.userId],
          )
        ).rows[0];
        if (!deleted) throw new DomainError('NOT_FOUND', '项目不存在。', 404);
        await audit(tx, actor, 'project.deleted', projectId, projectId, {
          categories: preview.categories,
        });
        return {
          projectId,
          deletedAt: deleted.deleted_at.toISOString(),
          historyRetained: true as const,
        };
      },
      projectId,
    );
  }

  async members(actor: ActorContext, projectId: string) {
    return this.db.transaction(async (tx) => {
      // The Web roster is readable by current project members; management and
      // non-Web tools retain their separate authorization boundary.
      await requireProject(tx, actor, projectId, 'project.read');
      const result = await tx.query<MemberRow>(
        `SELECT m.user_id,u.account,u.display_account,u.display_name,u.active,m.is_admin,m.roles,m.row_version
         FROM app.project_members m JOIN app.users u ON u.id=m.user_id
         WHERE m.project_id=$1 AND m.active ORDER BY u.account`,
        [projectId],
      );
      return {
        members: result.rows.map((m) => ({
          userId: m.user_id,
          account: m.display_account || m.account,
          displayName: m.display_name,
          active: m.active,
          isAdmin: m.is_admin,
          roles: m.roles,
          rowVersion: m.row_version,
        })),
      };
    });
  }

  async memberCandidates(
    actor: ActorContext,
    projectId: string,
    search: string,
  ) {
    if (
      search.length > 100 ||
      (actor.entrypoint === 'internal-ai' && search.trim().length < 2)
    ) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '成员候选请提供明确姓名或账号关键字。',
        400,
      );
    }
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.members.manage');
      if (
        !(
          await tx.query('SELECT 1 FROM app.projects WHERE id=$1 AND active', [
            projectId,
          ])
        ).rowCount
      )
        throw new DomainError('NOT_FOUND', '项目不存在。', 404);
      const rows = await tx.query<{
        id: string;
        account: string;
        display_account: string;
        display_name: string;
        active: boolean;
        member_active: boolean | null;
        row_version: number | null;
      }>(
        `SELECT u.id,u.account,u.display_account,u.display_name,u.active,m.active member_active,m.row_version
         FROM app.users u LEFT JOIN app.project_members m ON m.project_id=$1 AND m.user_id=u.id
         WHERE u.active AND ($2='' OR position(lower($2) in lower(u.account||' '||u.display_name))>0) ORDER BY u.account LIMIT 200`,
        [projectId, search.trim()],
      );
      return {
        users: rows.rows.map((user) => ({
          id: user.id,
          account: user.display_account || user.account,
          displayName: user.display_name,
          active: user.active,
          membership:
            user.row_version === null
              ? null
              : {
                  active: user.member_active ?? false,
                  rowVersion: user.row_version,
                },
        })),
      };
    });
  }

  async updateMember(
    actor: ActorContext,
    projectId: string,
    userId: string,
    raw: unknown,
  ): Promise<void> {
    const input = updateMemberInputSchema.parse(raw);
    await this.db.transaction(async (tx) => {
      await this.lockProject(tx, projectId);
      await requireProject(tx, actor, projectId, 'project.members.manage');
      const user = (
        await tx.query<{ active: boolean }>(
          'SELECT active FROM app.users WHERE id=$1 FOR SHARE',
          [userId],
        )
      ).rows[0];
      if (!user?.active)
        throw new DomainError(
          'PRECONDITIONS_MISSING',
          '只能添加或配置有效账号。',
          422,
        );
      const member = (
        await tx.query<{
          row_version: number;
          active: boolean;
          is_admin: boolean;
        }>(
          'SELECT row_version,active,is_admin FROM app.project_members WHERE project_id=$1 AND user_id=$2 FOR UPDATE',
          [projectId, userId],
        )
      ).rows[0];
      if (!member) {
        if (input.rowVersion !== 0) stale();
        await tx.query(
          'INSERT INTO app.project_members(project_id,user_id,is_admin,roles) VALUES($1,$2,$3,$4)',
          [projectId, userId, input.isAdmin, input.roles],
        );
      } else {
        // An explicitly removed relationship may be re-added, but its historical baseline is not reset.
        if (member.row_version !== input.rowVersion) stale();
        if (member.active && member.is_admin && !input.isAdmin)
          await this.ensureOtherAdmin(tx, projectId, userId);
        await tx.query(
          `UPDATE app.project_members SET is_admin=$3,roles=$4,active=true,row_version=row_version+1,
           updated_at=clock_timestamp() WHERE project_id=$1 AND user_id=$2`,
          [projectId, userId, input.isAdmin, input.roles],
        );
      }
      await audit(tx, actor, 'project.member-updated', userId, projectId, {
        isAdmin: input.isAdmin,
        roles: input.roles,
      });
    });
  }

  async removeMember(
    actor: ActorContext,
    projectId: string,
    userId: string,
    rowVersion: number,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockProject(tx, projectId);
      await requireProject(tx, actor, projectId, 'project.members.manage');
      const member = (
        await tx.query<{
          row_version: number;
          is_admin: boolean;
          user_active: boolean;
        }>(
          `SELECT m.row_version,m.is_admin,u.active user_active FROM app.project_members m JOIN app.users u ON u.id=m.user_id
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.active FOR UPDATE OF m`,
          [projectId, userId],
        )
      ).rows[0];
      if (!member)
        throw new DomainError('NOT_FOUND', '此项目成员已不存在。', 404);
      if (member.row_version !== rowVersion) stale();
      if (member.is_admin && member.user_active)
        await this.ensureOtherAdmin(tx, projectId, userId);
      await tx.query(
        `UPDATE app.project_members SET active=false,row_version=row_version+1,updated_at=clock_timestamp()
         WHERE project_id=$1 AND user_id=$2`,
        [projectId, userId],
      );
      await audit(tx, actor, 'project.member-removed', userId, projectId);
    });
  }

  private async projectDeletionPreviewInTransaction(
    tx: SqlExecutor,
    project: {
      id: string;
      name: string;
      rowVersion: number;
      createdBy: string;
    },
  ) {
    const otherMembers =
      (
        await tx.query<{ count: number }>(
          `SELECT count(*)::integer count
           FROM app.project_members m
           JOIN app.users u ON u.id=m.user_id
           WHERE m.project_id=$1 AND m.active AND u.active AND m.user_id<>$2`,
          [project.id, project.createdBy],
        )
      ).rows[0]?.count ?? 0;
    const tables = (
      await tx.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.columns
         WHERE table_schema='app' AND column_name='project_id'
         ORDER BY table_name`,
      )
    ).rows
      .map((row) => row.table_name)
      .filter(
        (table) =>
          /^[a-z_][a-z0-9_]*$/.test(table) && !projectSystemTables.has(table),
      );
    const categoryCounts = new Map<string, number>();
    for (const table of tables) {
      const count =
        (
          await tx.query<{ count: number }>(
            `SELECT count(*)::integer count FROM app."${table}" WHERE project_id=$1`,
            [project.id],
          )
        ).rows[0]?.count ?? 0;
      if (!count) continue;
      const category = projectDataCategory(table);
      categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + count);
    }
    const categories = [
      ...(otherMembers
        ? [{ key: 'members', label: '其他有效成员', count: otherMembers }]
        : []),
      ...[...categoryCounts.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'zh-CN'))
        .map(([label, count]) => ({
          key:
            label === '需求'
              ? 'requirements'
              : label === 'UI/API 资产'
                ? 'assets'
                : label === '项目知识'
                  ? 'knowledge'
                  : label === '测试计划'
                    ? 'plans'
                    : label === '定时任务'
                      ? 'schedules'
                      : label === '执行与报告'
                        ? 'runs'
                        : label === '缺陷与复测'
                          ? 'issues'
                          : label === '文件资源'
                            ? 'files'
                            : label === '接口与测试配置'
                              ? 'api-assets'
                              : 'other',
          label,
          count,
        })),
    ];
    const blockers = categories.map(
      (category) => `${category.label}仍有 ${category.count} 条`,
    );
    return {
      scopeDigest: createHash('sha256')
        .update(
          canonicalJson({
            projectId: project.id,
            rowVersion: project.rowVersion,
            categories,
          }),
        )
        .digest('hex'),
      project: {
        id: project.id,
        name: project.name,
        rowVersion: project.rowVersion,
      },
      categories,
      canDelete: blockers.length === 0,
      blockers,
    };
  }

  private async lockProject(tx: SqlExecutor, id: string): Promise<void> {
    if (
      !(
        await tx.query(
          'SELECT id FROM app.projects WHERE id=$1 AND active FOR UPDATE',
          [id],
        )
      ).rowCount
    ) {
      throw new DomainError('NOT_FOUND', '项目不存在。', 404);
    }
  }

  private async ensureOtherAdmin(
    tx: SqlExecutor,
    projectId: string,
    exceptUserId: string,
  ): Promise<void> {
    if (
      !(
        await tx.query(
          `SELECT m.user_id FROM app.project_members m JOIN app.users u ON u.id=m.user_id
       WHERE m.project_id=$1 AND m.user_id<>$2 AND m.active AND m.is_admin AND u.active FOR SHARE OF u`,
          [projectId, exceptUserId],
        )
      ).rowCount
    )
      throw new DomainError(
        'LAST_PROJECT_ADMIN',
        '请先指定另一名有效项目管理员。',
        409,
      );
  }
}
