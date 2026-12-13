// The Staff panel's proposed staff, as the page says it (hud/shared/proposal.ts):
// which hires the board still lacks, by `lore probe apply`'s rule; the line
// under the proposal in each state; what a choice's toast says; the rows'
// order and what a folded row says; and the "Hired" section while no profile
// is hired. That the rule matches what apply really adds is checked against
// applyProposal in proposals.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_STATE, CHOSEN_LABEL, choiceToast, hiredNote, hires, hiresWithoutCards, PROFILE_CARD, proposalHint, rowOrder, rowSummary, settled } from '../shared/proposal.ts';
import type { Proposal, ProposalChoice } from '../shared/types.ts';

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
