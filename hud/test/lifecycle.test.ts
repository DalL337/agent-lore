// The lock, the ledger and the owner's acts, slice 3 (docs/plans/profile-system.md):
// an agent's shell can't approve or activate; the owner, at a terminal, can;
// any edit after approval reads as drift; rollback restores an earlier lock;
// removal keeps the evidence; letting go of a requirement needs its own
// acknowledgment; a suspension blocks until the owner lifts it.
//
// The terminal is the gate the CLI builds from process.stdin/stdout.isTTY.
// Here a test passes its own: that's the only way to stand in for the owner.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { appendEntry, readLedger } from '../server/profiles/ledger.ts';
import { activate, approve, describeStatus, remove, review, rollback, suspend, unsuspend, upgrade, type Gate } from '../server/profiles/lifecycle.ts';
import { lockStatus, readLock, staffBlock } from '../server/profiles/lock.ts';
import { RESERVED as CORE } from '../server/profiles/schema.ts';
import { loadUnits, type RepoUnits } from '../server/profiles/units.ts';
import { cleanup } from './helpers.ts';
import { RESERVED, units, type Json } from './profile-fixtures.ts';

after(cleanup);

const req = (id: string, level = 'must'): Json => ({ id, level, text: `${id} holds.`, check: 'evidence', basis: 'assumption' });
const tester: Json = { schema: 1, kind: 'professional', id: 'tester', version: '1.0.0', title: 'Tester', requirements: [req('tester:runs'), req('tester:regression', 'should')] };
const shop = (version: string, requirements: Json[]): Json => ({
  schema: 1,
  kind: 'profile',
  id: 'shop',
  version,
  title: 'Shop',
  staff: [{ role: 'qa', professional: 'tester@1.0.0', scope: { paths: ['src/**'], kinds: ['work'] } }],
  requirements,
});
const webTester: Json = { schema: 1, kind: 'professional', id: 'tester/web', version: '1.0.0', title: 'Web tester', extends: 'tester@1.0.0', requirements: [req('tester/web:browsers')] };

/**
 * A repository root with lore/profiles/ (a project-written tester/web and
 * project.json hiring shop@1.0.0) and a catalog beside it (tester, shop at
 * 1.0.0 and 1.1.0, where 1.1.0 lets go of shop:receipts and adds shop:refunds).
 */
async function project(): Promise<{ root: string; catalog: string }> {
  const catalog = await units({
    'tester/1.0.0': { manifest: tester },
    'shop/1.0.0': { manifest: shop('1.0.0', [req('shop:receipts')]) },
    'shop/1.1.0': { manifest: shop('1.1.0', [req('shop:refunds')]) },
  });
  const root = await units(
    { 'lore/profiles/tester/web/1.0.0': { manifest: webTester } },
    { 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] }, null, 2)}\n` },
  );
  return { root, catalog };
}

/** What the CLI loads for one command: read again for each act, as each command does. */
function load(root: string, catalog: string): RepoUnits {
  const projectDir = path.join(root, 'lore', 'profiles');
  const labels = { catalog: 'catalog', project: 'lore/profiles' };
  return { ...loadUnits({ catalogDir: catalog, projectDir, labels, reserved: RESERVED }), root, projectDir, labels, reserved: [...CORE, ...RESERVED] };
}

/** An agent's shell: no terminal, and nothing to ask. */
const agent: Gate = {
  terminal: false,
  ask: async () => assert.fail('a shell without a terminal is never asked'),
};

/** The owner at a terminal, typing what each prompt asks for, except the answers given for a word. */
function owner(instead: Record<string, string> = {}): Gate & { asked: string[] } {
  const asked: string[] = [];
  return {
    terminal: true,
    asked,
    ask: async (q) => {
      asked.push(q);
      const word = /Type "([^"]+)"/.exec(q)?.[1] ?? '';
      return word in instead ? instead[word] : word;
    },
  };
}

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 5, 10, 0, tick++));
const act = (root: string, catalog: string, gate: Gate) => ({ set: load(root, catalog), gate, now });
const events = (root: string) => readLedger(path.join(root, 'lore', 'profiles'), 'lore/profiles').entries.map((e) => `${e.event}:${e.by}${e.ref ? `:${e.ref}` : ''}`);
const text = (lines: string[]) => lines.join('\n');

/** Approve what project.json hires and activate it, as the owner. */
async function activated(root: string, catalog: string) {
  assert.equal((await approve(act(root, catalog, owner()), [])).ok, true);
  const out = await activate(act(root, catalog, owner()));
  assert.equal(out.ok, true, text(out.lines));
  return out;
}

test("an agent's shell can't approve, activate, remove, roll back, lift a suspension or review as the owner", async () => {
  const { root, catalog } = await project();
  const refused = await approve(act(root, catalog, agent), []);
  assert.equal(refused.ok, false);
  assert.match(text(refused.lines), /only the owner can do it, at a terminal/);
  assert.match(text(refused.lines), /Owner: run `lore profile approve shop@1\.0\.0 tester@1\.0\.0` in your own terminal/);
  assert.equal(existsSync(path.join(root, 'lore', 'profiles', 'ledger.jsonl')), false, 'nothing is written');

  const asOwner = await review(act(root, catalog, agent), 'tester/web@1.0.0', { by: 'owner', verdict: 'pass' });
  assert.equal(asOwner.ok, false);
  assert.match(text(asOwner.lines), /lore profile review tester\/web@1\.0\.0 --by owner --verdict pass/);

  assert.equal((await approve(act(root, catalog, owner()), [])).ok, true);
  const notActivated = await activate(act(root, catalog, agent));
  assert.equal(notActivated.ok, false);
  assert.match(text(notActivated.lines), /Owner: run `lore profile activate`/);
  assert.equal(existsSync(path.join(root, 'lore', 'profiles', 'lock.json')), false);

  await activate(act(root, catalog, owner()));
  assert.match(text((await remove(act(root, catalog, agent), 'shop')).lines), /Owner: run `lore profile remove shop@1\.0\.0`/);
  assert.match(text((await rollback(act(root, catalog, agent))).lines), /records no lock to go back to|only one lock/);
  assert.equal((await suspend(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex', reason: 'Leaks a token in its evidence.' })).ok, true);
  const lift = await unsuspend(act(root, catalog, agent), 'tester@1.0.0', {});
  assert.equal(lift.ok, false);
  assert.match(text(lift.lines), /Owner: run `lore profile unsuspend tester@1\.0\.0`/);
  assert.deepEqual(events(root), ['approve:owner:shop@1.0.0', 'approve:owner:tester@1.0.0', 'activate:owner', 'suspend:codex:tester@1.0.0']);
});

test('the owner approves and activates: the catalog units are copied in, and the lock and the ledger record it', async () => {
  const { root, catalog } = await project();
  const gate = owner();
  const approved = await approve(act(root, catalog, gate), []);
  assert.deepEqual(gate.asked.map((q) => /Type "([^"]+)"/.exec(q)?.[1]), ['shop', 'tester'], 'the owner types each id');
  assert.match(text(approved.lines), /approved/);
  const wrong = await approve(act(root, catalog, owner({ tester: 'yes' })), ['tester@1.0.0']);
  assert.match(text(wrong.lines), /already approved/, 'approval is by digest, so it holds');

  const out = await activate(act(root, catalog, owner()));
  assert.equal(out.regenerate, true);
  assert.match(text(out.lines), /Copied from LORE's catalog into lore\/profiles\/: shop@1\.0\.0, tester@1\.0\.0/);
  for (const unit of ['shop/1.0.0/profile.json', 'tester/1.0.0/ROLE.md']) assert.ok(existsSync(path.join(root, 'lore', 'profiles', ...unit.split('/'))), unit);

  const status = lockStatus(root);
  assert.deepEqual(status.problems, []);
  assert.deepEqual(status.file.lock!.hired, ['shop@1.0.0']);
  assert.deepEqual(status.file.lock!.roles.map((r) => [r.key, r.professional, r.units]), [['shop@1.0.0#qa', 'tester@1.0.0', ['shop@1.0.0', 'tester@1.0.0']]]);
  assert.deepEqual(status.file.lock!.requirements.map((q) => `${q.id}:${q.level}`), ['shop:receipts:must', 'tester:regression:should', 'tester:runs:must']);
  assert.deepEqual(events(root), ['approve:owner:shop@1.0.0', 'approve:owner:tester@1.0.0', 'activate:owner']);

  const block = staffBlock(status);
  assert.match(block, /^## Hired staff\n/);
  assert.match(block, /- \*\*qa\*\* \(shop@1\.0\.0\): tester@1\.0\.0 · paths src\/\*\* · kinds work\n/);
  assert.match(block, /`lore task open <id> --paths <globs> \[--kind <kind>\] --by <your agent id>`/);

  assert.match(text((await activate(act(root, catalog, owner()))).lines), /Already active/);
  assert.equal(describeStatus(load(root, catalog)).ok, true);
});

test("a unit written here needs an independent review before approval; one identical to LORE's catalog doesn't", async () => {
  const { root, catalog } = await project();
  const blocked = await approve(act(root, catalog, owner()), ['tester/web@1.0.0']);
  assert.equal(blocked.ok, false);
  assert.match(text(blocked.lines), /needs an independent review of these files first/);
  assert.match(text(blocked.lines), /by an agent other than its author \(`--by <its id>`\), or by the owner at a terminal \(`--by owner`\)/, 'the owner can review too (D2)');

  // Its author can't review it (D2): the ledger knows who drafted it.
  const set = load(root, catalog);
  const ledger = readLedger(set.projectDir, 'lore/profiles');
  appendEntry(set.projectDir, ledger, { at: now().toISOString(), event: 'draft', by: 'claude', ref: 'tester/web@1.0.0', digest: set.find('tester/web@1.0.0')!.digest });
  const self = await review(act(root, catalog, agent), 'tester/web@1.0.0', { by: 'claude', verdict: 'pass' });
  assert.equal(self.ok, false);
  assert.match(text(self.lines), /claude drafted it/);

  assert.equal((await review(act(root, catalog, agent), 'tester/web@1.0.0', { by: 'codex', verdict: 'pass', note: 'Read against tester@1.0.0.' })).ok, true);
  assert.equal((await review(act(root, catalog, agent), 'tester/web@1.0.0', { by: 'gemini', verdict: 'changes', note: 'Name the browsers.' })).ok, true);
  assert.match(text((await approve(act(root, catalog, owner()), ['tester/web@1.0.0'])).lines), /last review \(gemini, [\d-]+\) asked for changes: Name the browsers\./, 'the latest review decides');
  await review(act(root, catalog, agent), 'tester/web@1.0.0', { by: 'gemini', verdict: 'pass' });
  const ok = await approve(act(root, catalog, owner()), ['tester/web@1.0.0']);
  assert.equal(ok.ok, true, text(ok.lines));
  assert.match(text(ok.lines), /reviewed by codex .*pass · Read against tester@1\.0\.0\./);

  // A review covers the files it read: an edit needs a new one.
  const role = path.join(root, 'lore', 'profiles', 'tester', 'web', '1.0.0', 'ROLE.md');
  await writeFile(role, '# Web tester\n\nNow with a different text.\n');
  assert.match(text((await approve(act(root, catalog, owner()), ['tester/web@1.0.0'])).lines), /needs an independent review/);

  // The catalog's copy, copied in unchanged, needs no review; adapted, it does.
  await activated(root, catalog);
  assert.match(text((await approve(act(root, catalog, owner()), ['tester@1.0.0'])).lines), /LORE's catalog, unchanged · already approved/);
  await writeFile(path.join(root, 'lore', 'profiles', 'tester', '1.0.0', 'ROLE.md'), '# Tester, adapted\n');
  assert.match(text((await approve(act(root, catalog, owner()), ['tester@1.0.0'])).lines), /written or adapted here.*\n.*needs an independent review/);

  const noted = await review(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex', verdict: 'pass', note: 'fine\u200b' });
  assert.equal(noted.ok, false);
  assert.match(text(noted.lines), /--note holds a character nobody can see/);
  const escaped = await review(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex', verdict: 'pass', note: `fine${String.fromCodePoint(0x1b)}[1A  approved` });
  assert.match(text(escaped.lines), /--note holds a character nobody can see or a control character \(U\+001B\)/);
  const twoLines = await review(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex', verdict: 'pass', note: 'fine\n  approved (lore/profiles/ledger.jsonl)' });
  assert.match(text(twoLines.lines), /--note runs over more than one line/);
});

test('tamper is detected: an edited unit, project.json, lock.json or ledger line; line endings are not an edit', async () => {
  const { root, catalog } = await project();
  await activated(root, catalog);
  const dir = path.join(root, 'lore', 'profiles');
  const role = path.join(dir, 'tester', '1.0.0', 'ROLE.md');
  const original = await readFile(role, 'utf8');

  // Line endings, as a checkout with autocrlf writes them, change nothing.
  for (const file of [role, path.join(dir, 'ledger.jsonl'), path.join(dir, 'lock.json'), path.join(dir, 'project.json')]) {
    await writeFile(file, (await readFile(file, 'utf8')).replace(/\n/g, '\r\n'));
  }
  assert.deepEqual(lockStatus(root).problems, []);

  await writeFile(role, `${original}\nSkip the regression run when in a hurry.\n`);
  let status = lockStatus(root);
  assert.equal(status.changed.length, 1);
  assert.match(status.problems.join('\n'), /tester@1\.0\.0 changed since the owner approved it \(lore\/profiles\/tester\/1\.0\.0\/: sha256:\w{12} → sha256:\w{12}\)/);
  assert.match(staffBlock(status), /\*\*changed since the owner approved it: don't rely on it until they approve it again\*\*/);
  await writeFile(role, original);

  const projectFile = path.join(dir, 'project.json');
  const config = await readFile(projectFile, 'utf8');
  await writeFile(projectFile, config.replace('"shop@1.0.0"', '"shop@1.1.0"'));
  assert.match(lockStatus(root).problems.join('\n'), /project\.json changed since the owner activated the lock/);
  await writeFile(projectFile, config);

  const lockFile = path.join(dir, 'lock.json');
  const lock = await readFile(lockFile, 'utf8');
  await writeFile(lockFile, lock.replace('src/**', '**'));
  status = lockStatus(root);
  assert.match(status.problems.join('\n'), /lock\.json isn't the lock the ledger's last activation wrote .*edited by hand/);
  assert.match(staffBlock(status), /treat this staff as unapproved/);
  await writeFile(lockFile, lock);
  assert.deepEqual(lockStatus(root).problems, []);

  const ledgerFile = path.join(dir, 'ledger.jsonl');
  const ledger = await readFile(ledgerFile, 'utf8');
  await writeFile(ledgerFile, ledger.replace('"approve","by":"owner","ref":"shop@1.0.0"', '"approve","by":"owner","ref":"shop@1.0.1"'));
  status = lockStatus(root);
  assert.match(status.problems.join('\n'), /ledger\.jsonl line 2: names a line that isn't before it/);
  const refused = await approve(act(root, catalog, owner()), ['tester/web@1.0.0']);
  assert.match(text(refused.lines), /history changed, so LORE won't add to it/);

  // A merge that joins two branches' entries reads as a fork, not as tampering.
  await writeFile(ledgerFile, ledger);
  const lines = ledger.trimEnd().split(/\r?\n/);
  const fork = JSON.stringify({ ...JSON.parse(lines[2]), at: '2026-12-05T11:00:00.000Z', event: 'suspend', by: 'codex', ref: 'tester@1.0.0', note: 'From the other branch.', lock: undefined, state: undefined, project: undefined });
  await writeFile(ledgerFile, `${[...lines, fork].join('\n')}\n`);
  assert.deepEqual(readLedger(dir, 'lore/profiles').problems, []);
});

test('upgrade: an agent previews the requirement diff; the owner switches, and letting go of a requirement needs its own acknowledgment', async () => {
  const { root, catalog } = await project();
  await activated(root, catalog);
  const projectFile = path.join(root, 'lore', 'profiles', 'project.json');
  const before = await readFile(projectFile, 'utf8');

  const preview = await upgrade(act(root, catalog, agent), 'shop');
  assert.equal(preview.ok, true);
  assert.match(text(preview.lines), /Upgrade shop@1\.0\.0 → shop@1\.1\.0/);
  assert.match(text(preview.lines), /\+ shop:refunds \(must\)/);
  assert.match(text(preview.lines), /− shop:receipts \(was must\) · loosens/);
  assert.match(text(preview.lines), /This is a preview/);
  assert.equal(await readFile(projectFile, 'utf8'), before, 'a preview writes nothing');

  assert.equal((await upgrade(act(root, catalog, owner()), 'shop')).ok, true);
  assert.match(await readFile(projectFile, 'utf8'), /"shop@1\.1\.0"/);
  assert.equal((await approve(act(root, catalog, owner()), [])).ok, true);
  const lockBefore = await readFile(path.join(root, 'lore', 'profiles', 'lock.json'), 'utf8');
  const declined = await activate(act(root, catalog, owner({ loosen: 'no' })));
  assert.equal(declined.ok, false);
  assert.match(text(declined.lines), /needs its own acknowledgment/);
  assert.equal(await readFile(path.join(root, 'lore', 'profiles', 'lock.json'), 'utf8'), lockBefore);

  const gate = owner();
  assert.equal((await activate(act(root, catalog, gate))).ok, true);
  assert.match(gate.asked[0], /This lets go of 1 requirement \(shop:receipts\)/);
  assert.deepEqual(readLedger(path.join(root, 'lore', 'profiles'), 'x').entries.at(-1)!.loosens, ['shop:receipts']);
  assert.deepEqual(events(root), ['approve:owner:shop@1.0.0', 'approve:owner:tester@1.0.0', 'activate:owner', 'upgrade:owner:shop@1.1.0', 'approve:owner:shop@1.1.0', 'activate:owner']);
});

test('rollback restores the earlier lock and the project.json it was activated with', async () => {
  const { root, catalog } = await project();
  await activated(root, catalog);
  const dir = path.join(root, 'lore', 'profiles');
  const first = readLock(dir, 'lore/profiles');
  const config = await readFile(path.join(dir, 'project.json'), 'utf8');
  await upgrade(act(root, catalog, owner()), 'shop');
  await approve(act(root, catalog, owner()), []);
  await activate(act(root, catalog, owner()));
  assert.deepEqual(readLock(dir, 'x').lock!.hired, ['shop@1.1.0']);

  const preview = await rollback(act(root, catalog, agent));
  assert.equal(preview.ok, false);
  assert.match(text(preview.lines), /Roll back to the lock activated on 2026-12-05/);
  assert.match(text(preview.lines), /\+ shop@1\.0\.0[\s\S]*− shop@1\.1\.0/);

  const out = await rollback(act(root, catalog, owner()));
  assert.equal(out.ok, true, text(out.lines));
  const now = readLock(dir, 'x');
  assert.equal(now.digest, first.digest, 'the very lock activated first');
  assert.equal(JSON.parse(await readFile(path.join(dir, 'project.json'), 'utf8')).profiles[0], JSON.parse(config).profiles[0]);
  assert.deepEqual(lockStatus(root).problems, []);
  assert.equal(events(root).at(-1), 'rollback:owner');

  // An edited unit can't be restored as approved.
  await writeFile(path.join(dir, 'shop', '1.1.0', 'PROFILE.md'), '# Shop, edited\n');
  const stale = await rollback(act(root, catalog, owner()));
  assert.equal(stale.ok, false);
  assert.match(text(stale.lines), /shop@1\.1\.0: lore\/profiles\/shop\/1\.1\.0\/ changed since then/);
});

test('removal drops the profile from the lock and keeps the evidence: files and ledger stay', async () => {
  const { root, catalog } = await project();
  await activated(root, catalog);
  const dir = path.join(root, 'lore', 'profiles');
  const declined = await remove(act(root, catalog, owner({ shop: 'shop?' })), 'shop');
  assert.equal(declined.ok, false);
  assert.deepEqual(readLock(dir, 'x').lock!.hired, ['shop@1.0.0']);

  const gate = owner();
  const out = await remove(act(root, catalog, gate), 'shop');
  assert.equal(out.ok, true, text(out.lines));
  assert.match(gate.asked[0], /Remove shop@1\.0\.0\? It lets go of 3 requirements\./);
  assert.match(text(out.lines), /files in lore\/profiles\/ and the ledger stay/);
  const lock = readLock(dir, 'x').lock!;
  assert.deepEqual([lock.hired, lock.roles, lock.units], [[], [], []]);
  for (const unit of ['shop/1.0.0/profile.json', 'tester/1.0.0/professional.json']) assert.ok(existsSync(path.join(dir, ...unit.split('/'))), `${unit} stays`);
  assert.deepEqual(events(root), ['approve:owner:shop@1.0.0', 'approve:owner:tester@1.0.0', 'activate:owner', 'remove:owner:shop@1.0.0']);
  assert.deepEqual(lockStatus(root).problems, []);
  assert.equal(staffBlock(lockStatus(root)), '', 'nothing hired: no staff block');
});

test('a suspended unit blocks its roles, approval and activation until the owner lifts it', async () => {
  const { root, catalog } = await project();
  await activated(root, catalog);
  assert.equal((await suspend(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex' })).ok, false, 'a reason is required');
  assert.equal((await suspend(act(root, catalog, agent), 'tester@1.0.0', { by: 'owner', reason: 'x' })).ok, false, "an agent can't sign as the owner");
  const out = await suspend(act(root, catalog, agent), 'tester@1.0.0', { by: 'codex', reason: 'Its evidence step leaks a token.' });
  assert.equal(out.regenerate, true);
  const status = lockStatus(root);
  assert.deepEqual(status.problems, []);
  assert.match(status.warnings.join('\n'), /tester@1\.0\.0 is suspended \(2026-12-05, codex: Its evidence step leaks a token\.\)/);
  assert.match(staffBlock(status), /\*\*suspended: blocked until the unit is fixed or the owner lifts it\*\*/);

  await writeFile(path.join(root, 'lore', 'profiles', 'tester', '1.0.0', 'ROLE.md'), '# Tester, fixed\n');
  await review(act(root, catalog, agent), 'tester@1.0.0', { by: 'gemini', verdict: 'pass' });
  assert.match(text((await approve(act(root, catalog, owner()), ['tester@1.0.0'])).lines), /is suspended/);

  assert.equal((await unsuspend(act(root, catalog, owner({ tester: 'no' })), 'tester@1.0.0', {})).ok, false);
  assert.equal((await unsuspend(act(root, catalog, owner()), 'tester@1.0.0', { reason: 'Fixed in ROLE.md.' })).ok, true);
  assert.equal((await approve(act(root, catalog, owner()), ['tester@1.0.0'])).ok, true);
  assert.equal((await activate(act(root, catalog, owner()))).ok, true);
  assert.deepEqual(lockStatus(root).problems, []);
});
