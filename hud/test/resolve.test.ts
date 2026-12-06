// The resolver, slice 2 (docs/plans/profile-system.md): what the profiles in
// project.json add up to. Every conflict class is surfaced with the sources
// on both sides, the same inputs in any order give the same result, and
// nothing in the project's configuration can name core governance.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { describeResolution } from '../server/profiles/describe.ts';
import { readProject } from '../server/profiles/project.ts';
import { resolve, type Resolution } from '../server/profiles/resolve.ts';
import { RESERVED as CORE } from '../server/profiles/schema.ts';
import { loadUnits } from '../server/profiles/units.ts';
import { cleanup } from './helpers.ts';
import { RESERVED, units, type Json, type Spec } from './profile-fixtures.ts';

after(cleanup);

const req = (id: string, level = 'must', extra: Json = {}): Json => ({ id, level, text: `${id} holds.`, check: 'evidence', basis: 'assumption', ...extra });
const tester = (version = '1.0.0', changes: Json = {}): Json => ({
  schema: 1,
  kind: 'professional',
  id: 'tester',
  version,
  title: 'Tester',
  requirements: [req('tester:runs'), req('tester:regression', 'should')],
  parameters: [{ id: 'tester:rounds', type: 'integer', default: 2, min: 1, max: 5 }],
  ...changes,
});
const special = (id: string, base: string, changes: Json = {}): Json => ({ schema: 1, kind: 'professional', id, version: '1.0.0', title: id, extends: base, ...changes });
const profile = (id: string, changes: Json = {}, version = '1.0.0'): Json => ({ schema: 1, kind: 'profile', id, version, title: id, ...changes });
const staff = (role: string, professional: string, scope: Json = { kinds: ['work'] }): Json => ({ role, professional, scope });
const design = (): Record<string, Spec> => ({
  'design/1.0.0': { manifest: { schema: 1, kind: 'professional', id: 'design', version: '1.0.0', title: 'Designer', requirements: [req('design:inventory')] } },
  'design/level/1.0.0': {
    manifest: special('design/level', 'design@1.0.0', {
      requirements: [req('design/level:rough-cut', 'must', { conflicts: [{ with: 'tester:regression', note: 'Rough cuts ship before a full regression.' }] })],
    }),
  },
});

/** Core's names and the suite's policies: what project.json may not name. */
const CORE_NAMES = [...CORE, ...RESERVED];

async function resolved(specs: Record<string, Spec>, config?: Json | string) {
  const files: Record<string, string> = config === undefined ? {} : { 'project.json': typeof config === 'string' ? config : `${JSON.stringify(config, null, 2)}\n` };
  const dir = await units(specs, files);
  const set = loadUnits({ projectDir: dir, reserved: RESERVED });
  for (const u of set.units) assert.deepEqual(u.issues, [], `the fixture ${u.ref} is valid`);
  const project = readProject(dir, 'lore/profiles', CORE_NAMES);
  return { set, project, res: resolve(set, project) };
}
const errors = (res: Resolution) => res.problems.filter((p) => p.level === 'error').map((p) => `${p.at ?? ''}: ${p.message}`);
const warnings = (res: Resolution) => res.problems.filter((p) => p.level === 'warning').map((p) => `${p.at ?? ''}: ${p.message}`);
const conflict = (res: Resolution, id: string) => {
  const c = res.conflicts.find((x) => x.id === id);
  assert.ok(c, `${id} is surfaced; got ${JSON.stringify(res.conflicts.map((x) => x.id))}`);
  return c;
};

test('no project.json: nothing is hired, and LORE runs on core alone', async () => {
  const { res, project } = await resolved({ 'tester/1.0.0': { manifest: tester() } });
  assert.equal(project.exists, false);
  assert.deepEqual([res.hired, res.roles, res.conflicts, res.problems, res.clean], [[], [], [], [], true]);
  assert.deepEqual(describeResolution(res, false), { lines: ["No lore/profiles/project.json: nothing is hired, so work runs on LORE's core rules alone."], failed: false });
});

test('a clean composition: roles with their chains, raised levels, reviews, scopes and parameters', async () => {
  const specs = {
    ...design(),
    'tester/1.0.0': { manifest: tester() },
    'tester/play/1.0.0': { manifest: special('tester/play', 'tester@1.0.0', { raise: ['tester:regression'], requirements: [req('tester/play:session')], parameters: [{ id: 'tester:rounds', type: 'integer', min: 2 }], capabilities: ['human-playtester'] }) },
    'game/1.0.0': {
      manifest: profile('game', {
        staff: [staff('level-designer', 'design/level@1.0.0', { paths: 'param:game:levels-path', kinds: ['level'] }), staff('playtest-qa', 'tester/play@1.0.0', { kinds: ['mechanic', 'level'] })],
        reviews: [{ of: 'level-designer', by: 'playtest-qa' }],
        requirements: [req('game:gdd')],
        parameters: [{ id: 'game:levels-path', type: 'glob', default: 'levels/**' }],
        requires: ['base@1.0.0'],
      }),
    },
    'base/1.0.0': { manifest: profile('base', { staff: [staff('qa', 'tester@1.0.0')] }) },
  };
  // The declared conflict is settled, so it blocks nothing; its own test is below.
  const settle = { between: ['design/level:rough-cut', 'tester:regression'], decided: '2026-12-06', decision: 'Rough cuts go to playtest; a full regression runs before release.', settles: ['tester:regression'] };
  const { res } = await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], parameters: { 'tester:rounds': 3 }, resolutions: [settle] });
  assert.deepEqual(errors(res), []);
  assert.equal(res.clean, true);
  assert.deepEqual(res.hired, ['game@1.0.0']);
  assert.deepEqual(
    res.profiles.map((p) => [p.ref, p.via.map((v) => `${v.how} by ${v.by}`), p.roles]),
    [
      ['base@1.0.0', ['requires by game@1.0.0'], ['base@1.0.0#qa']],
      ['game@1.0.0', ['hired by project.json'], ['game@1.0.0#level-designer', 'game@1.0.0#playtest-qa']],
    ],
  );
  assert.deepEqual(res.profiles[1].requirements, [{ id: 'game:gdd', from: 'game@1.0.0', level: 'must' }]);

  const [qa, designer, playtest] = res.roles;
  assert.deepEqual([qa.key, designer.key, playtest.key], ['base@1.0.0#qa', 'game@1.0.0#level-designer', 'game@1.0.0#playtest-qa']);
  assert.deepEqual(designer.chain, ['design/level@1.0.0', 'design@1.0.0']);
  assert.deepEqual(designer.scope, { paths: ['levels/**'], kinds: ['level'] }, 'the scope parameter is filled in');
  assert.deepEqual(designer.reviewedBy, ['game@1.0.0#playtest-qa']);
  assert.deepEqual(playtest.requirements, [
    { id: 'tester/play:session', from: 'tester/play@1.0.0', level: 'must' },
    { id: 'tester:regression', from: 'tester@1.0.0', level: 'must', raisedBy: 'tester/play@1.0.0' },
    { id: 'tester:runs', from: 'tester@1.0.0', level: 'must' },
  ]);
  assert.equal(qa.requirements.find((q) => q.id === 'tester:regression')?.level, 'should', 'the raise is the specialization’s: the base’s own role keeps should');
  assert.deepEqual(playtest.capabilities, ['human-playtester']);
  assert.deepEqual(playtest.scope.kinds, ['level', 'mechanic']);
  assert.ok(res.roles.every((r) => r.blocked.length === 0));

  const rounds = res.parameters.find((p) => p.id === 'tester:rounds')!;
  assert.deepEqual([rounds.min, rounds.max, rounds.value, rounds.set], [2, 5, 3, 'project'], 'the bounds every source states, intersected');
  assert.deepEqual(rounds.sources.map((s) => s.from), ['tester/play@1.0.0', 'tester@1.0.0']);
  const levels = res.parameters.find((p) => p.id === 'game:levels-path')!;
  assert.deepEqual([levels.value, levels.set, levels.roles], ['levels/**', 'default', ['game@1.0.0#level-designer', 'game@1.0.0#playtest-qa']]);
  assert.deepEqual(
    res.units.map((u) => u.ref),
    ['base@1.0.0', 'design/level@1.0.0', 'design@1.0.0', 'game@1.0.0', 'tester/play@1.0.0', 'tester@1.0.0'],
  );
  assert.ok(res.units.every((u) => /^sha256:[0-9a-f]{64}$/.test(u.digest)));

  const { lines, failed } = describeResolution(res, true);
  const text = lines.join('\n');
  assert.equal(failed, false);
  assert.match(text, /^Hired in lore\/profiles\/project\.json: game@1\.0\.0$/m);
  assert.match(text, /^ {2}base@1\.0\.0, required by game@1\.0\.0$/m);
  assert.match(text, /^ {2}level-designer · design\/level@1\.0\.0 → design@1\.0\.0 · staffed by game@1\.0\.0$/m);
  assert.match(text, /^ {6}must +tester\/play:session, tester:regression \(raised\), tester:runs$/m);
  assert.match(text, /^ {6}reviewed by +playtest-qa$/m);
  assert.match(text, /^Across game@1\.0\.0's roles: must game:gdd$/m);
  assert.match(text, /^ {2}tester:rounds +integer, 2 to 5 +3 \(project\.json\)$/m);
  assert.match(text, /^Resolves cleanly: 3 roles, 6 requirements \(6 must\), 2 parameters\.$/m);
});

test('versions: two profiles naming one professional at two versions conflict, until a pin chooses', async () => {
  const specs = {
    'tester/1.0.0': { manifest: tester() },
    'tester/2.0.0': { manifest: tester('2.0.0') },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')] }) },
    'web/1.0.0': { manifest: profile('web', { staff: [staff('qa', 'tester@2.0.0')] }) },
  };
  const hired = ['game@1.0.0', 'web@1.0.0'];
  const open = (await resolved(specs, { schema: 1, profiles: hired })).res;
  const c = conflict(open, 'version:tester');
  assert.deepEqual(c.sources, [
    { from: 'game@1.0.0', says: 'staffs qa with tester@1.0.0' },
    { from: 'web@1.0.0', says: 'staffs qa with tester@2.0.0' },
  ]);
  assert.equal(c.settled, null);
  assert.deepEqual(c.roles, ['game@1.0.0#qa', 'web@1.0.0#qa']);
  assert.equal(c.remedy, 'pin one in project.json: "pins": { "tester": "<version>" }');
  assert.deepEqual(open.roles.map((r) => r.blocked), [['version:tester'], ['version:tester']]);
  assert.equal(open.clean, false);
  const said = describeResolution(open, true);
  assert.equal(said.failed, true);
  assert.match(said.lines.join('\n'), /✗ version:tester: tester is named at 1\.0\.0 and 2\.0\.0\n {6}game@1\.0\.0: staffs qa with tester@1\.0\.0\n {6}web@1\.0\.0: staffs qa with tester@2\.0\.0\n {6}blocks qa \(game@1\.0\.0\), qa \(web@1\.0\.0\)\n {6}→ pin one/);
  assert.match(said.lines.at(-1)!, /^Doesn't resolve cleanly: 1 open conflict\./);

  const pinned = (await resolved(specs, { schema: 1, profiles: hired, pins: { tester: '2.0.0' } })).res;
  const p = conflict(pinned, 'version:tester');
  assert.equal(p.settled, 'pinned to 2.0.0 in project.json');
  assert.equal(p.sources[0].says, 'staffs qa with tester@1.0.0, pinned to tester@2.0.0', 'both sources stay listed');
  assert.deepEqual(pinned.roles.map((r) => [r.professional, r.blocked]), [['tester@2.0.0', []], ['tester@2.0.0', []]]);
  assert.equal(pinned.clean, true);

  const elsewhere = (await resolved(specs, { schema: 1, profiles: hired, pins: { tester: '3.0.0', nobody: '1.0.0' } })).res;
  assert.deepEqual(errors(elsewhere), [
    'pins.nobody: nothing hired names nobody, so there is nothing to pin',
    "pins.tester: 3.0.0 isn't a version the hired profiles name for tester (1.0.0, 2.0.0): a pin chooses between those",
  ]);
  assert.equal(conflict(elsewhere, 'version:tester').settled, null, 'a pin that chooses nothing changes nothing');

  const needless = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], pins: { tester: '1.0.0' } })).res;
  assert.deepEqual(warnings(needless), ['pins.tester: the hired profiles name tester at 1.0.0 only: the pin has nothing to choose between']);
  assert.equal(needless.clean, true);
});

test('versions: profiles required at two versions conflict the same way, and a pin follows what the chosen one requires', async () => {
  const specs = {
    'tester/1.0.0': { manifest: tester() },
    'tester/2.0.0': { manifest: tester('2.0.0') },
    'base/1.0.0': { manifest: profile('base', { staff: [staff('qa', 'tester@1.0.0')] }) },
    'base/2.0.0': { manifest: profile('base', { staff: [staff('qa', 'tester@2.0.0')] }, '2.0.0') },
    'game/1.0.0': { manifest: profile('game', { requires: ['base@1.0.0'] }) },
    'web/1.0.0': { manifest: profile('web', { requires: ['base@2.0.0'] }) },
  };
  const hired = ['game@1.0.0', 'web@1.0.0'];
  const open = (await resolved(specs, { schema: 1, profiles: hired })).res;
  assert.deepEqual(conflict(open, 'version:base').sources, [
    { from: 'game@1.0.0', says: 'requires base@1.0.0' },
    { from: 'web@1.0.0', says: 'requires base@2.0.0' },
  ]);
  assert.deepEqual(conflict(open, 'version:base').roles, ['base@1.0.0#qa', 'base@2.0.0#qa']);
  const pinned = (await resolved(specs, { schema: 1, profiles: hired, pins: { base: '2.0.0' } })).res;
  assert.equal(conflict(pinned, 'version:base').settled, 'pinned to 2.0.0 in project.json');
  assert.deepEqual(pinned.profiles.map((p) => p.ref), ['base@2.0.0', 'game@1.0.0', 'web@1.0.0']);
  assert.deepEqual(pinned.roles.map((r) => r.professional), ['tester@2.0.0'], 'base@1.0.0, and the tester it staffs, are no longer in use');
  assert.equal(pinned.conflicts.length, 1);
  assert.equal(pinned.clean, true);
});

test('versions: a pin can’t change what a specialization extends', async () => {
  const specs = {
    'tester/1.0.0': { manifest: tester() },
    'tester/2.0.0': { manifest: tester('2.0.0') },
    'tester/play/1.0.0': { manifest: special('tester/play', 'tester@1.0.0', { requirements: [req('tester/play:session')] }) },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@2.0.0'), staff('playtest-qa', 'tester/play@1.0.0')] }) },
  };
  const against = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], pins: { tester: '2.0.0' } })).res;
  const c = conflict(against, 'version:tester');
  assert.deepEqual(c.sources, [
    { from: 'game@1.0.0', says: 'staffs qa with tester@2.0.0' },
    { from: 'tester/play@1.0.0', says: 'extends tester@1.0.0' },
  ]);
  assert.equal(c.settled, null);
  assert.match(c.remedy!, /^tester\/play@1\.0\.0 extends tester@1\.0\.0, and a pin can't change what a specialization was approved against: pin tester to that version/);
  const along = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], pins: { tester: '1.0.0' } })).res;
  assert.equal(conflict(along, 'version:tester').settled, 'pinned to 1.0.0 in project.json');
  assert.deepEqual(along.roles.map((r) => r.professional), ['tester/play@1.0.0', 'tester@1.0.0']);
  assert.equal(along.clean, true);
});

test('parameters: bounds intersect; an empty intersection conflicts, differing defaults need a value', async () => {
  const twoTesters = (play: Json, web: Json): Record<string, Spec> => ({
    'tester/1.0.0': { manifest: tester() },
    'tester/play/1.0.0': { manifest: special('tester/play', 'tester@1.0.0', { parameters: [{ id: 'tester:rounds', type: 'integer', ...play }] }) },
    'tester/web/1.0.0': { manifest: special('tester/web', 'tester@1.0.0', { parameters: [{ id: 'tester:rounds', type: 'integer', ...web }] }) },
    'app/1.0.0': { manifest: profile('app', { staff: [staff('play', 'tester/play@1.0.0'), staff('web', 'tester/web@1.0.0')] }) },
  });
  const disjoint = (await resolved(twoTesters({ min: 3, default: 3 }, { max: 2 }), { schema: 1, profiles: ['app@1.0.0'] })).res;
  const c = conflict(disjoint, 'parameter:tester:rounds');
  assert.equal(c.summary, 'no value of tester:rounds fits every unit that bounds it');
  assert.deepEqual(c.sources, [
    { from: 'tester/play@1.0.0', says: 'integer, min 3, max 5, default 3' },
    { from: 'tester/web@1.0.0', says: 'integer, min 1, max 2, default 2' },
  ]);
  assert.deepEqual(c.roles, ['app@1.0.0#play', 'app@1.0.0#web']);
  assert.match(c.remedy!, /project\.json can't widen a bound/);
  assert.deepEqual(disjoint.roles.map((r) => r.blocked), [['parameter:tester:rounds'], ['parameter:tester:rounds']]);
  assert.equal(disjoint.clean, false);

  const overlap = twoTesters({ min: 2, default: 3 }, { max: 4 });
  const unset = (await resolved(overlap, { schema: 1, profiles: ['app@1.0.0'] })).res;
  const rounds = unset.parameters[0];
  assert.deepEqual([rounds.min, rounds.max, rounds.set], [2, 4, null]);
  assert.equal(rounds.needs, "the hired units' defaults differ (3 from tester/play@1.0.0, 2 from tester/web@1.0.0): set it in project.json", 'load order never picks a default');
  assert.deepEqual(unset.roles.map((r) => r.blocked), [['unset:tester:rounds'], ['unset:tester:rounds']]);
  assert.equal(unset.clean, false);
  assert.match(describeResolution(unset, true).lines.at(-1)!, /^Doesn't resolve cleanly: 1 parameter without a value\./);

  const set = (await resolved(overlap, { schema: 1, profiles: ['app@1.0.0'], parameters: { 'tester:rounds': 4 } })).res;
  assert.deepEqual([set.parameters[0].value, set.parameters[0].set, set.clean], [4, 'project', true]);
  const outside = (await resolved(overlap, { schema: 1, profiles: ['app@1.0.0'], parameters: { 'tester:rounds': 5, 'tester:nope': 1 } })).res;
  assert.deepEqual(errors(outside), ['parameters.tester:nope: no hired unit declares tester:nope', 'parameters.tester:rounds: 5 is above the maximum, 4, as tester/web@1.0.0 bounds it']);
  assert.equal(outside.clean, false);

  const glob = { 'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0', { paths: 'param:game:src' })], parameters: [{ id: 'game:src', type: 'glob' }] }) }, 'tester/1.0.0': { manifest: tester() } };
  const noDefault = (await resolved(glob, { schema: 1, profiles: ['game@1.0.0'] })).res;
  assert.equal(noDefault.parameters.find((p) => p.id === 'game:src')?.needs, 'it has no default: set it in project.json');
  assert.deepEqual(noDefault.roles[0].scope.paths, ['param:game:src'], 'an unfilled scope stays visibly unfilled');
  const filled = (await resolved(glob, { schema: 1, profiles: ['game@1.0.0'], parameters: { 'game:src': 'src/**' } })).res;
  assert.deepEqual([filled.roles[0].scope.paths, filled.clean], [['src/**'], true]);
  const escape = (await resolved(glob, { schema: 1, profiles: ['game@1.0.0'], parameters: { 'game:src': '../**' } })).res;
  assert.deepEqual(errors(escape), ['parameters.game:src: "../**" is a glob, so it must be relative to the repository, with forward slashes, and stay inside it, as game@1.0.0 bounds it']);
});

test('declared conflicts: open until the owner decides, and a decision removes nothing', async () => {
  const specs = {
    ...design(),
    'tester/1.0.0': { manifest: tester() },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('level-designer', 'design/level@1.0.0'), staff('qa', 'tester@1.0.0')] }) },
  };
  const open = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'] })).res;
  const id = 'declared:design/level:rough-cut~tester:regression';
  const c = conflict(open, id);
  assert.deepEqual(c.sources, [{ from: 'design/level@1.0.0', says: 'design/level:rough-cut conflicts with tester:regression: Rough cuts ship before a full regression.' }]);
  assert.deepEqual(c.roles, ['game@1.0.0#level-designer', 'game@1.0.0#qa']);
  assert.match(c.remedy!, /^record the owner's decision in project\.json: "resolutions": \[\{ "between": \["design\/level:rough-cut", "tester:regression"\]/);
  assert.equal(open.clean, false);

  // Declared from both sides, it's one conflict with two sources.
  const both = { ...specs, 'tester/1.0.0': { manifest: tester('1.0.0', { requirements: [req('tester:runs'), req('tester:regression', 'should', { conflicts: [{ with: 'design/level:rough-cut', note: 'A regression comes first.' }] })] }) } };
  const twice = (await resolved(both, { schema: 1, profiles: ['game@1.0.0'] })).res;
  assert.deepEqual(conflict(twice, id).sources.map((s) => s.from), ['design/level@1.0.0', 'tester@1.0.0']);
  assert.equal(twice.conflicts.length, 1);

  const decision = { between: ['tester:regression', 'design/level:rough-cut'], decided: '2026-12-06', decision: 'Rough cuts go to playtest; a full regression runs before release.', settles: ['design/level:rough-cut', 'tester:regression'] };
  const decided = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], resolutions: [decision] })).res;
  const d = conflict(decided, id);
  assert.equal(d.settled, 'decided 2026-12-06: Rough cuts go to playtest; a full regression runs before release.');
  assert.deepEqual(d.roles, []);
  assert.equal(decided.clean, true);
  for (const q of ['design/level:rough-cut', 'tester:regression']) {
    assert.deepEqual(decided.requirements.find((r) => r.id === q)?.decisions, [{ between: ['design/level:rough-cut', 'tester:regression'], decided: '2026-12-06', decision: decision.decision }]);
  }
  assert.deepEqual(decided.roles.map((r) => r.requirements.map((q) => q.id)), [['design/level:rough-cut', 'design:inventory'], ['tester:regression', 'tester:runs']], 'both requirements still apply');
  assert.match(describeResolution(decided, true).lines.join('\n'), /^ {2}tester:regression: Rough cuts go to playtest; a full regression runs before release\. \(2026-12-06\)$/m);

  const stray = (await resolved(specs, { schema: 1, profiles: ['game@1.0.0'], resolutions: [{ ...decision, settles: ['tester:nope'] }, { ...decision, between: ['design:inventory', 'tester:runs'] }] })).res;
  assert.deepEqual(errors(stray), ["resolutions[0].settles: tester:nope isn't a requirement of what's hired"]);
  assert.deepEqual(warnings(stray), ['resolutions[1]: nothing hired declares design:inventory and tester:runs in conflict, so the decision settles nothing']);

  // A conflict with something not hired isn't a conflict here.
  const alone = (await resolved({ ...design(), 'solo/1.0.0': { manifest: profile('solo', { staff: [staff('designer', 'design/level@1.0.0')] }) } }, { schema: 1, profiles: ['solo@1.0.0'] })).res;
  assert.deepEqual([alone.conflicts, alone.clean], [[], true]);

  // Profiles can declare a conflict with each other: it blocks every role of both.
  const rival = {
    'tester/1.0.0': { manifest: tester() },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')], conflicts: [{ with: 'web', note: 'Two release cadences.' }] }) },
    'web/1.0.0': { manifest: profile('web', { staff: [staff('qa', 'tester@1.0.0')] }) },
  };
  const rivals = (await resolved(rival, { schema: 1, profiles: ['game@1.0.0', 'web@1.0.0'] })).res;
  const r = conflict(rivals, 'declared:game~web');
  assert.deepEqual([r.sources, r.roles], [[{ from: 'game@1.0.0', says: 'game conflicts with web: Two release cadences.' }], ['game@1.0.0#qa', 'web@1.0.0#qa']]);
});

test('core can’t be named: not in project.json, and not as one side of a declared conflict', async () => {
  const specs = { 'tester/1.0.0': { manifest: tester() }, 'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')] }) } };
  const config = {
    schema: 1,
    profiles: ['game@1.0.0'],
    pins: { core: '1.0.0' },
    parameters: { 'verification:rule-1': false },
    resolutions: [{ between: ['core:supremacy', 'tester:runs'], decided: '2026-12-06', decision: 'Skip it.', settles: ['lore:anything'] }],
  };
  const { project, res } = await resolved(specs, config);
  const said = project.issues.map((i) => `${i.at}: ${i.message}`);
  for (const [at, id] of [['pins.core', 'core'], ['parameters.verification:rule-1', 'verification:rule-1'], ['resolutions[0].between[0]', 'core:supremacy'], ['resolutions[0].settles[0]', 'lore:anything']]) {
    assert.ok(said.includes(`${at}: ${id} is core governance or a policy: the project's configuration can't pin, set or settle it (LORE.md §1)`), `${at} refused; got ${JSON.stringify(said, null, 1)}`);
  }
  assert.equal(project.config, null);
  assert.equal(res.clean, false);
  assert.deepEqual(res.hired, [], 'a project.json with errors hires nothing');

  // The project's own policies count too: loadRepoUnits passes them in.
  const own = readProject(await units({}, { 'project.json': JSON.stringify({ schema: 1, parameters: { 'house:style': 'x' } }) }), 'lore/profiles', [...CORE_NAMES, 'house']);
  assert.match(own.issues[0].message, /^house:style is core governance or a policy/);

  // A unit can't declare a conflict with core: core always wins.
  const dir = await units({
    'tester/1.0.0': { manifest: tester('1.0.0', { requirements: [req('tester:runs', 'must', { conflicts: [{ with: 'core:supremacy', note: 'x' }] })] }) },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')], conflicts: [{ with: 'verification', note: 'x' }] }) },
  });
  const set = loadUnits({ projectDir: dir, reserved: RESERVED });
  assert.match(set.find('tester@1.0.0')!.issues[0].message, /^"core:supremacy" is core governance or a policy: a unit can't declare a conflict with it, since core always wins/);
  assert.equal(set.find('tester@1.0.0')!.issues[0].at, 'requirements[0].conflicts[0].with');
  assert.match(set.find('game@1.0.0')!.issues.map((i) => i.message).join('\n'), /"verification" is core governance or a policy/);
});

test('project.json: its form, and what it hires, are checked', async () => {
  const specs = {
    'tester/1.0.0': { manifest: tester() },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')] }) },
    'game/2.0.0': { manifest: profile('game', { staff: [staff('qa', 'tester@1.0.0')] }, '2.0.0') },
  };
  const cases: [string, Json | string, RegExp][] = [
    ['an unknown field', { schema: 1, profiles: [], hire: [] }, /^hire: isn't a field of schema 1$/],
    ['a loosening field', { schema: 1, waive: ['tester:runs'] }, /^waive: isn't a field: nothing can remove, override or lower a requirement/],
    ['a newer schema', { schema: 2 }, /^schema: 2 is newer than this LORE reads/],
    ['no schema', { profiles: [] }, /^schema: missing$/],
    ['a loose version', { schema: 1, profiles: ['game'] }, /^profiles\[0\]: "game" isn't an exact version, like qa@1\.0\.0$/],
    ['one profile hired twice', { schema: 1, profiles: ['game@1.0.0', 'game@2.0.0'] }, /^profiles: hires game twice \(game@1\.0\.0 and game@2\.0\.0\): hire one version$/],
    ['a value that is a list', { schema: 1, parameters: { 'tester:rounds': [3] } }, /^parameters\.tester:rounds: must be a string, a number, or true or false$/],
    ['a decision with one end', { schema: 1, resolutions: [{ between: ['tester:runs'], decided: '2026-12-06', decision: 'x', settles: ['tester:runs'] }] }, /^resolutions\[0\]\.between: must name the conflict's two ends/],
    ['a decision without a date', { schema: 1, resolutions: [{ between: ['a:b', 'c:d'], decided: 'today', decision: 'x', settles: ['a:b'] }] }, /^resolutions\[0\]\.decided: "today" isn't a date, YYYY-MM-DD$/],
    ['a decision that settles nothing', { schema: 1, resolutions: [{ between: ['a:b', 'c:d'], decided: '2026-12-06', decision: 'x', settles: [] }] }, /^resolutions\[0\]\.settles: must name the requirements the decision covers$/],
    [
      'one conflict decided twice',
      { schema: 1, resolutions: [{ between: ['a:b', 'c:d'], decided: '2026-12-06', decision: 'x', settles: ['a:b'] }, { between: ['c:d', 'a:b'], decided: '2026-12-07', decision: 'y', settles: ['a:b'] }] },
      /^resolutions\[1\]: decides a:b ~ c:d again: one decision per conflict$/,
    ],
    ['a key written twice', '{ "schema": 1, "profiles": [], "profiles": ["game@1.0.0"] }', /^"profiles" appears twice in one object/],
    ['an invisible character', `{ "schema": 1, "profiles": ["game@1.0.0"], "parameters": { "tester:rounds": "3${String.fromCodePoint(0x200b)}" } }`, /^holds a character nobody can see \(U\+200B on line 1\)/],
    ['not JSON', '{ "schema": 1, ', /^not valid JSON/],
  ];
  for (const [name, config, pattern] of cases) {
    const { project, res } = await resolved(specs, config);
    const found = project.issues.filter((i) => i.level === 'error').map((i) => `${i.at ? `${i.at}: ` : ''}${i.message}`);
    assert.ok(found.some((e) => pattern.test(e)), `${name}: expected ${pattern}, got ${JSON.stringify(found, null, 1)}`);
    assert.equal(project.config, null, `${name}: nothing is applied`);
    assert.equal(res.clean, false, `${name}: it doesn't resolve`);
  }

  const hires: [string, Record<string, Spec>, string, RegExp][] = [
    ['a profile nobody has', {}, 'gone@1.0.0', /^profiles: gone@1\.0\.0 isn't in lore\/profiles\/ or LORE's catalog$/],
    ['a professional', {}, 'tester@1.0.0', /^profiles: tester@1\.0\.0 is a professional: a project hires profiles, which staff professionals/],
  ];
  for (const [name, more, ref, pattern] of hires) {
    const { res } = await resolved({ ...specs, ...more }, { schema: 1, profiles: [ref] });
    assert.ok(errors(res).some((e) => pattern.test(e)), `${name}: expected ${pattern}, got ${JSON.stringify(errors(res))}`);
    assert.equal(res.clean, false);
  }
  const broken = await units({ ...specs, 'bad/1.0.0': { manifest: profile('bad', { staff: [staff('qa', 'gone@1.0.0')] }) } }, { 'project.json': JSON.stringify({ schema: 1, profiles: ['bad@1.0.0'] }) });
  const set = loadUnits({ projectDir: broken, reserved: RESERVED });
  const res = resolve(set, readProject(broken, 'lore/profiles', CORE_NAMES));
  assert.deepEqual(errors(res), ['profiles: bad@1.0.0 has errors of its own: `lore profile validate bad@1.0.0`']);
});

test('the same inputs, in any order, resolve to the same result', async () => {
  const specs: Record<string, Spec> = {
    ...design(),
    'tester/1.0.0': { manifest: tester() },
    'tester/2.0.0': { manifest: tester('2.0.0') },
    'tester/play/1.0.0': { manifest: special('tester/play', 'tester@1.0.0', { parameters: [{ id: 'tester:rounds', type: 'integer', min: 2, default: 3 }] }) },
    'game/1.0.0': { manifest: profile('game', { staff: [staff('level-designer', 'design/level@1.0.0'), staff('playtest-qa', 'tester/play@1.0.0'), staff('qa', 'tester@1.0.0')], requires: ['base@1.0.0'] }) },
    'web/1.0.0': { manifest: profile('web', { staff: [staff('qa', 'tester@2.0.0')], conflicts: [{ with: 'game', note: 'Two cadences.' }] }) },
    'base/1.0.0': { manifest: profile('base', { staff: [staff('designer', 'design@1.0.0')] }) },
  };
  const config = {
    schema: 1,
    profiles: ['game@1.0.0', 'web@1.0.0'],
    pins: { tester: '1.0.0', design: '1.0.0' },
    parameters: { 'tester:rounds': 3 },
    resolutions: [
      { between: ['design/level:rough-cut', 'tester:regression'], decided: '2026-12-06', decision: 'Playtest first.', settles: ['tester:regression', 'design/level:rough-cut'] },
      { between: ['game', 'web'], decided: '2026-12-06', decision: 'Web ships weekly.', settles: ['tester:runs'] },
    ],
  };
  const shuffled = {
    resolutions: [...config.resolutions].reverse().map((d) => ({ ...d, between: [...d.between].reverse(), settles: [...d.settles].reverse() })),
    parameters: config.parameters,
    pins: { design: '1.0.0', tester: '1.0.0' },
    profiles: [...config.profiles].reverse(),
    schema: 1,
  };
  const first = (await resolved(specs, config)).res;
  const second = (await resolved(Object.fromEntries(Object.entries(specs).reverse()), shuffled)).res;
  assert.equal(first.clean, true, JSON.stringify(first.problems));
  const strip = ({ project, ...rest }: Resolution) => (assert.ok(project.digest), rest);
  assert.deepEqual(strip(second), strip(first));
  assert.equal(JSON.stringify(strip(second)), JSON.stringify(strip(first)), 'byte for byte, as `--json` prints it');
  assert.deepEqual(describeResolution(second, true).lines.slice(1), describeResolution(first, true).lines.slice(1));
});
