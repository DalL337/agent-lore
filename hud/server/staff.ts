// The HUD's view of the hired staff (docs/plans/profile-system.md, slice 7):
// what the Staff panel shows (each unit project.json hires or the lock holds,
// where it stands with the owner, its reviews and requirements, and what
// activating would change, requirement by requirement), the task linked to
// a card, for the card drawer, and the owner's two acts in the HUD, approve
// and activate.
//
// The acts run the same code as `lore profile approve` and `activate`
// (profiles/lifecycle.ts), through a gate that answers with the words the
// owner typed in the page: the same words the terminal asks for. Only the
// owner HUD reaches them (owner.ts); the server checks that, not this file.
// What's approved is the digest the page showed, and what's activated is
// the plan the page showed (its key), or nothing.

import type {
  DiffLine,
  HireUnits,
  Proposal,
  StaffActivation,
  StaffMatch,
  StaffReview,
  StaffRole,
  StaffUnit,
  StaffUnitDetail,
  StaffView,
  TaskView,
  UnitState,
} from '../shared/types.ts';
import { bounds } from './profiles/describe.ts';
import { shortDigest } from './profiles/digest.ts';
import { approvalOf, authorOf, reviewsOf, suspensions, type Ledger, type Read } from './profiles/ledger.ts';
import {
  activate,
  approve,
  blockedApproval,
  fromCatalog,
  ownerActs,
  previewActivation,
  type ActivationPlan,
  type Gate,
  type Outcome,
} from './profiles/lifecycle.ts';
import { lockStatus, requirementSummary, type Lock } from './profiles/lock.ts';
import { readProject } from './profiles/project.ts';
import { resolve } from './profiles/resolve.ts';
import { discover, evidenceText } from './profiles/staffing.ts';
import { compareVersions, DOCS, order, type Requirement, type Unit } from './profiles/schema.ts';
import { labeller, openFor, readTasks, sayBlock, claimSuffix } from './profiles/tasks.ts';
import { ancestry, lookup, type RepoUnits } from './profiles/units.ts';

const idOf = (ref: string) => ref.slice(0, ref.indexOf('@'));
const reviewOf = (e: Read): StaffReview => ({ by: e.by, at: e.at, verdict: e.verdict!, ...(e.note ? { note: e.note } : {}) });

/** Where a unit stands: suspended, active at this digest, approved and waiting to be activated, ready for the owner, or waiting on something else. */
function standing(set: RepoUnits, ledger: Ledger, lock: Lock | null, held: Map<string, Read>, unit: Unit): { state: UnitState; why?: string; approved?: string } {
  const locked = lock?.units.find((u) => u.ref === unit.ref);
  const changed = locked && locked.digest !== unit.digest ? `changed since the owner approved it (the lock holds ${shortDigest(locked.digest)})` : undefined;
  const s = held.get(unit.ref);
  if (s) return { state: 'suspended', why: `suspended ${s.at.slice(0, 10)} by ${s.by}${s.note ? `: ${s.note}` : ''}` };
  const approval = approvalOf(ledger, unit.digest);
  if (locked && !changed) return { state: 'active', approved: approval?.at };
  if (approval) return { state: 'approved', approved: approval.at, why: changed };
  const blocked = blockedApproval(set, ledger, unit);
  if (!blocked) return { state: 'ready', why: changed };
  return { state: 'waiting', why: changed ? `${changed}; it ${blocked}` : `it ${blocked}` };
}

function unitSummary(set: RepoUnits, ledger: Ledger, lock: Lock | null, held: Map<string, Read>, unit: Unit): StaffUnit {
  const author = authorOf(ledger, unit.ref);
  return {
    ref: unit.ref,
    id: unit.id,
    version: unit.version,
    kind: unit.kind,
    title: unit.manifest?.title ?? null,
    digest: unit.digest,
    short: shortDigest(unit.digest),
    origin: unit.origin,
    where: `${unit.where}/`,
    fromCatalog: fromCatalog(set, unit),
    ...standing(set, ledger, lock, held, unit),
    reviews: reviewsOf(ledger, unit.digest).map(reviewOf),
    ...(author ? { author } : {}),
  };
}

const byKind = (a: { kind: string; ref: string }, b: { kind: string; ref: string }) => (a.kind === b.kind ? order(a.ref, b.ref) : a.kind === 'profile' ? -1 : 1);

/** Requirement texts, by id, from these units' own manifests. */
function textsOf(units: (Unit | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of units) for (const q of u?.manifest?.requirements ?? []) if (!out.has(q.id)) out.set(q.id, q.text);
  return out;
}

/** Activating, as the page shows it: the requirement diff with each requirement's text, where LORE still has it. */
function activationOf(set: RepoUnits, plan: ActivationPlan): StaffActivation {
  const { res, current, diff } = plan;
  const after = new Map(res.requirements.map((q) => [q.id, q.text]));
  const levels = new Map(requirementSummary(res).map((q) => [q.id, q.level]));
  const before = textsOf((current?.units ?? []).map((u) => set.find(u.ref)));
  const was = new Map((current?.requirements ?? []).map((q) => [q.id, q.level]));
  const line = (mark: DiffLine['mark'], id: string, level: 'must' | 'should', text: string | undefined, loosens = false): DiffLine => ({
    mark,
    id,
    level,
    ...(text ? { text } : {}),
    loosens,
  });
  const requirements = [
    ...diff.added.map((q) => line('+', q.id, q.level, after.get(q.id))),
    ...diff.raised.map((id) => line('↑', id, 'must', after.get(id))),
    ...diff.changed.map((id) => line('~', id, levels.get(id) ?? was.get(id) ?? 'must', after.get(id))),
    ...diff.lowered.map((id) => line('↓', id, 'should', after.get(id), true)),
    ...diff.removed.map((q) => line('−', q.id, q.level, before.get(q.id), true)),
  ];
  const locked = new Set((current?.units ?? []).map((u) => u.ref));
  const now = new Set(res.units.map((u) => u.ref));
  return {
    key: plan.key,
    hired: res.hired,
    replacing: current?.activated ?? null,
    units: [
      ...res.units.filter((u) => !locked.has(u.ref)).map((u) => ({ ref: u.ref, change: '+' as const })),
      ...(current?.units ?? []).filter((u) => !now.has(u.ref)).map((u) => ({ ref: u.ref, change: '−' as const })),
    ],
    requirements,
    waivers: plan.waivers.lines.slice(1).map((l) => l.trim()),
    roles: res.roles.map((r) => ({ key: r.key, professional: r.professional })),
    loosens: plan.loosens,
  };
}

/** The Staff panel: the lock and its roles, each unit hired or locked and where it stands, and what activating would do. */
/**
 * Where a proposal's hires have got to in lore/profiles/, for the Staff
 * panel to say where each one stands. This repository's own profile is the
 * one project.json hires, else the newest drafted here. A hire from the
 * catalog is its catalog unit; one to specialize or write is the unit drafted
 * under the id `lore probe apply`'s card suggests (`<base>/<id>`, or `<id>`),
 * newest version first. A draft under another id isn't found: the panel then
 * says the agent hasn't drafted it, the nearest honest reading.
 */
export function hireUnits(set: RepoUnits, p: Proposal): HireUnits {
  const status = lockStatus(set.root, set.labels.project);
  const summary = (u: Unit) => unitSummary(set, status.ledger, status.file.lock, suspensions(status.ledger), u);
  const project = readProject(set.projectDir, set.labels.project, set.reserved);
  const hired = new Set(project.config?.profiles ?? []);
  const newest = (units: Unit[]) => [...units].sort((a, b) => compareVersions(a.version, b.version)).at(-1);
  const own = set.units.filter((u) => u.origin === 'project' && u.kind === 'profile');
  const profile = newest(own.filter((u) => hired.has(u.ref))) ?? newest(own);
  // Who staffs what: every profile project.json hires, then the one drafted here. The first to staff an id is its profile.
  const staffing = [...set.units.filter((u) => u.kind === 'profile' && hired.has(u.ref)), ...(profile && !hired.has(profile.ref) ? [profile] : [])];
  const staffedBy = new Map<string, { profile: Unit; ref: string }>();
  for (const u of staffing) {
    if (u.manifest?.kind !== 'profile') continue;
    for (const x of u.manifest.staff) if (!staffedBy.has(idOf(x.professional))) staffedBy.set(idOf(x.professional), { profile: u, ref: x.professional });
  }
  const hires: HireUnits['hires'] = {};
  for (const x of p.professionals) {
    if (p.choices[x.id]?.choice !== 'hire') continue;
    const ids = x.from === 'base' && x.ref ? [`${idOf(x.ref)}/${x.id}`, x.id] : [x.id];
    const unit =
      x.from === 'catalog'
        ? x.ref
          ? set.find(x.ref)
          : undefined
        : newest(set.units.filter((u) => u.origin === 'project' && u.kind === 'professional' && ids.includes(u.id)));
    const by = unit ? staffedBy.get(unit.id) : undefined;
    // What one Approve covers: the profile that staffs it, the professional at the version it names, and its bases.
    const pro = by ? (set.find(by.ref) ?? unit!) : undefined;
    const needs = by && pro ? [...new Map([by.profile, pro, ...ancestry(pro, set)].map((u) => [u.ref, u])).values()] : [];
    hires[x.id] = { ...(unit ? { unit: summary(unit) } : {}), onProfile: Boolean(by), ...(needs.length ? { needs: needs.map(summary) } : {}) };
  }
  return { profile: profile ? { ...summary(profile), hired: hired.has(profile.ref) } : null, hires };
}

export function staffView(set: RepoUnits, now = new Date()): StaffView {
  const status = lockStatus(set.root, set.labels.project);
  const { ledger } = status;
  const lock = status.file.lock;
  const project = readProject(set.projectDir, set.labels.project, set.reserved);
  const held = suspensions(ledger);
  const hired = project.config?.profiles ?? [];
  const refs = new Set<string>(lock?.units.map((u) => u.ref) ?? []);
  if (project.exists && project.config) for (const u of resolve(set, project).units) refs.add(u.ref);
  const units: StaffUnit[] = [];
  for (const ref of refs) {
    const unit = set.find(ref);
    if (unit) units.push(unitSummary(set, ledger, lock, held, unit));
    else {
      const locked = lock?.units.find((u) => u.ref === ref);
      units.push({
        ref,
        id: idOf(ref),
        version: ref.slice(ref.indexOf('@') + 1),
        kind: locked?.kind ?? 'professional',
        title: null,
        digest: locked?.digest ?? '',
        short: locked ? shortDigest(locked.digest) : '',
        origin: 'project',
        where: `${set.labels.project}/${idOf(ref)}/${ref.slice(ref.indexOf('@') + 1)}/`,
        fromCatalog: false,
        state: 'changed',
        why: `its files are gone from ${set.labels.project}/`,
        reviews: [],
      });
    }
  }
  units.sort(byKind);
  const changed = new Set(status.changed.map((c) => c.ref));
  const suspended = new Set(status.suspended.map((s) => s.ref));
  const roles: StaffRole[] = (lock?.roles ?? []).map((r) => ({
    key: r.key,
    role: r.role,
    profile: r.profile,
    professional: r.professional,
    scope: r.scope,
    flags: [...(r.units.some((u) => suspended.has(u)) ? ['suspended'] : []), ...(r.units.some((u) => changed.has(u)) ? ['changed since approval'] : [])],
  }));
  let activation: StaffView['activation'];
  if (!hired.length && !lock?.hired.length) activation = { state: 'none', lines: [], matches: matchesHere(set) };
  else {
    const plan = previewActivation(set, now);
    if ('key' in plan) activation = { state: 'ready', plan: activationOf(set, plan) };
    else if (plan.ok) activation = { state: 'current', lines: plan.lines };
    else activation = { state: 'blocked', lines: plan.lines, ...(plan.waiting ? { waiting: plan.waiting } : {}) };
  }
  return {
    project: { where: project.where, exists: project.exists, hired },
    lock: lock ? { where: status.file.where, activated: lock.activated, short: shortDigest(status.file.digest), hired: lock.hired } : null,
    roles,
    units,
    activation,
    problems: status.problems,
    warnings: status.warnings,
    acts: ownerActs(ledger, now),
    ledger: ledger.exists ? { where: ledger.where, entries: ledger.entries.length, intact: !ledger.problems.length } : null,
  };
}

/**
 * While nothing is hired, the profiles this repository's files point to, as
 * `lore init`'s Staffing step finds them: the Staff panel offers those, and
 * no profile the repository gives no sign of.
 */
function matchesHere(set: RepoUnits): StaffMatch[] {
  try {
    return discover(set)
      .recommended.filter((c) => !c.blocked.length)
      .map((c) => ({ ref: c.ref, title: c.title, seen: c.evidence.map(evidenceText) }));
  } catch {
    return [];
  }
}

const fingerprint = (q: Requirement) => JSON.stringify([q.text, q.check, q.basis, q.waivable, q.args ?? null]);

/** One unit's own requirements against another version's, with the text of each. */
function compare(before: Requirement[], after: Requirement[]): DiffLine[] {
  const was = new Map(before.map((q) => [q.id, q]));
  const now = new Set(after.map((q) => q.id));
  const out: DiffLine[] = [];
  for (const q of after) {
    const old = was.get(q.id);
    if (!old) out.push({ mark: '+', id: q.id, level: q.level, text: q.text, loosens: false });
    else if (old.level === 'should' && q.level === 'must') out.push({ mark: '↑', id: q.id, level: q.level, text: q.text, loosens: false });
    else if (old.level === 'must' && q.level === 'should') out.push({ mark: '↓', id: q.id, level: q.level, text: q.text, loosens: true });
    else if (fingerprint(old) !== fingerprint(q)) out.push({ mark: '~', id: q.id, level: q.level, text: q.text, loosens: false });
  }
  for (const q of before) if (!now.has(q.id)) out.push({ mark: '−', id: q.id, level: q.level, text: q.text, loosens: true });
  return out;
}

/** One unit's page: its manifest, its document, its reviews, and what it changes against the version the lock holds. */
export function unitDetail(set: RepoUnits, ref: string): StaffUnitDetail | null {
  const unit = lookup(set, ref);
  if (!unit) return null;
  const status = lockStatus(set.root, set.labels.project);
  const { ledger } = status;
  const lock = status.file.lock;
  const base = unitSummary(set, ledger, lock, suspensions(ledger), unit);
  const m = unit.manifest;
  const chain = ancestry(unit, set);
  const raised = new Set(m?.kind === 'professional' ? [...m.raise, ...chain.flatMap((u) => (u.manifest?.kind === 'professional' ? u.manifest.raise : []))] : []);
  const older = lock?.units.find((u) => idOf(u.ref) === unit.id && u.ref !== unit.ref);
  const olderUnit = older ? set.find(older.ref) : undefined;
  return {
    ...base,
    ...(m?.description ? { description: m.description } : {}),
    ...(m?.limitations ? { limitations: m.limitations } : {}),
    doc: unit.doc,
    docName: DOCS[unit.kind],
    issues: unit.issues.map((i) => ({ level: i.level, message: i.message, ...(i.at ? { at: i.at } : {}) })),
    extends: chain.map((u) => u.ref),
    requirements: (m?.requirements ?? []).map((q) => ({
      id: q.id,
      level: q.level,
      text: q.text,
      check: q.check,
      basis: q.basis,
      sources: q.sources,
      waivable: q.waivable,
      ...(q.args ? { args: q.args } : {}),
      conflicts: q.conflicts,
    })),
    inherited: [...chain].reverse().flatMap((u) =>
      (u.manifest?.requirements ?? []).map((q) => ({ id: q.id, level: raised.has(q.id) ? ('must' as const) : q.level, from: u.ref })),
    ),
    deliverables: m?.kind === 'professional' ? m.deliverables : [],
    workReviews: m?.kind === 'professional' ? m.reviews : [],
    capabilities: m?.kind === 'professional' ? m.capabilities : [],
    staff: m?.kind === 'profile' ? m.staff.map((s) => ({ role: s.role, professional: s.professional, paths: s.scope.paths, kinds: s.scope.kinds })) : [],
    reviewing: m?.kind === 'profile' ? m.reviews : [],
    signals: m?.kind === 'profile' ? m.signals.map((s) => (s.file !== undefined ? `file ${s.file}` : `${s.manifest} depends on ${s.dependency}`)) : [],
    requires: m?.kind === 'profile' ? m.requires : [],
    conflicts: m?.kind === 'profile' ? m.conflicts : [],
    parameters: (m?.parameters ?? []).map((p) => ({ id: p.id, type: p.type, ...(p.text ? { text: p.text } : {}), bounds: bounds(p) })),
    sources: m?.sources ?? [],
    compared: older && olderUnit?.manifest ? { with: older.ref, lines: compare(olderUnit.manifest.requirements, m?.requirements ?? []) } : null,
    approvable: base.state === 'ready',
  };
}

/** The tasks linked to a board card, for its drawer. */
export function taskViews(tasksDir: string, root: string, card: string): TaskView[] {
  const linked = readTasks(tasksDir).filter((t) => t.record?.card === card);
  if (!linked.length) return [];
  const held = suspensions(lockStatus(root).ledger);
  return linked.map(({ id, record: r, problems }) => {
    const label = labeller(r!.roles.map((x) => x.key));
    // openFor lists the task's blocks, then the roles blocked now, then each open must: the drawer shows the musts as items.
    const open = r!.closed ? [] : openFor(r!, held);
    const openMusts = r!.closed ? 0 : r!.items.filter((i) => i.level === 'must' && (i.status === 'pending' || i.status === 'failed' || i.status === 'blocked')).length;
    return {
      id,
      ...(r!.card ? { card: r!.card } : {}),
      closed: r!.closed ? { at: r!.closed.at, by: r!.closed.by } : null,
      opened: r!.opened,
      by: r!.by,
      branch: r!.branch,
      paths: r!.paths,
      ...(r!.kind ? { kind: r!.kind } : {}),
      roles: r!.roles.map((x) => ({ key: x.key, label: label(x.key), professional: x.professional, why: x.why, blocked: x.blocked.map(sayBlock) })),
      items: r!.items.map((i) => ({
        id: i.id,
        sort: i.sort,
        level: i.level,
        text: i.text,
        check: i.check,
        status: i.status,
        roles: i.roles.map(label),
        ...(i.evidence ? { evidence: i.evidence } : {}),
        ...(i.reason ? { reason: i.reason } : {}),
        ...(i.by ? { by: i.by } : {}),
        ...(i.at ? { at: i.at } : {}),
      })),
      openMusts,
      blockers: open.slice(0, open.length - openMusts),
      conflicts: r!.conflicts.map((c) => ({ n: c.n, between: c.between, note: c.note, settled: Boolean(c.settled) })),
      problems,
      claim: claimSuffix(r!),
    };
  });
}

// ── The owner's acts in the HUD ─────────────────────────────────────
//
// In the owner HUD's paired tab, approving and activating are one click
// each (owner ruling, 2026-12-12): the click is the owner's answer. The acts
// still run lifecycle.ts's approve and activate, through a gate that answers
// only what the click covers: each unit at the digest the page showed, the
// plan the page showed (its key), and letting go of requirements only with
// its own confirmation (`loosen: true`). The terminal keeps its typed words.

export interface HudAct {
  set: RepoUnits;
  suiteDir?: string;
  now?: () => Date;
}

/** The most units one click approves: a hire needs its profile, itself and its bases; the Units form, every unit waiting. */
export const MAX_APPROVE = 64;

/**
 * Approve units at the digests the page showed, in one act: all of them, or
 * none. A unit gone, changed since the page showed it, or not approvable yet
 * refuses the whole click, so what's approved is exactly what was shown.
 * `approved`: the refs this call recorded (one already approved records nothing).
 */
export async function approveInHud(act: HudAct, picks: { ref: string; digest: string }[]): Promise<Outcome & { approved: string[] }> {
  const refused = (lines: string[]) => ({ ok: false, approved: [], lines });
  const wanted = [...new Map(picks.map((p) => [`${p.ref} ${p.digest}`, p])).values()];
  if (!wanted.length) return refused(['Nothing to approve: each unit is named at the digest the page showed.']);
  if (wanted.length > MAX_APPROVE) return refused([`At most ${MAX_APPROVE} units in one approval.`]);
  const units: Unit[] = [];
  for (const p of wanted) {
    const unit = act.set.find(p.ref);
    if (!unit) return refused([`No profile or professional ${p.ref} here any more. Nothing was approved.`]);
    if (unit.digest !== p.digest) {
      return refused([`${p.ref} changed after the page showed it (now ${shortDigest(unit.digest)}): look at it again before approving. Nothing was approved.`]);
    }
    units.push(unit);
  }
  const ledgerNow = () => lockStatus(act.set.root, act.set.labels.project).ledger;
  const before = ledgerNow();
  const todo = units.filter((u) => !approvalOf(before, u.digest));
  if (!todo.length) return { ok: true, approved: [], lines: [`Already approved at the digests shown: ${units.map((u) => u.ref).join(', ')}.`] };
  const blocked = todo.map((u) => [u, blockedApproval(act.set, before, u)] as const).filter(([, why]) => why);
  if (blocked.length) return refused([...blocked.map(([u, why]) => `${u.ref} can't be approved yet: it ${why}.`), 'Nothing was approved.']);
  // The click answers for exactly these units at exactly these digests; any other question goes unanswered.
  const pinned = new Set(todo.map((u) => `${u.ref} ${shortDigest(u.digest)}`));
  const gate: Gate = {
    terminal: true,
    ask: async (question) => {
      const m = /^Approve (\S+) at (\S+)\? Type "([^"]+)"/.exec(question);
      return m && pinned.has(`${m[1]} ${m[2]}`) ? m[3] : '';
    },
  };
  const outcome = await approve({ set: act.set, gate, suiteDir: act.suiteDir, now: act.now, via: 'hud' }, todo.map((u) => u.ref));
  const after = ledgerNow();
  const approved = todo.filter((u) => approvalOf(after, u.digest)).map((u) => u.ref);
  return { ...outcome, ok: outcome.ok && approved.length === todo.length, approved };
}

/**
 * Activate the plan the page showed (its key), in one click. When it lets go
 * of requirements, only with `loosen` true: the owner's second, separate
 * click naming them. Checked here and again by lifecycle.ts, whose gate this
 * answers `loosen` only then.
 */
export async function activateInHud(act: HudAct, key: string, loosen: boolean): Promise<Outcome> {
  const plan = previewActivation(act.set, act.now?.() ?? new Date());
  if ('key' in plan && plan.key === key && plan.loosens.length && loosen !== true) {
    const n = plan.loosens.length;
    return { ok: false, lines: [`This lets go of ${n} requirement${n === 1 ? '' : 's'} (${plan.loosens.join(', ')}): confirm that on its own before activating. Nothing was activated.`] };
  }
  const gate: Gate = {
    terminal: true,
    ask: async (question) => {
      const word = /Type "([^"]+)" to confirm/.exec(question)?.[1];
      return word === 'activate' || (word === 'loosen' && loosen === true) ? word : '';
    },
  };
  return activate({ set: act.set, gate, suiteDir: act.suiteDir, now: act.now, via: 'hud' }, { expect: key });
}
