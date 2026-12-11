// Staff proposals (docs/plans/chat-and-probe.md, part 1): what an agent
// makes of `lore probe`, recorded so the owner can choose. A proposal names
// the kind of repository and the professionals it could hire, each with the
// files that point to it and what the repository's own rules already cover.
// Every discipline is offered (R3): the owner chooses hire, keep to my rules,
// or not now, for each. Choosing isn't an owner-gated act, since nothing
// becomes active (Q2); `apply` turns the choices into board cards, and the
// research behind them starts only when the owner asks (profiles.md §3).
//
// Proposals live in .lore/probe/, private like the board. Each record is a
// new file; the latest is the one the HUD and the brief show.

import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { columnWithRole } from '../../shared/boardOps.ts';
import type { Proposal, ProposalChoice, ProposedProfessional } from '../../shared/types.ts';
import type { BoardStore } from '../board.ts';
import { AGENT_ID, SAY_AGENT } from './ledger.ts';
import { order } from './schema.ts';
import { hiddenCode, lookup, type RepoUnits } from './units.ts';

export const PROBE_DIR = 'probe';
export const CHOICES = ['hire', 'rules', 'later'] as const satisfies readonly ProposalChoice[];
export type Choice = ProposalChoice;
export const SAY_CHOICE: Record<Choice, string> = { hire: 'hire', rules: 'keep to my rules', later: 'not now' };
export const FROM = ['catalog', 'base', 'write'] as const;
export type From = ProposedProfessional['from'];
export type { Proposal, ProposedProfessional };

const MAX_PROFESSIONALS = 30;
const MAX_EVIDENCE = 12;
const MAX_LINE = 120;
const MAX_WHY = 400;
const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;

export interface Outcome {
  ok: boolean;
  lines: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line of text, within a length, with nothing hidden in it. */
function line(v: unknown, max: number, what: string, errors: string[]): string {
  if (typeof v !== 'string' || !v.trim()) return (errors.push(`${what}: text is needed`), '');
  const t = v.trim();
  if (/[\r\n]/.test(t)) errors.push(`${what}: one line, please`);
  else if (t.length > max) errors.push(`${what}: ${max} characters at most`);
  else if (hiddenCode(t)) errors.push(`${what}: has a hidden character in it`);
  return t;
}

/** A repository path that exists: relative, inside the repository, no `..`, LORE's private folder excluded. */
function evidencePath(root: string, v: unknown, what: string, errors: string[]): string {
  if (typeof v !== 'string' || !v.trim()) return (errors.push(`${what}: a path is needed`), '');
  const p = v.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (path.isAbsolute(p) || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) return (errors.push(`${what}: ${p} isn't a path inside the repository`), p);
  if (p === '.git' || p.startsWith('.git/') || p.startsWith('.lore/')) return (errors.push(`${what}: ${p} is git's or LORE's own folder, not evidence`), p);
  try {
    lstatSync(path.join(root, ...p.replace(/\/$/, '').split('/')));
  } catch {
    errors.push(`${what}: ${p} isn't in the repository`);
  }
  return p;
}

function paths(root: string, v: unknown, what: string, errors: string[], need: boolean): string[] {
  if (v === undefined && !need) return [];
  if (!Array.isArray(v) || (need && !v.length)) return (errors.push(`${what}: a list of paths is needed`), []);
  if (v.length > MAX_EVIDENCE) errors.push(`${what}: ${MAX_EVIDENCE} at most`);
  return v.slice(0, MAX_EVIDENCE).map((p, i) => evidencePath(root, p, `${what}[${i}]`, errors));
}

/** Check a proposal as an agent wrote it; the errors say what to fix. */
export function parseProposal(raw: unknown, root: string, units?: RepoUnits): { value?: Pick<Proposal, 'kind' | 'professionals'>; errors: string[] } {
  const errors: string[] = [];
  if (!isObject(raw)) return { errors: ['a proposal is a JSON object: { "kind": { "name", "evidence" }, "professionals": [ … ] }'] };
  for (const key of Object.keys(raw)) if (!['schema', 'kind', 'professionals'].includes(key)) errors.push(`${key}: isn't a field of a proposal`);
  if (raw.schema !== undefined && raw.schema !== 1) errors.push('schema: 1 is the only one');
  const k = isObject(raw.kind) ? raw.kind : {};
  if (!isObject(raw.kind)) errors.push('kind: { "name": "what kind of repository", "evidence": ["README.md", …] } is needed');
  const kind = { name: line(k.name, 80, 'kind.name', errors), evidence: paths(root, k.evidence, 'kind.evidence', errors, true) };
  const list = Array.isArray(raw.professionals) ? raw.professionals : [];
  if (!Array.isArray(raw.professionals) || !list.length) errors.push('professionals: a list of at least one is needed');
  if (list.length > MAX_PROFESSIONALS) errors.push(`professionals: ${MAX_PROFESSIONALS} at most`);
  const seen = new Set<string>();
  const professionals: ProposedProfessional[] = list.slice(0, MAX_PROFESSIONALS).map((p, i) => {
    const at = `professionals[${i}]`;
    if (!isObject(p)) return (errors.push(`${at}: an object is needed`), null);
    for (const key of Object.keys(p)) if (!['id', 'title', 'from', 'ref', 'why', 'evidence', 'covered', 'paths'].includes(key)) errors.push(`${at}.${key}: isn't a field of a professional here`);
    const id = typeof p.id === 'string' ? p.id : '';
    if (!SLUG.test(id)) errors.push(`${at}.id: a short slug (a-z, 0-9, -), like "language-tooling"`);
    else if (seen.has(id)) errors.push(`${at}.id: ${id} is named twice`);
    seen.add(id);
    const from = FROM.includes(p.from as From) ? (p.from as From) : (errors.push(`${at}.from: one of ${FROM.join(', ')}`), 'write');
    let ref: string | undefined;
    if (from === 'write') {
      if (p.ref !== undefined) errors.push(`${at}.ref: only for a professional from the catalog, or a base`);
    } else if (typeof p.ref !== 'string' || !p.ref) errors.push(`${at}.ref: the catalog unit, like qa@1.0.0`);
    else if (units) {
      const unit = lookup(units, p.ref);
      if (!unit) errors.push(`${at}.ref: no professional ${p.ref} here or in LORE's catalog (\`lore profile list\`)`);
      else if (unit.kind !== 'professional') errors.push(`${at}.ref: ${unit.ref} is a profile; a professional is needed`);
      else ref = unit.ref;
    } else ref = p.ref;
    const covered = p.covered === undefined ? undefined : line(p.covered, 200, `${at}.covered`, errors);
    const globs = p.paths === undefined ? undefined : Array.isArray(p.paths) ? p.paths.slice(0, MAX_EVIDENCE).map((g, j) => line(g, MAX_LINE, `${at}.paths[${j}]`, errors)) : (errors.push(`${at}.paths: a list of globs`), undefined);
    return {
      id,
      title: line(p.title, 80, `${at}.title`, errors),
      from,
      ...(ref ? { ref } : {}),
      why: line(p.why, MAX_WHY, `${at}.why`, errors),
      evidence: paths(root, p.evidence, `${at}.evidence`, errors, true),
      ...(covered ? { covered } : {}),
      ...(globs?.length ? { paths: globs } : {}),
    };
  }).filter((p): p is ProposedProfessional => p !== null);
  return errors.length ? { errors } : { value: { kind, professionals }, errors };
}

const dirOf = (dataDir: string) => path.join(dataDir, PROBE_DIR);
const fileName = (at: string) => `${at.replace(/[:.]/g, '-')}.json`;

function write(file: string, p: Proposal) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`);
  renameSync(tmp, file);
}

/** The newest proposal, or null when there's none (or it can't be read). */
export function latestProposal(dataDir: string): { file: string; proposal: Proposal } | null {
  let names: string[];
  try {
    names = readdirSync(dirOf(dataDir)).filter((n) => n.endsWith('.json')).sort(order);
  } catch {
    return null;
  }
  for (const name of names.reverse()) {
    const file = path.join(dirOf(dataDir), name);
    try {
      const p = JSON.parse(readFileSync(file, 'utf8')) as Proposal;
      if (p?.schema === 1 && Array.isArray(p.professionals)) return { file, proposal: { ...p, choices: p.choices ?? {} } };
    } catch {
      // A file that doesn't read isn't a proposal; the one before it may be.
    }
  }
  return null;
}

/** What a choice made in the HUD's Staff panel records as its maker. */
export const IN_HUD = 'hud';

const byProblem = (by: string | undefined) =>
  !by
    ? `--by names who records it: your agent id (${SAY_AGENT}).`
    : by === 'owner' || by === IN_HUD
      ? "--by is your own agent id: the owner chooses in the HUD's Staff panel, or tells you, and you record it."
      : AGENT_ID.test(by)
        ? null
        : `--by is ${SAY_AGENT}.`;

/** Record a proposal an agent made from `lore probe`. */
export function recordProposal(dataDir: string, root: string, raw: unknown, by: string | undefined, now = new Date(), units?: RepoUnits): Outcome {
  const problem = byProblem(by);
  if (problem) return { ok: false, lines: [problem] };
  const { value, errors } = parseProposal(raw, root, units);
  if (!value) return { ok: false, lines: ['The proposal needs fixing first:', ...errors.map((e) => `  ✗ ${e}`)] };
  const at = now.toISOString();
  const proposal: Proposal = { schema: 1, at, by: by!, ...value, choices: {} };
  mkdirSync(dirOf(dataDir), { recursive: true });
  const file = path.join(dirOf(dataDir), fileName(at));
  if (existsSync(file)) return { ok: false, lines: ['A proposal was recorded this same moment: try again.'] };
  write(file, proposal);
  return {
    ok: true,
    lines: [
      `Recorded the proposal (${path.basename(file)}): ${value.professionals.length} professional${value.professionals.length === 1 ? '' : 's'} for ${value.kind.name}.`,
      ...describeProposal(proposal).slice(1),
      '',
      "Next: the owner chooses for each, in the HUD's Staff panel, or tells you and you record it: `lore probe choose ID hire|rules|later --by YOUR-ID`, with the id it names.",
    ],
  };
}

/** Record the owner's choice for one professional, as the agent relaying it. */
export function chooseProfessional(dataDir: string, id: string, choice: string, by: string | undefined, now = new Date()): Outcome {
  const problem = byProblem(by);
  return problem ? { ok: false, lines: [problem] } : choose(dataDir, id, choice, by!, now);
}

/** The owner's choice, clicked in the HUD's Staff panel. */
export const chooseInHud = (dataDir: string, id: string, choice: string, now = new Date()) => choose(dataDir, id, choice, IN_HUD, now);

function choose(dataDir: string, id: string, choice: string, by: string, now: Date): Outcome {
  const latest = latestProposal(dataDir);
  if (!latest) return { ok: false, lines: ['No proposal here yet: an agent makes one from `lore probe` (lore/policies/profiles.md §2).'] };
  if (!CHOICES.includes(choice as Choice)) return { ok: false, lines: [`The choice is one of: hire, rules (keep to my rules), later (not now).`] };
  const p = latest.proposal.professionals.find((x) => x.id === id);
  if (!p) return { ok: false, lines: [`No ${id} in the proposal: it names ${latest.proposal.professionals.map((x) => x.id).join(', ')}.`] };
  const proposal = { ...latest.proposal, choices: { ...latest.proposal.choices, [id]: { choice: choice as Choice, by, at: now.toISOString() } } };
  write(latest.file, proposal);
  const left = proposal.professionals.filter((x) => !proposal.choices[x.id]).length;
  return {
    ok: true,
    lines: [
      `${p.title}: ${SAY_CHOICE[choice as Choice]}.`,
      left ? `${left} still to choose.` : 'Every professional has a choice: `lore probe apply --by YOUR-ID` turns them into cards on the board.',
    ],
  };
}

const fromText = (p: ProposedProfessional) => (p.from === 'catalog' ? `catalog: ${p.ref}` : p.from === 'base' ? `specializes ${p.ref}` : 'to write');

/** The proposal as `lore probe show` says it. */
export function describeProposal(p: Proposal): string[] {
  const lines = [`Proposed staff (${p.at.slice(0, 10)}, by ${p.by}): ${p.kind.name}`, `  evidence: ${p.kind.evidence.join(', ')}`];
  for (const x of p.professionals) {
    const c = p.choices[x.id];
    lines.push(`  ${x.id} · ${x.title} · ${fromText(x)}${c ? ` · chosen: ${SAY_CHOICE[c.choice]}` : ' · not chosen yet'}`);
    lines.push(`    why: ${x.why}`);
    lines.push(`    evidence: ${x.evidence.join(', ')}`);
    if (x.covered) lines.push(`    your rules cover: ${x.covered}`);
    if (x.paths?.length) lines.push(`    scope: ${x.paths.join(', ')}`);
  }
  if (p.applied) lines.push(`  Cards made ${p.applied.at.slice(0, 10)} by ${p.applied.by}.`);
  return lines;
}

/** How many professionals still wait for the owner's choice. */
export const unchosen = (p: Proposal) => p.professionals.filter((x) => !p.choices[x.id]).length;

/** The applied record's key for the profile's card: a colon, so no professional's id can take it. */
const PROFILE_CARD = ':profile';

/**
 * Turn the owner's hires into cards: one to draft this repository's profile
 * with them, and one for each professional to specialize or write. Applying
 * again adds cards only for hires made since: a professional from the
 * catalog hired later gets a card to add it to the profile. A card already
 * made stays; the owner removes it from the board on changing their mind.
 */
/** Where `lore probe apply`'s cards go: an area on the board, and the journal the reading was recorded in. */
export interface ApplyOptions {
  area?: string;
  /** A file name in the journals folder, checked by the caller. */
  journal?: string;
}

export async function applyProposal(dataDir: string, board: BoardStore, by: string | undefined, now = new Date(), options: ApplyOptions = {}): Promise<Outcome> {
  const problem = byProblem(by);
  if (problem) return { ok: false, lines: [problem] };
  const latest = latestProposal(dataDir);
  if (!latest) return { ok: false, lines: ['No proposal here yet: an agent makes one from `lore probe` (lore/policies/profiles.md §2).'] };
  const p = latest.proposal;
  const hired = p.professionals.filter((x) => p.choices[x.id]?.choice === 'hire');
  if (!hired.length) {
    const left = unchosen(p);
    return { ok: false, lines: [left ? `Nothing is chosen to hire yet (${left} still to choose).` : 'Nothing was chosen to hire, so there are no cards to make.'] };
  }
  const cards = { ...(p.applied?.cards ?? {}) };
  const covered = new Set(p.applied?.hired ?? []);
  const current = await board.read();
  if (options.area !== undefined && !(options.area in (current.areas ?? {}))) {
    const known = Object.keys(current.areas ?? {});
    return { ok: false, lines: [`--area ${options.area}: the board has no such area${known.length ? ` (it has ${known.join(', ')})` : ''}. Add it first: lore/policies/board.md §2.`] };
  }
  const column = columnWithRole(current, 'intake')?.id;
  const placed = { ...(options.area ? { area: [options.area] } : {}), ...(options.journal ? { links: { journals: [options.journal] } } : {}) };
  const made: string[] = [];
  const add = async (key: string, title: string, notes: string) => {
    cards[key] = randomUUID();
    await board.upsert({ id: cards[key], title, column, notes, ...placed });
    made.push(title);
  };
  const profileName = "this repository's profile";
  const staffLine = (x: ProposedProfessional) => `- ${x.title}: ${fromText(x)}${x.paths?.length ? ` (scope: ${x.paths.join(', ')})` : ''}`;
  if (!cards[PROFILE_CARD]) {
    await add(
      PROFILE_CARD,
      `Draft ${profileName}`,
      [
        `The owner chose this staff from the proposal of ${p.at.slice(0, 10)} (${p.kind.name}):`,
        ...hired.map(staffLine),
        '',
        `Draft it with \`lore profile new PROFILE-ID --profile --by YOUR-ID\`, an id for this kind of work that no catalog profile has, and staff it with each of these once it exists (lore/policies/profiles.md §3). Start when the owner asks. It applies to nothing until the owner approves and activates it.`,
      ].join('\n'),
    );
    for (const x of hired) covered.add(x.id);
  }
  for (const x of hired) {
    if (cards[x.id] || (x.from === 'catalog' && covered.has(x.id))) continue;
    if (x.from === 'catalog') {
      await add(x.id, `Add the ${x.title} professional to ${profileName}`, `The owner chose to hire ${x.ref} (${x.why}). Add it to the profile's staff, with its scope${x.paths?.length ? ` (${x.paths.join(', ')})` : ''}; the profile then needs a new review and the owner's approval.`);
      covered.add(x.id);
      continue;
    }
    const command = x.from === 'base' ? `lore profile new ${x.ref!.split('@')[0]}/${x.id} --extends ${x.ref} --by YOUR-ID` : `lore profile new ${x.id} --by YOUR-ID`;
    await add(
      x.id,
      `${x.from === 'base' ? 'Specialize' : 'Write'} the ${x.title} professional`,
      [
        `Why: ${x.why}`,
        `Evidence: ${x.evidence.join(', ')}`,
        ...(x.covered ? [`The repository's own rules already cover: ${x.covered}`] : []),
        ...(x.paths?.length ? [`Scope: ${x.paths.join(', ')}`] : []),
        '',
        `Research it from primary sources in a journal first, and start only when the owner asks (lore/policies/profiles.md §3). Then \`${command}\`, and add it to ${profileName}'s staff.`,
      ].join('\n'),
    );
    covered.add(x.id);
  }
  write(latest.file, { ...p, applied: { at: now.toISOString(), by: by!, cards, hired: [...covered].sort(order) } });
  return made.length
    ? { ok: true, lines: [`Added ${made.length} card${made.length === 1 ? '' : 's'} to the board:`, ...made.map((m) => `  + ${m}`), 'The work on them starts when the owner asks.'] }
    : { ok: true, lines: ['The cards for these hires are on the board already.'] };
}
