// The form of a profile or professional, schema 1 (docs/plans/profile-system.md):
// the shapes, and the checks one manifest can pass or fail on its own.
// units.ts finds units on disk and checks them against each other.

export const SCHEMA = 1 as const;
export type UnitKind = 'professional' | 'profile';
export type Origin = 'project' | 'catalog';
export const MANIFESTS = { professional: 'professional.json', profile: 'profile.json' } as const;
export const DOCS = { professional: 'ROLE.md', profile: 'PROFILE.md' } as const;

export const LEVELS = ['must', 'should'] as const;
export const BASES = ['binding', 'constraint', 'established-practice', 'recommendation', 'assumption'] as const;
export const PARAMETER_TYPES = ['integer', 'number', 'boolean', 'string', 'glob', 'enum'] as const;
export const REVIEWERS = ['owner', 'peer'] as const;
/**
 * The checks LORE itself runs (slice 6), declarative: the arguments each
 * takes, and the type of parameter an argument may name with param:<id>.
 */
export const BUILTINS: Readonly<Record<string, Readonly<Record<string, Parameter['type']>>>> = {
  'file-exists': { path: 'string' },
  'glob-matches': { glob: 'glob' },
  'json-valid': { path: 'string' },
  'heading-present': { path: 'string', heading: 'string' },
};
/** The builtin args that name files: each stays inside the repository, however it is given. */
export const PATH_ARGS: ReadonlySet<string> = new Set(['path', 'glob']);
/** What a path in a unit must be, said the same way wherever one is checked. */
export const INSIDE = 'must be relative to the repository, with forward slashes, and stay inside it';
/** First id segments no unit may use: they name core governance. The policies' names are added to these. */
export const RESERVED = ['core', 'lore'];
/** Requirement text longer than this is flagged: tasks carry it into an agent's context. */
export const MAX_TEXT = 400;

const SEGMENT = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';
const ID = `${SEGMENT}(?:/${SEGMENT})*`;
const SEMVER = '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)';
export const SLUG = new RegExp(`^${SEGMENT}$`);
export const UNIT_ID = new RegExp(`^${ID}$`);
export const VERSION = new RegExp(`^${SEMVER}$`);
export const REF = new RegExp(`^(${ID})@(${SEMVER})$`);
export const ITEM_ID = new RegExp(`^(${ID}):(${SEGMENT})$`);
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_FORM = /^https?:\/\/\S+$/;

export const SAY_SLUG = 'a name: lowercase letters, digits and single hyphens, starting with a letter';
export const SAY_ID = 'an id: names joined by /, like qa or qa/playtest';
export const SAY_REF = 'an exact version, like qa@1.0.0';
export const SAY_ITEM = 'an item id, <unit id>:<name>, like qa:evidence';

// ── The shapes ──────────────────────────────────────────────────────

export interface Issue {
  level: 'error' | 'warning';
  /** Where: a file, or a field of the manifest (`requirements[1].level`). */
  at?: string;
  message: string;
}

export interface Conflict {
  /** A unit id or an item id. */
  with: string;
  note: string;
}

export interface Requirement {
  id: string;
  level: (typeof LEVELS)[number];
  text: string;
  /** review | evidence | builtin:<name> | validator:<id> */
  check: string;
  basis: (typeof BASES)[number];
  sources: string[];
  waivable: boolean;
  /** For a builtin check: its arguments, each a value or param:<id>. */
  args?: Record<string, string>;
  conflicts: Conflict[];
}

export interface Deliverable {
  id: string;
  text: string;
}

export interface Review {
  id: string;
  text: string;
  by: (typeof REVIEWERS)[number];
}

export interface Parameter {
  id: string;
  type: (typeof PARAMETER_TYPES)[number];
  text?: string;
  default?: unknown;
  min?: number;
  max?: number;
  values?: string[];
}

/** Declared only: activating a unit never authorizes running one (D4). */
export interface Validator {
  id: string;
  text?: string;
  command: string[];
  inputs: string[];
  permissions: { network: boolean; writes: string[] };
}

export interface Source {
  id: string;
  title: string;
  publisher?: string;
  version?: string;
  published?: string;
  retrieved?: string;
  url?: string;
  /** A file in the repository, for sources that ship with LORE or the project. */
  path?: string;
}

export interface Signal {
  file?: string;
  manifest?: string;
  dependency?: string;
}

export interface Staff {
  role: string;
  professional: string;
  /** Globs, or param:<id> naming a glob parameter, and kinds of work. */
  scope: { paths: string[]; kinds: string[] };
}

interface Common {
  schema: typeof SCHEMA;
  id: string;
  version: string;
  title: string;
  description?: string;
  requirements: Requirement[];
  parameters: Parameter[];
  validators: Validator[];
  sources: Source[];
  limitations?: string;
}

export interface Professional extends Common {
  kind: 'professional';
  extends?: string;
  raise: string[];
  deliverables: Deliverable[];
  reviews: Review[];
  capabilities: string[];
}

export interface Profile extends Common {
  kind: 'profile';
  signals: Signal[];
  staff: Staff[];
  reviews: { of: string; by: string }[];
  requires: string[];
  conflicts: Conflict[];
}

export type Manifest = Professional | Profile;

export interface Unit {
  kind: UnitKind;
  id: string;
  version: string;
  /** id@version */
  ref: string;
  origin: Origin;
  dir: string;
  /** The folder as the owner reads it. */
  where: string;
  digest: string;
  /** The manifest, once its form checks out; null while it has errors of form. */
  manifest: Manifest | null;
  doc: string | null;
  issues: Issue[];
}

export interface UnitSet {
  /** Sorted by id, then version, the project's copy first: never by the order they were read. */
  units: Unit[];
  /** Folders and files under a root that are not units, so LORE ignores them. */
  problems: (Issue & { where: string })[];
  /** id@version, the project's copy before the catalog's. */
  find(ref: string): Unit | undefined;
}

export const ok = (unit: Unit) => !unit.issues.some((i) => i.level === 'error');
export const errorsIn = (unit: Unit) => unit.issues.filter((i) => i.level === 'error').length;

export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

export const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const RANK: Record<Origin, number> = { project: 0, catalog: 1 };

export function byUnit(a: Unit, b: Unit): number {
  return order(a.id, b.id) || compareVersions(a.version, b.version) || RANK[a.origin] - RANK[b.origin];
}

// ── Reading fields ──────────────────────────────────────────────────

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
export const has = (o: object, key: string) => Object.hasOwn(o, key);
export const field = (base: string, key: string | number) => (typeof key === 'number' ? `${base}[${key}]` : base ? `${base}.${key}` : key);
export const quote = (values: readonly string[]) => values.map((v) => `"${v}"`).join(', ');

/** Where each parsed item came from in its manifest (`requirements[2]`), for messages about it later. */
const located = new WeakMap<object, string>();
export const at = (item: object) => located.get(item) ?? '';

/** Field names that ask to loosen something, which schema 1 has no way to say. */
const LOOSENING = new Set(['remove', 'removes', 'override', 'overrides', 'replace', 'replaces', 'lower', 'drop', 'disable', 'exclude', 'waive', 'unset']);

export function reader(issues: Issue[]) {
  let errors = 0;
  const r = {
    errors: () => errors,
    error(where: string, message: string) {
      errors++;
      issues.push({ level: 'error', at: where || undefined, message });
    },
    warn(where: string, message: string) {
      issues.push({ level: 'warning', at: where || undefined, message });
    },
    /** An object holding the required keys and nothing beyond the optional ones. */
    fields(value: unknown, where: string, required: readonly string[], optional: readonly string[]): Raw | null {
      if (!isObject(value)) {
        r.error(where, 'must be an object');
        return null;
      }
      for (const key of Object.keys(value)) {
        if (required.includes(key) || optional.includes(key)) continue;
        r.error(
          field(where, key),
          LOOSENING.has(key)
            ? "isn't a field: nothing can remove, override or lower a requirement. A specialization only adds, raises a should to a must, or narrows a parameter"
            : `isn't a field of schema ${SCHEMA}`,
        );
      }
      for (const key of required) if (!has(value, key)) r.error(field(where, key), 'missing');
      return value;
    },
    /** A non-empty string, when present. */
    text(o: Raw, key: string, where: string, rule: { pattern?: RegExp; what?: string; line?: boolean } = {}): string | undefined {
      if (!has(o, key)) return undefined;
      const value = o[key];
      const w = field(where, key);
      if (typeof value !== 'string' || !value.trim()) return void r.error(w, 'must be a non-empty string');
      if (rule.pattern && !rule.pattern.test(value)) return void r.error(w, `"${value}" isn't ${rule.what}`);
      if (rule.line && /[\r\n]/.test(value)) return void r.error(w, 'must be one line');
      return value;
    },
    oneOf<T extends string>(o: Raw, key: string, where: string, options: readonly T[]): T | undefined {
      const value = r.text(o, key, where);
      if (value === undefined) return undefined;
      if (!options.includes(value as T)) return void r.error(field(where, key), `must be one of ${quote(options)} (it is "${value}")`);
      return value as T;
    },
    /** A list, each element read by `each`; the ones it can't read are left out. */
    list<T>(o: Raw, key: string, where: string, each: (value: unknown, where: string) => T | undefined): T[] {
      if (!has(o, key)) return [];
      const value = o[key];
      const w = field(where, key);
      if (!Array.isArray(value)) {
        r.error(w, 'must be a list');
        return [];
      }
      const out: T[] = [];
      value.forEach((item, i) => {
        const read = each(item, field(w, i));
        if (read === undefined) return;
        if (typeof read === 'object' && read !== null) located.set(read, field(w, i));
        out.push(read);
      });
      return out;
    },
    /** A string element matching a pattern. */
    element(pattern: RegExp, what: string) {
      return (value: unknown, where: string): string | undefined => {
        if (typeof value === 'string' && pattern.test(value)) return value;
        r.error(where, `${JSON.stringify(value)} isn't ${what}`);
        return undefined;
      };
    },
    unique(values: string[], where: string, what: string) {
      const seen = new Set<string>();
      for (const v of values) {
        if (seen.has(v)) r.error(where, `lists the ${what} "${v}" twice`);
        seen.add(v);
      }
    },
  };
  return r;
}

export type Reader = ReturnType<typeof reader>;
export const anyText = (value: unknown) => typeof value === 'string' && value.trim() !== '';

/** A path inside the repository, written portably: relative, forward slashes, never climbing out. */
export function repoPath(value: string): boolean {
  return !value.startsWith('/') && !/^[a-zA-Z]:/.test(value) && !value.includes('\\') && !value.split('/').includes('..');
}

// ── Checking one manifest's form ────────────────────────────────────

const COMMON_REQUIRED = ['schema', 'kind', 'id', 'version', 'title'];
const COMMON_OPTIONAL = ['description', 'requirements', 'parameters', 'validators', 'sources', 'limitations'];
const PROFESSIONAL_OPTIONAL = [...COMMON_OPTIONAL, 'extends', 'raise', 'deliverables', 'reviews', 'capabilities'];
const PROFILE_OPTIONAL = [...COMMON_OPTIONAL, 'signals', 'staff', 'reviews', 'requires', 'conflicts'];

function conflict(r: Reader, value: unknown, where: string): Conflict | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['with', 'note'], []);
  if (!o) return undefined;
  const target = r.text(o, 'with', where);
  if (target !== undefined && !UNIT_ID.test(target) && !ITEM_ID.test(target)) r.error(field(where, 'with'), `"${target}" isn't a unit id or an item id`);
  const note = r.text(o, 'note', where);
  return r.errors() === before ? { with: target!, note: note! } : undefined;
}

function source(r: Reader, value: unknown, where: string): Source | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['id', 'title'], ['publisher', 'version', 'published', 'retrieved', 'url', 'path']);
  if (!o) return undefined;
  const s: Source = { id: r.text(o, 'id', where, { pattern: SLUG, what: SAY_SLUG })!, title: r.text(o, 'title', where, { line: true })! };
  for (const key of ['publisher', 'version', 'published'] as const) {
    const v = r.text(o, key, where, { line: true });
    if (v !== undefined) s[key] = v;
  }
  const retrieved = r.text(o, 'retrieved', where, { pattern: DATE, what: 'a date, YYYY-MM-DD' });
  if (retrieved !== undefined) s.retrieved = retrieved;
  const url = r.text(o, 'url', where, { pattern: URL_FORM, what: 'an http or https address' });
  if (url !== undefined) s.url = url;
  const file = r.text(o, 'path', where);
  if (file !== undefined) {
    if (repoPath(file)) s.path = file;
    else r.error(field(where, 'path'), `"${file}" ${INSIDE}`);
  }
  if (!has(o, 'url') && !has(o, 'path')) r.error(where, "needs a url or a path: a source nobody can open can't support anything");
  if (has(o, 'url') && !has(o, 'retrieved')) r.error(field(where, 'retrieved'), 'missing: an online source needs the date it was read (YYYY-MM-DD), since it can change');
  return r.errors() === before ? s : undefined;
}

/** Arguments of a builtin check: exactly the ones it takes, each a value or param:<id>. */
function builtinArgs(r: Reader, o: Raw, where: string, name: string): Record<string, string> | undefined {
  const w = field(where, 'args');
  const wanted = Object.keys(BUILTINS[name]);
  if (!has(o, 'args')) return void r.error(w, `missing: builtin:${name} takes ${wanted.join(', ')}`);
  const args = r.fields(o.args, w, wanted, []);
  if (!args) return undefined;
  const out: Record<string, string> = {};
  for (const key of wanted) {
    const v = r.text(args, key, w);
    if (v === undefined) continue;
    if (v.startsWith('param:')) {
      if (ITEM_ID.test(v.slice(6))) out[key] = v;
      else r.error(field(w, key), `"${v}" must name a parameter: param:<unit id>:<name>`);
    } else if (PATH_ARGS.has(key) && !repoPath(v)) r.error(field(w, key), `"${v}" ${INSIDE}`);
    else out[key] = v;
  }
  return out;
}

function requirement(r: Reader, value: unknown, where: string, sourceIds: Set<string>, cited: Set<string>): Requirement | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['id', 'level', 'text', 'check', 'basis'], ['sources', 'waivable', 'args', 'conflicts']);
  if (!o) return undefined;
  const id = r.text(o, 'id', where, { pattern: ITEM_ID, what: SAY_ITEM });
  const level = r.oneOf(o, 'level', where, LEVELS);
  const text = r.text(o, 'text', where);
  if (text !== undefined && text.length > MAX_TEXT) {
    r.warn(field(where, 'text'), `${text.length} characters: keep a requirement to a sentence or two and explain it in the document, since tasks carry this text into an agent's context`);
  }
  const check = r.text(o, 'check', where);
  let args: Record<string, string> | undefined;
  if (check !== undefined) {
    const builtin = /^builtin:(.*)$/.exec(check)?.[1];
    if (builtin !== undefined) {
      if (has(BUILTINS, builtin)) args = builtinArgs(r, o, where, builtin);
      else r.error(field(where, 'check'), `LORE has no built-in check "${builtin}"; it has ${Object.keys(BUILTINS).join(', ')}`);
    } else if (check.startsWith('validator:')) {
      if (!ITEM_ID.test(check.slice('validator:'.length))) r.error(field(where, 'check'), `"${check}" must name a validator: validator:<unit id>:<name>`);
    } else if (check !== 'review' && check !== 'evidence') {
      r.error(field(where, 'check'), `must be "review", "evidence", "builtin:<name>" or "validator:<id>" (it is "${check}")`);
    }
    if (builtin === undefined && has(o, 'args')) r.error(field(where, 'args'), 'only a builtin check takes args');
  }
  const basis = r.oneOf(o, 'basis', where, BASES);
  const sources = r.list(o, 'sources', where, (v, w) => {
    if (typeof v === 'string' && sourceIds.has(v)) return v;
    r.error(w, `${JSON.stringify(v)} names no entry in sources`);
    return undefined;
  });
  r.unique(sources, field(where, 'sources'), 'source');
  for (const s of sources) cited.add(s);
  if (basis !== undefined && basis !== 'assumption' && sources.length === 0) {
    r.warn(where, `${id ?? 'this requirement'} claims "${basis}" with no source: cite where it comes from, or call it an assumption`);
  }
  if (has(o, 'waivable') && typeof o.waivable !== 'boolean') r.error(field(where, 'waivable'), 'must be true or false');
  const conflicts = r.list(o, 'conflicts', where, (v, w) => conflict(r, v, w));
  if (r.errors() !== before) return undefined;
  return { id: id!, level: level!, text: text!, check: check!, basis: basis!, sources, waivable: o.waivable === true, ...(args ? { args } : {}), conflicts };
}

/** Why a value doesn't fit a parameter, or null when it does. */
export function valueProblem(p: Pick<Parameter, 'type' | 'min' | 'max' | 'values'>, value: unknown): string | null {
  switch (p.type) {
    case 'integer':
      if (!Number.isInteger(value)) return 'must be an integer';
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return 'must be true or false';
      break;
    case 'string':
      if (!anyText(value)) return 'must be a non-empty string';
      break;
    case 'glob':
      if (!anyText(value)) return 'must be a non-empty string';
      if (!repoPath(value as string)) return `"${value}" is a glob, so it ${INSIDE}`;
      break;
    case 'enum':
      if (!p.values?.includes(value as string)) return `must be one of ${quote(p.values ?? [])}`;
      break;
  }
  if (typeof value === 'number' && p.min !== undefined && value < p.min) return `${value} is below the minimum, ${p.min}`;
  if (typeof value === 'number' && p.max !== undefined && value > p.max) return `${value} is above the maximum, ${p.max}`;
  return null;
}

function parameter(r: Reader, value: unknown, where: string): Parameter | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['id', 'type'], ['text', 'default', 'min', 'max', 'values']);
  if (!o) return undefined;
  const id = r.text(o, 'id', where, { pattern: ITEM_ID, what: SAY_ITEM });
  const type = r.oneOf(o, 'type', where, PARAMETER_TYPES);
  if (id === undefined || type === undefined) return undefined; // the rest depends on the type
  const p: Parameter = { id, type };
  const text = r.text(o, 'text', where);
  if (text !== undefined) p.text = text;
  const numeric = p.type === 'integer' || p.type === 'number';
  for (const key of ['min', 'max'] as const) {
    if (!has(o, key)) continue;
    const n = o[key];
    if (!numeric) r.error(field(where, key), 'only integer and number parameters have bounds');
    else if (typeof n !== 'number' || !Number.isFinite(n) || (p.type === 'integer' && !Number.isInteger(n))) r.error(field(where, key), `must be ${p.type === 'integer' ? 'an integer' : 'a number'}`);
    else p[key] = n;
  }
  if (p.min !== undefined && p.max !== undefined && p.min > p.max) r.error(field(where, 'max'), `is below min (${p.min})`);
  if (has(o, 'values')) {
    if (p.type !== 'enum') r.error(field(where, 'values'), 'only enum parameters list values');
    else {
      p.values = r.list(o, 'values', where, (v, w) => (anyText(v) ? (v as string) : void r.error(w, 'must be a non-empty string')));
      r.unique(p.values, field(where, 'values'), 'value');
      if (Array.isArray(o.values) && o.values.length === 0) r.error(field(where, 'values'), 'must list at least one value');
    }
  } else if (p.type === 'enum') r.error(field(where, 'values'), 'missing: an enum parameter lists its values');
  if (has(o, 'default') && r.errors() === before) {
    const problem = valueProblem(p, o.default);
    if (problem) r.error(field(where, 'default'), problem);
    else p.default = o.default;
  }
  return r.errors() === before ? p : undefined;
}

function validator(r: Reader, value: unknown, where: string): Validator | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['id', 'command', 'permissions'], ['text', 'inputs']);
  if (!o) return undefined;
  const id = r.text(o, 'id', where, { pattern: ITEM_ID, what: SAY_ITEM });
  const text = r.text(o, 'text', where);
  const anyString = (v: unknown, w: string) => (anyText(v) ? (v as string) : void r.error(w, 'must be a non-empty string'));
  const command = r.list(o, 'command', where, anyString);
  if (Array.isArray(o.command) && o.command.length === 0) r.error(field(where, 'command'), 'must name the program to run');
  const inputs = r.list(o, 'inputs', where, anyString);
  let permissions: Validator['permissions'] = { network: false, writes: [] };
  if (has(o, 'permissions')) {
    const w = field(where, 'permissions');
    const perms = r.fields(o.permissions, w, ['network', 'writes'], []);
    if (perms) {
      if (has(perms, 'network') && typeof perms.network !== 'boolean') r.error(field(w, 'network'), 'must be true or false');
      const writes = r.list(perms, 'writes', w, (v, wi) => {
        const file = anyString(v, wi);
        return file === undefined || repoPath(file) ? file : void r.error(wi, `"${file}" ${INSIDE}`);
      });
      permissions = { network: perms.network === true, writes };
    }
  }
  if (r.errors() !== before) return undefined;
  return { id: id!, ...(text !== undefined ? { text } : {}), command, inputs, permissions };
}

/** Each item a unit declares, with its kind, for the id checks. */
export type ItemKind = 'requirement' | 'deliverable' | 'review' | 'parameter' | 'validator';
export function itemsOf(m: Manifest): { id: string; kind: ItemKind; item: object }[] {
  const out: { id: string; kind: ItemKind; item: object }[] = [];
  const add = (kind: ItemKind, items: { id: string }[]) => items.forEach((item) => out.push({ id: item.id, kind, item }));
  add('requirement', m.requirements);
  if (m.kind === 'professional') {
    add('deliverable', m.deliverables);
    add('review', m.reviews);
  }
  add('parameter', m.parameters);
  add('validator', m.validators);
  return out;
}

/** The manifest's form, on its own: fields, values, ids. Null when any of it is wrong. */
export function checkManifest(raw: unknown, unit: Unit, reserved: Set<string>): Manifest | null {
  const r = reader(unit.issues);
  const kind = unit.kind;
  const o = r.fields(raw, '', COMMON_REQUIRED, kind === 'professional' ? PROFESSIONAL_OPTIONAL : PROFILE_OPTIONAL);
  if (!o) return null;
  if (has(o, 'schema') && o.schema !== SCHEMA) {
    // Another schema's fields mean other things: read no further.
    const newer = typeof o.schema === 'number' && o.schema > SCHEMA;
    r.error('schema', newer ? `${o.schema} is newer than this LORE reads (schema ${SCHEMA}): update LORE` : `must be ${SCHEMA}`);
    return null;
  }
  if (has(o, 'kind') && o.kind !== kind) r.error('kind', `must be "${kind}", since the file is ${MANIFESTS[kind]}`);
  const id = r.text(o, 'id', '', { pattern: UNIT_ID, what: SAY_ID });
  if (id !== undefined && id !== unit.id) r.error('id', `is "${id}", but the folder says ${unit.id}: they must match`);
  const version = r.text(o, 'version', '', { pattern: VERSION, what: 'a version, like 1.0.0' });
  if (version !== undefined && version !== unit.version) r.error('version', `is "${version}", but the folder says ${unit.version}: they must match`);
  const first = unit.id.split('/')[0];
  if (reserved.has(first)) r.error('id', `"${first}" is reserved: core governance or a policy owns that name, so no unit's ids may start with it`);

  const description = r.text(o, 'description', '');
  const limitations = r.text(o, 'limitations', '');
  const common = {
    schema: SCHEMA,
    id: unit.id,
    version: unit.version,
    title: r.text(o, 'title', '', { line: true })!,
    ...(description !== undefined ? { description } : {}),
    ...(limitations !== undefined ? { limitations } : {}),
  };
  const sources = r.list(o, 'sources', '', (v, w) => source(r, v, w));
  r.unique(
    sources.map((s) => s.id),
    'sources',
    'source id',
  );
  const sourceIds = new Set(sources.map((s) => s.id));
  const cited = new Set<string>();
  const requirements = r.list(o, 'requirements', '', (v, w) => requirement(r, v, w, sourceIds, cited));
  const parameters = r.list(o, 'parameters', '', (v, w) => parameter(r, v, w));
  const validators = r.list(o, 'validators', '', (v, w) => validator(r, v, w));
  for (const s of sources) if (!cited.has(s.id)) r.warn(at(s), `source "${s.id}" isn't cited by any requirement`);
  const base = { ...common, requirements, parameters, validators, sources };

  let manifest: Manifest;
  if (kind === 'professional') {
    const ext = r.text(o, 'extends', '', { pattern: REF, what: SAY_REF });
    const raise = r.list(o, 'raise', '', r.element(ITEM_ID, SAY_ITEM));
    r.unique(raise, 'raise', 'id');
    const deliverables = r.list(o, 'deliverables', '', (v, w) => {
      const before = r.errors();
      const d = r.fields(v, w, ['id', 'text'], []);
      if (!d) return undefined;
      const read = { id: r.text(d, 'id', w, { pattern: ITEM_ID, what: SAY_ITEM })!, text: r.text(d, 'text', w)! };
      return r.errors() === before ? read : undefined;
    });
    const reviews = r.list(o, 'reviews', '', (v, w) => {
      const before = r.errors();
      const d = r.fields(v, w, ['id', 'text', 'by'], []);
      if (!d) return undefined;
      const read = { id: r.text(d, 'id', w, { pattern: ITEM_ID, what: SAY_ITEM })!, text: r.text(d, 'text', w)!, by: r.oneOf(d, 'by', w, REVIEWERS)! };
      return r.errors() === before ? read : undefined;
    });
    const capabilities = r.list(o, 'capabilities', '', r.element(SLUG, SAY_SLUG));
    r.unique(capabilities, 'capabilities', 'capability');
    manifest = { kind, ...base, ...(ext !== undefined ? { extends: ext } : {}), raise, deliverables, reviews, capabilities };
  } else {
    const signals = r.list(o, 'signals', '', (v, w) => signal(r, v, w));
    const staff = r.list(o, 'staff', '', (v, w) => staffMember(r, v, w));
    r.unique(
      staff.map((s) => s.role),
      'staff',
      'role',
    );
    const roles = new Set(staff.map((s) => s.role));
    const reviews = r.list(o, 'reviews', '', (v, w) => {
      const before = r.errors();
      const d = r.fields(v, w, ['of', 'by'], []);
      if (!d) return undefined;
      const of = r.text(d, 'of', w, { pattern: SLUG, what: SAY_SLUG });
      const by = r.text(d, 'by', w, { pattern: SLUG, what: SAY_SLUG });
      for (const [key, role] of [['of', of], ['by', by]] as const) {
        if (role !== undefined && !roles.has(role)) r.error(field(w, key), `"${role}" isn't a role in staff`);
      }
      if (of !== undefined && of === by) r.error(w, `${of} can't review its own work`);
      return r.errors() === before ? { of: of!, by: by! } : undefined;
    });
    r.unique(
      reviews.map((v) => `${v.by} reviews ${v.of}`),
      'reviews',
      'review',
    );
    const requires = r.list(o, 'requires', '', r.element(REF, SAY_REF));
    r.unique(requires, 'requires', 'profile');
    for (const ref of requires) if (ref.split('@')[0] === unit.id) r.error('requires', `${ref} is this profile`);
    const conflicts = r.list(o, 'conflicts', '', (v, w) => conflict(r, v, w));
    manifest = { kind, ...base, signals, staff, reviews, requires, conflicts };
  }

  // Core always wins (LORE.md §1), so nothing is in conflict with it: a declared conflict would ask the owner to settle it.
  const declared = [...manifest.requirements.flatMap((q) => q.conflicts), ...(manifest.kind === 'profile' ? manifest.conflicts : [])];
  for (const c of declared) {
    const first = c.with.split(/[/:]/)[0];
    if (reserved.has(first)) r.error(field(at(c), 'with'), `"${c.with}" is core governance or a policy: a unit can't declare a conflict with it, since core always wins (LORE.md §1)`);
  }

  // One id space per unit.
  const seen = new Map<string, string>();
  for (const { id: itemId, item } of itemsOf(manifest)) {
    const first = seen.get(itemId);
    if (first !== undefined) r.error(at(item), `${itemId} is already used at ${first}: ids inside a unit are unique`);
    else seen.set(itemId, at(item));
  }
  return r.errors() === 0 ? manifest : null;
}

function signal(r: Reader, value: unknown, where: string): Signal | undefined {
  const before = r.errors();
  const o = r.fields(value, where, [], ['file', 'manifest', 'dependency']);
  if (!o) return undefined;
  const file = r.text(o, 'file', where);
  const manifest = r.text(o, 'manifest', where);
  const dependency = r.text(o, 'dependency', where);
  const shape = has(o, 'file') ? !has(o, 'manifest') && !has(o, 'dependency') : has(o, 'manifest') && has(o, 'dependency');
  if (!shape) r.error(where, 'must be { "file": <glob> } or { "manifest": <file>, "dependency": <name> }');
  for (const [key, v] of [['file', file], ['manifest', manifest]] as const) {
    if (v !== undefined && !repoPath(v)) r.error(field(where, key), `"${v}" ${INSIDE}`);
  }
  if (manifest !== undefined && !manifest.endsWith('.json')) {
    r.warn(
      field(where, 'manifest'),
      `LORE reads dependencies from JSON manifests only (the dependency lists of a package.json or composer.json), so this signal never matches: use { "file": "${manifest}" } instead`,
    );
  }
  if (r.errors() !== before) return undefined;
  return file !== undefined ? { file } : { manifest: manifest!, dependency: dependency! };
}

function staffMember(r: Reader, value: unknown, where: string): Staff | undefined {
  const before = r.errors();
  const o = r.fields(value, where, ['role', 'professional', 'scope'], []);
  if (!o) return undefined;
  const role = r.text(o, 'role', where, { pattern: SLUG, what: SAY_SLUG });
  const professional = r.text(o, 'professional', where, { pattern: REF, what: SAY_REF });
  const w = field(where, 'scope');
  const scope = has(o, 'scope') ? r.fields(o.scope, w, [], ['paths', 'kinds']) : null;
  let paths: string[] = [];
  let kinds: string[] = [];
  if (scope) {
    if (!has(scope, 'paths') && !has(scope, 'kinds')) r.error(w, 'needs paths, kinds, or both: the work this role covers');
    if (has(scope, 'paths')) {
      const pw = field(w, 'paths');
      const listed = typeof scope.paths === 'string' ? [scope.paths] : scope.paths;
      if (!Array.isArray(listed) || listed.length === 0) r.error(pw, 'must be a glob, param:<id>, or a list of them');
      else {
        listed.forEach((p, i) => {
          const pi = typeof scope.paths === 'string' ? pw : field(pw, i);
          if (!anyText(p)) return r.error(pi, 'must be a non-empty string');
          const text = p as string;
          if (text.startsWith('param:')) {
            if (!ITEM_ID.test(text.slice(6))) r.error(pi, `"${text}" must name a parameter: param:<unit id>:<name>`);
          } else if (!repoPath(text)) r.error(pi, `"${text}" must be a glob relative to the repository, with forward slashes`);
          paths.push(text);
        });
      }
    }
    kinds = r.list(scope, 'kinds', w, r.element(SLUG, SAY_SLUG));
    r.unique(kinds, field(w, 'kinds'), 'kind');
    r.unique(paths, field(w, 'paths'), 'path');
  }
  return r.errors() === before ? { role: role!, professional: professional!, scope: { paths, kinds } } : undefined;
}
