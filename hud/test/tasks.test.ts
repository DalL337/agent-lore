// Tasks, slice 5 (docs/plans/profile-system.md): the active staff applied to
// one piece of work. A role the scope requires can't be dropped by an agent;
// a review counts only from someone who didn't work on the task (sub-agents
// included); close refuses while a must is open; a missing capability shows
// as blocked; rescoping re-resolves; an open task keeps its pinned lock
// across an upgrade until it's moved. Hand edits show, and the HUD and the
// guard refuse what `lore task close` would.
//
// The owner is a gate the test passes, as in lifecycle.test.ts.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { createBoardStore } from '../server/board.ts';
import { globsOverlap } from '../server/profiles/glob.ts';
import { readLedger } from '../server/profiles/ledger.ts';
import { activate, approve, type Gate } from '../server/profiles/lifecycle.ts';
import { readProject } from '../server/profiles/project.ts';
import { resolve } from '../server/profiles/resolve.ts';
import { RESERVED as CORE } from '../server/profiles/schema.ts';
import {
  claimSuffix,
  close,
  conflict,
  doneRefusal,
  migrate,
  open,
  primaryOf,
  readTask,
  rescope,
  review,
  setStatus,
  show,
  type TaskAct,
  type TaskRecord,
} from '../server/profiles/tasks.ts';
import { loadUnits, type RepoUnits } from '../server/profiles/units.ts';
import { cleanup } from './helpers.ts';
import { RESERVED, SUITE, units, type Json } from './profile-fixtures.ts';

after(cleanup);

const req = (id: string, check = 'evidence', more: Json = {}): Json => ({ id, level: 'must', text: `${id} holds.`, check, basis: 'assumption', ...more });
const builder: Json = {
  schema: 1,
  kind: 'professional',
  id: 'builder',
  version: '1.0.0',
  title: 'Builder',
  requirements: [req('builder:tested', 'evidence', { waivable: true }), req('builder:clear', 'review'), req('builder:docs', 'evidence', { level: 'should' })],
  deliverables: [{ id: 'builder:notes', text: 'Notes on what changed.' }],
};
const checker: Json = { schema: 1, kind: 'professional', id: 'checker', version: '1.0.0', title: 'Checker', requirements: [req('checker:ran')], capabilities: ['device-lab'] };
const game = (version: string, requirements: Json[] = []): Json => ({
  schema: 1,
  kind: 'profile',
  id: 'game',
  version,
  title: 'Game',
  staff: [
    { role: 'level-designer', professional: 'builder@1.0.0', scope: { paths: ['levels/**'], kinds: ['level'] } },
    { role: 'playtest-qa', professional: 'checker@1.0.0', scope: { kinds: ['level', 'mechanic'] } },
  ],
  reviews: [{ of: 'level-designer', by: 'playtest-qa' }],
  requirements,
});
const LD = 'game@1.0.0#level-designer';
const QA = 'game@1.0.0#playtest-qa';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });

/** The owner at a terminal, typing what each prompt asks for. */
const owner: Gate = { terminal: true, ask: async (q) => /Type "([^"]+)"/.exec(q)?.[1] ?? '' };
/** An agent's shell: no terminal. */
const agent: Gate = { terminal: false, ask: async () => assert.fail('a shell without a terminal is never asked') };

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 9, 10, 0, tick++));
const text = (lines: string[]) => lines.join('\n');

function load(root: string, catalog: string): RepoUnits {
  const projectDir = path.join(root, 'lore', 'profiles');
  const labels = { catalog: 'catalog', project: 'lore/profiles' };
  return { ...loadUnits({ catalogDir: catalog, projectDir, labels, reserved: RESERVED }), root, projectDir, labels, reserved: [...CORE, ...RESERVED] };
}

interface Staffed {
  root: string;
  catalog: string;
  act(gate?: Gate): TaskAct;
  record(id: string): Promise<TaskRecord>;
}

/** A project that hires game@1.0.0, with the owner's approval and activation done; project.json gets `config` too. */
async function staffed(config: Json = { capabilities: ['device-lab'] }, options: { git?: boolean } = {}): Promise<Staffed> {
  const catalog = await units({
    'builder/1.0.0': { manifest: builder },
    'checker/1.0.0': { manifest: checker },
    'game/1.0.0': { manifest: game('1.0.0') },
    'game/1.1.0': { manifest: game('1.1.0', [req('game:design-doc')]) },
  });
  const root = await units({}, { 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['game@1.0.0'], ...config }, null, 2)}\n` });
  if (options.git) {
    await writeFile(path.join(root, '.gitignore'), '/.lore/\n/lore/\n');
    await writeFile(path.join(root, 'README.md'), '# A game\n');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'start');
  }
  const base = { set: load(root, catalog), now };
  assert.equal((await approve({ ...base, gate: owner }, [])).ok, true);
  const activated = await activate({ ...base, gate: owner });
  assert.equal(activated.ok, true, text(activated.lines));
  return {
    root,
    catalog,
    act: (gate = agent) => ({ set: load(root, catalog), gate, tasksDir: path.join(root, '.lore', 'tasks'), boardPath: path.join(root, '.lore', 'board.json'), here: root, now }),
    record: async (id) => JSON.parse(await readFile(path.join(root, '.lore', 'tasks', `${id}.json`), 'utf8')) as TaskRecord,
  };
}

const forest = { paths: 'levels/forest/**', kind: 'level', by: 'claude-code' };

test('globs overlap when one path could match both, as written: a task names files it may create', () => {
  assert.equal(globsOverlap('levels/forest/**', 'levels/**'), true);
  assert.equal(globsOverlap('levels/**', 'levels/forest/*.tscn'), true);
  assert.equal(globsOverlap('**/*.tscn', 'levels/**'), true, 'levels/a.tscn matches both');
  assert.equal(globsOverlap('src/**', 'levels/**'), false);
  assert.equal(globsOverlap('*.md', 'docs/*.md'), false, '* stays within a name');
  assert.equal(globsOverlap('docs/', 'docs/readme.md'), true, 'dir/ is everything under it');
  assert.equal(globsOverlap('{art,levels}/x', 'levels/*'), true);
  assert.equal(globsOverlap('levels/a?.json', 'levels/ab.json'), true);
  assert.equal(globsOverlap('levels/a?.json', 'levels/a/b.json'), false);
  assert.equal(globsOverlap('src/**/test/*.ts', 'src/a/b/test/x.ts'), true);
  assert.equal(globsOverlap('src/**/test/*.ts', 'src/a/b/x.ts'), false);
});

test('an id names its primary identity: a sub-agent acts under its parent’s (memory §3)', () => {
  assert.equal(primaryOf('claude-code'), 'claude-code');
  assert.equal(primaryOf('claude-code/frontend'), 'claude-code/frontend');
  assert.equal(primaryOf('claude-code/research--frontend'), 'claude-code');
  assert.equal(primaryOf('claude-code/frontend/review--auth--forms'), 'claude-code/frontend');
});

test('no lock: a task has nothing to record, and nothing is written', async () => {
  const catalog = await units({ 'builder/1.0.0': { manifest: builder } });
  const root = await units({}, {});
  const act: TaskAct = { set: load(root, catalog), gate: agent, tasksDir: path.join(root, '.lore', 'tasks'), here: root, now };
  const out = await open(act, { id: 'x', ...forest });
  assert.equal(out.ok, true);
  assert.match(text(out.lines), /core rules alone/);
  assert.equal(existsSync(path.join(root, '.lore', 'tasks')), false);
});

test('open matches paths and kind against each role’s scope, and prints the ids, the review and the claim suffix', async () => {
  const s = await staffed();
  const out = await open(s.act(), { id: 'forest-level', ...forest });
  assert.equal(out.ok, true, text(out.lines));
  const r = await s.record('forest-level');
  assert.deepEqual(r.roles.map((x) => [x.key, x.why]), [
    [LD, 'paths levels/** · kind level'],
    [QA, 'kind level'],
  ]);
  assert.deepEqual(
    r.items.map((i) => `${i.id}:${i.level}:${i.status}`),
    ['builder:clear:must:pending', 'builder:docs:should:pending', 'builder:notes:must:pending', 'builder:tested:must:pending', 'checker:ran:must:pending', 'review(level-designer):must:pending'],
  );
  assert.deepEqual(r.items.find((i) => i.sort === 'review')!.reviewers, [QA]);
  assert.equal(claimSuffix(r), '— task: forest-level (staff: level-designer, playtest-qa; review: playtest-qa)');
  const said = text(out.lines);
  assert.match(said, /^Must \(5\): builder:clear, builder:notes, builder:tested, checker:ran, review\(level-designer\)$/m);
  assert.match(said, /^Should \(1\): builder:docs$/m);
  assert.match(said, /Claim: append `— task: forest-level \(staff: level-designer, playtest-qa; review: playtest-qa\)`/);
  assert.ok(said.length < 2000, `the open block stays small (${said.length} characters)`);
  assert.equal(r.lock.digest.startsWith('sha256:'), true);

  // Work no scope covers runs on core rules alone; the record still holds the paths, for the guard.
  assert.equal((await open(s.act(), { id: 'readme', paths: 'README.md', by: 'claude-code' })).ok, true);
  const core = await s.record('readme');
  assert.deepEqual([core.roles, core.items, core.blocks], [[], [], []]);
  assert.equal(claimSuffix(core), '— task: readme (core rules only)');

  const again = await open(s.act(), { id: 'forest-level', ...forest });
  assert.equal(again.ok, false);
  assert.match(text(again.lines), /already has a record/);
});

test('a role the scope required can’t be dropped by an agent: rescoping keeps it, and only the owner drops one', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  const narrowed = await rescope(s.act(), 't', { paths: 'docs/**', noKind: true, by: 'claude-code' });
  assert.equal(narrowed.ok, true, text(narrowed.lines));
  const r = await s.record('t');
  assert.deepEqual(r.roles.map((x) => x.key), [LD, QA], 'both stay');
  assert.match(r.roles[0].why, /kept: only the owner drops a role/);
  assert.equal(r.kind, undefined);

  const dropped = await rescope(s.act(), 't', { drop: 'playtest-qa', by: 'claude-code' });
  assert.equal(dropped.ok, false);
  assert.match(text(dropped.lines), /Only the owner drops a role from a task, at a terminal/);
  const fake = await rescope(s.act(), 't', { drop: 'playtest-qa', by: 'owner' });
  assert.equal(fake.ok, false, "--by owner in an agent's shell is refused");

  const byOwner = await rescope(s.act(owner), 't', { drop: 'playtest-qa', by: 'owner' });
  assert.equal(byOwner.ok, true, text(byOwner.lines));
  assert.deepEqual((await s.record('t')).roles.map((x) => x.key), [LD]);
  assert.deepEqual(readLedger(path.join(s.root, 'lore', 'profiles'), 'lore/profiles').entries.filter((e) => e.event === 'task').map((e) => `${e.act}:${e.by}:${e.task}`), ['scope:owner:t']);
});

test('rescoping re-resolves: a wider scope brings its roles and their items in', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', paths: 'src/**', by: 'claude-code' });
  assert.deepEqual((await s.record('t')).roles, []);
  const out = await rescope(s.act(), 't', { paths: 'src/**,levels/intro/**', by: 'claude-code' });
  assert.equal(out.ok, true, text(out.lines));
  assert.match(text(out.lines), /\+ role game@1\.0\.0#level-designer \(paths levels\/\*\*\)/);
  const r = await s.record('t');
  assert.deepEqual(r.roles.map((x) => x.key), [LD]);
  assert.ok(r.items.some((i) => i.id === 'builder:tested'));
  assert.deepEqual(r.events.map((e) => e.event), ['open', 'rescope']);
});

test('a review counts only from someone who didn’t work on the task: not the producer, a worker, or a sub-agent', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  const byHand = await setStatus(s.act(), 't', 'builder:clear', 'satisfied', { by: 'claude-code', evidence: 'PR #4' });
  assert.equal(byHand.ok, false);
  assert.match(text(byHand.lines), /settled by a review, not by whoever did the work/);
  assert.equal((await setStatus(s.act(), 't', 'builder:notes', 'satisfied', { by: 'codex', evidence: 'docs/notes.md' })).ok, true);

  const self = await review(s.act(), 't', { as: 'playtest-qa', by: 'claude-code', verdict: 'pass' });
  assert.equal(self.ok, false);
  assert.match(text(self.lines), /claude-code worked on this task/);
  const sub = await review(s.act(), 't', { as: 'playtest-qa', by: 'claude-code/review--forest', verdict: 'pass' });
  assert.equal(sub.ok, false);
  assert.match(text(sub.lines), /acts under claude-code[\s\S]*sub-agent/);
  const worker = await review(s.act(), 't', { as: 'playtest-qa', by: 'codex', verdict: 'pass' });
  assert.equal(worker.ok, false, 'codex set a status, so it worked on the task');
  const wrongRole = await review(s.act(), 't', { as: 'level-designer', by: 'grok', verdict: 'pass' });
  assert.equal(wrongRole.ok, false);
  assert.match(text(wrongRole.lines), /reviews nothing in task t: its reviewers are playtest-qa/);
  const ownerInShell = await review(s.act(), 't', { as: 'playtest-qa', by: 'owner', verdict: 'pass' });
  assert.equal(ownerInShell.ok, false);

  const changes = await review(s.act(), 't', { as: 'playtest-qa', by: 'claude-code/2026-12-09-b', verdict: 'changes', note: 'The exit is unreachable.' });
  assert.equal(changes.ok, true, text(changes.lines));
  let r = await s.record('t');
  assert.deepEqual(
    r.items.filter((i) => ['builder:clear', 'review(level-designer)'].includes(i.id)).map((i) => i.status),
    ['failed', 'failed'],
  );
  const pass = await review(s.act(), 't', { as: 'playtest-qa', by: 'claude-code/2026-12-09-b', verdict: 'pass' });
  assert.equal(pass.ok, true);
  r = await s.record('t');
  assert.match(r.items.find((i) => i.id === 'builder:clear')!.evidence!, /^review by claude-code\/2026-12-09-b as playtest-qa, 2026-12-09$/);

  // Where the session registry is readable, a reviewer has to be in it: consistency, not proof (Risks).
  await mkdir(path.join(s.root, 'lore', 'memory', 'agents'), { recursive: true });
  await writeFile(path.join(s.root, 'lore', 'memory', 'agents', 'grok.md'), '# grok\n\n- SESSION 2026-12-09 — grok/main — model x\n');
  const opened = await open(s.act(), { id: 'u', ...forest });
  assert.match(text(opened.lines), /! claude-code isn't in lore\/memory\/agents\/claude-code\.md: register this session before you claim/);
  const unregistered = await review(s.act(), 'u', { as: 'playtest-qa', by: 'grok/other', verdict: 'pass' });
  assert.equal(unregistered.ok, false);
  assert.match(text(unregistered.lines), /grok\/other isn't in lore\/memory\/agents\/grok\.md/);
  assert.match(text((await review(s.act(), 'u', { as: 'playtest-qa', by: 'codex', verdict: 'pass' })).lines), /codex isn't in lore\/memory\/agents\/codex\.md/);
  assert.equal((await review(s.act(), 'u', { as: 'playtest-qa', by: 'grok/main', verdict: 'pass' })).ok, true);
});

test('close refuses while a must is open and says what; once each is settled it closes and seals the record', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  const refused = await close(s.act(), 't', { by: 'claude-code' });
  assert.equal(refused.ok, false);
  assert.match(text(refused.lines), /can't close: 5 things are open/);
  assert.match(text(refused.lines), /✗ builder:tested: pending/);
  assert.doesNotMatch(text(refused.lines), /builder:docs/, 'a should never keeps a task open');

  const noEvidence = await setStatus(s.act(), 't', 'builder:tested', 'satisfied', { by: 'claude-code' });
  assert.equal(noEvidence.ok, false);
  for (const [id, evidence] of [['builder:tested', 'npm test: 40 passed'], ['builder:notes', 'docs/forest.md'], ['checker:ran', 'journal 2026-12-09-forest.md']]) {
    assert.equal((await setStatus(s.act(), 't', id, 'satisfied', { by: 'claude-code', evidence })).ok, true);
  }
  assert.equal((await review(s.act(), 't', { as: 'playtest-qa', by: 'codex', verdict: 'pass' })).ok, true);
  const closed = await close(s.act(), 't', { by: 'claude-code' });
  assert.equal(closed.ok, true, text(closed.lines));
  assert.match(text(closed.lines), /Closed task t: 5 satisfied\./);
  assert.match(text(closed.lines), /Left open \(should\): builder:docs/);
  assert.match(text(closed.lines), /Release: append `— task t closed: 5 satisfied`/);
  const t = readTask(path.join(s.root, '.lore', 'tasks', 't.json'));
  assert.deepEqual(t.problems, []);
  assert.equal((await setStatus(s.act(), 't', 'builder:docs', 'satisfied', { by: 'claude-code', evidence: 'x' })).ok, false, 'a closed task doesn’t change');
});

test('a missing capability shows as blocked, and only the staff can unblock it', async () => {
  const s = await staffed({});
  const out = await open(s.act(), { id: 't', ...forest });
  assert.match(text(out.lines), /Blocked: checker:ran: the role needs device-lab, which project\.json's capabilities don't list/);
  const r = await s.record('t');
  assert.deepEqual(r.roles.find((x) => x.key === QA)!.blocked, ['capability:device-lab']);
  assert.equal(r.items.find((i) => i.id === 'checker:ran')!.status, 'blocked');
  const byHand = await setStatus(s.act(), 't', 'checker:ran', 'n/a', { by: 'claude-code', reason: 'not needed' });
  assert.equal(byHand.ok, false);
  assert.match(text(byHand.lines), /blocked by what the staff says/);
  assert.match(text((await close(s.act(), 't', { by: 'claude-code' })).lines), /✗ checker:ran: blocked/);
});

test('an open task keeps its pinned lock across an upgrade, until it’s moved; the ledger records the move', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  assert.equal((await setStatus(s.act(), 't', 'builder:tested', 'satisfied', { by: 'claude-code', evidence: 'npm test' })).ok, true);
  const before = await s.record('t');

  // The owner upgrades: game@1.1.0 adds game:design-doc.
  await writeFile(path.join(s.root, 'lore', 'profiles', 'project.json'), `${JSON.stringify({ schema: 1, profiles: ['game@1.1.0'], capabilities: ['device-lab'] }, null, 2)}\n`);
  const base = { set: load(s.root, s.catalog), now };
  assert.equal((await approve({ ...base, gate: owner }, [])).ok, true);
  assert.equal((await activate({ ...base, gate: owner })).ok, true);

  const pinned = await s.record('t');
  assert.equal(pinned.lock.digest, before.lock.digest);
  await rescope(s.act(), 't', { paths: 'levels/**', by: 'claude-code' });
  assert.equal((await s.record('t')).items.some((i) => i.id === 'game:design-doc'), false, 'rescope stays on the pinned lock');

  const moved = await migrate(s.act(), 't', { by: 'claude-code' });
  assert.equal(moved.ok, true, text(moved.lines));
  assert.match(text(moved.lines), /\+ game:design-doc \(must\)/);
  const r = await s.record('t');
  assert.notEqual(r.lock.digest, before.lock.digest);
  assert.equal(r.roles[0].key, 'game@1.1.0#level-designer');
  assert.equal(r.items.find((i) => i.id === 'builder:tested')!.status, 'satisfied', 'an unchanged requirement keeps its status');
  assert.equal(r.items.find((i) => i.id === 'game:design-doc')!.status, 'pending');
  const ledger = readLedger(path.join(s.root, 'lore', 'profiles'), 'lore/profiles');
  assert.deepEqual(ledger.entries.filter((e) => e.event === 'task').map((e) => `${e.act}:${e.by}:${e.task}`), ['migrate:claude-code:t']);
  assert.deepEqual(ledger.problems, []);
  assert.match(text((await migrate(s.act(), 't', { by: 'claude-code' })).lines), /already under the current lock/);
});

test('an unknown kind, and a task no scope covers when project.json asks, wait for the owner', async () => {
  const s = await staffed({ capabilities: ['device-lab'], unscoped: 'ask' });
  const out = await open(s.act(), { id: 'k', paths: 'levels/x/**', kind: 'docs', by: 'claude-code' });
  assert.match(text(out.lines), /Blocked: the task: no active role knows the kind docs \(they know level, mechanic\)/);
  assert.deepEqual((await s.record('k')).blocks, ['kind:docs']);
  await open(s.act(), { id: 'u', paths: 'src/**', by: 'claude-code' });
  assert.deepEqual((await s.record('u')).blocks, ['unscoped']);
  assert.match(text((await close(s.act(), 'u', { by: 'claude-code' })).lines), /the task: no active role's scope covers it/);

  const decided = await rescope(s.act(owner), 'u', { by: 'owner' });
  assert.equal(decided.ok, true, text(decided.lines));
  assert.deepEqual([(await s.record('u')).blocks, (await s.record('u')).accepted], [[], ['unscoped']]);
  assert.equal((await close(s.act(), 'u', { by: 'claude-code' })).ok, true);
});

test('excepted needs a waivable requirement and the owner’s activated waiver; a waiver of what isn’t waivable doesn’t resolve', async () => {
  const s = await staffed({ capabilities: ['device-lab'], waivers: [{ requirement: 'builder:tested', decided: '2026-12-09', reason: 'A prototype level.', tasks: ['proto'] }] });
  await open(s.act(), { id: 't', ...forest });
  await open(s.act(), { id: 'proto', ...forest });
  assert.match(text((await setStatus(s.act(), 't', 'builder:tested', 'excepted', { by: 'claude-code' })).lines), /hasn't waived builder:tested for task t/);
  assert.match(text((await setStatus(s.act(), 't', 'builder:notes', 'excepted', { by: 'claude-code' })).lines), /isn't waivable/);
  const ok = await setStatus(s.act(), 'proto', 'builder:tested', 'excepted', { by: 'claude-code' });
  assert.equal(ok.ok, true, text(ok.lines));
  assert.match((await s.record('proto')).items.find((i) => i.id === 'builder:tested')!.evidence!, /^waived by the owner 2026-12-09: A prototype level\. \(project\.json, activated 2026-12-09, lore\/profiles\/ledger\.jsonl line \d+\)$/);

  await writeFile(path.join(s.root, 'lore', 'profiles', 'project.json'), JSON.stringify({ schema: 1, profiles: ['game@1.0.0'], waivers: [{ requirement: 'builder:clear', decided: '2026-12-09', reason: 'x' }] }));
  const set = load(s.root, s.catalog);
  const res = resolve(set, readProject(set.projectDir, set.labels.project, set.reserved));
  assert.equal(res.clean, false);
  assert.match(res.problems.map((p) => p.message).join('\n'), /builder:clear isn't waivable/);
});

test('a conflict met while working blocks the roles it touches until the owner decides it, at a terminal', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  const raised = await conflict(s.act(), 't', { ends: ['level-designer', 'checker:ran'], note: 'Ship the rough cut, or a full pass first.', by: 'claude-code' });
  assert.equal(raised.ok, true, text(raised.lines));
  assert.match(text(raised.lines), /It blocks level-designer, playtest-qa until the owner decides/);
  assert.match(text((await close(s.act(), 't', { by: 'claude-code' })).lines), /conflict #1 \(level-designer ~ checker:ran\) waits for the owner/);
  assert.equal((await conflict(s.act(), 't', { ends: [], settle: '1', note: 'Rough cut.', by: 'claude-code' })).ok, false);
  const settled = await conflict(s.act(owner), 't', { ends: [], settle: '1', note: 'Rough cut first; the full pass before release.', by: 'owner' });
  assert.equal(settled.ok, true, text(settled.lines));
  assert.equal((await s.record('t')).conflicts[0].settled?.decision, 'Rough cut first; the full pass before release.');
});

test('a hand edit shows: a status its events don’t set, a closed record changed, a close the gate didn’t make', async () => {
  const s = await staffed();
  await open(s.act(), { id: 't', ...forest });
  const file = path.join(s.root, '.lore', 'tasks', 't.json');
  const r = await s.record('t');
  r.items.find((i) => i.id === 'builder:tested')!.status = 'satisfied';
  await writeFile(file, JSON.stringify(r, null, 2));
  assert.match(readTask(file).problems.join('\n'), /builder:tested: the status in the record isn't the one its events set/);
  const refused = await setStatus(s.act(), 't', 'builder:notes', 'satisfied', { by: 'claude-code', evidence: 'x' });
  assert.equal(refused.ok, false);
  assert.match(text(refused.lines), /record doesn't add up, so LORE won't add to it/);

  r.items.find((i) => i.id === 'builder:tested')!.status = 'pending';
  r.closed = { at: '2026-12-09T11:00:00.000Z', by: 'claude-code', seal: 'sha256:0' };
  await writeFile(file, JSON.stringify(r, null, 2));
  const skipped = readTask(file).problems.join('\n');
  assert.match(skipped, /`lore task close` didn't close it: the gate was skipped/);
  assert.match(skipped, /closed with 5 musts open/);
  assert.match(text(show(s.act(), 't').lines), /✗ it reads as closed/);
});

test('the HUD refuses to move a linked card to Done until its task closes, and says why', async () => {
  const s = await staffed();
  const boardPath = path.join(s.root, '.lore', 'board.json');
  const tasksDir = path.join(s.root, '.lore', 'tasks');
  const board = createBoardStore(boardPath, { doneRefusal: (id) => doneRefusal(tasksDir, id) });
  await board.upsert({ id: 'forest-level', title: 'Forest level', column: 'doing' });
  await board.upsert({ id: 'other', title: 'Other', column: 'doing' });
  const opened = await open(s.act(), { card: 'forest-level', paths: 'README.md', by: 'claude-code' });
  assert.match(text(opened.lines), /linked to card forest-level/);
  assert.equal((await s.record('forest-level')).card, 'forest-level', 'the id defaults to the card’s');

  await assert.rejects(board.move('forest-level', 'done', 0), (err: Error & { status?: number }) => {
    assert.equal(err.status, 409);
    assert.match(err.message, /linked to task forest-level, which isn't closed/);
    return true;
  });
  await assert.rejects(board.upsert({ id: 'forest-level', column: 'done' }), /isn't closed/);
  await board.move('other', 'done', 0);
  await board.move('forest-level', 'review', 0);
  assert.equal((await close(s.act(), 'forest-level', { by: 'claude-code' })).ok, true);
  await board.move('forest-level', 'done', 0);
  assert.equal((await board.read()).cards.find((c) => c.id === 'forest-level')!.column, 'done');
});

test('the guard: the lock as approved, task records, and this branch’s changes against its tasks', async () => {
  const s = await staffed({ capabilities: ['device-lab'] }, { git: true });
  const guard = path.join(SUITE, 'scripts', 'profile-check.mjs');
  const run = () => spawnSync(process.execPath, [guard, s.root], { encoding: 'utf8' });
  let out = run();
  assert.equal(out.status, 0, out.stdout + out.stderr);

  git(s.root, 'checkout', '-q', '-b', 'feat/forest');
  await mkdir(path.join(s.root, 'levels', 'forest'), { recursive: true });
  await writeFile(path.join(s.root, 'levels', 'forest', 'map.json'), '{}\n');
  await mkdir(path.join(s.root, '.lore', 'tasks'), { recursive: true });
  out = run();
  assert.equal(out.status, 1);
  assert.match(out.stdout, /E5 {2}levels\/forest\/map\.json: in level-designer's scope \(game@1\.0\.0#level-designer\), and no task on feat\/forest has that role/);

  await open(s.act(), { id: 'forest', ...forest });
  await writeFile(path.join(s.root, 'notes.txt'), 'x\n');
  out = run();
  assert.equal(out.status, 0, out.stdout);
  assert.match(out.stdout, /W1 {2}notes\.txt: outside the paths feat\/forest's tasks declared \(forest\)/);

  const file = path.join(s.root, '.lore', 'tasks', 'forest.json');
  const r = JSON.parse(await readFile(file, 'utf8')) as TaskRecord;
  r.closed = { at: '2026-12-09T11:00:00.000Z', by: 'claude-code', seal: 'sha256:0' };
  await writeFile(file, JSON.stringify(r));
  out = run();
  assert.equal(out.status, 1);
  assert.match(out.stdout, /E4 {2}\.lore\/tasks\/forest\.json: reads as closed, but `lore task close` didn't close it/);

  await writeFile(path.join(s.root, 'lore', 'profiles', 'builder', '1.0.0', 'ROLE.md'), '# Builder\n\nEdited after approval.\n');
  out = run();
  assert.match(out.stdout, /E2 {2}lore\/profiles\/builder\/1\.0\.0\/: builder@1\.0\.0 changed since the owner approved it/);
});
