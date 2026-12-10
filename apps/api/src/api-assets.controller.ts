import { Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { idSchema } from '../../../packages/contracts/src/base.js';
import { IdentityService } from '../../../packages/application/src/identity/service.js';
import { DomainError } from '../../../packages/application/src/errors.js';
import { BusinessToolRegistry } from '../../../packages/application/src/tool-registry/registry.js';
import { Database } from '../../../packages/persistence/src/database.js';
import { ApiAutomationService } from '../../../packages/application/src/assets/api-automation.js';
import { ApiCatalogService } from '../../../packages/application/src/api-catalog/service.js';
import { ApiSharedScriptService } from '../../../packages/application/src/api-execution/shared-scripts.js';

const commandEnvelope = z.looseObject({ op: z.string() });

@Controller('api/v1/projects/:projectId')
export class ApiAssetsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(BusinessToolRegistry) private readonly tools: BusinessToolRegistry,
    @Inject(Database) private readonly db: Database,
  ) {}

  @Get('api-catalog/nodes')
  async list(@Req() req: Request, @Res() res: Response) {
    const { includeArchived, ...query } = req.query;
    return this.dispatch(req, res, 'ath_api_catalog', {
      op: 'list',
      input: {
        ...query,
        ...(includeArchived === undefined
          ? {}
          : {
              includeArchived:
                z.enum(['true', 'false']).parse(includeArchived) === 'true',
            }),
      },
    });
  }

  @Get('api-catalog/nodes/:id')
  async get(@Req() req: Request, @Res() res: Response) {
    return this.dispatch(req, res, 'ath_api_catalog', {
      op: 'get',
      id: idSchema.parse(req.params.id),
      input: req.query,
    });
  }

  @Post('api-catalog')
  async catalogue(@Req() req: Request, @Res() res: Response) {
    return this.dispatch(
      req,
      res,
      'ath_api_catalog',
      commandEnvelope.parse(req.body),
    );
  }

  @Post('api-automation')
  async automation(@Req() req: Request, @Res() res: Response) {
    return this.dispatch(
      req,
      res,
      'ath_api_automation',
      commandEnvelope.parse(req.body),
    );
  }

  @Post('api-catalog/query')
  async catalogQuery(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    res.json(
      await new ApiCatalogService(this.db).page(actor, projectId, req.body),
    );
  }
  @Post('api-catalog/directory')
  async catalogDirectory(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    res.json(
      await new ApiCatalogService(this.db).directory(
        actor,
        projectId,
        req.body,
      ),
    );
  }
  @Post('api-automation/query')
  async automationQuery(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    res.json(
      await new ApiAutomationService(this.db).page(actor, projectId, req.body),
    );
  }
  @Post('api-automation/directory')
  async automationDirectory(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    res.json(
      await new ApiAutomationService(this.db).directory(
        actor,
        projectId,
        req.body,
      ),
    );
  }
  @Post('api-automation/case-context')
  async automationContext(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    res.json(
      await new ApiAutomationService(this.db).caseContext(
        actor,
        projectId,
        req.body,
      ),
    );
  }
  @Get('shared-scripts')
  async sharedScripts(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res.json(
      await new ApiSharedScriptService(this.db).list(actor, projectId, {
        includeArchived: req.query.includeArchived === 'true',
        ...(req.query.keyword ? { keyword: req.query.keyword } : {}),
        ...(req.query.afterScriptId
          ? { afterScriptId: idSchema.parse(req.query.afterScriptId) }
          : {}),
      }),
    );
  }
  @Get('shared-scripts/page')
  async sharedScriptPage(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res.json(
      await new ApiSharedScriptService(this.db).page(actor, projectId, {
        includeArchived: req.query.includeArchived === 'true',
        ...(req.query.keyword ? { keyword: req.query.keyword } : {}),
        ...(req.query.cursorTime !== undefined ||
        req.query.cursorId !== undefined
          ? {
              cursor: {
                scriptId: req.query.cursorId,
                updatedAt: req.query.cursorTime,
              },
            }
          : {}),
      }),
    );
  }
  @Get('shared-scripts/:id')
  async sharedScript(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res.json(
      await new ApiSharedScriptService(this.db).get(actor, projectId, {
        scriptId: idSchema.parse(req.params.id),
        ...(req.query.revisionId
          ? { revisionId: idSchema.parse(req.query.revisionId) }
          : {}),
      }),
    );
  }
  @Post('shared-scripts')
  async createSharedScript(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res
      .status(201)
      .json(
        await new ApiSharedScriptService(this.db).create(
          actor,
          projectId,
          req.body,
        ),
      );
  }
  @Post('shared-scripts/:id/revisions')
  async reviseSharedScript(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res.json(
      await new ApiSharedScriptService(this.db).revise(actor, projectId, {
        scriptId: idSchema.parse(req.params.id),
        ...req.body,
      }),
    );
  }
  @Get('shared-scripts/:id/impact')
  async sharedScriptImpact(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    return res.json(
      await new ApiSharedScriptService(this.db).impact(
        actor,
        projectId,
        idSchema.parse(req.params.id),
      ),
    );
  }
  @Post('shared-scripts/:id/:action')
  async sharedScriptLifecycle(@Req() req: Request, @Res() res: Response) {
    const { actor, projectId } = await this.web(req, res);
    const service = new ApiSharedScriptService(this.db);
    const scriptId = idSchema.parse(req.params.id);
    const action = z
      .enum(['archive', 'restore', 'delete'])
      .parse(req.params.action);
    if (action === 'archive')
      return res.json(
        await service.archive(actor, projectId, {
          scriptId,
          ...req.body,
        }),
      );
    if (action === 'restore')
      return res.json(
        await service.restore(actor, projectId, {
          scriptId,
          ...req.body,
        }),
      );
    return res.json(
      await service.remove(actor, projectId, {
        scriptId,
        ...req.body,
      }),
    );
  }
  private async web(req: Request, res: Response) {
    if (req.header('authorization'))
      throw new DomainError('FORBIDDEN', '个人Key请使用官方MCP。', 403);
    const session = req.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('ath_session='))
      ?.slice('ath_session='.length);
    const actor = await this.identity.authenticate(
      session,
      undefined,
      String(res.locals.requestId),
    );
    const projectId = idSchema.parse(req.params.projectId);
    if (actor.entrypoint !== 'web')
      throw new DomainError('FORBIDDEN', '请使用当前项目的网页会话。', 403);
    return { actor, projectId };
  }
  private async dispatch(
    req: Request,
    res: Response,
    tool: 'ath_api_catalog' | 'ath_api_automation',
    body: Record<string, unknown>,
  ) {
    const { actor, projectId } = await this.web(req, res);
    if (body.projectId !== undefined && body.projectId !== projectId)
      throw new DomainError('FORBIDDEN', '请使用当前项目的网页会话。', 403);
    const call = await this.tools.prepare(actor, tool, { ...body, projectId });
    if (call.confirmation)
      throw new DomainError(
        'PRECONDITIONS_MISSING',
        '请先确认本次操作范围。',
        412,
      );
    return res.status(200).json(await call.execute());
  }
}
