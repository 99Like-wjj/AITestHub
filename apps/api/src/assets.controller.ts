import { UiLibraryService } from '../../../packages/application/src/assets/ui-library.js';
import {
  assetListQuerySchema,
  assetNavigationQuerySchema,
} from '../../../packages/contracts/src/assets.js';
import { booleanQueryValue } from './query-values.js';
import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  idSchema,
  kindSchema,
  commandIdSchema,
} from '../../../packages/contracts/src/base.js';
import { AssetService } from '../../../packages/application/src/assets/service.js';
import { AssetDirectoryService } from '../../../packages/application/src/assets/directory.js';
import { CoverageCheckpointService } from '../../../packages/application/src/assets/coverage-checkpoints.js';
import { readCaseSupplementOrigin } from '../../../packages/application/src/assets/supplement-origin.js';
import { ReviewService } from '../../../packages/application/src/assets/reviews.js';
import { IdentityService } from '../../../packages/application/src/identity/service.js';
import { DomainError } from '../../../packages/application/src/errors.js';

@Controller('api/v1/projects/:projectId/assets')
export class AssetsController {
  constructor(
    @Inject(AssetService) readonly assets: AssetService,
    @Inject(ReviewService) readonly reviews: ReviewService,
    @Inject(IdentityService) readonly identity: IdentityService,
  ) {}
  @All(['', '{*assetPath}'])
  async handle(@Req() req: Request, @Res() res: Response) {
    const projectId = idSchema.parse(req.params.projectId);
    const prefix = `/api/v1/projects/${projectId}/assets`;
    const path = req.path
      .slice(prefix.length)
      .replace(/^\//, '')
      .replace(/\/$/, '');
    const session = req.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('ath_session='))
      ?.slice('ath_session='.length);
    const authorization = req.header('authorization');
    if (
      authorization !== undefined &&
      (!authorization.startsWith('Bearer ') || authorization.length > 512)
    )
      throw new DomainError('UNAUTHENTICATED', '认证格式无效。', 401);
    const actor = await this.identity.authenticate(
      session,
      authorization?.slice(7),
      String(res.locals.requestId),
    );
    if (actor.entrypoint !== 'web')
      throw new DomainError('FORBIDDEN', '个人Key请使用官方MCP。', 403);
    if (path === 'ui-library/directory' && req.method === 'POST') {
      return res.json(
        await new UiLibraryService(this.assets.db).directory(
          actor,
          projectId,
          req.body,
        ),
      );
    }
    if (
      (path === 'ui-library/page' || path === 'ui-library/context') &&
      req.method === 'GET'
    ) {
      const library = new UiLibraryService(this.assets.db);
      const query = {
        ...req.query,
        includeArchivedRequirements: booleanQueryValue(false).parse(
          req.query.includeArchivedRequirements,
        ),
      };
      return res.json(
        await (path === 'ui-library/page'
          ? library.page(actor, projectId, query)
          : library.context(actor, projectId, query)),
      );
    }
    const directory = new AssetDirectoryService(this.assets.db);
    if (path === 'directory' && req.method === 'GET')
      return res.json(await directory.read(actor, projectId, req.query));
    if (path === 'directory-preview' && req.method === 'POST')
      return res.json(await directory.preview(actor, projectId, req.body));
    if (path === 'directory' && req.method === 'POST')
      return res.json(await directory.commit(actor, projectId, req.body));
    if (path === 'coverage-checkpoints' && req.method === 'GET')
      return res.json(
        await new CoverageCheckpointService(this.assets.db).list(
          actor,
          projectId,
          req.query,
        ),
      );
    if (path === 'coverage-checkpoints' && req.method === 'POST')
      return res.json(
        await new CoverageCheckpointService(this.assets.db).save(
          actor,
          projectId,
          req.body,
        ),
      );
    const coverageReceipt = /^coverage-checkpoints\/receipts\/([^/]+)$/.exec(
      path,
    );
    if (coverageReceipt?.[1] && req.method === 'GET')
      return res.json(
        await new CoverageCheckpointService(this.assets.db).receipt(
          actor,
          projectId,
          commandIdSchema.parse(decodeURIComponent(coverageReceipt[1])),
        ),
      );
    if ((path === '' || path === 'workbench') && req.method === 'GET')
      return res.json(
        await this.assets.list(
          actor,
          projectId,
          assetListQuerySchema.parse({
            ...req.query,
            includeRemoved: booleanQueryValue(false).parse(
              req.query.includeRemoved,
            ),
            includeArchivedRequirements: booleanQueryValue(true).parse(
              req.query.includeArchivedRequirements,
            ),
          }),
          path === 'workbench',
        ),
      );
    if (path === 'navigation' && req.method === 'GET') {
      const query = assetNavigationQuerySchema
        .extend({
          includeArchivedRequirements: booleanQueryValue(true),
        })
        .parse(req.query);
      return res.json(
        await this.assets.navigation(
          actor,
          projectId,
          query.kind,
          query.includeArchivedRequirements,
        ),
      );
    }
    const receipt = /^receipts\/([^/]+)$/.exec(path);
    if (receipt?.[1] && req.method === 'GET')
      return res.json(
        await this.assets.operationStatus(
          actor,
          projectId,
          commandIdSchema.parse(decodeURIComponent(receipt[1])),
          req.query.operation,
        ),
      );
    if (path === 'scenarios' && req.method === 'POST')
      return res
        .status(201)
        .json(await this.assets.createScenario(actor, projectId, req.body));
    if (path === 'scoped-scenes' && req.method === 'POST')
      return res
        .status(201)
        .json(await this.assets.createScopedScene(actor, projectId, req.body));
    const scopedScene = /^([^/]+)\/scoped-scene$/.exec(path)?.[1];
    if (scopedScene && req.method === 'GET')
      return res.json(
        await this.assets.scopedSceneRemovalPreview(
          actor,
          projectId,
          idSchema.parse(scopedScene),
        ),
      );
    if (scopedScene && req.method === 'DELETE')
      return res.json(
        await this.assets.removeScopedScene(
          actor,
          projectId,
          idSchema.parse(scopedScene),
          req.body,
        ),
      );
    if (path === 'scoped-cases' && req.method === 'POST')
      return res
        .status(201)
        .json(await this.assets.createScopedCase(actor, projectId, req.body));
    if (path === 'ui-import-previews' && req.method === 'POST')
      return res.json(
        await this.assets.previewUiCaseImport(actor, projectId, req.body),
      );
    if (path === 'ui-imports' && req.method === 'POST')
      return res.json(
        await this.assets.importUiCases(actor, projectId, req.body),
      );
    const importReceipt = /^ui-imports\/receipts\/([^/]+)$/.exec(path)?.[1];
    if (importReceipt && req.method === 'GET')
      return res.json(
        await this.assets.uiCaseImportReceipt(
          actor,
          projectId,
          commandIdSchema.parse(decodeURIComponent(importReceipt)),
        ),
      );
    if (path === 'submissions' && req.method === 'POST')
      return res.json(await this.assets.submit(actor, projectId, req.body));
    if (path === 'remaining-approval-preview' && req.method === 'POST')
      return res.json(
        await this.reviews.previewRemaining(actor, projectId, req.body),
      );
    if (path === 'approval-previews' && req.method === 'POST')
      return res.json(await this.reviews.preview(actor, projectId, req.body));
    const approvalReceipt = /^approval-receipts\/([^/]+)$/.exec(path);
    if (approvalReceipt?.[1] && req.method === 'GET') {
      const result = await this.reviews.operations.get(actor, {
        operation: 'reviews.approve',
        key: commandIdSchema.parse(decodeURIComponent(approvalReceipt[1])),
      });
      if (result.command.projectId !== projectId)
        throw new DomainError('NOT_FOUND', '此范围内没有该批准回执。', 404);
      return res.json({
        status: result.command.status,
        response: result.command.response ?? null,
      });
    }
    if (path === 'approve' && req.method === 'POST')
      return res.json(await this.reviews.commit(actor, projectId, req.body));
    if (path === 'ui-case-review-stages' && req.method === 'GET') {
      const requirementId = idSchema.optional().parse(req.query.requirementId);
      const requirementVersionId = idSchema
        .optional()
        .parse(req.query.requirementVersionId);
      if (requirementId && !requirementVersionId)
        return res.json(
          await this.reviews.caseStages(actor, projectId, { requirementId }),
        );
      if (requirementVersionId && !requirementId)
        return res.json(
          await this.reviews.caseStages(actor, projectId, {
            requirementVersionId,
          }),
        );
      throw new DomainError('VALIDATION_ERROR', '请选择需求或资料快照。', 400);
    }
    const reopenCase = /^([^/]+)\/case-review\/reopen$/.exec(path)?.[1];
    if (reopenCase && req.method === 'POST')
      return res.json(
        await this.reviews.reopenCase(
          actor,
          projectId,
          idSchema.parse(reopenCase),
          req.body,
        ),
      );
    const caseReview = /^([^/]+)\/case-review$/.exec(path)?.[1];
    if (caseReview && req.method === 'POST')
      return res.json(
        await this.reviews.saveCaseSuggestion(
          actor,
          projectId,
          idSchema.parse(caseReview),
          req.body,
        ),
      );
    if (caseReview && req.method === 'GET')
      return res.json(
        await this.reviews.caseDetail(
          actor,
          projectId,
          idSchema.parse(caseReview),
        ),
      );
    const origin = /^([^/]+)\/supplement-origin$/.exec(path);
    if (origin?.[1] && req.method === 'GET')
      return res.json(
        await readCaseSupplementOrigin(
          this.assets.db,
          actor,
          projectId,
          idSchema.parse(origin[1]),
        ),
      );
    const target =
      /^([^/]+)(?:\/(opinions|optimization-notes|latest-approved)(?:\/([^/]+))?)?$/.exec(
        path,
      );
    const targetId = idSchema.safeParse(target?.[1]);
    if (target && targetId.success) {
      const id = targetId.data;
      if (!target[2]) {
        if (req.method === 'GET')
          return res.json(await this.assets.detail(actor, projectId, id));
        if (req.method === 'PUT')
          return res.json(
            await this.assets.revise(actor, projectId, id, req.body),
          );
        if (req.method === 'DELETE')
          return res.json(
            await this.assets.explicitRemove(actor, projectId, id, req.body),
          );
      }
      if (target[2] === 'opinions') {
        if (target[3] && req.method === 'DELETE')
          return res.json(
            await this.reviews.removeOpinion(
              actor,
              projectId,
              id,
              idSchema.parse(target[3]),
              req.body,
            ),
          );
        if (!target[3] && req.method === 'GET')
          return res.json(
            await this.reviews.opinions(
              actor,
              projectId,
              id,
              req.query.revisionId === undefined
                ? undefined
                : idSchema.parse(req.query.revisionId),
            ),
          );
        if (!target[3] && req.method === 'POST')
          return res
            .status(201)
            .json(
              await this.reviews.addOpinion(actor, projectId, id, req.body),
            );
      }
      if (target[2] === 'optimization-notes' && req.method === 'POST')
        return res.json(
          await this.reviews.optimizationNotes(actor, projectId, id, req.body),
        );
      if (target[2] === 'latest-approved' && req.method === 'GET')
        return res.json(
          await this.reviews.latestApproved(
            actor,
            projectId,
            id,
            kindSchema.parse(req.query.kind),
          ),
        );
    }
    throw new DomainError('NOT_FOUND', '没有此资产接口。', 404);
  }
}
