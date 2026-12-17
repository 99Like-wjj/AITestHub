import { idSchema } from '../../../packages/contracts/src/base';
import { decodeConversationReference } from '../../../packages/contracts/src/conversation-reference-code';
import type { Conversation } from '../../../packages/contracts/src/conversations';
import {
  inlineReferenceKey,
  inlineReferenceMarker,
  parseInlineComposerTokens,
} from './workspace-inline-tokens';
import type { PreparedReference } from './workspace-references';

export interface ConversationLocator {
  start: number;
  end: number;
  code: string;
  conversationId: string | null;
}

// Read only workspace conversation links, explicit CHAT numbers and prior ATHC1
// locators. UUID-shaped input by itself never grants or triggers a history read.
const locatorPattern =
  /(?<![a-z0-9_])@?(?:(?:(?:https?:\/\/[^\s/#?]+)?\/?#\/?workspace\?(?:[a-zA-Z0-9_.%-]+=[a-zA-Z0-9_.%-]*&)*conversationId=(?<urlCode>[a-f0-9-]{36}|CHAT-\d{8}-\d{4,}|ATHC1-[a-f0-9]{32})(?:&[a-zA-Z0-9_.%-]+=[a-zA-Z0-9_.%-]*)*)|(?<bareCode>CHAT-\d{8}-\d{4,}|ATHC1-[a-f0-9]{32}))(?![a-z0-9_])/gi;

export function conversationLocators(content: string): ConversationLocator[] {
  const found: ConversationLocator[] = [];
  const tokens = parseInlineComposerTokens(content);
  for (const match of content.matchAll(locatorPattern)) {
    if (
      tokens.some(
        (token) => match.index >= token.start && match.index < token.end,
      )
    )
      continue;
    const code = match.groups?.urlCode ?? match.groups?.bareCode;
    if (!code) continue;
    const legacy = decodeConversationReference(code);
    const raw = idSchema.safeParse(code);
    const conversationId =
      legacy?.conversationId ?? (raw.success ? raw.data.toLowerCase() : null);
    if (!conversationId && !/^CHAT-/i.test(code)) continue;
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      code: code.toUpperCase(),
      conversationId,
    });
  }
  return found;
}

export function plainConversationText(
  content: string,
  displayCode?: (id: string) => string,
) {
  const tokens = parseInlineComposerTokens(content).filter(
    (token) => token.kind === 'reference',
  );
  let text = content;
  for (const token of tokens.reverse()) {
    const [kind, id] = token.referenceKey?.split(':') ?? [];
    const replacement =
      displayCode && kind === 'conversation' && id
        ? displayCode(id)
        : '@' + token.label;
    text = text.slice(0, token.start) + replacement + text.slice(token.end);
  }
  for (const { start, end, conversationId } of conversationLocators(
    text,
  ).reverse()) {
    if (!conversationId) continue;
    text =
      text.slice(0, start) +
      (displayCode?.(conversationId) || '〔对话引用〕') +
      text.slice(end);
  }
  return text;
}

export class PendingConversationReads {
  private readonly pending = new Map<string, Promise<Conversation>>();

  read(
    scope: string,
    locator: ConversationLocator,
    lookup: (locator: ConversationLocator) => Promise<Conversation>,
  ) {
    const key = scope + ':' + (locator.conversationId ?? locator.code);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const response = lookup(locator).finally(() => this.pending.delete(key));
    this.pending.set(key, response);
    return response;
  }
}

export function prepareConversationLinks(
  content: string,
  references: PreparedReference[],
  locators: ConversationLocator[],
  sources: Conversation[],
  dataScope: PreparedReference['reference']['dataScope'],
) {
  const next = new Map(
    references.map((item) => [inlineReferenceKey(item.reference), item]),
  );
  let offset = 0;
  let text = '';
  for (const [index, locator] of locators.entries()) {
    const source = sources[index];
    if (!source) throw new Error('未取得引用的对话。');
    const key = 'conversation:' + source.id;
    const prepared: PreparedReference = {
      id: next.get(key)?.id ?? crypto.randomUUID(),
      label: source.alias ?? source.title,
      reference: {
        kind: 'conversation',
        conversationId: source.id,
        mode: 'full',
        dataScope,
      },
      note: '已准备完整对话，发送时按当前权限读取。',
    };
    next.set(key, prepared);
    if (next.size > 30) throw new Error('每条消息最多 30 个引用。');
    text +=
      content.slice(offset, locator.start) +
      inlineReferenceMarker(prepared.label, prepared.reference);
    offset = locator.end;
  }
  text += content.slice(offset);
  const tokens = parseInlineComposerTokens(text);
  return {
    content: text,
    references: [...next].map(([key, item]) => {
      const insertions = tokens
        .filter((token) => token.referenceKey === key)
        .map(({ start, end, raw }) => ({ start, end, text: raw }));
      return insertions.length ? { ...item, insertions } : item;
    }),
  };
}
