// Research and authoring, slice 6 (docs/plans/profile-system.md): the
// built-in checks LORE runs for a task; `lore profile new` and the draft it
// records; what validate adds for the repository at hand (sources, empty
// drafts, composition with what's hired); the hand-off's offer to refine a
// base professional; and the policy the first activation adds.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { handoffPrompt } from '../server/agents.ts';
import { barebonesHires, newUnit, validateHere } from '../server/profiles/authoring.ts';
import { headings, runBuiltin } from '../server/profiles/checks.ts';
import { authorOf, readLedger } from '../server/profiles/ledger.ts';
import { activate, approve, review, type Gate } from '../server/profiles/lifecycle.ts';
import { ok, RESERVED as CORE } from '../server/profiles/schema.ts';
import { repoFiles } from '../server/profiles/staffing.ts';
import { check, close, open, readTask, review as reviewTask, setStatus, type TaskAct } from '../server/profiles/tasks.ts';
import { loadUnits, lookup, type RepoUnits } from '../server/profiles/units.ts';
import { cleanup, emptyRepo } from './helpers.ts';
import { CATALOG, RESERVED, SUITE, units, type Json } from './profile-fixtures.ts';

after(cleanup);

const owner: Gate = { terminal: true, ask: async (q) => /Type "([^"]+)"/.exec(q)?.[1] ?? '' };
const agent: Gate = { terminal: false, ask: async () => assert.fail('a shell without a terminal is never asked') };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 9, 12, 0, tick++));
const text = (lines: string[]) => lines.join('\n');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });

function load(root: string, catalog: string): RepoUnits {
  const projectDir = path.join(root, 'lore', 'profiles');
  const labels = { catalog: 'catalog', project: 'lore/profiles' };
  return { ...loadUnits({ catalogDir: catalog, projectDir, labels, reserved: RESERVED }), root, projectDir, labels, reserved: [...CORE, ...RESERVED] };
}

async function write(root: string, files: Record<string, string | Buffer>) {
  for (const [rel, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), body);
  }
}

const req = (id: string, check: string, more: Json = {}): Json => ({ id, level: 'must', text: `${id} holds.`, check, basis: 'assumption', ...more });

// ── Built-in checks ─────────────────────────────────────────────────

test('headings: ATX and setext, closing hashes dropped, none inside fenced code', () => {
  const md = ['# Title', '', 'Para', 'graph', '===', '', '## Level flow ##', '```', '# not a heading', '```', '#hashtag', '', 'Sub', '---', '', '---'].join('\n');
  assert.deepEqual(
    headings(md).map((h) => [h.text, h.line]),
    [
      ['Title', 1],
      ['Para graph', 3],
      ['Level flow', 7],
      ['Sub', 13],
    ],
  );
});

test('built-in checks read only the files git lists here, follow no link, and say what they found', async () => {
  const root = await emptyRepo();
  await write(root, {
    '.gitignore': 'build/\n',
    'docs/gdd.md': '# Game design\n\n## Level Flow\n\n```\n## Hidden\n```\n',
    'data/ok.json': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{ "a": 1 }\n')]),
    'data/bad.json': '{ "a": }\n',
    'build/out.txt': 'ignored\n',
    'lore/notes.md': '# LORE\n',
  });
  git(root, 'init', '-q');
  const files = repoFiles(root);
  const run = (name: string, args: Record<string, string>) => runBuiltin(name, args, root, files);

  assert.deepEqual(run('file-exists', { path: 'docs/gdd.md' }), { passed: true, says: 'docs/gdd.md is there' });
  assert.match(run('file-exists', { path: 'docs/missing.md' }).says, /docs\/missing\.md isn't in the repository/);
  assert.match(run('file-exists', { path: 'build/out.txt' }).says, /isn't in the repository/, 'an ignored file is not part of the work');
  assert.match(run('file-exists', { path: 'lore/notes.md' }).says, /in LORE's own lore\//);
  assert.match(run('file-exists', { path: '../outside.md' }).says, /must be relative to the repository/);
  assert.match(run('file-exists', { path: 'param:writer:doc' }).says, /the project hasn't set that parameter/);
  assert.deepEqual(run('glob-matches', { glob: 'data/*.json' }), { passed: true, says: '2 files match data/*.json: data/bad.json, data/ok.json' });
  assert.deepEqual(run('glob-matches', { glob: 'art/**' }), { passed: false, says: 'no file matches art/**' });
  assert.deepEqual(run('json-valid', { path: 'data/ok.json' }), { passed: true, says: 'data/ok.json is valid JSON' }, 'a byte-order mark is allowed');
  assert.match(run('json-valid', { path: 'data/bad.json' }).says, /^data\/bad\.json isn't valid JSON: /);
  assert.deepEqual(run('heading-present', { path: 'docs/gdd.md', heading: 'level   FLOW' }), { passed: true, says: 'docs/gdd.md has the heading "level FLOW" (line 3)' });
  assert.equal(run('heading-present', { path: 'docs/gdd.md', heading: 'Hidden' }).passed, false, 'a heading in a code block is code');
  assert.match(run('constructor', {}).says, /no built-in check "constructor"/);

  let linked = false;
  try {
    symlinkSync(path.join(root, 'docs', 'gdd.md'), path.join(root, 'docs', 'link.md'));
    linked = true;
  } catch {
    // Windows without the right to make links: the rest still holds.
  }
  if (linked) assert.match(runBuiltin('file-exists', { path: 'docs/link.md' }, root, repoFiles(root)).says, /is a link, and LORE doesn't follow links/);
});

/** A repository hiring studio@1.0.0, whose writer has two built-in checks, activated by the owner. */
async function studio() {
  const writer: Json = {
    schema: 1,
    kind: 'professional',
    id: 'writer',
    version: '1.0.0',
    title: 'Writer',
    parameters: [{ id: 'writer:doc', type: 'string', default: 'docs/gdd.md' }],
    requirements: [
      req('writer:flow', 'builtin:heading-present', { args: { path: 'param:writer:doc', heading: 'Level flow' } }),
      req('writer:data', 'builtin:json-valid', { args: { path: 'data/levels.json' } }),
      req('writer:clear', 'review'),
    ],
  };
  const studioProfile: Json = { schema: 1, kind: 'profile', id: 'studio', version: '1.0.0', title: 'Studio', staff: [{ role: 'writer', professional: 'writer@1.0.0', scope: { paths: ['docs/**', 'data/**'] } }] };
  const catalog = await units({ 'writer/1.0.0': { manifest: writer }, 'studio/1.0.0': { manifest: studioProfile } });
  const root = await units({}, { '.gitignore': '/.lore/\n/lore/\n', 'README.md': '# Studio\n', 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['studio@1.0.0'] })}\n` });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'start');
  const base = { set: load(root, catalog), now };
  assert.equal((await approve({ ...base, gate: owner }, [])).ok, true);
  assert.equal((await activate({ ...base, gate: owner })).ok, true);
  const act = (): TaskAct => ({ set: load(root, catalog), gate: agent, tasksDir: path.join(root, '.lore', 'tasks'), here: root, now });
  return { root, catalog, act };
}

test('a task’s built-in checks: LORE runs them, records what they found, and runs them again at close', async () => {
  const { root, act } = await studio();
  const opened = await open(act(), { id: 'flow', paths: 'docs/**', by: 'claude-code' });
  assert.equal(opened.ok, true, text(opened.lines));
  assert.match(text(opened.lines), /LORE runs the built-in checks: `lore task check flow --by YOUR-ID`/);
  const file = path.join(root, '.lore', 'tasks', 'flow.json');
  let r = readTask(file).record!;
  assert.deepEqual(
    r.items.map((i) => `${i.id}:${i.status}`),
    ['writer:clear:pending', 'writer:data:pending', 'writer:flow:pending', 'review(writer):pending'],
  );
  assert.deepEqual(r.items.find((i) => i.id === 'writer:flow')!.args, { path: 'docs/gdd.md', heading: 'Level flow' }, 'the parameter is filled in');

  const byHand = await setStatus(act(), 'flow', 'writer:flow', 'satisfied', { by: 'claude-code', evidence: 'I looked' });
  assert.equal(byHand.ok, false);
  assert.match(text(byHand.lines), /which LORE runs: `lore task check flow --by YOUR-ID`/);

  const first = await check(act(), 'flow', { by: 'claude-code' });
  assert.equal(first.ok, false, 'a failed check fails the command');
  assert.match(text(first.lines), /✗ writer:flow: builtin:heading-present: docs\/gdd\.md isn't in the repository/);
  assert.match(text(first.lines), /✗ writer:data: builtin:json-valid: data\/levels\.json isn't in the repository/);

  await write(root, { 'docs/gdd.md': '# Level flow\n', 'data/levels.json': '[]\n' });
  // Running checks isn't working on the task: the reviewer can run them too.
  const second = await check(act(), 'flow', { by: 'codex' });
  assert.equal(second.ok, true, text(second.lines));
  assert.match(text(second.lines), /✓ writer:flow: builtin:heading-present: docs\/gdd\.md has the heading "Level flow" \(line 1\)/);
  const again = await check(act(), 'flow', { by: 'claude-code' });
  assert.match(text(again.lines), /Nothing changed since they last ran/);
  r = readTask(file).record!;
  assert.deepEqual(readTask(file).problems, [], 'check events replay');
  assert.equal(r.events.filter((e) => e.event === 'check').length, 2, 'one event per run that changed something');
  assert.deepEqual(r.workers, ['claude-code'], 'running the checks made codex no worker');

  // The review settles the rest; then a file goes missing before closing.
  const passed = await reviewTask(act(), 'flow', { as: 'writer', by: 'codex', verdict: 'pass' });
  assert.equal(passed.ok, true, text(passed.lines));
  await rm(path.join(root, 'data', 'levels.json'));
  const refused = await close(act(), 'flow', { by: 'claude-code' });
  assert.equal(refused.ok, false);
  assert.match(text(refused.lines), /Ran 2 built-in checks:/);
  assert.match(text(refused.lines), /✗ writer:data: builtin:json-valid: data\/levels\.json isn't in the repository/);
  assert.match(text(refused.lines), /can't close: 1 thing is open/);
  assert.equal(readTask(file).record!.items.find((i) => i.id === 'writer:data')!.status, 'failed', 'the result is recorded even though it refused');

  await write(root, { 'data/levels.json': '{ "levels": [] }\n' });
  const closed = await close(act(), 'flow', { by: 'claude-code' });
  assert.equal(closed.ok, true, text(closed.lines));
  assert.match(text(closed.lines), /✓ writer:data: builtin:json-valid: data\/levels\.json is valid JSON/);
  const sealed = readTask(file);
  assert.deepEqual(sealed.problems, []);
  assert.equal(sealed.record!.events.at(-1)!.event, 'close');
  assert.equal(sealed.record!.events.at(-2)!.event, 'check', 'the run at close is recorded before the seal');

  // The guard replays the same record: no E4.
  const guard = spawnSync(process.execPath, [path.join(SUITE, 'scripts', 'profile-check.mjs'), root, '--base', 'HEAD', '--tasks', path.join(root, '.lore', 'tasks')], { encoding: 'utf8' });
  assert.equal(guard.status, 0, `${guard.stdout}${guard.stderr}`);
  assert.doesNotMatch(`${guard.stdout}${guard.stderr}`, /E4/);
});

// ── lore profile new ────────────────────────────────────────────────

test('lore profile new drafts a unit that validates, and records its author, who then can’t review it', async () => {
  const root = await units({}, { 'lore/policies/verification.md': '# Verification\n' });
  const act = () => ({ set: load(root, CATALOG), gate: agent, now, suiteDir: SUITE });

  // An id LORE's catalog ships is refined from its version, not drafted again.
  const shipped = await newUnit(act(), 'qa/playtest', { by: 'claude-code', extends: 'qa' });
  assert.equal(shipped.ok, false);
  assert.match(text(shipped.lines), /^qa\/playtest exists \(1\.0\.0 in LORE's catalog\)\. A new version starts from one: `lore profile new qa\/playtest --from qa\/playtest@1\.0\.0 --version 1\.1\.0 --by YOUR-ID`\.$/m);

  const made = await newUnit(act(), 'qa/load', { by: 'claude-code', extends: 'qa' });
  assert.equal(made.ok, true, text(made.lines));
  assert.match(text(made.lines), /Drafted qa\/load@1\.0\.0, a professional \(extends qa@1\.0\.0\): lore\/profiles\/qa\/load\/1\.0\.0\/professional\.json and ROLE\.md/);
  // The next step sends the author to the policy, so the first draft adds it to an install from before 0.4.0.
  assert.match(text(made.lines), /Added lore\/policies\/profiles\.md/);
  assert.equal(existsSync(path.join(root, 'lore', 'policies', 'profiles.md')), true);
  const set = load(root, CATALOG);
  const unit = lookup(set, 'qa/load')!;
  assert.equal(ok(unit), true, JSON.stringify(unit.issues));
  assert.equal(unit.manifest?.kind === 'professional' && unit.manifest.extends, 'qa@1.0.0');
  assert.equal(unit.manifest?.title, 'Load');
  const ledger = readLedger(set.projectDir, 'lore/profiles');
  assert.deepEqual(ledger.problems, []);
  const draft = ledger.entries.at(-1)!;
  assert.deepEqual([draft.event, draft.by, draft.ref, draft.digest, draft.note], ['draft', 'claude-code', 'qa/load@1.0.0', unit.digest, 'extends qa@1.0.0'], 'the digest is the one LORE reads');
  assert.equal(authorOf(ledger, 'qa/load@1.0.0'), 'claude-code');

  const validated = validateHere(set, [unit]);
  assert.equal(validated.failed, false);
  assert.match(text(validated.lines), /it adds nothing to qa@1\.0\.0 yet/);
  const own = await review({ set, gate: agent, now }, 'qa/load@1.0.0', { by: 'claude-code', verdict: 'pass' });
  assert.equal(own.ok, false);
  assert.match(text(own.lines), /claude-code drafted it, so its review has to come from someone else/);

  assert.match(text((await newUnit(act(), 'qa/load', { by: 'claude-code' })).lines), /qa\/load exists \(1\.0\.0\)\. A new version starts from one: `lore profile new qa\/load --from qa\/load@1\.0\.0 --version 1\.1\.0 --by YOUR-ID/);
  assert.match(text((await newUnit(act(), 'qa/load', { by: 'codex', from: 'qa/load@1.0.0', version: '1.0.0' })).lines), /1\.0\.0 isn't later than 1\.0\.0/);
  const next = await newUnit(act(), 'qa/load', { by: 'codex', from: 'qa/load@1.0.0', version: '1.1.0' });
  assert.equal(next.ok, true, text(next.lines));
  assert.doesNotMatch(text(next.lines), /Added lore\/policies/, 'only once');
  const copy = JSON.parse(await readFile(path.join(root, 'lore', 'profiles', 'qa', 'load', '1.1.0', 'professional.json'), 'utf8'));
  assert.deepEqual([copy.version, copy.extends], ['1.1.0', 'qa@1.0.0']);
  assert.equal(readLedger(set.projectDir, 'lore/profiles').entries.at(-1)!.note, 'from qa/load@1.0.0');

  const profile = await newUnit(act(), 'arcade', { by: 'claude-code', profile: true, title: 'Arcade games' });
  assert.equal(profile.ok, true, text(profile.lines));
  assert.equal(existsSync(path.join(root, 'lore', 'profiles', 'arcade', '1.0.0', 'PROFILE.md')), true);
  assert.equal(ok(lookup(load(root, CATALOG), 'arcade')!), true);

  const refusals: [string | undefined, Parameters<typeof newUnit>[2], RegExp][] = [
    ['core/x', { by: 'claude-code' }, /"core" is reserved/],
    ['verification/x', { by: 'claude-code' }, /"verification" is reserved/],
    ['Bad Id', { by: 'claude-code' }, /isn't an id/],
    ['x', {}, /--by names who drafts it/],
    ['x', { by: 'owner' }, /for the owner, at a terminal/],
    ['x', { by: 'claude-code', profile: true, extends: 'qa' }, /A profile doesn't extend anything/],
    ['x', { by: 'claude-code', extends: 'arcade' }, /arcade@1\.0\.0 is a profile/],
    ['x', { by: 'claude-code', extends: 'nobody' }, /No professional "nobody"/],
    ['x', { by: 'claude-code', from: 'qa@1.0.0', version: '2.0.0' }, /--from makes a new version of the same unit/],
    ['x', { by: 'claude-code', title: 'two\nlines' }, /--title is one line/],
    [undefined, { by: 'claude-code' }, /usage: lore profile new <id>/],
  ];
  for (const [id, opts, why] of refusals) {
    const out = await newUnit(act(), id, opts);
    assert.equal(out.ok, false, `${id}: ${text(out.lines)}`);
    assert.match(text(out.lines), why);
  }

  const bare = await units({}, {});
  assert.match(text((await newUnit({ set: load(bare, CATALOG), gate: agent, now }, 'x', { by: 'claude-code' })).lines), /LORE isn't installed in this repository/);
});

// ── What validate adds ──────────────────────────────────────────────

test('sources: a file here or an error, an edition for what was read online, no date to come; the catalog’s only warn', async () => {
  const tester: Json = {
    schema: 1,
    kind: 'professional',
    id: 'tester',
    version: '1.0.0',
    title: 'Tester',
    requirements: [req('tester:a', 'evidence', { basis: 'established-practice', sources: ['here', 'gone', 'web', 'later'] })],
    sources: [
      { id: 'here', title: 'A guide here', path: 'docs/guide.md' },
      { id: 'gone', title: 'A guide that went', path: 'docs/gone.md' },
      { id: 'web', title: 'A page', url: 'https://example.org/page', retrieved: '2026-12-01' },
      { id: 'later', title: 'A page from the future', url: 'https://example.org/next', version: '2', retrieved: '2099-01-01' },
    ],
  };
  const root = await units({ 'lore/profiles/tester/1.0.0': { manifest: tester } }, { 'docs/guide.md': '# Guide\n' });
  const set = load(root, CATALOG);
  const out = validateHere(set, undefined, new Date(Date.UTC(2026, 11, 9)));
  const lines = text(out.lines);
  assert.equal(out.failed, true);
  assert.match(lines, /✗ tester@1\.0\.0/);
  assert.match(lines, /sources\[1\]: source "gone" names docs\/gone\.md, which isn't in this repository: a source nobody can open can't support anything/);
  assert.match(lines, /sources\[2\]: source "web" doesn't say which version it is or when it was published/);
  assert.match(lines, /sources\[3\]\.retrieved: source "later" says it was read on 2099-01-01, which hasn't come yet/);
  assert.doesNotMatch(lines, /source "here"/);
  // LORE's catalog cites its own policies, which this repository doesn't have: a warning, not a failure.
  assert.match(lines, /✓ qa@1\.0\.0 .*\n {6}! sources: 2 sources name files that aren't in this repository: lore\/policies\/verification\.md, lore\/policies\/adversarial-check\.md\. A source nobody can open/);
  // An undated page in LORE's catalog is nothing this project can act on: LORE's own tests hold the catalog to disclosing it.
  assert.match(lines, /✓ game@1\.0\.0/);
  assert.doesNotMatch(lines, /source "ldb-[a-z]+" doesn't say which version/);

  // Several undated pages are one line with a count, as the catalog's missing files are above.
  const pages = ['a', 'b', 'c'].map((id) => ({ id, title: `Page ${id}`, url: `https://example.org/${id}`, retrieved: '2026-12-01' }));
  const writer: Json = { ...tester, id: 'writer', title: 'Writer', requirements: [req('writer:a', 'evidence', { basis: 'established-practice', sources: ['a', 'b', 'c'] })], sources: pages };
  const many = await units({ 'lore/profiles/writer/1.0.0': { manifest: writer } });
  const manyLines = text(validateHere(load(many, CATALOG), undefined, new Date(Date.UTC(2026, 11, 9))).lines);
  assert.match(manyLines, /^ {6}! sources: 3 sources \("a", "b", "c"\) don't say which version they are or when they were published: name the edition/m);
  assert.doesNotMatch(manyLines, /source "a" doesn't say/);

  // A unit written here with a source that isn't here can't pass a review, or be approved.
  const reviewed = await review({ set: load(root, CATALOG), gate: agent, now }, 'tester@1.0.0', { by: 'codex', verdict: 'pass' });
  assert.equal(reviewed.ok, false);
  assert.match(text(reviewed.lines), /It has errors, so it can't pass/);
  const approval = await approve({ set: load(root, CATALOG), gate: owner, now }, ['tester@1.0.0']);
  assert.match(text(approval.lines), /✗ source "gone" names docs\/gone\.md, which isn't in this repository/);
});

test('a profile not yet hired is resolved with what project.json hires: what it would bring shows as a warning', async () => {
  const pro = (version: string): Json => ({ schema: 1, kind: 'professional', id: 'pro', version, title: 'Pro', requirements: [req('pro:x', 'evidence')] });
  const profile = (id: string, version: string): Json => ({ schema: 1, kind: 'profile', id, version: '1.0.0', title: id, staff: [{ role: 'worker', professional: `pro@${version}`, scope: { paths: [`${id}/**`] } }] });
  const catalog = await units({ 'pro/1.0.0': { manifest: pro('1.0.0') }, 'pro/2.0.0': { manifest: pro('2.0.0') }, 'site/1.0.0': { manifest: profile('site', '1.0.0') } });
  const root = await units({ 'lore/profiles/extra/1.0.0': { manifest: profile('extra', '2.0.0') } }, { 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['site@1.0.0'] })}\n` });
  const set = load(root, catalog);
  const out = validateHere(set, [lookup(set, 'extra')!]);
  assert.equal(out.failed, false, 'the owner settles it when hiring');
  assert.match(text(out.lines), /! hired with what lore\/profiles\/project\.json hires \(site@1\.0\.0\): .*pro/);
  const hired = validateHere(load(root, catalog), [lookup(load(root, catalog), 'site')!]);
  assert.doesNotMatch(text(hired.lines), /hired with what/, 'nothing to add for what is already hired');
});

// ── The hand-off, and the policy on the first hire ──────────────────

test('the first activation adds lore/policies/profiles.md; the hand-off offers to refine the base professionals hired', async () => {
  const shop: Json = {
    schema: 1,
    kind: 'profile',
    id: 'shop',
    version: '1.0.0',
    title: 'Shop',
    staff: [
      { role: 'qa', professional: 'qa@1.0.0', scope: { paths: ['src/**'] } },
      { role: 'designer', professional: 'designer@1.0.0', scope: { paths: ['ui/**'] } },
    ],
  };
  const catalog = await units({ 'shop/1.0.0': { manifest: shop } });
  // LORE's catalog units, copied in so this test's catalog has them too.
  for (const id of ['qa', 'designer']) {
    for (const f of ['professional.json', 'ROLE.md']) {
      await write(catalog, { [`${id}/1.0.0/${f}`]: await readFile(path.join(CATALOG, id, '1.0.0', f)) });
    }
  }
  const root = await units({}, { 'lore/policies/verification.md': '# Verification\n', 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] })}\n` });
  assert.deepEqual(barebonesHires(root), [], 'nothing active yet');
  const base = { set: load(root, catalog), now, suiteDir: SUITE };
  assert.equal((await approve({ ...base, gate: owner }, [])).ok, true);
  const activated = await activate({ ...base, gate: owner });
  assert.equal(activated.ok, true, text(activated.lines));
  assert.match(text(activated.lines), /Added lore\/policies\/profiles\.md/);
  assert.equal(await readFile(path.join(root, 'lore', 'policies', 'profiles.md'), 'utf8'), await readFile(path.join(SUITE, 'policies', 'profiles.md'), 'utf8'));
  await writeFile(path.join(root, 'lore', 'policies', 'profiles.md'), '# Ours now\n');
  await activate({ ...base, set: load(root, catalog), gate: owner });
  assert.equal(await readFile(path.join(root, 'lore', 'policies', 'profiles.md'), 'utf8'), '# Ours now\n', 'the owner’s copy is never overwritten');

  const barebones = barebonesHires(root);
  assert.deepEqual(barebones, ['designer', 'qa']);
  const prompt = handoffPrompt('codex', 'node .lore/lore.mjs', barebones);
  assert.match(prompt, /1\) The board is empty.* 2\) The hired staff includes base professionals \(designer, qa\), .*as lore\/policies\/profiles\.md describes, and start that research only if I say so\. 3\) Go through the Provider Memory table/);
  assert.doesNotMatch(prompt, /["%^&|<>!\r\n`]/, 'nothing cmd.exe would change');
  assert.doesNotMatch(handoffPrompt('codex'), /base professionals/, 'no staff, no offer');
});

test('the suite carries the policy: its dispatch row, and its name reserved for units', async () => {
  const lore = await readFile(path.join(SUITE, 'LORE.md'), 'utf8');
  assert.match(lore, /\| Hiring, refining, or writing a profile or professional; reviewing one for someone else \| `lore\/policies\/profiles\.md`/);
  assert.equal(RESERVED.includes('profiles'), true);
});
