import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { brief } from '../server/main.ts';
import { createBoardStore } from '../server/board.ts';
import { activate, approve, suspend, type Gate } from '../server/profiles/lifecycle.ts';
import { applyProposal, chooseProfessional, recordProposal } from '../server/profiles/proposals.ts';
import { loadUnits } from '../server/profiles/units.ts';
import { cleanup, demoRepo, emptyRepo } from './helpers.ts';
import { RESERVED, units } from './profile-fixtures.ts';

after(cleanup);

test('brief lists working columns, journals and untracked journals, and points at the board policy', async () => {
  const text = await brief({ repo: await demoRepo() });
  assert.match(text, /^=== LORE board · lore-hud-demo-/);
  assert.match(text, /In progress \(1\): Empty states for first-run users/);
  assert.match(text, /Waiting on owner \(1\): Search index rollout/);
  assert.match(text, /Blocked \(1\): Webhook retries/);
  assert.doesNotMatch(text, /^Backlog \(/m, 'intake and done are summarized, not listed');
  assert.match(text, /Backlog 2 · Done 2 \(top: Retry failed writes\)/);
  assert.match(text, /Journals \(\.research\): 2 open · 1 stale · 2 concluded/);
  assert.match(text, /Inbox — active journals no card links .*2026-10-16-export-format/);
  assert.match(text, /\(lore\/policies\/board\.md\)\.$/);
});

test('brief never creates a board', async () => {
  const dir = await emptyRepo();
  const text = await brief({ repo: dir });
  assert.match(text, /No board yet/);
  assert.equal(existsSync(path.join(dir, '.lore', 'board.json')), false);
});

test('brief reports an unreadable board instead of failing', async () => {
  const dir = await demoRepo();
  await writeFile(path.join(dir, '.lore', 'board.json'), '{ nope');
  assert.match(await brief({ repo: dir }), /\.lore\/board\.json unreadable: board\.json is not valid JSON/);
});

test('brief names the hired staff, drift, suspensions and the owner’s recent acts; nothing while nothing is hired', async () => {
  const dir = await demoRepo();
  const quiet = await brief({ repo: dir });
  assert.doesNotMatch(quiet, /Staff/);

  const req = (id: string) => ({ id, level: 'must', text: `${id} holds.`, check: 'evidence', basis: 'assumption' });
  const catalog = await units({
    'tester/1.0.0': { manifest: { schema: 1, kind: 'professional', id: 'tester', version: '1.0.0', title: 'Tester', requirements: [req('tester:runs')] } },
    'shop/1.0.0': { manifest: { schema: 1, kind: 'profile', id: 'shop', version: '1.0.0', title: 'Shop', staff: [{ role: 'qa', professional: 'tester@1.0.0', scope: { kinds: ['work'] } }] } },
  });
  const projectDir = path.join(dir, 'lore', 'profiles');
  await mkdir(projectDir, { recursive: true });
  await writeFile(path.join(projectDir, 'project.json'), JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] }));
  assert.match(await brief({ repo: dir }), /^Staff: none active yet\. lore\/profiles\/project\.json hires shop@1\.0\.0; the owner approves and activates it/m);

  const labels = { catalog: 'catalog', project: 'lore/profiles' };
  const set = () => ({ ...loadUnits({ catalogDir: catalog, projectDir, labels, reserved: RESERVED }), root: dir, projectDir, labels, reserved: RESERVED });
  const owner: Gate = { terminal: true, ask: async (q) => /Type "([^"]+)"/.exec(q)![1] };
  await approve({ set: set(), gate: owner }, []);
  await activate({ set: set(), gate: owner });
  const active = await brief({ repo: dir });
  assert.match(active, /^Staff \(lore\/profiles\/lock\.json, activated \d{4}-\d{2}-\d{2}\): qa \(tester@1\.0\.0\)\. Before working in a role's scope, open a task: `lore task open TASK-ID --paths GLOBS --by YOUR-ID` lists what applies\.$/m);
  assert.match(active, /^Owner acts in the ledger, last 14 days: \d{4}-\d{2}-\d{2} activated shop@1\.0\.0 · \S+ approved tester@1\.0\.0 \(sha256:\w{12}\) · \S+ approved shop@1\.0\.0 \(sha256:\w{12}\)$/m);
  assert.doesNotMatch(active, /⚠/);

  await writeFile(path.join(projectDir, 'tester', '1.0.0', 'ROLE.md'), '# Tester, edited\n');
  await suspend({ set: set(), gate: { terminal: false, ask: async () => '' } }, 'tester@1.0.0', { by: 'codex', reason: 'Its evidence step leaks a token.' });
  const drifted = await brief({ repo: dir });
  assert.match(drifted, /^⚠ Staff: 1 problem, the first: tester@1\.0\.0 changed since the owner approved it .*\(`lore check` lists them\)\./m);
  assert.match(drifted, /^⚠ Suspended: tester@1\.0\.0 \(Its evidence step leaks a token\.\): its roles are blocked\.$/m);
});

test('brief names a staff proposal waiting for the owner, then the hires to apply, then nothing, then a hire chosen since', async () => {
  const dir = await demoRepo();
  const data = path.join(dir, '.lore');
  await mkdir(data, { recursive: true });
  const proposal = {
    kind: { name: 'A web service', evidence: ['lore/'] },
    professionals: [
      { id: 'qa', title: 'QA', from: 'write', why: 'It has tests.', evidence: ['lore/'] },
      { id: 'sre', title: 'SRE', from: 'write', why: 'It runs in production.', evidence: ['lore/'] },
    ],
  };
  assert.equal(recordProposal(data, dir, proposal, 'claude-a').ok, true);
  assert.match(await brief({ repo: dir }), /^Proposed staff \(A web service\): 2 of 2 still to choose\. The owner chooses in the HUD's Staff panel, or tells you and you record it \(`lore probe show`\)\.$/m);
  chooseProfessional(data, 'qa', 'hire', 'claude-a');
  chooseProfessional(data, 'sre', 'later', 'claude-a');
  assert.match(await brief({ repo: dir }), /^Proposed staff: the owner chose 1 to hire\. `lore probe apply --by YOUR-ID` adds their cards to the board\.$/m);
  const board = createBoardStore(path.join(data, 'board.json'));
  await applyProposal(data, board, 'claude-a');
  assert.doesNotMatch(await brief({ repo: dir }), /Proposed staff/);

  // A hire the owner chooses after the apply has no card: the brief says so until it's applied again.
  chooseProfessional(data, 'sre', 'hire', 'claude-a');
  assert.match(await brief({ repo: dir }), /^Proposed staff: 1 of the owner's hires has no card yet \(SRE\)\. `lore probe apply --by YOUR-ID` adds only its card\.$/m);
  await applyProposal(data, board, 'claude-a');
  assert.doesNotMatch(await brief({ repo: dir }), /Proposed staff/);
});
