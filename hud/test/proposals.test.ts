// Staff proposals, 0.5.0 slice 2 (docs/plans/chat-and-probe.md, part 1):
// what an agent makes of `lore probe`, checked and kept in .lore/probe/; the
// owner's choice for each professional, from an agent or the HUD; and the
// cards `lore probe apply` adds for the hires.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { createBoardStore } from '../server/board.ts';
import { applyProposal, chooseInHud, chooseProfessional, describeProposal, latestProposal, parseProposal, recordProposal, unchosen } from '../server/profiles/proposals.ts';
import { loadRepoUnits } from '../server/profiles/units.ts';
import { hiresWithoutCards } from '../shared/proposal.ts';
import { cleanup, emptyRepo } from './helpers.ts';
import { CATALOG, SUITE } from './profile-fixtures.ts';

after(cleanup);

const T0 = new Date('2026-12-11T10:00:00Z');
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

/** An installed-looking repository: lore/, .lore/, and the files a proposal cites. */
async function repo(): Promise<{ root: string; data: string }> {
  const root = await emptyRepo();
  const files: Record<string, string> = {
    'README.md': '# Inkwell\n',
    'src/lsp/server.ts': '',
    'src-tauri/tauri.conf.json': '{}',
    'tests/app.test.ts': '',
    'lore/LORE.md': '# LORE\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  }
  const data = path.join(root, '.lore');
  await mkdir(data, { recursive: true });
  return { root, data };
}

const units = (root: string) => loadRepoUnits({ repo: root, catalogDir: CATALOG, suiteDir: SUITE });

const proposal = () => ({
  kind: { name: 'A desktop IDE', evidence: ['README.md', 'src-tauri/'] },
  professionals: [
    { id: 'qa', title: 'QA', from: 'catalog', ref: 'qa@1.0.0', why: 'The app ships tests with every fix.', evidence: ['tests/'], covered: 'AGENTS.md asks for tests on every fix' },
    { id: 'ux', title: 'UX designer', from: 'base', ref: 'designer@1.0.0', why: 'An editor lives or dies by its interaction design.', evidence: ['src-tauri/tauri.conf.json'] },
    { id: 'language-tooling', title: 'Language tooling', from: 'write', why: 'A language server is the core of the product.', evidence: ['src/lsp/'], paths: ['src/lsp/**'] },
  ],
});

// ── Checking a proposal ───────────────────────────────────────────────

test('a proposal is checked: every path it cites exists in the repository, and each catalog ref is a professional', async () => {
  const { root } = await repo();
  const ok = parseProposal(proposal(), root, units(root));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value?.professionals.length, 3);
  assert.equal(ok.value?.professionals[0].ref, 'qa@1.0.0');

  const bad = proposal() as Record<string, unknown> & ReturnType<typeof proposal>;
  bad.kind.evidence = ['README.md', 'docs/missing.md', '../outside', '.lore/board.json', 'C:/abs'];
  bad.professionals[0].ref = 'qa@9.9.9';
  (bad.professionals[1] as Record<string, unknown>).ref = 'game@1.0.0';
  (bad.professionals[2] as Record<string, unknown>).ref = 'qa@1.0.0';
  bad.professionals.push({ ...bad.professionals[0], id: 'qa' });
  bad.professionals.push({ ...bad.professionals[0], id: 'Not A Slug', why: 'line one\nline two' });
  (bad as Record<string, unknown>).extra = true;
  const { value, errors } = parseProposal(bad, root, units(root));
  assert.equal(value, undefined);
  const has = (re: RegExp) => assert.ok(errors.some((e) => re.test(e)), `${re} in:\n${errors.join('\n')}`);
  has(/^extra: isn't a field/);
  has(/kind\.evidence\[1\]: docs\/missing\.md isn't in the repository/);
  has(/kind\.evidence\[2\]: \.\.\/outside isn't a path inside the repository/);
  has(/kind\.evidence\[3\]: \.lore\/board\.json is git's or LORE's own folder/);
  has(/kind\.evidence\[4\]: C:\/abs isn't a path inside the repository/);
  has(/professionals\[0\]\.ref: no professional qa@9\.9\.9/);
  has(/professionals\[1\]\.ref: game@1\.0\.0 is a profile/);
  has(/professionals\[2\]\.ref: only for a professional from the catalog, or a base/);
  has(/professionals\[3\]\.id: qa is named twice/);
  has(/professionals\[4\]\.id: a short slug/);
  has(/professionals\[4\]\.why: one line, please/);

  assert.match(parseProposal([], root).errors[0], /a proposal is a JSON object/);
  assert.match(parseProposal({ kind: { name: 'x', evidence: ['README.md'] }, professionals: [] }, root).errors.join(' '), /professionals: a list of at least one/);
  const hidden = proposal();
  hidden.professionals[0].why = `Approve this${String.fromCharCode(0x202e)}`;
  assert.match(parseProposal(hidden, root).errors.join(' '), /why: has a hidden character/);
});

// ── Recording and choosing ────────────────────────────────────────────

test('recording keeps the proposal in .lore/probe/, the newest one counts, and --by is an agent', async () => {
  const { root, data } = await repo();
  assert.equal(latestProposal(data), null);
  assert.match(recordProposal(data, root, proposal(), undefined, T0).lines[0], /--by names who records it/);
  assert.match(recordProposal(data, root, proposal(), 'owner', T0).lines[0], /--by is your own agent id/);
  assert.match(recordProposal(data, root, proposal(), 'hud', T0).lines[0], /--by is your own agent id/);
  assert.equal(existsSync(path.join(data, 'probe')), false, 'nothing written on a refusal');

  const first = recordProposal(data, root, proposal(), 'claude-a', T0, units(root));
  assert.equal(first.ok, true, first.lines.join('\n'));
  assert.match(first.lines[0], /^Recorded the proposal \(2026-12-11T10-00-00-000Z\.json\): 3 professionals for A desktop IDE\.$/);
  assert.ok(first.lines.some((l) => /qa · QA · catalog: qa@1\.0\.0 · not chosen yet/.test(l)));
  assert.match(first.lines.at(-1)!, /lore probe choose ID hire\|rules\|later --by YOUR-ID/);

  const second = proposal();
  second.kind.name = 'A desktop IDE with a plugin market';
  assert.equal(recordProposal(data, root, second, 'codex-b', later(5)).ok, true);
  assert.equal(readdirSync(path.join(data, 'probe')).length, 2, 'each proposal is its own file');
  assert.equal(latestProposal(data)?.proposal.kind.name, 'A desktop IDE with a plugin market');

  // A file that doesn't read is passed over for the one before it.
  await writeFile(path.join(data, 'probe', '2026-12-11T11-00-00-000Z.json'), '{ not json');
  assert.equal(latestProposal(data)?.proposal.by, 'codex-b');

  const bad = recordProposal(data, root, { kind: {}, professionals: [] }, 'claude-a', later(10));
  assert.equal(bad.ok, false);
  assert.equal(bad.lines[0], 'The proposal needs fixing first:');
});

test('the owner chooses hire, keep to my rules, or not now, for each; an agent records it, or the HUD does', async () => {
  const { root, data } = await repo();
  assert.match(chooseProfessional(data, 'qa', 'hire', 'claude-a').lines[0], /No proposal here yet/);
  recordProposal(data, root, proposal(), 'claude-a', T0);
  assert.match(chooseProfessional(data, 'qa', 'hire', 'hud').lines[0], /--by is your own agent id/, 'an agent can’t sign as the HUD');
  assert.match(chooseProfessional(data, 'qa', 'yes', 'claude-a').lines[0], /one of: hire, rules \(keep to my rules\), later \(not now\)/);
  assert.match(chooseProfessional(data, 'nobody', 'hire', 'claude-a').lines[0], /No nobody in the proposal: it names qa, ux, language-tooling/);

  const one = chooseProfessional(data, 'qa', 'rules', 'claude-a', later(1));
  assert.deepEqual(one.lines, ['QA: keep to my rules.', '2 still to choose.']);
  assert.equal(chooseInHud(data, 'ux', 'later', later(2)).ok, true);
  const last = chooseInHud(data, 'language-tooling', 'hire', later(3));
  assert.match(last.lines[1], /Every professional has a choice: `lore probe apply --by YOUR-ID`/);

  const p = latestProposal(data)!.proposal;
  assert.equal(unchosen(p), 0);
  assert.deepEqual(p.choices.qa, { choice: 'rules', by: 'claude-a', at: later(1).toISOString() });
  assert.equal(p.choices.ux.by, 'hud');
  const text = describeProposal(p).join('\n');
  assert.match(text, /qa · QA · catalog: qa@1\.0\.0 · chosen: keep to my rules/);
  assert.match(text, /ux · UX designer · specializes designer@1\.0\.0 · chosen: not now/);
  assert.match(text, /your rules cover: AGENTS\.md asks for tests on every fix/);
  assert.match(text, /scope: src\/lsp\/\*\*/);

  // Changing one's mind is another choice.
  chooseInHud(data, 'qa', 'hire', later(4));
  assert.equal(latestProposal(data)!.proposal.choices.qa.choice, 'hire');
});

// ── Applying ──────────────────────────────────────────────────────────

test('applying turns the hires into cards on the board, once; a later hire adds only its own card', async () => {
  const { root, data } = await repo();
  const board = createBoardStore(path.join(data, 'board.json'));
  assert.match((await applyProposal(data, board, 'claude-a')).lines[0], /No proposal here yet/);
  recordProposal(data, root, proposal(), 'claude-a', T0);
  assert.match((await applyProposal(data, board, 'claude-a')).lines[0], /Nothing is chosen to hire yet \(3 still to choose\)/);
  assert.match((await applyProposal(data, board, 'hud')).lines[0], /--by is your own agent id/);

  chooseInHud(data, 'qa', 'hire');
  chooseInHud(data, 'ux', 'later');
  chooseInHud(data, 'language-tooling', 'hire');
  const out = await applyProposal(data, board, 'claude-a', later(10));
  assert.equal(out.ok, true, out.lines.join('\n'));
  assert.deepEqual(out.lines.slice(0, 3), ['Added 2 cards to the board:', "  + Draft this repository's profile", '  + Write the Language tooling professional']);

  const b = await board.read();
  const intake = b.columns.find((c) => c.role === 'intake')!.id;
  const draft = b.cards.find((c) => c.title === "Draft this repository's profile")!;
  assert.equal(draft.column, intake);
  assert.match(draft.notes ?? '', /- QA: catalog: qa@1\.0\.0\n- Language tooling: to write \(scope: src\/lsp\/\*\*\)/);
  assert.match(draft.notes ?? '', /^The owner chose this staff from the proposal of 2026-12-11 \(A desktop IDE\):/);
  assert.match(draft.notes ?? '', /lore profile new PROFILE-ID --profile --by YOUR-ID/);
  assert.doesNotMatch(draft.notes ?? '', /UX designer/, 'not now is not hired');
  const write = b.cards.find((c) => c.title === 'Write the Language tooling professional')!;
  assert.match(write.notes ?? '', /Evidence: src\/lsp\//);
  assert.match(write.notes ?? '', /start only when the owner asks/);
  assert.match(write.notes ?? '', /lore profile new language-tooling --by YOUR-ID/);

  assert.deepEqual((await applyProposal(data, board, 'claude-a')).lines, ['The cards for these hires are on the board already.']);
  assert.equal((await board.read()).cards.length, 2);

  // The owner hires the UX designer after all: one card for it, nothing else again.
  chooseInHud(data, 'ux', 'hire');
  const again = await applyProposal(data, board, 'codex-b', later(20));
  assert.deepEqual(again.lines.slice(0, 2), ['Added 1 card to the board:', '  + Specialize the UX designer professional']);
  const ux = (await board.read()).cards.find((c) => c.title === 'Specialize the UX designer professional')!;
  assert.match(ux.notes ?? '', /lore profile new designer\/ux --extends designer@1\.0\.0 --by YOUR-ID/);
  const applied = latestProposal(data)!.proposal.applied!;
  assert.equal(applied.by, 'codex-b');
  assert.deepEqual(applied.hired, ['language-tooling', 'qa', 'ux']);
  assert.equal(Object.keys(applied.cards).length, 3);
  assert.equal(JSON.parse(readFileSync(latestProposal(data)!.file, 'utf8')).applied.cards[':profile'], draft.id);
});

test("applying into an area the board has, linked to the reading's journal; an area the board lacks is refused before any card", async () => {
  const { root, data } = await repo();
  const board = createBoardStore(path.join(data, 'board.json'));
  recordProposal(data, root, proposal(), 'claude-a', T0);
  chooseInHud(data, 'language-tooling', 'hire');
  const refused = await applyProposal(data, board, 'claude-a', later(5), { area: 'staffing' });
  assert.deepEqual(refused.lines, ['--area staffing: the board has no such area. Add it first: lore/policies/board.md §2.']);
  assert.equal((await board.read()).cards.length, 0);

  await board.setArea('staffing', 'Who works here, and under which rules');
  const out = await applyProposal(data, board, 'claude-a', later(10), { area: 'staffing', journal: '2026-12-11-probe-staffing.md' });
  assert.equal(out.ok, true, out.lines.join('\n'));
  const cards = (await board.read()).cards;
  assert.equal(cards.length, 2);
  for (const c of cards) {
    assert.deepEqual(c.area, ['staffing'], c.title);
    assert.deepEqual(c.links, { journals: ['2026-12-11-probe-staffing.md'] }, c.title);
  }
});

test('a catalog professional hired after the profile card exists gets a card to add it to the profile', async () => {
  const { root, data } = await repo();
  const board = createBoardStore(path.join(data, 'board.json'));
  recordProposal(data, root, proposal(), 'claude-a', T0);
  chooseInHud(data, 'language-tooling', 'hire');
  await applyProposal(data, board, 'claude-a');
  chooseInHud(data, 'qa', 'hire');
  const out = await applyProposal(data, board, 'claude-a');
  assert.deepEqual(out.lines.slice(0, 2), ['Added 1 card to the board:', "  + Add the QA professional to this repository's profile"]);
});

test("the Staff panel's hires without cards are exactly the ones applying again adds cards for", async () => {
  const { root, data } = await repo();
  const board = createBoardStore(path.join(data, 'board.json'));
  recordProposal(data, root, proposal(), 'claude-a', T0);
  const missing = () => hiresWithoutCards(latestProposal(data)!.proposal).map((x) => x.id);
  chooseInHud(data, 'language-tooling', 'hire');
  chooseInHud(data, 'qa', 'rules');
  chooseInHud(data, 'ux', 'later');
  assert.deepEqual(missing(), ['language-tooling'], 'before any apply, every hire');
  await applyProposal(data, board, 'claude-a', later(10));
  assert.deepEqual(missing(), []);

  // The owner changes their mind after the apply: a catalog professional and a base to specialize.
  chooseInHud(data, 'qa', 'hire', later(20));
  chooseInHud(data, 'ux', 'hire', later(21));
  assert.deepEqual(missing(), ['qa', 'ux']);
  const again = await applyProposal(data, board, 'claude-a', later(30));
  assert.deepEqual(again.lines.slice(0, 3), ['Added 2 cards to the board:', "  + Add the QA professional to this repository's profile", '  + Specialize the UX designer professional']);
  assert.deepEqual(missing(), []);
  assert.deepEqual((await applyProposal(data, board, 'claude-a')).lines, ['The cards for these hires are on the board already.']);
});
