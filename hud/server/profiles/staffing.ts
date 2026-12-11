// Staffing in `lore init` (docs/plans/profile-system.md, slice 4): what the
// repository shows, matched against the signals profiles declare; the
// profiles that evidence recommends, each with the signals behind it, the
// gaps in its staff and what's left to decide; and, once someone chooses,
// the project.json that hires them. Hiring stops there: nothing is active
// until the owner approves and activates it (lifecycle.ts).
//
// Evidence is only ever a declared signal matched against the files git
// lists here (tracked, or untracked and not ignored): a glob over their
// paths, or a dependency named in a JSON manifest's dependency lists (a
// plain file: a link isn't followed). Nothing in the repository is read as
// an instruction, nothing runs, and
// nothing leaves the machine. A match is evidence, not a fact: LORE
// recommends, the owner decides, and with no match the answer is core only.
//
// The gaps shown are the ones LORE can prove: a role staffed by a base
// professional, with nothing refined for this kind of work. Work that no
// profile declares a signal for can't show up here, and the output says so.

import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from './digest.ts';
import { globMatcher, literalGlob } from './glob.ts';
import { suspensions } from './ledger.ts';
import { lockStatus, OWNER_HUD } from './lock.ts';
import { emptyConfig, PROJECT_FILE, readProject, type ProjectFile } from './project.ts';
import { resolve } from './resolve.ts';
import { compareVersions, ok, order, REF, SCHEMA, UNIT_ID, type Profile, type Signal, type Unit } from './schema.ts';
import { shown, type RepoUnits } from './units.ts';

/** LORE's own folders: what LORE wrote is never evidence of what the project is. */
const OWN = ['lore/', '.lore/', '.research/'];
/** Where a JSON manifest lists dependencies: npm's (and yarn's, pnpm's) package.json, and composer.json. */
export const DEPENDENCY_LISTS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'require', 'require-dev'];
const MAX_MANIFEST = 1024 * 1024;
/** Manifests read for one dependency signal; a glob can match many in a large repository. */
const MAX_MANIFESTS = 50;
/** Files named for each signal; the rest are counted. */
const EXAMPLES = 3;
const MAX_SHOWN = 6;

/** The files evidence comes from: tracked, or untracked and not ignored. LORE's own folders are left out. */
export function repoFiles(root: string): string[] {
  let out: string;
  try {
    out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
  } catch {
    return [];
  }
  return [...new Set(out.split('\0').filter((f) => f && !OWN.some((own) => f.startsWith(own))))].sort(order);
}

export interface Evidence {
  /** The signal, as the profile declares it. */
  signal: string;
  /** The files that bear it out. */
  files: string[];
  /** The files add nothing to the signal: it names one file, and that's the one. */
  plain: boolean;
}

export interface Candidate {
  ref: string;
  title: string;
  /** LORE's catalog, or the project's folder. */
  from: string;
  evidence: Evidence[];
  /** Signals it declares that nothing here bears out. */
  unseen: string[];
  /** Its staff, its required profiles' included: role, professional. */
  staff: { role: string; professional: string }[];
  /** Who reviews whom. */
  reviews: string[];
  /** Roles staffed by a base professional, with nothing refined for this kind of work. */
  gaps: string[];
  /** What the project still has to decide before it can be activated: parameters without a value, open conflicts. */
  decide: string[];
  limitations?: string;
  /** Why it can't be hired as it stands: it doesn't resolve, or a unit it needs is suspended. */
  blocked: string[];
}

export interface Staffing {
  /** How many files the evidence came from. */
  files: number;
  /** Profiles whose signals something here bears out, the best borne out first. */
  recommended: Candidate[];
  /** The other profiles that could be hired: nothing here matches their signals. */
  others: { ref: string; title: string }[];
  /** What project.json hires now. */
  hired: string[];
  /** The lock, when the owner has activated a staff. */
  active: { where: string; hired: string[]; activated: string; roles: number } | null;
  /** project.json, as it reads. */
  project: { where: string; exists: boolean; ok: boolean };
  /** What's wrong with the lock or its ledger (`lore check` fails on these). */
  problems: string[];
  /** Manifests LORE couldn't read for a dependency signal. */
  notes: string[];
}

const sayOf = (s: Signal) => (s.file !== undefined ? s.file : `${s.manifest} depends on ${s.dependency}`);
const read = (n: number) => `${n} file${n === 1 ? '' : 's'} read`;
const clip = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The repository as discovery reads it: its files, and the dependencies of the manifests it looked in. */
function reader(root: string, files: string[]) {
  const deps = new Map<string, Set<string> | null>();
  const notes = new Set<string>();
  const dependenciesOf = (rel: string): Set<string> | null => {
    if (deps.has(rel)) return deps.get(rel)!;
    const say = (why: string) => (notes.add(`${shown(clip(rel))} ${why}, so the dependencies in it weren't read`), null);
    let found: Set<string> | null = null;
    if (!rel.endsWith('.json')) found = say("isn't a JSON manifest (LORE reads dependencies from JSON manifests only)");
    else {
      try {
        const file = path.join(root, ...rel.split('/'));
        const stat = lstatSync(file);
        // A link could point outside the repository, and discovery reads only what's in it.
        if (!stat.isFile()) found = say(stat.isSymbolicLink() ? 'is a link, which LORE doesn\'t follow' : "isn't a plain file");
        else if (stat.size > MAX_MANIFEST) found = say(`is larger than ${MAX_MANIFEST / 1024} KiB`);
        else {
          const raw: unknown = JSON.parse(normalizeText(readFileSync(file, 'utf8')));
          if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) found = say("isn't a JSON object");
          else {
            found = new Set();
            for (const list of DEPENDENCY_LISTS) {
              const named = (raw as Record<string, unknown>)[list];
              if (typeof named === 'object' && named !== null && !Array.isArray(named)) for (const name of Object.keys(named)) found.add(name);
            }
          }
        }
      } catch {
        found = say("isn't valid JSON, or can't be read");
      }
    }
    deps.set(rel, found);
    return found;
  };
  /** The files that bear a signal out. */
  const evidence = (s: Signal): Evidence => {
    if (s.file !== undefined) {
      const matched = files.filter(globMatcher(s.file));
      return { signal: sayOf(s), files: matched, plain: literalGlob(s.file) };
    }
    const manifests = files.filter(globMatcher(s.manifest!)).slice(0, MAX_MANIFESTS);
    return { signal: sayOf(s), files: manifests.filter((m) => dependenciesOf(m)?.has(s.dependency!)), plain: literalGlob(s.manifest!) };
  };
  return { evidence, notes };
}

/** Each profile id's latest version that has no errors, the project's copy first. */
function hireable(set: RepoUnits): Unit[] {
  const ids = [...new Set(set.units.filter((u) => u.kind === 'profile').map((u) => u.id))].sort(order);
  return ids
    .map((id) =>
      [...new Set(set.units.filter((u) => u.id === id && u.kind === 'profile').map((u) => set.find(u.ref)!))]
        .filter(ok)
        .sort((a, b) => compareVersions(b.version, a.version))[0],
    )
    .filter((u): u is Unit => u !== undefined && u.manifest?.kind === 'profile');
}

/** project.json hiring just this profile: what it adds up to on its own. */
function alone(project: ProjectFile, ref: string, parameters: Record<string, string | number | boolean>): ProjectFile {
  return { where: project.where, exists: true, digest: '', issues: [], config: { ...emptyConfig(), profiles: [ref], parameters } };
}

function candidate(set: RepoUnits, unit: Unit, project: ProjectFile, held: ReturnType<typeof suspensions>, evidence: Evidence[], unseen: string[]): Candidate {
  const m = unit.manifest as Profile;
  // The project's parameter values count, for the parameters this profile declares.
  const declared = new Set(resolve(set, alone(project, unit.ref, {})).parameters.map((p) => p.id));
  const values = Object.fromEntries(Object.entries(project.config?.parameters ?? {}).filter(([id]) => declared.has(id)));
  const res = resolve(set, alone(project, unit.ref, values));
  const roleOf = new Map(res.roles.map((r) => [r.key, r.role]));
  return {
    ref: unit.ref,
    title: m.title,
    from: unit.origin === 'catalog' ? "LORE's catalog" : unit.where,
    evidence,
    unseen,
    staff: res.roles.map((r) => ({ role: r.role, professional: r.professional })),
    reviews: res.roles.flatMap((r) => r.reviewedBy.map((by) => `${roleOf.get(by) ?? by} reviews ${r.role}`)),
    gaps: res.roles
      .filter((r) => r.chain.length === 1)
      .map((r) => `${r.role} is ${r.professional}, a base professional: nothing in it is refined for this kind of work`),
    decide: [
      ...res.parameters.filter((p) => p.set === null).map((p) => `${p.id}: ${p.needs ?? 'no value yet'}`),
      ...res.conflicts.filter((c) => !c.settled && c.kind !== 'parameter').map((c) => c.summary),
    ],
    ...(m.limitations ? { limitations: m.limitations } : {}),
    blocked: [
      ...res.problems.filter((p) => p.level === 'error' && !p.at?.startsWith('parameters.')).map((p) => p.message),
      ...res.units.filter((u) => held.has(u.ref)).map((u) => `${u.ref} is suspended (${held.get(u.ref)!.note ?? 'no reason given'})`),
    ],
  };
}

/** What this repository shows, and the profiles that evidence recommends. Reads only; the same files give the same answer. */
export function discover(set: RepoUnits): Staffing {
  const files = repoFiles(set.root);
  const { evidence, notes } = reader(set.root, files);
  const project = readProject(set.projectDir, set.labels.project, set.reserved);
  const status = lockStatus(set.root, set.labels.project);
  const lock = status.file.lock;
  const hired = project.config?.profiles ?? [];
  const taken = new Set([...hired, ...(lock?.hired ?? [])].map((r) => r.split('@')[0]));
  const held = suspensions(status.ledger);
  const recommended: Candidate[] = [];
  const others: Staffing['others'] = [];
  for (const unit of hireable(set)) {
    if (taken.has(unit.id)) continue;
    const m = unit.manifest as Profile;
    const seen: Evidence[] = [];
    const unseen: string[] = [];
    for (const s of m.signals) {
      const e = evidence(s);
      if (e.files.length) seen.push(e);
      else unseen.push(e.signal);
    }
    if (seen.length) recommended.push(candidate(set, unit, project, held, seen, unseen));
    else others.push({ ref: unit.ref, title: m.title });
  }
  recommended.sort((a, b) => b.evidence.length - a.evidence.length || order(a.ref, b.ref));
  return {
    files: files.length,
    recommended,
    others,
    hired,
    active: lock ? { where: status.file.where, hired: lock.hired, activated: lock.activated, roles: lock.roles.length } : null,
    project: { where: project.where, exists: project.exists, ok: !project.exists || project.config !== null },
    problems: status.problems,
    notes: [...notes].sort(order),
  };
}

// ── As the owner reads it ───────────────────────────────────────────

/** One signal and the files behind it, as the owner reads it (init and the Staff panel). */
export function evidenceText(e: Evidence): string {
  if (e.plain && e.files.length === 1) return e.signal;
  const named = e.files.slice(0, EXAMPLES).map((f) => shown(clip(f, 60)));
  return `${e.signal} (${named.join(', ')}${e.files.length > EXAMPLES ? `, +${e.files.length - EXAMPLES}` : ''})`;
}

function candidateLines(c: Candidate): string[] {
  const lines = [`  ${c.ref} · ${c.title} · ${c.from}`, `    seen: ${c.evidence.map(evidenceText).join(' · ')}`];
  if (c.unseen.length) lines.push(`    not seen: ${c.unseen.join(' · ')}`);
  if (c.staff.length) lines.push(`    staff: ${c.staff.map((s) => `${s.role} (${s.professional})`).join(' · ')}`);
  if (c.reviews.length) lines.push(`    reviews: ${c.reviews.join(' · ')}`);
  for (const g of c.gaps) lines.push(`    gap: ${g}`);
  for (const d of c.decide) lines.push(`    to decide: ${d}`);
  if (c.limitations) lines.push(`    limits: ${clip(c.limitations, 200)}`);
  for (const b of c.blocked) lines.push(`    ✗ ${b}`);
  return lines;
}

const BLIND = 'LORE sees only what a profile declares: work that no profile covers runs on the core rules alone.';

/** `lore init`'s Staffing step, before anything is chosen. */
export function describeStaffing(s: Staffing): string[] {
  const lines: string[] = [];
  const also = s.recommended.length ? [`  Also matches here: ${s.recommended.map((c) => c.ref).join(', ')} (\`lore profile hire ${s.recommended[0].ref.split('@')[0]}\` hires one)`] : [];
  if (!s.project.ok) {
    lines.push(`Staffing: ${s.project.where} has errors, so LORE leaves staffing alone: \`lore profile resolve\` lists them.`);
  } else if (s.active) {
    const a = s.active;
    lines.push(`Staffing: active since ${a.activated.slice(0, 10)} (${a.where}): ${a.hired.join(', ') || 'nothing hired'} · ${a.roles} role${a.roles === 1 ? '' : 's'}`);
    lines.push(...s.problems.map((p) => `  ✗ ${p}`), ...also);
  } else if (s.hired.length) {
    lines.push(`Staffing: ${s.project.where} hires ${s.hired.join(', ')}, not active yet: \`lore profile status\` shows what waits for the owner.`, ...also);
  } else if (!s.recommended.length && !s.others.length) {
    lines.push("Staffing: core only. No profile is available to hire yet (`lore profile list` shows what there is).");
  } else if (!s.recommended.length) {
    lines.push(`Staffing: nothing here matches a profile's signals (${read(s.files)}), so this repository stays core only unless you choose one.`);
    lines.push(`  Profiles you can hire: ${s.others.slice(0, MAX_SHOWN).map((o) => `${o.ref} (${o.title})`).join(', ')}${s.others.length > MAX_SHOWN ? `, +${s.others.length - MAX_SHOWN}` : ''}`);
    lines.push(`  ${BLIND}`);
  } else {
    lines.push(`Staffing: what this repository shows (evidence, not facts; ${read(s.files)})`);
    for (const c of s.recommended) lines.push(...candidateLines(c));
    if (s.others.length) lines.push(`  Not matched here: ${s.others.slice(0, MAX_SHOWN).map((o) => o.ref).join(', ')}${s.others.length > MAX_SHOWN ? `, +${s.others.length - MAX_SHOWN}` : ''}`);
    lines.push(`  ${BLIND}`);
  }
  for (const n of s.notes.slice(0, MAX_SHOWN)) lines.push(`  ! ${n}`);
  return lines;
}

/** What `lore init` offers at a terminal when nothing is hired yet: core only first, as the default. A null list asks which. */
export function hireChoices(s: Staffing): { label: string; refs: string[] | null }[] {
  if (!s.project.ok || s.active || s.hired.length) return [];
  const ready = s.recommended.filter((c) => !c.blocked.length);
  const out: { label: string; refs: string[] | null }[] = [{ label: 'core only', refs: [] }];
  for (const c of ready) out.push({ label: c.ref, refs: [c.ref] });
  if (ready.length > 1) out.push({ label: `all ${ready.length} recommended`, refs: ready.map((c) => c.ref) });
  if (s.recommended.length || s.others.length) out.push({ label: 'choose…', refs: null });
  return out.length > 1 ? out : [];
}

/** Said when nothing was chosen and nobody was asked (no terminal, or --yes): how to hire what's recommended. */
export function hireHint(s: Staffing): string | null {
  if (!hireChoices(s).length) return null;
  const ready = s.recommended.filter((c) => !c.blocked.length).map((c) => c.ref.split('@')[0]);
  if (!ready.length) return null;
  return `  Nothing hired: \`lore init --profiles ${ready.join(',')}\` selects ${ready.length === 1 ? 'it' : 'them'}, and the owner approves at a terminal or in ${OWNER_HUD}; \`--core-only\` says no.`;
}

// ── Choosing ────────────────────────────────────────────────────────

/** Profiles named as `lore init --profiles` takes them (id, or id@version) as exact versions: an id alone is its latest version without errors. */
export function pickProfiles(set: RepoUnits, names: string[]): { refs: string[]; problems: string[] } {
  const refs: string[] = [];
  const problems: string[] = [];
  const latest = new Map(hireable(set).map((u) => [u.id, u]));
  for (const name of names.map((n) => n.trim()).filter(Boolean)) {
    if (!REF.test(name) && !UNIT_ID.test(name)) {
      problems.push(`"${shown(clip(name, 60))}" isn't a profile id (like game) or an exact version (like game@1.0.0)`);
      continue;
    }
    const id = name.split('@')[0];
    const all = set.units.filter((u) => u.id === id);
    if (!all.length) {
      problems.push(`no profile "${id}" in ${set.labels.project}/ or LORE's catalog: \`lore profile list\` shows what there is`);
      continue;
    }
    if (!all.some((u) => u.kind === 'profile')) {
      problems.push(`${id} is a professional: a project hires profiles, and a profile's staff are its professionals`);
      continue;
    }
    const unit = name.includes('@') ? set.find(name) : latest.get(id);
    if (!unit) {
      const versions = [...new Set(all.map((u) => u.version))].sort(compareVersions);
      problems.push(name.includes('@') ? `there's no ${name} (versions here: ${versions.join(', ')})` : `every version of ${id} has errors: \`lore profile validate ${id}\``);
      continue;
    }
    if (!ok(unit)) {
      problems.push(`${unit.ref} has errors: \`lore profile validate ${unit.ref}\``);
      continue;
    }
    const twin = refs.find((r) => r.split('@')[0] === id);
    if (twin && twin !== unit.ref) problems.push(`${id} is named at two versions (${twin} and ${unit.ref}): hire one`);
    else if (!twin) refs.push(unit.ref);
  }
  return { refs: refs.sort(order), problems };
}

/** project.json hiring these profiles as well as what it hires, the rest of it as the owner wrote it. */
export function hireText(set: RepoUnits, refs: string[]): { text: string; added: string[] } | { problem: string } {
  const project = readProject(set.projectDir, set.labels.project, set.reserved);
  if (!project.exists) return { text: `${JSON.stringify({ schema: SCHEMA, profiles: [...refs].sort(order) }, null, 2)}\n`, added: [...refs].sort(order) };
  if (!project.config) return { problem: `${project.where} has errors, so LORE won't add to it: \`lore profile resolve\` lists them` };
  const hired = project.config.profiles;
  for (const ref of refs) {
    const [id, version] = ref.split('@');
    const other = hired.find((r) => r.split('@')[0] === id && r !== ref);
    if (other) return { problem: `${project.where} already hires ${other}: \`lore profile upgrade ${id} --to ${version}\` switches it` };
  }
  const original = readFileSync(path.join(set.projectDir, PROJECT_FILE), 'utf8');
  const added = refs.filter((r) => !hired.includes(r));
  if (!added.length) return { text: original, added };
  const raw = JSON.parse(normalizeText(original)) as Record<string, unknown>;
  return { text: `${JSON.stringify({ ...raw, profiles: [...hired, ...added].sort(order) }, null, 2)}\n`, added };
}
