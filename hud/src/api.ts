import type { Board, CardPatch, HudMeta, JournalSummary, ProposalChoice, RepoState, StaffUnitDetail, StaffView, TaskView } from '../shared/types.ts';

const OWNER_KEY = 'lore-hud:owner-session';

/**
 * The owner session this tab holds, if the owner HUD paired it. It lives in
 * sessionStorage: this tab only, and this HUD's origin only (a cookie would
 * also reach every other server on 127.0.0.1).
 */
export function ownerSession(): string | null {
  try {
    return sessionStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

export function setOwnerSession(session: string | null) {
  try {
    if (session) sessionStorage.setItem(OWNER_KEY, session);
    else sessionStorage.removeItem(OWNER_KEY);
  } catch {
    // storage unavailable: the tab can't be paired
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, owner = false): Promise<T> {
  const session = owner ? ownerSession() : null;
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(session ? { 'X-Lore-Owner': session } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export interface ActOutcome {
  ok: boolean;
  lines: string[];
  /** An approval: the refs it recorded. */
  approved?: string[];
}

export const api = {
  meta: () => call<HudMeta>('GET', '/meta'),
  board: () => call<Board>('GET', '/board'),
  move: (id: string, column: string, index: number) => call<Board>('POST', '/board/move', { id, column, index }),
  saveCard: (card: CardPatch) => call<Board>('POST', '/board/card', { card }),
  deleteCard: (id: string) => call<Board>('POST', '/board/delete', { id }),
  /** key '*' with dismissed=false restores every dismissed item. */
  inboxDismiss: (key: string, dismissed: boolean) => call<Board>('POST', '/board/inbox', { key, dismissed }),
  closeJournal: (file: string, closed: boolean) =>
    call<Board>('POST', '/board/journal', { file, state: closed ? 'closed' : null }),
  journals: () => call<JournalSummary[]>('GET', '/journals'),
  journal: (file: string) => call<{ file: string; text: string }>('GET', `/journal?file=${encodeURIComponent(file)}`),
  repo: (force = false) => call<RepoState>('GET', force ? '/repo?force=1' : '/repo'),
  staff: () => call<StaffView>('GET', '/staff'),
  unit: (ref: string) => call<StaffUnitDetail>('GET', `/staff/unit?ref=${encodeURIComponent(ref)}`),
  tasks: (card: string) => call<TaskView[]>('GET', `/tasks?card=${encodeURIComponent(card)}`),
  owner: () => call<{ desk: boolean; paired: boolean }>('GET', '/owner', undefined, true),
  pair: (pass: string) => call<{ session: string }>('POST', '/owner/pair', { pass }),
  /** One click: these units at the digests the page showed, all or none. */
  approve: (units: { ref: string; digest: string }[]) => call<ActOutcome>('POST', '/staff/approve', { units }, true),
  /** One click: the plan the page showed; `loosen` only from the second click that names what it lets go of. */
  activate: (key: string, loosen = false) => call<ActOutcome>('POST', '/staff/activate', { key, loosen }, true),
  choose: (id: string, choice: ProposalChoice) => call<ActOutcome>('POST', '/probe/choose', { id, choice }),
  decline: (id: string, note: string) => call<ActOutcome>('POST', '/staff/decline', { id, note: note || null }, true),
};
