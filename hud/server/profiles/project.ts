// The project's own choices (docs/plans/profile-system.md, layer 2):
// lore/profiles/project.json. The profiles it hires, which version it uses
// where the hired profiles disagree (pins), its parameter values, and the
// owner's decisions on declared conflicts. Read and checked on its own here;
// resolve.ts applies it to the units.

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { digestFiles, duplicateKeys, normalizeText } from './digest.ts';
import {
  DATE,
  field,
  has,
  ITEM_ID,
  MAX_TEXT,
  reader,
  REF,
  SAY_ID,
  SAY_ITEM,
  SAY_REF,
  SAY_SLUG,
  SCHEMA,
  SLUG,
  UNIT_ID,
  VERSION,
  type Issue,
} from './schema.ts';
import { HIDDEN_HARM, hiddenCode, hiddenInValue } from './units.ts';

export const PROJECT_FILE = 'project.json';

/** The owner's decision on a declared conflict. It never removes a requirement: it says how the two apply together. */
export interface Decision {
  /** The two ends of the conflict, as the units declare it: unit or item ids. */
  between: [string, string];
  /** When the owner decided, YYYY-MM-DD. */
  decided: string;
  decision: string;
  /** The requirements the decision covers; it travels with them into tasks. */
  settles: string[];
}

/** The owner's permission for tasks to except a waivable requirement (slice 5). */
export interface Waiver {
  requirement: string;
  /** When the owner decided, YYYY-MM-DD. */
  decided: string;
  reason: string;
  /** Only these tasks; every task when absent. */
  tasks?: string[];
}

/** What a task that no role's scope covers runs under: core rules alone, or the owner's decision. */
export const UNSCOPED = ['core', 'ask'] as const;

export interface ProjectConfig {
  schema: typeof SCHEMA;
  /** The profiles hired, at exact versions. */
  profiles: string[];
  /** Unit id → the version to use where the hired profiles name more than one. */
  pins: Record<string, string>;
  /** Parameter id → its value, inside the bounds the hired units agree on. */
  parameters: Record<string, string | number | boolean>;
  resolutions: Decision[];
  waivers: Waiver[];
  unscoped: (typeof UNSCOPED)[number];
  /** What the project can provide that a role may need (a human playtester, a device): a role needing one not listed is blocked. */
  capabilities: string[];
}

/** A project.json that hires nothing and says nothing else. */
export const emptyConfig = (): ProjectConfig => ({ schema: SCHEMA, profiles: [], pins: {}, parameters: {}, resolutions: [], waivers: [], unscoped: 'core', capabilities: [] });

export interface ProjectFile {
  /** As the owner reads it: lore/profiles/project.json. */
  where: string;
  exists: boolean;
  /** The file's digest, as a unit's is taken; empty when there is no file. */
  digest: string;
  /** Null when there is no file, or while it has errors. */
  config: ProjectConfig | null;
  issues: Issue[];
}

const FIELDS = ['profiles', 'pins', 'parameters', 'resolutions', 'waivers', 'unscoped', 'capabilities'];
const MAX_FILE = 256 * 1024;
/** A task's id: also its file's name in .lore/tasks/. */
export const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const SAY_TASK = 'a task id: letters, digits and . _ -, starting with a letter or digit, up to 80 characters';

/** The first segment of a unit or item id: the namespace it lives in. */
const namespace = (id: string) => id.split(/[/:]/)[0];

/**
 * Read and check project.json in a project's lore/profiles/. Ids under core's
 * or a policy's name are refused anywhere in it: the project can't pin, set,
 * or settle core governance.
 */
export function readProject(projectDir: string, label: string, reserved: Iterable<string>): ProjectFile {
  const file = path.join(projectDir, PROJECT_FILE);
  const out: ProjectFile = { where: `${label}/${PROJECT_FILE}`, exists: false, digest: '', config: null, issues: [] };
  if (!existsSync(file)) return out;
  out.exists = true;
  const error = (at: string, message: string) => out.issues.push({ level: 'error', at: at || undefined, message });
  if (!statSync(file).isFile()) return error('', 'is not a file'), out;
  if (statSync(file).size > MAX_FILE) return error('', `larger than ${MAX_FILE / 1024} KiB: too big to be the project's choices`), out;
  let text: string;
  try {
    text = normalizeText(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)));
  } catch {
    return error('', 'not UTF-8 text'), out;
  }
  return checkProject(text, out, reserved);
}

/**
 * project.json as the owner activated it: the copy the ledger keeps with
 * each lock it writes. Read as strictly as the file, so a task works under
 * exactly what the owner approved, whatever the file says now.
 */
export function projectFromLedger(raw: unknown, label: string, reserved: Iterable<string>): ProjectFile {
  const out: ProjectFile = { where: `${label}/${PROJECT_FILE}`, exists: true, digest: '', config: null, issues: [] };
  return checkProject(JSON.stringify(raw ?? null), out, reserved);
}

function checkProject(text: string, out: ProjectFile, reserved: Iterable<string>): ProjectFile {
  const error = (at: string, message: string) => out.issues.push({ level: 'error', at: at || undefined, message });
  out.digest = digestFiles([{ name: PROJECT_FILE, text }]);
  const shown = hiddenCode(text);
  if (shown) return error('', `holds a character nobody can see (${shown.code} on line ${text.slice(0, shown.index).split('\n').length}): ${HIDDEN_HARM}`), out;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return error('', `not valid JSON: ${(err as Error).message}`), out;
  }
  for (const key of duplicateKeys(text)) error('', `"${key}" appears twice in one object: JSON keeps only the last, so a reader could approve a value LORE never sees`);
  const escaped = hiddenInValue(raw, '');
  if (escaped) error(escaped.at, `holds a character nobody can see (${escaped.code}, written as an escape): ${HIDDEN_HARM}`);
  if (out.issues.length) return out;

  const r = reader(out.issues);
  const core = new Set(reserved);
  const notCore = (id: string, where: string) => {
    if (!core.has(namespace(id))) return true;
    r.error(where, `${id} is core governance or a policy: the project's configuration can't pin, set or settle it (LORE.md §1)`);
    return false;
  };
  const o = r.fields(raw, '', ['schema'], FIELDS);
  if (!o) return out;
  if (o.schema !== SCHEMA) {
    const newer = typeof o.schema === 'number' && o.schema > SCHEMA;
    r.error('schema', newer ? `${o.schema} is newer than this LORE reads (schema ${SCHEMA}): update LORE` : `must be ${SCHEMA}`);
    return out;
  }

  const profiles = r.list(o, 'profiles', '', r.element(REF, SAY_REF));
  const hiredIds = new Map<string, string>();
  for (const ref of profiles) {
    const id = ref.split('@')[0];
    const before = hiredIds.get(id);
    if (before !== undefined) r.error('profiles', `hires ${id} twice (${before} and ${ref}): hire one version`);
    else hiredIds.set(id, ref);
  }

  const pins: Record<string, string> = {};
  if (has(o, 'pins')) {
    const p = r.fields(o.pins, 'pins', [], Object.keys(o.pins ?? {}));
    for (const [id, version] of Object.entries(p ?? {})) {
      const w = field('pins', id);
      if (!UNIT_ID.test(id)) r.error(w, `"${id}" isn't ${SAY_ID}`);
      else if (typeof version !== 'string' || !VERSION.test(version)) r.error(w, 'must be a version, like 1.0.0');
      else if (notCore(id, w)) pins[id] = version;
    }
  }

  const parameters: Record<string, string | number | boolean> = {};
  if (has(o, 'parameters')) {
    const p = r.fields(o.parameters, 'parameters', [], Object.keys(o.parameters ?? {}));
    for (const [id, value] of Object.entries(p ?? {})) {
      const w = field('parameters', id);
      if (!ITEM_ID.test(id)) r.error(w, `"${id}" isn't ${SAY_ITEM}`);
      else if (!['string', 'number', 'boolean'].includes(typeof value)) r.error(w, 'must be a string, a number, or true or false');
      else if (notCore(id, w)) parameters[id] = value as string | number | boolean;
    }
  }

  const resolutions = r.list(o, 'resolutions', '', (value, where) => {
    const before = r.errors();
    const d = r.fields(value, where, ['between', 'decided', 'decision', 'settles'], []);
    if (!d) return undefined;
    const ends = r.list(d, 'between', where, (v, w) => {
      if (typeof v === 'string' && (UNIT_ID.test(v) || ITEM_ID.test(v))) return notCore(v, w) ? v : undefined;
      r.error(w, `${JSON.stringify(v)} isn't a unit id or an item id`);
      return undefined;
    });
    if (Array.isArray(d.between) && (d.between.length !== 2 || d.between[0] === d.between[1])) {
      r.error(field(where, 'between'), 'must name the conflict\'s two ends, as `lore profile resolve` lists them');
    }
    const decided = r.text(d, 'decided', where, { pattern: DATE, what: 'a date, YYYY-MM-DD' });
    const decision = r.text(d, 'decision', where);
    if (decision !== undefined && decision.length > MAX_TEXT) {
      r.warn(field(where, 'decision'), `${decision.length} characters: tasks carry the decision into an agent's context, so keep it to a sentence or two`);
    }
    const settles = r.list(d, 'settles', where, (v, w) => {
      if (typeof v === 'string' && ITEM_ID.test(v)) return notCore(v, w) ? v : undefined;
      r.error(w, `${JSON.stringify(v)} isn't ${SAY_ITEM}`);
      return undefined;
    });
    r.unique(settles, field(where, 'settles'), 'requirement');
    if (Array.isArray(d.settles) && d.settles.length === 0) r.error(field(where, 'settles'), 'must name the requirements the decision covers');
    if (r.errors() !== before) return undefined;
    return { between: [ends[0], ends[1]] as [string, string], decided: decided!, decision: decision!, settles };
  });
  const pairs = new Set<string>();
  for (const [i, d] of resolutions.entries()) {
    const pair = [...d.between].sort().join(' ~ ');
    if (pairs.has(pair)) r.error(field('resolutions', i), `decides ${pair} again: one decision per conflict`);
    pairs.add(pair);
  }

  // Slice 5: what tasks may except, what a task no scope covers runs under, and what the project can provide.
  const waivers = r.list(o, 'waivers', '', (value, where) => {
    const before = r.errors();
    const w = r.fields(value, where, ['requirement', 'decided', 'reason'], ['tasks']);
    if (!w) return undefined;
    const requirement = r.text(w, 'requirement', where, { pattern: ITEM_ID, what: SAY_ITEM });
    if (requirement !== undefined) notCore(requirement, field(where, 'requirement'));
    const decided = r.text(w, 'decided', where, { pattern: DATE, what: 'a date, YYYY-MM-DD' });
    const reason = r.text(w, 'reason', where, { line: true });
    if (reason !== undefined && reason.length > MAX_TEXT) r.warn(field(where, 'reason'), `${reason.length} characters: tasks carry the reason, so keep it to a sentence or two`);
    const tasks = has(w, 'tasks') ? r.list(w, 'tasks', where, r.element(TASK_ID, SAY_TASK)) : undefined;
    if (tasks) r.unique(tasks, field(where, 'tasks'), 'task');
    if (Array.isArray(w.tasks) && w.tasks.length === 0) r.error(field(where, 'tasks'), 'names no task: leave it out to waive for every task');
    if (r.errors() !== before) return undefined;
    return { requirement: requirement!, decided: decided!, reason: reason!, ...(tasks ? { tasks } : {}) };
  });
  const waived = new Set<string>();
  for (const [i, w] of waivers.entries()) {
    if (waived.has(w.requirement)) r.error(field('waivers', i), `waives ${w.requirement} again: one waiver per requirement (list the tasks in one)`);
    waived.add(w.requirement);
  }
  const unscoped = has(o, 'unscoped') ? r.oneOf(o, 'unscoped', '', UNSCOPED) : 'core';
  const capabilities = r.list(o, 'capabilities', '', r.element(SLUG, SAY_SLUG));
  r.unique(capabilities, 'capabilities', 'capability');

  if (r.errors() === 0) out.config = { schema: SCHEMA, profiles, pins, parameters, resolutions, waivers, unscoped: unscoped ?? 'core', capabilities };
  return out;
}
