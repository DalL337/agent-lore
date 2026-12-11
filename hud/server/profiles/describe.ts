// What `lore profile list|show|validate` print, as lines: bin/lore.mjs
// prints them and decides the exit code.

import { shortDigest } from './digest.ts';
import { DOCS, errorsIn, ok, type Issue, type Parameter, type Unit, type UnitSet } from './schema.ts';
import { ancestry } from './units.ts';
import type { Resolution } from './resolve.ts';

export interface Labels {
  catalog: string;
  project: string;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const mark = (i: Pick<Issue, 'level'>) => (i.level === 'error' ? '✗' : '!');
const issueLine = (i: Issue, indent: string) => `${indent}${mark(i)} ${i.at ? `${i.at}: ` : ''}${i.message}`;
const origin = (u: Unit) => (u.origin === 'catalog' ? "LORE's catalog" : u.where);

/** Rows as aligned columns; the last column runs on. */
function table(rows: string[][], indent = '  '): string[] {
  const widths = rows[0]?.map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length))) ?? [];
  return rows.map((r) => `${indent}${r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c]))).join('  ')}`.trimEnd());
}

/** `lore profile list`: every unit the repository can see, the project's own first. */
export function describeList(set: UnitSet, labels: Labels): string[] {
  const lines: string[] = [];
  const groups = [
    ['project', `This project (${labels.project}/)`],
    ['catalog', "LORE's catalog"],
  ] as const;
  for (const [where, heading] of groups) {
    const units = set.units.filter((u) => u.origin === where);
    if (!units.length) {
      lines.push(`${heading}: ${where === 'project' ? 'none yet.' : 'empty.'}`);
      continue;
    }
    lines.push(`${heading}:`);
    const rows = units.map((u) => [u.ref, u.kind, u.manifest?.title ?? '', `${shortDigest(u.digest)}${ok(u) ? '' : `  ✗ ${count(errorsIn(u), 'error')}`}`]);
    lines.push(...table(rows));
  }
  const troubled = set.units.some((u) => u.issues.length > 0) || set.problems.length > 0;
  const example = set.units.find((u) => u.origin === 'project')?.id ?? set.units[0]?.id;
  lines.push(troubled ? '`lore profile validate` lists the problems.' : `${example ? `\`lore profile show ${example}\` shows one; ` : ''}\`lore profile validate\` checks them all.`);
  return lines;
}

export function bounds(p: Parameter): string {
  const parts: string[] = [p.type];
  if (p.min !== undefined || p.max !== undefined) parts.push(`${p.min ?? '…'} to ${p.max ?? '…'}`);
  if (p.values) parts.push(p.values.join(' | '));
  if (p.default !== undefined) parts.push(`default ${JSON.stringify(p.default)}`);
  return parts.join(', ');
}

/** `lore profile show <id>`: one unit, as its manifest states it. */
export function describeUnit(unit: Unit, set: UnitSet): string[] {
  const m = unit.manifest;
  const lines = [`${unit.ref} · ${unit.kind}${m ? ` · ${m.title}` : ''}`];
  if (m?.description) lines.push(m.description);
  const facts: string[][] = [
    [unit.origin === 'catalog' ? "LORE's catalog" : 'this project', unit.where],
    ['digest', unit.digest],
  ];
  const twin = set.units.find((u) => u.ref === unit.ref && u !== unit);
  if (twin) facts.push(['copy', twin.digest === unit.digest ? `same as ${origin(twin)}'s` : `differs from ${origin(twin)}'s (${shortDigest(twin.digest)})`]);
  const chain = ancestry(unit, set);
  if (m?.kind === 'professional' && m.extends) {
    const refs = chain.length ? chain.map((u) => u.ref) : [m.extends];
    facts.push(['extends', refs.join(' → ')]);
  }
  lines.push('', ...table(facts, ''));

  if (!m) {
    lines.push('', 'Its manifest has errors, so there is nothing more to show:');
    for (const i of unit.issues) lines.push(issueLine(i, '  '));
    return lines;
  }

  if (m.kind === 'professional' && chain.length) {
    const raised = new Set([...m.raise, ...chain.flatMap((u) => (u.manifest?.kind === 'professional' ? u.manifest.raise : []))]);
    const rows = [...chain].reverse().flatMap((u) =>
      (u.manifest?.requirements ?? []).map((r) => [raised.has(r.id) && r.level === 'should' ? 'must' : r.level, r.id, `from ${u.ref}${raised.has(r.id) && r.level === 'should' ? ', raised from should' : ''}`]),
    );
    if (rows.length) lines.push('', `Inherited (${rows.length}): \`lore profile show ${chain[0].ref}\` gives the text`, ...table(rows));
  }
  if (m.requirements.length) {
    lines.push('', `Requirements (${m.requirements.length})`);
    for (const r of m.requirements) {
      const how = [r.check, r.basis, ...(r.sources.length ? [`sources: ${r.sources.join(', ')}`] : []), ...(r.waivable ? ['waivable'] : [])];
      lines.push(`  ${r.level.padEnd(6)}  ${r.id} · ${how.join(' · ')}`);
      lines.push(`          ${r.text}`);
      if (r.args) lines.push(`          args: ${Object.entries(r.args).map(([k, v]) => `${k} = ${v}`).join(', ')}`);
      for (const c of r.conflicts) lines.push(`          conflicts with ${c.with}: ${c.note}`);
    }
  }
  if (m.kind === 'professional') {
    if (m.deliverables.length) lines.push('', 'Deliverables', ...table(m.deliverables.map((d) => [d.id, d.text])));
    if (m.reviews.length) lines.push('', 'Reviews of its work', ...table(m.reviews.map((r) => [r.id, `by ${r.by === 'owner' ? 'the owner' : 'a peer'}`, r.text])));
    if (m.capabilities.length) lines.push('', `Needs: ${m.capabilities.join(', ')}`);
  } else {
    if (m.staff.length) {
      const rows = m.staff.map((s) => {
        const scope = [...(s.scope.paths.length ? [`paths ${s.scope.paths.join(', ')}`] : []), ...(s.scope.kinds.length ? [`kinds ${s.scope.kinds.join(', ')}`] : [])];
        return [s.role, s.professional, scope.join(' · ')];
      });
      lines.push('', 'Staff', ...table(rows));
    }
    if (m.reviews.length) lines.push('', 'Reviews', ...m.reviews.map((r) => `  ${r.by} reviews ${r.of}`));
    if (m.signals.length) {
      const said = m.signals.map((s) => (s.file !== undefined ? `file ${s.file}` : `${s.manifest} depends on ${s.dependency}`));
      lines.push('', `Signals (evidence for discovery, never for enforcement): ${said.join(' · ')}`);
    }
    if (m.requires.length) lines.push('', `Requires: ${m.requires.join(', ')}`);
    if (m.conflicts.length) lines.push('', 'Conflicts', ...m.conflicts.map((c) => `  ${c.with}: ${c.note}`));
  }
  if (m.parameters.length) lines.push('', 'Parameters', ...table(m.parameters.map((p) => [p.id, bounds(p), p.text ?? ''])));
  if (m.validators.length) {
    const rows = m.validators.map((v) => [v.id, v.command.join(' '), `network ${v.permissions.network ? 'yes' : 'no'} · writes ${v.permissions.writes.join(', ') || 'nothing'}`]);
    lines.push('', 'Validators (declared only: none runs unless the owner trusts it)', ...table(rows));
  }
  if (m.sources.length) {
    const rows = m.sources.map((s) => {
      const said = [s.publisher, s.version, s.published && `published ${s.published}`, s.retrieved && `read ${s.retrieved}`].filter(Boolean).join(', ');
      return [s.id, `${s.title}${said ? ` (${said})` : ''} · ${s.url ?? s.path}`];
    });
    lines.push('', 'Sources', ...table(rows));
  }
  if (m.limitations) lines.push('', 'Limitations', `  ${m.limitations}`);
  lines.push('', `For people: ${unit.where}/${DOCS[unit.kind]}`);
  if (unit.issues.length) {
    lines.push('', 'Problems');
    for (const i of unit.issues) lines.push(issueLine(i, '  '));
  }
  return lines;
}

/** A role as people read it: its name, and the profile that staffs it when that's needed to tell two apart. */
function roleName(key: string, all: Resolution['roles']): string {
  const role = all.find((r) => r.key === key);
  if (!role) return key;
  return all.filter((r) => r.role === role.role).length > 1 ? `${role.role} (${role.profile})` : role.role;
}

/**
 * `lore profile resolve`: what the hired profiles add up to, the conflicts
 * with both sides of each, and whether it resolves cleanly. Failed when it
 * doesn't: an open conflict, a parameter without a value, or an error.
 */
export function describeResolution(res: Resolution, exists: boolean): { lines: string[]; failed: boolean } {
  if (!exists) return { lines: [`No ${res.project.where}: nothing is hired, so work runs on LORE's core rules alone.`], failed: false };
  const lines: string[] = [];
  const required = res.profiles.filter((p) => !res.hired.includes(p.ref));
  lines.push(`Hired in ${res.project.where}: ${res.hired.join(', ') || 'nothing'}`);
  for (const p of required) lines.push(`  ${p.ref}, required by ${[...new Set(p.via.map((v) => v.by))].join(', ')}`);

  if (res.roles.length) {
    lines.push('', `Roles (${res.roles.length})`);
    for (const r of res.roles) {
      lines.push(`  ${roleName(r.key, res.roles)} · ${r.chain.join(' → ')} · staffed by ${r.profile}`);
      const scope = [...(r.scope.paths.length ? [`paths ${r.scope.paths.join(', ')}`] : []), ...(r.scope.kinds.length ? [`kinds ${r.scope.kinds.join(', ')}`] : [])];
      const rows: string[][] = [['scope', scope.join(' · ') || 'none']];
      for (const level of ['must', 'should'] as const) {
        const ids = r.requirements.filter((q) => q.level === level).map((q) => `${q.id}${q.raisedBy ? ' (raised)' : ''}`);
        if (ids.length) rows.push([level, ids.join(', ')]);
      }
      if (r.deliverables.length) rows.push(['delivers', r.deliverables.map((d) => d.id).join(', ')]);
      if (r.capabilities.length) rows.push(['needs', r.capabilities.join(', ')]);
      if (r.reviewedBy.length) rows.push(['reviewed by', r.reviewedBy.map((k) => roleName(k, res.roles)).join(', ')]);
      if (r.blocked.length) rows.push(['blocked', r.blocked.join(', ')]);
      lines.push(...table(rows, '      '));
    }
  }
  for (const p of res.profiles.filter((x) => x.requirements.length)) {
    lines.push('', `Across ${p.ref}'s roles: ${p.requirements.map((q) => `${q.level} ${q.id}`).join(', ')}`);
  }
  const ruled = res.requirements.filter((q) => q.decisions.length);
  if (ruled.length) {
    lines.push('', "The owner's decisions, which travel with these requirements");
    for (const q of ruled) for (const d of q.decisions) lines.push(`  ${q.id}: ${d.decision} (${d.decided})`);
  }

  if (res.parameters.length) {
    lines.push('', 'Parameters');
    const rows = res.parameters.map((p) => {
      const value = p.set === null ? `no value: ${p.needs ?? 'see the problems below'}` : `${JSON.stringify(p.value)} (${p.set === 'project' ? 'project.json' : 'default'})`;
      return [p.id, bounds({ ...p, default: undefined }), value];
    });
    lines.push(...table(rows));
  }

  const open = res.conflicts.filter((c) => !c.settled);
  if (res.conflicts.length) {
    lines.push('', `Conflicts (${open.length} open, ${res.conflicts.length - open.length} settled)`);
    for (const c of res.conflicts) {
      lines.push(`  ${c.settled ? '✓' : '✗'} ${c.id}: ${c.summary}`);
      for (const s of c.sources) lines.push(`      ${s.from}: ${s.says}`);
      if (c.settled) lines.push(`      settled: ${c.settled}`);
      else {
        if (c.roles.length) lines.push(`      blocks ${c.roles.map((k) => roleName(k, res.roles)).join(', ')}`);
        if (c.remedy) lines.push(`      → ${c.remedy}`);
      }
    }
  }

  if (res.problems.length) {
    lines.push('', 'Problems');
    for (const p of res.problems) lines.push(issueLine({ ...p, at: p.at ? `${res.project.where}: ${p.at}` : res.project.where }, '  '));
  }

  const errors = res.problems.filter((p) => p.level === 'error').length;
  const unset = res.parameters.filter((p) => p.set === null && !res.conflicts.some((c) => c.id === `parameter:${p.id}`)).length;
  lines.push('');
  if (res.clean) {
    const carried = [...res.roles.flatMap((r) => r.requirements), ...res.profiles.flatMap((p) => p.requirements)];
    const must = new Set(carried.filter((q) => q.level === 'must').map((q) => q.id));
    lines.push(`Resolves cleanly: ${count(res.roles.length, 'role')}, ${count(new Set(res.requirements.map((q) => q.id)).size, 'requirement')} (${must.size} must), ${count(res.parameters.length, 'parameter')}.`);
  } else {
    const parts = [...(open.length ? [count(open.length, 'open conflict')] : []), ...(unset ? [count(unset, 'parameter') + ' without a value'] : []), ...(errors ? [count(errors, 'error')] : [])];
    lines.push(`Doesn't resolve cleanly: ${parts.join(', ')}. The roles they block can't take work until the owner settles them.`);
  }
  return { lines, failed: !res.clean };
}

/**
 * `lore profile validate`: each unit's verdict and its problems, then what
 * under the roots LORE ignores (when checking everything). Failed when any
 * unit has an error; warnings never fail it.
 */
export function describeValidation(set: UnitSet, units?: Unit[]): { lines: string[]; failed: boolean } {
  const chosen = units ?? set.units;
  const problems = units ? [] : set.problems;
  if (!chosen.length && !problems.length) return { lines: ['No profiles or professionals to check.'], failed: false };
  const lines: string[] = [];
  const width = Math.max(0, ...chosen.map((u) => u.ref.length));
  for (const u of chosen) {
    lines.push(`  ${ok(u) ? '✓' : '✗'} ${u.ref.padEnd(width)}  ${origin(u)}`);
    for (const i of u.issues) lines.push(issueLine(i, '      '));
  }
  for (const p of problems) lines.push(`  ${mark(p)} ${p.where}: ${p.message}`);
  const bad = chosen.filter((u) => !ok(u)).length;
  const warnings = chosen.reduce((n, u) => n + u.issues.filter((i) => i.level === 'warning').length, 0) + problems.filter((p) => p.level === 'warning').length;
  const failed = bad > 0 || problems.some((p) => p.level === 'error');
  lines.push(`${count(chosen.length, 'unit')} checked: ${chosen.length - bad} valid${bad ? `, ${bad} with errors` : ''}${warnings ? `; ${count(warnings, 'warning')}` : ''}.`);
  return { lines, failed };
}
