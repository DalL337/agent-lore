// The ledger (docs/plans/profile-system.md, slice 3): lore/profiles/ledger.jsonl,
// one JSON object per line, appended and never rewritten. It records what
// happened to each unit, keyed by digest: reviews, the owner's approvals,
// activations (each carrying the lock it wrote), removals, rollbacks,
// suspensions and upgrades; and, from slice 5, each task moved to a new lock
// and the owner's acts on tasks. A unit's state (reviewed, approved, active,
// suspended) is read from here, never stored in the unit, since that would
// change its digest.
//
// Each line names the hash of a line before it (`prev`), normally the one
// just before. Editing or deleting a line leaves the lines that named it
// pointing at nothing, which reading reports. When lore/ is shared and two
// branches each append, the merged file has two lines naming the same
// earlier line: that's a fork, and it still reads as intact. This makes
// changes to history visible; it doesn't stop someone who rewrites every
// line after the one they changed, and the plan says so (Trust boundaries).

import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { normalizeText } from './digest.ts';
import { TASK_ID } from './project.ts';
import { REF } from './schema.ts';
import { hiddenCode, hiddenInValue } from './units.ts';

export const LEDGER_FILE = 'ledger.jsonl';

export const EVENTS = ['draft', 'review', 'approve', 'activate', 'remove', 'rollback', 'suspend', 'unsuspend', 'upgrade', 'task'] as const;
export type EventName = (typeof EVENTS)[number];
/**
 * What a `task` entry records (slice 5): a task moved to the current lock,
 * or the owner's act on one at a terminal (deciding its scope, reviewing it,
 * settling a conflict raised in it). The task record holds the detail.
 */
export const TASK_ACTS = ['migrate', 'scope', 'review', 'settle'] as const;
export type TaskAct = (typeof TASK_ACTS)[number];
/** Events that write lock.json: each carries the lock it wrote. */
export const LOCKING: ReadonlySet<EventName> = new Set(['activate', 'remove', 'rollback']);

export interface Entry {
  /** When, as an ISO time. */
  at: string;
  event: EventName;
  /** Who: `owner` for the owner's acts (at a terminal, or in the owner HUD), else the agent's id as it gave it. */
  by: string;
  /** Where the owner acted, when it wasn't at a terminal: `hud`, the owner HUD (slice 7). */
  via?: 'hud';
  /** The hash of an earlier line (null on the first). */
  prev: string | null;
  /** The unit (id@version), for unit events; the profile, for remove and upgrade. */
  ref?: string;
  /** For task entries: the task's id, and what happened to it. */
  task?: string;
  act?: TaskAct;
  /** The unit's digest, for unit events. */
  digest?: string;
  verdict?: 'pass' | 'changes';
  note?: string;
  /** Upgrade: the version hired before, and after. */
  from?: string;
  to?: string;
  /** Requirement ids this act let go of, which the owner acknowledged. */
  loosens?: string[];
  /** Locking events: the lock's digest, the lock itself, and project.json as it was. */
  lock?: string;
  state?: unknown;
  project?: unknown;
}

/** An entry as read, with where it is and its own hash. */
export interface Read extends Entry {
  line: number;
  hash: string;
}

export interface Ledger {
  where: string;
  exists: boolean;
  entries: Read[];
  /** The hash of the last line: what the next entry names. */
  head: string | null;
  /** How many lines it has, entries or not. */
  lines: number;
  /** Lines that aren't entries, and history that changed. */
  problems: string[];
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;
export const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,63}$/;
export const SAY_AGENT = 'an id: letters, digits and . _ : @ / -, up to 64 characters';

export const lineHash = (line: string) => `sha256:${createHash('sha256').update(line).digest('hex')}`;

/** What's wrong with an entry's shape, or null. */
function shapeProblem(e: Record<string, unknown>): string | null {
  if (typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at))) return 'no time';
  if (!EVENTS.includes(e.event as EventName)) return `an event LORE doesn't know (${JSON.stringify(e.event)})`;
  if (typeof e.by !== 'string' || (e.by !== 'owner' && !AGENT_ID.test(e.by))) return 'no one named as its author';
  if (e.prev !== null && (typeof e.prev !== 'string' || !DIGEST.test(e.prev))) return 'no link to the line before it';
  const event = e.event as EventName;
  const unitEvent = event === 'draft' || event === 'review' || event === 'approve';
  if ((unitEvent || event === 'suspend' || event === 'unsuspend' || event === 'remove' || event === 'upgrade') && (typeof e.ref !== 'string' || !REF.test(e.ref))) {
    return 'no unit named';
  }
  if (unitEvent && (typeof e.digest !== 'string' || !DIGEST.test(e.digest))) return 'no digest';
  if (event === 'review' && e.verdict !== 'pass' && e.verdict !== 'changes') return 'no verdict';
  if (event === 'task' && (typeof e.task !== 'string' || !TASK_ID.test(e.task) || !TASK_ACTS.includes(e.act as TaskAct))) return 'no task named';
  if (e.verdict !== undefined && e.verdict !== 'pass' && e.verdict !== 'changes') return 'a verdict LORE doesn\'t know';
  if (LOCKING.has(event) && (typeof e.lock !== 'string' || !DIGEST.test(e.lock) || typeof e.state !== 'object' || e.state === null)) return 'no lock';
  if (e.note !== undefined && (typeof e.note !== 'string' || e.note.includes('\n'))) return 'a note that is not one line of text';
  if (e.via !== undefined && (e.via !== 'hud' || e.by !== 'owner')) return 'an act through a channel LORE doesn\'t know';
  if ([e.from, e.to].some((r) => r !== undefined && (typeof r !== 'string' || !REF.test(r)))) return 'an upgrade without exact versions';
  return null;
}

/** Read the ledger in a project's lore/profiles/, and check that its history is whole. */
export function readLedger(projectDir: string, label: string): Ledger {
  const file = path.join(projectDir, LEDGER_FILE);
  const out: Ledger = { where: `${label}/${LEDGER_FILE}`, exists: false, entries: [], head: null, lines: 0, problems: [] };
  if (!existsSync(file)) return out;
  out.exists = true;
  if (!statSync(file).isFile()) return out.problems.push(`${out.where} is not a file`), out;
  let text: string;
  try {
    text = normalizeText(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)));
  } catch {
    return out.problems.push(`${out.where} is not UTF-8 text`), out;
  }
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  out.lines = lines.length;
  const known = new Set<string>();
  lines.forEach((line, i) => {
    const n = i + 1;
    const hash = lineHash(line);
    const say = (what: string) => out.problems.push(`${out.where} line ${n}: ${what}`);
    out.head = hash;
    const hidden = hiddenCode(line);
    if (hidden) return say(`holds a character nobody can see (${hidden.code}), so it could hide text from the owner`), known.add(hash);
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return say('not a JSON entry: the ledger was edited by hand'), known.add(hash);
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return say('not an entry'), known.add(hash);
    const e = raw as Record<string, unknown>;
    const shape = shapeProblem(e);
    if (shape) return say(`not an entry LORE wrote: ${shape}`), known.add(hash);
    const escaped = hiddenInValue(e, '');
    if (escaped) return say(`holds a character nobody can see (${escaped.code}, written as an escape), so it could hide text from the owner`), known.add(hash);
    if (e.prev === null ? n !== 1 : !known.has(e.prev as string)) {
      say(
        e.prev === null
          ? 'starts a second history: lines before it were replaced or removed'
          : "names a line that isn't before it in the ledger: an earlier line was edited, removed or moved",
      );
    }
    known.add(hash);
    out.entries.push({ ...(e as unknown as Entry), line: n, hash });
  });
  return out;
}

/** Add an entry after the ledger's last line; the entry as written, with its hash. */
export function appendEntry(projectDir: string, ledger: Ledger, entry: Omit<Entry, 'prev'>): Read {
  const full: Entry = { ...entry, prev: ledger.head };
  // Keys in a fixed order, so the line reads the same way every time.
  const ordered = Object.fromEntries(
    ['at', 'event', 'by', 'via', 'ref', 'task', 'act', 'digest', 'verdict', 'note', 'from', 'to', 'loosens', 'lock', 'state', 'project', 'prev']
      .filter((k) => full[k as keyof Entry] !== undefined)
      .map((k) => [k, full[k as keyof Entry]]),
  );
  const line = JSON.stringify(ordered);
  const file = path.join(projectDir, LEDGER_FILE);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  appendFileSync(file, `${before && !before.endsWith('\n') ? '\n' : ''}${line}\n`);
  ledger.lines += 1;
  const read: Read = { ...full, line: ledger.lines, hash: lineHash(line) };
  ledger.entries.push(read);
  ledger.head = read.hash;
  ledger.exists = true;
  return read;
}

// ── What the ledger says ─────────────────────────────────────────────

/** Reviews of exactly this digest, oldest first. */
export const reviewsOf = (ledger: Ledger, digest: string) => ledger.entries.filter((e) => e.event === 'review' && e.digest === digest);

/** The owner's approval of exactly this digest (the latest), or undefined. */
export const approvalOf = (ledger: Ledger, digest: string) =>
  ledger.entries.findLast((e) => e.event === 'approve' && e.digest === digest && e.by === 'owner');

/** Who drafted this unit, when `lore profile new` recorded it. */
export const authorOf = (ledger: Ledger, ref: string) => ledger.entries.findLast((e) => e.event === 'draft' && e.ref === ref)?.by;

/** Units suspended and not since lifted: ref → the suspension. */
export function suspensions(ledger: Ledger): Map<string, Read> {
  const out = new Map<string, Read>();
  for (const e of ledger.entries) {
    if (e.event === 'suspend') out.set(e.ref!, e);
    if (e.event === 'unsuspend') out.delete(e.ref!);
  }
  return out;
}

/** The entries that wrote a lock, oldest first. */
export const lockings = (ledger: Ledger) => ledger.entries.filter((e) => LOCKING.has(e.event));
