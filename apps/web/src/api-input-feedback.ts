import { z } from 'zod';
import { describeError } from './api';

// Only use schema paths and bounds. Never include draft values or validation JSON.
const labels = new Map<string, string>([
  ['title', '用例名称'],
  ['testPoint', '测试目标'],
  ['expected', '预期结果'],
  ['scenarioId', '项目场景'],
  ['tags', '标签'],
  ['preconditions', '前置条件'],
  ['steps', '请求步骤'],
  ['name', '名称'],
  ['method', '请求方法'],
  ['url', '请求地址（URL）'],
  ['query', 'Query 参数'],
  ['headers', '请求头'],
  ['body', '请求体'],
  ['value', '值'],
  ['timeoutMs', '超时时间（毫秒）'],
  ['authMode', '认证方式'],
  ['purposeRef', '账号用途'],
  ['authProfileRef', '认证定义'],
  ['assertions', '断言'],
  ['operator', '运算符'],
  ['path', '路径'],
  ['extractors', '变量提取'],
  ['variables', '用例变量'],
  ['variable', '变量名'],
  ['preparations', '准备步骤'],
  ['dataRows', '运行数据'],
  ['values', '变量值'],
  ['cleanup', '数据清理'],
  ['requiredTargets', '清理目标'],
  ['flow', '执行流程'],
  ['stageSettings', '前后置操作'],
  ['source', '来源'],
  ['basisRefs', '来源依据'],
  ['serviceKey', '服务标识'],
  ['parameters', '参数'],
  ['requestBodies', '请求体'],
  ['responses', '响应'],
  ['models', '公共模型'],
  ['mocks', 'Mock 规则'],
  ['mediaType', '媒体类型'],
  ['code', '响应状态码'],
  ['folderId', '功能目录'],
  ['document', '接口文档'],
  ['environmentId', '诊断环境'],
  ['diagnosticBindings', '单步诊断输入'],
  ['repeatCount', '重复次数'],
]);

export function apiInputLabel(
  path: readonly PropertyKey[],
  fallback = '接口配置',
) {
  const parts: string[] = [];
  for (const key of path) {
    if (typeof key === 'number') {
      if (parts.length) parts[parts.length - 1] += ' ' + (key + 1);
      else parts.push('第 ' + (key + 1) + ' 项');
    } else if (typeof key === 'string') {
      const label = labels.get(key);
      if (label) parts.push(label);
    }
  }
  return parts.join(' / ') || fallback;
}

function inputIssue(issue: z.core.$ZodIssue) {
  const label = apiInputLabel(issue.path);
  if (issue.code === 'custom' && /[\u4e00-\u9fff]/.test(issue.message))
    return label + ' · ' + issue.message;
  if (issue.code === 'too_small') {
    if (label === '用例名称') return '请在「用例说明」填写用例名称。';
    if (issue.path.at(-1) === 'url')
      return '请填写' + label + '，也可以引用环境变量。';
    if (issue.origin === 'number')
      return (
        label +
        '应' +
        (issue.inclusive ? '不小于' : '大于') +
        issue.minimum +
        '。'
      );
    if (issue.origin === 'array')
      return label + '至少需要 ' + issue.minimum + ' 项。';
    return '请填写' + label + '。';
  }
  if (issue.code === 'too_big') {
    if (issue.origin === 'number')
      return (
        label +
        '应' +
        (issue.inclusive ? '不大于' : '小于') +
        issue.maximum +
        '。'
      );
    return (
      label +
      '最多允许 ' +
      issue.maximum +
      (issue.origin === 'array' ? ' 项。' : ' 个字符。')
    );
  }
  return '请检查' + label + '的格式或选项。';
}

export function describeApiInputError(error: unknown): string {
  if (error instanceof SyntaxError)
    return '请检查输入的 JSON，确认引号、逗号和括号完整。';
  if (!(error instanceof z.ZodError)) return describeError(error);
  const messages = Array.from(new Set(error.issues.map(inputIssue)));
  return (
    messages.slice(0, 5).join(' ') +
    (messages.length > 5
      ? ' 另有 ' + (messages.length - 5) + ' 项待检查。'
      : '')
  );
}

/** Local draft parsing only. Transport errors and receipts keep their original types. */
export function parseApiInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error(describeApiInputError(parsed.error));
  return parsed.data;
}
