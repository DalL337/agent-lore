// Proposed staff as the HUD says it (docs/plans/chat-and-probe.md, part 1):
// which hires the board still lacks, the line under the proposal, what a
// choice tells the owner, and what the Staff panel says is hired. Pure, so the
// page and the session brief agree, and the tests read every line the panel
// shows. The owner may work in chat and never run a command, so each next step
// is something to ask an agent for; a command only follows, as what it runs.

import type { Proposal, ProposalChoice, ProposedProfessional } from './types.ts';

/** The applied record's key for the profile's card: a colon, so no professional's id can take it. */
export const PROFILE_CARD = ':profile';

/** What a choice made in the HUD's Staff panel records as its maker. */
export const IN_HUD = 'hud';

export const SAY_CHOICE: Record<ProposalChoice, string> = { hire: 'hire', rules: 'keep to my rules', later: 'not now' };

/** The choices as the panel's buttons name them. */
export const CHOICE_LABEL: Record<ProposalChoice, string> = { hire: 'Hire', rules: 'Keep to my rules', later: 'Not now' };

export const hires = (p: Proposal): ProposedProfessional[] => p.professionals.filter((x) => p.choices[x.id]?.choice === 'hire');

/** How many professionals still wait for the owner's choice. */
export const unchosen = (p: Proposal): number => p.professionals.filter((x) => !p.choices[x.id]).length;

/**
 * The hires no card on the board covers yet, by `lore probe apply`'s rule
 * (hud/server/profiles/proposals.ts): one to specialize or write has a card
 * of its own; one from the catalog has its own card, or is named on the
 * profile's card when it was hired before that card was made. Applying again
 * adds cards for exactly these.
 */
export function hiresWithoutCards(p: Proposal): ProposedProfessional[] {
  const cards = p.applied?.cards ?? {};
  const onProfileCard = new Set(cards[PROFILE_CARD] ? (p.applied?.hired ?? []) : []);
  return hires(p).filter((x) => !cards[x.id] && !(x.from === 'catalog' && onProfileCard.has(x.id)));
}

/** A proposal is settled when every professional has a choice and every hire has its card: the panel then keeps it below, for reference. */
export const settled = (p: Proposal): boolean => !unchosen(p) && !hiresWithoutCards(p).length;

const names = (list: ProposedProfessional[], most = 4) =>
  list.length > most ? `${list.slice(0, most).map((x) => x.title).join(', ')}, and ${list.length - most} more` : list.map((x) => x.title).join(', ');

export interface ProposalHint {
  /** done: the green hint; todo: the amber one, something to ask for; quiet: muted text. */
  tone: 'done' | 'todo' | 'quiet';
  text: string;
  /** What the agent runs, shown after the text as a secondary hint, never as the owner's step. */
  command?: string;
  /** Text after the command. */
  after?: string;
}

/** The line under the proposal: what's left to choose, or what happens next. `stamp` formats a time for the viewer. */
export function proposalHint(p: Proposal, stamp: (iso: string) => string = (iso) => iso.slice(0, 10)): ProposalHint {
  const left = unchosen(p);
  if (left) return { tone: 'quiet', text: `${left} still to choose. Every discipline is offered: keeping to your own rules is a choice, not a refusal.` };
  if (!hires(p).length) {
    const cards = Object.keys(p.applied?.cards ?? {}).length;
    return { tone: 'quiet', text: `Nothing chosen to hire: the repository keeps to its own rules.${cards ? ' Cards made for earlier hires stay on the board until you remove them.' : ''}` };
  }
  if (!p.applied) return { tone: 'done', text: 'Every professional has a choice. Ask your agent to apply them: it adds the cards to the board, and the work starts when you ask.' };
  const missing = hiresWithoutCards(p);
  if (missing.length) {
    const one = missing.length === 1;
    return {
      tone: 'todo',
      text: `${missing.length} hire${one ? " isn't" : "s aren't"} on the board yet: ${names(missing)}. Ask your agent to apply ${one ? 'it' : 'them'}: it runs `,
      command: 'lore probe apply',
      after: `, which adds only the missing card${one ? '' : 's'}.`,
    };
  }
  return { tone: 'done', text: `The hires are cards on the board (${stamp(p.applied.at)}). Their research starts when you ask.` };
}

/**
 * What the toast says after a choice: the professional, the choice, and what
 * happens next. `p` is the proposal with the choice in it. `already` is a
 * click on the choice that was made before: nothing is recorded, and the
 * toast says who made it.
 */
export function choiceToast(p: Proposal, id: string, already = false): string {
  const x = p.professionals.find((y) => y.id === id);
  const c = p.choices[id];
  if (!x || !c) return 'Recorded.';
  const head = already
    ? `${x.title}: “${CHOICE_LABEL[c.choice]}” is chosen already (${c.by === IN_HUD ? 'chosen in the HUD' : `recorded by ${c.by}`}).`
    : `${x.title}: ${SAY_CHOICE[c.choice]}.`;
  let next: string;
  if (c.choice === 'hire') {
    next = hiresWithoutCards(p).some((y) => y.id === id) ? 'An agent adds its card when you ask it to apply the choices.' : 'Its card is on the board.';
  } else if (already) {
    next = 'Choose another to change it.';
  } else {
    next = c.choice === 'rules' ? 'No professional for it: your own rules cover this discipline.' : 'Nothing is hired for it, and a later probe can offer it again.';
    if (p.applied?.cards[id]) next += ' Its card stays on the board until you remove it.';
  }
  const left = unchosen(p);
  return `${head} ${next}${left ? ` ${left} still to choose.` : ''}`;
}

/**
 * The Staff panel's "Hired" line while no profile is hired. Choosing to hire
 * in a proposal records the choice; hiring completes only when the profile
 * is drafted with the hires, reviewed, approved and activated, so the panel
 * says so instead of a flat "Nothing is hired" beside the owner's hires.
 */
export function hiredNote(project: { where: string; exists: boolean }, p?: Proposal | null): string {
  const n = p ? hires(p).length : 0;
  if (!n) return `Nothing is hired: ${project.where} ${project.exists ? 'hires no profile' : "doesn't exist yet"}, so this project's agents work under core rules alone.`;
  const one = n === 1;
  return [
    `Not hired yet. You chose ${one ? 'one professional' : `${n} professionals`} to hire, and ${one ? 'that choice is' : 'those choices are'} recorded under Proposed staff.`,
    `Hiring completes when this repository's profile is drafted with ${one ? 'it' : 'them'}, reviewed, and you approve and activate it.`,
    "Until then, this project's agents work under core rules alone.",
  ].join(' ');
}
