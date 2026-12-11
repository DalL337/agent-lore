// Profiles and professionals, schema 1 (docs/plans/profile-system.md): find
// them on disk, digest them, and check each one, including the rules that
// keep a specialization from loosening what it extends. Nothing here runs
// code from a unit, writes a file, or reaches the network.
//
// A unit is one version of a professional (staff with a discipline's
// standards) or a profile (the PMP that hires them): a folder named for the
// version, under folders named for the path-shaped id, holding a JSON
// manifest and a markdown document for people that cites the manifest's ids
// instead of restating them.
//
//   <root>/qa/1.0.0/professional.json + ROLE.md
//   <root>/qa/playtest/1.0.0/professional.json + ROLE.md
//   <root>/game/1.0.0/profile.json + PROFILE.md
//
// There are two roots: LORE's catalog (suite/catalog/ in the package) and the
// project's lore/profiles/. When both hold a version, the project's copy is
// the one used.
//
// Every item in a unit (requirements, deliverables, reviews, parameters,
// validators) has an id `<unit id>:<slug>`, so an id always says which unit
// it came from. A specialization (`extends`, an exact version) inherits its
// base's items unchanged. It can add its own items, raise an inherited
// `should` to `must` (`raise`), and narrow an inherited parameter by
// declaring it again with tighter bounds. It can't remove, reword or lower an
// inherited item: the schema has no field for that, and an id that belongs
// to a base is refused anywhere but `raise` and `parameters`.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { git, mainWorktree, policyName } from '../config.ts';
import { digestFiles, duplicateKeys, normalizeText } from './digest.ts';
import {
  at,
  BUILTINS,
  byUnit,
  checkManifest,
  DOCS,
  field,
  has,
  INSIDE,
  ITEM_ID,
  itemsOf,
  MANIFESTS,
  ok,
  order,
  PATH_ARGS,
  quote,
  repoPath,
  RESERVED,
  SAY_SLUG,
  SLUG,
  valueProblem,
  VERSION,
  compareVersions,
  type ItemKind,
  type Manifest,
  type Origin,
  type Parameter,
  type Professional,
  type Requirement,
  type Unit,
  type UnitKind,
  type UnitSet,
} from './schema.ts';

// ── Finding units on disk ───────────────────────────────────────────

const MAX_FILE = 256 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Characters a reviewer can't see that change what a reader, or an agent,
 * takes from the text: every default-ignorable code point. That covers
 * direction overrides and isolates, zero-width marks, the soft hyphen,
 * invisible operators, fillers, and the two known ways to smuggle text to
 * a model past a reader: Unicode tag characters (invisible ASCII) and runs
 * of variation selectors (a byte each). Emoji keep two of them: a joiner
 * between pictographs, and one presentation selector straight after a
 * character that has both a text and an emoji form. And control characters
 * other than tab and newline: printed to a terminal, an escape sequence or a
 * carriage return can rewrite what's on the screen, such as the line the
 * owner reads before approving.
 */
const HIDDEN = /(?<!\p{Emoji})[\uFE0E\uFE0F]|(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D|\u200D(?!\p{Extended_Pictographic})|(?![\u200D\uFE0E\uFE0F])\p{Default_Ignorable_Code_Point}|[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/u;

const HIDDEN_ALL = new RegExp(HIDDEN.source, 'gu');

/**
 * Text from the repository as it can be printed, such as a file's name:
 * each hidden or control character written out as its code point, so it
 * can't hide text or rewrite what's on the terminal.
 */
export function shown(text: string): string {
  return text.replace(HIDDEN_ALL, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`);
}

/** The first hidden character in a text: its code point (`U+202E`) and where it is. */
export function hiddenCode(text: string): { code: string; index: number } | null {
  const found = HIDDEN.exec(text);
  if (!found) return null;
  return { code: `U+${found[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`, index: found.index };
}

/**
 * The first key or string in a parsed manifest holding a hidden character.
 * JSON can write one as an escape, which the file's own text doesn't show,
 * so the parsed values are checked as well as the file.
 */
export function hiddenInValue(value: unknown, where: string): { at: string; code: string } | null {
  if (typeof value === 'string') {
    const found = hiddenCode(value);
    return found ? { at: where, code: found.code } : null;
  }
  const entries: [string | number, unknown][] = Array.isArray(value) ? value.map((v, i) => [i, v]) : value !== null && typeof value === 'object' ? Object.entries(value) : [];
  for (const [key, v] of entries) {
    const inKey = typeof key === 'string' ? hiddenCode(key) : null;
    const found = inKey ? { at: field(where, key), code: inKey.code } : hiddenInValue(v, field(where, key));
    if (found) return found;
  }
  return null;
}

export const HIDDEN_HARM = 'it could hide text from the reviewer who approves this unit';
/**
 * Files an operating system writes into folders on its own (macOS Finder,
 * Windows Explorer), in lower case: skipped, never read or hashed. Any
 * other hidden file is refused.
 */
const SYSTEM_FILES = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);

/** Units with no single manifest, so their kind is only a guess: it can't clash with another version's. */
const unsettled = new WeakSet<Unit>();

function readUnit(dir: string, id: string, version: string, origin: Origin, where: string, reserved: Set<string>): Unit {
  const unit: Unit = { kind: 'professional', id, version, ref: `${id}@${version}`, origin, dir, where, digest: '', manifest: null, doc: null, issues: [] };
  const error = (file: string, message: string) => unit.issues.push({ level: 'error', at: file || undefined, message });
  const files: { name: string; text: string }[] = [];
  const names: string[] = [];
  const hiddenIn = new Set<string>();
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => order(a.name, b.name))) {
    if (SYSTEM_FILES.has(entry.name.toLowerCase())) continue;
    if (entry.name.startsWith('.')) {
      error(entry.name, 'hidden, inside a unit: LORE would neither read it nor hash it, so it could hold text nobody approved. Move it out of the unit');
      continue;
    }
    if (!entry.isFile()) {
      error(entry.name, entry.isDirectory() ? 'a folder inside a unit: a unit holds its manifest and its document, nothing more' : 'not a plain file (a link?): LORE reads only plain files in a unit');
      continue;
    }
    names.push(entry.name);
    const full = path.join(dir, entry.name);
    if (statSync(full).size > MAX_FILE) {
      error(entry.name, `larger than ${MAX_FILE / 1024} KiB: too big to be a manifest or a role document`);
      continue;
    }
    let text: string;
    try {
      text = utf8.decode(readFileSync(full));
    } catch {
      error(entry.name, 'not UTF-8 text');
      continue;
    }
    files.push({ name: entry.name, text });
    const normal = normalizeText(text);
    const hidden = hiddenCode(normal);
    if (hidden) {
      hiddenIn.add(entry.name);
      error(entry.name, `holds a character nobody can see (${hidden.code} on line ${normal.slice(0, hidden.index).split('\n').length}): ${HIDDEN_HARM}`);
    }
  }
  unit.digest = digestFiles(files);

  const kinds = (['professional', 'profile'] as const).filter((k) => names.includes(MANIFESTS[k]));
  if (kinds.length !== 1) {
    unsettled.add(unit);
    if (!kinds.length && names.includes(DOCS.profile) && !names.includes(DOCS.professional)) unit.kind = 'profile';
    error(kinds.length ? MANIFESTS.profile : '', kinds.length ? 'both professional.json and profile.json: a unit is one or the other' : 'no professional.json or profile.json');
    return unit;
  }
  const kind = kinds[0];
  unit.kind = kind;
  for (const name of names) {
    if (name !== MANIFESTS[kind] && name !== DOCS[kind]) error(name, `not part of a ${kind}: a unit holds ${MANIFESTS[kind]} and ${DOCS[kind]}, nothing more`);
  }
  const doc = files.find((f) => f.name === DOCS[kind]);
  if (doc) unit.doc = normalizeText(doc.text);
  else error(DOCS[kind], `missing: every ${kind} has a document for people, which explains the discipline and cites the manifest's ids`);

  const file = files.find((f) => f.name === MANIFESTS[kind]);
  if (!file) return unit; // unreadable: said above
  const text = normalizeText(file.text);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    error(MANIFESTS[kind], `not valid JSON: ${(err as Error).message}`);
    return unit;
  }
  const twice = duplicateKeys(text);
  for (const key of twice) error(MANIFESTS[kind], `"${key}" appears twice in one object: JSON keeps only the last, so a reader could approve a value LORE never sees`);
  // Already said for the file when it shows; otherwise it was written as an escape.
  const escaped = hiddenIn.has(MANIFESTS[kind]) ? null : hiddenInValue(raw, '');
  if (escaped) error(escaped.at, `holds a character nobody can see (${escaped.code}, written as an escape): ${HIDDEN_HARM}`);
  const manifest = checkManifest(raw, unit, reserved);
  unit.manifest = twice.length || escaped || hiddenIn.has(MANIFESTS[kind]) ? null : manifest;
  return unit;
}

/** Every unit under a root (catalog or lore/profiles/), and what there LORE ignores. */
function walkRoot(root: string, origin: Origin, label: string, reserved: Set<string>, set: { units: Unit[]; problems: UnitSet['problems'] }) {
  const ignored = (rel: string, message: string) => set.problems.push({ level: 'warning', where: `${label}/${rel}`, message });
  const visit = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => order(a.name, b.name))) {
      if (entry.name.startsWith('.')) continue;
      const rel = [...segments, entry.name].join('/');
      if (entry.isSymbolicLink()) ignored(rel, 'a link: LORE ignores links among profiles, so it never reads outside this folder');
      else if (entry.isDirectory()) {
        if (VERSION.test(entry.name)) {
          if (segments.length) set.units.push(readUnit(path.join(dir, entry.name), segments.join('/'), entry.name, origin, `${label}/${rel}`, reserved));
          else ignored(`${rel}/`, 'a version folder with no id folder above it, so LORE ignores it: a unit lives in <id>/<version>/');
        } else if (SLUG.test(entry.name)) visit(path.join(dir, entry.name), [...segments, entry.name]);
        else ignored(`${rel}/`, `"${entry.name}" is neither ${SAY_SLUG} nor a version like 1.0.0, so LORE ignores it`);
      } else if (entry.name === MANIFESTS.professional || entry.name === MANIFESTS.profile) {
        ignored(rel, 'outside a version folder, so LORE ignores it: a unit lives in <id>/<version>/');
      }
    }
  };
  visit(root, []);
}

// ── Checking units against each other ───────────────────────────────

interface Inherited {
  kind: ItemKind;
  /** The unit whose declaration is in force (a narrowed parameter's narrower). */
  from: string;
  level?: Requirement['level'];
  parameter?: Parameter;
}

/** The professionals a professional extends, nearest first, or why the chain breaks. */
function chainOf(unit: Unit, find: UnitSet['find']): { chain: Unit[]; problem: string | null } {
  const chain: Unit[] = [];
  const seen = new Set([unit.ref]);
  let from = unit;
  let ref = (unit.manifest as Professional).extends;
  while (ref) {
    const via = from === unit ? '' : `, which ${from.ref} extends,`;
    if (seen.has(ref)) return { chain, problem: `${ref}${via} extends back into its own chain: a unit can't specialize itself` };
    seen.add(ref);
    const base = find(ref);
    if (!base) return { chain, problem: `${ref}${via} isn't in lore/profiles/ or LORE's catalog` };
    if (base.kind !== 'professional') return { chain, problem: `${ref}${via} is a profile: a professional extends a professional` };
    if (base.id === unit.id) return { chain, problem: `${ref}${via} is another version of ${unit.id}: a unit doesn't extend itself; its next version replaces it` };
    if (!base.manifest) return { chain, problem: `${ref}${via} has errors of its own: \`lore profile validate ${ref}\`` };
    chain.push(base);
    from = base;
    ref = (base.manifest as Professional).extends;
  }
  for (const base of chain) {
    if (!ok(base)) return { chain, problem: `${base.ref}${base === chain[0] ? '' : `, which ${unit.ref} inherits from,`} has errors of its own: \`lore profile validate ${base.ref}\`` };
  }
  return { chain, problem: null };
}

/** What a chain hands down, root first: items, raised levels, narrowed parameters. */
function inheritance(chain: Unit[]): Map<string, Inherited> {
  const items = new Map<string, Inherited>();
  for (const base of [...chain].reverse()) {
    const m = base.manifest as Professional;
    for (const { id, kind, item } of itemsOf(m)) {
      if (kind === 'requirement') items.set(id, { kind, from: base.ref, level: (item as Requirement).level });
      else if (kind === 'parameter') {
        const before = items.get(id)?.parameter;
        items.set(id, { kind, from: base.ref, parameter: before ? narrowed(item as Parameter, before) : (item as Parameter) });
      }
      else items.set(id, { kind, from: base.ref });
    }
    for (const id of m.raise) {
      const inherited = items.get(id);
      if (inherited?.kind === 'requirement') inherited.level = 'must';
    }
  }
  return items;
}

/**
 * A narrowed parameter as it stands: what the narrower states, and the
 * inherited bounds it left out. A later specialization is checked against
 * this, so a bound once set can't fall out of the chain.
 */
export function narrowed(own: Parameter, base: Parameter): Parameter {
  return { ...base, ...own }; // a parsed parameter holds only the keys its author wrote
}

/** Why redeclaring an inherited parameter loosens it, or null when it only narrows. */
function wideningOf(own: Parameter, base: Parameter): string | null {
  if (own.type !== base.type) return `changes its type from ${base.type} to ${own.type}`;
  if (has(own, 'text') && own.text !== base.text) return 'changes its text, which only the unit that declares a parameter words';
  if (own.min !== undefined && base.min !== undefined && own.min < base.min) return `lowers its minimum from ${base.min} to ${own.min}`;
  if (own.max !== undefined && base.max !== undefined && own.max > base.max) return `raises its maximum from ${base.max} to ${own.max}`;
  const extra = (own.values ?? []).filter((v) => !(base.values ?? []).includes(v));
  if (extra.length) return `adds ${quote(extra)} to its values`;
  const bounds = { type: own.type, min: own.min ?? base.min, max: own.max ?? base.max, values: own.values ?? base.values };
  if (bounds.min !== undefined && bounds.max !== undefined && bounds.min > bounds.max) {
    return `leaves no value it can take: its minimum, ${bounds.min}, is above its maximum, ${bounds.max}`;
  }
  const fallback = has(own, 'default') ? own.default : base.default;
  if (fallback !== undefined) {
    const problem = valueProblem(bounds, fallback);
    if (problem) return `leaves a default that no longer fits: ${problem}`;
  }
  return null;
}

interface ParameterUse {
  ref: string;
  at: string;
  /** The type the use needs, and how to say so; null when any type will do. */
  need: { type: Parameter['type']; says: string } | null;
  /** The value names a file, so it must stay inside the repository. */
  names?: boolean;
}

/** param:<id> references in a manifest: builtin args, validator inputs, staff scopes. */
function parameterRefs(m: Manifest): ParameterUse[] {
  const out: ParameterUse[] = [];
  for (const req of m.requirements) {
    const builtin = req.check.slice('builtin:'.length);
    for (const [key, v] of Object.entries(req.args ?? {})) {
      if (!v.startsWith('param:')) continue;
      const type = BUILTINS[builtin][key];
      out.push({ ref: v.slice(6), at: field(field(at(req), 'args'), key), need: { type, says: `builtin:${builtin} takes ${an(type)} as its ${key}` }, names: PATH_ARGS.has(key) });
    }
  }
  for (const val of m.validators) for (const v of val.inputs) if (v.startsWith('param:')) out.push({ ref: v.slice(6), at: field(at(val), 'inputs'), need: null });
  if (m.kind === 'profile') {
    for (const s of m.staff) {
      for (const v of s.scope.paths) if (v.startsWith('param:')) out.push({ ref: v.slice(6), at: field(field(at(s), 'scope'), 'paths'), need: { type: 'glob', says: "a scope's paths need a glob" } });
    }
  }
  return out;
}

const an = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;

/** Each param:<id> use names a parameter in `params`, of the type the use needs. */
function checkParameterUses(unit: Unit, m: Manifest, params: Map<string, Parameter>, missing: string, error: (unit: Unit, where: string, message: string) => void) {
  for (const use of parameterRefs(m)) {
    const p = params.get(use.ref);
    if (!p) error(unit, use.at, `param:${use.ref} isn't a parameter ${missing}`);
    else if (use.need && p.type !== use.need.type) error(unit, use.at, `param:${use.ref} is ${an(p.type)} parameter; ${use.need.says}`);
    // A glob's own values are checked where it's declared; a string becomes a path only here.
    else if (use.names && typeof p.default === 'string' && !repoPath(p.default)) {
      error(unit, use.at, `param:${use.ref} defaults to "${p.default}", which names a file here, so it ${INSIDE}`);
    }
  }
}

/** An item id in a document, alone or after validator: or param:, as the manifest writes them. */
const CITATION = /(?<![a-z0-9/:-])(?:(?:validator|param):)?(([a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)*):[a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?![a-z0-9-])/g;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The document cites ids, never ones that don't exist, and doesn't restate what the manifest says. */
function checkDoc(unit: Unit, units: Set<string>, known: Set<string>) {
  if (unit.doc === null || !unit.manifest) return;
  const doc = DOCS[unit.kind];
  const flagged = new Set<string>();
  for (const [, id, owner] of unit.doc.matchAll(CITATION)) {
    if (units.has(owner) && !known.has(id) && !flagged.has(id)) {
      flagged.add(id);
      unit.issues.push({ level: 'warning', at: doc, message: `cites ${id}, which ${unit.ref} doesn't have` });
    }
  }
  const prose = squash(unit.doc);
  for (const req of unit.manifest.requirements) {
    if (req.text.length >= 40 && prose.includes(squash(req.text))) {
      unit.issues.push({ level: 'warning', at: doc, message: `repeats ${req.id}'s text: cite the id instead, so the two can't drift apart` });
    }
  }
}

function linkUnits(set: UnitSet) {
  const { units, find } = set;
  const error = (unit: Unit, where: string, message: string) => unit.issues.push({ level: 'error', at: where || undefined, message });

  const kinds = new Map<string, Set<UnitKind>>();
  const settled = units.filter((u) => !unsettled.has(u));
  for (const u of settled) kinds.set(u.id, (kinds.get(u.id) ?? new Set()).add(u.kind));
  for (const u of settled) if (kinds.get(u.id)!.size > 1) error(u, 'kind', `${u.id} is a professional in some versions and a profile in others: an id names one kind of unit`);

  // What each professional knows: its own ids and the ones it inherits.
  const known = new Map<Unit, { units: Set<string>; ids: Set<string> }>();
  const linked = new Set<Unit>();
  const linkProfessional = (unit: Unit) => {
    if (linked.has(unit) || !unit.manifest || unit.manifest.kind !== 'professional') return;
    linked.add(unit);
    const m = unit.manifest;
    const base = m.extends ? find(m.extends) : undefined;
    if (base) linkProfessional(base); // bases first, so their errors are known
    const { chain, problem } = chainOf(unit, find);
    if (problem) error(unit, 'extends', problem);
    const inherited = problem ? new Map<string, Inherited>() : inheritance(chain);
    const ancestors = new Set(chain.map((c) => c.id));

    for (const { id, kind, item } of itemsOf(m)) {
      const owner = ITEM_ID.exec(id)![1];
      if (owner === unit.id) continue;
      const from = inherited.get(id);
      if (kind === 'parameter' && from?.kind === 'parameter') {
        const widening = wideningOf(item as Parameter, from.parameter!);
        if (widening) error(unit, at(item), `${id} is inherited from ${from.from}, and this ${widening}: a specialization can only narrow a parameter`);
      } else if (from) {
        error(unit, at(item), `${id} is inherited from ${from.from}: a specialization takes it unchanged. It can raise a should to a must (raise) or add ${unit.id}: items, never reword, lower or replace an inherited one`);
      } else if (ancestors.has(owner)) {
        error(unit, at(item), `${id} isn't an item of ${owner}: ${unit.id} declares its own items as ${unit.id}:<name>`);
      } else error(unit, at(item), `${id} belongs to ${owner}, not ${unit.id}: ids inside a unit start with its own id (${unit.id}:<name>)`);
    }
    for (const id of m.raise) {
      const from = inherited.get(id);
      if (from?.kind !== 'requirement') error(unit, 'raise', `${id} isn't a requirement ${unit.ref} inherits${problem ? ' (its chain is broken)' : ''}: raise names an inherited should to make it a must`);
      else if (from.level === 'must') unit.issues.push({ level: 'warning', at: 'raise', message: `${id} is already a must` });
    }

    const ids = new Set([...itemsOf(m).map((i) => i.id), ...inherited.keys()]);
    const params = new Map<string, Parameter>();
    for (const [id, from] of inherited) if (from.parameter) params.set(id, from.parameter);
    for (const p of m.parameters) params.set(p.id, p);
    for (const req of m.requirements) {
      if (!req.check.startsWith('validator:')) continue;
      const target = req.check.slice('validator:'.length);
      const declared = m.validators.some((v) => v.id === target) || inherited.get(target)?.kind === 'validator';
      if (!declared) error(unit, field(at(req), 'check'), `${target} isn't a validator ${unit.ref} declares or inherits`);
    }
    checkParameterUses(unit, m, params, `${unit.ref} declares or inherits`, error);
    const unitIds = new Set([unit.id, ...ancestors]);
    known.set(unit, { units: unitIds, ids });
    checkDoc(unit, unitIds, ids);
  };
  for (const u of units) linkProfessional(u);

  // Profiles, each after the ones it requires, so their errors are known.
  const linkedProfiles = new Set<Unit>();
  const linkProfile = (unit: Unit) => {
    if (linkedProfiles.has(unit) || !unit.manifest || unit.manifest.kind !== 'profile') return;
    linkedProfiles.add(unit);
    const m = unit.manifest;
    for (const ref of m.requires) {
      const required = find(ref);
      if (required) linkProfile(required);
    }
    for (const { id, item } of itemsOf(m)) {
      const owner = ITEM_ID.exec(id)![1];
      if (owner !== unit.id) error(unit, at(item), `${id} belongs to ${owner}, not ${unit.id}: ids inside a unit start with its own id (${unit.id}:<name>)`);
    }
    const unitIds = new Set([unit.id]);
    const ids = new Set(itemsOf(m).map((i) => i.id));
    for (const s of m.staff) {
      const hired = find(s.professional);
      const where = field(at(s), 'professional');
      if (!hired) error(unit, where, `${s.professional} isn't in lore/profiles/ or LORE's catalog`);
      else if (hired.kind !== 'professional') error(unit, where, `${s.professional} is a profile: staff are professionals`);
      else if (!ok(hired)) error(unit, where, `${s.professional} has errors of its own: \`lore profile validate ${s.professional}\``);
      const theirs = hired && known.get(hired);
      if (theirs) {
        theirs.units.forEach((u) => unitIds.add(u));
        theirs.ids.forEach((i) => ids.add(i));
      }
    }
    const loop = requiresLoop(unit, find);
    if (loop) error(unit, 'requires', `${loop.join(' → ')} comes back to itself: profiles can't require each other in a circle`);
    for (const ref of m.requires) {
      const required = find(ref);
      if (!required) error(unit, 'requires', `${ref} isn't in lore/profiles/ or LORE's catalog`);
      else if (required.kind !== 'profile') error(unit, 'requires', `${ref} is a professional: a profile requires profiles (it hires professionals in staff)`);
      else if (!loop?.includes(ref) && !ok(required)) error(unit, 'requires', `${ref} has errors of its own: \`lore profile validate ${ref}\``);
    }
    checkParameterUses(unit, m, new Map(m.parameters.map((p) => [p.id, p])), `of ${unit.ref}`, error);
    for (const req of m.requirements) {
      if (!req.check.startsWith('validator:')) continue;
      const target = req.check.slice('validator:'.length);
      if (!m.validators.some((v) => v.id === target)) error(unit, field(at(req), 'check'), `${target} isn't a validator ${unit.ref} declares`);
    }
    checkDoc(unit, unitIds, ids);
  };
  for (const u of units) linkProfile(u);
}

/** A path of requires from a profile back to itself (its refs, start first), or null. */
function requiresLoop(start: Unit, find: UnitSet['find']): string[] | null {
  const seen = new Set<string>();
  const trail: string[] = [];
  const visit = (unit: Unit): boolean => {
    if (unit.manifest?.kind !== 'profile') return false;
    for (const ref of unit.manifest.requires) {
      if (ref === start.ref) {
        trail.push(ref);
        return true;
      }
      if (seen.has(ref)) continue;
      seen.add(ref);
      const next = find(ref);
      if (!next) continue;
      trail.push(ref);
      if (visit(next)) return true;
      trail.pop();
    }
    return false;
  };
  return visit(start) ? [start.ref, ...trail] : null;
}

// ── Loading ─────────────────────────────────────────────────────────

export interface LoadOptions {
  /** LORE's catalog: suite/catalog/ in the package. */
  catalogDir?: string | null;
  /** The project's units: lore/profiles/. */
  projectDir?: string | null;
  /** How the roots are shown (default: their absolute paths). */
  labels?: { catalog?: string; project?: string };
  /** Names no unit id may start with, beyond core and lore: the policies' names. */
  reserved?: Iterable<string>;
  /**
   * The names of the policies in the project's lore/policies/. The
   * project's own units can't use one. A catalog unit that does is set
   * aside, because in this project its ids would read as the policy's, and
   * only the owner can rename the policy.
   */
  projectPolicies?: Iterable<string>;
}

const slash = (p: string) => p.split(path.sep).join('/');

/** The units a unit names: what a professional extends; whom a profile hires, and the profiles it requires. */
function referencesOf(u: Unit): string[] {
  const m = u.manifest;
  if (!m) return [];
  return m.kind === 'professional' ? (m.extends ? [m.extends] : []) : [...m.staff.map((s) => s.professional), ...m.requires];
}

/** Read and check every unit under the two roots. Reading the same files always gives the same result. */
export function loadUnits(options: LoadOptions): UnitSet {
  const reserved = new Set([...RESERVED, ...(options.reserved ?? [])]);
  const ownPolicies = new Set([...(options.projectPolicies ?? [])].filter((name) => !reserved.has(name)));
  const units: Unit[] = [];
  const problems: UnitSet['problems'] = [];
  const roots = [
    ['project', options.projectDir, options.labels?.project],
    ['catalog', options.catalogDir, options.labels?.catalog],
  ] as const;
  for (const [origin, dir, label] of roots) {
    if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) continue;
    const shown = label ?? slash(path.resolve(dir));
    if (origin === 'project') {
      walkRoot(dir, origin, shown, new Set([...reserved, ...ownPolicies]), { units, problems });
      continue;
    }
    const found: Unit[] = [];
    walkRoot(dir, origin, shown, reserved, { units: found, problems });
    // Each id set aside, with the policy that sets it aside.
    const setAside = new Map<string, string>();
    let kept: Unit[] = [];
    for (const u of found) {
      const first = u.id.split('/')[0];
      if (!ownPolicies.has(first)) kept.push(u);
      else if (!setAside.has(u.id)) {
        setAside.set(u.id, first);
        problems.push({
          level: 'warning',
          where: `${shown}/${u.id}/`,
          message: `this project has its own policy named ${first}, so here ${u.id}'s ids would read as that policy's: LORE leaves it out. Rename the policy to hire ${u.id}`,
        });
      }
    }
    // A catalog unit that hires, extends or requires one set aside can't be used here either, and the project can't supply it under that name.
    for (let changed = true; changed; ) {
      changed = false;
      const next: Unit[] = [];
      for (const u of kept) {
        const needs = referencesOf(u).find((ref) => setAside.has(ref.split('@')[0]));
        if (!needs) {
          next.push(u);
          continue;
        }
        const policy = setAside.get(needs.split('@')[0])!;
        if (!setAside.has(u.id)) setAside.set(u.id, policy);
        changed = true;
        problems.push({
          level: 'warning',
          where: `${shown}/${u.id}/${u.version}/`,
          message: `${u.ref} needs ${needs}, which this project's own policy named ${policy} sets aside: LORE leaves it out too. Rename the policy to hire ${u.ref}`,
        });
      }
      kept = next;
    }
    units.push(...kept);
  }
  units.sort(byUnit);
  const byRef = new Map<string, Unit>();
  for (const u of units) if (!byRef.has(u.ref) || u.origin === 'project') byRef.set(u.ref, u);
  const set: UnitSet = { units, problems, find: (ref) => byRef.get(ref) };
  linkUnits(set);
  return set;
}

/** The professionals a professional extends, nearest first, as far as they can be found. */
export function ancestry(unit: Unit, set: Pick<UnitSet, 'find'>): Unit[] {
  const out: Unit[] = [];
  const seen = new Set([unit.ref]);
  let ref = unit.manifest?.kind === 'professional' ? unit.manifest.extends : undefined;
  while (ref && !seen.has(ref)) {
    seen.add(ref);
    const base = set.find(ref);
    if (base?.manifest?.kind !== 'professional') break;
    out.push(base);
    ref = base.manifest.extends;
  }
  return out;
}

/** A unit by id@version, or by id alone (its latest version): the project's copy first. */
export function lookup(set: UnitSet, query: string): Unit | undefined {
  if (query.includes('@')) return set.find(query);
  const versions = set.units.filter((u) => u.id === query).sort((a, b) => compareVersions(b.version, a.version));
  return versions.length ? set.find(versions[0].ref) : undefined;
}

/** Policy names (and reserved scopes) in a policies folder: no unit id may start with one. */
export function policyNames(dir: string): string[] {
  const out: string[] = [];
  for (const sub of [dir, path.join(dir, 'reserved')]) {
    if (!existsSync(sub) || !statSync(sub).isDirectory()) continue;
    for (const f of readdirSync(sub)) if (f.endsWith('.md')) out.push(policyName(f));
  }
  return out;
}

export interface RepoUnits extends UnitSet {
  /** The checkout whose lore/profiles/ was read. */
  root: string;
  projectDir: string;
  labels: { catalog: string; project: string };
  /** Core's names and every policy's, the project's own included: nothing in the project's configuration may name them. */
  reserved: string[];
}

/**
 * What a repository sees: LORE's catalog, and lore/profiles/ in this
 * checkout when it has one (a shared lore/ on its branch), else in the main
 * checkout, where a private lore/ lives.
 */
export function loadRepoUnits(options: { repo: string; catalogDir: string; suiteDir?: string }): RepoUnits {
  const start = path.resolve(options.repo);
  if (!existsSync(start) || !statSync(start).isDirectory()) throw new Error(`not a directory: ${start}`);
  const top = git(start, ['rev-parse', '--show-toplevel']);
  const here = path.resolve(top || start);
  const main = top ? mainWorktree(here) : here;
  const root = existsSync(path.join(here, 'lore', 'profiles')) ? here : main;
  const projectDir = path.join(root, 'lore', 'profiles');
  const project = root === here ? 'lore/profiles' : slash(projectDir);
  const labels = { catalog: slash(path.resolve(options.catalogDir)), project };
  const reserved = options.suiteDir ? policyNames(path.join(options.suiteDir, 'policies')) : [];
  const projectPolicies = policyNames(path.join(root, 'lore', 'policies'));
  const names = [...new Set([...RESERVED, ...reserved, ...projectPolicies])].sort(order);
  return { ...loadUnits({ catalogDir: options.catalogDir, projectDir, labels, reserved, projectPolicies }), root, projectDir, labels, reserved: names };
}
