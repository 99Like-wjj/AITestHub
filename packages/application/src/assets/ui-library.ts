import type { ActorContext } from '../../../contracts/src/identity.js';
import {
  uiLibraryPageQuerySchema,
  uiLibraryContextSchema,
  uiLibraryScopeSchema,
  uiLibraryDirectoryQuerySchema,
  uiLibraryDirectorySchema,
} from '../../../contracts/src/ui-library.js';
import type { Database } from '../../../persistence/src/database.js';
import { requireProject } from '../access/policy.js';
import { assetSelect, assetDto, type AssetRow } from './repository.js';
import { assetModuleProjection } from './directory.js';
import {
  caseSuggestionsJoin,
  caseStageExpression,
  type CaseReviewRow,
} from './case-review.js';

export class UiLibraryService {
  constructor(readonly db: Database) {}
  async page(actor: ActorContext, projectId: string, raw: unknown) {
    const q = uiLibraryPageQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const sort =
        q.requirementId || q.requirementVersionId
          ? 'scene_created,scene_id,created_at,id'
          : 'created_at,id';
      const { rows } = await tx.query<
        AssetRow & {
          total: number;
          effective_page: number;
          scene_title: string;
          requirement_title: string;
          scene_matches: number;
          stage: CaseReviewRow['stage'];
        }
      >(
        `WITH matching AS MATERIALIZED (
        SELECT a.id,a.created_at,a.parent_id scene_id,scene.created_at scene_created,sr.content->>'title' scene_title,
         req.title requirement_title,st.stage,count(*) OVER(PARTITION BY a.parent_id)::integer scene_matches
        FROM app.test_assets a
        JOIN app.asset_revisions ar ON ar.id=a.current_revision_id
        JOIN app.test_assets scene ON scene.project_id=a.project_id AND scene.id=a.parent_id
        JOIN app.asset_revisions sr ON sr.id=scene.current_revision_id
        JOIN app.requirement_versions v ON v.project_id=a.project_id AND v.id=a.requirement_version_id
        JOIN app.requirements req ON req.project_id=v.project_id AND req.id=v.requirement_id
        LEFT JOIN app.asset_directories directory ON directory.project_id=a.project_id AND directory.kind=a.kind AND directory.requirement_version_id=a.requirement_version_id
        ${caseSuggestionsJoin} CROSS JOIN LATERAL(SELECT ${caseStageExpression} AS stage) st
        WHERE a.project_id=$1 AND a.kind='UI' AND a.target_type='case' AND a.removed_at IS NULL
          AND ($2 OR req.archived_at IS NULL) AND ($3::uuid IS NULL OR req.id=$3) AND ($4::uuid IS NULL OR a.requirement_version_id=$4)
          AND ($5::uuid IS NULL OR a.parent_id=$5) AND ($6::uuid IS NULL OR (${assetModuleProjection})->>'id'=$6::text)
          AND ($7='all' OR ($7='unapproved' AND st.stage<>'approved') OR st.stage=CASE WHEN $7='aiOptimized' THEN 'waitingHuman' ELSE $7 END)
          AND ($8='' OR position(lower($8) IN lower(concat_ws(' ',app.business_code(a.id), ar.content->>'title',ar.content->>'testPoint',
              sr.content->>'title',app.business_code(scene.id),req.title,req.business_number,app.business_code(req.id),
              (${assetModuleProjection})->>'title',app.business_code(((${assetModuleProjection})->>'id')::uuid))))>0)
        ), summary AS (SELECT count(*)::integer total,least($9::int,greatest(1,ceil(count(*)::numeric/$10::int)::integer)) effective_page FROM matching),
        slice AS (SELECT *,row_number() OVER (ORDER BY ${sort}) ordinal FROM matching ORDER BY ${sort}
          LIMIT $10::int OFFSET (SELECT (effective_page-1)::bigint*$10::int FROM summary))
        SELECT summary.total,summary.effective_page,slice.scene_title,slice.requirement_title,slice.stage,slice.scene_matches,asset.*
        FROM summary LEFT JOIN slice ON true LEFT JOIN LATERAL (${assetSelect} WHERE a.project_id=$1 AND a.id=slice.id) asset ON true ORDER BY slice.ordinal`,
        [
          projectId,
          q.includeArchivedRequirements,
          q.requirementId ?? null,
          q.requirementVersionId ?? null,
          q.sceneId ?? null,
          q.moduleId ?? null,
          q.review,
          q.search,
          q.page,
          q.pageSize,
        ],
      );
      return {
        page: rows[0]!.effective_page,
        total: rows[0]!.total,
        items: rows.flatMap((row) =>
          row.id
            ? [
                {
                  asset: assetDto(row),
                  sceneTitle: row.scene_title,
                  requirementTitle: row.requirement_title,
                  sceneMatches: row.scene_matches,
                  stage: row.stage,
                },
              ]
            : [],
        ),
      };
    });
  }
  async directory(actor: ActorContext, projectId: string, raw: unknown) {
    const q = uiLibraryDirectoryQuerySchema.parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      if (!q.requirements.length && !q.scenes.length && !q.search)
        return { entries: [] };
      const { rows } = await tx.query<{
        id: string;
        requirement_id: string;
        requirement_version_id: string;
        parent_id: string | null;
        target_type: 'scenario' | 'case';
        title: string;
        module: unknown;
        case_count: number;
        module_case_count: number;
      }>(
        `WITH nodes AS MATERIALIZED (
          SELECT a.id,v.requirement_id,a.requirement_version_id,a.parent_id,a.target_type,a.created_at,r.content->>'title' title,
          CASE WHEN $6<>'' THEN concat_ws(' ',req.title,req.business_number,app.business_code(req.id),app.business_code(a.id)) END labels,
          CASE WHEN a.target_type='scenario' THEN ${assetModuleProjection} END AS module
          FROM app.test_assets a JOIN app.asset_revisions r ON r.id=a.current_revision_id
          JOIN app.requirement_versions v ON v.project_id=a.project_id AND v.id=a.requirement_version_id
          JOIN app.requirements req ON req.project_id=v.project_id AND req.id=v.requirement_id
          LEFT JOIN app.asset_directories directory ON directory.project_id=a.project_id AND directory.kind=a.kind AND directory.requirement_version_id=a.requirement_version_id
          WHERE a.project_id=$1 AND a.kind='UI' AND a.target_type IN ('scenario','case') AND a.removed_at IS NULL
          AND ($2 OR req.archived_at IS NULL)
          AND ($3::uuid IS NULL OR a.requirement_version_id=$3 OR req.id IS DISTINCT FROM
            (SELECT pv.requirement_id FROM app.requirement_versions pv WHERE pv.project_id=$1 AND pv.id=$3))
          AND ($6<>'' OR req.id=ANY($4::uuid[]) OR a.id=ANY($5::uuid[]) OR a.parent_id=ANY($5::uuid[]))
        ), parents AS (
          SELECT parent_id,count(*)::int case_count FROM nodes WHERE target_type='case' GROUP BY parent_id
        ), counted AS (
          SELECT n.*,coalesce(p.case_count,0) AS case_count,
            coalesce(sum(p.case_count) OVER (PARTITION BY n.requirement_id,n.module->>'id'),0)::int module_case_count
          FROM nodes n LEFT JOIN parents p ON p.parent_id=n.id
        ), hits AS (
          SELECT id FROM counted WHERE target_type='scenario' AND $6<>'' AND
            position(lower($6) IN lower(concat_ws(' ',labels,title,module->>'title',app.business_code((module->>'id')::uuid))))>0
        ), leaves AS (
          SELECT id,parent_id FROM nodes WHERE target_type='case' AND
            (($6='' AND parent_id=ANY($5::uuid[])) OR parent_id IN (SELECT id FROM hits) OR
             ($6<>'' AND position(lower($6) IN lower(concat_ws(' ',title,labels)))>0))
        )
        SELECT n.* FROM counted n
        WHERE n.id IN(SELECT id FROM leaves) OR (n.target_type='scenario' AND
          (($6='' AND (n.requirement_id=ANY($4::uuid[]) OR n.id=ANY($5::uuid[])))
          OR n.id IN(SELECT parent_id FROM leaves) OR n.id IN (SELECT id FROM hits)))
        ORDER BY n.created_at,n.id`,
        [
          projectId,
          q.includeArchivedRequirements,
          q.requirementVersionId ?? null,
          q.requirements,
          q.scenes,
          q.search,
        ],
      );
      return uiLibraryDirectorySchema.parse({
        entries: rows.map((r) => ({
          id: r.id,
          requirementId: r.requirement_id,
          requirementVersionId: r.requirement_version_id,
          parentId: r.parent_id,
          targetType: r.target_type,
          title: r.title,
          caseCount: r.case_count,
          moduleCaseCount: r.module_case_count,
          ...(r.module ? { module: r.module } : {}),
        })),
      });
    });
  }
  async context(actor: ActorContext, projectId: string, raw: unknown) {
    const q = uiLibraryScopeSchema.required({ requirementId: true }).parse(raw);
    return this.db.transaction(async (tx) => {
      await requireProject(tx, actor, projectId, 'project.read');
      const scope = `a.project_id=$1 AND a.kind='UI' AND a.removed_at IS NULL AND req.id=$2 AND ($3::uuid IS NULL OR v.id=$3) AND ($4 OR req.archived_at IS NULL)`;
      const joins = ` JOIN app.requirement_versions v ON a.requirement_version_id=v.id AND a.project_id=v.project_id JOIN app.requirements req ON v.requirement_id=req.id AND req.project_id=v.project_id `;
      const args = [
        projectId,
        q.requirementId,
        q.requirementVersionId ?? null,
        q.includeArchivedRequirements,
      ];
      const scenes = await tx.query<AssetRow>(
        `${assetSelect} ${joins} WHERE ${scope} AND a.target_type='scenario' ORDER BY a.created_at,a.id`,
        args,
      );
      const versions = await tx.query<{ id: string; version_no: number }>(
        `SELECT DISTINCT basis.id,basis.version_no FROM app.test_assets a ${joins}
        JOIN app.asset_revisions ar ON ar.id=a.current_revision_id
        JOIN app.requirement_versions basis ON basis.project_id=a.project_id AND basis.id=coalesce(ar.basis_requirement_version_id,a.requirement_version_id)
        WHERE ${scope} AND a.target_type='case' AND req.material_lock_version_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM app.requirement_versions newer WHERE newer.requirement_id=basis.requirement_id AND newer.version_no>basis.version_no)
        ORDER BY basis.version_no`,
        args,
      );
      return uiLibraryContextSchema.parse({
        scenarios: scenes.rows.map(assetDto),
        basisVersions: versions.rows.map((r) => ({
          id: r.id,
          versionNo: r.version_no,
        })),
      });
    });
  }
}
