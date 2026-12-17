import { z } from 'zod';
import { DomainError } from '../../../packages/application/src/errors.js';
import type { aiToolEventPayloadSchema } from '../../../packages/contracts/src/conversations.js';
import { businessActionName } from '../../../packages/application/src/tool-registry/registry.js';
import type { ModelBusinessAction } from './business-tools.js';

type Failure = NonNullable<z.infer<typeof aiToolEventPayloadSchema>['failure']>;
interface ProposedCall {
  name: string;
  id?: string | undefined;
  args: Record<string, unknown>;
}
export interface DispatchItem {
  id: string;
  name: string;
  display: { name: string; operation?: string };
  failure?: Failure;
}
const readOnlyHelpers = new Set([
  'ath_projects_list',
  'ath_tool_discovery',
  'ath_skill_rules_read',
  'ath_document_read',
  'ath_semantic_search',
]);
function independent(name: string, action?: ModelBusinessAction) {
  // Some reads mint previews, trigger auxiliary work or return generated files.
  if (!action) return readOnlyHelpers.has(name);
  return (
    action.access === 'read' &&
    /^(?:list(?:-[a-z-]+)?|get(?:-[a-z-]+)?|spaces|tree|search|history|status|receipt|opinions|candidates|page-[a-z-]+)$/.test(
      action.op,
    )
  );
}
export function planToolDispatch(
  calls: readonly ProposedCall[],
  enabled: ReadonlySet<string>,
  actions: ReadonlyMap<string, ModelBusinessAction>,
  incompatible: (name: string) => boolean,
  validHelper: (call: ProposedCall) => boolean,
  noTools: boolean,
): DispatchItem[] {
  const ids = new Set<string>();
  const result = calls.map((call): DispatchItem => {
    if (!call.id || ids.has(call.id))
      throw new DomainError(
        'INVALID_MODEL_OUTPUT',
        '工具请求缺少唯一编号，无法核对回执，未执行本批操作。',
        422,
      );
    ids.add(call.id);
    const action = actions.get(call.name);
    const alias =
      !action &&
      typeof call.args.op === 'string' &&
      /^[a-z][a-z0-9-]{0,63}$/.test(call.args.op)
        ? businessActionName(call.name, call.args.op)
        : undefined;
    const display = action
      ? { name: action.tool, operation: action.op }
      : { name: enabled.has(call.name) ? call.name : 'unavailable_tool' };
    const item: DispatchItem = { id: call.id, name: call.name, display };
    if (noTools || !enabled.has(call.name)) {
      if (!noTools && alias && actions.has(alias) && enabled.has(alias)) {
        // Do not silently rewrite a proposed call to a different executable.
        item.name = alias;
        const canonical = actions.get(alias)!;
        item.display = { name: canonical.tool, operation: canonical.op };
        item.failure = {
          code: 'INVALID_MODEL_OUTPUT',
          reason: 'toolNotDispatched',
        };
      } else item.failure = { code: 'FORBIDDEN', reason: 'toolUnavailable' };
    } else if (incompatible(call.name)) {
      item.failure = {
        code: 'INVALID_MODEL_OUTPUT',
        reason: 'toolDefinitionUnavailable',
      };
    } else if (
      action
        ? call.args.op !== action.op || !action.accepts(call.args)
        : !validHelper(call)
    ) {
      const apiList =
        call.name === 'ath_assets__list' &&
        z.object({ kind: z.literal('API') }).safeParse(call.args.input).success;
      item.failure = {
        code: 'VALIDATION_ERROR',
        reason: apiList ? 'useApiAutomation' : 'invalidToolArguments',
      };
    }
    return item;
  });
  // A missing/invalid sibling cannot force a dependent mutation. Valid business
  // calls, including unadvertised ones, always run through their original handler.
  if (result.some((item) => item.failure)) {
    for (const item of result)
      if (!item.failure && !independent(item.name, actions.get(item.name)))
        item.failure = {
          code: 'PRECONDITIONS_MISSING',
          reason: 'toolDependencyUnresolved',
        };
  }
  return result;
}

export function rejectionFeedback(item: DispatchItem) {
  const reason = item.failure?.reason;
  switch (reason) {
    case 'useApiAutomation':
      return 'Use ath_api_automation__list for API cases. ath_assets__list accepts UI only.';
    case 'toolDependencyUnresolved':
      return 'A related operation was not accepted. Resolve prerequisites before proposing this action separately.';
    case 'invalidToolArguments':
      return 'Correct the arguments against the exact input schema for this operation.';
    case 'toolNotDispatched':
      return 'Request the exact eligible function definition before using it.';
    case 'toolDefinitionUnavailable':
      return 'This tool definition cannot be represented. Use another authorized operation.';
    default:
      return 'This operation is unavailable in this task. Only use currently authorized tools.';
  }
}
