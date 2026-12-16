/**
 * In-memory history of the last generation's log per project, so the Claude log panel can be refilled
 * after a page reload (SSE only delivers events while the page is open). Kept on globalThis so Next.js
 * dev reloads do not drop it.
 */
const MAX_ENTRIES = 600;
type Store = Map<string, unknown[]>;
const globalStore = globalThis as unknown as { __agentLogStore?: Store };
const store: Store = globalStore.__agentLogStore ?? (globalStore.__agentLogStore = new Map());

/** Drop bulky fields (tool inputs/results can be whole timelines) before keeping an entry. */
function compact(entry: unknown): unknown {
  try {
    const text = JSON.stringify(entry);
    if (text.length <= 6_000) return entry;
    return JSON.parse(text, (_key, value) => (typeof value === 'string' && value.length > 1_200 ? `${value.slice(0, 1_200)}…` : value));
  } catch {
    return entry;
  }
}

export function resetAgentLog(projectId: string) {
  store.set(projectId, []);
}

export function appendAgentLog(projectId: string, kind: string, entry: unknown) {
  const list = store.get(projectId) ?? [];
  list.push({ kind, at: Date.now(), entry: compact(entry) });
  if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
  store.set(projectId, list);
}

export function readAgentLog(projectId: string): unknown[] {
  return store.get(projectId) ?? [];
}
