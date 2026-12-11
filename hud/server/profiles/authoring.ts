// Authoring (docs/plans/profile-system.md, slice 6): what lore/policies/profiles.md
// asks of a profile or professional written here, as far as code can check it.
//
// `lore profile new` writes a draft into lore/profiles/ and records its author
// in the ledger, so the author can't review it (D2). A draft is inactive like
// any unit written here: it resolves into nothing until an independent review
// passes and the owner approves and activates it (lifecycle.ts).
//
// `lore profile validate` adds, for the repository at hand: each source that
// names a file must be one here, and one read online must say which edition
// it is; a draft that adds nothing of its own is flagged; and a profile not
// yet hired is resolved with what project.json hires, so a conflict it would
// bring shows before anyone approves it. Whether a source says what a
// requirement claims is for the reviewer and the owner, not for code.

import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describeValidation } from './describe.ts';
import { digestFiles, normalizeText } from './digest.ts';
import { AGENT_ID, appendEntry, SAY_AGENT } from './ledger.ts';
import type { Act, Outcome } from './lifecycle.ts';
import { lockStatus } from './lock.ts';
import { PROJECT_FILE, readProject } from './project.ts';
import { resolve } from './resolve.ts';
import { at, compareVersions, DOCS, MANIFESTS, order, SAY_ID, SCHEMA, UNIT_ID, VERSION, type Issue, type Unit } from './schema.ts';
import { hireText, pickProfiles } from './staffing.ts';
import { hiddenCode, lookup, shown, type RepoUnits } from './units.ts';

const MAX_TITLE = 120;

// ── Checks for validate ─────────────────────────────────────────────

/**
 * What the repository says about a unit's sources: a `path` that isn't a file
 * here, an online source that doesn't say which edition it is (a unit written
 * here only), a date read that hasn't come yet. Errors for a unit written
 * here, warnings for LORE's catalog, whose sources include LORE's own
 * policies, which the owner may have taken out.
 */
export function sourceIssues(unit: Unit, root: string, now = new Date()): Issue[] {
  const m = unit.manifest;
  if (!m) return [];
  const level = unit.origin === 'project' ? 'error' : 'warning';
  const out: Issue[] = [];
  // Warnings of one kind collapse into one line with a count, so nine undated sources read as one thing to do.
  const missing = new Map<keyof typeof SAY_MISSING, { issue: Issue; path: string }[]>();
  const undated: { issue: Issue; id: string }[] = [];
  const today = now.toISOString().slice(0, 10);
  for (const s of m.sources) {
    const where = at(s) || 'sources';
    if (s.path !== undefined) {
      const full = path.join(root, ...s.path.split('/'));
      let problem: keyof typeof SAY_MISSING | null = null;
      try {
        const stat = lstatSync(full);
        if (stat.isSymbolicLink()) problem = 'link';
      } catch {
        problem = 'gone';
      }
      if (problem) {
        const issue: Issue = { level, at: where, message: `source "${s.id}" names ${shown(s.path)}, which ${SAY_MISSING[problem][0]}: ${UNOPENED}` };
        if (level === 'warning') missing.set(problem, [...(missing.get(problem) ?? []), { issue, path: shown(s.path) }]);
        else out.push(issue);
      }
    }
    // Only the project's own: nobody here can add an edition to LORE's catalog, whose tests hold it to the disclosure instead.
    if (s.url !== undefined && s.version === undefined && s.published === undefined && unit.origin === 'project') {
      undated.push({ id: s.id, issue: { level: 'warning', at: where, message: `source "${s.id}" doesn't say which version it is or when it was published: ${EDITION}` } });
    }
    if (s.retrieved !== undefined && s.retrieved > today) {
      out.push({ level, at: field(where, 'retrieved'), message: `source "${s.id}" says it was read on ${s.retrieved}, which hasn't come yet` });
    }
  }
  for (const [problem, all] of missing) {
    out.push(all.length === 1 ? all[0].issue : { level: 'warning', at: 'sources', message: `${all.length} sources name files that ${SAY_MISSING[problem][1]}: ${all.map((x) => x.path).join(', ')}. ${UNOPENED[0].toUpperCase()}${UNOPENED.slice(1)}` });
  }
  if (undated.length > 1) {
    out.push({ level: 'warning', at: 'sources', message: `${undated.length} sources (${undated.map((x) => `"${x.id}"`).join(', ')}) don't say which version they are or when they were published: ${EDITION}` });
  } else if (undated.length) out.push(undated[0].issue);
  return out;
}

/** Why a source's file can't be opened: said of one, and of several. */
const SAY_MISSING = {
  gone: ["isn't in this repository", "aren't in this repository"],
  link: ["is a link, which LORE doesn't follow", "are links, which LORE doesn't follow"],
} as const;
const UNOPENED = "a source nobody can open can't support anything (documentation Rule 7)";
const EDITION =
  'name the edition the requirements rest on, since a page changes. If the page shows neither, say so in the limitations: the date it was read is then the only edition on record';

const field = (base: string, key: string) => `${base}.${key}`;

/** A draft written here that adds nothing yet: a warning, so an empty unit doesn't reach review looking finished. */
export function draftIssues(unit: Unit): Issue[] {
  const m = unit.manifest;
  if (!m || unit.origin !== 'project') return [];
  if (m.kind === 'professional' && !m.requirements.length && !m.deliverables.length && !m.reviews.length && !m.raise.length) {
    return [{ level: 'warning', message: m.extends ? `it adds nothing to ${m.extends} yet: a specialization carries the requirements its research supports` : 'it requires nothing yet' }];
  }
  if (m.kind === 'profile' && !m.staff.length) return [{ level: 'warning', at: 'staff', message: 'it hires no one yet' }];
  return [];
}

/**
 * A profile not yet hired, resolved with what project.json hires: the
 * conflicts and errors that hiring it would add, as warnings. The owner
 * settles a conflict when hiring, so it doesn't make the unit invalid.
 */
export function compositionIssues(set: RepoUnits, unit: Unit): Issue[] {
  if (unit.manifest?.kind !== 'profile') return [];
  const project = readProject(set.projectDir, set.labels.project, set.reserved);
  const config = project.config;
  if (!project.exists || !config || !config.profiles.length) return [];
  if (config.profiles.some((r) => r.split('@')[0] === unit.id)) return [];
  const before = resolve(set, project);
  const after = resolve(set, { ...project, config: { ...config, profiles: [...config.profiles, unit.ref] } });
  const open = (c: (typeof after.conflicts)[number]) => !c.settled;
  const had = new Set(before.conflicts.filter(open).map((c) => c.id));
  const errors = new Set(before.problems.filter((p) => p.level === 'error').map((p) => p.message));
  const hiredWith = `hired with what ${project.where} hires (${config.profiles.join(', ')})`;
  return [
    ...after.conflicts.filter((c) => open(c) && !had.has(c.id)).map((c): Issue => ({ level: 'warning', message: `${hiredWith}: ${c.summary}` })),
    ...after.problems.filter((p) => p.level === 'error' && !errors.has(p.message)).map((p): Issue => ({ level: 'warning', message: `${hiredWith}: ${p.message}` })),
  ];
}

/** Everything `lore profile validate` adds to a unit's own issues, here. */
export function repositoryIssues(set: RepoUnits, unit: Unit, now?: Date): Issue[] {
  return [...sourceIssues(unit, set.root, now), ...draftIssues(unit), ...compositionIssues(set, unit)];
}

/** `lore profile validate`: each unit's own checks, then what this repository says about it. */
export function validateHere(set: RepoUnits, units?: Unit[], now?: Date): { lines: string[]; failed: boolean } {
  for (const u of units ?? set.units) u.issues.push(...repositoryIssues(set, u, now));
  return describeValidation(set, units);
}

/** Source errors in a unit written here: its review can't pass and the owner can't approve it until they're fixed. */
export const sourceErrors = (set: RepoUnits, unit: Unit, now?: Date): Issue[] => sourceIssues(unit, set.root, now).filter((i) => i.level === 'error');

// ── The policy, on the first hire ───────────────────────────────────

/**
 * An install from before 0.4.0 has no lore/policies/profiles.md, and `lore
 * update` never touches lore/. The first draft (`lore profile new`) or the
 * first activation adds it, says so, and leaves it to the owner from then
 * on. One the owner removed stays removed only until the next draft or
 * activation: both point to it.
 */
export function addProfilesPolicy(root: string, suiteDir?: string): string | null {
  if (!suiteDir) return null;
  const policies = path.join(root, 'lore', 'policies');
  const target = path.join(policies, 'profiles.md');
  const source = path.join(suiteDir, 'policies', 'profiles.md');
  if (!existsSync(policies) || existsSync(target) || !existsSync(source)) return null;
  copyFileSync(source, target);
  return "Added lore/policies/profiles.md, how staff are hired, refined and written. It's the owner's now, like the rest of lore/.";
}

// ── The hand-off ────────────────────────────────────────────────────

/** The base professionals the active staff hires as they are, with nothing refined for this repository's work: the hand-off offers to refine them. */
export function barebonesHires(root: string): string[] {
  const lock = lockStatus(root).file.lock;
  if (!lock) return [];
  // A role's units are its profile, then its professional and what that extends: two means a base professional.
  return [...new Set(lock.roles.filter((r) => r.units.length === 2).map((r) => r.professional.split('@')[0]))].sort(order);
}

// ── lore profile hire ───────────────────────────────────────────────

/**
 * `lore profile hire <profile>…`: add profiles to lore/profiles/project.json
 * (docs/plans/chat-and-probe.md, part 5). A plan change, as `lore init
 * --profiles` makes: an agent can make it, and nothing is active until the
 * owner approves and activates. Without a version, the latest one that
 * validates.
 */
export function hire(act: Pick<Act, 'set' | 'suiteDir'>, names: string[]): Outcome {
  const { set } = act;
  if (!names.length) return refuse('usage: lore profile hire <profile>[@<version>] …   (`lore profile list` shows the profiles)');
  if (!existsSync(path.join(set.root, 'lore'))) return refuse("LORE isn't installed in this repository (no lore/): `lore init` first.");
  const { refs, problems } = pickProfiles(set, names.flatMap((n) => n.split(',')));
  if (problems.length) return refuse(...problems.map((p) => `✗ ${p}`));
  const hired = hireText(set, refs);
  if ('problem' in hired) return refuse(`${hired.problem}.`);
  const where = `${set.labels.project}/${PROJECT_FILE}`;
  if (!hired.added.length) return { ok: true, lines: [`${where} hires ${refs.join(', ')} already.`] };
  mkdirSync(set.projectDir, { recursive: true });
  writeFileSync(path.join(set.projectDir, PROJECT_FILE), hired.text);
  const added = addProfilesPolicy(set.root, act.suiteDir);
  return {
    ok: true,
    lines: [
      `Hired ${hired.added.join(', ')} in ${where}: selected, and nothing is active until the owner approves and activates it.`,
      ...(added ? [added] : []),
      '`lore profile status` shows what waits. A unit written or adapted here needs an independent review first; then the owner approves and activates, at a terminal or in the owner HUD (`lore profile approve --ask` brings it there as a request).',
    ],
  };
}

// ── lore profile new ────────────────────────────────────────────────

export interface NewOptions {
  by?: string;
  /** For a professional: the one it specializes (id, or id@version). */
  extends?: string;
  /** A profile rather than a professional. */
  profile?: boolean;
  version?: string;
  /** A new version of a unit: its files copied from this one. */
  from?: string;
  title?: string;
}

const refuse = (...lines: string[]): Outcome => ({ ok: false, lines });
/** The version after this one, for a suggested command: the next minor. */
const nextMinor = (v: string) => {
  const [major, minor] = v.split('.').map(Number);
  return Number.isInteger(major) && Number.isInteger(minor) ? `${major}.${minor + 1}.0` : 'X.Y.Z';
};

/** `lore profile new`: write a draft into lore/profiles/ and record who drafted it. */
export async function newUnit(act: Act, id: string | undefined, opts: NewOptions): Promise<Outcome> {
  const { set, gate } = act;
  if (!id) return refuse('usage: lore profile new <id> [--extends <professional>] [--profile] [--version <x.y.z>] [--from <id@version>] [--title <text>] --by <your agent id>');
  if (!opts.by) return refuse('--by names who drafts it: your agent id. The ledger records it, so the review comes from someone else (D2).');
  if (opts.by !== 'owner' && !AGENT_ID.test(opts.by)) return refuse(`--by is ${SAY_AGENT}.`);
  if (opts.by === 'owner' && !gate.terminal) return refuse('`--by owner` is for the owner, at a terminal. An agent gives its own id.');
  if (!existsSync(path.join(set.root, 'lore'))) return refuse("LORE isn't installed in this repository (no lore/): `lore init` first.");
  if (!UNIT_ID.test(id)) return refuse(`"${id}" isn't ${SAY_ID}.`);
  const first = id.split('/')[0];
  if (set.reserved.includes(first)) return refuse(`"${first}" is reserved: core governance or a policy owns that name, so no unit's id may start with it.`);
  if (opts.title !== undefined) {
    const t = opts.title.trim();
    if (!t || /[\r\n]/.test(t) || t.length > MAX_TITLE || hiddenCode(t)) return refuse(`--title is one line of up to ${MAX_TITLE} characters, with nothing hidden in it.`);
  }
  if (opts.version !== undefined && !VERSION.test(opts.version)) return refuse('--version is an exact version, like 1.0.0.');

  const versions = set.units.filter((u) => u.id === id);
  let from: Unit | undefined;
  if (opts.from !== undefined) {
    if (opts.extends !== undefined || opts.profile) return refuse('--from copies a unit as it is: its kind and what it extends come with it.');
    from = lookup(set, opts.from);
    if (!from) return refuse(`No profile or professional "${opts.from}" here: \`lore profile list\` shows what there is.`);
    if (from.id !== id) return refuse(`--from makes a new version of the same unit: ${from.ref} is ${from.id}, not ${id}. A unit of a new id that builds on it extends it (--extends ${from.ref}).`);
    if (!from.manifest) return refuse(`${from.ref} has errors of form, so it can't be copied: \`lore profile validate ${from.ref}\`.`);
  } else if (versions.length) {
    const latest = [...versions].sort((a, b) => compareVersions(b.version, a.version))[0];
    return refuse(`${id} exists (${versions.map((u) => `${u.version}${u.origin === 'catalog' ? " in LORE's catalog" : ''}`).join(', ')}). A new version starts from one: \`lore profile new ${id} --from ${latest.ref} --version ${nextMinor(latest.version)} --by YOUR-ID\`.`);
  }
  const version = opts.version ?? (from ? undefined : '1.0.0');
  if (!version) return refuse(`--version says which version this is: a later one than ${from!.version}.`);
  if (from && compareVersions(version, from.version) <= 0) return refuse(`${version} isn't later than ${from.version}: a new version comes after the one it starts from.`);
  const ref = `${id}@${version}`;
  if (set.find(ref)) return refuse(`${ref} exists already.`);

  const kind = from ? from.kind : opts.profile ? 'profile' : 'professional';
  let base: Unit | undefined;
  if (opts.extends !== undefined) {
    if (kind === 'profile') return refuse("A profile doesn't extend anything: it hires professionals in its staff. --extends is for a professional.");
    base = lookup(set, opts.extends);
    if (!base) return refuse(`No professional "${opts.extends}" here: \`lore profile list\` shows what there is.`);
    if (base.kind !== 'professional') return refuse(`${base.ref} is a profile: a professional extends a professional.`);
    if (!base.manifest || base.issues.some((i) => i.level === 'error')) return refuse(`${base.ref} has errors of its own: \`lore profile validate ${base.ref}\`.`);
  }

  const status = lockStatus(set.root, set.labels.project);
  if (status.ledger.problems.length) {
    return refuse(`${status.ledger.where}'s history changed, so LORE won't add to it until that's settled:`, ...status.ledger.problems.map((p) => `  ✗ ${p}`));
  }

  const title = opts.title?.trim() ?? (from ? from.manifest!.title : titleOf(id));
  const files = from ? copied(from, version) : drafted(kind, id, version, title, base?.ref);
  const dir = path.join(set.projectDir, ...id.split('/'), version);
  if (existsSync(dir)) return refuse(`${slash(path.relative(set.root, dir))}/ exists already: move it aside first.`);
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(path.join(dir, f.name), f.text);
  const digest = digestFiles([...files].sort((a, b) => order(a.name, b.name)));
  const note = from ? `from ${from.ref}` : base ? `extends ${base.ref}` : undefined;
  appendEntry(set.projectDir, status.ledger, { at: (act.now?.() ?? new Date()).toISOString(), event: 'draft', by: opts.by, ref, digest, ...(note ? { note } : {}) });
  // The next line sends the author to the policy, so an install from before 0.4.0 gets it now, not at the first activation.
  const added = addProfilesPolicy(set.root, act.suiteDir);

  const folder = `${set.labels.project}/${id}/${version}/`;
  return {
    ok: true,
    lines: [
      `Drafted ${ref}, a ${kind}${note ? ` (${note})` : ''}: ${folder}${MANIFESTS[kind]} and ${DOCS[kind]}.`,
      `Recorded in ${status.ledger.where}: drafted by ${opts.by}, so its review comes from another session or harness, or the owner (D2).`,
      ...(added ? [added] : []),
      `Next, as lore/policies/profiles.md describes: research it in a journal, write what its sources support, and \`lore profile validate ${ref}\`. Then an independent review (\`lore profile review ${ref} --by REVIEWER-ID --verdict pass\`) and the owner's approval. Until the owner activates it, it applies to nothing.`,
    ],
  };
}

const slash = (p: string) => p.split(path.sep).join('/');

/** A title from an id's last name: `qa/playtest` → "Playtest". */
function titleOf(id: string): string {
  const name = id.split('/').at(-1)!.replace(/-/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** A new unit's two files: a manifest that validates, and a document that says what goes in it. */
function drafted(kind: 'professional' | 'profile', id: string, version: string, title: string, base?: string): { name: string; text: string }[] {
  const common = { schema: SCHEMA, kind, id, version, title };
  const manifest =
    kind === 'professional'
      ? { ...common, ...(base ? { extends: base } : {}), requirements: [], deliverables: [], reviews: [], sources: [], limitations: 'Not researched yet.' }
      : { ...common, signals: [], staff: [], reviews: [], sources: [], limitations: 'Not researched yet.' };
  const doc =
    kind === 'professional'
      ? [
          `# ${title}`,
          '',
          `What a ${title} professional is for, in a paragraph${base ? `, and what it adds to ${base}` : ''}.`,
          '',
          '## How it thinks',
          '',
          'The discipline in a few sentences. Cite each requirement by its id in backticks rather than repeating its text, so the two can\'t drift apart.',
          '',
          '## Workflow',
          '',
          '1. The steps the work goes through, citing the requirement each one meets.',
          '',
          '## Where it comes from',
          '',
          'The manifest\'s sources, and the research journal they were found in. What it doesn\'t cover is in the manifest\'s limitations.',
          '',
        ]
      : [
          `# ${title}`,
          '',
          'What kind of project this profile staffs, and the signals that show it.',
          '',
          '## Staff',
          '',
          'Each role, the professional hired for it, the work it covers, and who reviews whom.',
          '',
          '## Where it comes from',
          '',
          'The manifest\'s sources, and the research journal they were found in. What it doesn\'t cover is in the manifest\'s limitations.',
          '',
        ];
  return [
    { name: MANIFESTS[kind], text: `${JSON.stringify(manifest, null, 2)}\n` },
    { name: DOCS[kind], text: doc.join('\n') },
  ];
}

/** A unit's files with its version changed: the manifest's `version`, nothing else. */
function copied(from: Unit, version: string): { name: string; text: string }[] {
  const manifestName = MANIFESTS[from.kind];
  const raw = JSON.parse(normalizeText(readFileSync(path.join(from.dir, manifestName), 'utf8'))) as Record<string, unknown>;
  raw.version = version;
  const out: { name: string; text: string }[] = [{ name: manifestName, text: `${JSON.stringify(raw, null, 2)}\n` }];
  const docName = DOCS[from.kind];
  if (existsSync(path.join(from.dir, docName))) out.push({ name: docName, text: normalizeText(readFileSync(path.join(from.dir, docName), 'utf8')) });
  return out;
}
