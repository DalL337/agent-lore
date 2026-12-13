// Requests in the owner HUD, 0.5.0 slice 3 (docs/plans/chat-and-probe.md,
// part 2): an agent asks for an approval or an activation, which decides
// nothing; the ledger says when the owner did it, at a terminal or in the
// HUD; a request whose digest or key changed goes stale; the owner can
// decline; at most 20 are open; `--wait` waits; the brief reports answers.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { createOwnerDesk } from '../server/owner.ts';
import { startHud, type RunningHud } from '../server/main.ts';
import { readLedger } from '../server/profiles/ledger.ts';
import { activate, approve, review, type Gate } from '../server/profiles/lifecycle.ts';
import { answerOf, askActivate, askApprove, declineRequest, MAX_OPEN, readRequests, requestLines, settleRequests, waitForRequests } from '../server/profiles/requests.ts';
import { loadRepoUnits } from '../server/profiles/units.ts';
import type { StaffView } from '../shared/types.ts';
import { cleanup } from './helpers.ts';
import { units, type Json } from './profile-fixtures.ts';

after(cleanup);

const req = (id: string): Json => ({ id, level: 'must', text: `${id} holds.`, check: 'evidence', basis: 'assumption' });
const tester: Json = { schema: 1, kind: 'professional', id: 'tester', version: '1.0.0', title: 'Tester', requirements: [req('tester:runs')] };
const shop: Json = {
  schema: 1,
  kind: 'profile',
  id: 'shop',
  version: '1.0.0',
  title: 'Shop',
  staff: [{ role: 'qa', professional: 'tester/web@1.0.0', scope: { paths: ['src/**'], kinds: [] } }],
  requirements: [req('shop:receipts')],
};
const webTester: Json = { schema: 1, kind: 'professional', id: 'tester/web', version: '1.0.0', title: 'Web tester', extends: 'tester@1.0.0', requirements: [req('tester/web:browsers')] };

/** A package whose catalog holds tester and shop, and a repository that writes tester/web and hires shop@1.0.0. */
async function fixture() {
  const pkg = await units({ 'suite/catalog/tester/1.0.0': { manifest: tester }, 'suite/catalog/shop/1.0.0': { manifest: shop } }, { 'package.json': '{}\n' });
  const repo = await units(
    { 'lore/profiles/tester/web/1.0.0': { manifest: webTester } },
    { 'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] }, null, 2)}\n`, '.lore/board.json': '{"version":1,"columns":[{"id":"todo","title":"To do"}],"cards":[]}\n' },
  );
  const load = () => loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') });
  return { pkg, repo, data: path.join(repo, '.lore'), load };
}

const agent: Gate = { terminal: false, ask: async () => '' };
const owner: Gate = { terminal: true, ask: async (q) => /Type "([^"]+)"/.exec(q)![1] };
const ledgerOf = (repo: string) => readLedger(path.join(repo, 'lore', 'profiles'), 'lore/profiles');
const T0 = new Date('2026-12-11T09:00:00Z');

test('asking for an approval decides nothing: a request for each unit ready for the owner, once', async () => {
  const { data, load } = await fixture();
  assert.match(askApprove(data, load(), [], undefined).lines[0], /--by names who asks/);
  assert.match(askApprove(data, load(), [], 'owner').lines[0], /the owner doesn't ask, they answer/);
  assert.match(askApprove(data, load(), [], 'claude-a', 'two\nlines').lines[0], /--note is one line/);
  assert.match(askApprove(data, load(), ['nobody'], 'claude-a').lines[0], /No profile or professional "nobody" here/);

  const notReady = askApprove(data, load(), ['tester/web'], 'claude-a');
  assert.equal(notReady.ok, false);
  assert.match(notReady.lines[0], /^tester\/web@1\.0\.0 isn't ready for the owner: it .*review/);

  const asked = askApprove(data, load(), [], 'claude-a', 'The owner said yes in chat.', T0);
  assert.equal(asked.ok, true, asked.lines.join('\n'));
  assert.equal(asked.ids.length, 2, 'shop and tester, from the catalog: tester/web waits for its review');
  assert.match(asked.lines.join('\n'), /^Asked the owner to approve shop@1\.0\.0 at sha256:\w{12} \(r-[0-9a-f]{8}\): waiting in the owner HUD\.$/m);
  const files = readdirSync(path.join(data, 'requests'));
  assert.equal(files.length, 2);
  const [first] = readRequests(data);
  assert.equal(first.state, 'open');
  assert.equal(first.by, 'claude-a');
  assert.equal(first.note, 'The owner said yes in chat.');
  assert.equal(ledgerOf(path.dirname(data)).entries.length, 0, 'a request records nothing in the ledger');

  const again = askApprove(data, load(), ['shop'], 'codex-b');
  assert.deepEqual(again.ids, [asked.ids.find((id) => readRequests(data).find((r) => r.id === id)!.ref === 'shop@1.0.0')]);
  assert.match(again.lines[0], /shop@1\.0\.0 is asked for already \(r-\w+, by claude-a\)/);
  assert.equal(readdirSync(path.join(data, 'requests')).length, 2, 'no second request for the same digest');
});

test('the ledger answers a request: approved at a terminal; stale when the unit changes; the owner can decline or dismiss', async () => {
  const { repo, data, load } = await fixture();
  const ids = askApprove(data, load(), [], 'claude-a', undefined, T0).ids;
  await approve({ set: load(), gate: owner }, ['shop']);
  let all = settleRequests(data, load());
  const shopReq = all.find((r) => r.ref === 'shop@1.0.0')!;
  assert.equal(shopReq.state, 'approved');
  assert.equal(shopReq.closed?.note, 'at a terminal');
  assert.match(answerOf(shopReq), /^The owner did it: approve shop@1\.0\.0 at sha256:\w{12} \(r-\w+\), at a terminal on \d{4}-\d\d-\d\d \d\d:\d\d UTC\.$/);

  const testerReq = all.find((r) => r.ref === 'tester@1.0.0')!;
  assert.equal(declineRequest(data, testerReq.id, 'Not before the tests run green.').ok, true);
  all = readRequests(data);
  assert.equal(all.find((r) => r.id === testerReq.id)!.state, 'declined');
  assert.match(answerOf(all.find((r) => r.id === testerReq.id)!), /^The owner declined: approve tester@1\.0\.0 .*: "Not before the tests run green\."$/);
  assert.match(declineRequest(data, testerReq.id, undefined).lines[0], /was answered already: declined/);
  assert.match(declineRequest(data, shopReq.id, undefined).lines[0], /was answered already: approved/);
  assert.match(declineRequest(data, 'r-00000000', undefined).lines[0], /No request r-00000000/);
  assert.equal(ids.length, 2);

  // tester/web, reviewed, then changed after it was asked for.
  await review({ set: load(), gate: agent }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });
  const web = askApprove(data, load(), ['tester/web'], 'claude-a');
  assert.equal(web.ok, true, web.lines.join('\n'));
  await writeFile(path.join(repo, 'lore', 'profiles', 'tester', 'web', '1.0.0', 'ROLE.md'), '# Changed\n');
  const stale = settleRequests(data, load()).find((r) => r.id === web.ids[0])!;
  assert.equal(stale.state, 'stale');
  assert.match(stale.closed!.note!, /^it changed after it was asked \(now sha256:\w{12}\)$/);
  assert.equal(declineRequest(data, stale.id, undefined).ok, true, 'a stale request is dismissed');
  assert.equal(readRequests(data).find((r) => r.id === stale.id)!.closed!.note, 'dismissed: it changed after it was asked (now ' + stale.closed!.note!.split('(now ')[1]);
});

test('asking to activate: only once it is ready; activated per the ledger; stale when the plan changes', async () => {
  const { repo, data, load } = await fixture();
  const early = askActivate(data, load(), 'claude-a');
  assert.equal(early.ok, false);
  assert.equal(early.lines[0], 'Not ready to activate:');

  await review({ set: load(), gate: agent }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });
  await approve({ set: load(), gate: owner }, []);
  const asked = askActivate(data, load(), 'claude-a', undefined, T0);
  assert.equal(asked.ok, true, asked.lines.join('\n'));
  assert.match(asked.lines.at(-1)!, /^Asked the owner to activate this \(r-\w+\): waiting in the owner HUD\.$/);
  assert.deepEqual(askActivate(data, load(), 'codex-b').ids, asked.ids, 'the same plan is asked for once');

  // The plan changes (project.json hires nothing now): the request goes stale.
  const project = path.join(repo, 'lore', 'profiles', 'project.json');
  await writeFile(project, `${JSON.stringify({ schema: 1, profiles: [], waivers: [] }, null, 2)}\n`);
  assert.equal(settleRequests(data, load()).find((r) => r.id === asked.ids[0])!.state, 'stale');
  await writeFile(project, `${JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] }, null, 2)}\n`);

  const second = askActivate(data, load(), 'claude-a');
  assert.equal(second.ok, true, second.lines.join('\n'));
  await activate({ set: load(), gate: owner });
  const done = settleRequests(data, load()).find((r) => r.id === second.ids[0])!;
  assert.equal(done.state, 'activated');
  assert.equal(askActivate(data, load(), 'claude-a').lines[0], 'The staff is active as project.json hires it: nothing to activate.');
});

test('at most 20 requests are open at once', async () => {
  const { data, load } = await fixture();
  const set = load();
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(path.join(data, 'requests'), { recursive: true });
  for (let i = 0; i < MAX_OPEN; i++) {
    const id = `r-${String(i).padStart(8, '0')}`;
    // Open requests for the same unit and digest as asking would make: they stay open.
    const unit = set.find('shop@1.0.0')!;
    writeFileSync(path.join(data, 'requests', `${id}.json`), JSON.stringify({ schema: 1, id, kind: 'approve', ref: unit.ref, digest: unit.digest, by: 'flood', at: T0.toISOString(), state: 'open' }));
  }
  const refused = askApprove(data, load(), ['tester'], 'claude-a');
  assert.equal(refused.ok, false);
  assert.match(refused.lines.at(-1)!, /20 requests are open in the owner HUD already, and 20 is the most/);
});

test('--wait returns when the owner answers, or when the time is up; the brief reports each answer once', async () => {
  const { data, load } = await fixture();
  const { ids } = askApprove(data, load(), ['shop'], 'claude-a');
  const timedOut = await waitForRequests(data, ids, load, 60, 10);
  assert.equal(timedOut[0].state, 'open');
  assert.match(answerOf(timedOut[0]), /^Still waiting in the owner HUD: approve shop@1\.0\.0/);

  assert.match(requestLines(data, load(), 'lore').join('\n'), /^Requests waiting in the owner HUD: 1: approve shop@1\.0\.0 at sha256:\w{12} \(asked by claude-a\)\. The owner answers them there/);
  assert.match(requestLines(data, load(), 'node .lore/lore.mjs').join('\n'), /The owner answers them there \(`node \.lore\/lore\.mjs hud --owner` in their own terminal\)\.$/m, 'a per-project install: the command that runs there');
  const waiting = waitForRequests(data, ids, load, 10_000, 20);
  setTimeout(() => void approve({ set: load(), gate: owner }, ['shop']), 50);
  const answered = await waiting;
  assert.equal(answered[0].state, 'approved');

  const brief = requestLines(data, load(), 'lore');
  assert.equal(brief.length, 1);
  assert.match(brief[0], /^Answered since the last brief: The owner did it: approve shop@1\.0\.0/);
  assert.deepEqual(requestLines(data, load(), 'lore'), [], 'reported once');
});

// ── In the owner HUD ────────────────────────────────────────────────

function client(hud: RunningHud) {
  const port = Number(new URL(hud.url).port);
  return (method: string, pathname: string, options: { body?: unknown; session?: string } = {}) =>
    new Promise<{ status: number; json: () => any }>((resolve, reject) => {
      const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
      const r = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: pathname,
          headers: { ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(options.session ? { 'X-Lore-Owner': options.session } : {}) },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode!, json: () => JSON.parse(text) }));
        },
      );
      r.on('error', reject);
      if (payload !== undefined) r.write(payload);
      r.end();
    });
}

test('the owner HUD lists requests; approving there answers one; only the paired tab declines', async () => {
  const { pkg, repo, data, load } = await fixture();
  const said: string[] = [];
  const desk = createOwnerDesk({ events: { acted: (line) => said.push(line) } });
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg, owner: desk });
  try {
    const call = client(hud);
    assert.deepEqual(((await call('GET', '/api/staff')).json() as StaffView).requests, []);
    const { ids } = askApprove(data, load(), [], 'claude-a', 'Ready, the owner said.');
    let view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.deepEqual(view.requests!.map((r) => [r.ref, r.state, r.by]), [
      ['shop@1.0.0', 'open', 'claude-a'],
      ['tester@1.0.0', 'open', 'claude-a'],
    ]);

    const tester = view.requests!.find((r) => r.ref === 'tester@1.0.0')!;
    const unpaired = await call('POST', '/api/staff/decline', { body: { id: tester.id, note: 'no' } });
    assert.equal(unpaired.status, 403);
    const session = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    const declined = (await call('POST', '/api/staff/decline', { body: { id: tester.id, note: 'Not yet.' }, session })).json();
    assert.equal(declined.ok, true);
    assert.ok(said.some((l) => /^declined approve tester@1\.0\.0 at sha256:\w{12} \(r-\w+, asked by claude-a\)\.$/.test(l)), said.join('\n'));

    const shopUnit = view.units.find((u) => u.ref === 'shop@1.0.0')!;
    const out = (await call('POST', '/api/staff/approve', { body: { ref: shopUnit.ref, digest: shopUnit.digest, typed: 'shop' }, session })).json();
    assert.equal(out.ok, true);
    view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.deepEqual(view.requests, [], 'answered and declined requests leave the list');
    const byId = new Map(readRequests(data).map((r) => [r.id, r]));
    assert.deepEqual(ids.map((id) => byId.get(id)!.state).sort(), ['approved', 'declined']);
    assert.equal([...byId.values()].find((r) => r.state === 'approved')!.closed!.note, 'in the owner HUD');
  } finally {
    await hud.close();
  }
});
