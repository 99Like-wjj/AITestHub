import { readableToolNames } from '../../../packages/contracts/src/reading-identifiers';
import type { ReactNode } from 'react';
import { webBusinessNumbersSchema } from '../../../packages/contracts/src/web-business-numbers';
import {
  businessReferenceSchema,
  normalizedIdentifier,
  platformIdentifier,
  type BusinessNumber,
} from '../../../packages/contracts/src/business-numbers';
import { identityContextEpoch, currentIdentityOwner } from './identity-context';

const byId = new Map<string, BusinessNumber>();
const byReference = new Map<string, string>();
const temporary = new Map<string, string>();
const diagnosticByRun = new Map<string, string>();
const runByDiagnostic = new Map<string, string>();
export function diagnosticNumber(runId: string) {
  checkSession();
  return diagnosticByRun.get(runId) ?? businessNumber(runId);
}
let epoch = identityContextEpoch();
function checkSession() {
  const current = identityContextEpoch();
  if (current !== epoch) {
    epoch = current;
    byId.clear();
    byReference.clear();
    temporary.clear();
    diagnosticByRun.clear();
    runByDiagnostic.clear();
  }
  return current;
}
export function businessNumber(
  id: string | null | undefined,
  fallback = '未取得编号',
) {
  checkSession();
  return id
    ? (byId.get(id.toLowerCase())?.code ??
        (businessReferenceSchema.safeParse(id).success ? id : fallback))
    : fallback;
}
// Ant Select falls back to its raw value while options are still loading
// or when the selected object is no longer in the current result page.
export function businessOptionLabel({
  label,
  value,
}: {
  label?: ReactNode;
  value?: string | number | undefined;
}): ReactNode {
  const shown = label ?? value;
  if (typeof shown !== 'string') return shown;
  return uuid.test(shown)
    ? businessNumber(shown, '名称暂不可用')
    : humanText(shown);
}
export function businessReference(
  id: string | null | undefined,
  fallback = '未取得编号',
) {
  checkSession();
  return id
    ? (byId.get(id.toLowerCase())?.reference ??
        (businessReferenceSchema.safeParse(id).success ? id : fallback))
    : fallback;
}
export function humanText(raw: string = '') {
  return readableToolNames(raw).replace(platformIdentifier, (token) =>
    businessReference(normalizedIdentifier(token), '[标识已隐藏]'),
  );
}
// Identity fields in editable interchange files must round-trip verbatim.
// Map only complete tokens belonging to this document. Do not transform
// opaque content in a saved comparison, command or signed export.
export function editableReferences(raw: string) {
  const toSource = new Map<string, string>();
  const toLabel = new Map<string, string>();
  const display = raw.replace(platformIdentifier, (token) => {
    const found = toLabel.get(token);
    if (found) return found;
    const ref = businessReference(normalizedIdentifier(token), '');
    let label = ref;
    if (!ref || raw.includes(ref) || toSource.has(ref)) {
      let n = toSource.size;
      do {
        label = '〔引用 ' + String(++n).padStart(3, '0') + '〕';
      } while (raw.includes(label) || toSource.has(label));
    }
    toLabel.set(token, label);
    toSource.set(label, token);
    return label;
  });
  return {
    display,
    original(value: string) {
      return value.replace(
        /〔引用 \d+〕|[A-Z]{2,10}-\d{8}-\d{4,}(?:-[A-Z]+-?\d+)*/g,
        (ref) => toSource.get(ref) ?? ref,
      );
    },
  };
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function loadNumbers(refs: Iterable<string>) {
  const initial = checkSession();
  const missing = [...new Set(refs)].filter(
    (s) => !byId.has(s) && !byReference.has(s),
  );
  for (let i = 0; i < missing.length; i += 2000) {
    if (initial !== checkSession()) return;
    const response = await fetch('/api/v1/business-numbers', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-ATH-CSRF': '1' },
      body: JSON.stringify({ references: missing.slice(i, i + 2000) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error('暂时无法查询业务编号。');
    const result = webBusinessNumbersSchema.parse(await response.json());
    if (initial !== checkSession()) return;
    for (const item of result.diagnostics) {
      diagnosticByRun.set(item.runId, item.code);
      runByDiagnostic.set(item.code, item.runId);
    }
    for (const item of result.numbers) {
      byId.set(item.id, item);
      byReference.set(item.reference, item.id);
    }
  }
}
// Resolve only identifiers in structured response fields, never free text,
// request/response logs, bearer tokens, file bytes or user-authored bodies.
export async function prepareBusinessNumbers(data: unknown) {
  const refs = new Set<string>();
  function visit(value: unknown, key: string, depth: number) {
    if (depth > 32 || value === null) return;
    if (typeof value === 'string') {
      if (key === 'name' && value.startsWith('ext_')) {
        const name = readableToolNames(value);
        if (name !== value)
          for (const token of name.match(platformIdentifier) ?? [])
            refs.add(normalizedIdentifier(token));
      }
      if (key === 'targetPath' && value.startsWith('/#')) {
        for (const token of value.match(platformIdentifier) ?? [])
          refs.add(normalizedIdentifier(token));
      }
      if (
        /(?:^id$|Ids?$|_id$|^createdBy$|^approvedBy$|^updatedBy$|^user$|^actor$|^submittedBy$|^removedBy$|^archivedBy$|^deletedBy$|^editedBy$)/.test(
          key,
        ) &&
        uuid.test(value)
      )
        refs.add(value.toLowerCase());
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item, key, depth + 1);
    } else if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (
          !/^(?:headers|credentials|secret|raw|body|password|cookies?|token|messagesText|sensitiveValues)$/i.test(
            k,
          )
        )
          visit(v, k, depth + 1);
      }
    }
  }
  visit(data, '', 0);
  try {
    await loadNumbers(refs);
  } catch {
    // A display lookup must never make an already accepted mutation look
    // unconfirmed. Unresolved references are retried on the next read.
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event('aitesthub:number-lookup-unavailable'));
  }
}
export async function resolveBusinessNumber(
  code: string,
  purpose?: 'diagnostic',
): Promise<string | null> {
  const ref = code.trim().toUpperCase();
  if (!businessReferenceSchema.safeParse(ref).success) return null;
  const start = checkSession();
  await loadNumbers([ref]);
  if (start !== checkSession()) return null;
  if (purpose === 'diagnostic' && ref.startsWith('DBG-'))
    return runByDiagnostic.get(ref) ?? null;
  return byReference.get(ref) ?? null;
}

// Draft and return tokens have no server object. Keep them scoped to the
// current account and browsing session, separate from permanent locators.
function transientRefs() {
  const owner = currentIdentityOwner();
  if (!owner) return;
  const key = 'aitesthub:temporary-routes:v1:' + owner;
  if (!temporary.size) {
    try {
      const list: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
      if (Array.isArray(list))
        for (const id of list) {
          if (typeof id === 'string' && uuid.test(id))
            temporary.set(
              id,
              'LOCAL-' + (temporary.size + 1).toString().padStart(4, '0'),
            );
        }
    } catch {
      return;
    }
  }
  return key;
}
function shortLived(id: string) {
  const key = transientRefs();
  const found = temporary.get(id);
  if (found) return found;
  const label = 'LOCAL-' + (temporary.size + 1).toString().padStart(4, '0');
  temporary.set(id, label);
  if (key) {
    try {
      sessionStorage.setItem(key, JSON.stringify([...temporary.keys()]));
    } catch {
      /* Memory-only draft navigation remains valid in this tab. */
    }
  }
  return label;
}

// Only consume a locator after a delimiter. In nested return URLs "%3D"
// represents "=" and its final D must not become part of the prefix.
const referencePattern =
  /(?<=[=,:]|%(?:25)*(?:3[Dd]|3[Aa]|2[Cc]))(?:[A-Z]{2,10}-\d{8}-\d{4,}(?:-[A-Z]+-?\d+)*|LOCAL-\d{4,})/g;
function routeToPublic(hash: string) {
  checkSession();
  return hash.replace(platformIdentifier, (token, index: number) => {
    const id = normalizedIdentifier(token);
    const found = byId.get(id);
    if (found) return found.reference;
    const previous = hash.slice(Math.max(0, index - 60), index);
    return /(?:libraryReturn|handoff|returnToken|new(?::|%(?:25)*3A)detached)(?:=|:|%(?:25)*(?:3D|3A))$/i.test(
      previous,
    )
      ? shortLived(id)
      : 'UNAVAILABLE';
  });
}
function routeToInternal(hash: string) {
  checkSession();
  return hash.replace(referencePattern, (ref, index: number) => {
    // Search text is user input even when it is itself an exact business number.
    const before = hash.slice(Math.max(0, index - 100), index);
    if (
      /(?:search|keyword|term|query|q)(?:=|%(?:25)*3D)(?:(?!&|%(?:25)*26).)*$/i.test(
        before,
      )
    )
      return ref;
    if (ref.startsWith('LOCAL-')) {
      transientRefs();
      for (const [id, label] of temporary) if (label === ref) return id;
      return ref;
    }
    return byReference.get(ref) ?? ref;
  });
}
export function publicLink(link: string): string {
  const hash = link.indexOf('#');
  if (hash < 0) return link;
  return link.slice(0, hash) + routeToPublic(link.slice(hash));
}
export const routeLocation = {
  get hash() {
    return routeToInternal(window.location.hash);
  },
  set hash(value: string) {
    window.location.hash = routeToPublic(value);
  },
  replaceState(state: unknown, title: string, location: string | URL) {
    window.history.replaceState(state, title, publicLink(String(location)));
  },
};
function missingRouteRefs(hash: string) {
  return [
    ...(hash.match(platformIdentifier) ?? []).map(normalizedIdentifier),
    ...(hash.match(referencePattern) ?? []).filter(
      (s) =>
        !s.startsWith('LOCAL-') && businessReferenceSchema.safeParse(s).success,
    ),
  ].filter((s) => !byId.has(s) && !byReference.has(s));
}
export async function prepareBusinessRoute() {
  const initial = checkSession();
  const hash = window.location.hash;
  const refs = missingRouteRefs(hash);
  if (refs.length) await loadNumbers(refs);
  if (initial !== checkSession() || hash !== window.location.hash) return;
  const canonical = routeToPublic(hash);
  if (canonical !== hash)
    window.history.replaceState(window.history.state, '', canonical);
}
export function listenBusinessRoutes() {
  window.addEventListener(
    'hashchange',
    (event) => {
      const hash = window.location.hash;
      if (
        !currentIdentityOwner() ||
        !event.isTrusted ||
        !missingRouteRefs(hash).length
      )
        return;
      event.stopImmediatePropagation();
      const initial = checkSession();
      void prepareBusinessRoute()
        .catch(() => {
          window.dispatchEvent(
            new Event('aitesthub:number-lookup-unavailable'),
          );
        })
        .finally(() => {
          if (
            initial === checkSession() &&
            (window.location.hash === hash ||
              window.location.hash === routeToPublic(hash))
          )
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        });
    },
    { capture: true },
  );
}
