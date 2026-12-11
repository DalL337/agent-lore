// Staffing in `lore init`, slice 4 (docs/plans/profile-system.md): discovery
// from declared signals only, one scratch repository per state it can find
// (nothing matches, a file signal, a dependency signal, a profile the
// project wrote, hired and waiting, active, suspended); recommendations with
// their evidence, gaps and open decisions; choosing profiles; and the hire
// as a plan change, which --dry-run, check and uninstall cover like any other.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { applyPlan, checkRepo, describePlan, InitError, pending, planInit } from '../server/init.ts';
import { hire as hireProfiles } from '../server/profiles/authoring.ts';
import { activate, approve, suspend, type Gate } from '../server/profiles/lifecycle.ts';
import { globMatcher } from '../server/profiles/glob.ts';
import { describeStaffing, discover, hireChoices, hireHint, hireText, pickProfiles } from '../server/profiles/staffing.ts';
import { loadRepoUnits, type RepoUnits } from '../server/profiles/units.ts';
import { staffView } from '../server/staff.ts';
import { planUninstall } from '../server/uninstall.ts';
import { cleanup, emptyRepo } from './helpers.ts';
import { SUITE, units, type Json } from './profile-fixtures.ts';

after(cleanup);

const req = (id: string, level = 'must'): Json => ({ id, level, text: `${id} holds.`, check: 'evidence', basis: 'assumption' });
const professional = (id: string, extra: Json = {}): Json => ({ schema: 1, kind: 'professional', id, version: '1.0.0', title: id, requirements: [req(`${id}:works`)], ...extra });
const profile = (id: string, version: string, extra: Json): Json => ({ schema: 1, kind: 'profile', id, version, title: id[0].toUpperCase() + id.slice(1), ...extra });

const game = profile('game', '1.0.0', {
  signals: [{ file: 'project.godot' }, { file: '**/*.uproject' }, { manifest: 'package.json', dependency: 'phaser' }],
  staff: [
    { role: 'playtest', professional: 'tester/play@1.0.0', scope: { kinds: ['build'] } },
    { role: 'levels', professional: 'artist@1.0.0', scope: { paths: 'param:game:levels' } },
  ],
  reviews: [{ of: 'levels', by: 'playtest' }],
  parameters: [{ id: 'game:levels', type: 'glob', text: 'Where the levels live.' }],
  limitations: 'Assumes one game per repository.',
});
const web = profile('web', '1.0.0', { signals: [{ manifest: 'package.json', dependency: 'react' }], staff: [{ role: 'qa', professional: 'tester@1.0.0', scope: { paths: ['src/**'] } }] });
const docs = profile('docs', '1.0.0', { staff: [{ role: 'editor', professional: 'artist@1.0.0', scope: { kinds: ['page'] } }] });

/** A catalog: tester (base) and tester/play (refined), artist (base); profiles game, web, and docs, which declares no signals. */
const catalog = await units({
  'tester/1.0.0': { manifest: professional('tester') },
  'tester/play/1.0.0': { manifest: professional('tester/play', { extends: 'tester@1.0.0' }) },
  'artist/1.0.0': { manifest: professional('artist') },
  'game/1.0.0': { manifest: game },
  'web/1.0.0': { manifest: web },
  'docs/1.0.0': { manifest: docs },
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });

/** A repository with `files` committed, and `loose` written but not committed. */
async function repo(files: Record<string, string> = {}, loose: Record<string, string> = {}): Promise<string> {
  const dir = await emptyRepo();
  git(dir, 'init', '-q', '-b', 'main');
  const put = async (all: Record<string, string>) => {
    for (const [rel, text] of Object.entries(all)) {
      await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await writeFile(path.join(dir, rel), text);
    }
  };
  await put(files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  await put(loose);
  return dir;
}

const load = (root: string, from = catalog): RepoUnits => loadRepoUnits({ repo: root, catalogDir: from, suiteDir: SUITE });
const text = (lines: string[]) => lines.join('\n');
const status = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all').trim();
const hire = (root: string, config: Json) => writeFile(path.join(root, 'lore', 'profiles', 'project.json'), `${JSON.stringify({ schema: 1, ...config }, null, 2)}\n`);
const owner: Gate = { terminal: true, ask: async (q) => /Type "([^"]+)"/.exec(q)?.[1] ?? '' };
const agent: Gate = { terminal: false, ask: async () => assert.fail('a shell without a terminal is never asked') };
const act = (root: string, gate: Gate) => ({ set: load(root), gate });

test('globs: anchored at the root; * within a name, ** across folders, dir/ for all under it; the rest is literal', () => {
  const m = (glob: string, file: string) => globMatcher(glob)(file);
  assert.ok(m('project.godot', 'project.godot') && !m('project.godot', 'game/project.godot'));
  assert.ok(m('**/*.uproject', 'Game.uproject') && m('**/*.uproject', 'a/b/Game.uproject'));
  assert.ok(!m('*.uproject', 'a/Game.uproject'));
  assert.ok(m('scenes/*.tscn', 'scenes/a.tscn') && !m('scenes/*.tscn', 'scenes/x/a.tscn'));
  assert.ok(m('scenes/**/*.tscn', 'scenes/a.tscn') && m('scenes/**/*.tscn', 'scenes/x/y/a.tscn'));
  assert.ok(m('levels/', 'levels/one.json') && !m('levels/', 'levels'));
  assert.ok(m('src/**', 'src/a/b.ts') && !m('src/**', 'srcx/a.ts'));
  assert.ok(m('*.{ts,tsx}', 'a.tsx') && !m('*.{ts,tsx}', 'a.js'));
  assert.ok(m('a?.md', 'ab.md') && !m('a?.md', 'a/.md'));
  assert.ok(m('c++/(x)[1].md', 'c++/(x)[1].md') && !m('a.md', 'aXmd'), 'no regular expression gets through');
  assert.ok(m('{a', '{a'), 'an unclosed brace is a brace');
  assert.ok(!m('README.md', 'readme.md'), "case-sensitive, as git's paths are");
  assert.ok(m('./docs/*.md', 'docs/a.md') && m('**', 'any/path/at/all') && m('a/**/**/b', 'a/x/b'));
});

test('nothing matches: core only, unless the owner names one; the profiles there are are listed', async () => {
  const root = await repo({ 'README.md': '# app\n' });
  const s = discover(load(root));
  assert.deepEqual(s.recommended, []);
  assert.deepEqual(s.others.map((o) => o.ref), ['docs@1.0.0', 'game@1.0.0', 'web@1.0.0']);
  const said = text(describeStaffing(s));
  assert.match(said, /^Staffing: nothing here matches a profile's signals \(1 file read\), so this repository stays core only unless you choose one\.$/m);
  assert.match(said, /^ {2}Profiles you can hire: docs@1\.0\.0 \(Docs\), game@1\.0\.0 \(Game\), web@1\.0\.0 \(Web\)$/m);
  assert.match(said, /LORE sees only what a profile declares: work that no profile covers runs on the core rules alone\./);
  assert.deepEqual(hireChoices(s).map((c) => c.label), ['core only', 'choose…'], 'core only comes first: it is the default');
  assert.equal(hireHint(s), null, 'with nothing recommended, a script is told nothing to run');

  const bare = await units({ 'tester/1.0.0': { manifest: professional('tester') } });
  const none = discover(load(root, bare));
  assert.deepEqual(describeStaffing(none), ["Staffing: core only. No profile is available to hire yet (`lore profile list` shows what there is)."]);
  assert.deepEqual(hireChoices(none), [], 'nothing to choose, so nothing is asked');
});

test('a file signal: recommended with the files behind it, its staff, its gaps, and what is left to decide', async () => {
  const root = await repo({ 'project.godot': '[gd]\n', 'scenes/a.tscn': '', 'README.md': '' });
  const s = discover(load(root));
  assert.equal(s.recommended.length, 1);
  const [c] = s.recommended;
  assert.equal(c.ref, 'game@1.0.0');
  assert.equal(c.from, "LORE's catalog");
  assert.deepEqual(c.evidence.map((e) => [e.signal, e.files]), [['project.godot', ['project.godot']]]);
  assert.deepEqual(c.unseen, ['**/*.uproject', 'package.json depends on phaser']);
  assert.deepEqual(c.staff, [{ role: 'levels', professional: 'artist@1.0.0' }, { role: 'playtest', professional: 'tester/play@1.0.0' }]);
  assert.deepEqual(c.reviews, ['playtest reviews levels']);
  assert.deepEqual(c.gaps, ['levels is artist@1.0.0, a base professional: nothing in it is refined for this kind of work'], 'a refined professional is no gap');
  assert.deepEqual(c.decide, ['game:levels: it has no default: set it in project.json']);
  assert.deepEqual(c.blocked, []);

  const said = text(describeStaffing(s));
  assert.match(said, /^Staffing: what this repository shows \(evidence, not facts; 3 files read\)$/m);
  assert.match(said, /^ {2}game@1\.0\.0 · Game · LORE's catalog\n {4}seen: project\.godot\n {4}not seen: \*\*\/\*\.uproject · package\.json depends on phaser\n {4}staff: levels \(artist@1\.0\.0\) · playtest \(tester\/play@1\.0\.0\)\n {4}reviews: playtest reviews levels\n {4}gap: levels is artist@1\.0\.0, a base professional/m);
  assert.match(said, /^ {4}to decide: game:levels: it has no default: set it in project\.json\n {4}limits: Assumes one game per repository\.$/m);
  assert.match(said, /^ {2}Not matched here: docs@1\.0\.0, web@1\.0\.0$/m);
  assert.deepEqual(hireChoices(s).map((c) => c.label), ['core only', 'game@1.0.0', 'choose…']);
  assert.match(hireHint(s)!, /`lore init --profiles game` selects it, and the owner approves at a terminal or in the owner HUD \(`lore hud --owner`\); `--core-only` says no\./);
});

test('a dependency signal: read from a JSON manifest’s dependency lists, and nowhere else in it', async () => {
  const both = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '^19' }, devDependencies: { phaser: '^3' } }) });
  const s = discover(load(both));
  assert.deepEqual(s.recommended.map((c) => c.ref), ['game@1.0.0', 'web@1.0.0'], 'as well borne out, so by id');
  assert.match(text(describeStaffing(s)), /^ {4}seen: package\.json depends on react$/m);
  assert.deepEqual(hireChoices(s).map((c) => c.label), ['core only', 'game@1.0.0', 'web@1.0.0', 'all 2 recommended', 'choose…']);

  const elsewhere = await repo({ 'package.json': JSON.stringify({ description: 'react', scripts: { phaser: 'phaser' }, keywords: ['react'] }) });
  assert.deepEqual(discover(load(elsewhere)).recommended, [], 'a name in a script or a description is no dependency');

  const broken = await repo({ 'package.json': '{ "dependencies": ' });
  const b = discover(load(broken));
  assert.deepEqual(b.recommended, []);
  assert.deepEqual(b.notes, ["package.json isn't valid JSON, or can't be read, so the dependencies in it weren't read"]);
  assert.match(text(describeStaffing(b)), /^ {2}! package\.json isn't valid JSON/m);
});

test('a manifest that is a link is never followed: it could point outside the repository', async (t) => {
  const outside = await emptyRepo();
  await writeFile(path.join(outside, 'package.json'), JSON.stringify({ dependencies: { react: '1' } }));
  const root = await repo();
  try {
    await symlink(path.join(outside, 'package.json'), path.join(root, 'package.json'), 'file');
  } catch {
    t.skip('making a link needs rights this account lacks (Windows without developer mode)');
    return;
  }
  const s = discover(load(root));
  assert.deepEqual(s.recommended, []);
  assert.deepEqual(s.notes, ["package.json is a link, which LORE doesn't follow, so the dependencies in it weren't read"]);
});

test("evidence: untracked files count; what git ignores and LORE's own folders never do", async () => {
  const root = await repo(
    { '.gitignore': 'build/\n' },
    { 'Game.uproject': '', 'build/Old.uproject': '', 'lore/x.uproject': '', '.lore/y.uproject': '', '.research/z.uproject': '' },
  );
  const [c] = discover(load(root)).recommended;
  assert.deepEqual(c.evidence.map((e) => [e.signal, e.files]), [['**/*.uproject', ['Game.uproject']]]);
});

test('a file name with a hidden character is shown with its code point, never printed as it is', async () => {
  const rlo = String.fromCodePoint(0x202e);
  const root = await repo({ [`levels/${rlo}gpj.uproject`]: '' });
  const said = text(describeStaffing(discover(load(root))));
  assert.match(said, /seen: \*\*\/\*\.uproject \(levels\/<U\+202E>gpj\.uproject\)/);
  assert.ok(!said.includes(rlo));
});

test('a profile the project wrote is recommended from its own folder', async () => {
  const site = profile('site', '1.0.0', { signals: [{ file: 'index.html' }], staff: [{ role: 'design', professional: 'artist@1.0.0', scope: { kinds: ['page'] } }] });
  const root = await repo({ 'index.html': '<p>hi</p>\n', 'lore/profiles/site/1.0.0/profile.json': JSON.stringify(site), 'lore/profiles/site/1.0.0/PROFILE.md': '# Site\n' });
  const s = discover(load(root));
  assert.deepEqual(s.recommended.map((c) => [c.ref, c.from]), [['site@1.0.0', 'lore/profiles/site/1.0.0']]);
  assert.equal(s.files, 1, "lore/ is LORE's: the profile's own files aren't evidence");
});

test('hired and waiting for the owner: said so, and not offered again', async () => {
  const root = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1', phaser: '1' } }) });
  await mkdir(path.join(root, 'lore', 'profiles'), { recursive: true });
  await hire(root, { profiles: ['web@1.0.0'] });
  const s = discover(load(root));
  assert.deepEqual(s.hired, ['web@1.0.0']);
  assert.deepEqual(s.recommended.map((c) => c.ref), ['game@1.0.0']);
  const said = text(describeStaffing(s));
  assert.match(said, /^Staffing: lore\/profiles\/project\.json hires web@1\.0\.0, not active yet: `lore profile status` shows what waits for the owner\.\n {2}Also matches here: game@1\.0\.0 \(`lore profile hire game` hires one\)$/);
  assert.deepEqual(hireChoices(s), []);
  assert.equal(hireHint(s), null);

  await writeFile(path.join(root, 'lore', 'profiles', 'project.json'), '{ "schema": 1, "profiles": "web" }');
  assert.match(text(describeStaffing(discover(load(root)))), /^Staffing: lore\/profiles\/project\.json has errors, so LORE leaves staffing alone/);
});

test('an active staff: reported with its problems, and nothing is offered', async () => {
  const root = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  await mkdir(path.join(root, 'lore', 'profiles'), { recursive: true });
  await hire(root, { profiles: ['web@1.0.0'] });
  await approve(act(root, owner), []);
  assert.equal((await activate(act(root, owner))).ok, true);
  const s = discover(load(root));
  assert.match(text(describeStaffing(s)), /^Staffing: active since \d{4}-\d{2}-\d{2} \(lore\/profiles\/lock\.json\): web@1\.0\.0 · 1 role$/);
  assert.deepEqual(hireChoices(s), []);

  await writeFile(path.join(root, 'lore', 'profiles', 'tester', '1.0.0', 'ROLE.md'), '# Tester, edited\n');
  assert.match(text(describeStaffing(discover(load(root)))), /^ {2}✗ tester@1\.0\.0 changed since the owner approved it/m);
});

test('a suspended unit blocks the profiles that need it: shown, never offered', async () => {
  const root = await repo({ 'project.godot': '' });
  await mkdir(path.join(root, 'lore', 'profiles'), { recursive: true });
  assert.equal((await suspend(act(root, agent), 'tester/play@1.0.0', { by: 'codex', reason: 'Asks for a token in its evidence.' })).ok, true);
  const s = discover(load(root));
  assert.deepEqual(s.recommended[0].blocked, ['tester/play@1.0.0 is suspended (Asks for a token in its evidence.)']);
  assert.match(text(describeStaffing(s)), /^ {4}✗ tester\/play@1\.0\.0 is suspended/m);
  assert.deepEqual(hireChoices(s).map((c) => c.label), ['core only', 'choose…']);
  assert.equal(hireHint(s), null);
});

test('discovery reads the same files the same way every time', async () => {
  const root = await repo({ 'project.godot': '', 'a/b.uproject': '', 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  assert.deepEqual(discover(load(root)), discover(load(root)));
});

test('choosing: an id is its latest version without errors; a professional, an unknown id or two versions are refused', async () => {
  const brokenNext = profile('game', '1.1.0', { staff: [{ role: 'qa', professional: 'nobody@1.0.0', scope: { kinds: ['build'] } }] });
  const versions = await units({
    'tester/1.0.0': { manifest: professional('tester') },
    'tester/play/1.0.0': { manifest: professional('tester/play', { extends: 'tester@1.0.0' }) },
    'artist/1.0.0': { manifest: professional('artist') },
    'game/1.0.0': { manifest: game },
    'game/1.1.0': { manifest: brokenNext },
    'web/1.0.0': { manifest: web },
  });
  const root = await repo();
  const set = load(root, versions);
  assert.deepEqual(pickProfiles(set, ['game']), { refs: ['game@1.0.0'], problems: [] }, '1.1.0 has errors, so game is 1.0.0');
  assert.deepEqual(pickProfiles(set, [' web ', 'game@1.0.0', 'game']).refs, ['game@1.0.0', 'web@1.0.0']);
  const said = (names: string[]) => pickProfiles(set, names).problems.join('\n');
  assert.match(said(['game@1.1.0']), /game@1\.1\.0 has errors: `lore profile validate game@1\.1\.0`/);
  assert.match(said(['tester']), /tester is a professional: a project hires profiles/);
  assert.match(said(['nope']), /no profile "nope" in lore\/profiles\/ or LORE's catalog/);
  assert.match(said(['game@2.0.0']), /there's no game@2\.0\.0 \(versions here: 1\.0\.0, 1\.1\.0\)/);
  assert.match(said(['Game!']), /"Game!" isn't a profile id/);

  // project.json: added to, the rest as the owner wrote it; another version is an upgrade's job.
  assert.deepEqual(hireText(set, ['web@1.0.0']), { text: '{\n  "schema": 1,\n  "profiles": [\n    "web@1.0.0"\n  ]\n}\n', added: ['web@1.0.0'] });
  await mkdir(path.join(root, 'lore', 'profiles'), { recursive: true });
  await hire(root, { profiles: ['web@1.0.0'], parameters: { 'game:levels': 'levels/**' } });
  const more = hireText(load(root, versions), ['game@1.0.0', 'web@1.0.0']);
  assert.ok('text' in more);
  assert.deepEqual(more.added, ['game@1.0.0']);
  assert.deepEqual(JSON.parse(more.text), { schema: 1, profiles: ['game@1.0.0', 'web@1.0.0'], parameters: { 'game:levels': 'levels/**' } });
  const same = hireText(load(root, versions), ['web@1.0.0']);
  assert.ok('text' in same && same.text === (await readFile(path.join(root, 'lore', 'profiles', 'project.json'), 'utf8')) && !same.added.length);
  await hire(root, { profiles: ['game@1.0.0'] });
  assert.deepEqual(hireText(load(root, versions), ['game@1.1.0']), {
    problem: 'lore/profiles/project.json already hires game@1.0.0: `lore profile upgrade game --to 1.1.0` switches it',
  });
});

test('init --profiles: project.json is a plan change after LORE’s own copy; --dry-run writes nothing; git status stays empty', async () => {
  const root = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const options = { cwd: root, suiteDir: SUITE, catalogDir: catalog };
  const dry = planInit({ ...options, profiles: ['web'] });
  const change = dry.changes.find((c) => c.path === 'lore/profiles/project.json');
  assert.equal(change?.kind, 'create');
  assert.ok(dry.changes.indexOf(change!) > dry.changes.findIndex((c) => c.path === 'lore/LORE.md'), 'an interrupted copy still resumes');
  assert.deepEqual(dry.hire, ['web@1.0.0']);
  assert.match(describePlan(dry, true).join('\n'), /✓ lore\/profiles\/project\.json +would create: hires web@1\.0\.0: selected, and nothing is active until the owner approves and activates it/);
  assert.equal(existsSync(path.join(root, 'lore')), false, 'a dry run writes nothing');

  applyPlan(dry);
  assert.equal(status(root), '', 'lore/profiles/ is private, like the rest of lore/');
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'lore', 'profiles', 'project.json'), 'utf8')).profiles, ['web@1.0.0']);
  assert.equal(pending(planInit(options)), false, 'init without --profiles changes nothing');
  const again = planInit({ ...options, profiles: ['web'] });
  assert.equal(pending(again), false, 'hiring what is hired changes nothing');
  assert.deepEqual(again.hire, []);
  assert.deepEqual(checkRepo(options).problems, [], 'selected and waiting is no drift');
  assert.doesNotMatch(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), /^## Hired staff$/m, 'nothing is active yet');
});

test('init --profiles refuses what it can’t hire, before anything is written', async () => {
  const root = await repo();
  const options = { cwd: root, suiteDir: SUITE, catalogDir: catalog };
  assert.throws(() => planInit({ ...options, profiles: ['nope'] }), (err: Error) => err instanceof InitError && /^--profiles: no profile "nope"/.test(err.message));
  assert.throws(() => planInit({ ...options, profiles: ['tester'] }), /--profiles: tester is a professional/);
  assert.throws(() => planInit({ ...options, profiles: ['web'], catalogDir: undefined }), /LORE's catalog wasn't given/);
  assert.equal(existsSync(path.join(root, 'lore')), false);
  assert.equal(planInit({ ...options, profiles: ['web'], sync: false }).hire.length, 1);
});

test('lore profile hire: adds to project.json and the profiles policy, activates nothing, and refuses before writing', async () => {
  const root = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const projectFile = path.join(root, 'lore', 'profiles', 'project.json');
  const hireAct = () => ({ set: load(root), suiteDir: SUITE });

  assert.match(text(hireProfiles(hireAct(), ['web']).lines), /^LORE isn't installed in this repository \(no lore\/\): `lore init` first\.$/);
  await mkdir(path.join(root, 'lore', 'policies'), { recursive: true });
  assert.match(text(hireProfiles(hireAct(), []).lines), /^usage: lore profile hire/);

  const first = hireProfiles(hireAct(), ['web']);
  assert.equal(first.ok, true, text(first.lines));
  assert.match(first.lines[0], /^Hired web@1\.0\.0 in lore\/profiles\/project\.json: selected, and nothing is active until the owner approves and activates it\.$/);
  assert.match(text(first.lines), /^Added lore\/policies\/profiles\.md/m);
  assert.deepEqual(JSON.parse(await readFile(projectFile, 'utf8')).profiles, ['web@1.0.0']);
  assert.equal(existsSync(path.join(root, 'lore', 'profiles', 'lock.json')), false, 'hiring activates nothing');

  assert.deepEqual(hireProfiles(hireAct(), ['web@1.0.0']).lines, ['lore/profiles/project.json hires web@1.0.0 already.']);
  const two = hireProfiles(hireAct(), ['game,docs']);
  assert.match(two.lines[0], /^Hired docs@1\.0\.0, game@1\.0\.0 in/);
  assert.doesNotMatch(text(two.lines), /Added lore\/policies/, 'the policy is added once, and then it is the owner’s');
  const hired = await readFile(projectFile, 'utf8');
  assert.deepEqual(JSON.parse(hired).profiles, ['docs@1.0.0', 'game@1.0.0', 'web@1.0.0']);

  for (const [names, said] of [
    [['tester'], /tester is a professional/],
    [['nope', 'web'], /no profile "nope"/],
    [['web@2.0.0'], /there's no web@2\.0\.0 \(versions here: 1\.0\.0\)/],
  ] as const) {
    const refused = hireProfiles(hireAct(), [...names]);
    assert.equal(refused.ok, false);
    assert.match(text(refused.lines), said);
  }
  assert.equal(await readFile(projectFile, 'utf8'), hired, 'a refusal writes nothing');
});

test("the Staff panel, while nothing is hired, offers only the profiles this repository's files point to", async () => {
  const none = staffView(load(await repo({ 'README.md': '# A tool\n' })));
  assert.deepEqual(none.activation.state === 'none' && none.activation.matches, [], 'no sign of any profile: nothing is offered by name');

  const root = await repo({ 'project.godot': '', 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const both = staffView(load(root));
  assert.deepEqual(both.activation.state === 'none' && both.activation.matches, [
    { ref: 'game@1.0.0', title: 'Game', seen: ['project.godot'] },
    { ref: 'web@1.0.0', title: 'Web', seen: ['package.json depends on react'] },
  ]);

  await mkdir(path.join(root, 'lore', 'profiles'), { recursive: true });
  await hire(root, { profiles: ['web@1.0.0'] });
  assert.notEqual(staffView(load(root)).activation.state, 'none', 'once something is hired, the panel shows that instead');
});

test("a team's committed lock: a fresh clone's init gives its agents the staff, offline, asking nothing", async () => {
  const team = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const options = { cwd: team, suiteDir: SUITE, catalogDir: catalog };
  applyPlan(planInit({ ...options, commit: true, profiles: ['web'] }));
  await approve(act(team, owner), []);
  assert.equal((await activate(act(team, owner))).ok, true);
  git(team, 'add', '-A');
  git(team, 'commit', '-q', '-m', 'LORE, shared, with its staff');

  // A teammate on Windows: line endings change on checkout, and nothing reads that as an edit.
  const mate = await emptyRepo();
  git(mate, '-c', 'core.autocrlf=true', 'clone', '-q', team, '.');
  git(mate, 'config', 'core.autocrlf', 'true');
  const plan = planInit({ cwd: mate, suiteDir: SUITE });
  assert.equal(plan.installed, true, 'lore/ came with the clone');
  applyPlan(plan);
  assert.match(await readFile(path.join(mate, 'AGENTS.md'), 'utf8'), /\n## Hired staff\n[\s\S]*- \*\*qa\*\* \(web@1\.0\.0\): tester@1\.0\.0/);
  const s = discover(load(mate));
  assert.equal(s.active?.hired.join(), 'web@1.0.0');
  assert.deepEqual(s.problems, [], 'the lock, its units and the ledger check out in the clone');
  assert.deepEqual(hireChoices(s), [], 'nothing to ask: the owner already approved and activated it');
  assert.deepEqual(checkRepo({ cwd: mate, suiteDir: SUITE }).problems, []);
  // With the clone's own line-ending setting, as the teammate's git reads it.
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: mate, encoding: 'utf8' }).trim(), '');
});

/** Every file outside .git, with a hash, and .git/info/exclude. */
function snapshot(dir: string): string {
  const out: Record<string, string> = {};
  const visit = (rel: string) => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (child === '.git') continue;
      if (statSync(path.join(dir, child)).isDirectory()) visit(child);
      else out[child] = createHash('sha1').update(readFileSync(path.join(dir, child))).digest('hex');
    }
  };
  visit('');
  out['.git/info/exclude'] = readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8');
  return JSON.stringify(out);
}

test('the owner approves and activates what init selected: the agents get the staff; uninstall keeps it, and --all undoes it all', async () => {
  const root = await repo({ 'package.json': JSON.stringify({ dependencies: { react: '1' } }) });
  const before = snapshot(root);
  const options = { cwd: root, suiteDir: SUITE, catalogDir: catalog };
  applyPlan(planInit({ ...options, profiles: ['web'] }));

  // What bin/lore.mjs runs at the owner's terminal after the plan: approve, then activate, then sync.
  const approved = await approve(act(root, owner), []);
  assert.equal(approved.ok, true, text(approved.lines));
  const activated = await activate(act(root, owner));
  assert.equal(activated.ok, true, text(activated.lines));
  applyPlan(planInit(options));
  assert.match(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), /\n## Hired staff\n[\s\S]*- \*\*qa\*\* \(web@1\.0\.0\): tester@1\.0\.0 · paths src\/\*\*/);
  assert.deepEqual(checkRepo(options).problems, []);
  assert.equal(status(root), '');

  const kept = planUninstall({ cwd: root, suiteDir: SUITE });
  assert.match(kept[0].kept.join('\n'), /lore\/: your adaptations of LORE and your staff \(lore\/profiles\/: what you hired, and its ledger\)/);
  for (const p of planUninstall({ cwd: root, suiteDir: SUITE, all: true })) applyPlan(p);
  assert.equal(snapshot(root), before, 'byte for byte as it was before init');
  assert.equal(status(root), '');
});
