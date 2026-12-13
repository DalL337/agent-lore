// Requests in the owner HUD (docs/plans/chat-and-probe.md, part 2): an agent
// brings a decision to the owner instead of the owner coming to a terminal.
// `lore profile approve --ask` and `lore profile activate --ask` decide
// nothing, so they run in an agent's shell: each stages a request naming
// what it asks for (the unit's digest, or the activation's key), who asked
// and when. The owner answers in the owner HUD with the same typed words and
// checks as ever (slice 7), or declines it.
//
// A request's answer is read from the ledger, not written by the HUD: an
// approval of that digest, or an activation after it was asked, at a
// terminal or in the HUD alike. A request whose digest or key no longer
// matches goes stale, and stale requests can't be answered, only
// dismissed. Requests live in .lore/requests/, private like the board.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { OwnerRequest } from '../../shared/types.ts';
import { shortDigest } from './digest.ts';
import { AGENT_ID, approvalOf, SAY_AGENT, suspensions } from './ledger.ts';
import { blockedApproval, previewActivation, type Outcome } from './lifecycle.ts';
import { staffView } from '../staff.ts';
import { lockStatus } from './lock.ts';
import { order } from './schema.ts';
import { hiddenCode, lookup, type RepoUnits } from './units.ts';

export type { OwnerRequest };
export const REQUESTS_DIR = 'requests';
/** At most this many open at once (Risks: request noise). */
export const MAX_OPEN = 20;
/** How long `--wait` waits for the owner (Q3). */
export const WAIT_MS = 10 * 60_000;
const MAX_NOTE = 200;

const dirOf = (dataDir: string) => path.join(dataDir, REQUESTS_DIR);
const OPEN = (r: OwnerRequest) => r.state === 'open';

function write(dataDir: string, r: OwnerRequest) {
  const file = path.join(dirOf(dataDir), `${r.id}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(r, null, 2)}\n`);
  renameSync(tmp, file);
}

/** Every request on file, oldest first. A file that doesn't read is passed over. */
export function readRequests(dataDir: string): OwnerRequest[] {
  let names: string[];
  try {
    names = readdirSync(dirOf(dataDir)).filter((n) => /^r-[0-9a-f]{8}\.json$/.test(n));
  } catch {
    return [];
  }
  const out: OwnerRequest[] = [];
  for (const name of names) {
    try {
      const r = JSON.parse(readFileSync(path.join(dirOf(dataDir), name), 'utf8')) as OwnerRequest;
      if (r?.schema === 1 && (r.kind === 'approve' || r.kind === 'activate')) out.push(r);
    } catch {
      // not a request
    }
  }
  // Asked together, they keep a stable order: by unit, then the activation.
  return out.sort((a, b) => order(a.at, b.at) || order(a.ref ?? '~', b.ref ?? '~') || order(a.id, b.id));
}

/** What a request asks, in a few words. */
export const askedFor = (r: OwnerRequest) => (r.kind === 'approve' ? `approve ${r.ref} at ${shortDigest(r.digest!)}` : 'activate the staff');

/**
 * Bring each open request up to date: answered when the ledger shows the
 * owner did it, stale when what it names changed. What changes is written,
 * and stays: an answer or a stale request doesn't reopen.
 */
export function settleRequests(dataDir: string, set: RepoUnits | null, now = new Date()): OwnerRequest[] {
  const all = readRequests(dataDir);
  if (!all.some(OPEN)) return all;
  const status = set ? lockStatus(set.root, set.labels.project) : null;
  const ledger = status?.ledger;
  const held = ledger ? suspensions(ledger) : new Map();
  let key: string | null | undefined;
  const planKey = () => {
    if (key === undefined) {
      const plan = set ? previewActivation(set, now) : null;
      key = plan && 'key' in plan ? plan.key : null;
    }
    return key;
  };
  for (const r of all.filter(OPEN)) {
    let next: Pick<OwnerRequest, 'state' | 'closed'> | null = null;
    if (!set || !ledger) break;
    if (r.kind === 'approve') {
      const approval = approvalOf(ledger, r.digest!);
      const unit = set.find(r.ref!);
      if (approval) next = { state: 'approved', closed: { at: approval.at, note: approval.via === 'hud' ? 'in the owner HUD' : 'at a terminal' } };
      else if (!unit) next = { state: 'stale', closed: { at: now.toISOString(), note: 'its files are gone' } };
      else if (unit.digest !== r.digest) next = { state: 'stale', closed: { at: now.toISOString(), note: `it changed after it was asked (now ${shortDigest(unit.digest)})` } };
      else if (held.has(unit.ref)) next = { state: 'stale', closed: { at: now.toISOString(), note: 'it was suspended' } };
    } else {
      const activated = ledger.entries.find((e) => e.event === 'activate' && e.at >= r.at);
      if (activated) next = { state: 'activated', closed: { at: activated.at, note: activated.via === 'hud' ? 'in the owner HUD' : 'at a terminal' } };
      else if (planKey() !== r.key) next = { state: 'stale', closed: { at: now.toISOString(), note: 'what activating would do changed after it was asked' } };
    }
    if (next) {
      Object.assign(r, next);
      write(dataDir, r);
    }
  }
  return all;
}

function problemWithAsker(by: string | undefined, note: string | undefined): string | null {
  if (!by) return `--by names who asks: your agent id (${SAY_AGENT}). The owner HUD shows it beside the request.`;
  if (by === 'owner' || by === 'hud') return "--by is your own agent id: the owner doesn't ask, they answer.";
  if (!AGENT_ID.test(by)) return `--by is ${SAY_AGENT}.`;
  if (note !== undefined && (!note.trim() || /[\r\n]/.test(note) || note.length > MAX_NOTE || hiddenCode(note))) return `--note is one line of up to ${MAX_NOTE} characters, with nothing hidden in it.`;
  return null;
}

function stage(dataDir: string, asks: Omit<OwnerRequest, 'schema' | 'id' | 'state'>[], open: OwnerRequest[]): OwnerRequest[] {
  mkdirSync(dirOf(dataDir), { recursive: true });
  const taken = new Set(readRequests(dataDir).map((r) => r.id));
  return asks.map((a) => {
    let id: string;
    do id = `r-${randomBytes(4).toString('hex')}`;
    while (taken.has(id));
    taken.add(id);
    const r: OwnerRequest = { schema: 1, id, ...a, state: 'open' };
    write(dataDir, r);
    open.push(r);
    return r;
  });
}

export interface Asked extends Outcome {
  /** The requests this call stands for: new ones, and open ones that asked the same already. */
  ids: string[];
}

const where = 'in the owner HUD';

/**
 * `lore profile approve [<id>…] --ask --by <agent>`: a request for each unit
 * named, or each one ready for the owner's approval when none is named.
 */
export function askApprove(dataDir: string, set: RepoUnits, queries: string[], by: string | undefined, note?: string, now = new Date()): Asked {
  const problem = problemWithAsker(by, note);
  if (problem) return { ok: false, ids: [], lines: [problem] };
  const status = lockStatus(set.root, set.labels.project);
  const { ledger } = status;
  if (ledger.problems.length) return { ok: false, ids: [], lines: [`${ledger.where}'s history changed, so the owner settles that first (\`lore check\`).`] };
  const held = suspensions(ledger);
  const lines: string[] = [];
  let targets = queries.map((q) => ({ q, unit: lookup(set, q) }));
  const missing = targets.filter((t) => !t.unit).map((t) => `"${t.q}"`);
  if (missing.length) return { ok: false, ids: [], lines: [`No profile or professional ${missing.join(', ')} here: \`lore profile list\` shows what there is.`] };
  if (!queries.length) {
    // What the Staff panel shows as ready for the owner: hired by project.json or held by the lock.
    targets = staffView(set, now).units.filter((u) => u.state === 'ready').map((u) => ({ q: u.ref, unit: set.find(u.ref) }));
    if (!targets.length) return { ok: true, ids: [], lines: ["Nothing is waiting for the owner's approval: `lore profile status` says where things stand."] };
  }
  const all = settleRequests(dataDir, set, now);
  const open = all.filter(OPEN);
  const ids: string[] = [];
  const asks: Omit<OwnerRequest, 'schema' | 'id' | 'state'>[] = [];
  for (const { unit } of targets) {
    const u = unit!;
    if (approvalOf(ledger, u.digest)) {
      lines.push(`${u.ref} is approved at ${shortDigest(u.digest)} already.`);
      continue;
    }
    if (held.has(u.ref)) {
      lines.push(`${u.ref} is suspended: the owner lifts that at a terminal before approving it.`);
      continue;
    }
    const blocked = blockedApproval(set, ledger, u);
    if (blocked) {
      lines.push(`${u.ref} isn't ready for the owner: it ${blocked}.`);
      continue;
    }
    const same = open.find((r) => r.kind === 'approve' && r.ref === u.ref && r.digest === u.digest);
    if (same) {
      ids.push(same.id);
      lines.push(`${u.ref} is asked for already (${same.id}, by ${same.by}): waiting ${where}.`);
      continue;
    }
    asks.push({ kind: 'approve', ref: u.ref, digest: u.digest, by: by!, at: now.toISOString(), ...(note ? { note: note.trim() } : {}) });
  }
  if (open.length + asks.length > MAX_OPEN) {
    return { ok: false, ids, lines: [...lines, `${open.length} requests are open ${where} already, and ${MAX_OPEN} is the most: the owner answers or declines some first.`] };
  }
  for (const r of stage(dataDir, asks, open)) {
    ids.push(r.id);
    lines.push(`Asked the owner to ${askedFor(r)} (${r.id}): waiting ${where}.`);
  }
  return { ok: ids.length > 0, ids, lines };
}

/** `lore profile activate --ask --by <agent>`: a request to activate the plan as it stands now. */
export function askActivate(dataDir: string, set: RepoUnits, by: string | undefined, note?: string, now = new Date()): Asked {
  const problem = problemWithAsker(by, note);
  if (problem) return { ok: false, ids: [], lines: [problem] };
  // Ready as the Staff panel's activation form is: then its key is the one the owner will see.
  const a = staffView(set, now).activation;
  if (a.state === 'current') return { ok: true, ids: [], lines: ['The staff is active as project.json hires it: nothing to activate.'] };
  if (a.state !== 'ready') return { ok: false, ids: [], lines: ['Not ready to activate:', ...a.lines] };
  const plan = previewActivation(set, now);
  if (!('key' in plan) || plan.key !== a.plan.key) return { ok: false, ids: [], lines: ['What activating would do is changing: try again.'] };
  const open = settleRequests(dataDir, set, now).filter(OPEN);
  const same = open.find((r) => r.kind === 'activate' && r.key === plan.key);
  if (same) return { ok: true, ids: [same.id], lines: [`Activating is asked for already (${same.id}, by ${same.by}): waiting ${where}.`] };
  if (open.length >= MAX_OPEN) return { ok: false, ids: [], lines: [`${open.length} requests are open ${where} already, and ${MAX_OPEN} is the most: the owner answers or declines some first.`] };
  const [r] = stage(dataDir, [{ kind: 'activate', key: plan.key, by: by!, at: now.toISOString(), ...(note ? { note: note.trim() } : {}) }], open);
  return {
    ok: true,
    ids: [r.id],
    lines: [...plan.lines, '', `Asked the owner to activate this (${r.id}): waiting ${where}.${plan.loosens.length ? ` It lets go of ${plan.loosens.join(', ')}, which the owner acknowledges on its own.` : ''}`],
  };
}

/** The owner declines a request (or dismisses a stale one), with a note for the agent. Nothing goes in the ledger. */
export function declineRequest(dataDir: string, id: string, note: string | undefined, now = new Date()): Outcome {
  const r = readRequests(dataDir).find((x) => x.id === id);
  if (!r) return { ok: false, lines: [`No request ${id}.`] };
  if (r.state !== 'open' && r.state !== 'stale') return { ok: false, lines: [`${id} was answered already: ${r.state}.`] };
  const text = note?.trim();
  if (text && (/[\r\n]/.test(text) || text.length > MAX_NOTE || hiddenCode(text))) return { ok: false, lines: [`A note is one line of up to ${MAX_NOTE} characters.`] };
  const was = r.state;
  Object.assign(r, { state: 'declined', closed: { at: now.toISOString(), ...(text ? { note: text } : was === 'stale' ? { note: r.closed?.note ? `dismissed: ${r.closed.note}` : 'dismissed' } : {}) } });
  write(dataDir, r);
  return { ok: true, lines: [`Declined: ${askedFor(r)} (${r.id}, asked by ${r.by}).`] };
}

/** How a closed request reads to the agent that asked. */
export function answerOf(r: OwnerRequest): string {
  const what = askedFor(r);
  if (r.state === 'approved' || r.state === 'activated') return `The owner did it: ${what} (${r.id})${r.closed ? `, ${r.closed.note ?? ''} on ${r.closed.at.slice(0, 16).replace('T', ' ')} UTC` : ''}.`;
  if (r.state === 'declined') return `The owner declined: ${what} (${r.id})${r.closed?.note ? `: "${r.closed.note}"` : '.'}`;
  if (r.state === 'stale') return `Stale: ${what} (${r.id}): ${r.closed?.note ?? 'it no longer matches'}. Ask again if it's still wanted.`;
  return `Still waiting ${where}: ${what} (${r.id}).`;
}

/**
 * `--wait`: until the owner answers each of these requests, or the time is
 * up. `load` reads the units afresh, as the owner's answer changes the ledger.
 */
export async function waitForRequests(dataDir: string, ids: string[], load: () => RepoUnits | null, ms = WAIT_MS, every = 1000): Promise<OwnerRequest[]> {
  const until = Date.now() + ms;
  for (;;) {
    let set: RepoUnits | null = null;
    try {
      set = load();
    } catch {
      set = null;
    }
    const mine = settleRequests(dataDir, set).filter((r) => ids.includes(r.id));
    if (!mine.some(OPEN) || Date.now() >= until) return mine;
    await new Promise((r) => setTimeout(r, Math.min(every, Math.max(0, until - Date.now()))));
  }
}

/**
 * For the session brief: what's waiting in the owner HUD, and the answers
 * no brief has reported yet, which are then marked reported.
 */
export function requestLines(dataDir: string, set: RepoUnits | null, cli: string, now = new Date()): string[] {
  const all = set ? settleRequests(dataDir, set, now) : readRequests(dataDir);
  const out: string[] = [];
  const open = all.filter(OPEN);
  if (open.length) {
    const some = open.slice(0, 3).map((r) => `${askedFor(r)} (asked by ${r.by})`);
    out.push(`Requests waiting in the owner HUD: ${open.length}: ${some.join(' · ')}${open.length > 3 ? ` · +${open.length - 3}` : ''}. The owner answers them there (\`${cli} hud --owner\` in their own terminal).`);
  }
  const fresh = all.filter((r) => !OPEN(r) && !r.reported);
  if (fresh.length) {
    out.push(`Answered since the last brief: ${fresh.slice(0, 4).map((r) => answerOf(r)).join(' ')}${fresh.length > 4 ? ` (+${fresh.length - 4}: \`${cli} profile status\`)` : ''}`);
    for (const r of fresh) write(dataDir, { ...r, reported: true });
  }
  return out;
}
