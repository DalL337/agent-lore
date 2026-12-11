// The resolver (docs/plans/profile-system.md, slice 2): what the profiles a
// project hires add up to. It walks project.json's profiles, what they
// require and whom they staff, applies the project's pins, and returns the
// effective roles, requirements and parameters, with every conflict and the
// sources on each side of it.
//
// Its output is a function of its inputs alone: everything is walked and
// listed in id order, so the order units were read in, or lists were
// written in, never decides anything (composition semantics 6). Nothing here
// weakens a requirement: a pin chooses between versions the hired profiles
// name, and an owner's decision on a declared conflict travels with the
// requirements it settles instead of removing one.

import { emptyConfig, type Decision, type ProjectConfig, type ProjectFile } from './project.ts';
import {
  ITEM_ID,
  ok,
  order,
  SCHEMA,
  valueProblem,
  type Issue,
  type Origin,
  type Parameter,
  type Professional,
  type Profile,
  type Requirement,
  type Unit,
  type UnitKind,
  type UnitSet,
} from './schema.ts';
import { narrowed } from './units.ts';

/** One unit naming another. */
export interface Reference {
  /** The unit as named: id@version. */
  ref: string;
  /** Who names it: project.json, or a unit (id@version). */
  by: string;
  how: 'hired' | 'requires' | 'staff' | 'extends';
  /** For staff: the role it fills. */
  role?: string;
}

/** A requirement as a role or profile carries it. */
export interface Carried {
  id: string;
  /** The unit that declares it. */
  from: string;
  level: Requirement['level'];
  /** The specialization that raised it from should, when one did. */
  raisedBy?: string;
}

/** The owner's decision on a conflict, as it travels with a requirement. */
export type Ruling = Omit<Decision, 'settles'>;

export interface EffectiveRequirement {
  id: string;
  from: string;
  text: string;
  check: string;
  basis: Requirement['basis'];
  sources: string[];
  waivable: boolean;
  /** A builtin check's arguments, param:<id> replaced by the parameter's value once it has one. */
  args?: Record<string, string>;
  decisions: Ruling[];
}

export interface Role {
  /** <profile>@<version>#<role>: unique across everything hired. */
  key: string;
  role: string;
  /** The profile that staffs it. */
  profile: string;
  professional: string;
  /** The professional and what it extends, nearest first. */
  chain: string[];
  /** Globs (parameters filled in) and kinds of work. */
  scope: { paths: string[]; kinds: string[] };
  requirements: Carried[];
  deliverables: { id: string; text: string; from: string }[];
  reviews: { id: string; text: string; by: 'owner' | 'peer'; from: string }[];
  capabilities: string[];
  /** Roles of its profile that review its work. */
  reviewedBy: string[];
  /** Why work in this role can't go ahead yet: conflict ids, and unset:<parameter>. */
  blocked: string[];
}

export interface ProfileInUse {
  ref: string;
  /** How it came in: hired by project.json, or required by another profile. */
  via: Reference[];
  roles: string[];
  /** Its own requirements, which apply across its roles. */
  requirements: Carried[];
}

export interface EffectiveParameter {
  id: string;
  type: Parameter['type'];
  text?: string;
  min?: number;
  max?: number;
  values?: string[];
  default?: unknown;
  value?: unknown;
  /** Where the value comes from; null while it has none. */
  set: 'project' | 'default' | null;
  /** Why it has no value, while it hasn't. */
  needs?: string;
  /** Each unit whose declaration was intersected, and the bounds it states. */
  sources: { from: string; says: string }[];
  roles: string[];
}

export interface Conflict {
  /** version:<unit id>, parameter:<id>, or declared:<end>~<end>. */
  id: string;
  kind: 'version' | 'parameter' | 'declared';
  summary: string;
  /** Each side, and the unit it comes from. */
  sources: { from: string; says: string }[];
  /** The roles it blocks while it's open. */
  roles: string[];
  /** How it was settled (a pin, or the owner's decision); null while it's open. */
  settled: string | null;
  /** What the owner can do about it, while it's open. */
  remedy?: string;
}

export interface Resolution {
  schema: typeof SCHEMA;
  project: { where: string; digest: string };
  hired: string[];
  profiles: ProfileInUse[];
  roles: Role[];
  requirements: EffectiveRequirement[];
  parameters: EffectiveParameter[];
  conflicts: Conflict[];
  /** Every unit the resolution read, with the digest it read. */
  units: { ref: string; kind: UnitKind; origin: Origin; digest: string }[];
  /** project.json's own problems, and what can't be resolved. */
  problems: Issue[];
  /** No errors, no open conflict, and every parameter has a value. */
  clean: boolean;
}

const EMPTY: ProjectConfig = emptyConfig();
const idOf = (ref: string) => ref.slice(0, ref.indexOf('@'));
const versionOf = (ref: string) => ref.slice(ref.indexOf('@') + 1);
const pair = (a: string, b: string) => [a, b].sort(order) as [string, string];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function boundsOf(p: Parameter): string {
  const parts: string[] = [p.type];
  if (p.min !== undefined) parts.push(`min ${p.min}`);
  if (p.max !== undefined) parts.push(`max ${p.max}`);
  if (p.values) parts.push(`one of ${p.values.join(' | ')}`);
  if (p.default !== undefined) parts.push(`default ${JSON.stringify(p.default)}`);
  return parts.join(', ');
}

interface Walk {
  refs: Reference[];
  profiles: Map<string, Unit>;
  professionals: Map<string, Unit>;
  problems: Issue[];
}

/** Everything the hired profiles reach, with each pin choosing its unit's version wherever a profile names one. */
function walk(set: Pick<UnitSet, 'find'>, hired: string[], pins: Record<string, string>): Walk {
  const out: Walk = { refs: [], profiles: new Map(), professionals: new Map(), problems: [] };
  const pick = (ref: string) => (pins[idOf(ref)] ? `${idOf(ref)}@${pins[idOf(ref)]}` : ref);
  const seen = new Set<string>();
  const usable = (ref: string, kind: UnitKind, said: string): Unit | null => {
    const unit = set.find(ref);
    const problem = !unit
      ? `${ref} isn't in lore/profiles/ or LORE's catalog`
      : unit.kind !== kind
        ? kind === 'profile'
          ? `${ref} is a professional: a project hires profiles, which staff professionals. Write a profile that staffs it`
          : `${ref} is a profile, not a professional`
        : !ok(unit) || !unit.manifest
          ? `${ref} has errors of its own: \`lore profile validate ${ref}\``
          : null;
    if (problem) {
      out.problems.push({ level: 'error', at: said, message: problem });
      return null;
    }
    return unit!;
  };
  const chain = (ref: string, said: string) => {
    if (seen.has(ref)) return;
    seen.add(ref);
    const unit = usable(ref, 'professional', said);
    if (!unit) return;
    out.professionals.set(ref, unit);
    const base = (unit.manifest as Professional).extends;
    if (base) {
      out.refs.push({ ref: base, by: ref, how: 'extends' });
      chain(base, ref);
    }
  };
  const profile = (written: string, by: string, how: 'hired' | 'requires') => {
    out.refs.push({ ref: written, by, how });
    const ref = pick(written);
    if (seen.has(ref)) return;
    seen.add(ref);
    const unit = usable(ref, 'profile', how === 'hired' ? 'profiles' : by);
    if (!unit) return;
    out.profiles.set(ref, unit);
    const m = unit.manifest as Profile;
    for (const next of [...m.requires].sort(order)) profile(next, ref, 'requires');
    for (const s of [...m.staff].sort((a, b) => order(a.role, b.role))) {
      out.refs.push({ ref: s.professional, by: ref, how: 'staff', role: s.role });
      chain(pick(s.professional), ref);
    }
  };
  for (const ref of [...hired].sort(order)) profile(ref, 'project.json', 'hired');
  return out;
}

/** The roles, requirements, parameters and conflicts that `config`'s profiles add up to. */
export function resolve(set: Pick<UnitSet, 'find'>, project: ProjectFile): Resolution {
  const config = project.config ?? EMPTY;
  const problems: Issue[] = [...project.issues];
  const error = (at: string, message: string) => problems.push({ level: 'error', at, message });
  const warn = (at: string, message: string) => problems.push({ level: 'warning', at, message });

  // ── What's hired, pins applied. A pin that chooses nothing is dropped and the walk runs again.
  let pins = { ...config.pins };
  let w = walk(set, config.profiles, pins);
  const written = (refs: Reference[]) => {
    const versions = new Map<string, Set<string>>();
    for (const r of refs) versions.set(idOf(r.ref), (versions.get(idOf(r.ref)) ?? new Set()).add(versionOf(r.ref)));
    return versions;
  };
  for (let changed = true; changed; ) {
    changed = false;
    const versions = written(w.refs);
    for (const [id, version] of Object.entries(pins)) {
      const named = [...(versions.get(id) ?? [])].sort(order);
      if (named.includes(version)) continue;
      error(`pins.${id}`, named.length ? `${version} isn't a version the hired profiles name for ${id} (${named.join(', ')}): a pin chooses between those` : `nothing hired names ${id}, so there is nothing to pin`);
      delete pins[id];
      changed = true;
    }
    if (changed) w = walk(set, config.profiles, pins);
  }
  problems.push(...w.problems);
  const pick = (r: Reference) => (r.how !== 'extends' && pins[idOf(r.ref)] ? `${idOf(r.ref)}@${pins[idOf(r.ref)]}` : r.ref);
  for (const [id, version] of Object.entries(pins)) {
    const named = written(w.refs).get(id);
    if (named?.size === 1) warn(`pins.${id}`, `the hired profiles name ${id} at ${version} only: the pin has nothing to choose between`);
  }

  // ── Roles: each staff entry of each profile in use, with its professional's chain.
  const contents = new Map<string, EffectiveRequirement>();
  const keep = (q: Requirement, from: string) => {
    const key = `${q.id} ${from}`;
    if (!contents.has(key)) {
      contents.set(key, { id: q.id, from, text: q.text, check: q.check, basis: q.basis, sources: q.sources, waivable: q.waivable, ...(q.args ? { args: { ...q.args } } : {}), decisions: [] });
    }
  };
  /** Parameter declarations, by id: each source (a professional as its chain narrows it, or a profile), with the roles that carry it. */
  const declared = new Map<string, Map<string, { param: Parameter; roles: Set<string> }>>();
  const declare = (p: Parameter, from: string, roles: string[]) => {
    const sources = declared.get(p.id) ?? new Map();
    declared.set(p.id, sources);
    const source = sources.get(from) ?? { param: p, roles: new Set<string>() };
    roles.forEach((r) => source.roles.add(r));
    sources.set(from, source);
  };

  const roles: Role[] = [];
  const profiles: ProfileInUse[] = [];
  for (const [ref, unit] of [...w.profiles].sort(([a], [b]) => order(a, b))) {
    const m = unit.manifest as Profile;
    const mine: string[] = [];
    for (const s of [...m.staff].sort((a, b) => order(a.role, b.role))) {
      const leaf = w.professionals.get(pick({ ref: s.professional, by: ref, how: 'staff' }));
      if (!leaf) continue; // said in problems
      const chain: Unit[] = [];
      for (let u: Unit | undefined = leaf; u; u = (u.manifest as Professional).extends ? w.professionals.get((u.manifest as Professional).extends!) : undefined) chain.push(u);
      const key = `${ref}#${s.role}`;
      mine.push(key);
      const carried = new Map<string, Carried>();
      const params = new Map<string, Parameter>();
      const role: Role = {
        key,
        role: s.role,
        profile: ref,
        professional: leaf.ref,
        chain: chain.map((u) => u.ref),
        scope: { paths: [...s.scope.paths], kinds: [...s.scope.kinds].sort(order) },
        requirements: [],
        deliverables: [],
        reviews: [],
        capabilities: [],
        reviewedBy: m.reviews.filter((v) => v.of === s.role).map((v) => `${ref}#${v.by}`).sort(order),
        blocked: [],
      };
      for (const u of [...chain].reverse()) {
        const pm = u.manifest as Professional;
        for (const q of pm.requirements) {
          carried.set(q.id, { id: q.id, from: u.ref, level: q.level });
          keep(q, u.ref);
        }
        for (const id of pm.raise) {
          const c = carried.get(id);
          if (c?.level === 'should') Object.assign(c, { level: 'must', raisedBy: u.ref });
        }
        role.deliverables.push(...pm.deliverables.map((d) => ({ id: d.id, text: d.text, from: u.ref })));
        role.reviews.push(...pm.reviews.map((v) => ({ id: v.id, text: v.text, by: v.by, from: u.ref })));
        role.capabilities.push(...pm.capabilities);
        for (const p of pm.parameters) params.set(p.id, params.has(p.id) ? narrowed(p, params.get(p.id)!) : p);
      }
      role.requirements = [...carried.values()].sort((a, b) => order(a.id, b.id));
      role.deliverables.sort((a, b) => order(a.id, b.id));
      role.reviews.sort((a, b) => order(a.id, b.id));
      role.capabilities = [...new Set(role.capabilities)].sort(order);
      for (const p of params.values()) declare(p, leaf.ref, [key]);
      roles.push(role);
    }
    for (const q of m.requirements) keep(q, ref);
    for (const p of m.parameters) declare(p, ref, mine);
    const via = w.refs.filter((r) => (r.how === 'hired' || r.how === 'requires') && pick(r) === ref);
    profiles.push({
      ref,
      via: via.sort((a, b) => order(a.by, b.by) || order(a.how, b.how)),
      roles: mine,
      requirements: m.requirements.map((q) => ({ id: q.id, from: ref, level: q.level })).sort((a, b) => order(a.id, b.id)),
    });
  }
  roles.sort((a, b) => order(a.key, b.key));
  const rolesOf = (profileRef: string) => roles.filter((r) => r.profile === profileRef).map((r) => r.key);

  // ── Parameters: one value per id, inside every source's bounds (semantics 4).
  const conflicts: Conflict[] = [];
  const parameters: EffectiveParameter[] = [];
  for (const id of [...declared.keys()].sort(order)) {
    const sources = [...declared.get(id)!].sort(([a], [b]) => order(a, b)).map(([from, s]) => ({ from, ...s }));
    const carriers = [...new Set(sources.flatMap((s) => [...s.roles]))].sort(order);
    const said = sources.map((s) => ({ from: s.from, says: boundsOf(s.param) }));
    const first = sources[0].param;
    const eff: EffectiveParameter = { id, type: first.type, ...(first.text ? { text: first.text } : {}), set: null, sources: said, roles: carriers };
    const types = [...new Set(sources.map((s) => s.param.type))];
    const mins = sources.flatMap((s) => (s.param.min === undefined ? [] : [s.param.min]));
    const maxes = sources.flatMap((s) => (s.param.max === undefined ? [] : [s.param.max]));
    if (mins.length) eff.min = Math.max(...mins);
    if (maxes.length) eff.max = Math.min(...maxes);
    const lists = sources.flatMap((s) => (s.param.values ? [s.param.values] : []));
    if (lists.length) eff.values = lists.reduce((a, b) => a.filter((v) => b.includes(v)));
    const empty = types.length > 1 || (eff.min !== undefined && eff.max !== undefined && eff.min > eff.max) || eff.values?.length === 0;
    if (empty) {
      conflicts.push({
        id: `parameter:${id}`,
        kind: 'parameter',
        summary: types.length > 1 ? `${id} has a different type in each source` : `no value of ${id} fits every unit that bounds it`,
        sources: said,
        roles: carriers,
        settled: null,
        remedy: "hire units whose bounds overlap, or have one of them updated: project.json can't widen a bound",
      });
      eff.needs = 'its sources conflict';
      parameters.push(eff);
      continue;
    }
    const stated = sources.filter((s) => s.param.default !== undefined);
    const agreed = stated.length && stated.every((s) => same(s.param.default, stated[0].param.default)) ? stated[0].param.default : undefined;
    if (agreed !== undefined) eff.default = agreed;
    if (Object.hasOwn(config.parameters, id)) {
      const value = config.parameters[id];
      const refused = sources.map((s) => ({ from: s.from, problem: valueProblem(s.param, value) })).find((s) => s.problem);
      if (refused) error(`parameters.${id}`, `${refused.problem}, as ${refused.from} bounds it`);
      else {
        eff.value = value;
        eff.set = 'project';
      }
    } else if (agreed !== undefined && !valueProblem(eff, agreed)) {
      eff.value = agreed;
      eff.set = 'default';
    }
    if (eff.set === null && !problems.some((p) => p.at === `parameters.${id}`)) {
      eff.needs =
        stated.length > 1 && agreed === undefined
          ? `the hired units' defaults differ (${stated.map((s) => `${JSON.stringify(s.param.default)} from ${s.from}`).join(', ')}): set it in project.json`
          : agreed !== undefined
            ? `its default, ${JSON.stringify(agreed)}, is outside the bounds the hired units agree on: set it in project.json`
            : 'it has no default: set it in project.json';
    }
    parameters.push(eff);
  }
  for (const id of Object.keys(config.parameters).sort(order)) {
    if (!declared.has(id)) error(`parameters.${id}`, `no hired unit declares ${id}`);
  }
  const valueOf = new Map(parameters.filter((p) => p.set !== null).map((p) => [p.id, p.value]));
  const fill = (v: string) => (v.startsWith('param:') && valueOf.has(v.slice(6)) ? String(valueOf.get(v.slice(6))) : v);
  for (const role of roles) role.scope.paths = role.scope.paths.map(fill);
  for (const q of contents.values()) if (q.args) for (const k of Object.keys(q.args)) q.args[k] = fill(q.args[k]);

  // ── Versions: one version of each unit in use (semantics 3).
  const inUse = new Map<string, Map<string, Reference[]>>();
  for (const r of w.refs) {
    const ref = pick(r);
    const byVersion = inUse.get(idOf(ref)) ?? new Map<string, Reference[]>();
    byVersion.set(versionOf(ref), [...(byVersion.get(versionOf(ref)) ?? []), r]);
    inUse.set(idOf(ref), byVersion);
  }
  const named = written(w.refs);
  const touching = (unitId: string) => roles.filter((r) => idOf(r.profile) === unitId || r.chain.some((c) => idOf(c) === unitId)).map((r) => r.key);
  for (const id of [...named.keys()].sort(order)) {
    const versions = [...named.get(id)!].sort(order);
    if (versions.length < 2) continue;
    const used = [...inUse.get(id)!.keys()].sort(order);
    const sources = w.refs
      .filter((r) => idOf(r.ref) === id)
      .map((r) => ({ from: r.by, says: `${r.how === 'hired' ? 'hires' : r.how === 'staff' ? `staffs ${r.role} with` : r.how} ${r.ref}${pick(r) !== r.ref ? `, pinned to ${pick(r)}` : ''}` }))
      .sort((a, b) => order(a.from, b.from) || order(a.says, b.says));
    const fixed = w.refs.filter((r) => idOf(r.ref) === id && r.how === 'extends');
    const open = used.length > 1;
    conflicts.push({
      id: `version:${id}`,
      kind: 'version',
      summary: `${id} is named at ${versions.join(' and ')}`,
      sources,
      roles: open ? touching(id) : [],
      settled: open ? null : `pinned to ${used[0]} in project.json`,
      ...(open
        ? {
            remedy: fixed.length
              ? `${[...new Set(fixed.map((r) => `${r.by} extends ${r.ref}`))].join('; ')}, and a pin can't change what a specialization was approved against: pin ${id} to that version, or hire one that extends the version you want`
              : `pin one in project.json: "pins": { "${id}": "<version>" }`,
          }
        : {}),
    });
  }

  // ── Declared conflicts (semantics 5): open until the owner's decision is in project.json.
  const units = new Set([...w.profiles.keys(), ...w.professionals.keys()].map(idOf));
  const items = new Set<string>([...[...contents.values()].map((q) => q.id), ...parameters.map((p) => p.id), ...roles.flatMap((r) => [...r.deliverables, ...r.reviews].map((d) => d.id))]);
  const present = (id: string) => units.has(id) || items.has(id);
  const declarations = new Map<string, { ends: [string, string]; sources: { from: string; says: string }[] }>();
  const note = (declarer: string, c: { with: string; note: string }, from: string) => {
    if (!present(c.with)) return;
    const ends = pair(declarer, c.with);
    const key = ends.join(' ~ ');
    const d = declarations.get(key) ?? { ends, sources: [] };
    d.sources.push({ from, says: `${declarer} conflicts with ${c.with}: ${c.note}` });
    declarations.set(key, d);
  };
  for (const [ref, unit] of w.profiles) for (const c of (unit.manifest as Profile).conflicts) note(idOf(ref), c, ref);
  const declaredBy = new Map<string, Requirement>();
  for (const unit of [...w.profiles.values(), ...w.professionals.values()]) for (const q of unit.manifest!.requirements) declaredBy.set(`${q.id} ${unit.ref}`, q);
  for (const q of contents.values()) for (const c of declaredBy.get(`${q.id} ${q.from}`)?.conflicts ?? []) note(q.id, c, q.from);
  const touchingItem = (id: string) => {
    if (!ITEM_ID.test(id)) return touching(id);
    const profileRefs = [...w.profiles.keys()].filter((ref) => idOf(ref) === ITEM_ID.exec(id)![1]);
    const carriers = roles.filter((r) => r.requirements.some((q) => q.id === id) || r.deliverables.some((d) => d.id === id) || r.reviews.some((v) => v.id === id) || parameters.some((p) => p.id === id && p.roles.includes(r.key)));
    return [...new Set([...carriers.map((r) => r.key), ...profileRefs.flatMap(rolesOf)])];
  };
  const decided = new Set<number>();
  for (const key of [...declarations.keys()].sort(order)) {
    const { ends, sources } = declarations.get(key)!;
    const i = config.resolutions.findIndex((d) => same(pair(...d.between), ends));
    const decision = i >= 0 ? config.resolutions[i] : null;
    if (decision) {
      decided.add(i);
      const ruling: Ruling = { between: ends, decided: decision.decided, decision: decision.decision };
      for (const id of decision.settles) {
        const settled = [...contents.values()].filter((q) => q.id === id);
        if (!settled.length) error(`resolutions[${i}].settles`, `${id} isn't a requirement of what's hired`);
        for (const q of settled) q.decisions.push(ruling);
      }
    }
    conflicts.push({
      id: `declared:${ends.join('~')}`,
      kind: 'declared',
      summary: `${ends[0]} and ${ends[1]} are declared in conflict`,
      sources: sources.sort((a, b) => order(a.from, b.from) || order(a.says, b.says)),
      roles: decision ? [] : [...new Set([...touchingItem(ends[0]), ...touchingItem(ends[1])])].sort(order),
      settled: decision ? `decided ${decision.decided}: ${decision.decision}` : null,
      ...(decision
        ? {}
        : { remedy: `record the owner's decision in project.json: "resolutions": [{ "between": ["${ends[0]}", "${ends[1]}"], "decided": "${new Date().toISOString().slice(0, 10)}", "decision": "…", "settles": [<requirement ids>] }]` }),
    });
  }
  config.resolutions.forEach((d, i) => {
    if (!decided.has(i)) warn(`resolutions[${i}]`, `nothing hired declares ${d.between[0]} and ${d.between[1]} in conflict, so the decision settles nothing`);
  });

  // ── Waivers (slice 5): a task can except only a waivable requirement of what's hired.
  config.waivers.forEach((w, i) => {
    const carried = [...contents.values()].filter((q) => q.id === w.requirement);
    const fixed = carried.find((q) => !q.waivable);
    if (!carried.length) warn(`waivers[${i}]`, `nothing hired carries ${w.requirement}, so the waiver excepts nothing`);
    else if (fixed) error(`waivers[${i}]`, `${w.requirement} isn't waivable (${fixed.from}): no task can except it, whatever project.json says`);
  });

  // ── What blocks each role.
  conflicts.sort((a, b) => order(a.id, b.id));
  for (const c of conflicts) if (!c.settled) for (const key of c.roles) roles.find((r) => r.key === key)?.blocked.push(c.id);
  for (const p of parameters) {
    if (p.set !== null || conflicts.some((c) => c.id === `parameter:${p.id}`)) continue;
    for (const key of p.roles) roles.find((r) => r.key === key)?.blocked.push(`unset:${p.id}`);
  }
  for (const r of roles) r.blocked = [...new Set(r.blocked)].sort(order);

  const requirements = [...contents.values()].sort((a, b) => order(a.id, b.id) || order(a.from, b.from));
  for (const q of requirements) q.decisions.sort((a, b) => order(a.between.join('~'), b.between.join('~')));
  const used = [...w.profiles.values(), ...w.professionals.values()].sort((a, b) => order(a.ref, b.ref));
  problems.sort((a, b) => order(a.at ?? '', b.at ?? '') || order(a.message, b.message));
  const readable = !project.exists || project.config !== null;
  const clean = readable && !problems.some((p) => p.level === 'error') && conflicts.every((c) => c.settled !== null) && parameters.every((p) => p.set !== null);
  return {
    schema: SCHEMA,
    project: { where: project.where, digest: project.digest },
    hired: [...config.profiles].sort(order),
    profiles,
    roles,
    requirements,
    parameters,
    conflicts,
    units: used.map((u) => ({ ref: u.ref, kind: u.kind, origin: u.origin, digest: u.digest })),
    problems,
    clean,
  };
}
