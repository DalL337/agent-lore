// The lock (docs/plans/profile-system.md, slice 3): lore/profiles/lock.json
// records exactly what the owner activated, the way a lockfile records what
// a package.json resolved to: the hired profiles, every unit with its digest
// and the ledger line that approved it, the roles with their scopes, and a
// fingerprint of each requirement, so the next change can be shown as a
// diff. Only `lore profile` writes it, and the ledger keeps a copy of each
// one it writes.
//
// Drift is anything on disk that no longer matches: a locked unit edited
// or gone, project.json changed, lock.json edited by hand, or the ledger's
// history changed. `lore check` fails on it, the session brief names it,
// and the staff block in the agents' instruction files marks the roles it
// touches. Editing stays allowed (read-and-adapt): the edit is a change
// awaiting the owner's approval.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { digestFiles, shortDigest } from './digest.ts';
import { lockings, readLedger, suspensions, type Ledger } from './ledger.ts';
import { PROJECT_FILE, readProject } from './project.ts';
import type { Resolution } from './resolve.ts';
import { LEVELS, REF, SCHEMA, type UnitKind } from './schema.ts';
import { loadUnits } from './units.ts';

export const LOCK_FILE = 'lock.json';
export const PROFILES_DIR = 'lore/profiles';
/**
 * The other place the owner approves and activates, named wherever LORE says
 * those acts are the owner's: an agent relaying it to an owner who works in
 * chat then points them at the HUD as well as the terminal.
 */
export const OWNER_HUD = 'the owner HUD (`lore hud --owner`)';

export interface LockUnit {
  ref: string;
  kind: UnitKind;
  digest: string;
  /** The hash of the ledger line where the owner approved this digest. */
  approval: string;
}

export interface LockRole {
  key: string;
  role: string;
  profile: string;
  professional: string;
  /** The units its requirements come from: its profile, then its professional and what that extends. */
  units: string[];
  scope: { paths: string[]; kinds: string[] };
}

/** A requirement's fingerprint: enough to tell, next time, whether it was added, raised, changed or let go. */
export interface LockRequirement {
  id: string;
  /** The highest level any role or profile carries it at. */
  level: 'must' | 'should';
  digest: string;
}

export interface Lock {
  schema: typeof SCHEMA;
  /** When the owner activated it, as an ISO time. */
  activated: string;
  project: { digest: string };
  hired: string[];
  units: LockUnit[];
  roles: LockRole[];
  requirements: LockRequirement[];
}

export const lockDigest = (lock: Lock) => digestFiles([{ name: LOCK_FILE, text: JSON.stringify(lock) }]);

export interface LockFile {
  where: string;
  exists: boolean;
  lock: Lock | null;
  digest: string;
  problem: string | null;
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');

/** What makes `raw` not a lock LORE wrote, or null. */
function lockProblem(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'not a JSON object';
  const l = raw as Record<string, unknown>;
  if (l.schema !== SCHEMA) return `schema ${JSON.stringify(l.schema)}, and this LORE reads schema ${SCHEMA}`;
  if (typeof l.activated !== 'string' || Number.isNaN(Date.parse(l.activated))) return 'no activation time';
  const project = l.project as Record<string, unknown> | undefined;
  if (typeof project !== 'object' || project === null || typeof project.digest !== 'string') return 'no project.json digest';
  if (!strings(l.hired) || !(l.hired as string[]).every((r) => REF.test(r))) return 'no list of hired profiles';
  const units = l.units as Record<string, unknown>[];
  if (!Array.isArray(units) || !units.every((u) => typeof u === 'object' && u !== null && typeof u.ref === 'string' && REF.test(u.ref) && typeof u.digest === 'string' && DIGEST.test(u.digest) && typeof u.approval === 'string')) {
    return 'no list of units with their digests';
  }
  const roles = l.roles as Record<string, unknown>[];
  const scoped = (s: unknown) => typeof s === 'object' && s !== null && strings((s as Record<string, unknown>).paths) && strings((s as Record<string, unknown>).kinds);
  if (!Array.isArray(roles) || !roles.every((r) => typeof r === 'object' && r !== null && typeof r.key === 'string' && typeof r.role === 'string' && typeof r.profile === 'string' && typeof r.professional === 'string' && strings(r.units) && scoped(r.scope))) {
    return 'no list of roles with their scopes';
  }
  const reqs = l.requirements as Record<string, unknown>[];
  if (!Array.isArray(reqs) || !reqs.every((q) => typeof q === 'object' && q !== null && typeof q.id === 'string' && LEVELS.includes(q.level as 'must') && typeof q.digest === 'string')) {
    return 'no list of requirements';
  }
  return null;
}

/** `raw` as a lock, when it has a lock's shape. */
export const asLock = (raw: unknown): Lock | null => (lockProblem(raw) ? null : (raw as Lock));

/** Read lock.json in a project's lore/profiles/. */
export function readLock(projectDir: string, label: string): LockFile {
  const file = path.join(projectDir, LOCK_FILE);
  const out: LockFile = { where: `${label}/${LOCK_FILE}`, exists: existsSync(file), lock: null, digest: '', problem: null };
  if (!out.exists) return out;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    out.problem = `${out.where} can't be read: ${(err as Error).message}`;
    return out;
  }
  const problem = lockProblem(raw);
  if (problem) {
    out.problem = `${out.where} isn't a lock LORE wrote (${problem})`;
    return out;
  }
  out.lock = raw as Lock;
  out.digest = lockDigest(out.lock);
  return out;
}

/** Write lock.json whole, or not at all. */
export function writeLock(projectDir: string, lock: Lock): void {
  const file = path.join(projectDir, LOCK_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(lock, null, 2)}\n`);
  renameSync(temp, file);
}

/** Each effective requirement's fingerprint, and the highest level it's carried at. */
export function requirementSummary(res: Resolution): LockRequirement[] {
  const levels = new Map<string, 'must' | 'should'>();
  const carry = (id: string, level: 'must' | 'should') => {
    if (levels.get(id) !== 'must') levels.set(id, level);
  };
  for (const role of res.roles) for (const q of role.requirements) carry(q.id, q.level);
  for (const p of res.profiles) for (const q of p.requirements) carry(q.id, q.level);
  return res.requirements
    .filter((q) => levels.has(q.id))
    .map((q) => ({
      id: q.id,
      level: levels.get(q.id)!,
      digest: digestFiles([{ name: 'requirement.json', text: JSON.stringify({ text: q.text, check: q.check, basis: q.basis, waivable: q.waivable, args: q.args ?? null }) }]),
    }));
}

/** The lock a clean resolution makes, with each unit's approval. */
export function lockFrom(res: Resolution, approvals: Map<string, string>, activated: string): Lock {
  return {
    schema: SCHEMA,
    activated,
    project: { digest: res.project.digest },
    hired: [...res.hired],
    units: res.units.map((u) => ({ ref: u.ref, kind: u.kind, digest: u.digest, approval: approvals.get(u.digest) ?? '' })),
    roles: res.roles.map((r) => ({ key: r.key, role: r.role, profile: r.profile, professional: r.professional, units: [r.profile, ...r.chain], scope: r.scope })),
    requirements: requirementSummary(res),
  };
}

/** The same staff, whenever it was activated and whichever approval of each digest it names. */
const staffOf = (l: Lock): Lock => ({ ...l, activated: '', units: l.units.map((u) => ({ ...u, approval: '' })) });
export const sameStaff = (a: Lock, b: Lock) => lockDigest(staffOf(a)) === lockDigest(staffOf(b));

// ── What changes ────────────────────────────────────────────────────

export interface RequirementDiff {
  added: LockRequirement[];
  /** Raised from should to must. */
  raised: string[];
  /** Reworded, or checked differently. */
  changed: string[];
  /** Lowered from must to should: it loosens. */
  lowered: string[];
  /** Gone: it loosens. */
  removed: LockRequirement[];
  /** Everything that loosens, which the owner acknowledges on its own. */
  loosens: string[];
}

export function diffRequirements(before: LockRequirement[], after: LockRequirement[]): RequirementDiff {
  const was = new Map(before.map((q) => [q.id, q]));
  const now = new Map(after.map((q) => [q.id, q]));
  const d: RequirementDiff = { added: [], raised: [], changed: [], lowered: [], removed: [], loosens: [] };
  for (const q of after) {
    const old = was.get(q.id);
    if (!old) d.added.push(q);
    else {
      if (old.level === 'should' && q.level === 'must') d.raised.push(q.id);
      if (old.level === 'must' && q.level === 'should') d.lowered.push(q.id);
      if (old.digest !== q.digest) d.changed.push(q.id);
    }
  }
  for (const q of before) if (!now.has(q.id)) d.removed.push(q);
  d.loosens = [...d.lowered, ...d.removed.map((q) => q.id)].sort();
  return d;
}

/** The diff as lines, by requirement id. */
export function describeDiff(d: RequirementDiff): string[] {
  const counts = [
    d.added.length && `${d.added.length} added`,
    d.raised.length && `${d.raised.length} raised`,
    d.changed.length && `${d.changed.length} changed`,
    d.lowered.length && `${d.lowered.length} lowered (loosens)`,
    d.removed.length && `${d.removed.length} removed (loosens)`,
  ].filter(Boolean);
  if (!counts.length) return ['Requirements: no change'];
  return [
    `Requirements: ${counts.join(' · ')}`,
    ...d.added.map((q) => `  + ${q.id} (${q.level})`),
    ...d.raised.map((id) => `  ↑ ${id}: should → must`),
    ...d.changed.map((id) => `  ~ ${id}: text or check changed`),
    ...d.lowered.map((id) => `  ↓ ${id}: must → should · loosens`),
    ...d.removed.map((q) => `  − ${q.id} (was ${q.level}) · loosens`),
  ];
}

// ── Drift ───────────────────────────────────────────────────────────

export interface LockStatus {
  /** The checkout whose lore/profiles/ this is. */
  root: string;
  projectDir: string;
  label: string;
  file: LockFile;
  ledger: Ledger;
  /** Locked units whose files changed, or are gone (now: null). */
  changed: { ref: string; was: string; now: string | null }[];
  projectChanged: boolean;
  /** Locked units under suspension. */
  suspended: { ref: string; by: string; at: string; note?: string }[];
  /** The lock or the ledger isn't what LORE wrote: part of `problems`. */
  integrity: string[];
  /** What fails `lore check`. */
  problems: string[];
  /** What it reports without failing. */
  warnings: string[];
}

/**
 * The lock in a checkout's lore/profiles/, checked against the files there
 * and the ledger. Reads lore/profiles/ only: activation copies every locked
 * unit there, so the catalog never decides what's locked.
 */
export function lockStatus(root: string, label = PROFILES_DIR): LockStatus {
  const projectDir = path.join(root, ...PROFILES_DIR.split('/'));
  const file = readLock(projectDir, label);
  const ledger = readLedger(projectDir, label);
  const status: LockStatus = { root, projectDir, label, file, ledger, changed: [], projectChanged: false, suspended: [], integrity: [], problems: [], warnings: [] };
  status.integrity.push(...ledger.problems);
  if (file.problem) status.integrity.push(`${file.problem}: the owner restores it with \`lore profile rollback\`, or activates again`);
  const lock = file.lock;
  status.problems.push(...status.integrity);
  if (!lock) return status;

  const last = lockings(ledger).at(-1);
  const tampered = (problem: string) => (status.integrity.push(problem), status.problems.push(problem));
  if (!last) {
    tampered(`${file.where} isn't in ${ledger.where}: \`lore profile activate\` didn't write it. The owner activates again`);
  } else if (last.lock !== file.digest) {
    tampered(
      `${file.where} isn't the lock the ledger's last activation wrote (line ${last.line}, ${shortDigest(last.lock!)}): it was edited by hand. The owner restores it with \`lore profile rollback\`, or activates again`,
    );
  }

  const here = loadUnits({ projectDir, labels: { project: label } });
  const approved = new Map(ledger.entries.filter((e) => e.event === 'approve' && e.by === 'owner').map((e) => [e.hash, e.digest]));
  for (const u of lock.units) {
    const now = here.find(u.ref)?.digest ?? null;
    const folder = `${label}/${u.ref.replace('@', '/')}/`;
    if (now === null) {
      status.changed.push({ ref: u.ref, was: u.digest, now });
      status.problems.push(`${u.ref} is locked but ${folder} is gone: restore it, or the owner activates without it`);
    } else if (now !== u.digest) {
      status.changed.push({ ref: u.ref, was: u.digest, now });
      status.problems.push(
        `${u.ref} changed since the owner approved it (${folder}: ${shortDigest(u.digest)} → ${shortDigest(now)}): its roles wait until the owner approves it again and activates (\`lore profile approve ${u.ref}\` at a terminal, or in ${OWNER_HUD})`,
      );
    }
    if (approved.get(u.approval) !== u.digest) {
      tampered(`${u.ref} is locked without the owner's approval of ${shortDigest(u.digest)} in ${ledger.where}`);
    }
  }

  const project = readProject(projectDir, label, []);
  status.projectChanged = (project.exists ? project.digest : '') !== lock.project.digest;
  if (status.projectChanged) {
    status.problems.push(
      `${label}/${PROJECT_FILE} ${project.exists ? 'changed' : 'is gone'} since the owner activated the lock: what it says now isn't active until the owner activates it (\`lore profile activate\` at a terminal, or in ${OWNER_HUD})`,
    );
  }

  const held = suspensions(ledger);
  for (const u of lock.units) {
    const s = held.get(u.ref);
    if (!s) continue;
    status.suspended.push({ ref: u.ref, by: s.by, at: s.at, note: s.note });
    status.warnings.push(`${u.ref} is suspended (${s.at.slice(0, 10)}, ${s.by}${s.note ? `: ${s.note}` : ''}): its roles are blocked until it's fixed or the owner lifts it`);
  }
  return status;
}

// ── The staff block ─────────────────────────────────────────────────

/**
 * The section the agents' generated instruction files gain from the lock:
 * pointers only (roles, scopes, and the command that opens a task under
 * them), to stay small. No lock, or nothing hired: no section, and
 * the files are what they were before profiles existed.
 */
export function staffBlock(status: LockStatus): string {
  const lock = status.file.lock;
  if (!lock || !lock.roles.length) return '';
  const changed = new Set(status.changed.map((c) => c.ref));
  const suspended = new Set(status.suspended.map((s) => s.ref));
  const lines = [
    '## Hired staff',
    '',
    `The owner activated this staff on ${lock.activated.slice(0, 10)} (\`${status.label}/${LOCK_FILE}\`): ${lock.hired.join(', ')}. Within its scope, a role's requirements add to the policies above and never override them (§1).`,
    '',
  ];
  for (const r of lock.roles) {
    const scope = [r.scope.paths.length ? `paths ${r.scope.paths.join(', ')}` : '', r.scope.kinds.length ? `kinds ${r.scope.kinds.join(', ')}` : ''].filter(Boolean).join(' · ') || 'anywhere';
    const marks = [
      r.units.some((u) => suspended.has(u)) ? 'suspended: blocked until the unit is fixed or the owner lifts it' : '',
      r.units.some((u) => changed.has(u)) ? "changed since the owner approved it: don't rely on it until they approve it again" : '',
    ].filter(Boolean);
    lines.push(`- **${r.role}** (${r.profile}): ${r.professional} · ${scope}${marks.length ? ` · **${marks.join('; ')}**` : ''}`);
  }
  lines.push('');
  if (status.projectChanged) lines.push(`${status.label}/${PROJECT_FILE} changed since activation: what it says now isn't active until the owner activates it.`, '');
  if (status.integrity.length) lines.push("`lore check` reports problems with the lock or its ledger: until the owner settles them, treat this staff as unapproved.", '');
  lines.push(
    'Before working in one of these scopes, open a task: `lore task open <id> --paths <globs> [--kind <kind>] --by <your agent id>`. It lists the requirements that apply and gives the suffix for your claim. `lore task close <id>` records the work as done, before its card moves to Done.',
    '',
    'Hiring, refining or writing a profile or professional follows `lore/policies/profiles.md`.',
  );
  return `${lines.join('\n')}\n`;
}
