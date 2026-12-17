import type { ModelToolLimits } from '../../../packages/model-adapters/src/index.js';
import { randomUUID } from 'node:crypto';
import type { BindToolsInput } from '@langchain/core/language_models/chat_models';
import { tool } from 'langchain';
import { z } from 'zod';
import { SHARED_SKILL_RULE_TOOL_NAME } from '../../../packages/application/src/shared-skill-rules/index.js';
import { modelTools } from './adapter-model.js';
import type { AiHostEvent } from './host.js';
import type { ModelBusinessAction } from './business-tools.js';
import { AI_PROGRESS_TOOL_NAME } from './progress-tool.js';

export const AI_TOOL_DISCOVERY_NAME = 'ath_tool_discovery';

const coreTools = [
  AI_TOOL_DISCOVERY_NAME,
  AI_PROGRESS_TOOL_NAME,
  'ath_projects_list',
  'ath_task_context',
];

// Cap the schemas supplied together, independently of each provider's token budget.
export const ordinaryToolSchemaBytes = 48 * 1024;
export const largeToolSchemaBytes = 128 * 1024;

const catalogPageSize = 40;

const defaultTools = [
  'ath_reports',
  'ath_requirements',
  'ath_problems',
  'ath_issues',
];

const relatedTools = [
  {
    terms: /编号|业务号|[A-Z]{2,10}-\d{8}-\d{4,}|UI-\d{3,}/iu,
    names: ['ath_business_numbers'],
  },
  {
    terms: /报告|报表|复盘|执行结果|测试结果|统计|\breports?\b|\bresults?\b/iu,
    names: ['ath_reports', 'ath_ui_executions', 'ath_problems'],
  },
  {
    terms: /需求|原型|\brequirements?\b/iu,
    names: [
      'ath_requirements',
      'ath_requirement_materials',
      'ath_document_read',
    ],
  },
  {
    terms:
      /用例|测点|测试点|评审|ath-case-design|\btest cases?\b|\breviews?\b/iu,
    names: ['ath_assets', 'ath_reviews'],
  },
  {
    terms: /回归|计划|接口测试|复测|ath-api|\btest plans?\b|\bretests?\b/iu,
    names: ['ath_plans', 'ath_ui_executions', 'ath_retests', 'ath_api_runs'],
  },
  {
    terms: /接口|编排|项目场景|ath-api|\bopenapi\b|\bapi\b|\bendpoints?\b/iu,
    names: ['ath_api_catalog', 'ath_api_automation', 'ath_api_runs'],
  },
  {
    terms: /缺陷|候选问题|待确认问题|bug\b|\bdefects?\b/iu,
    names: ['ath_issues', 'ath_problems', 'ath_issue_lifecycle'],
  },
  {
    terms: /知识库|知识条目|项目知识|ath-project-knowledge|\bknowledge\b/iu,
    names: ['ath_knowledge', 'ath_semantic_search', 'ath_knowledge_changes'],
  },
  {
    terms: /附件|文档|搜索|联网|网页|\battachments?\b|\bweb search\b/iu,
    names: ['ath_document_read', 'ath_public_search', 'ath_web_read'],
  },
  {
    terms: /代码|仓库|计算|表格|定时|\brepositor(?:y|ies)\b|\bschedules?\b/iu,
    names: [
      'ath_repository',
      'ath_compute',
      'ath_office',
      'ath_office_schedule',
    ],
  },
];

export function businessRoute(prompt: string): string[] {
  if (/平台管理员|全员|辅助模型|模型配置|外部MCP配置/iu.test(prompt))
    return ['ath_platform_admin'];
  if (/我的(?:草稿|对话|会话|通知|文件)|文件中心|私有工作台/iu.test(prompt))
    return ['ath_personal_workspace'];
  if (
    /加入|添加|加到|加进|拉入|移出|移除|退出|参与人|participants?/iu.test(
      prompt,
    ) &&
    /需求|requirement/iu.test(prompt)
  )
    return ['ath_requirement_membership', 'ath_requirements', 'ath_identity'];
  if (
    /我是谁|我(?:的|这个|当前)(?:账号|账户|用户|身份|显示名)|当前登录(?:账号|用户)|who am i/iu.test(
      prompt,
    )
  )
    return ['ath_identity'];
  if (
    /审批|批准|评审通过|approve/iu.test(prompt) &&
    /用例|测试集|场景|case|评审/iu.test(prompt)
  )
    return ['ath_reviews', 'ath_assets', 'ath_requirements'];
  if (/评审|复审|review/iu.test(prompt) && /用例|case/iu.test(prompt))
    return ['ath_reviews', 'ath_assets', 'ath_requirements'];
  return [];
}

export function needsSkill(prompt: string): boolean {
  if (
    /(?:^|[^a-z0-9-])\/(?:ath-case-design|ath-api-regression|ath-project-knowledge)(?=[\s\]，。]|$)/iu.test(
      prompt,
    )
  )
    return true;
  return prompt.split(/[，,。！？?!；;\n]/u).some((clause) => {
    if (
      /(?:不要|无需|不用|禁止|不需要)\s*(?:生成|设计|编写|优化|整理)/u.test(
        clause,
      )
    )
      return false;
    return /(?:生成|设计|编写|优化|整理)(?:(?!审批|批准|评审|复审|确认|意见|结果|报告).){0,16}(?:用例|测点|项目知识|接口自动化)(?!的?(?:审批|批准|评审|复审|确认|意见|结果|状态|报告))|(?:用例|项目知识)(?:的|先)?(?:生成|优化|整理)(?!过|后|结论|结果|记录|历史|意见)/iu.test(
      clause,
    );
  });
}

interface ToolContext {
  prompts: readonly string[];
  referenceKinds: readonly string[];
  officeOnly: boolean;
}

type NamedTool = BindToolsInput & { name: string };

export function createModelToolSelection(
  availableNames: readonly string[],
  authorize: () => Promise<void>,
  emit: (event: AiHostEvent) => void,
  actions: ReadonlyMap<string, ModelBusinessAction> = new Map(),
  limits: ModelToolLimits = {},
) {
  const requestedToolsLimit = Math.max(
    1,
    Math.min(availableNames.length, limits.maxDefinitions ?? Infinity),
  );
  const recent = new Map<string, number>();
  let round = 0;
  let reducedMaximum = Infinity;
  let ranked: string[] = [];
  const incompatible = new Set<string>();
  const authorizedNames = new Set(availableNames);
  const requested = new Set<string>();
  const sizes = new WeakMap<NamedTool, number>();
  const discoveryQueries = new Set<string>();
  let discoveredInStep = false;
  let discoveryPaused = false;
  let skillAllowed = true;
  let currentNames: readonly string[] = [];
  let planNext: (() => Set<string>) | undefined;
  const eligibleName = (name: string) =>
    authorizedNames.has(name) &&
    !incompatible.has(name) &&
    (skillAllowed || name !== SHARED_SKILL_RULE_TOOL_NAME);
  const discovery = tool(
    async ({ names, query, offset = 0 }) => {
      const invocationId = randomUUID();
      const event = {
        type: 'tool' as const,
        name: AI_TOOL_DISCOVERY_NAME,
        invocationId,
      };
      emit({ ...event, state: 'started' });
      try {
        await authorize();
        const distinctNames = names ? [...new Set(names)] : undefined;
        const queryKey = JSON.stringify([
          currentNames,
          distinctNames ?? [query?.trim().toLowerCase() ?? '', offset],
        ]);
        const reply = (result: object) => {
          emit({ ...event, state: 'completed' });
          return JSON.stringify(result);
        };
        if (distinctNames && discoveredInStep)
          return reply({
            status: 'alreadyPlanned',
            instruction:
              'A request for definitions already set the next selection. Check the attached definitions on the next step.',
          });
        if (discoveryQueries.has(queryKey)) {
          discoveryPaused = true;
          return reply({
            status: 'alreadyAnswered',
            instruction:
              'This discovery already returned a result. Use a tool whose definition is attached, or finish with the information available.',
          });
        }
        discoveryQueries.add(queryKey);
        if (!distinctNames) {
          const term = query?.trim().toLowerCase();
          const eligible = availableNames
            .filter(eligibleName)
            .map((name) => {
              const action = actions.get(name);
              return {
                name,
                ...(action
                  ? { tool: action.tool, op: action.op, access: action.access }
                  : {}),
              };
            })
            .filter(
              (item) =>
                !term ||
                item.name.includes(term) ||
                (item.tool !== undefined &&
                  relatedTools.some(
                    ({ terms, names }) =>
                      terms.test(term) && names.includes(item.tool ?? ''),
                  )),
            );
          return reply({
            availableTools: eligible.slice(offset, offset + catalogPageSize),
            nextOffset:
              offset + catalogPageSize < eligible.length
                ? offset + catalogPageSize
                : null,
            instruction:
              'The catalog lists individual actions. Request exact names within the given schema limit. Only attached functions are executable.',
          });
        }
        discoveredInStep = true;
        const eligible = distinctNames.filter(eligibleName);
        for (const name of eligible) {
          requested.delete(name);
          requested.add(name);
        }
        while (requested.size > requestedToolsLimit) {
          const first = requested.values().next().value;
          if (first === undefined) break;
          requested.delete(first);
        }
        const next = planNext?.();
        return reply({
          selectedForNextStep: eligible.filter((name) => next?.has(name)),
          deferred: eligible.filter((name) => !next?.has(name)),
          unavailable: distinctNames.filter((name) => !eligibleName(name)),
          instruction:
            'selectedForNextStep will be attached to the next model request. A deferred action needs its own request or cannot fit the schema budget. Do not repeat unchanged discovery.',
        });
      } catch (error) {
        emit({ ...event, state: 'failed' });
        throw error;
      }
    },
    {
      name: AI_TOOL_DISCOVERY_NAME,
      schema: z.strictObject({
        offset: z.number().int().min(0).max(1000).optional(),
        query: z.string().trim().min(1).max(120).optional(),
        names: z
          .array(z.string().min(1).max(64))
          .min(1)
          .max(requestedToolsLimit)
          .optional(),
      }),
      description:
        'List eligible tool names (continue with nextOffset) or request exact definitions once per model step. The reply separates selected, deferred, and unavailable tools. Use only tools with definitions attached to the current request. Existing permissions, write safety and human approvals still apply.',
    },
  );

  const groups = new Map<string, string[]>();
  for (const [name, action] of actions) {
    const group = groups.get(action.tool) ?? [];
    group.push(name);
    groups.set(action.tool, group);
  }

  const size = (candidate: NamedTool) => {
    const cached = sizes.get(candidate);
    if (cached !== undefined) return cached;
    const [definition] = modelTools([candidate]);
    // The function envelope is at least as large as the corresponding native
    // Responses or Messages definition. Include one byte for separation.
    const bytes =
      Buffer.byteLength(
        JSON.stringify({ type: 'function', function: definition }),
      ) + 1;
    sizes.set(candidate, bytes);
    return bytes;
  };

  return {
    discovery,
    schemaBytes(tools: readonly NamedTool[]) {
      return tools.reduce(
        (total, candidate) => total + size(candidate),
        tools.length ? 1 : 2,
      );
    },
    prioritizeDeferredReads(names: readonly string[]) {
      for (const name of names) {
        if (actions.get(name)?.access !== 'read' || !eligibleName(name))
          continue;
        requested.delete(name);
        requested.add(name);
      }
      while (requested.size > requestedToolsLimit) {
        const first = requested.values().next().value;
        if (first === undefined) break;
        requested.delete(first);
      }
    },
    recordAcceptedCalls(names: readonly string[]) {
      if (!names.some((name) => name !== AI_TOOL_DISCOVERY_NAME)) return;
      round++;
      for (const name of names) {
        requested.delete(name);
        if (actions.get(name)?.access === 'read') {
          recent.delete(name);
          recent.set(name, round);
        }
      }
      for (const [name, last] of recent)
        if (round - last >= 2) recent.delete(name);
      discoveryQueries.clear();
      discoveryPaused = false;
    },
    incompatible(name: string) {
      return incompatible.has(name);
    },
    reduce<T extends NamedTool>(tools: readonly T[], remember = false) {
      const max = Math.floor(tools.length / 2);
      if (remember && max > 0) reducedMaximum = Math.min(max, reducedMaximum);
      const names = new Set(tools.map((t) => t.name));
      const keep = new Set(
        ranked.filter((name) => names.has(name)).slice(0, max),
      );
      const subset = tools.filter((t) => keep.has(t.name));
      currentNames = subset.map((t) => t.name);
      return subset;
    },
    select<T extends NamedTool>(
      candidates: readonly T[],
      context: ToolContext,
    ) {
      const byName = new Map(
        candidates.map((candidate) => [candidate.name, candidate]),
      );
      const prompts = context.prompts.map((prompt) => prompt.slice(0, 4_000));
      const current = prompts[0] ?? '';
      const explicit = new Set(current.match(/\b(?:ath_|ext_)[\w-]+\b/g));
      const detail = /详情|明细|正文|修订|\b(get|detail|revision)\b/iu.test(
        current,
      );
      const operationOrder = detail
        ? ['get-self', 'get', 'get-revision', 'detail', 'list', 'list-page']
        : [
            'get-self',
            'list',
            'list-page',
            'list-index',
            'spaces',
            'tree',
            'get',
            'search',
          ];
      const preferred = (name: string) => {
        const group = groups.get(name);
        if (!group) return [name];
        return group
          .filter((actionName) => actions.get(actionName)?.access === 'read')
          .sort((left, right) => {
            const rank = (key: string) => {
              const index = operationOrder.indexOf(actions.get(key)?.op ?? '');
              return index < 0 ? operationOrder.length : index;
            };
            return rank(left) - rank(right);
          })
          .slice(0, 1);
      };
      const priorityActions = businessRoute(current);
      const skillRequested = needsSkill(current);
      skillAllowed = priorityActions.length === 0 || skillRequested;
      const matched = prompts.flatMap((prompt) =>
        relatedTools
          .filter(({ terms }) => terms.test(prompt))
          .flatMap(({ names }) => names),
      );
      const referenced = context.referenceKinds.flatMap((kind) => {
        if (kind === 'requirementVersion')
          return ['ath_requirements', 'ath_requirement_materials'];
        if (kind === 'knowledge')
          return ['ath_knowledge', 'ath_semantic_search'];
        if (kind === 'resource') return ['ath_document_read'];
        if (kind === 'externalMcpInvocation')
          return ['ath_external_mcp_status'];
        if (kind === 'externalMcpConnection')
          return candidates
            .filter((candidate) => candidate.name.startsWith('ext_'))
            .map((candidate) => candidate.name);
        return [];
      });
      const priorities = [
        ...priorityActions,
        ...explicit,
        ...(skillRequested ? [SHARED_SKILL_RULE_TOOL_NAME] : []),
        ...referenced,
        ...matched,
        ...(context.officeOnly
          ? [
              'ath_office',
              'ath_document_read',
              'ath_public_search',
              'ath_compute',
              'ath_web_read',
            ]
          : defaultTools),
      ];
      const routed = priorities.flatMap(preferred);
      // Keep requested and recently used operations ahead of suggestions.
      // A very small model can alternate discovery and a single operation.
      const plan = () => {
        const selected = new Set<string>();
        const suggested = limits.maxDefinitionBytes ?? ordinaryToolSchemaBytes;
        const maximum = limits.maxDefinitionBytes ?? largeToolSchemaBytes;
        const count = Math.min(
          limits.maxDefinitions ?? Infinity,
          reducedMaximum,
        );
        const prioritized = [...[...requested].reverse(), ...explicit];
        const order = new Set([
          ...prioritized,
          ...(skillRequested ? [SHARED_SKILL_RULE_TOOL_NAME] : []),
          ...priorityActions.flatMap(preferred),
          ...[...recent.keys()].reverse(),
          ...coreTools,
          ...routed,
        ]);
        let bytes = 1;
        let isolated = false;
        for (const name of order) {
          if (selected.size >= count) break;
          const candidate = byName.get(name);
          if (
            !candidate ||
            (!eligibleName(name) && name !== AI_TOOL_DISCOVERY_NAME) ||
            (name === AI_TOOL_DISCOVERY_NAME && discoveryPaused)
          )
            continue;
          let cost: number;
          try {
            cost = size(candidate);
          } catch {
            incompatible.add(name);
            continue;
          }
          const total = cost + bytes;
          if (total > maximum) continue;
          if (total > suggested && !coreTools.includes(name)) {
            if (!prioritized.includes(name) || selected.size > 0) continue;
            isolated = true;
          }
          if (isolated && !coreTools.includes(name) && selected.size > 0)
            continue;
          selected.add(name);
          bytes = total;
        }
        return selected;
      };
      planNext = plan;
      const selected = plan();
      ranked = [...selected];
      discoveredInStep = false;
      // Stable registration order keeps repeated schema prefixes reusable.
      const tools = candidates.filter((candidate) =>
        selected.has(candidate.name),
      );
      currentNames = tools.map((candidate) => candidate.name);
      return tools;
    },
  };
}
