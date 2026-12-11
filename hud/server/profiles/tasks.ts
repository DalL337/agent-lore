// Tasks (docs/plans/profile-system.md, slice 5): the hired staff applied to
// one piece of work. `lore task open` matches the work's declared paths and
// kind against every active role's scope and writes .lore/tasks/<id>.json:
// the roles that apply, each requirement, deliverable and review with its
// status, the units pinned at their digests, and who produced the work. The
// task then moves through `status`, `check` (LORE runs the built-in checks,
// checks.ts), `review`, `rescope`, `conflict` and `migrate` to `close`, which
// runs the checks again and refuses while any must is open. The HUD's
// done-column refusal and lore/scripts/profile-check.mjs read the same
// records.
//
// A record is private, like the board (D3), and edited only by `lore task`.
// Every change is an event in the record, each naming the hash of the one
// before, and each item's status must be the one its events give; closing
// seals the record with a hash of it. An edit by hand shows, to `lore task
// show`, `lore check` and the guard. Like the ledger, this makes an edit
// visible; it doesn't stop someone who rewrites every hash after it.
//
// Identity is self-reported (Risks): agents give their own --by. A review
// counts when its reviewer's primary identity differs from everyone who
// worked on the task (D2); a sub-agent's id is its parent's with a segment
// holding `--` (memory §3), so it shares its parent's primary identity.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkableFiles, runBuiltin } from './checks.ts';
import { canonicalJson, normalizeText, shortDigest } from './digest.ts';
import { globsOverlap } from './glob.ts';
import { AGENT_ID, appendEntry, lockings, SAY_AGENT, suspensions, type Ledger, type Read } from './ledger.ts';
import { asLock, lockDigest, lockStatus, type Lock, type LockRole, type LockStatus } from './lock.ts';
import type { Gate, Outcome } from './lifecycle.ts';
import { emptyConfig, projectFromLedger, SAY_TASK, TASK_ID, type ProjectConfig, type ProjectFile } from './project.ts';
import { resolve, type Resolution, type Ruling } from './resolve.ts';
import { ITEM_ID, MAX_TEXT, order, repoPath, SAY_SLUG, SLUG, type Unit } from './schema.ts';
import { hiddenCode, type RepoUnits } from './units.ts';

export const TASKS_DIR = 'tasks';
export const STATUSES = ['pending', 'satisfied', 'failed', 'blocked', 'n/a', 'excepted'] as const;
export type Status = (typeof STATUSES)[number];
/** What keeps a must open: close refuses while one is. */
const OPEN: ReadonlySet<Status> = new Set(['pending', 'failed', 'blocked']);
const MARK: Record<Status, string> = { pending: '○', satisfied: '✓', failed: '✗', blocked: '⊘', 'n/a': '–', excepted: '≈' };
const MAX_PATHS = 20;
const MAX_GLOB = 200;

// ── The record ──────────────────────────────────────────────────────

export interface TaskRole {
  key: string;
  role: string;
  profile: string;
  professional: string;
  /** Its units as the task pinned them: the profile, then the professional and what it extends. */
  units: { ref: string; digest: string }[];
  /** Why it's on the task: the scope it matched, or who added it. */
  why: string;
  /** Roles that review its work; empty means a peer, another agent working as this role. */
  reviewedBy: string[];
  capabilities: string[];
  /** Why its work can't go ahead, as pinned when the task opened, was rescoped, or moved. */
  blocked: string[];
}

export interface TaskItem {
  id: string;
  /**
   * A requirement or deliverable of a role; an obligation (a review its
   * professional declares, by a peer or the owner); or a review, of one
   * role's work by the roles that review it.
   */
  sort: 'requirement' | 'deliverable' | 'obligation' | 'review';
  level: 'must' | 'should';
  text: string;
  /** How it's settled: evidence, review, owner, builtin:<name> (LORE runs it), validator:<id>. */
  check: string;
  /** The unit it comes from; for a review, the role whose work it reviews. */
  from: string;
  /** The roles on the task that carry it. */
  roles: string[];
  /** For a review: the roles whose members review. */
  reviewers?: string[];
  waivable?: boolean;
  args?: Record<string, string>;
  decisions?: Ruling[];
  status: Status;
  evidence?: string;
  reason?: string;
  by?: string;
  at?: string;
}

/** A conflict an agent met while working, which blocks the roles it touches until the owner decides. */
export interface TaskConflict {
  n: number;
  between: [string, string];
  roles: string[];
  note: string;
  by: string;
  at: string;
  settled?: { at: string; decision: string };
}

type Recorded = Pick<TaskItem, 'status' | 'evidence' | 'reason'>;

export interface TaskEvent {
  at: string;
  by: string;
  event: 'open' | 'rescope' | 'migrate' | 'status' | 'check' | 'review' | 'conflict' | 'settle' | 'close';
  /** The statuses it set: every item's, for open, rescope and migrate. */
  set?: Record<string, Recorded>;
  as?: string;
  verdict?: 'pass' | 'changes';
  note?: string;
  /** The lock the task moved to. */
  lock?: string;
  /** The hash of the event before it (null on the first). */
  prev: string | null;
}

export interface TaskRecord {
  schema: 1;
  id: string;
  /** The board card it's linked to. */
  card?: string;
  opened: string;
  /** Who produced the work: the agent that opened it. */
  by: string;
  /** Everyone who changed its scope or set a status, the producer first: none of them can review it (D2). */
  workers: string[];
  /** The branch it was opened or last rescoped on. */
  branch: string | null;
  paths: string[];
  kind?: string;
  /** Roles added beyond what the scope requires. */
  added: string[];
  /** Roles the owner dropped, at a terminal. */
  dropped: string[];
  /** What the owner decided the task goes ahead with: kind:<k>, unscoped. */
  accepted: string[];
  /** The lock it's pinned to. */
  lock: { digest: string; activated: string };
  roles: TaskRole[];
  items: TaskItem[];
  /** Why the task as a whole waits for the owner: kind:<k>, unscoped. */
  blocks: string[];
  conflicts: TaskConflict[];
  closed: { at: string; by: string; seal: string } | null;
  events: TaskEvent[];
}

/** A hash of the value as it's written to disk: through JSON first, so a key left undefined in memory hashes as the file reads. */
const hashOf = (value: unknown) => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(value)))).digest('hex')}`;
/** The hash a closed record carries: of everything in it, its own seal left blank. */
export const sealOf = (r: TaskRecord) => hashOf({ ...r, closed: r.closed ? { ...r.closed, seal: '' } : null });

/** What an id's primary identity is: a sub-agent acts under its parent's (memory §3). */
export function primaryOf(id: string): string {
  const segments = id.split('/');
  const i = segments.findIndex((s) => s.includes('--'));
  return i <= 0 ? id : segments.slice(0, i).join('/');
}

/** Why `reviewer` can't review work these agents did, or null (D2). The owner always can. */
export function notIndependent(reviewer: string, workers: string[]): string | null {
  if (reviewer === 'owner') return null;
  const mine = primaryOf(reviewer);
  const same = workers.find((w) => w !== 'owner' && primaryOf(w) === mine);
  if (!same) return null;
  if (same === reviewer) return `${reviewer} worked on this task, so its review has to come from someone else`;
  return `${reviewer} acts under ${mine}${same === mine ? ', which' : `, as ${same} does, and ${same}`} worked on this task: a sub-agent reviews under its parent's identity, so it doesn't count`;
}

// ── Reading and writing ─────────────────────────────────────────────

export interface TaskFile {
  file: string;
  id: string;
  record: TaskRecord | null;
  /** Why it can't be read as a record, or what doesn't add up in it. */
  problems: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Is `raw` shaped like a record LORE wrote? The problem, or null. */
function shapeProblem(raw: unknown): string | null {
  if (!isObject(raw)) return 'not a JSON object';
  if (raw.schema !== 1) return `schema ${JSON.stringify(raw.schema)}, and this LORE reads schema 1`;
  if (typeof raw.id !== 'string' || typeof raw.by !== 'string' || typeof raw.opened !== 'string') return 'no id, producer or opening time';
  for (const key of ['workers', 'paths', 'added', 'dropped', 'accepted', 'blocks']) if (!Array.isArray(raw[key])) return `no ${key} list`;
  if (!Array.isArray(raw.roles) || !raw.roles.every((r) => isObject(r) && typeof r.key === 'string' && Array.isArray(r.blocked) && Array.isArray(r.units))) return 'no list of roles';
  if (!Array.isArray(raw.items) || !raw.items.every((i) => isObject(i) && typeof i.id === 'string' && STATUSES.includes(i.status as Status) && (i.level === 'must' || i.level === 'should') && Array.isArray(i.roles))) {
    return 'no list of items with their statuses';
  }
  if (!Array.isArray(raw.conflicts) || !Array.isArray(raw.events) || !raw.events.every((e) => isObject(e) && typeof e.event === 'string')) return 'no events';
  if (!isObject(raw.lock) || typeof raw.lock.digest !== 'string') return 'no lock';
  if (raw.closed !== null && !(isObject(raw.closed) && typeof raw.closed.seal === 'string')) return 'a closing without its seal';
  return null;
}

/**
 * What doesn't add up in a record: its events' chain, each item's status
 * against the events that set it, and a closed record's seal and musts.
 * Empty for a record only `lore task` wrote.
 */
export function recordProblems(r: TaskRecord): string[] {
  const out: string[] = [];
  let prev: string | null = null;
  const replay = new Map<string, Recorded>();
  r.events.forEach((e, i) => {
    if (e.prev !== prev) out.push(`event ${i + 1} (${e.event}) doesn't follow the one before it: events were edited, removed or reordered`);
    prev = hashOf(e);
    if (e.event === 'open' || e.event === 'rescope' || e.event === 'migrate') replay.clear();
    for (const [id, s] of Object.entries(e.set ?? {})) replay.set(id, s);
  });
  if (r.events[0]?.event !== 'open') out.push("its first event isn't its opening");
  const same = (a: Recorded | undefined, b: TaskItem) => a !== undefined && a.status === b.status && (a.evidence ?? null) === (b.evidence ?? null) && (a.reason ?? null) === (b.reason ?? null);
  const edited = r.items.filter((i) => !same(replay.get(i.id), i)).map((i) => i.id);
  const gone = [...replay.keys()].filter((id) => !r.items.some((i) => i.id === id));
  if (edited.length) out.push(`${edited.join(', ')}: the status in the record isn't the one its events set, so it was edited by hand`);
  if (gone.length) out.push(`${gone.join(', ')}: in its events, not in the record, so the record was edited by hand`);
  if (r.closed) {
    if (r.events.at(-1)?.event !== 'close') out.push('it reads as closed, but `lore task close` didn\'t close it: the gate was skipped');
    else if (sealOf(r) !== r.closed.seal) out.push('it changed after it closed');
    const open = r.items.filter((i) => i.level === 'must' && OPEN.has(i.status));
    if (open.length) out.push(`it reads as closed with ${open.length} must${open.length === 1 ? '' : 's'} open (${open.map((i) => `${i.id} ${i.status}`).join(', ')}): the gate was skipped`);
  }
  return out;
}

export function readTask(file: string): TaskFile {
  const id = path.basename(file, '.json');
  const out: TaskFile = { file, id, record: null, problems: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(normalizeText(readFileSync(file, 'utf8')));
  } catch (err) {
    out.problems.push(`can't be read: ${(err as Error).message}`);
    return out;
  }
  const shape = shapeProblem(raw);
  if (shape) {
    out.problems.push(`isn't a task record LORE wrote (${shape})`);
    return out;
  }
  out.record = raw as TaskRecord;
  if (out.record.id !== id) out.problems.push(`holds task ${out.record.id}, not ${id}: the file was renamed or edited by hand`);
  out.problems.push(...recordProblems(out.record));
  return out;
}

/** Every task record in a folder, by id. */
export function readTasks(dir: string): TaskFile[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort(order)
    .map((f) => readTask(path.join(dir, f)));
}

function writeTask(dir: string, r: TaskRecord): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${r.id}.json`);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(r, null, 2)}\n`);
  renameSync(temp, file);
}

/** Add an event, naming the one before it. */
function record(r: TaskRecord, event: Omit<TaskEvent, 'prev'>): void {
  const last = r.events.at(-1);
  r.events.push({ ...event, prev: last ? hashOf(last) : null });
}

const snapshot = (items: TaskItem[]): Record<string, Recorded> =>
  Object.fromEntries(items.map((i) => [i.id, { status: i.status, ...(i.evidence !== undefined ? { evidence: i.evidence } : {}), ...(i.reason !== undefined ? { reason: i.reason } : {}) }]));

// ── The staff a task works under ────────────────────────────────────

/** A lock the owner activated, read back from the ledger with the project.json it was activated with. */
interface Staff {
  lock: Lock;
  digest: string;
  /** The ledger line that wrote it. */
  line: number;
  project: ProjectConfig;
  /** What the locked project.json and the locked units resolve to; a unit whose files changed is left out. */
  res: Resolution;
  /** Locked units whose files no longer match the lock. */
  changed: Set<string>;
}

/** The lock the ledger recorded with this digest, resolved against lore/profiles/ as it is. A problem, when it can't be. */
function staffAt(set: RepoUnits, status: LockStatus, digest: string): Staff | string {
  const entry = lockings(status.ledger).findLast((e) => e.lock === digest);
  if (!entry) return `the lock ${shortDigest(digest)} isn't in ${status.ledger.where}`;
  const lock = asLock(entry.state);
  if (!lock || lockDigest(lock) !== digest) return `${status.ledger.where} line ${entry.line} doesn't hold the lock it names`;
  let file: ProjectFile = { where: `${set.labels.project}/project.json`, exists: false, digest: '', config: null, issues: [] };
  if (entry.project !== undefined && entry.project !== null) {
    file = projectFromLedger(entry.project, set.labels.project, set.reserved);
    if (!file.config) return `project.json as the owner activated it (${status.ledger.where} line ${entry.line}) doesn't read: ${file.issues.map((i) => i.message).join('; ')}`;
  }
  const approved = new Map(lock.units.map((u) => [u.ref, u.digest]));
  // lore/profiles/ only, as lockStatus reads it: activation copied every locked unit there.
  const here = (ref: string) => set.units.find((u) => u.ref === ref && u.origin === 'project');
  const changed = new Set(lock.units.filter((u) => here(u.ref)?.digest !== u.digest).map((u) => u.ref));
  const find = (ref: string): Unit | undefined => (approved.has(ref) && !changed.has(ref) ? here(ref) : undefined);
  return { lock, digest, line: entry.line, project: file.config ?? emptyConfig(), res: resolve({ find }, file), changed };
}

/** The current lock, when the ledger vouches for it; else why a task can't rely on it. */
function currentStaff(set: RepoUnits, status: LockStatus): Staff | string {
  if (!status.file.lock) return status.file.problem ?? 'no lock';
  if (status.integrity.length) {
    return `the lock or its ledger isn't what LORE wrote, so nothing says what the owner approved (${status.integrity[0]}). \`lore check\` lists it; the owner settles it`;
  }
  return staffAt(set, status, status.file.digest);
}

/** Which of a role's scope rules a task's paths and kind meet: none means it doesn't apply. */
function scopeHits(role: LockRole, paths: string[], kind: string | undefined): string[] {
  const hit = role.scope.paths.filter((g) => paths.some((p) => globsOverlap(p, g)));
  return [...(hit.length ? [`paths ${hit.join(', ')}`] : []), ...(kind && role.scope.kinds.includes(kind) ? [`kind ${kind}`] : [])];
}

/** A role as people name it: its name, or its key when two profiles on the task use the name. */
export function labeller(keys: string[]): (key: string) => string {
  const name = (key: string) => key.slice(key.indexOf('#') + 1);
  const count = new Map<string, number>();
  for (const k of keys) count.set(name(k), (count.get(name(k)) ?? 0) + 1);
  return (key) => ((count.get(name(key)) ?? 0) > 1 ? key : name(key));
}

/** A role named by the user (its name, or its key), among these. */
function findRole(roles: LockRole[], name: string): LockRole | string {
  const exact = roles.find((r) => r.key === name);
  if (exact) return exact;
  const named = roles.filter((r) => r.role === name);
  if (named.length === 1) return named[0];
  if (named.length > 1) return `${name} is a role in more than one profile: name it by its key (${named.map((r) => r.key).join(', ')})`;
  return `no active role is called ${name}: the staff is ${roles.map((r) => r.role).join(', ') || 'empty'}`;
}

interface Scope {
  paths: string[];
  kind?: string;
  added: string[];
  dropped: string[];
  accepted: string[];
  /** Roles the task already has: an agent can't drop one. */
  kept: TaskRole[];
}

/** The roles, items and blocks a scope gives under `staff`, carrying the statuses of items that didn't change. */
function compose(staff: Staff, scope: Scope, by: string, earlier: TaskItem[] = []): Pick<TaskRecord, 'roles' | 'items' | 'blocks'> {
  const { lock, res, project, changed } = staff;
  const why = new Map<string, string>();
  for (const r of lock.roles) {
    const hits = scopeHits(r, scope.paths, scope.kind);
    if (hits.length) why.set(r.key, hits.join(' · '));
  }
  for (const key of scope.added) if (!why.has(key) && lock.roles.some((r) => r.key === key)) why.set(key, `added by ${by}`);
  for (const r of scope.kept) if (!why.has(r.key) && lock.roles.some((l) => l.key === r.key)) why.set(r.key, `${r.why}; kept: only the owner drops a role`);
  for (const key of scope.dropped) why.delete(key);

  // A role is read from the resolution only when none of its units changed: a changed base would leave it half there.
  const resolvedOf = (key: string) => {
    const l = lock.roles.find((r) => r.key === key);
    return l && !l.units.some((u) => changed.has(u)) ? res.roles.find((r) => r.key === key) : undefined;
  };
  const roles: TaskRole[] = [];
  for (const l of lock.roles.filter((r) => why.has(r.key))) {
    const resolved = resolvedOf(l.key);
    const digests = new Map(lock.units.map((u) => [u.ref, u.digest]));
    const blocked = [
      ...l.units.filter((u) => changed.has(u)).map((u) => `changed:${u}`),
      ...(resolved ? resolved.blocked : []),
      ...(resolved ? resolved.capabilities.filter((c) => !project.capabilities.includes(c)).map((c) => `capability:${c}`) : []),
    ];
    if (!resolved && !blocked.length) blocked.push('unresolved');
    roles.push({
      key: l.key,
      role: l.role,
      profile: l.profile,
      professional: l.professional,
      units: l.units.map((ref) => ({ ref, digest: digests.get(ref) ?? '' })),
      why: why.get(l.key)!,
      reviewedBy: resolved?.reviewedBy ?? [],
      capabilities: resolved?.capabilities ?? [],
      blocked: [...new Set(blocked)].sort(order),
    });
  }

  const items = new Map<string, TaskItem>();
  const add = (item: Omit<TaskItem, 'status' | 'roles'>, role: string) => {
    const had = items.get(item.id);
    if (had) {
      if (!had.roles.includes(role)) had.roles.push(role);
      if (item.level === 'must') had.level = 'must';
      return;
    }
    items.set(item.id, { ...item, roles: [role], status: 'pending' });
  };
  const content = (id: string, from: string) => res.requirements.find((q) => q.id === id && q.from === from);
  for (const role of roles) {
    const resolved = resolvedOf(role.key);
    if (!resolved) {
      // Its units changed since approval: the ids as locked, their text no longer to be relied on.
      const unitIds = new Set(role.units.map((u) => u.ref.slice(0, u.ref.indexOf('@'))));
      for (const q of lock.requirements.filter((q) => unitIds.has(ITEM_ID.exec(q.id)?.[1] ?? ''))) {
        add({ id: q.id, sort: 'requirement', level: q.level, text: "changed since the owner approved it: don't rely on its text until they approve it again", check: 'unknown', from: q.id.split(':')[0] }, role.key);
      }
      continue;
    }
    for (const c of resolved.requirements) {
      const q = content(c.id, c.from);
      if (!q) continue;
      add(
        {
          id: q.id,
          sort: 'requirement',
          level: c.level,
          text: q.text,
          check: q.check,
          from: q.from,
          waivable: q.waivable,
          ...(q.args ? { args: q.args } : {}),
          ...(q.decisions.length ? { decisions: q.decisions } : {}),
        },
        role.key,
      );
    }
    for (const d of resolved.deliverables) add({ id: d.id, sort: 'deliverable', level: 'must', text: d.text, check: 'evidence', from: d.from }, role.key);
    for (const v of resolved.reviews) add({ id: v.id, sort: 'obligation', level: 'must', text: v.text, check: v.by === 'owner' ? 'owner' : 'review', from: v.from }, role.key);
  }
  // A profile's own requirements apply across its roles on the task.
  for (const p of res.profiles) {
    const mine = roles.filter((r) => r.profile === p.ref && resolvedOf(r.key));
    for (const c of p.requirements) {
      const q = content(c.id, c.from);
      if (!q) continue;
      for (const role of mine) add({ id: q.id, sort: 'requirement', level: c.level, text: q.text, check: q.check, from: q.from, waivable: q.waivable, ...(q.args ? { args: q.args } : {}), ...(q.decisions.length ? { decisions: q.decisions } : {}) }, role.key);
    }
  }
  // The review of each role's work: by the roles its profile names, else by a peer (D2).
  const label = labeller(roles.map((r) => r.key));
  for (const role of roles) {
    const mine = [...items.values()].filter((i) => i.roles.includes(role.key));
    const peer = mine.some((i) => i.check === 'review');
    if (!role.reviewedBy.length && !peer) continue;
    const reviewers = role.reviewedBy.length ? role.reviewedBy : [role.key];
    items.set(`review(${label(role.key)})`, {
      id: `review(${label(role.key)})`,
      sort: 'review',
      level: 'must',
      text: `${label(role.key)}'s work on this task, reviewed by ${reviewers.map((k) => (k === role.key ? `another ${label(k)}` : label(k))).join(' or ')}: someone other than whoever worked on it, or the owner`,
      check: 'review',
      from: role.key,
      roles: [role.key],
      reviewers,
      status: 'pending',
    });
  }

  // What each item starts at: pinned blocks first, then what it was before, if it's unchanged.
  const blockedRoles = new Map(roles.filter((r) => r.blocked.length).map((r) => [r.key, r.blocked]));
  const before = new Map(earlier.map((i) => [i.id, i]));
  const sameContent = (a: TaskItem, b: TaskItem) =>
    a.text === b.text && a.check === b.check && a.level === b.level && a.sort === b.sort && JSON.stringify(a.args ?? null) === JSON.stringify(b.args ?? null);
  for (const item of items.values()) {
    item.roles.sort(order);
    const open = item.roles.filter((k) => !blockedRoles.has(k));
    if (!open.length) {
      Object.assign(item, { status: 'blocked', reason: [...new Set(item.roles.flatMap((k) => blockedRoles.get(k)!))].map(sayBlock).join('; ') });
      continue;
    }
    if (item.check.startsWith('validator:')) {
      Object.assign(item, { status: 'blocked', reason: `${item.check.slice(10)} is an executable validator, and LORE runs none until it's trusted (D4)` });
      continue;
    }
    // What someone set carries over (a built-in check's result too, until it runs again); what LORE set (pending, a pinned block) is worked out again.
    const was = before.get(item.id);
    if (was && sameContent(was, item) && was.by !== undefined) {
      for (const k of ['status', 'evidence', 'reason', 'by', 'at'] as const) if (was[k] !== undefined) (item as unknown as Record<string, unknown>)[k] = was[k];
    }
  }

  const blocks: string[] = [];
  if (scope.kind && !lock.roles.some((r) => r.scope.kinds.includes(scope.kind!))) blocks.push(`kind:${scope.kind}`);
  if (!roles.length && project.unscoped === 'ask') blocks.push('unscoped');
  return {
    roles,
    items: [...items.values()].sort((a, b) => order(a.sort === 'review' ? '~' : a.id, b.sort === 'review' ? '~' : b.id) || order(a.id, b.id)),
    blocks: blocks.filter((b) => !scope.accepted.includes(b)),
  };
}

/** A pinned block, as a reason. */
export function sayBlock(b: string): string {
  const [kind, ...rest] = b.split(':');
  const what = rest.join(':');
  if (kind === 'changed') return `${what} changed since the owner approved it`;
  if (kind === 'capability') return `the role needs ${what}, which project.json's capabilities don't list`;
  if (kind === 'unset') return `${what} has no value`;
  if (kind === 'unresolved') return "the role doesn't resolve from the locked units";
  if (kind === 'version' || kind === 'parameter' || kind === 'declared') return `the conflict ${b} is open`;
  return b;
}

/** A task-level block, as a reason. */
function sayTaskBlock(b: string, staff?: Lock): string {
  if (b === 'unscoped') return "no active role's scope covers it, and project.json asks the owner to decide such tasks (\"unscoped\": \"ask\")";
  const kinds = [...new Set(staff?.roles.flatMap((r) => r.scope.kinds) ?? [])].sort(order);
  return `no active role knows the kind ${b.slice(5)}${kinds.length ? ` (they know ${kinds.join(', ')})` : ''}`;
}

// ── What's open ─────────────────────────────────────────────────────

/** Why each role's work is blocked now, beyond what was pinned: a suspended unit, a conflict raised in the task. */
function liveBlocks(r: TaskRecord, held: Map<string, Read>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const push = (key: string, why: string) => out.set(key, [...(out.get(key) ?? []), why]);
  for (const role of r.roles) {
    for (const u of role.units) {
      const s = held.get(u.ref);
      if (s) push(role.key, `${u.ref} is suspended (${s.at.slice(0, 10)}, ${s.by}${s.note ? `: ${s.note}` : ''}); a fixed version reaches the task through \`lore task migrate ${r.id}\``);
    }
  }
  for (const c of r.conflicts) if (!c.settled) for (const key of c.roles) push(key, `conflict #${c.n} (${c.between.join(' ~ ')}) waits for the owner`);
  return out;
}

/** What keeps a task from closing, one line each; empty when it can close. */
export function openFor(r: TaskRecord, held: Map<string, Read> = new Map()): string[] {
  const label = labeller(r.roles.map((x) => x.key));
  const out = r.blocks.map((b) => `the task: ${sayTaskBlock(b)}; the owner decides (\`lore task rescope ${r.id} --by owner\`)`);
  for (const [key, why] of liveBlocks(r, held)) out.push(`${label(key)}: ${why.join('; ')}`);
  for (const i of r.items) if (i.level === 'must' && OPEN.has(i.status)) out.push(`${i.id}: ${i.status}${i.reason ? ` (${i.reason})` : ''}`);
  return out;
}

// ── Describing a task ───────────────────────────────────────────────

const reviewersOf = (r: TaskRecord) => [...new Set(r.items.filter((i) => i.sort === 'review').flatMap((i) => i.reviewers ?? []))].sort(order);
const labels = (r: TaskRecord) => labeller([...new Set([...r.roles.map((x) => x.key), ...reviewersOf(r)])]);

/** What an agent appends to its CLAIM line (orchestration §2). */
export function claimSuffix(r: TaskRecord): string {
  const label = labels(r);
  if (!r.roles.length) return `— task: ${r.id} (core rules only)`;
  const reviewers = reviewersOf(r);
  return `— task: ${r.id} (staff: ${r.roles.map((x) => label(x.key)).join(', ')}${reviewers.length ? `; review: ${reviewers.map(label).join(', ')}` : ''})`;
}

function header(r: TaskRecord): string[] {
  const state = r.closed ? `closed ${r.closed.at.slice(0, 10)} by ${r.closed.by}` : 'open';
  return [
    `Task ${r.id} · ${state} · opened ${r.opened.slice(0, 10)} by ${r.by}${r.branch ? ` on ${r.branch}` : ''}${r.card ? ` · card ${r.card}` : ''}`,
    `Scope: paths ${r.paths.join(', ')}${r.kind ? ` · kind ${r.kind}` : ''} · under the lock of ${r.lock.activated.slice(0, 10)} (${shortDigest(r.lock.digest)})`,
  ];
}

function staffLines(r: TaskRecord): string[] {
  const label = labels(r);
  if (!r.roles.length) return ["Staff: none. No active role's scope covers this work, so it runs on core rules alone."];
  const lines = ['Staff:', ...r.roles.map((x) => `  ${label(x.key)} · ${x.professional} · ${x.why}${x.blocked.length ? ` · blocked: ${x.blocked.map(sayBlock).join('; ')}` : ''}`)];
  const reviews = r.items.filter((i) => i.sort === 'review');
  if (reviews.length) {
    const by = (i: TaskItem) => i.reviewers!.map((k) => (k === i.from ? `another ${label(k)}` : label(k))).join(' or ');
    const workers = r.workers.filter((w) => w !== 'owner');
    lines.push(`Review: ${reviews.map((i) => `${by(i)} reviews ${label(i.from)}`).join('; ')}. A reviewer is someone other than ${workers.join(', ') || 'whoever worked on it'} and their sub-agents, or the owner (D2).`);
  }
  return lines;
}

const ids = (items: TaskItem[]) => items.map((i) => i.id).join(', ');

/** The few lines an agent keeps in its context when it opens a task: ids, not text (Risks: bloat). */
function compact(r: TaskRecord, held: Map<string, Read>, lock?: Lock): string[] {
  const musts = r.items.filter((i) => i.level === 'must' && i.status !== 'blocked');
  const shoulds = r.items.filter((i) => i.level === 'should' && i.status !== 'blocked');
  const blocked = r.items.filter((i) => i.status === 'blocked');
  const lines = [...header(r), ...staffLines(r)];
  if (musts.length) lines.push(`Must (${musts.length}): ${ids(musts)}`);
  if (shoulds.length) lines.push(`Should (${shoulds.length}): ${ids(shoulds)}`);
  for (const i of blocked) lines.push(`Blocked: ${i.id}: ${i.reason}`);
  for (const b of r.blocks) lines.push(`Blocked: the task: ${sayTaskBlock(b, lock)}. The owner decides: \`lore task rescope ${r.id} --by owner\`, at a terminal.`);
  for (const [key, why] of liveBlocks(r, held)) lines.push(`Blocked: ${labels(r)(key)}: ${why.join('; ')}`);
  return lines;
}

/** Everything in the record: each item's text, status and evidence. */
function full(r: TaskRecord, held: Map<string, Read>): string[] {
  const lines = [...header(r), ...staffLines(r)];
  for (const b of r.blocks) lines.push(`Blocked: the task: ${sayTaskBlock(b)}. The owner decides: \`lore task rescope ${r.id} --by owner\`, at a terminal.`);
  for (const [key, why] of liveBlocks(r, held)) lines.push(`Blocked now: ${labels(r)(key)}: ${why.join('; ')}`);
  if (r.items.length) lines.push('Items:');
  for (const i of r.items) {
    lines.push(`  ${MARK[i.status]} ${i.id} · ${i.level} · ${i.sort === 'requirement' ? i.check : `${i.sort}, ${i.check}`} · ${i.status}${i.by ? ` (${i.by}, ${i.at?.slice(0, 10)})` : ''}`);
    lines.push(`      ${i.text}`);
    for (const d of i.decisions ?? []) lines.push(`      the owner decided ${d.decided} (${d.between.join(' ~ ')}): ${d.decision}`);
    if (i.args) lines.push(`      checks ${Object.entries(i.args).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (i.evidence) lines.push(`      evidence: ${i.evidence}`);
    if (i.reason) lines.push(`      ${i.status === 'n/a' ? 'why' : 'reason'}: ${i.reason}`);
  }
  for (const c of r.conflicts) {
    lines.push(`Conflict #${c.n}: ${c.between.join(' ~ ')} (${c.by}, ${c.at.slice(0, 10)}): ${c.note}${c.settled ? ` · decided ${c.settled.at.slice(0, 10)}: ${c.settled.decision}` : ' · waits for the owner'}`);
  }
  lines.push(`Claim suffix: ${claimSuffix(r)}`);
  return lines;
}

// ── Acting on tasks ─────────────────────────────────────────────────

export interface TaskAct {
  set: RepoUnits;
  gate: Gate;
  /** Where task records live: <data folder>/tasks/, private like the board (D3). */
  tasksDir: string;
  /** The board, for linking a card. */
  boardPath?: string;
  /** The checkout the command runs in: its branch is recorded. */
  here: string;
  now?: () => Date;
}

const timeOf = (act: TaskAct) => (act.now?.() ?? new Date()).toISOString();
const refuse = (...lines: string[]): Outcome => ({ ok: false, lines });
const slash = (p: string) => p.split(path.sep).join('/');
const shown = (act: TaskAct, file: string) => {
  const rel = path.relative(act.here, file);
  return slash(rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.resolve(file));
};

function branchOf(dir: string): string | null {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim() || null;
  } catch {
    return null; // a detached HEAD, or not a repository
  }
}

/** Text an agent gives for a record: one line, short, nothing hidden. */
function lineProblem(value: string | undefined, flag: string): string | null {
  if (value === undefined) return null;
  if (!value.trim()) return `${flag} is empty`;
  if (value.length > MAX_TEXT) return `${flag} is longer than ${MAX_TEXT} characters: keep it short, and point to the detail`;
  if (/[\r\n]/.test(value)) return `${flag} runs over more than one line: printed for the owner, a second line could pass for LORE's own`;
  const hidden = hiddenCode(value);
  return hidden ? `${flag} holds a character nobody can see or a control character (${hidden.code})` : null;
}

/** Who acts: an agent's id, or the owner at a terminal. */
function byProblem(by: string | undefined, gate: Gate): string | null {
  if (!by) return '--by names who acts: your agent id (the one registered for this session), or owner at a terminal.';
  if (by === 'owner') return gate.terminal ? null : "--by owner needs the owner's terminal: an agent gives its own id.";
  return AGENT_ID.test(by) ? null : `--by is ${SAY_AGENT}.`;
}

/** Globs a task declares: relative to the repository, inside it, nothing hidden. */
function readPaths(text: string | undefined): string[] | string {
  if (!text?.trim()) return '--paths names where the work is: globs relative to the repository, comma-separated (levels/forest/**).';
  const paths = [...new Set(text.split(',').map((s) => s.trim()).filter(Boolean))];
  if (paths.length > MAX_PATHS) return `--paths names ${paths.length} globs: up to ${MAX_PATHS}. A wider glob covers more.`;
  for (const p of paths) {
    if (p.length > MAX_GLOB) return `--paths: ${p.slice(0, 40)}… is longer than ${MAX_GLOB} characters.`;
    const hidden = hiddenCode(p);
    if (hidden) return `--paths: a glob holds a character nobody can see (${hidden.code}).`;
    if (!repoPath(p)) return `--paths: ${p} must be relative to the repository, with forward slashes, and stay inside it.`;
  }
  return paths;
}

/** The session registry's word on an id, where LORE can read one: the bundled web's lore/memory/agents/<platform>.md (memory §3). */
function registry(root: string, id: string): { where: string; listed: boolean } | null {
  const dir = path.join(root, 'lore', 'memory', 'agents');
  if (id === 'owner' || !existsSync(dir)) return null;
  const primary = primaryOf(id);
  const file = path.join(dir, `${primary.split('/')[0]}.md`);
  const where = `lore/memory/agents/${primary.split('/')[0]}.md`;
  if (!existsSync(file)) return { where, listed: false };
  const word = '[A-Za-z0-9._:@/-]';
  const escaped = primary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { where, listed: new RegExp(`(^|[^A-Za-z0-9._:@/-])${escaped}(?!${word})`, 'm').test(readFileSync(file, 'utf8')) };
}

function cardsOn(boardPath: string | undefined): Set<string> | null {
  if (!boardPath || !existsSync(boardPath)) return null;
  try {
    const board = JSON.parse(normalizeText(readFileSync(boardPath, 'utf8'))) as { cards?: { id?: unknown }[] };
    return new Set((board.cards ?? []).map((c) => c?.id).filter((v): v is string => typeof v === 'string'));
  } catch {
    return null;
  }
}

/** Role names given on the command line, as keys of the lock's roles. */
function rolesNamed(roles: LockRole[], text: string | undefined, flag: string): string[] | string {
  const keys: string[] = [];
  for (const name of (text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const found = findRole(roles, name);
    if (typeof found === 'string') return `${flag}: ${found}.`;
    keys.push(found.key);
  }
  return keys;
}

/** A task's record, if LORE can act on it. */
function load(act: TaskAct, id: string): { r: TaskRecord } | Outcome {
  if (!TASK_ID.test(id)) return refuse(`"${id}" isn't ${SAY_TASK}.`);
  const file = path.join(act.tasksDir, `${id}.json`);
  if (!existsSync(file)) return refuse(`No task ${id} in ${shown(act, act.tasksDir)}/: \`lore task show\` lists the tasks; \`lore task open\` starts one.`);
  const t = readTask(file);
  if (!t.record || t.problems.length) {
    return refuse(
      `Task ${id}'s record doesn't add up, so LORE won't add to it:`,
      ...t.problems.map((p) => `  ✗ ${p}`),
      'Restore it from a copy, or open a new task. `lore check` and the guard report it until then.',
    );
  }
  return { r: t.record };
}
const loaded = (x: { r: TaskRecord } | Outcome): x is { r: TaskRecord } => 'r' in x;

function closedAlready(r: TaskRecord): Outcome | null {
  return r.closed ? refuse(`Task ${r.id} closed on ${r.closed.at.slice(0, 10)} (${r.closed.by}): a closed task doesn't change. Open a new one for more work.`) : null;
}

/** A ledger whose history changed takes nothing new. */
function brokenLedger(ledger: Ledger): Outcome | null {
  if (!ledger.problems.length) return null;
  return refuse(`${ledger.where}'s history changed, so LORE won't add to it until that's settled:`, ...ledger.problems.map((p) => `  ✗ ${p}`));
}

/** Ask the owner to type the task's id; true when they did. */
async function ownerConfirms(gate: Gate, lines: string[], question: string, id: string): Promise<boolean> {
  if (gate.say) gate.say(lines.splice(0));
  return (await gate.ask(`${question} Type "${id}" to confirm: `)).trim() === id;
}

function work(r: TaskRecord, by: string) {
  if (by !== 'owner' && !r.workers.includes(by)) r.workers.push(by);
}

/** Items and roles one composition has that another doesn't. */
function changes(before: Pick<TaskRecord, 'roles' | 'items'>, after: Pick<TaskRecord, 'roles' | 'items'>): string[] {
  const was = new Map(before.items.map((i) => [i.id, i]));
  const now = new Map(after.items.map((i) => [i.id, i]));
  const lines = [
    ...after.roles.filter((x) => !before.roles.some((y) => y.key === x.key)).map((x) => `  + role ${x.key} (${x.why})`),
    ...before.roles.filter((x) => !after.roles.some((y) => y.key === x.key)).map((x) => `  − role ${x.key}`),
    ...after.items.filter((i) => !was.has(i.id)).map((i) => `  + ${i.id} (${i.level})`),
    ...after.items.filter((i) => was.has(i.id) && was.get(i.id)!.status !== i.status).map((i) => `  ~ ${i.id}: ${was.get(i.id)!.status} → ${i.status}`),
    ...before.items.filter((i) => !now.has(i.id)).map((i) => `  − ${i.id}`),
  ];
  return lines;
}

const NEXT = (r: TaskRecord) =>
  `Each item's text: \`lore task show ${r.id}\`. Settle one: \`lore task status ${r.id} ${(r.items.find((i) => i.check === 'evidence' && i.status === 'pending' && i.level === 'must') ?? r.items.find((i) => i.check === 'evidence' && i.status === 'pending'))?.id ?? 'ITEM-ID'} satisfied --evidence "WHERE IT SHOWS" --by YOUR-ID\`.${r.items.some(isBuiltin) ? ` LORE runs the built-in checks: \`lore task check ${r.id} --by YOUR-ID\`.` : ''} A review: \`lore task review ${r.id} --as ${r.items.find((i) => i.check === 'review')?.reviewers?.[0] ?? 'ROLE'} --by REVIEWER-ID --verdict pass\`. Then \`lore task close ${r.id}\`, before the card moves to Done.`;

const isBuiltin = (i: TaskItem) => i.check.startsWith('builtin:');

/**
 * Run the task's built-in checks in the checkout at `root` and record what
 * each found: satisfied, with what it found as evidence, or failed, with it
 * as the reason. Items the staff blocks, n/a and excepted ones are left as
 * they are. One `check` event records the results that changed.
 */
function runChecks(r: TaskRecord, root: string, by: string, at: string): { ran: TaskItem[]; changed: TaskItem[] } {
  const ran = r.items.filter((i) => isBuiltin(i) && !(i.status === 'blocked' && i.by === undefined) && i.status !== 'n/a' && i.status !== 'excepted');
  if (!ran.length) return { ran, changed: [] };
  const files = checkableFiles(root);
  const changed: TaskItem[] = [];
  for (const item of ran) {
    const result = runBuiltin(item.check.slice('builtin:'.length), item.args ?? {}, root, files);
    const status: Status = result.passed ? 'satisfied' : 'failed';
    const said = `${item.check}: ${result.says}`;
    if (item.status === status && (result.passed ? item.evidence : item.reason) === said) continue;
    Object.assign(item, { status, by, at });
    delete item.evidence;
    delete item.reason;
    if (result.passed) item.evidence = said;
    else item.reason = said;
    changed.push(item);
  }
  if (changed.length) record(r, { at, by, event: 'check', set: snapshot(changed) });
  return { ran, changed };
}

const checkLine = (i: TaskItem) => `  ${MARK[i.status]} ${i.id}: ${i.status === 'satisfied' ? i.evidence : i.reason}`;

// ── open ────────────────────────────────────────────────────────────

export async function open(act: TaskAct, opts: { id?: string; card?: string; paths?: string; kind?: string; add?: string; by?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const bad = byProblem(opts.by, gate);
  if (bad) return refuse(bad);
  const by = opts.by!;
  const cards = cardsOn(act.boardPath);
  if (opts.card !== undefined && !cards?.has(opts.card)) return refuse(`--card ${opts.card}: no card has that id on the board${act.boardPath ? ` (${shown(act, act.boardPath)})` : ''}.`);
  const id = opts.id ?? opts.card;
  if (!id) return refuse('Name the task: `lore task open TASK-ID`, or `--card CARD-ID` to take the card\'s.');
  if (!TASK_ID.test(id)) return refuse(`"${id}" isn't ${SAY_TASK}${opts.id ? '' : ': give the task an id of its own, and --card links it'}.`);
  const card = opts.card ?? (cards?.has(id) ? id : undefined);
  const paths = readPaths(opts.paths);
  if (typeof paths === 'string') return refuse(paths);
  if (opts.kind !== undefined && !SLUG.test(opts.kind)) return refuse(`--kind is ${SAY_SLUG}.`);
  const file = path.join(act.tasksDir, `${id}.json`);
  if (existsSync(file)) return refuse(`Task ${id} already has a record (${shown(act, file)}): \`lore task show ${id}\`. A task's scope changes with \`lore task rescope\`.`);

  const status = lockStatus(set.root, set.labels.project);
  if (!status.file.exists) return { ok: true, lines: [`No staff is active (no ${status.file.where}): this work runs on core rules alone, and a task has nothing to record.`] };
  const staff = currentStaff(set, status);
  if (typeof staff === 'string') return refuse(`LORE can't open a task: ${staff}.`, 'Until then this work runs on core rules alone.');
  const added = rolesNamed(staff.lock.roles, opts.add, '--add');
  if (typeof added === 'string') return refuse(added);

  const at = timeOf(act);
  const composed = compose(staff, { paths, kind: opts.kind, added, dropped: [], accepted: [], kept: [] }, by);
  const r: TaskRecord = {
    schema: 1,
    id,
    ...(card ? { card } : {}),
    opened: at,
    by,
    workers: [by],
    branch: branchOf(act.here),
    paths,
    ...(opts.kind ? { kind: opts.kind } : {}),
    added: added.filter((k) => !scopeHits(staff.lock.roles.find((x) => x.key === k)!, paths, opts.kind).length),
    dropped: [],
    accepted: [],
    lock: { digest: staff.digest, activated: staff.lock.activated },
    ...composed,
    conflicts: [],
    closed: null,
    events: [],
  };
  for (const i of r.items) if (i.status === 'blocked') i.at = at;
  record(r, { at, by, event: 'open', set: snapshot(r.items) });
  writeTask(act.tasksDir, r);

  const held = suspensions(status.ledger);
  const lines = [...compact(r, held, staff.lock), `Claim: append \`${claimSuffix(r)}\` to your CLAIM line (orchestration §2).`, NEXT(r)];
  const reg = registry(set.root, by);
  if (reg && !reg.listed) lines.push(`! ${primaryOf(by)} isn't in ${reg.where}: register this session before you claim (memory §3). A review won't count from an id the registry doesn't list.`);
  lines.push(`Recorded: ${shown(act, file)}${card ? `, linked to card ${card}` : ''}.`);
  return { ok: true, lines };
}

// ── show ────────────────────────────────────────────────────────────

export function show(act: TaskAct, id?: string): Outcome {
  const held = suspensions(lockStatus(act.set.root, act.set.labels.project).ledger);
  if (id === undefined) {
    const all = readTasks(act.tasksDir);
    if (!all.length) return { ok: true, lines: [`No tasks yet (${shown(act, act.tasksDir)}/). \`lore task open TASK-ID --paths GLOBS --by YOUR-ID\` starts one, when the owner has activated staff.`] };
    const lines = [`Tasks (${shown(act, act.tasksDir)}/):`];
    for (const t of all) {
      if (!t.record) {
        lines.push(`  ✗ ${t.id}: ${t.problems[0]}`);
        continue;
      }
      const open = openFor(t.record, held);
      const state = t.record.closed ? `closed ${t.record.closed.at.slice(0, 10)}` : open.length ? `open · ${open.length} open` : 'open · ready to close';
      lines.push(`  ${t.record.closed ? '✓' : '○'} ${t.id} · ${state} · ${t.record.by}${t.record.card ? ` · card ${t.record.card}` : ''}${t.problems.length ? ` · ✗ ${t.problems.length} problem${t.problems.length === 1 ? '' : 's'}: \`lore task show ${t.id}\`` : ''}`);
    }
    return { ok: all.every((t) => !t.problems.length), lines };
  }
  if (!TASK_ID.test(id)) return refuse(`"${id}" isn't ${SAY_TASK}.`);
  const file = path.join(act.tasksDir, `${id}.json`);
  if (!existsSync(file)) return refuse(`No task ${id} in ${shown(act, act.tasksDir)}/: \`lore task show\` lists them.`);
  const t = readTask(file);
  if (!t.record) return refuse(`${shown(act, file)} ${t.problems[0]}.`);
  const lines = full(t.record, held);
  if (!t.record.closed) {
    const open = openFor(t.record, held);
    lines.push(open.length ? `Open (${open.length}): close refuses until each is settled.` : `Nothing open: \`lore task close ${id}\` closes it.`);
  }
  for (const p of t.problems) lines.push(`  ✗ ${p}`);
  return { ok: !t.problems.length, lines };
}

// ── status ──────────────────────────────────────────────────────────

export async function setStatus(act: TaskAct, id: string, itemId: string | undefined, status: string | undefined, opts: { by?: string; evidence?: string; reason?: string }): Promise<Outcome> {
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, act.gate) ?? lineProblem(opts.evidence, '--evidence') ?? lineProblem(opts.reason, '--reason');
  if (bad) return refuse(bad);
  const by = opts.by!;
  const item = r.items.find((i) => i.id === itemId);
  if (!item) return refuse(itemId ? `No item ${itemId} in task ${id}: \`lore task show ${id}\` lists them.` : `usage: lore task status ${id} <item> <status> --by <you>`);
  if (!STATUSES.includes(status as Status)) return refuse(`The status is one of ${STATUSES.join(', ')}.`);
  const to = status as Status;
  const pinned = item.status === 'blocked' && item.by === undefined;
  if (pinned && to !== 'excepted') return refuse(`${item.id} is blocked by what the staff says (${item.reason}). That changes with the staff, not by hand: the owner settles it, and \`lore task migrate ${id}\` brings the change to the task.`);

  let evidence = opts.evidence;
  let reason = opts.reason;
  if (to === 'satisfied') {
    if (item.check === 'review') return refuse(`${item.id} is settled by a review, not by whoever did the work: \`lore task review ${id} --as ${item.reviewers?.[0] ?? 'ROLE'} --by REVIEWER-ID --verdict pass\` (D2).`);
    if (item.check === 'owner') return refuse(`${item.id} is settled by the owner's review: \`lore task review ${id} --as ${item.roles[0] ?? 'ROLE'} --by owner\`, at a terminal.`);
    if (isBuiltin(item)) return refuse(`${item.id} is checked by ${item.check}, which LORE runs: \`lore task check ${id} --by YOUR-ID\` records what it finds. It can't be marked satisfied by hand.`);
    if (item.check !== 'evidence') return refuse(`${item.id} is checked by ${item.check}, which only LORE runs: it can't be marked satisfied by hand, since a check that didn't run never counts as passing.`);
    if (!evidence) return refuse('--evidence says where it shows: a journal, a PR, a file, or a check\'s output.');
    reason = undefined;
  } else if (to === 'failed') {
    if (!evidence && !reason) return refuse('--reason says what failed (or --evidence, where it shows).');
  } else if (to === 'blocked' || to === 'n/a') {
    if (!reason) return refuse(to === 'n/a' ? '--reason says why it doesn\'t apply to this task: the reviewer and the owner read it.' : '--reason says what blocks it: a missing capability, no reviewer available, a conflict.');
    evidence = undefined;
  } else if (to === 'excepted') {
    if (!item.waivable) return refuse(`${item.id} isn't waivable: no waiver can except it.`);
    const status = lockStatus(act.set.root, act.set.labels.project);
    const staff = currentStaff(act.set, status);
    if (typeof staff === 'string') return refuse(`LORE can't read the owner's waivers: ${staff}.`);
    if (status.projectChanged) return refuse(`${act.set.labels.project}/project.json changed since the owner activated it: a waiver counts once the owner activates it.`);
    const waiver = staff.project.waivers.find((w) => w.requirement === item.id && (!w.tasks || w.tasks.includes(id)));
    if (!waiver) {
      return refuse(
        `The owner hasn't waived ${item.id}${staff.project.waivers.some((w) => w.requirement === item.id) ? ` for task ${id}` : ''}. A waiver is the owner's, in project.json ("waivers": [{ "requirement": "${item.id}", "decided": "<YYYY-MM-DD>", "reason": "…", "tasks": ["${id}"] }]), activated at a terminal.`,
      );
    }
    evidence = `waived by the owner ${waiver.decided}: ${waiver.reason} (project.json, activated ${staff.lock.activated.slice(0, 10)}, ${status.ledger.where} line ${staff.line})`;
    reason = undefined;
  } else {
    evidence = undefined;
    reason = undefined;
  }

  const at = timeOf(act);
  Object.assign(item, { status: to, by, at });
  for (const [k, v] of [['evidence', evidence], ['reason', reason]] as const) {
    if (v === undefined) delete item[k];
    else item[k] = v;
  }
  if (to !== 'excepted') work(r, by);
  record(r, { at, by, event: 'status', set: snapshot([item]) });
  writeTask(act.tasksDir, r);
  const open = openFor(r, suspensions(lockStatus(act.set.root, act.set.labels.project).ledger));
  return {
    ok: true,
    lines: [
      `${MARK[to]} ${item.id}: ${to}${evidence ? ` · ${evidence}` : ''}${reason ? ` · ${reason}` : ''}`,
      open.length ? `Task ${id}: ${open.length} open before it can close.` : `Task ${id}: nothing open. \`lore task close ${id}\` closes it.`,
    ],
  };
}

// ── review ──────────────────────────────────────────────────────────

export async function review(act: TaskAct, id: string, opts: { as?: string; by?: string; verdict?: string; note?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, gate) ?? lineProblem(opts.note, '--note');
  if (bad) return refuse(bad);
  const by = opts.by!;
  if (opts.verdict !== 'pass' && opts.verdict !== 'changes') return refuse('--verdict is pass or changes.');
  if (opts.verdict === 'changes' && !opts.note) return refuse('--note says what needs to change.');
  const reviews = r.items.filter((i) => i.sort === 'review');
  if (!reviews.length) return refuse(`Nothing in task ${id} calls for a review.`);
  const label = labels(r);
  const reviewers = reviewersOf(r);
  if (!opts.as) return refuse(`--as names the role you review as: ${reviewers.map(label).join(', ')}.`);
  const as = reviewers.filter((k) => k === opts.as || label(k) === opts.as || k.slice(k.indexOf('#') + 1) === opts.as);
  if (as.length !== 1) {
    return refuse(as.length ? `${opts.as} names more than one reviewer: use its key (${as.join(', ')}).` : `${opts.as} reviews nothing in task ${id}: its reviewers are ${reviewers.map(label).join(', ')}.`);
  }
  const why = notIndependent(by, r.workers);
  if (why) return refuse(`${why} (D2). The review comes from another session or harness, or the owner.`);
  const reg = registry(set.root, by);
  if (reg && !reg.listed) return refuse(`${primaryOf(by)} isn't in ${reg.where}: a review counts from a primary agent the session registry lists (memory §3). Register this session first.`);

  const covered = reviews.filter((i) => i.reviewers!.includes(as[0]));
  const reviewed = new Set(covered.map((i) => i.from));
  const settles = (i: TaskItem) => covered.includes(i) || (i.roles.some((k) => reviewed.has(k)) && (i.check === 'review' || (by === 'owner' && i.check === 'owner')));
  const targets = r.items.filter((i) => settles(i) && !(i.status === 'blocked' && i.by === undefined) && i.status !== 'n/a' && i.status !== 'excepted');
  if (!targets.length) return refuse(`Nothing a review as ${label(as[0])} settles is open to it in task ${id}: \`lore task show ${id}\`.`);
  const at = timeOf(act);
  const lines = [`Review of task ${id} as ${label(as[0])}, by ${by}: ${opts.verdict}${opts.note ? ` · ${opts.note}` : ''}`, ...targets.map((i) => `  ${i.id}`)];
  const status = lockStatus(set.root, set.labels.project);
  if (by === 'owner') {
    const broken = brokenLedger(status.ledger);
    if (broken) return broken;
    if (!(await ownerConfirms(gate, lines, `Record your review of task ${id}?`, id))) return refuse(...lines, 'Not recorded.');
  }
  const said = `review by ${by} as ${label(as[0])}, ${at.slice(0, 10)}${opts.note ? `: ${opts.note}` : ''}`;
  for (const i of targets) {
    Object.assign(i, { status: opts.verdict === 'pass' ? 'satisfied' : 'failed', by, at });
    if (opts.verdict === 'pass') (i.evidence = said), delete i.reason;
    else (i.reason = said), delete i.evidence;
  }
  record(r, { at, by, event: 'review', as: as[0], verdict: opts.verdict, ...(opts.note ? { note: opts.note } : {}), set: snapshot(targets) });
  writeTask(act.tasksDir, r);
  if (by === 'owner') appendEntry(set.projectDir, status.ledger, { at, event: 'task', by, task: id, act: 'review', verdict: opts.verdict, note: opts.note });
  const open = openFor(r, suspensions(status.ledger));
  lines.push(
    `Recorded: ${targets.length} item${targets.length === 1 ? '' : 's'} ${opts.verdict === 'pass' ? 'satisfied' : 'failed'}.`,
    open.length ? `Task ${id}: ${open.length} open before it can close.` : `Task ${id}: nothing open. \`lore task close ${id}\` closes it.`,
  );
  return { ok: true, lines };
}

// ── rescope ─────────────────────────────────────────────────────────

export async function rescope(act: TaskAct, id: string, opts: { paths?: string; kind?: string; noKind?: boolean; add?: string; drop?: string; by?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, gate);
  if (bad) return refuse(bad);
  const by = opts.by!;
  const owner = by === 'owner';
  if (opts.drop !== undefined && !owner) {
    return refuse(`Only the owner drops a role from a task, at a terminal: an agent can add roles, never drop one. Owner: \`lore task rescope ${id} --drop ${opts.drop} --by owner\`.`);
  }
  if (opts.kind !== undefined && opts.noKind) return refuse('--kind and --no-kind: give one.');
  if (opts.kind !== undefined && !SLUG.test(opts.kind)) return refuse(`--kind is ${SAY_SLUG}.`);
  const paths = opts.paths === undefined ? r.paths : readPaths(opts.paths);
  if (typeof paths === 'string') return refuse(paths);
  const status = lockStatus(set.root, set.labels.project);
  const staff = staffAt(set, status, r.lock.digest);
  if (typeof staff === 'string') return refuse(`Task ${id}'s lock can't be read back: ${staff}. \`lore task migrate ${id}\` moves it to the current one.`);
  const add = rolesNamed(staff.lock.roles, opts.add, '--add');
  if (typeof add === 'string') return refuse(add);
  const drop = rolesNamed(staff.lock.roles, opts.drop, '--drop');
  if (typeof drop === 'string') return refuse(drop);
  const off = drop.filter((k) => !r.roles.some((x) => x.key === k));
  if (off.length) return refuse(`--drop: ${off.join(', ')} isn't on task ${id}.`);
  const kind = opts.noKind ? undefined : (opts.kind ?? r.kind);
  const added = [...new Set([...r.added.filter((k) => !drop.includes(k)), ...add])].sort(order);
  const dropped = [...new Set([...r.dropped.filter((k) => !add.includes(k)), ...drop])].sort(order);
  const scope: Scope = { paths, kind, added, dropped, accepted: r.accepted, kept: r.roles.filter((x) => !dropped.includes(x.key)) };
  const next = compose(staff, scope, by, r.items);
  const accepted = owner ? [...new Set([...r.accepted, ...next.blocks])].sort(order) : r.accepted;
  const lines = [
    `Rescope task ${id}: paths ${paths.join(', ')}${kind ? ` · kind ${kind}` : ''}`,
    ...changes(r, next),
    ...(owner ? next.blocks.map((b) => `  the owner decides: ${sayTaskBlock(b, staff.lock)}, and the task goes ahead`) : []),
  ];
  if (owner) next.blocks = [];
  const same = JSON.stringify([r.paths, r.kind ?? null, r.roles, r.items, r.blocks, r.accepted]) === JSON.stringify([paths, kind ?? null, next.roles, next.items, next.blocks, accepted]);
  if (same) return { ok: true, lines: [`Task ${id}'s scope gives the same staff: nothing changed.`] };
  if (owner) {
    const broken = brokenLedger(status.ledger);
    if (broken) return broken;
    if (!(await ownerConfirms(gate, lines, `Rescope task ${id} as shown?`, id))) return refuse(...lines, 'Not rescoped.');
  }
  const at = timeOf(act);
  Object.assign(r, { paths, added, dropped, accepted, roles: next.roles, items: next.items, blocks: next.blocks, branch: branchOf(act.here) ?? r.branch });
  if (kind) r.kind = kind;
  else delete r.kind;
  for (const i of r.items) if (i.status === 'blocked' && i.by === undefined) i.at ??= at;
  work(r, by);
  const note = [opts.paths !== undefined && `paths ${paths.join(', ')}`, opts.kind && `kind ${kind}`, opts.noKind && 'no kind', add.length && `added ${add.join(', ')}`, drop.length && `dropped ${drop.join(', ')}`].filter(Boolean).join('; ');
  record(r, { at, by, event: 'rescope', ...(note ? { note } : {}), set: snapshot(r.items) });
  writeTask(act.tasksDir, r);
  if (owner) appendEntry(set.projectDir, status.ledger, { at, event: 'task', by, task: id, act: 'scope', note: note || 'went ahead as scoped' });
  lines.push(`Recorded. Claim suffix now: ${claimSuffix(r)}`);
  return { ok: true, lines };
}

// ── conflict ────────────────────────────────────────────────────────

export async function conflict(act: TaskAct, id: string, opts: { ends: string[]; note?: string; by?: string; settle?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, gate) ?? lineProblem(opts.note, '--note');
  if (bad) return refuse(bad);
  const by = opts.by!;
  const at = timeOf(act);
  const label = labels(r);

  if (opts.settle !== undefined) {
    const c = r.conflicts.find((x) => String(x.n) === opts.settle);
    if (!c) return refuse(`Task ${id} has no conflict #${opts.settle}: \`lore task show ${id}\` lists them.`);
    if (c.settled) return refuse(`Conflict #${c.n} was decided on ${c.settled.at.slice(0, 10)}.`);
    if (by !== 'owner') return refuse(`The owner decides a conflict, at a terminal: \`lore task conflict ${id} --settle ${c.n} --note "<the decision>" --by owner\`.`);
    if (!opts.note) return refuse('--note is the decision: how the two apply together on this task.');
    const status = lockStatus(set.root, set.labels.project);
    const broken = brokenLedger(status.ledger);
    if (broken) return broken;
    const lines = [`Conflict #${c.n} in task ${id}: ${c.between.join(' ~ ')}: ${c.note}`, `Decision: ${opts.note}`];
    if (!(await ownerConfirms(gate, lines, 'Record this decision?', id))) return refuse(...lines, 'Not recorded.');
    c.settled = { at, decision: opts.note };
    record(r, { at, by, event: 'settle', note: `#${c.n}: ${opts.note}` });
    writeTask(act.tasksDir, r);
    appendEntry(set.projectDir, status.ledger, { at, event: 'task', by, task: id, act: 'settle', note: `#${c.n}: ${opts.note}` });
    lines.push(`Recorded. ${c.roles.map(label).join(', ')} go${c.roles.length === 1 ? 'es' : ''} ahead under the decision. If it will come up again, declare it in the units (\`conflicts\`) so the owner decides it once, in project.json.`);
    return { ok: true, lines };
  }

  if (opts.ends.length !== 2) return refuse(`usage: lore task conflict ${id} <role or item> <role or item> --note <what conflicts> --by <you>`);
  if (!opts.note) return refuse('--note says what conflicts: what each side asks for, and why both can\'t hold.');
  const roles = new Set<string>();
  for (const end of opts.ends) {
    const role = r.roles.find((x) => x.key === end || label(x.key) === end);
    const item = r.items.find((i) => i.id === end);
    if (!role && !item) return refuse(`${end} is neither a role nor an item of task ${id}: \`lore task show ${id}\` lists them.`);
    if (role) roles.add(role.key);
    if (item) item.roles.forEach((k) => roles.add(k));
  }
  const n = Math.max(0, ...r.conflicts.map((x) => x.n)) + 1;
  r.conflicts.push({ n, between: [opts.ends[0], opts.ends[1]], roles: [...roles].sort(order), note: opts.note, by, at });
  record(r, { at, by, event: 'conflict', note: `#${n}: ${opts.ends.join(' ~ ')}: ${opts.note}` });
  writeTask(act.tasksDir, r);
  return {
    ok: true,
    lines: [
      `Conflict #${n} in task ${id}: ${opts.ends.join(' ~ ')}. It blocks ${[...roles].map(label).join(', ')} until the owner decides.`,
      `Owner, at a terminal: \`lore task conflict ${id} --settle ${n} --note "<the decision>" --by owner\`. Work outside those roles goes on.`,
    ],
  };
}

// ── check ───────────────────────────────────────────────────────────

/** `lore task check`: run the task's built-in checks here and record what they find. Fails when one fails. */
export async function check(act: TaskAct, id: string, opts: { by?: string }): Promise<Outcome> {
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, act.gate);
  if (bad) return refuse(bad);
  const { ran, changed } = runChecks(r, act.here, opts.by!, timeOf(act));
  if (!ran.length) {
    const some = r.items.some(isBuiltin);
    return { ok: true, lines: [`Task ${id} has ${some ? 'no built-in check open to run: the ones it has are blocked by the staff, n/a or excepted' : 'no built-in checks'}.`] };
  }
  if (changed.length) writeTask(act.tasksDir, r);
  const failed = ran.filter((i) => i.status === 'failed').length;
  const open = openFor(r, suspensions(lockStatus(act.set.root, act.set.labels.project).ledger));
  return {
    ok: failed === 0,
    lines: [
      `Ran ${ran.length} built-in check${ran.length === 1 ? '' : 's'} in this checkout:`,
      ...ran.map(checkLine),
      changed.length ? 'Recorded in the task.' : 'Nothing changed since they last ran.',
      open.length ? `Task ${id}: ${open.length} open before it can close. \`lore task close\` runs the checks again.` : `Task ${id}: nothing open. \`lore task close ${id}\` runs the checks again and closes it.`,
    ],
  };
}

// ── close ───────────────────────────────────────────────────────────

export async function close(act: TaskAct, id: string, opts: { by?: string }): Promise<Outcome> {
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, act.gate);
  if (bad) return refuse(bad);
  const at = timeOf(act);
  // The checks run again, so the sealed record says what holds when it closes.
  const checks = runChecks(r, act.here, opts.by!, at);
  const ran = checks.ran.length ? [`Ran ${checks.ran.length} built-in check${checks.ran.length === 1 ? '' : 's'}:`, ...checks.ran.map(checkLine)] : [];
  const open = openFor(r, suspensions(lockStatus(act.set.root, act.set.labels.project).ledger));
  if (open.length) {
    if (checks.changed.length) writeTask(act.tasksDir, r);
    return refuse(...ran, `Task ${id} can't close: ${open.length} thing${open.length === 1 ? ' is' : 's are'} open.`, ...open.map((l) => `  ✗ ${l}`), NEXT(r));
  }
  record(r, { at, by: opts.by!, event: 'close' });
  r.closed = { at, by: opts.by!, seal: '' };
  r.closed.seal = sealOf(r);
  writeTask(act.tasksDir, r);
  const count = (s: Status) => r.items.filter((i) => i.status === s).length;
  const tally = (['satisfied', 'n/a', 'excepted'] as const).filter((s) => count(s)).map((s) => `${count(s)} ${s}`).join(', ') || 'nothing to settle';
  const shoulds = r.items.filter((i) => i.level === 'should' && OPEN.has(i.status));
  return {
    ok: true,
    lines: [
      ...ran,
      `Closed task ${id}: ${tally}.`,
      ...(shoulds.length ? [`Left open (should): ${ids(shoulds)}.`] : []),
      `Release: append \`— task ${id} closed: ${tally}\` to your RELEASE line (orchestration §2).`,
      ...(r.card ? [`Card ${r.card} can move to Done now.`] : []),
    ],
  };
}

// ── migrate ─────────────────────────────────────────────────────────

export async function migrate(act: TaskAct, id: string, opts: { by?: string }): Promise<Outcome> {
  const { set } = act;
  const got = load(act, id);
  if (!loaded(got)) return got;
  const { r } = got;
  const done = closedAlready(r);
  if (done) return done;
  const bad = byProblem(opts.by, act.gate);
  if (bad) return refuse(bad);
  const by = opts.by!;
  const status = lockStatus(set.root, set.labels.project);
  const broken = brokenLedger(status.ledger);
  if (broken) return broken;
  if (!status.file.exists) return refuse('No staff is active any more: the task keeps what it was opened under, and closes as it is.');
  const staff = currentStaff(set, status);
  if (typeof staff === 'string') return refuse(`LORE can't move task ${id}: ${staff}.`);
  if (staff.digest === r.lock.digest) return { ok: true, lines: [`Task ${id} is already under the current lock (${r.lock.activated.slice(0, 10)}).`] };
  const kept = r.roles.filter((x) => !r.dropped.includes(x.key));
  const scope: Scope = { paths: r.paths, kind: r.kind, added: r.added, dropped: r.dropped, accepted: r.accepted, kept };
  const next = compose(staff, scope, by, r.items);
  const at = timeOf(act);
  const lines = [`Task ${id}: from the lock of ${r.lock.activated.slice(0, 10)} (${shortDigest(r.lock.digest)}) to the lock of ${staff.lock.activated.slice(0, 10)} (${shortDigest(staff.digest)})`, ...changes(r, next)];
  const gone = r.roles.filter((x) => !staff.lock.roles.some((l) => l.key === x.key));
  if (gone.length) lines.push(`  (${gone.map((x) => x.key).join(', ')}: not in the current lock, which the owner activated)`);
  const from = r.lock.digest;
  Object.assign(r, { roles: next.roles, items: next.items, blocks: next.blocks, lock: { digest: staff.digest, activated: staff.lock.activated } });
  for (const i of r.items) if (i.status === 'blocked' && i.by === undefined) i.at ??= at;
  record(r, { at, by, event: 'migrate', lock: staff.digest, set: snapshot(r.items) });
  writeTask(act.tasksDir, r);
  appendEntry(set.projectDir, status.ledger, { at, event: 'task', by, task: id, act: 'migrate', note: `${shortDigest(from)} → ${shortDigest(staff.digest)}` });
  lines.push(`Moved, and recorded in ${status.ledger.where}. Items whose requirement changed start again at pending.`);
  return { ok: true, lines };
}

// ── For the HUD, the brief and lore check ──────────────────────────

/** Why a card can't move to Done: a task linked to it that isn't closed. Null when nothing stops it. */
export function doneRefusal(tasksDir: string, cardId: string): string | null {
  const linked = readTasks(tasksDir).filter((t) => t.record?.card === cardId && (!t.record.closed || t.problems.length));
  if (!linked.length) return null;
  const why = linked.map((t) => {
    if (t.problems.length) return `task ${t.id}, whose record doesn't add up (${t.problems[0]})`;
    const open = openFor(t.record!);
    return `task ${t.id}, which isn't closed${open.length ? ` (${open.length} open: ${open.slice(0, 3).join('; ')}${open.length > 3 ? '; …' : ''})` : ''}`;
  });
  return `This card is linked to ${why.join(', and to ')}. It moves to Done once its task closes: \`lore task close ${linked[0].id}\` says what's open, if anything.`;
}

/** Open tasks, for the session brief. */
export function openTasks(tasksDir: string): { id: string; open: number; card?: string }[] {
  return readTasks(tasksDir)
    .filter((t) => t.record && !t.record.closed)
    .map((t) => ({ id: t.id, open: openFor(t.record!).length, ...(t.record!.card ? { card: t.record!.card } : {}) }));
}

/** Records that don't add up, for `lore check`. */
export function taskProblems(tasksDir: string, label: string): string[] {
  return readTasks(tasksDir).flatMap((t) => t.problems.map((p) => `${label}/${t.id}.json: ${p}`));
}
