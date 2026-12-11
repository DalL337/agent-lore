// The owner HUD, slice 7 (docs/plans/profile-system.md): only a HUD started
// at the owner's terminal has a desk; its one-time pass pairs one browser
// tab, which alone can approve and activate; the board stays open to
// everyone; what's approved is the digest the page showed, and what's
// activated is the plan the page showed, with the terminal's typed words.
//
// The CLI checks the terminal before it makes a desk (`lore hud --owner`;
// the CLI e2e covers the refusal without one). Here a test makes the desk
// itself: that's the only way to stand in for the owner.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { createOwnerDesk } from '../server/owner.ts';
import { startHud, type RunningHud } from '../server/main.ts';
import { readLedger } from '../server/profiles/ledger.ts';
import { recordProposal } from '../server/profiles/proposals.ts';
import { open as openTask } from '../server/profiles/tasks.ts';
import { loadRepoUnits } from '../server/profiles/units.ts';
import type { StaffUnitDetail, StaffView, TaskView } from '../shared/types.ts';
import { cleanup } from './helpers.ts';
import { units, type Json } from './profile-fixtures.ts';

after(cleanup);

// ── The desk ────────────────────────────────────────────────────────

test('a pass pairs one tab once; a second try is reported; a new pairing ends the session before it', () => {
  const said: string[] = [];
  const desk = createOwnerDesk({ events: { paired: () => said.push('paired'), reused: () => said.push('reused') } });
  assert.equal(desk.holds(undefined), false);
  assert.equal(desk.redeem('made-up'), null, 'a pass nobody minted');
  const pass = desk.mint();
  assert.match(pass, /^[A-Za-z0-9_-]{43}$/, 'url-safe, with no character that cmd or a URL reads specially');
  const session = desk.redeem(pass);
  assert.ok(session);
  assert.ok(desk.holds(session));
  assert.equal(desk.holds(`${session}x`), false);
  assert.equal(desk.redeem(pass), null, 'one use');
  assert.deepEqual(said, ['paired', 'reused'], 'the terminal hears of the second try');

  const next = desk.redeem(desk.mint())!;
  assert.ok(desk.holds(next));
  assert.equal(desk.holds(session), false, 'one tab acts for the owner at a time');
});

test('a pass expires, and minting again replaces one not yet used', () => {
  let clock = 0;
  const desk = createOwnerDesk({ now: () => clock, ttlMs: 1000 });
  const stale = desk.mint();
  clock = 1001;
  assert.equal(desk.redeem(stale), null);
  const first = desk.mint();
  const second = desk.mint();
  assert.equal(desk.redeem(first), null, 'the first was replaced');
  assert.ok(desk.redeem(second));
});

// ── Over HTTP ───────────────────────────────────────────────────────

const req = (id: string, level = 'must'): Json => ({ id, level, text: `${id} holds.`, check: 'evidence', basis: 'assumption' });
const tester: Json = { schema: 1, kind: 'professional', id: 'tester', version: '1.0.0', title: 'Tester', requirements: [req('tester:runs')] };
const shop = (version: string, requirements: Json[]): Json => ({
  schema: 1,
  kind: 'profile',
  id: 'shop',
  version,
  title: 'Shop',
  staff: [{ role: 'qa', professional: 'tester/web@1.0.0', scope: { paths: ['src/**'], kinds: [] } }],
  requirements,
});
const webTester: Json = { schema: 1, kind: 'professional', id: 'tester/web', version: '1.0.0', title: 'Web tester', extends: 'tester@1.0.0', requirements: [req('tester/web:browsers')] };

/**
 * A package folder whose catalog holds tester and shop (1.0.0, and 1.1.0,
 * which lets go of shop:receipts), and a repository that writes its own
 * tester/web and hires shop@1.0.0, with one card on its board.
 */
async function fixture() {
  const pkg = await units(
    {
      'suite/catalog/tester/1.0.0': { manifest: tester },
      'suite/catalog/shop/1.0.0': { manifest: shop('1.0.0', [req('shop:receipts')]) },
      'suite/catalog/shop/1.1.0': { manifest: shop('1.1.0', [req('shop:refunds')]) },
    },
    { 'package.json': '{}\n' },
  );
  const repo = await units(
    { 'lore/profiles/tester/web/1.0.0': { manifest: webTester, doc: '# Web tester\n\nTests in **every** browser the project lists.\n\n<script>alert(1)</script>\n' } },
    {
      'lore/profiles/project.json': `${JSON.stringify({ schema: 1, profiles: ['shop@1.0.0'] }, null, 2)}\n`,
      '.lore/board.json': `${JSON.stringify({ version: 1, columns: [{ id: 'doing', title: 'Doing', led: 'blue' }, { id: 'done', title: 'Done', led: 'green', role: 'done' }], cards: [{ id: 'checkout', title: 'Checkout', column: 'doing' }] }, null, 2)}\n`,
    },
  );
  return { pkg, repo };
}

function client(hud: RunningHud) {
  const port = Number(new URL(hud.url).port);
  return (method: string, pathname: string, options: { body?: unknown; session?: string; origin?: string } = {}) =>
    new Promise<{ status: number; json: () => any }>((resolve, reject) => {
      const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
      const r = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: pathname,
          headers: {
            ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(options.session ? { 'X-Lore-Owner': options.session } : {}),
            ...(options.origin ? { Origin: options.origin } : {}),
          },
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

const ledgerOf = (repo: string) => readLedger(path.join(repo, 'lore', 'profiles'), 'lore/profiles');

test('a background HUD shows the staff but takes no owner act; the board stays open', async () => {
  const { pkg, repo } = await fixture();
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg });
  try {
    const call = client(hud);
    assert.equal((await call('GET', '/api/meta')).json().owner, false);
    assert.deepEqual((await call('GET', '/api/owner')).json(), { desk: false, paired: false });
    const view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.deepEqual(view.project.hired, ['shop@1.0.0']);
    const web = view.units.find((u) => u.ref === 'tester/web@1.0.0')!;
    assert.equal(web.state, 'waiting', 'written here, so it waits for an independent review');
    assert.match(web.why!, /independent review/);
    assert.equal(view.units.find((u) => u.ref === 'shop@1.0.0')!.state, 'ready', "LORE's catalog copy needs only the owner");
    assert.equal(view.activation.state, 'blocked');
    assert.deepEqual(view.activation.state === 'blocked' && view.activation.waiting, { unapproved: ['shop@1.0.0', 'tester/web@1.0.0', 'tester@1.0.0'], suspended: [] });

    const shopUnit = view.units.find((u) => u.ref === 'shop@1.0.0')!;
    const refused = await call('POST', '/api/staff/approve', { body: { ref: shopUnit.ref, digest: shopUnit.digest, typed: 'shop' } });
    assert.equal(refused.status, 403);
    assert.match(refused.json().error, /lore hud --owner/);
    assert.equal((await call('POST', '/api/owner/pair', { body: { pass: 'anything' } })).status, 403);
    assert.equal(ledgerOf(repo).entries.length, 0, 'nothing was recorded');

    const moved = await call('POST', '/api/board/move', { body: { id: 'checkout', column: 'done', index: 0 } });
    assert.equal(moved.status, 200, 'cards move as they always did');
  } finally {
    await hud.close();
  }
});

test('the Staff panel shows a staff proposal, and any tab records the owner’s choice: nothing becomes active', async () => {
  const { pkg, repo } = await fixture();
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg });
  try {
    const call = client(hud);
    assert.equal(((await call('GET', '/api/staff')).json() as StaffView).proposal, null);
    const proposal = {
      kind: { name: 'A shop', evidence: ['lore/profiles/project.json'] },
      professionals: [{ id: 'payments', title: 'Payments', from: 'write', why: 'It takes cards.', evidence: ['lore/profiles/'] }],
    };
    assert.equal(recordProposal(path.join(repo, '.lore'), repo, proposal, 'claude-a').ok, true);
    let view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.equal(view.proposal?.kind.name, 'A shop');
    assert.deepEqual(view.proposal?.choices, {});

    const wrong = await call('POST', '/api/probe/choose', { body: { id: 'payments', choice: 'maybe' } });
    assert.equal(wrong.status, 409);
    assert.match(wrong.json().error, /one of: hire, rules/);
    assert.equal((await call('POST', '/api/probe/choose', { body: { id: 'payments', choice: 'hire' }, origin: 'http://evil.test' })).status, 403);
    const chose = await call('POST', '/api/probe/choose', { body: { id: 'payments', choice: 'hire' } });
    assert.equal(chose.status, 200);
    assert.deepEqual(chose.json().lines, ['Payments: hire.', 'Every professional has a choice: `lore probe apply --by YOUR-ID` turns them into cards on the board.']);
    view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.equal(view.proposal?.choices.payments.choice, 'hire');
    assert.equal(view.proposal?.choices.payments.by, 'hud');
    assert.equal(ledgerOf(repo).entries.length, 0, 'a choice is not an owner act on the staff');
  } finally {
    await hud.close();
  }
});

test('the owner HUD: only the paired tab approves and activates, with the words the terminal asks for', async () => {
  const { pkg, repo } = await fixture();
  const said: string[] = [];
  const desk = createOwnerDesk({ events: { acted: (line) => said.push(line) } });
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg, owner: desk });
  try {
    const call = client(hud);
    assert.equal((await call('GET', '/api/meta')).json().owner, true);
    assert.deepEqual((await call('GET', '/api/owner')).json(), { desk: true, paired: false });

    // An agent's review of the unit written here, as at the terminal.
    const { review } = await import('../server/profiles/lifecycle.ts');
    const load = () => loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') });
    await review({ set: load(), gate: { terminal: false, ask: async () => '' } }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });

    let view = (await call('GET', '/api/staff')).json() as StaffView;
    const web = view.units.find((u) => u.ref === 'tester/web@1.0.0')!;
    assert.equal(web.state, 'ready');
    assert.deepEqual(web.reviews.map((r) => [r.by, r.verdict]), [['codex-1', 'pass']]);

    const unpaired = await call('POST', '/api/staff/approve', { body: { ref: web.ref, digest: web.digest, typed: 'tester/web' } });
    assert.equal(unpaired.status, 403);
    assert.match(unpaired.json().error, /press Enter/);
    assert.equal((await call('POST', '/api/staff/approve', { body: { ref: web.ref, digest: web.digest, typed: 'tester/web' }, session: 'guessed' })).status, 403);

    const crossSite = await call('POST', '/api/owner/pair', { body: { pass: desk.mint() }, origin: 'http://evil.example' });
    assert.equal(crossSite.status, 403, 'another site cannot pair');
    const session = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    assert.deepEqual((await call('GET', '/api/owner', { session })).json(), { desk: true, paired: true });

    const wrongWord = (await call('POST', '/api/staff/approve', { body: { ref: web.ref, digest: web.digest, typed: 'tester' }, session })).json();
    assert.equal(wrongWord.ok, false);
    assert.match(wrongWord.lines[0], /Type tester\/web/);
    const stale = (await call('POST', '/api/staff/approve', { body: { ref: web.ref, digest: `sha256:${'0'.repeat(64)}`, typed: 'tester/web' }, session })).json();
    assert.equal(stale.ok, false);
    assert.match(stale.lines[0], /changed after the page showed it/);
    assert.equal(ledgerOf(repo).entries.filter((e) => e.event === 'approve').length, 0);

    for (const u of view.units) {
      const out = (await call('POST', '/api/staff/approve', { body: { ref: u.ref, digest: u.digest, typed: u.id }, session })).json();
      assert.equal(out.ok, true, out.lines.join('\n'));
    }
    const again = (await call('POST', '/api/staff/approve', { body: { ref: web.ref, digest: web.digest, typed: web.id }, session })).json();
    assert.equal(again.approved, false, 'a second approval of the same digest records nothing');
    const approvals = ledgerOf(repo).entries.filter((e) => e.event === 'approve');
    assert.equal(approvals.length, 3);
    assert.ok(approvals.every((e) => e.by === 'owner' && e.via === 'hud'), 'recorded as the owner, through the HUD');

    view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.equal(view.activation.state, 'ready');
    const plan = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.deepEqual(plan.confirm.map((c) => c.word), ['activate'], 'nothing loosens on a first activation');
    assert.ok(plan.requirements.some((l) => l.mark === '+' && l.id === 'shop:receipts' && l.text === 'shop:receipts holds.'));

    const noWord = (await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { activate: 'yes' } }, session })).json();
    assert.equal(noWord.ok, false);
    const wrongKey = (await call('POST', '/api/staff/activate', { body: { key: 'sha256:old', answers: { activate: 'activate' } }, session })).json();
    assert.equal(wrongKey.ok, false);
    assert.match(wrongKey.lines[0], /changed after it was shown/);
    const done = (await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { activate: 'activate' } }, session })).json();
    assert.equal(done.ok, true, done.lines.join('\n'));
    const activation = ledgerOf(repo).entries.at(-1)!;
    assert.equal(activation.event, 'activate');
    assert.equal(activation.via, 'hud');
    assert.deepEqual(
      said,
      ['approved shop@1.0.0 in the HUD', 'approved tester/web@1.0.0 in the HUD', 'approved tester@1.0.0 in the HUD', 'activated the staff in the HUD'],
      'the terminal hears of each act, and only of acts that happened',
    );

    view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.equal(view.activation.state, 'current');
    assert.deepEqual(view.roles.map((r) => r.key), ['shop@1.0.0#qa']);
    assert.ok(view.units.every((u) => u.state === 'active'));
    assert.ok(view.acts.some((a) => a.endsWith('activated shop@1.0.0 in the HUD')), 'the brief and the panel say where the owner acted');

    // A newer pairing ends this tab's session.
    const other = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    assert.ok(other);
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { activate: 'activate' } }, session })).status, 403);
  } finally {
    await hud.close();
  }
});

test('an upgrade in the owner HUD: the unit page compares versions, and letting go needs "loosen" on its own', async () => {
  const { pkg, repo } = await fixture();
  const desk = createOwnerDesk();
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg, owner: desk });
  try {
    const call = client(hud);
    const session = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    const { review } = await import('../server/profiles/lifecycle.ts');
    await review({ set: loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') }), gate: { terminal: false, ask: async () => '' } }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });
    const approveAll = async () => {
      const view = (await call('GET', '/api/staff')).json() as StaffView;
      for (const u of view.units.filter((x) => x.state === 'ready')) await call('POST', '/api/staff/approve', { body: { ref: u.ref, digest: u.digest, typed: u.id }, session });
      return (await call('GET', '/api/staff')).json() as StaffView;
    };
    let view = await approveAll();
    const first = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: first.key, answers: { activate: 'activate' } }, session })).json().ok, true);

    const projectFile = path.join(repo, 'lore', 'profiles', 'project.json');
    await writeFile(projectFile, (await readFile(projectFile, 'utf8')).replace('shop@1.0.0', 'shop@1.1.0'));
    const detail = (await call('GET', `/api/staff/unit?ref=${encodeURIComponent('shop@1.1.0')}`)).json() as StaffUnitDetail;
    assert.equal(detail.compared?.with, 'shop@1.0.0');
    assert.deepEqual(
      detail.compared!.lines.map((l) => [l.mark, l.id, l.loosens]),
      [
        ['+', 'shop:refunds', false],
        ['−', 'shop:receipts', true],
      ],
    );
    assert.equal(detail.approvable, true);

    view = await approveAll();
    const plan = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.deepEqual(plan.loosens, ['shop:receipts']);
    assert.deepEqual(plan.confirm.map((c) => c.word), ['loosen', 'activate']);
    const removed = plan.requirements.find((l) => l.id === 'shop:receipts')!;
    assert.equal(removed.mark, '−');
    assert.equal(removed.text, 'shop:receipts holds.', 'the text of what goes, from the units the lock holds');
    assert.deepEqual(plan.units, [
      { ref: 'shop@1.1.0', change: '+' },
      { ref: 'shop@1.0.0', change: '−' },
    ]);

    const noLoosen = (await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { activate: 'activate' } }, session })).json();
    assert.equal(noLoosen.ok, false);
    assert.ok(noLoosen.lines.some((l: string) => /its own acknowledgment/.test(l)));
    const done = (await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { loosen: 'loosen', activate: 'activate' } }, session })).json();
    assert.equal(done.ok, true, done.lines.join('\n'));
    assert.deepEqual(ledgerOf(repo).entries.at(-1)!.loosens, ['shop:receipts']);
  } finally {
    await hud.close();
  }
});

test("a unit's page carries its document as written, and a card's drawer reads its task", async () => {
  const { pkg, repo } = await fixture();
  const desk = createOwnerDesk();
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg, owner: desk });
  try {
    const call = client(hud);
    const detail = (await call('GET', `/api/staff/unit?ref=${encodeURIComponent('tester/web@1.0.0')}`)).json() as StaffUnitDetail;
    assert.equal(detail.docName, 'ROLE.md');
    assert.match(detail.doc!, /<script>/, 'the page escapes it when it renders it; the API passes it as written');
    assert.deepEqual(detail.extends, ['tester@1.0.0']);
    assert.deepEqual(detail.inherited, [{ id: 'tester:runs', level: 'must', from: 'tester@1.0.0' }]);
    assert.equal((await call('GET', '/api/staff/unit?ref=nope@1.0.0')).status, 404);
    assert.deepEqual((await call('GET', '/api/tasks?card=checkout')).json(), [], 'no task yet');

    // Activate (as the owner, in the HUD), then an agent opens a task on the card.
    const session = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    const { review } = await import('../server/profiles/lifecycle.ts');
    const load = () => loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') });
    await review({ set: load(), gate: { terminal: false, ask: async () => '' } }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });
    for (const u of ((await call('GET', '/api/staff')).json() as StaffView).units) {
      await call('POST', '/api/staff/approve', { body: { ref: u.ref, digest: u.digest, typed: u.id }, session });
    }
    const view = (await call('GET', '/api/staff')).json() as StaffView;
    const plan = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: plan.key, answers: { activate: 'activate' } }, session })).json().ok, true);
    const opened = await openTask(
      { set: load(), gate: { terminal: false, ask: async () => '' }, tasksDir: path.join(repo, '.lore', 'tasks'), boardPath: path.join(repo, '.lore', 'board.json'), here: repo },
      { card: 'checkout', paths: 'src/**', by: 'claude-1' },
    );
    assert.equal(opened.ok, true, opened.lines.join('\n'));

    const [task] = (await call('GET', '/api/tasks?card=checkout')).json() as TaskView[];
    assert.equal(task.id, 'checkout');
    assert.equal(task.closed, null);
    assert.deepEqual(task.roles.map((r) => r.label), ['qa']);
    assert.ok(task.items.some((i) => i.id === 'tester/web:browsers' && i.status === 'pending' && i.text === 'tester/web:browsers holds.'));
    assert.ok(task.openMusts > 0, 'its open musts, which the items show');
    assert.deepEqual(task.blockers, [], 'nothing else keeps it open');
    assert.match(task.claim, /^— task: checkout \(staff: qa/);
  } finally {
    await hud.close();
  }
});
