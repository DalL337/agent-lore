// Where a proposal's hires have got to in lore/profiles/ (server/staff.ts
// hireUnits), read from units drafted the way `lore profile new` drafts them,
// and the stage the Staff panel shows for each (shared/proposal.ts hireStage).

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { newUnit } from '../server/profiles/authoring.ts';
import type { Gate } from '../server/profiles/lifecycle.ts';
import { loadRepoUnits } from '../server/profiles/units.ts';
import { hireUnits, staffView } from '../server/staff.ts';
import { hireStage, hiringSummary, PROFILE_CARD } from '../shared/proposal.ts';
import type { Proposal } from '../shared/types.ts';
import { cleanup } from './helpers.ts';
import { CATALOG, SUITE, units } from './profile-fixtures.ts';

after(cleanup);

const agent: Gate = { terminal: false, ask: async () => assert.fail('never asked') };
const now = () => new Date(Date.UTC(2026, 11, 13, 1, 30));

const proposal = (): Proposal => {
  const pro = (id: string, from: 'catalog' | 'base' | 'write', ref?: string) => ({ id, title: id, from, ...(ref ? { ref } : {}), why: 'x', evidence: ['README.md'] });
  const professionals = [pro('qa', 'catalog', 'qa@1.0.0'), pro('level', 'catalog', 'designer/level@1.0.0'), pro('ui', 'base', 'designer@1.0.0'), pro('narrative', 'write'), pro('later', 'write')];
  return {
    schema: 1,
    at: '2026-12-12T09:00:00.000Z',
    by: 'claude-a',
    kind: { name: 'A Unity game', evidence: ['README.md'] },
    professionals,
    choices: {
      qa: { choice: 'hire', by: 'claude-a', at: '2026-12-12T09:00:00.000Z' },
      level: { choice: 'hire', by: 'hud', at: '2026-12-13T01:22:00.000Z' },
      ui: { choice: 'hire', by: 'claude-a', at: '2026-12-12T09:00:00.000Z' },
      narrative: { choice: 'hire', by: 'hud', at: '2026-12-13T01:22:00.000Z' },
      later: { choice: 'later', by: 'hud', at: '2026-12-13T01:22:00.000Z' },
    },
    applied: { at: '2026-12-12T10:00:00.000Z', by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile', ui: 'c-ui', narrative: 'c-narrative' }, hired: ['level', 'narrative', 'qa', 'ui'] },
  };
};

const project = (root: string, profiles: string[]) =>
  writeFile(
    path.join(root, 'lore', 'profiles', 'project.json'),
    `${JSON.stringify({ schema: 1, profiles, pins: {}, parameters: {}, resolutions: [], waivers: [], unscoped: 'core', capabilities: [] }, null, 2)}\n`,
  );

test('hireUnits finds each hire’s unit, the repository’s own profile, and who staffs what', async () => {
  const root = await units({}, { 'lore/policies/verification.md': '# Verification\n', 'lore/profiles/.keep': '' });
  const load = () => loadRepoUnits({ repo: root, catalogDir: CATALOG, suiteDir: SUITE });
  const p = proposal();

  // Nothing drafted: a catalog hire is its catalog unit, on no profile's staff; the rest have no unit.
  let u = hireUnits(load(), p);
  assert.equal(u.profile, null);
  assert.deepEqual(Object.keys(u.hires).sort(), ['level', 'narrative', 'qa', 'ui'], 'only the hires');
  assert.equal(u.hires.qa.unit?.ref, 'qa@1.0.0');
  assert.equal(u.hires.qa.onProfile, false);
  assert.equal(u.hires.ui.unit, undefined);
  assert.equal(hireStage(p, 'ui', { units: u })!.label, 'card on the board · waiting for an agent to draft it');
  assert.equal(hiringSummary(p, { units: u })!.next, "an agent drafts this repository's profile (ask your agent)");

  // A catalog profile project.json hires staffs its catalog professionals: not this repository's own profile.
  await project(root, ['game@1.0.0']);
  u = hireUnits(load(), p);
  assert.equal(u.profile, null);
  assert.equal(u.hires.level.onProfile, true, 'game@1.0.0 staffs designer/level');
  assert.equal(u.hires.level.unit?.state, 'ready', 'a catalog unit needs no review');
  assert.deepEqual(hireStage(p, 'level', { units: u }), { stage: 'ready', label: 'ready for your approval', tone: 'you' });
  // As the panel reads it: the Units section's units, where the owner approves.
  const v = staffView(load());
  const listed = v.units.map((x) => x.ref);
  const ready = v.units.filter((x) => x.state === 'ready').map((x) => x.ref);
  assert.ok(listed.includes('game@1.0.0') && listed.includes('designer/level@1.0.0'), listed.join());
  const s = hiringSummary(p, { units: u, listed, ready, activation: v.activation.state })!;
  assert.equal(s.next, "an agent drafts this repository's profile (ask your agent)");
  assert.deepEqual(s.also, { text: `you approve ${ready.length} units, in the owner HUD`, command: 'lore hud --owner' }, 'the approvals open now are never hidden behind the agents’ step');
  assert.ok(ready.length >= 2, ready.join());

  // Drafted as the apply cards say: the profile, the specialization under <base>/<id>, the new one under its id.
  const act = () => ({ set: load(), gate: agent, now, suiteDir: SUITE });
  for (const [id, opts] of [
    ['eoh', { by: 'claude-code', profile: true, title: 'Echoes' }],
    ['designer/ui', { by: 'claude-code', extends: 'designer@1.0.0' }],
    ['narrative', { by: 'claude-code' }],
  ] as const) {
    const out = await newUnit(act(), id, { ...opts });
    assert.equal(out.ok, true, out.lines.join('\n'));
  }
  u = hireUnits(load(), p);
  assert.deepEqual([u.profile?.ref, u.profile?.hired], ['eoh@1.0.0', false], 'the draft is the repository’s profile before project.json hires it');
  assert.equal(u.hires.ui.unit?.ref, 'designer/ui@1.0.0');
  assert.equal(u.hires.narrative.unit?.ref, 'narrative@1.0.0');
  assert.equal(u.hires.ui.onProfile, false);
  assert.equal(u.hires.ui.unit?.state, 'waiting');
  assert.match(hireStage(p, 'ui', { units: u })!.label, /^drafted · waiting for an independent review · not on this repository's profile yet$/);
  assert.equal(hireStage(p, 'qa', { units: u })!.label, "waiting for an agent to add it to this repository's profile");

  // Staffed on the profile, which project.json then hires.
  const file = path.join(root, 'lore', 'profiles', 'eoh', '1.0.0', 'profile.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.staff = [
    { role: 'ui-designer', professional: 'designer/ui@1.0.0', scope: { kinds: ['ui'] } },
    { role: 'writer', professional: 'narrative@1.0.0', scope: { kinds: ['narrative'] } },
    { role: 'qa', professional: 'qa@1.0.0', scope: { kinds: ['qa'] } },
  ];
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  await project(root, ['eoh@1.0.0']);
  u = hireUnits(load(), p);
  assert.deepEqual([u.profile?.ref, u.profile?.hired], ['eoh@1.0.0', true]);
  assert.deepEqual(['qa', 'ui', 'narrative'].map((id) => u.hires[id].onProfile), [true, true, true]);
  assert.equal(u.hires.level.onProfile, false, 'game@1.0.0 is no longer hired, and eoh doesn’t staff it');
  assert.equal(hireStage(p, 'ui', { units: u })!.label, 'drafted · waiting for an independent review');
});
