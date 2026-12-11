// The owner's acts on profiles (docs/plans/profile-system.md, slice 3, D1):
// review, approve, activate, remove, upgrade, rollback, suspend and lift a
// suspension. Each act checks what it needs first and says what it found,
// so an agent can tell the owner exactly what's waiting. An act that
// changes what's active (approve, activate, remove, rollback, unsuspend,
// switching an upgrade, a review signed as the owner) then needs the owner
// at a real terminal, typing what the prompt asks for. Agents' shells have
// no terminal, so they get a refusal naming the command the owner runs.
//
// The terminal check is the caller's (`Gate`): the CLI asks whether stdin
// and stdout are both a TTY, and tests pass a gate of their own. Nothing in
// LORE reads an environment variable or a flag that would stand in for the
// owner. The owner HUD (slice 7, hud/server/owner.ts) is the one other
// gate: a HUD whose own process runs at the owner's terminal, acting for
// the browser it paired, with the same typed words; its acts are recorded
// `via: hud`. An agent that fakes a terminal on purpose isn't stopped by
// this; every owner act is in the ledger, and the next brief shows it.

import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { addProfilesPolicy, sourceErrors } from './authoring.ts';
import { canonicalJson, digestFiles, normalizeText, shortDigest } from './digest.ts';
import {
  AGENT_ID,
  appendEntry,
  approvalOf,
  authorOf,
  lockings,
  reviewsOf,
  SAY_AGENT,
  suspensions,
  type Entry,
  type Ledger,
  type Read,
} from './ledger.ts';
import {
  asLock,
  describeDiff,
  diffRequirements,
  LOCK_FILE,
  lockDigest,
  lockFrom,
  lockStatus,
  OWNER_HUD,
  sameStaff,
  writeLock,
  type Lock,
  type LockStatus,
  type RequirementDiff,
} from './lock.ts';
import { PROJECT_FILE, readProject, type ProjectConfig, type ProjectFile, type Waiver } from './project.ts';
import { resolve, type Resolution } from './resolve.ts';
import { compareVersions, DOCS, MANIFESTS, MAX_TEXT, ok, order, type Unit } from './schema.ts';
import { hiddenCode, loadUnits, lookup, type RepoUnits } from './units.ts';

/** How an act reaches the owner. */
export interface Gate {
  /**
   * The owner is there to ask: a real terminal (stdin and stdout both), or
   * the owner HUD's paired browser. An agent's shell has neither.
   */
  terminal: boolean;
  /** Ask the owner; the answer as typed. Only called when `terminal` is true. */
  ask(question: string): Promise<string>;
  /** Show lines before a question, so the owner reads what they're deciding first. */
  say?(lines: string[]): void;
}

export interface Act {
  set: RepoUnits;
  gate: Gate;
  /** The clock, for the ledger's times. */
  now?: () => Date;
  /** LORE's suite (suite/lore/), for the policy the first activation adds. */
  suiteDir?: string;
  /** Where the owner acts, when not at a terminal: the owner HUD. Recorded with the owner's entries. */
  via?: 'hud';
}

export interface Outcome {
  lines: string[];
  ok: boolean;
  /** The lock or a suspension changed, so the agents' generated files need regenerating. */
  regenerate?: boolean;
  /** Activation: the units it waits for, unapproved or suspended (the HUD lists them its own way). */
  waiting?: { unapproved: string[]; suspended: string[] };
}

interface State {
  status: LockStatus;
  ledger: Ledger;
  project: ProjectFile;
}

const timeOf = (act: Act) => (act.now?.() ?? new Date()).toISOString();
const where = (unit: Unit) => `${unit.where}/`;

function stateOf(set: RepoUnits): State {
  const status = lockStatus(set.root, set.labels.project);
  return { status, ledger: status.ledger, project: readProject(set.projectDir, set.labels.project, set.reserved) };
}

/**
 * Refuse an owner act in a shell without a terminal, naming the command the
 * owner runs; for the acts the owner HUD takes too (`hud`), that as well.
 */
function refuse(lines: string[], what: string, command: string, hud?: 'approve' | 'activate'): Outcome {
  lines.push(
    '',
    `${what} changes what this project's agents work under, so only the owner can do it, at a terminal${hud ? ' or in the owner HUD' : ''}. This shell has no terminal (an agent's shell never does), so LORE didn't.`,
    `Owner: run \`${command}\` in your own terminal.${hud ? ` Or run \`lore hud --owner\` there, and ${hud} in the browser tab it opens.` : ''}`,
    ...(hud ? [`Agent: \`${command} --ask --by YOUR-ID\` brings it to the owner HUD as a request, and \`--wait\` waits for the answer.`] : []),
  );
  return { lines, ok: false };
}

/** A ledger whose history changed takes no new entries until that's settled. */
function brokenLedger(ledger: Ledger): Outcome | null {
  if (!ledger.problems.length) return null;
  return {
    ok: false,
    lines: [
      `${ledger.where}'s history changed, so LORE won't add to it until that's settled:`,
      ...ledger.problems.map((p) => `  ✗ ${p}`),
      'Restore the file from a copy (or git, where lore/ is shared). If a merge joined two histories, keep every line of both.',
    ],
  };
}

/** Text an agent supplied for the ledger: short, and nothing hidden in it. */
function noteProblem(note: string | undefined, flag: string): string | null {
  if (note === undefined) return null;
  if (!note.trim()) return `${flag} is empty`;
  if (note.length > MAX_TEXT) return `${flag} is longer than ${MAX_TEXT} characters: keep the ledger's notes short and link to the detail`;
  if (note.includes('\n')) return `${flag} runs over more than one line: printed for the owner, a second line could pass for LORE's own output`;
  const hidden = hiddenCode(note);
  return hidden ? `${flag} holds a character nobody can see or a control character (${hidden.code}), so it could hide text from the owner` : null;
}

/** A unit identical to LORE's catalog copy: approval doesn't wait for a review. */
export function fromCatalog(set: RepoUnits, unit: Unit): boolean {
  return unit.origin === 'catalog' || set.units.some((u) => u.ref === unit.ref && u.origin === 'catalog' && u.digest === unit.digest);
}

function writeJson(file: string, value: unknown) {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}

/** project.json as the owner wrote it: what the ledger keeps, and what a rollback writes back. Only read once it has checked out. */
function rawProject(set: RepoUnits): Record<string, unknown> {
  return JSON.parse(normalizeText(readFileSync(path.join(set.projectDir, PROJECT_FILE), 'utf8'))) as Record<string, unknown>;
}

/** project.json with other profiles hired, changing nothing else the owner wrote; and how the resolver will read it. */
function withProfiles(set: RepoUnits, project: ProjectFile, config: ProjectConfig, profiles: string[]): { raw: Record<string, unknown>; file: ProjectFile } {
  const raw = { ...rawProject(set), profiles };
  const file = { ...project, config: { ...config, profiles }, digest: digestFiles([{ name: PROJECT_FILE, text: JSON.stringify(raw) }]) };
  return { raw, file };
}

/** Units in `after` and not `before`, and the reverse. */
function unitLines(before: { ref: string }[], after: { ref: string }[]): string[] {
  const was = new Set(before.map((u) => u.ref));
  const now = new Set(after.map((u) => u.ref));
  return [
    ...after.filter((u) => !was.has(u.ref)).map((u) => `  + ${u.ref}`),
    ...before.filter((u) => !now.has(u.ref)).map((u) => `  − ${u.ref}`),
  ];
}

/** What a resolution needs before it can be locked: each unit approved at its digest, none suspended. */
function waiting(res: Resolution, set: RepoUnits, ledger: Ledger): { unapproved: Unit[]; suspended: Read[] } {
  const held = suspensions(ledger);
  const units = res.units.map((u) => set.find(u.ref)!).filter(Boolean);
  return {
    unapproved: units.filter((u) => !approvalOf(ledger, u.digest)),
    suspended: units.map((u) => held.get(u.ref)).filter((s): s is Read => s !== undefined),
  };
}

const suspendedLine = (s: Read) => `  ✗ ${s.ref} is suspended (${s.at.slice(0, 10)}, ${s.by}${s.note ? `: ${s.note}` : ''})`;

/** A project.json's waivers, read from the copy a ledger entry keeps (or the file as read). */
function waiversIn(project: unknown): Waiver[] {
  const list = (project as { waivers?: unknown } | null | undefined)?.waivers;
  return Array.isArray(list) ? list.filter((w): w is Waiver => typeof w?.requirement === 'string') : [];
}

/**
 * The waivers a change of project.json adds and drops. A new waiver lets
 * tasks except a requirement, so it loosens, and the owner acknowledges it
 * with the rest of what loosens (slice 5).
 */
function waiverChanges(before: unknown, after: unknown): { lines: string[]; loosens: string[] } {
  const key = (w: Waiver) => JSON.stringify([w.requirement, w.tasks ?? null]);
  const was = new Set(waiversIn(before).map(key));
  const now = new Set(waiversIn(after).map(key));
  const added = waiversIn(after).filter((w) => !was.has(key(w)));
  const dropped = waiversIn(before).filter((w) => !now.has(key(w)));
  const lines = [
    ...added.map((w) => `  + waiver of ${w.requirement} (${w.tasks ? `tasks ${w.tasks.join(', ')}` : 'every task'}): ${w.reason} · loosens`),
    ...dropped.map((w) => `  − waiver of ${w.requirement}`),
  ];
  return { lines: lines.length ? ['Waivers:', ...lines] : [], loosens: added.map((w) => `waiver:${w.requirement}`) };
}

/** Ask the owner to type `word`; true when they did. */
async function typed(gate: Gate, question: string, word: string): Promise<boolean> {
  return (await gate.ask(`${question} Type "${word}" to confirm: `)).trim() === word;
}

/** Ask the owner to accept what an act lets go of, on its own. */
async function acceptLoosening(gate: Gate, loosens: string[], lines: string[]): Promise<boolean> {
  if (!loosens.length) return true;
  if (await typed(gate, `This lets go of ${loosens.length} requirement${loosens.length === 1 ? '' : 's'} (${loosens.join(', ')}).`, 'loosen')) return true;
  lines.push('Not done: letting go of requirements needs its own acknowledgment.');
  return false;
}

/** Copy the catalog's units into lore/profiles/, so the lock never depends on LORE's package. */
function copyIn(set: RepoUnits, res: Resolution): string[] {
  const copied: string[] = [];
  for (const u of res.units) {
    const unit = set.find(u.ref)!;
    if (unit.origin !== 'catalog') continue;
    const dest = path.join(set.projectDir, ...unit.id.split('/'), unit.version);
    mkdirSync(dest, { recursive: true });
    for (const name of [MANIFESTS[unit.kind], DOCS[unit.kind]]) copyFileSync(path.join(unit.dir, name), path.join(dest, name));
    copied.push(unit.ref);
  }
  if (copied.length) {
    const here = loadUnits({ projectDir: set.projectDir });
    const off = copied.filter((ref) => here.find(ref)?.digest !== set.find(ref)!.digest);
    if (off.length) throw new Error(`copying ${off.join(', ')} into ${set.labels.project}/ changed ${off.length === 1 ? 'its' : 'their'} digest`);
  }
  return copied;
}

/** Lock what `res` resolved to, record it, and say so. */
function lockIn(act: Act, s: State, res: Resolution, entry: Omit<Entry, 'prev' | 'lock' | 'state' | 'at' | 'by'>, config: Record<string, unknown>): { lock: Lock; copied: string[] } {
  const approvals = new Map(res.units.map((u) => [u.digest, approvalOf(s.ledger, u.digest)!.hash]));
  const lock = lockFrom(res, approvals, timeOf(act));
  const copied = copyIn(act.set, res);
  appendEntry(act.set.projectDir, s.ledger, { ...entry, at: lock.activated, by: 'owner', via: act.via, lock: lockDigest(lock), state: lock, project: config });
  writeLock(act.set.projectDir, lock);
  return { lock, copied };
}

// ── review ──────────────────────────────────────────────────────────

export async function review(act: Act, query: string, opts: { by?: string; verdict?: string; note?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const unit = lookup(set, query);
  if (!unit) return { ok: false, lines: [`No profile or professional "${query}" here: \`lore profile list\` shows what there is.`] };
  const lines = [`Review of ${unit.ref} (${shortDigest(unit.digest)}, ${where(unit)})`];
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  if (!opts.by) return { ok: false, lines: [...lines, '--by names the reviewer: your agent id, or owner (at a terminal).'] };
  if (opts.by !== 'owner' && !AGENT_ID.test(opts.by)) return { ok: false, lines: [...lines, `--by is ${SAY_AGENT}.`] };
  if (opts.verdict !== 'pass' && opts.verdict !== 'changes') return { ok: false, lines: [...lines, '--verdict is pass or changes.'] };
  const bad = noteProblem(opts.note, '--note');
  if (bad) return { ok: false, lines: [...lines, `${bad}.`] };
  if (opts.verdict === 'pass' && (!ok(unit) || (unit.origin === 'project' && sourceErrors(set, unit).length))) {
    return { ok: false, lines: [...lines, `It has errors, so it can't pass: \`lore profile validate ${unit.ref}\` lists them.`] };
  }
  const author = authorOf(s.ledger, unit.ref);
  if (author && author === opts.by) {
    return { ok: false, lines: [...lines, `${opts.by} drafted it, so its review has to come from someone else: another session or harness, or the owner (D2).`] };
  }
  if (opts.by === 'owner' && !gate.terminal) return refuse(lines, 'A review signed as the owner', `lore profile review ${unit.ref} --by owner --verdict ${opts.verdict}`);
  appendEntry(set.projectDir, s.ledger, { at: timeOf(act), event: 'review', by: opts.by, ref: unit.ref, digest: unit.digest, verdict: opts.verdict, note: opts.note });
  lines.push(`Recorded in ${s.ledger.where}: ${opts.by} · ${opts.verdict}${opts.note ? ` · ${opts.note}` : ''}`);
  lines.push(
    opts.verdict === 'pass'
      ? `Next: the owner approves it: \`lore profile approve ${unit.ref}\` at a terminal, or in ${OWNER_HUD}.`
      : 'Next: whoever adapts it makes the changes; the new version of the files needs a review of its own.',
  );
  return { ok: true, lines };
}

// ── approve ─────────────────────────────────────────────────────────

/** Why `unit` can't be approved yet, or null. */
export function blockedApproval(set: RepoUnits, ledger: Ledger, unit: Unit): string | null {
  if (!ok(unit)) return `has errors: \`lore profile validate ${unit.ref}\``;
  const held = suspensions(ledger).get(unit.ref);
  if (held) return `is suspended (${held.at.slice(0, 10)}, ${held.by}${held.note ? `: ${held.note}` : ''})`;
  if (fromCatalog(set, unit)) return null;
  const sources = sourceErrors(set, unit);
  if (sources.length) return `${sources[0].message}: \`lore profile validate ${unit.ref}\``;
  const last = reviewsOf(ledger, unit.digest).at(-1);
  if (!last) {
    return `was written or adapted here, so it needs an independent review of these files first: \`lore profile review ${unit.ref} --verdict pass\` by an agent other than its author (\`--by REVIEWER-ID\`), or by the owner at a terminal (\`--by owner\`) (D2)`;
  }
  if (last.verdict === 'changes') return `its last review (${last.by}, ${last.at.slice(0, 10)}) asked for changes${last.note ? `: ${last.note}` : ''}`;
  return null;
}

export async function approve(act: Act, queries: string[]): Promise<Outcome> {
  const { set, gate } = act;
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const lines: string[] = [];
  let targets: Unit[];
  if (queries.length) {
    const missing = queries.filter((q) => !lookup(set, q));
    if (missing.length) return { ok: false, lines: [`No profile or professional ${missing.map((q) => `"${q}"`).join(', ')} here: \`lore profile list\` shows what there is.`] };
    targets = [...new Set(queries.map((q) => lookup(set, q)!))];
  } else {
    if (!s.project.exists) return { ok: true, lines: [`Nothing to approve: ${s.project.where} doesn't hire anything yet.`] };
    const res = resolve(set, s.project);
    targets = res.units.map((u) => set.find(u.ref)!).filter((u) => u && !approvalOf(s.ledger, u.digest));
    if (!targets.length) return { ok: true, lines: [`Everything ${s.project.where} hires is approved at its current digest${s.status.file.lock ? '' : `: the owner puts it to work with \`lore profile activate\` at a terminal, or in ${OWNER_HUD}`}.`] };
    lines.push(`What ${s.project.where} hires and the owner hasn't approved at its current digest:`);
  }
  const ready: Unit[] = [];
  let blocked = 0;
  for (const unit of targets) {
    const approved = approvalOf(s.ledger, unit.digest);
    const head = `  ${unit.ref} · ${unit.kind} · ${shortDigest(unit.digest)} · ${fromCatalog(set, unit) ? "LORE's catalog, unchanged" : `written or adapted here (${where(unit)})`}`;
    if (approved) {
      lines.push(`${head} · already approved (${approved.at.slice(0, 10)})`);
      continue;
    }
    const why = blockedApproval(set, s.ledger, unit);
    if (why) {
      lines.push(`${head}`, `    ✗ ${why}`);
      blocked++;
      continue;
    }
    lines.push(head);
    for (const r of reviewsOf(s.ledger, unit.digest)) lines.push(`    reviewed by ${r.by} (${r.at.slice(0, 10)}): ${r.verdict}${r.note ? ` · ${r.note}` : ''}`);
    ready.push(unit);
  }
  if (!ready.length) return { ok: blocked === 0, lines };
  if (!gate.terminal) return refuse(lines, 'Approval', `lore profile approve ${ready.map((u) => u.ref).join(' ')}`, 'approve');
  let approvedAny = false;
  for (const unit of ready) {
    const m = unit.manifest!;
    const must = m.requirements.filter((q) => q.level === 'must').length;
    lines.push(
      '',
      `${unit.ref}: ${m.title}`,
      `  ${m.requirements.length} requirement${m.requirements.length === 1 ? '' : 's'} of its own (${must} must) · read it in full: \`lore profile show ${unit.ref}\` · ${where(unit)}`,
    );
    flush(lines, gate);
    const answer = (await gate.ask(`Approve ${unit.ref} at ${shortDigest(unit.digest)}? Type "${unit.id}" to approve it, or press Enter to skip: `)).trim();
    if (answer !== unit.id) {
      lines.push(`  not approved`);
      continue;
    }
    appendEntry(set.projectDir, s.ledger, { at: timeOf(act), event: 'approve', by: 'owner', via: act.via, ref: unit.ref, digest: unit.digest });
    lines.push(`  approved (${s.ledger.where})`);
    approvedAny = true;
  }
  if (approvedAny) lines.push('', 'Next: `lore profile activate` puts what project.json hires to work, once every unit it needs is approved.');
  return { ok: blocked === 0, lines };
}

/** Lines gathered so far go out before a prompt, when the gate can show them. */
function flush(lines: string[], gate: Gate) {
  if (gate.say) gate.say(lines.splice(0));
}

// ── activate ────────────────────────────────────────────────────────

/** What activating would do, as the owner sees it before confirming: at a terminal, or in the owner HUD. */
export interface ActivationPlan {
  res: Resolution;
  current: Lock | null;
  diff: RequirementDiff;
  waivers: { lines: string[]; loosens: string[] };
  /** What it lets go of, which the owner acknowledges on its own (`loosen`). */
  loosens: string[];
  /** The summary the owner reads. */
  lines: string[];
  /**
   * A fingerprint of all of it: the staff it would lock, the lock it
   * replaces, project.json, and what loosens. The owner HUD sends it back,
   * so what's activated is what the owner saw.
   */
  key: string;
  raw: Record<string, unknown>;
}

const isPlan = (p: ActivationPlan | Outcome): p is ActivationPlan => 'key' in p;

/** What activating would do; or the outcome saying why it can't, or needn't. */
function prepareActivation(set: RepoUnits, s: State, at: string): ActivationPlan | Outcome {
  if (!s.project.exists || (!s.project.config?.profiles.length && !s.status.file.lock?.hired.length)) {
    return { ok: false, lines: [`Nothing to activate: ${s.project.where} doesn't hire a profile.`] };
  }
  const res = resolve(set, s.project);
  if (!res.clean) return { ok: false, lines: ["What project.json hires doesn't resolve cleanly, so it can't be activated: `lore profile resolve` shows why."] };
  const need = waiting(res, set, s.ledger);
  if (need.unapproved.length || need.suspended.length) {
    return {
      ok: false,
      waiting: { unapproved: need.unapproved.map((u) => u.ref), suspended: need.suspended.map((s) => s.ref!) },
      lines: [
        'Not every unit it needs can be activated yet:',
        ...need.unapproved.map((u) => `  ✗ ${u.ref} isn't approved at ${shortDigest(u.digest)}`),
        ...need.suspended.map(suspendedLine),
        ...(need.unapproved.length
          ? [`The owner approves them first: \`lore profile approve\` at a terminal, or in ${OWNER_HUD}. The units written or adapted here need an independent review before that.`]
          : []),
      ],
    };
  }
  const current = s.status.file.lock;
  const draft = lockFrom(res, new Map(res.units.map((u) => [u.digest, approvalOf(s.ledger, u.digest)!.hash])), at);
  if (current && sameStaff(current, draft) && !s.status.problems.length) return { ok: true, lines: ['Already active: the lock matches what project.json hires.'] };
  const diff = diffRequirements(current?.requirements ?? [], draft.requirements);
  const raw = rawProject(set);
  const waivers = waiverChanges(current ? lockings(s.ledger).at(-1)?.project : undefined, raw);
  const loosens = [...diff.loosens, ...waivers.loosens];
  const lines = [
    `Activate: ${res.hired.join(', ')} · ${res.roles.length} role${res.roles.length === 1 ? '' : 's'} · ${res.units.length} unit${res.units.length === 1 ? '' : 's'}${current ? ` (replacing the lock of ${current.activated.slice(0, 10)})` : ''}`,
    ...unitLines(current?.units ?? [], res.units),
    ...describeDiff(diff),
    ...waivers.lines,
    ...res.roles.map((r) => `  role ${r.key}: ${r.professional}`),
  ];
  const staff = { ...draft, activated: '', units: draft.units.map((u) => ({ ...u, approval: '' })) };
  const key = digestFiles([{ name: 'activation.json', text: JSON.stringify({ staff: lockDigest(staff), current: s.status.file.digest ?? null, project: canonicalJson(raw), loosens }) }]);
  return { res, current, diff, waivers, loosens, lines, key, raw };
}

/** What `lore profile activate` would do now (the owner HUD shows it before the owner confirms). */
export function previewActivation(set: RepoUnits, now = new Date()): ActivationPlan | Outcome {
  const s = stateOf(set);
  return brokenLedger(s.ledger) ?? prepareActivation(set, s, now.toISOString());
}

/**
 * Activate what project.json hires. With `expect` (the owner HUD), only
 * when it would still do what the owner was shown.
 */
export async function activate(act: Act, opts: { expect?: string } = {}): Promise<Outcome> {
  const { set, gate } = act;
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const plan = prepareActivation(set, s, timeOf(act));
  if (!isPlan(plan)) return plan;
  if (opts.expect !== undefined && opts.expect !== plan.key) {
    return { ok: false, lines: ['What activating would do changed after it was shown (a file, an approval or the lock changed): look at it again before activating.'] };
  }
  const { res, loosens, raw } = plan;
  const lines = [...plan.lines];
  if (!gate.terminal) return refuse(lines, 'Activation', 'lore profile activate', 'activate');
  flush(lines, gate);
  if (!(await acceptLoosening(gate, loosens, lines))) return { ok: false, lines };
  if (!(await typed(gate, 'Activate this staff?', 'activate'))) return { ok: false, lines: [...lines, 'Not activated.'] };
  const { copied } = lockIn(act, s, res, { event: 'activate', loosens: loosens.length ? loosens : undefined }, raw);
  if (copied.length) lines.push(`Copied from LORE's catalog into ${set.labels.project}/: ${copied.join(', ')}.`);
  lines.push(`Activated: ${set.labels.project}/${LOCK_FILE} written, and recorded in ${s.ledger.where}.`);
  const policy = addProfilesPolicy(set.root, act.suiteDir);
  if (policy) lines.push(policy);
  return { ok: true, lines, regenerate: true };
}

// ── remove ──────────────────────────────────────────────────────────

export async function remove(act: Act, query: string): Promise<Outcome> {
  const { set, gate } = act;
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const current = s.status.file.lock;
  const config = s.project.config;
  if (!current || !config) return { ok: false, lines: [`Nothing is active to remove from: to stop hiring it, take it out of ${s.project.where}'s profiles.`] };
  const id = query.split('@')[0];
  const ref = config.profiles.find((r) => r.split('@')[0] === id && (!query.includes('@') || r === query));
  if (!ref) {
    const via = current.roles.find((r) => r.profile.split('@')[0] === id);
    return { ok: false, lines: [via ? `${query} isn't hired by ${s.project.where} itself: a hired profile requires it.` : `${query} isn't hired in ${s.project.where}.`] };
  }
  const next = withProfiles(set, s.project, config, config.profiles.filter((r) => r !== ref));
  const res = resolve(set, next.file);
  if (!res.clean) return { ok: false, lines: [`Without ${ref}, what's left doesn't resolve cleanly: settle that first (\`lore profile resolve\` after taking it out of project.json shows why).`] };
  const need = waiting(res, set, s.ledger);
  if (need.unapproved.length || need.suspended.length) {
    return {
      ok: false,
      lines: [`What stays hired without ${ref} can't be locked yet:`, ...need.unapproved.map((u) => `  ✗ ${u.ref} isn't approved at ${shortDigest(u.digest)}`), ...need.suspended.map(suspendedLine)],
    };
  }
  const draft = lockFrom(res, new Map(), timeOf(act));
  const diff = diffRequirements(current.requirements, draft.requirements);
  const lines = [
    `Remove ${ref} from the lock`,
    ...unitLines(current.units, res.units),
    ...describeDiff(diff),
    `Its files in ${set.labels.project}/ and the ledger stay, so what was done under it still reads.`,
  ];
  if (!gate.terminal) return refuse(lines, 'Removal', `lore profile remove ${ref}`);
  flush(lines, gate);
  const loosening = diff.loosens.length ? ` It lets go of ${diff.loosens.length} requirement${diff.loosens.length === 1 ? '' : 's'}.` : '';
  if (!(await typed(gate, `Remove ${ref}?${loosening}`, id))) return { ok: false, lines: [...lines, 'Not removed.'] };
  writeJson(path.join(set.projectDir, PROJECT_FILE), next.raw);
  lockIn(act, s, res, { event: 'remove', ref, loosens: diff.loosens.length ? diff.loosens : undefined }, next.raw);
  lines.push(`Removed: ${s.project.where} and ${set.labels.project}/${LOCK_FILE} no longer hire ${ref}, and ${s.ledger.where} records it.`);
  return { ok: true, lines, regenerate: true };
}

// ── upgrade ─────────────────────────────────────────────────────────

export async function upgrade(act: Act, query: string, to?: string): Promise<Outcome> {
  const { set, gate } = act;
  const s = stateOf(set);
  const config = s.project.config;
  const id = query.split('@')[0];
  const ref = config?.profiles.find((r) => r.split('@')[0] === id);
  if (!config || !ref) return { ok: false, lines: [`${id} isn't hired in ${s.project.where}: only a profile it hires itself can be upgraded.`] };
  const from = ref.split('@')[1];
  const versions = [...new Set(set.units.filter((u) => u.id === id && u.kind === 'profile').map((u) => u.version))].sort(compareVersions);
  const target = to ?? versions.filter((v) => compareVersions(v, from) > 0).at(-1);
  if (!target) return { ok: true, lines: [`${ref} is the newest version of ${id} here.`] };
  if (target === from) return { ok: true, lines: [`${s.project.where} already hires ${ref}.`] };
  const toRef = `${id}@${target}`;
  if (!set.find(toRef)) return { ok: false, lines: [`There's no ${toRef} in ${set.labels.project}/ or LORE's catalog (versions here: ${versions.join(', ')}).`] };
  const next = withProfiles(set, s.project, config, config.profiles.map((r) => (r === ref ? toRef : r)).sort(order));
  const before = resolve(set, s.project);
  const after = resolve(set, next.file);
  const diff = diffRequirements(lockFrom(before, new Map(), '').requirements, lockFrom(after, new Map(), '').requirements);
  const lines = [
    `Upgrade ${ref} → ${toRef}${compareVersions(target, from) < 0 ? ' (an earlier version)' : ''}`,
    ...unitLines(before.units, after.units),
    ...describeDiff(diff),
  ];
  if (diff.loosens.length) lines.push(`It loosens: activating it asks the owner to accept letting go of ${diff.loosens.join(', ')}, on its own.`);
  if (!after.clean) lines.push(`At ${toRef} the hires don't resolve cleanly yet: after switching, \`lore profile resolve\` shows what to settle.`);
  if (!gate.terminal) {
    lines.push('', `This is a preview. The owner switches ${s.project.where} at a terminal (\`lore profile upgrade ${id} --to ${target}\`), then approves and activates.`);
    return { ok: true, lines };
  }
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  flush(lines, gate);
  if (!(await typed(gate, `Switch ${s.project.where} to ${toRef}?`, id))) return { ok: false, lines: [...lines, 'Not switched.'] };
  writeJson(path.join(set.projectDir, PROJECT_FILE), next.raw);
  appendEntry(set.projectDir, s.ledger, { at: timeOf(act), event: 'upgrade', by: 'owner', ref: toRef, from: ref, to: toRef, loosens: diff.loosens.length ? diff.loosens : undefined });
  lines.push(`Switched: ${s.project.where} hires ${toRef}. Nothing changes for the agents until the owner approves what's new (\`lore profile approve\`) and activates.`);
  return { ok: true, lines };
}

// ── rollback ────────────────────────────────────────────────────────

export async function rollback(act: Act, prefix?: string): Promise<Outcome> {
  const { set, gate } = act;
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const written = lockings(s.ledger);
  const last = written.at(-1);
  if (!last) return { ok: false, lines: [`${s.ledger.where} records no lock to go back to.`] };
  let entry: Read | undefined;
  if (prefix) {
    const want = prefix.startsWith('sha256:') ? prefix : `sha256:${prefix}`;
    const found = [...new Map(written.filter((e) => e.lock!.startsWith(want)).map((e) => [e.lock, e])).values()];
    if (found.length > 1) return { ok: false, lines: [`${prefix} names more than one lock: give more of its digest (\`lore profile status\` lists them).`] };
    entry = found[0];
    if (!entry) return { ok: false, lines: [`No lock in ${s.ledger.where} starts with ${prefix}.`] };
  } else {
    // A lock edited by hand goes back to the ledger's last one; otherwise, to the one before it.
    entry = s.status.file.digest !== last.lock ? last : written.findLast((e) => e.lock !== last.lock);
    if (!entry) return { ok: false, lines: ['There is only one lock in the ledger, and it is the one in place.'] };
  }
  const lock = asLock(entry.state);
  if (!lock || lockDigest(lock) !== entry.lock) return { ok: false, lines: [`${s.ledger.where} line ${entry.line} doesn't hold the lock it names.`] };
  const lines = [`Roll back to the lock activated on ${lock.activated.slice(0, 10)} (${s.ledger.where} line ${entry.line}, ${shortDigest(entry.lock!)}): ${lock.hired.join(', ') || 'nothing hired'}`];
  const here = loadUnits({ projectDir: set.projectDir });
  const off = lock.units.filter((u) => here.find(u.ref)?.digest !== u.digest);
  const held = suspensions(s.ledger);
  const suspended = lock.units.map((u) => held.get(u.ref)).filter((x): x is Read => x !== undefined);
  if (off.length || suspended.length) {
    return {
      ok: false,
      lines: [
        ...lines,
        ...off.map((u) => `  ✗ ${u.ref}: ${set.labels.project}/${u.ref.replace('@', '/')}/ ${here.find(u.ref) ? 'changed since then' : 'is gone'}, so it can't be restored as approved`),
        ...suspended.map(suspendedLine),
      ],
    };
  }
  const current = s.status.file.lock;
  const diff = diffRequirements(current?.requirements ?? [], lock.requirements);
  const waivers = waiverChanges(last.project, entry.project);
  const loosens = [...diff.loosens, ...waivers.loosens];
  lines.push(...unitLines(current?.units ?? [], lock.units), ...describeDiff(diff), ...waivers.lines);
  if (!gate.terminal) return refuse(lines, 'Rollback', `lore profile rollback ${shortDigest(entry.lock!).slice('sha256:'.length)}`);
  flush(lines, gate);
  if (!(await acceptLoosening(gate, loosens, lines))) return { ok: false, lines };
  if (!(await typed(gate, 'Restore this lock and the project.json it was activated with?', 'rollback'))) return { ok: false, lines: [...lines, 'Not rolled back.'] };
  if (entry.project !== null && entry.project !== undefined) writeJson(path.join(set.projectDir, PROJECT_FILE), entry.project);
  appendEntry(set.projectDir, s.ledger, {
    at: timeOf(act),
    event: 'rollback',
    by: 'owner',
    lock: entry.lock,
    state: lock,
    project: entry.project,
    loosens: loosens.length ? loosens : undefined,
  });
  writeLock(set.projectDir, lock);
  lines.push(`Rolled back: ${set.labels.project}/${LOCK_FILE} and ${s.project.where} are as they were on ${lock.activated.slice(0, 10)}, and ${s.ledger.where} records it.`);
  return { ok: true, lines, regenerate: true };
}

// ── suspend, unsuspend ──────────────────────────────────────────────

export async function suspend(act: Act, query: string, opts: { by?: string; reason?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const unit = lookup(set, query);
  if (!unit) return { ok: false, lines: [`No profile or professional "${query}" here: \`lore profile list\` shows what there is.`] };
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const by = opts.by ?? (gate.terminal ? 'owner' : undefined);
  if (!by) return { ok: false, lines: ['--by names who suspends it: your agent id.'] };
  if (by === 'owner' && !gate.terminal) return { ok: false, lines: ["--by owner needs the owner's terminal: an agent gives its own id."] };
  if (by !== 'owner' && !AGENT_ID.test(by)) return { ok: false, lines: [`--by is ${SAY_AGENT}.`] };
  if (!opts.reason) return { ok: false, lines: ['--reason says what the defect is (security or integrity), so the owner can judge the fix.'] };
  const bad = noteProblem(opts.reason, '--reason');
  if (bad) return { ok: false, lines: [`${bad}.`] };
  const held = suspensions(s.ledger).get(unit.ref);
  if (held) return { ok: true, lines: [`${unit.ref} is already suspended (${held.at.slice(0, 10)}, ${held.by}${held.note ? `: ${held.note}` : ''}).`] };
  appendEntry(set.projectDir, s.ledger, { at: timeOf(act), event: 'suspend', by, ref: unit.ref, note: opts.reason });
  const active = s.status.file.lock?.units.some((u) => u.ref === unit.ref);
  return {
    ok: true,
    regenerate: active,
    lines: [
      `Suspended ${unit.ref} (${s.ledger.where}): ${opts.reason}`,
      active ? "Its roles are blocked, and the agents' instructions say so." : "It isn't active; it can't be approved or activated while suspended.",
      `The fix can go ahead meanwhile: a fixed version is approved and activated as usual. The owner lifts the suspension with \`lore profile unsuspend ${unit.ref}\`.`,
    ],
  };
}

export async function unsuspend(act: Act, query: string, opts: { reason?: string }): Promise<Outcome> {
  const { set, gate } = act;
  const unit = lookup(set, query);
  if (!unit) return { ok: false, lines: [`No profile or professional "${query}" here: \`lore profile list\` shows what there is.`] };
  const s = stateOf(set);
  const broken = brokenLedger(s.ledger);
  if (broken) return broken;
  const held = suspensions(s.ledger).get(unit.ref);
  if (!held) return { ok: true, lines: [`${unit.ref} isn't suspended.`] };
  const bad = noteProblem(opts.reason, '--reason');
  if (bad) return { ok: false, lines: [`${bad}.`] };
  const lines = [`${unit.ref} was suspended on ${held.at.slice(0, 10)} by ${held.by}${held.note ? `: ${held.note}` : ''}`];
  if (!gate.terminal) return refuse(lines, 'Lifting a suspension', `lore profile unsuspend ${unit.ref}`);
  flush(lines, gate);
  if (!(await typed(gate, `Lift the suspension of ${unit.ref}?`, unit.id))) return { ok: false, lines: [...lines, 'Still suspended.'] };
  appendEntry(set.projectDir, s.ledger, { at: timeOf(act), event: 'unsuspend', by: 'owner', ref: unit.ref, note: opts.reason });
  lines.push(`Lifted (${s.ledger.where}).`);
  return { ok: true, lines, regenerate: true };
}

// ── status ──────────────────────────────────────────────────────────

const RECENT_DAYS = 14;
const OWNER_ACTS: Record<string, string> = { approve: 'approved', activate: 'activated', remove: 'removed', rollback: 'rolled back to', unsuspend: 'lifted the suspension of', upgrade: 'switched project.json to', task: 'acted on' };
const TASK_ACTS: Record<string, string> = { scope: 'decided the scope of', review: 'reviewed', settle: 'settled a conflict in' };

/** The owner's recent acts, newest first, as short phrases. */
export function ownerActs(ledger: Ledger, now: Date, days = RECENT_DAYS): string[] {
  const since = now.getTime() - days * 24 * 60 * 60 * 1000;
  return ledger.entries
    .filter((e) => e.by === 'owner' && OWNER_ACTS[e.event] && Date.parse(e.at) >= since)
    .reverse()
    .map((e) => {
      if (e.event === 'task') return `${e.at.slice(0, 10)} ${e.act === 'migrate' ? `moved task ${e.task} to the current lock` : `${TASK_ACTS[e.act!]} task ${e.task}`}`;
      const lock = e.state as Lock | undefined;
      const what = e.event === 'approve' ? `${e.ref} (${shortDigest(e.digest!)})` : e.event === 'remove' || e.event === 'upgrade' || e.event === 'unsuspend' ? e.ref : lock?.hired.join(', ') || 'nothing hired';
      return `${e.at.slice(0, 10)} ${OWNER_ACTS[e.event]} ${what}${e.via === 'hud' ? ' in the HUD' : ''}`;
    });
}

interface Waiting {
  /** What project.json hires. */
  hired: string[];
  /** Each unit waiting for the owner's approval and why, then whether it can be activated. */
  lines: string[];
  /** What project.json hires isn't the staff in the lock: there's something to activate. */
  changed: boolean;
  /** It resolves cleanly, and every unit it needs is approved and not suspended. */
  ready: boolean;
}

/**
 * What waits for the owner. With `where`, it also says where the owner acts
 * (a terminal, or the owner HUD), for `lore profile status`; `lore init`
 * leaves that out, as it closes with a line of its own saying both.
 */
function waitingFor(set: RepoUnits, s: State, where = false): Waiting {
  const lock = s.status.file.lock;
  const out: Waiting = { hired: s.project.config?.profiles ?? [], lines: [], changed: false, ready: false };
  if (!s.project.exists || !s.project.config) return out;
  const res = resolve(set, s.project);
  const need = waiting(res, set, s.ledger);
  const pending = need.unapproved.filter((u) => !lock?.units.some((l) => l.ref === u.ref && l.digest === u.digest));
  if (pending.length) {
    out.lines.push(`Waiting for the owner's approval (${s.project.where} hires them):`);
    const blocked = pending.map((u) => blockedApproval(set, s.ledger, u));
    pending.forEach((u, i) => out.lines.push(`  ${u.ref} · ${shortDigest(u.digest)} · ${blocked[i] ?? 'ready: `lore profile approve`'}`));
    if (where && blocked.some((b) => b === null)) out.lines.push(`The owner approves at a terminal, or in ${OWNER_HUD}.`);
  }
  out.ready = res.clean && !pending.length && !need.suspended.length;
  out.changed = !lock || !sameStaff(lock, lockFrom(res, new Map(res.units.map((u) => [u.digest, approvalOf(s.ledger, u.digest)?.hash ?? ''])), lock.activated));
  if (out.changed) {
    if (out.ready) {
      out.lines.push(
        where
          ? `Ready to activate: what ${s.project.where} hires is approved. The owner activates: \`lore profile activate\` at a terminal, or in ${OWNER_HUD}.`
          : `Ready to activate: what ${s.project.where} hires is approved.`,
      );
    }
    else if (!res.clean) out.lines.push(`${s.project.where} doesn't resolve cleanly: \`lore profile resolve\` shows why.`);
  }
  return out;
}

/** What project.json hires that the owner hasn't activated yet, as `lore profile status` says it (`lore init`, after selecting profiles). */
export function awaitingOwner(set: RepoUnits): Waiting {
  return waitingFor(set, stateOf(set));
}

/** `lore profile status`: the lock, its roles and units, what's waiting, and the ledger. */
export function describeStatus(set: RepoUnits, now = new Date()): Outcome {
  const s = stateOf(set);
  const { status, ledger } = s;
  const lock = status.file.lock;
  const lines: string[] = [];
  if (!status.file.exists) lines.push(`No lock: core only. Nothing is active until the owner activates what ${s.project.where} hires.`);
  else if (lock) {
    lines.push(`Lock (${status.file.where}): activated ${lock.activated.slice(0, 10)} · ${lock.hired.join(', ') || 'nothing hired'} · ${shortDigest(status.file.digest)}`);
    const changed = new Map(status.changed.map((c) => [c.ref, c]));
    const held = new Set(status.suspended.map((x) => x.ref));
    for (const r of lock.roles) lines.push(`  role ${r.key}: ${r.professional}${r.units.some((u) => held.has(u)) ? ' · suspended' : ''}${r.units.some((u) => changed.has(u)) ? ' · changed since approval' : ''}`);
    for (const u of lock.units) {
      const c = changed.get(u.ref);
      lines.push(`  ${u.ref} · ${shortDigest(u.digest)}${c ? (c.now ? ` · now ${shortDigest(c.now)}, changed since approval` : ' · files gone') : ''}${held.has(u.ref) ? ' · suspended' : ''}`);
    }
  }
  lines.push(...waitingFor(set, s, true).lines);
  const held = suspensions(ledger);
  const elsewhere = [...held.values()].filter((h) => !lock?.units.some((u) => u.ref === h.ref));
  for (const h of elsewhere) lines.push(`Suspended: ${h.ref} (${h.at.slice(0, 10)}, ${h.by}${h.note ? `: ${h.note}` : ''})`);
  if (ledger.exists) {
    const acts = ownerActs(ledger, now);
    lines.push(`Ledger (${ledger.where}): ${ledger.entries.length} entr${ledger.entries.length === 1 ? 'y' : 'ies'}${ledger.problems.length ? '' : ', history intact'}`);
    for (const a of acts.slice(0, 6)) lines.push(`  ${a}`);
  }
  for (const p of status.problems) lines.push(`  ✗ ${p}`);
  for (const w of status.warnings) lines.push(`  ! ${w}`);
  return { ok: !status.problems.length, lines };
}
