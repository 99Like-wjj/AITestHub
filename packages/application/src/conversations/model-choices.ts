import { modelSelectionV2Schema } from '../../../contracts/src/model-configuration-v2.js';
import type { ActorContext } from '../../../contracts/src/identity.js';
import { workspaceDraftKeySchema } from '../../../contracts/src/workspace-draft-key.js';
import {
  workspaceModelSelectionChangeSchema,
  type WorkspaceModelSelectionState,
} from '../../../contracts/src/workspace-model-selection.js';
import type {
  Database,
  SqlExecutor,
} from '../../../persistence/src/database.js';
import type { ConfigurationService } from '../configuration/service.js';
import { OperationService } from '../operations/service.js';
import { conversationRow, personalActor } from './common.js';
import { DomainError } from '../errors.js';

async function authorizeScope(
  tx: SqlExecutor,
  actor: ActorContext,
  key: string,
  write = false,
) {
  if (key.startsWith('new:')) {
    await personalActor(tx, actor);
    return;
  }
  const row = await conversationRow(tx, actor, key);
  if (write && row.archived_at)
    throw new DomainError(
      'PRECONDITIONS_MISSING',
      '归档会话恢复后才能调整模型。',
      422,
    );
}

async function lockPreferences(tx: SqlExecutor, ownerId: string) {
  await tx.query(
    'INSERT INTO app.user_workspace_preferences(user_id) VALUES($1) ON CONFLICT DO NOTHING',
    [ownerId],
  );
  await tx.query(
    'SELECT user_id FROM app.user_workspace_preferences WHERE user_id=$1 FOR UPDATE',
    [ownerId],
  );
}

/** Called inside the new conversation's original idempotent creation transaction. */
export async function bindInitialModelChoice(
  tx: SqlExecutor,
  ownerId: string,
  conversationId: string,
  newDraftKey?: string,
) {
  await lockPreferences(tx, ownerId);
  await tx.query(
    `INSERT INTO app.workspace_model_choices(owner_id,scope_key,conversation_id,selection)
     SELECT $1::uuid,$2::uuid::text,$2::uuid,chosen FROM (
       SELECT COALESCE(s.selection,p.model_selection) AS chosen
       FROM app.user_workspace_preferences p
       LEFT JOIN app.workspace_model_choices s ON s.owner_id=p.user_id AND s.scope_key=$3
       WHERE p.user_id=$1
     ) choices WHERE chosen IS NOT NULL`,
    [ownerId, conversationId, newDraftKey ?? null],
  );
  if (newDraftKey)
    await tx.query(
      'DELETE FROM app.workspace_model_choices WHERE owner_id=$1 AND scope_key=$2',
      [ownerId, newDraftKey],
    );
}

export class WorkspaceModelChoiceService {
  private readonly operations: OperationService;
  constructor(
    readonly db: Database,
    readonly configuration: ConfigurationService,
  ) {
    this.operations = new OperationService(db);
  }

  read(
    actor: ActorContext,
    rawKey: unknown,
  ): Promise<WorkspaceModelSelectionState> {
    const key = workspaceDraftKeySchema.parse(rawKey);
    return this.db.transaction(async (tx) => {
      await authorizeScope(tx, actor, key);
      const pref = (
        await tx.query<{
          model_selection: unknown;
          model_version: number;
          selection: unknown;
        }>(
          `SELECT p.model_selection,p.model_version,s.selection
         FROM app.user_workspace_preferences p
         LEFT JOIN app.workspace_model_choices s ON s.owner_id=p.user_id AND s.scope_key=$2
         WHERE p.user_id=$1`,
          [actor.userId, key],
        )
      ).rows[0];
      const version = pref?.model_version ?? 0;
      if (pref?.selection != null)
        return {
          source: 'scope',
          selection: modelSelectionV2Schema.parse(pref.selection),
          version,
        };
      if (!key.startsWith('new:')) {
        const history = (
          await tx.query<{ selection: unknown }>(
            `SELECT CASE WHEN m.model_snapshot->>'schemaVersion'='ath.model-snapshot.v2'
             THEN jsonb_build_object('modelServiceId',m.model_snapshot->'modelServiceId',
                  'modelEntryId',m.model_snapshot->'modelEntryId','serviceRevision',m.model_snapshot->'serviceRevision',
                  'effort',m.model_snapshot->'effort') END AS selection
           FROM app.ai_messages m JOIN app.ai_tasks t ON t.user_message_id=m.id
           WHERE m.conversation_id=$1 AND m.role='user' AND m.deleted_at IS NULL
             AND t.owner_id=$2 AND t.execution_policy='interactive'
           ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
            [key, actor.userId],
          )
        ).rows[0];
        if (history) {
          const selection = modelSelectionV2Schema.safeParse(history.selection);
          return selection.success
            ? { source: 'history', selection: selection.data, version }
            : { source: 'unresolvedHistory', selection: null, version };
        }
      }
      if (pref?.model_selection != null)
        return {
          source: 'account',
          selection: modelSelectionV2Schema.parse(pref.model_selection),
          version,
        };
      return { source: 'none', selection: null, version };
    });
  }

  save(
    actor: ActorContext,
    rawKey: unknown,
    raw: unknown,
  ): Promise<WorkspaceModelSelectionState> {
    const key = workspaceDraftKeySchema.parse(rawKey);
    const input = workspaceModelSelectionChangeSchema.parse(raw);
    return this.operations.execute(
      actor,
      'workspace.model-selection',
      input.commandId,
      { key, input },
      (tx) => authorizeScope(tx, actor, key, true),
      async (tx) => {
        await lockPreferences(tx, actor.userId);
        let effort = input.effort;
        if (effort === undefined) {
          const remembered = (
            await tx.query<{ effort: string | null }>(
              'SELECT effort FROM app.workspace_model_efforts WHERE owner_id=$1 AND model_service_id=$2 AND model_entry_id=$3',
              [actor.userId, input.modelServiceId, input.modelEntryId],
            )
          ).rows[0];
          effort = remembered?.effort ?? null;
        }
        const selection = {
          modelServiceId: input.modelServiceId,
          modelEntryId: input.modelEntryId,
          serviceRevision: input.serviceRevision,
          effort,
        };
        try {
          await this.configuration.v2.resolveInTransaction(
            tx,
            actor,
            selection,
          );
        } catch (error: unknown) {
          if (
            input.effort === undefined &&
            error instanceof DomainError &&
            error.details?.modelEffortUnavailable === true
          )
            throw new DomainError(
              error.code,
              '此模型上次记住的思考强度已不可用，请重选档位或使用默认。',
              error.status,
              { workspaceModelEffortUnavailable: true },
            );
          throw error;
        }
        const account = (
          await tx.query<{ model_version: number }>(
            'UPDATE app.user_workspace_preferences SET model_selection=$2,model_version=model_version+1 WHERE user_id=$1 RETURNING model_version',
            [actor.userId, selection],
          )
        ).rows[0]!;
        await tx.query(
          `INSERT INTO app.workspace_model_choices(owner_id,scope_key,conversation_id,selection) VALUES($1,$2,$3,$4)
           ON CONFLICT(owner_id,scope_key) DO UPDATE SET selection=EXCLUDED.selection`,
          [actor.userId, key, key.startsWith('new:') ? null : key, selection],
        );
        if (input.effort !== undefined)
          await tx.query(
            `INSERT INTO app.workspace_model_efforts(owner_id,model_service_id,model_entry_id,effort) VALUES($1,$2,$3,$4)
             ON CONFLICT(owner_id,model_service_id,model_entry_id) DO UPDATE SET effort=EXCLUDED.effort`,
            [
              actor.userId,
              input.modelServiceId,
              input.modelEntryId,
              input.effort,
            ],
          );
        return {
          selection,
          version: account.model_version,
          source: 'scope' as const,
        };
      },
    );
  }
}
