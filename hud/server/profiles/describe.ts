// What `lore profile list|show|validate` print, as lines: bin/lore.mjs
// prints them and decides the exit code.

import { shortDigest } from './digest.ts';
import { DOCS, errorsIn, ok, type Issue, type Parameter, type Unit, type UnitSet } from './schema.ts';
import { ancestry } from './units.ts';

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
  lines.push(troubled ? '`lore profile validate` lists the problems.' : '`lore profile show <id>` shows one; `lore profile validate` checks them all.');
  return lines;
}

function bounds(p: Parameter): string {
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
    if (rows.length) lines.push('', `Inherited (${rows.length}): \`lore profile show <id>\` on the base for the text`, ...table(rows));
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
