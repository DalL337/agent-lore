// The Staff panel's proposed staff, as the page says it (hud/shared/proposal.ts):
// which hires the board still lacks, by `lore probe apply`'s rule; the line
// under the proposal in each state; what a choice's toast says; the rows'
// order and what a folded row says; and the "Hired" section while no profile
// is hired. That the rule matches what apply really adds is checked against
// applyProposal in proposals.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_STATE, CHOSEN_LABEL, choiceToast, hiredNote, hires, hireStage, hiresWithoutCards, hiringSummary, PROFILE_CARD, proposalHint, rowActs, rowOrder, rowSummary, settled } from '../shared/proposal.ts';
import type { HireUnits, Proposal, ProposalChoice, StaffUnit } from '../shared/types.ts';

const AT = '2026-12-11T10:00:00.000Z';
const APPLIED = '2026-12-11T11:00:00.000Z';

/** A game repository's proposal: one professional from the catalog, one to specialize, two to write. */
function proposal(choices: Record<string, ProposalChoice> = {}, applied?: Proposal['applied']): Proposal {
  return {
    schema: 1,
    at: AT,
    by: 'claude-a',
    kind: { name: 'A Unity game', evidence: ['README.md'] },
    professionals: [
      { id: 'qa', title: 'Playtest QA', from: 'catalog', ref: 'qa@1.0.0', why: 'It ships builds to players.', evidence: ['tests/'] },
      { id: 'level', title: 'Level designer', from: 'base', ref: 'designer@1.0.0', why: 'Levels are the content.', evidence: ['Assets/Scenes/'] },
      { id: 'game-ui', title: 'Game UI designer', from: 'write', why: 'Menus and the HUD.', evidence: ['Assets/UI/'] },
      { id: 'game-a11y', title: 'Game accessibility', from: 'write', why: 'Remappable controls, subtitles.', evidence: ['Assets/UI/'] },
    ],
    choices: Object.fromEntries(Object.entries(choices).map(([id, choice]) => [id, { choice, by: 'claude-a', at: AT }])),
    ...(applied ? { applied } : {}),
  };
}

/** What `lore probe apply` records after a first run with QA (catalog) and the level designer hired. */
const firstApply = (): Proposal['applied'] => ({ at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile', level: 'c-level' }, hired: ['level', 'qa'] });

const ids = (p: Proposal) => hiresWithoutCards(p).map((x) => x.id);

// ── Which hires lack a card ─────────────────────────────────────────

test('before any apply, every hire lacks a card; rules and not now are no hires', () => {
  const p = proposal({ qa: 'hire', level: 'hire', 'game-ui': 'rules', 'game-a11y': 'later' });
  assert.deepEqual(hires(p).map((x) => x.id), ['qa', 'level']);
  assert.deepEqual(ids(p), ['qa', 'level']);
});

test("after an apply: the catalog hire rides on the profile's card, the base hire has its own; hires chosen later lack theirs", () => {
  const all = { qa: 'hire', level: 'hire' } as const;
  assert.deepEqual(ids(proposal(all, firstApply())), []);
  // The owner hires two more after the apply: both lack a card.
  assert.deepEqual(ids(proposal({ ...all, 'game-ui': 'hire', 'game-a11y': 'hire' }, firstApply())), ['game-ui', 'game-a11y']);
});

test("a catalog hire covers itself only through the profile's card it was hired before, or a card of its own", () => {
  // Hired after the profile's card was made: not in applied.hired, so it lacks a card.
  const late = proposal({ level: 'hire', qa: 'hire' }, { at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile', level: 'c-level' }, hired: ['level'] });
  assert.deepEqual(ids(late), ['qa']);
  // Its own card ("Add the … professional to this repository's profile") covers it.
  const added = proposal({ level: 'hire', qa: 'hire' }, { at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile', level: 'c-level', qa: 'c-qa' }, hired: ['level', 'qa'] });
  assert.deepEqual(ids(added), []);
  // A record without the profile's card covers no catalog hire: applying makes that card first.
  const noProfile = proposal({ level: 'hire', qa: 'hire' }, { at: APPLIED, by: 'claude-a', cards: { level: 'c-level' }, hired: ['level', 'qa'] });
  assert.deepEqual(ids(noProfile), ['qa']);
});

test('a professional to specialize or write needs its own card, whatever applied.hired says', () => {
  const p = proposal({ 'game-ui': 'hire' }, { at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile' }, hired: ['game-ui'] });
  assert.deepEqual(ids(p), ['game-ui']);
});

test('settled: every professional chosen, and every hire on the board', () => {
  assert.equal(settled(proposal({ qa: 'hire' })), false, 'three still to choose');
  assert.equal(settled(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'rules', 'game-a11y': 'later' })), false, 'hires not applied yet');
  assert.equal(settled(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'rules', 'game-a11y': 'later' }, firstApply())), true);
  assert.equal(settled(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'later' }, firstApply())), false, 'a hire since');
  assert.equal(settled(proposal({ qa: 'rules', level: 'later', 'game-ui': 'rules', 'game-a11y': 'later' })), true, 'nothing to hire');
});

// ── The line under the proposal ─────────────────────────────────────

test('the hint, state by state: still to choose, nothing hired, not applied, hires without cards, all on the board', () => {
  assert.deepEqual(proposalHint(proposal({ qa: 'hire' })), {
    tone: 'quiet',
    text: '3 still to choose. Every discipline is offered: keeping to your own rules is a choice, not a refusal.',
  });
  assert.deepEqual(proposalHint(proposal({ qa: 'rules', level: 'later', 'game-ui': 'rules', 'game-a11y': 'later' })), {
    tone: 'quiet',
    text: 'Nothing chosen to hire: the repository keeps to its own rules.',
  });
  assert.deepEqual(proposalHint(proposal({ qa: 'rules', level: 'later', 'game-ui': 'rules', 'game-a11y': 'later' }, firstApply())), {
    tone: 'quiet',
    text: 'Nothing chosen to hire: the repository keeps to its own rules. Cards made for earlier hires stay on the board until you remove them.',
  });
  assert.deepEqual(proposalHint(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'rules', 'game-a11y': 'later' })), {
    tone: 'done',
    text: 'Every professional has a choice. Ask your agent to apply them: it adds the cards to the board, and the work starts when you ask.',
  });
  assert.deepEqual(proposalHint(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'hire' }, firstApply())), {
    tone: 'todo',
    text: "2 hires aren't on the board yet: Game UI designer, Game accessibility. Ask your agent to apply them: it runs ",
    command: 'lore probe apply',
    after: ', which adds only the missing cards.',
  });
  assert.deepEqual(proposalHint(proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'later' }, firstApply())), {
    tone: 'todo',
    text: "1 hire isn't on the board yet: Game UI designer. Ask your agent to apply it: it runs ",
    command: 'lore probe apply',
    after: ', which adds only the missing card.',
  });
  const onBoard = proposal({ qa: 'hire', level: 'hire', 'game-ui': 'rules', 'game-a11y': 'later' }, firstApply());
  assert.deepEqual(proposalHint(onBoard), { tone: 'done', text: 'The hires are cards on the board (2026-12-11). Their research starts when you ask.' });
  assert.equal(proposalHint(onBoard, () => 'today 11:00').text, 'The hires are cards on the board (today 11:00). Their research starts when you ask.');
});

test('the hint never makes the owner the one to run the command: it asks the agent, and names the command after', () => {
  const p = proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'hire' }, firstApply());
  const hint = proposalHint(p);
  assert.match(hint.text, /Ask your agent to apply them: it runs $/);
  assert.doesNotMatch(hint.text, /lore /, 'the command is its own part, shown as a secondary hint');
});

test('a long list of hires without cards is cut to four names', () => {
  const p = proposal();
  p.professionals.push(
    { id: 'audio', title: 'Audio', from: 'write', why: 'x', evidence: ['README.md'] },
    { id: 'netcode', title: 'Netcode', from: 'write', why: 'x', evidence: ['README.md'] },
  );
  for (const x of p.professionals) p.choices[x.id] = { choice: 'hire', by: 'hud', at: AT };
  p.applied = { at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile' }, hired: ['qa'] };
  assert.match(proposalHint(p).text, /^5 hires aren't on the board yet: Level designer, Game UI designer, Game accessibility, Audio, and 1 more\. /);
});

// ── What a choice's toast says ──────────────────────────────────────

test('the toast names the professional, the choice in the words its button now says, and what happens next', () => {
  const p = proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'rules' }, firstApply());
  assert.equal(choiceToast(p, 'game-ui'), 'Game UI designer: hired. An agent adds its card when you ask it to apply the choices.');
  assert.equal(choiceToast(p, 'level'), 'Level designer: hired. Its card is on the board.');
  assert.equal(choiceToast(p, 'game-a11y'), 'Game accessibility: kept to your rules. No professional for it: your own rules cover this discipline.');
  const later = proposal({ qa: 'hire', level: 'later' }, firstApply());
  assert.equal(
    choiceToast(later, 'level'),
    'Level designer: set aside. Nothing is hired for it, and a later probe can offer it again. Its card stays on the board until you remove it. 2 still to choose.',
  );
  assert.equal(choiceToast(proposal({ qa: 'hire' }), 'qa'), 'Playtest QA: hired. An agent adds its card when you ask it to apply the choices. 3 still to choose.');
});

test('keeping the choice made already (its button pressed again after Change) says it stands, and who recorded it', () => {
  const p = proposal({ qa: 'hire', level: 'rules', 'game-ui': 'later', 'game-a11y': 'hire' });
  p.choices['game-a11y'] = { choice: 'hire', by: 'hud', at: AT };
  assert.equal(choiceToast(p, 'qa', true), 'Playtest QA: still hired (recorded by claude-a). An agent adds its card when you ask it to apply the choices.');
  assert.equal(choiceToast(p, 'game-a11y', true), 'Game accessibility: still hired (chosen in the HUD). An agent adds its card when you ask it to apply the choices.');
  assert.equal(choiceToast(p, 'level', true), 'Level designer: still kept to your rules (recorded by claude-a).');
  assert.equal(choiceToast(p, 'game-ui', true), 'Game UI designer: still set aside (recorded by claude-a).');
});

// ── Rows: open while undecided, folded once decided ─────────────────

test('the rows still to choose come first, then the decided ones, each group in the proposal’s order', () => {
  const p = proposal({ qa: 'hire', 'game-ui': 'later' });
  assert.deepEqual(rowOrder(p).map((x) => x.id), ['level', 'game-a11y', 'qa', 'game-ui']);
  assert.deepEqual(rowOrder(proposal()).map((x) => x.id), ['qa', 'level', 'game-ui', 'game-a11y']);
});

test('a folded row says the choice as its button does, a hire’s card, and who chose it when', () => {
  const p = proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'rules' }, firstApply());
  p.choices['game-ui'] = { choice: 'hire', by: 'hud', at: APPLIED };
  assert.equal(rowSummary(proposal(), 'qa'), null, 'no choice, no fold');
  assert.deepEqual(rowSummary(p, 'qa'), { choice: 'hire', label: 'Hired', card: 'board', when: '2026-12-11', who: 'recorded by claude-a' });
  assert.deepEqual(rowSummary(p, 'game-ui', () => '12-11 11:00'), { choice: 'hire', label: 'Hired', card: 'waiting', when: '12-11 11:00', who: 'in the HUD' });
  assert.deepEqual(rowSummary(p, 'game-a11y'), { choice: 'rules', label: 'Kept to your rules', when: '2026-12-11', who: 'recorded by claude-a' });
  assert.equal(rowSummary(proposal({ level: 'later' }), 'level')?.label, 'Set aside');
  assert.deepEqual(CHOSEN_LABEL, { hire: 'Hired', rules: 'Kept to your rules', later: 'Set aside' });
  assert.deepEqual(CARD_STATE, { board: 'card on the board', waiting: 'waiting for its card' });
});

// ── The Hired section while no profile is hired ─────────────────────

test('"Nothing is hired" only while no proposal has a hire; otherwise each hire by name with its card, and what puts them to work', () => {
  const none = { where: 'lore/profiles/project.json', exists: false };
  const empty = { where: 'lore/profiles/project.json', exists: true };
  assert.deepEqual(hiredNote(none), { lead: "Nothing is hired: lore/profiles/project.json doesn't exist yet, so this project's agents work under core rules alone.", hires: [] });
  assert.deepEqual(hiredNote(empty, null), { lead: "Nothing is hired: lore/profiles/project.json hires no profile, so this project's agents work under core rules alone.", hires: [] });
  assert.deepEqual(hiredNote(none, proposal({ qa: 'rules' })), hiredNote(none), 'no hire chosen');

  const four = hiredNote(none, proposal({ qa: 'hire', level: 'hire', 'game-ui': 'hire', 'game-a11y': 'hire' }, firstApply()));
  assert.doesNotMatch(four.lead, /Nothing is hired|Not hired/, 'nothing contradicts the Hired buttons');
  assert.deepEqual(four, {
    lead: "You hired 4 professionals from the proposed staff. Your choices are recorded; they aren't at work yet:",
    hires: [
      { id: 'qa', title: 'Playtest QA', onBoard: true },
      { id: 'level', title: 'Level designer', onBoard: true },
      { id: 'game-ui', title: 'Game UI designer', onBoard: false },
      { id: 'game-a11y', title: 'Game accessibility', onBoard: false },
    ],
    tail: "They go to work when this repository's profile is drafted with them, reviewed, and you approve and activate it. Until then, this project's agents work under core rules alone.",
  });
  const one = hiredNote(none, proposal({ qa: 'hire' }));
  assert.equal(one.lead, "You hired one professional from the proposed staff. Your choice is recorded; it isn't at work yet:");
  assert.deepEqual(one.hires, [{ id: 'qa', title: 'Playtest QA', onBoard: false }]);
  assert.match(one.tail ?? '', /^It goes to work when this repository's profile is drafted with it, reviewed, and you approve and activate it./);
});

// ── Where each hire stands ──────────────────────────────────────────
//
// The owner's real shape (EoH, 2026-12-13): eleven hires. Six were applied
// (two catalog professionals on the profile's card, four with their own);
// five more were clicked in the HUD afterwards and have no card.

const EOH_AT = '2026-12-13T01:22:00.000Z';

function eoh(): Proposal {
  const pro = (id: string, from: 'catalog' | 'base' | 'write', ref?: string) => ({ id, title: id, from, ...(ref ? { ref } : {}), why: 'x', evidence: ['README.md'] });
  const professionals = [
    pro('qa', 'catalog', 'qa@1.0.0'),
    pro('level', 'catalog', 'designer/level@1.0.0'),
    pro('ui', 'base', 'designer@1.0.0'),
    pro('narrative', 'write'),
    pro('audio', 'write'),
    pro('a11y', 'write'),
    pro('perf', 'base', 'qa@1.0.0'),
    pro('netcode', 'write'),
    pro('economy', 'write'),
    pro('l10n', 'write'),
    pro('tools', 'write'),
  ];
  return {
    schema: 1,
    at: AT,
    by: 'claude-a',
    kind: { name: 'A Unity game', evidence: ['README.md'] },
    professionals,
    choices: Object.fromEntries(professionals.map((x, i) => [x.id, { choice: 'hire' as const, by: i < 6 ? 'claude-a' : 'hud', at: i < 6 ? AT : EOH_AT }])),
    applied: { at: APPLIED, by: 'claude-a', cards: { [PROFILE_CARD]: 'c-profile', ui: 'c-ui', narrative: 'c-narrative', audio: 'c-audio', a11y: 'c-a11y' }, hired: ['a11y', 'audio', 'level', 'narrative', 'qa', 'ui'] },
  };
}

const COLUMNS = [
  { id: 'backlog', role: 'intake' },
  { id: 'doing', role: 'active' },
  { id: 'review', role: 'review' },
  { id: 'done', role: 'done' },
];
const board = (at: Record<string, string> = {}) => ({
  columns: COLUMNS,
  cards: ['c-profile', 'c-ui', 'c-narrative', 'c-audio', 'c-a11y'].map((id) => ({ id, column: at[id] ?? 'backlog' })),
});

/** A unit as the server summarizes it. */
const unit = (ref: string, state: StaffUnit['state'], extra: Partial<StaffUnit> = {}): StaffUnit => ({
  ref,
  id: ref.slice(0, ref.indexOf('@')),
  version: ref.slice(ref.indexOf('@') + 1),
  kind: 'professional',
  title: null,
  digest: 'sha256:0',
  short: '0',
  origin: 'project',
  where: 'lore/profiles/x/',
  fromCatalog: false,
  state,
  reviews: [],
  ...extra,
});
const REVIEW = 'it was written or adapted here, so it needs an independent review of these files first: `lore profile review x --verdict pass`';

test('the owner’s eleven hires, before any draft: five wait for a card, the rest for an agent to draft', () => {
  const p = eoh();
  const ctx = { units: { profile: null, hires: {} }, board: board() };
  const at = (id: string) => hireStage(p, id, ctx);
  assert.deepEqual(at('qa'), { stage: 'profile', label: "card on the board · waiting for an agent to draft this repository's profile", tone: 'agent' });
  assert.deepEqual(at('ui'), { stage: 'draft', label: 'card on the board · waiting for an agent to draft it', tone: 'agent' });
  for (const id of ['perf', 'netcode', 'economy', 'l10n', 'tools']) assert.deepEqual(at(id), { stage: 'card', label: 'waiting for its card', tone: 'agent' }, id);
  assert.equal(hireStage(p, 'nobody', ctx), null);
  assert.deepEqual(hiringSummary(p, ctx), { hired: 11, active: 0, next: 'ask your agent to apply the choices (5 hires without a card)', tone: 'agent', command: 'lore probe apply' });
});

test("a card's column says how far the agent's work has got, and a card done with no draft says so", () => {
  const p = eoh();
  const ctx = { units: { profile: null, hires: {} }, board: board({ 'c-ui': 'doing', 'c-narrative': 'done', 'c-audio': 'review', 'c-profile': 'doing' }) };
  assert.equal(hireStage(p, 'ui', ctx)!.label, 'card in progress · an agent is drafting it');
  assert.equal(hireStage(p, 'narrative', ctx)!.label, 'card done, but no draft of it in lore/profiles/');
  assert.equal(hireStage(p, 'audio', ctx)!.label, 'card in review, but no draft of it in lore/profiles/');
  assert.equal(hireStage(p, 'qa', ctx)!.label, "an agent is drafting this repository's profile");
  const gone = { units: { profile: null, hires: {} }, board: { columns: COLUMNS, cards: [{ id: 'c-profile', column: 'backlog' }] } };
  assert.deepEqual(hireStage(p, 'a11y', gone), { stage: 'gone', label: 'its card was removed from the board', tone: 'agent' });
  assert.equal(hireStage(p, 'a11y', { units: null, board: null })!.stage, 'draft', 'without the board, the card reads as waiting on it');
});

test('once applied, the next step walks the pipeline: draft the profile, draft the professionals, review, hire the profile, approve, activate', () => {
  const p = eoh();
  p.applied!.hired = p.professionals.map((x) => x.id).sort();
  for (const x of p.professionals) if (x.from !== 'catalog' && !p.applied!.cards[x.id]) p.applied!.cards[x.id] = `c-${x.id}`;
  const b = { columns: COLUMNS, cards: Object.values(p.applied!.cards).map((id) => ({ id, column: 'backlog' })) };
  const next = (units: HireUnits, activation?: 'none' | 'current' | 'blocked' | 'ready') => hiringSummary(p, { units, board: b, activation })!;
  const profile = (state: StaffUnit['state'], hired: boolean, why?: string) => ({ ...unit('eoh@1.0.0', state, { kind: 'profile', ...(why ? { why } : {}) }), hired });
  const own = (x: (typeof p.professionals)[number]) => (x.from === 'base' ? `${x.ref!.split('@')[0]}/${x.id}@1.0.0` : `${x.id}@1.0.0`);
  // Each hire on the profile's staff: its Approve covers the profile and itself.
  const all = (state: StaffUnit['state'], why?: string, prof?: StaffUnit): HireUnits['hires'] =>
    Object.fromEntries(
      p.professionals.map((x) => {
        const u = x.from === 'catalog' ? unit(x.ref!, state === 'waiting' ? 'ready' : state, { origin: 'catalog', fromCatalog: true }) : unit(own(x), state, why ? { why } : {});
        return [x.id, { unit: u, onProfile: true, needs: [...(prof ? [prof] : []), u] }];
      }),
    );

  assert.equal(next({ profile: null, hires: {} }).next, "an agent drafts this repository's profile (ask your agent)");
  const someDrafted = { ...all('waiting', REVIEW) };
  delete someDrafted.netcode;
  someDrafted.qa = { unit: unit('qa@1.0.0', 'ready', { origin: 'catalog', fromCatalog: true }), onProfile: false };
  assert.equal(next({ profile: profile('waiting', false, REVIEW), hires: someDrafted }).next, "an agent drafts 2 professionals and puts them on the profile's staff (ask your agent)");
  assert.equal(hireStage(p, 'qa', { units: { profile: profile('waiting', false, REVIEW), hires: someDrafted }, board: b })!.label, "waiting for an agent to add it to this repository's profile");

  const drafted = profile('waiting', false, REVIEW);
  const review = next({ profile: drafted, hires: all('waiting', REVIEW, drafted) });
  assert.deepEqual([review.next, review.tone], ['an independent review of 10 drafts: another agent session, or you (ask your agent)', 'agent'], 'nine drafts and the profile');
  assert.deepEqual(review.also, { text: 'you approve 2 units, in the owner HUD', command: 'lore hud --owner' }, 'the catalog hires are approvable while the agents work');

  const reviewed = profile('ready', false);
  const hire = next({ profile: reviewed, hires: all('ready', undefined, reviewed) });
  assert.deepEqual([hire.next, hire.command], ["an agent hires this repository's profile (ask your agent)", 'lore profile hire eoh']);
  assert.equal(hire.also?.text, 'you approve 12 units, in the owner HUD', 'approving needs no hired profile: each hire’s row approves');
  assert.equal(hireStage(p, 'ui', { units: { profile: null, hires: all('waiting', REVIEW) }, board: b })!.label, 'drafted · waiting for an independent review');
  assert.equal(hireStage(p, 'ui', { units: { profile: null, hires: all('waiting', 'its last review (codex, 2026-12-13) asked for changes') }, board: b })!.label, 'drafted · its review asked for changes');

  const approve = next({ profile: profile('ready', true), hires: all('ready', undefined, profile('ready', true)) });
  assert.deepEqual([approve.next, approve.tone, approve.command, approve.also], ['you approve 12 units, in the owner HUD', 'you', 'lore hud --owner', undefined]);
  assert.equal(hireStage(p, 'ui', { units: { profile: null, hires: all('ready') }, board: b })!.label, 'drafted and reviewed · ready for your approval');
  assert.equal(hireStage(p, 'qa', { units: { profile: null, hires: all('ready') }, board: b })!.label, 'ready for your approval', 'a catalog unit needs no review');

  assert.equal(next({ profile: profile('approved', true), hires: all('approved') }, 'ready').next, 'you activate the staff, in the owner HUD');
  assert.equal(next({ profile: profile('approved', true), hires: all('approved') }, 'blocked').next, 'see Activation and Units, below', 'never a dead end: the sections that say why');
  const done = next({ profile: profile('active', true), hires: all('active') }, 'current');
  assert.deepEqual([done.hired, done.active, done.next, done.tone], [11, 11, 'nothing: every hire is at work', 'done']);
  assert.deepEqual(hireStage(p, 'ui', { units: { profile: null, hires: all('active') }, board: b }), { stage: 'active', label: 'active', tone: 'done' });
});

test("a draft that isn't on the profile's staff yet says so", () => {
  const p = eoh();
  const units: HireUnits = { profile: null, hires: { ui: { unit: unit('designer/ui@1.0.0', 'ready'), onProfile: false } } };
  assert.deepEqual(hireStage(p, 'ui', { units, board: board() }), {
    stage: 'ready',
    label: "drafted and reviewed · ready for your approval · not on this repository's profile yet",
    tone: 'agent',
  });
  assert.equal(rowActs(p, 'ui', { units, board: board(), owner: { desk: true, paired: true } })!.approve.reason, "waiting for an agent to put it on the profile's staff");
});

test("the owner's live state: a catalog profile hired with approvals waiting, five hires without a card", () => {
  const p = eoh();
  // project.json hires game@1.0.0, which staffs the level designer; its approvals wait in the owner HUD.
  const units: HireUnits = { profile: null, hires: { level: { unit: unit('designer/level@1.0.0', 'ready', { origin: 'catalog', fromCatalog: true }), onProfile: true }, qa: { unit: unit('qa@1.0.0', 'ready', { origin: 'catalog', fromCatalog: true }), onProfile: false } } };
  const listed = ['game@1.0.0', 'designer@1.0.0', 'designer/level@1.0.0', 'qa/playtest@1.0.0', 'qa@1.0.0'];
  const s = hiringSummary(p, { units, board: board(), activation: 'blocked', ready: listed, listed })!;
  assert.deepEqual(s, {
    hired: 11,
    active: 0,
    next: 'ask your agent to apply the choices (5 hires without a card)',
    command: 'lore probe apply',
    tone: 'agent',
    also: { text: 'you approve 5 units, in the owner HUD', command: 'lore hud --owner' },
  });
  assert.deepEqual(hireStage(p, 'level', { units, board: board() }), { stage: 'ready', label: 'ready for your approval', tone: 'you' });
  assert.equal(hireStage(p, 'qa', { units, board: board() })!.stage, 'profile', 'qa isn’t on game@1.0.0’s staff: it waits for the repository’s profile');
});

test("a hire's row: Approve covers every unit it needs, even before its profile is hired; Activate says what comes first", () => {
  const p = eoh();
  const owner = { desk: true, paired: true };
  const none = { state: 'none' as const, lines: [], matches: [] };
  const prof = unit('eoh@1.0.0', 'ready', { kind: 'profile' });
  const ui = unit('designer/ui@1.0.0', 'ready');
  const base = unit('designer@1.0.0', 'approved', { origin: 'catalog', fromCatalog: true });
  let units: HireUnits = { profile: { ...prof, hired: false }, hires: { ui: { unit: ui, onProfile: true, needs: [prof, ui, base] } } };
  assert.deepEqual(hireStage(p, 'ui', { units, board: board(), listed: [] }), { stage: 'ready', label: 'drafted and reviewed · ready for your approval', tone: 'you' });
  let acts = rowActs(p, 'ui', { units, board: board(), listed: [], activation: none, owner })!;
  assert.deepEqual(acts.approve, { enabled: true, done: false, units: [{ ref: 'eoh@1.0.0', digest: 'sha256:0' }, { ref: 'designer/ui@1.0.0', digest: 'sha256:0' }] }, 'the base already approved is left out');
  assert.deepEqual(acts.activate, { enabled: false, reason: 'approve first', loosens: [] });
  assert.equal(hiringSummary(p, { units, board: board(), listed: [] })!.also?.text, 'you approve 2 units, in the owner HUD');

  // Approved; project.json doesn't hire the profile yet.
  const approved = (u: StaffUnit) => ({ ...u, state: 'approved' as const });
  units = { profile: { ...approved(prof), hired: false }, hires: { ui: { unit: approved(ui), onProfile: true, needs: [approved(prof), approved(ui), base] } } };
  acts = rowActs(p, 'ui', { units, board: board(), listed: [], activation: none, owner })!;
  assert.deepEqual([acts.approve.enabled, acts.approve.done], [false, true]);
  assert.deepEqual(acts.activate, { enabled: false, reason: "an agent hires this repository's profile first", loosens: [] });

  // Hired; another hire's unit still waits for approval.
  const listed = ['eoh@1.0.0', 'designer/ui@1.0.0', 'designer@1.0.0', 'narrative@1.0.0'];
  acts = rowActs(p, 'ui', { units, board: board(), listed, activation: { state: 'blocked', lines: [], waiting: { unapproved: ['narrative@1.0.0'], suspended: [] } }, owner })!;
  assert.deepEqual(acts.activate, { enabled: false, reason: '1 more unit waits for your approval (narrative@1.0.0)', loosens: [] });

  // Ready to activate: the plan's key, and what it lets go of for the second click.
  const plan = { key: 'sha256:plan', hired: ['eoh@1.0.0'], replacing: null, units: [], requirements: [], waivers: [], roles: [], loosens: ['old:rule'] };
  acts = rowActs(p, 'ui', { units, board: board(), listed, activation: { state: 'ready', plan }, owner })!;
  assert.deepEqual(acts.activate, { enabled: true, key: 'sha256:plan', loosens: ['old:rule'] });
  assert.deepEqual(rowActs(p, 'ui', { units, board: board(), listed, activation: { state: 'ready', plan }, owner: { desk: true, paired: false } })!.activate.reason, "in the owner HUD's paired tab");
  assert.deepEqual(rowActs(p, 'ui', { units, board: board(), listed, activation: { state: 'ready', plan } })!.activate.reason, 'in the owner HUD', 'a background HUD, or no owner known: never pressable');

  // Active: the row says so and offers nothing.
  const active = (u: StaffUnit) => ({ ...u, state: 'active' as const });
  units = { profile: { ...active(prof), hired: true }, hires: { ui: { unit: active(ui), onProfile: true, needs: [active(prof), active(ui), active(base)] } } };
  assert.equal(rowActs(p, 'ui', { units, board: board(), listed, activation: { state: 'current', lines: [] }, owner })!.active, true);
});

test("a hire's Approve is greyed with the reason its stage gives, and a unit that holds it is named", () => {
  const p = eoh();
  const owner = { desk: true, paired: true };
  const ctx = { units: { profile: null, hires: {} }, board: board({ 'c-ui': 'doing' }), owner };
  const why = (id: string, c: Parameters<typeof rowActs>[2] = ctx) => rowActs(p, id, c)!.approve.reason;
  assert.equal(why('perf'), 'waiting for an agent to apply the choices');
  assert.equal(why('narrative'), 'waiting for an agent to draft it');
  assert.equal(why('ui'), 'waiting for an agent to draft it', 'an agent is drafting it: still nothing to approve');
  assert.equal(why('qa'), "waiting for an agent to draft this repository's profile");
  const qaUnit = { units: { profile: null, hires: { qa: { unit: unit('qa@1.0.0', 'ready', { origin: 'catalog', fromCatalog: true }), onProfile: false } } }, board: board(), owner };
  assert.equal(why('qa', qaUnit), "waiting for an agent to draft this repository's profile", 'a catalog hire waits for the profile, not for a draft of its own');
  assert.equal(rowActs(p, 'later-nobody', ctx), null);
  const prof = unit('eoh@1.0.0', 'waiting', { kind: 'profile', why: REVIEW });
  const narrative = unit('narrative@1.0.0', 'ready');
  const held = { units: { profile: { ...prof, hired: false }, hires: { narrative: { unit: narrative, onProfile: true, needs: [prof, narrative] } } }, board: board(), owner };
  assert.equal(why('narrative', held), 'eoh@1.0.0 waits for an independent review');
  assert.equal(rowActs(p, 'narrative', held)!.activate.reason, 'approve first');
});

