// The owner HUD, slice 7 (docs/plans/profile-system.md): only a HUD started
// at the owner's terminal has a desk; its one-time pass pairs one browser
// tab, which alone can approve and activate; the board stays open to
// everyone; what's approved is the digest the page showed, and what's
// activated is the plan the page showed. Since 2026-12-12 (owner ruling) each
// is one click in that tab; letting go of requirements takes a second,
// separate confirmation the server requires (`loosen: true`). The terminal
// keeps its typed words.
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
import { approveInHud, MAX_APPROVE } from '../server/staff.ts';
import { rowActs } from '../shared/proposal.ts';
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
    const refused = await call('POST', '/api/staff/approve', { body: { units: [{ ref: shopUnit.ref, digest: shopUnit.digest }] } });
    assert.equal(refused.status, 403);
    assert.match(refused.json().error, /lore hud --owner/);
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: 'sha256:any', loosen: true } })).status, 403, 'nor activates, whatever it sends');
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

test('the owner HUD: only the paired tab approves and activates, one click each, a hire’s units in one approval', async () => {
  const { pkg, repo } = await fixture();
  const said: string[] = [];
  const desk = createOwnerDesk({ events: { acted: (line) => said.push(line) } });
  const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test', packageDir: pkg, owner: desk });
  try {
    const call = client(hud);
    assert.equal((await call('GET', '/api/meta')).json().owner, true);
    assert.deepEqual((await call('GET', '/api/owner')).json(), { desk: true, paired: false });

    // The owner hires the web tester in the Staff panel: a professional that specializes tester, which shop staffs.
    const proposal = { kind: { name: 'A shop', evidence: ['lore/profiles/project.json'] }, professionals: [{ id: 'web', title: 'Web tester', from: 'base', ref: 'tester@1.0.0', why: 'It has a storefront.', evidence: ['lore/profiles/'] }] };
    assert.equal(recordProposal(path.join(repo, '.lore'), repo, proposal, 'claude-a').ok, true);
    assert.equal((await call('POST', '/api/probe/choose', { body: { id: 'web', choice: 'hire' } })).status, 200);
    const owner = { desk: true, paired: true };
    const actsOf = (v: StaffView) => rowActs(v.proposal!, 'web', { units: v.hireUnits, listed: v.units.map((u) => u.ref), activation: v.activation, owner })!;

    let view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.deepEqual(view.hireUnits?.hires.web.needs?.map((u) => u.ref), ['shop@1.0.0', 'tester/web@1.0.0', 'tester@1.0.0'], 'its Approve covers the profile, itself and its base');
    let acts = actsOf(view);
    assert.deepEqual([acts.approve.enabled, acts.approve.reason], [false, 'tester/web@1.0.0 waits for an independent review'], 'greyed, with its reason');
    assert.deepEqual([acts.activate.enabled, acts.activate.reason], [false, 'approve first']);
    assert.equal(rowActs(view.proposal!, 'web', { units: view.hireUnits, listed: view.units.map((u) => u.ref), activation: view.activation, owner: { desk: true, paired: false } })!.approve.reason, 'tester/web@1.0.0 waits for an independent review', 'the real reason first');

    // An agent's review of the unit written here, as at the terminal.
    const { review } = await import('../server/profiles/lifecycle.ts');
    const load = () => loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') });
    await review({ set: load(), gate: { terminal: false, ask: async () => '' } }, 'tester/web@1.0.0', { by: 'codex-1', verdict: 'pass' });

    view = (await call('GET', '/api/staff')).json() as StaffView;
    const web = view.units.find((u) => u.ref === 'tester/web@1.0.0')!;
    assert.equal(web.state, 'ready');
    assert.deepEqual(web.reviews.map((r) => [r.by, r.verdict]), [['codex-1', 'pass']]);
    acts = actsOf(view);
    assert.equal(acts.approve.enabled, true);
    assert.deepEqual(acts.approve.units.map((u) => u.ref), ['shop@1.0.0', 'tester/web@1.0.0', 'tester@1.0.0']);
    assert.equal(rowActs(view.proposal!, 'web', { units: view.hireUnits, activation: view.activation, owner: { desk: false, paired: false } })!.approve.reason, 'in the owner HUD', 'a background HUD greys it and says where');

    // Refused without the paired tab: no session, a guessed one, another site.
    const click = { units: acts.approve.units };
    const unpaired = await call('POST', '/api/staff/approve', { body: click });
    assert.equal(unpaired.status, 403);
    assert.match(unpaired.json().error, /press Enter/);
    assert.equal((await call('POST', '/api/staff/approve', { body: click, session: 'guessed' })).status, 403);
    const crossSite = await call('POST', '/api/owner/pair', { body: { pass: desk.mint() }, origin: 'http://evil.example' });
    assert.equal(crossSite.status, 403, 'another site cannot pair');
    const session = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    assert.deepEqual((await call('GET', '/api/owner', { session })).json(), { desk: true, paired: true });
    assert.equal((await call('POST', '/api/staff/approve', { body: click, session, origin: 'http://evil.example' })).status, 403, 'another site cannot act, even with the session');

    // Pinned to the digests shown: one changed refuses the whole click, and nothing is recorded.
    const stale = (await call('POST', '/api/staff/approve', { body: { units: [click.units[0], { ref: 'tester/web@1.0.0', digest: `sha256:${'0'.repeat(64)}` }, click.units[2]] }, session })).json();
    assert.equal(stale.ok, false);
    assert.match(stale.lines[0], /^tester\/web@1\.0\.0 changed after the page showed it .*Nothing was approved\.$/);
    assert.deepEqual(stale.approved, []);
    for (const body of [{ units: [] }, {}, { units: [{ ref: 'nope@1.0.0', digest: web.digest }] }, { units: Array.from({ length: MAX_APPROVE + 1 }, (_, i) => ({ ref: 'shop@1.0.0', digest: `d${i}` })) }]) {
      const out = (await call('POST', '/api/staff/approve', { body, session })).json();
      assert.equal(out.ok, false, JSON.stringify(out));
    }
    assert.equal(ledgerOf(repo).entries.filter((e) => e.event === 'approve').length, 0);

    // One click: every unit the hire needs, each its own entry in the ledger, as the owner, in the HUD.
    const approved = (await call('POST', '/api/staff/approve', { body: click, session })).json();
    assert.equal(approved.ok, true, approved.lines.join('\n'));
    assert.deepEqual(approved.approved, ['shop@1.0.0', 'tester/web@1.0.0', 'tester@1.0.0']);
    const again = (await call('POST', '/api/staff/approve', { body: click, session })).json();
    assert.deepEqual([again.ok, again.approved], [true, []], 'a second click records nothing');
    const approvals = ledgerOf(repo).entries.filter((e) => e.event === 'approve');
    assert.deepEqual(approvals.map((e) => [e.ref, e.digest]), click.units.map((u) => [u.ref, u.digest]), 'at exactly the digests shown');
    assert.ok(approvals.every((e) => e.by === 'owner' && e.via === 'hud'), 'recorded as the owner, through the HUD');

    view = (await call('GET', '/api/staff')).json() as StaffView;
    assert.equal(view.activation.state, 'ready');
    const plan = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.deepEqual(plan.loosens, [], 'nothing loosens on a first activation');
    assert.ok(plan.requirements.some((l) => l.mark === '+' && l.id === 'shop:receipts' && l.text === 'shop:receipts holds.'));
    acts = actsOf(view);
    assert.deepEqual([acts.approve.done, acts.activate.enabled, acts.activate.key], [true, true, plan.key]);

    const wrongKey = (await call('POST', '/api/staff/activate', { body: { key: 'sha256:old' }, session })).json();
    assert.equal(wrongKey.ok, false);
    assert.match(wrongKey.lines[0], /changed after it was shown/);
    const done = (await call('POST', '/api/staff/activate', { body: { key: plan.key }, session })).json();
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
    assert.equal(actsOf(view).active, true, 'the row says active');
    assert.ok(view.acts.some((a) => a.endsWith('activated shop@1.0.0 in the HUD')), 'the brief and the panel say where the owner acted');

    // A newer pairing ends this tab's session.
    const other = (await call('POST', '/api/owner/pair', { body: { pass: desk.mint() } })).json().session as string;
    assert.ok(other);
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: plan.key }, session })).status, 403);
  } finally {
    await hud.close();
  }
});

test('an approval in the HUD refuses a unit not yet approvable, and approves what the page showed even if a file changes meanwhile', async () => {
  const { pkg, repo } = await fixture();
  const load = () => loadRepoUnits({ repo, catalogDir: path.join(pkg, 'suite', 'catalog') });
  const shown = load();
  const pick = (ref: string) => ({ ref, digest: shown.find(ref)!.digest });
  // tester/web was written here and has no review: the click refuses all three, the catalog ones too.
  const blocked = await approveInHud({ set: shown }, [pick('shop@1.0.0'), pick('tester/web@1.0.0'), pick('tester@1.0.0')]);
  assert.equal(blocked.ok, false);
  assert.match(blocked.lines.join('\n'), /tester\/web@1\.0\.0 can't be approved yet: it was written or adapted here.*\nNothing was approved\.$/s);
  assert.equal(ledgerOf(repo).entries.filter((e) => e.event === 'approve').length, 0);

  // Check, then use: the page showed shop at one digest; its file changes before the click lands. The approval
  // names the digest shown, so the changed file is not approved by it.
  const before = shown.find('shop@1.0.0')!.digest;
  const copy = path.join(repo, 'lore', 'profiles', 'shop', '1.0.0');
  const { cp } = await import('node:fs/promises');
  await cp(path.join(pkg, 'suite', 'catalog', 'shop', '1.0.0'), copy, { recursive: true });
  await writeFile(path.join(copy, 'PROFILE.md'), '# Shop\n\nChanged after the page showed it.\n');
  const out = await approveInHud({ set: shown }, [pick('shop@1.0.0')]);
  assert.deepEqual([out.ok, out.approved], [true, ['shop@1.0.0']]);
  assert.equal(ledgerOf(repo).entries.at(-1)!.digest, before);
  const now = load().find('shop@1.0.0')!;
  assert.notEqual(now.digest, before, 'the copy here is what the repository holds now');
  assert.equal(ledgerOf(repo).entries.some((e) => e.event === 'approve' && e.digest === now.digest), false, 'and nobody approved it');
});

test('an upgrade in the owner HUD: the unit page compares versions, and letting go needs its own confirmation, which the server requires', async () => {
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
      const ready = view.units.filter((x) => x.state === 'ready');
      if (ready.length) assert.equal((await call('POST', '/api/staff/approve', { body: { units: ready.map((u) => ({ ref: u.ref, digest: u.digest })) }, session })).json().ok, true);
      return (await call('GET', '/api/staff')).json() as StaffView;
    };
    let view = await approveAll();
    const first = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: first.key }, session })).json().ok, true);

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
    const removed = plan.requirements.find((l) => l.id === 'shop:receipts')!;
    assert.equal(removed.mark, '−');
    assert.equal(removed.text, 'shop:receipts holds.', 'the text of what goes, from the units the lock holds');
    assert.deepEqual(plan.units, [
      { ref: 'shop@1.1.0', change: '+' },
      { ref: 'shop@1.0.0', change: '−' },
    ]);

    // One click doesn't let go of a requirement: only the JSON value true, from the second click, does.
    const lockFile = path.join(repo, 'lore', 'profiles', 'lock.json');
    const lockBefore = await readFile(lockFile, 'utf8');
    const entries = ledgerOf(repo).entries.length;
    for (const body of [{ key: plan.key }, { key: plan.key, loosen: false }, { key: plan.key, loosen: 'true' }, { key: plan.key, loosen: 1 }, { key: plan.key, answers: { loosen: 'loosen', activate: 'activate' } }]) {
      const out = (await call('POST', '/api/staff/activate', { body, session })).json();
      assert.equal(out.ok, false, JSON.stringify(body));
      assert.match(out.lines[0], /^This lets go of 1 requirement \(shop:receipts\): confirm that on its own before activating\. Nothing was activated\.$/);
    }
    assert.equal(await readFile(lockFile, 'utf8'), lockBefore, 'the lock is untouched');
    assert.equal(ledgerOf(repo).entries.length, entries, 'and nothing was recorded');
    const done = (await call('POST', '/api/staff/activate', { body: { key: plan.key, loosen: true }, session })).json();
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
    const all = ((await call('GET', '/api/staff')).json() as StaffView).units.map((u) => ({ ref: u.ref, digest: u.digest }));
    assert.equal((await call('POST', '/api/staff/approve', { body: { units: all }, session })).json().ok, true);
    const view = (await call('GET', '/api/staff')).json() as StaffView;
    const plan = view.activation.state === 'ready' ? view.activation.plan : assert.fail();
    assert.equal((await call('POST', '/api/staff/activate', { body: { key: plan.key }, session })).json().ok, true);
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
