// Proposed staff as the HUD says it (docs/plans/chat-and-probe.md, part 1):
// which hires the board still lacks, the line under the proposal, what a
// choice tells the owner, and what the Staff panel says is hired. Pure, so the
// page and the session brief agree, and the tests read every line the panel
// shows. The owner may work in chat and never run a command, so each next step
// is something to ask an agent for; a command only follows, as what it runs.

import type { HireUnits, Proposal, ProposalChoice, ProposedProfessional, StaffUnit, StaffView } from './types.ts';

/** The applied record's key for the profile's card: a colon, so no professional's id can take it. */
export const PROFILE_CARD = ':profile';

/** What a choice made in the HUD's Staff panel records as its maker. */
export const IN_HUD = 'hud';

export const SAY_CHOICE: Record<ProposalChoice, string> = { hire: 'hire', rules: 'keep to my rules', later: 'not now' };

/** The choices as the panel's buttons name them, before one is made. */
export const CHOICE_LABEL: Record<ProposalChoice, string> = { hire: 'Hire', rules: 'Keep to my rules', later: 'Not now' };

/** The choice made, as its button and its folded row say it: the button changes its words. */
export const CHOSEN_LABEL: Record<ProposalChoice, string> = { hire: 'Hired', rules: 'Kept to your rules', later: 'Set aside' };

const CHOSEN_WORD: Record<ProposalChoice, string> = { hire: 'hired', rules: 'kept to your rules', later: 'set aside' };

/** Who made a choice, in a few words. */
export const whoChose = (by: string): string => (by === IN_HUD ? 'in the HUD' : `recorded by ${by}`);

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

/** The rows in the panel's order: the professionals still to choose first, expanded; then the ones decided, folded. Each group keeps the proposal's order. */
export const rowOrder = (p: Proposal): ProposedProfessional[] => [
  ...p.professionals.filter((x) => !p.choices[x.id]),
  ...p.professionals.filter((x) => p.choices[x.id]),
];

export interface RowSummary {
  choice: ProposalChoice;
  /** "Hired", "Kept to your rules", "Set aside". */
  label: string;
  /** For a hire: its card is on the board, or it waits for one. */
  card?: 'board' | 'waiting';
  /** When, as `stamp` formats it, and who: "in the HUD" or "recorded by <agent>". */
  when: string;
  who: string;
}

/** A decided row folded to one line; null while it has no choice. */
export function rowSummary(p: Proposal, id: string, stamp: (iso: string) => string = (iso) => iso.slice(0, 10)): RowSummary | null {
  const c = p.choices[id];
  if (!c) return null;
  const card = c.choice === 'hire' ? (hiresWithoutCards(p).some((x) => x.id === id) ? 'waiting' : 'board') : undefined;
  return { choice: c.choice, label: CHOSEN_LABEL[c.choice], ...(card ? { card } : {}), when: stamp(c.at), who: whoChose(c.by) };
}

/** What a hire's card state reads as. */
export const CARD_STATE: Record<NonNullable<RowSummary['card']>, string> = { board: 'card on the board', waiting: 'waiting for its card' };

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
 * happens next. `p` is the proposal with the choice in it. `kept` is the
 * owner keeping the choice already made (its button pressed again in a row
 * reopened with Change): nothing is recorded, and the toast says who made it.
 */
export function choiceToast(p: Proposal, id: string, kept = false): string {
  const x = p.professionals.find((y) => y.id === id);
  const c = p.choices[id];
  if (!x || !c) return 'Recorded.';
  const head = kept
    ? `${x.title}: still ${CHOSEN_WORD[c.choice]} (${c.by === IN_HUD ? 'chosen in the HUD' : `recorded by ${c.by}`}).`
    : `${x.title}: ${CHOSEN_WORD[c.choice]}.`;
  let next = '';
  if (c.choice === 'hire') {
    next = hiresWithoutCards(p).some((y) => y.id === id) ? 'An agent adds its card when you ask it to apply the choices.' : 'Its card is on the board.';
  } else if (!kept) {
    next = c.choice === 'rules' ? 'No professional for it: your own rules cover this discipline.' : 'Nothing is hired for it, and a later probe can offer it again.';
    if (p.applied?.cards[id]) next += ' Its card stays on the board until you remove it.';
  }
  const left = unchosen(p);
  return `${head}${next ? ` ${next}` : ''}${left ? ` ${left} still to choose.` : ''}`;
}

export interface HiredNote {
  lead: string;
  /** The professionals hired in the proposal, each with whether its card is on the board. */
  hires: { id: string; title: string; onBoard: boolean }[];
  tail?: string;
}

/**
 * The Staff panel's "Hired" section while no profile is hired. A hire in a
 * proposal is recorded at once, and its button says Hired; the profile that
 * puts it to work is drafted with it, reviewed, approved and activated
 * later. So the section names each hire with its card, and says what puts
 * them to work, instead of a flat "Nothing is hired" beside them.
 */
export function hiredNote(project: { where: string; exists: boolean }, p?: Proposal | null): HiredNote {
  const list = p ? hires(p) : [];
  if (!list.length) return { lead: `Nothing is hired: ${project.where} ${project.exists ? 'hires no profile' : "doesn't exist yet"}, so this project's agents work under core rules alone.`, hires: [] };
  const missing = new Set(hiresWithoutCards(p!).map((x) => x.id));
  const one = list.length === 1;
  return {
    lead: `You hired ${one ? 'one professional' : `${list.length} professionals`} from the proposed staff. ${one ? "Your choice is recorded; it isn't" : "Your choices are recorded; they aren't"} at work yet:`,
    hires: list.map((x) => ({ id: x.id, title: x.title, onBoard: !missing.has(x.id) })),
    tail: `${one ? 'It goes' : 'They go'} to work when this repository's profile is drafted with ${one ? 'it' : 'them'}, reviewed, and you approve and activate it. Until then, this project's agents work under core rules alone.`,
  };
}

// ── Where each hire stands ──────────────────────────────────────────
//
// A hire records a request. Then an agent applies it (a card), drafts the
// repository's profile and each professional (a catalog one is added to the
// profile's staff), another session or the owner reviews each draft, the
// owner approves each unit, and activates the staff. The page reads each
// step from data that exists: the proposal's applied cards, the board card's
// column, the units in lore/profiles/ with their reviews and approvals, and
// the lock (HireUnits, from the server).

export type Stage =
  | 'card' // no card yet: apply
  | 'gone' // its card was removed from the board
  | 'profile' // waiting for an agent to draft the repository's profile
  | 'add' // a catalog professional waiting to be added to the profile's staff
  | 'draft' // waiting for an agent to draft it
  | 'drafting' // its card is in progress
  | 'stalled' // its card is in review, blocked or done, with no draft found
  | 'review' // drafted, waiting for an independent review
  | 'changes' // its review asked for changes
  | 'errors' // drafted with errors to fix
  | 'waiting' // drafted, waiting for something else (the unit says what)
  | 'ready' // ready for the owner's approval
  | 'approved' // approved, waiting for the staff's activation
  | 'active'
  | 'changed' // changed since the owner approved it
  | 'suspended';

export interface HireStage {
  stage: Stage;
  /** What the row says after "Hired". */
  label: string;
  /** Whose step is next: done (at work), you (the owner), agent (ask your agent), wait (nothing to do here). */
  tone: 'done' | 'you' | 'agent' | 'wait';
}

/** Board cards and columns, as much as the stage reading needs. */
export interface BoardLike {
  columns: { id: string; role?: string }[];
  cards: { id: string; column: string }[];
}

/** A unit's own state, as a hire's stage. */
function unitStage(u: StaffUnit, catalog: boolean): HireStage {
  const drafted = catalog ? '' : 'drafted · ';
  switch (u.state) {
    case 'active':
      return { stage: 'active', label: 'active', tone: 'done' };
    case 'approved':
      return { stage: 'approved', label: 'approved · activating the staff puts it to work', tone: 'wait' };
    case 'ready':
      return { stage: 'ready', label: `${catalog ? '' : 'drafted and reviewed · '}ready for your approval`, tone: 'you' };
    case 'changed':
      return { stage: 'changed', label: 'changed since you approved it', tone: 'wait' };
    case 'suspended':
      return { stage: 'suspended', label: 'suspended', tone: 'wait' };
    default: {
      const why = u.why ?? '';
      if (/independent review/.test(why)) return { stage: 'review', label: `${drafted}waiting for an independent review`, tone: 'agent' };
      if (/asked for changes/.test(why)) return { stage: 'changes', label: `${drafted}its review asked for changes`, tone: 'agent' };
      if (/has errors|validate/.test(why)) return { stage: 'errors', label: `${drafted}has errors to fix`, tone: 'agent' };
      return { stage: 'waiting', label: `${drafted}waiting: ${why.replace(/^it /, '')}`, tone: 'wait' };
    }
  }
}

/** What the stage reading uses; each part is optional and read as unknown when missing. */
export interface StageContext {
  units?: HireUnits | null;
  board?: BoardLike | null;
  /** The refs project.json's hires resolve to (StaffView.units): what an activation puts to work. */
  listed?: string[];
}

/**
 * Where one hire stands. Null for a professional not hired. Without
 * `units` (an older server), it reads only the card; without `board`, it
 * can't tell a card's column, and reads it as waiting on the board.
 */
export function hireStage(p: Proposal, id: string, ctx: StageContext = {}): HireStage | null {
  const x = p.professionals.find((y) => y.id === id);
  if (!x || p.choices[id]?.choice !== 'hire') return null;
  const carried = ctx.units?.hires[id];
  const catalog = x.from === 'catalog';
  // A unit carries it: a draft here, or a catalog professional on a profile's staff. Its own state decides.
  if (carried?.unit && (!catalog || carried.onProfile)) {
    const s = unitStage(carried.unit, catalog);
    if (catalog || carried.onProfile || s.stage === 'active') return s;
    // Drafted, but no profile staffs it yet: an agent puts it on the profile before it can be approved with it.
    return { ...s, label: `${s.label} · not on this repository's profile yet`, tone: 'agent' };
  }
  if (hiresWithoutCards(p).some((y) => y.id === id)) return { stage: 'card', label: 'waiting for its card', tone: 'agent' };
  const cards = p.applied?.cards ?? {};
  const cardId = cards[id] ?? (catalog ? cards[PROFILE_CARD] : undefined);
  const card = ctx.board?.cards.find((c) => c.id === cardId);
  if (ctx.board && cardId && !card) return { stage: 'gone', label: 'its card was removed from the board', tone: 'agent' };
  const role = card ? ctx.board?.columns.find((c) => c.id === card.column)?.role : undefined;
  if (catalog) {
    if (ctx.units?.profile) return { stage: 'add', label: "waiting for an agent to add it to this repository's profile", tone: 'agent' };
    return role === 'active'
      ? { stage: 'drafting', label: "an agent is drafting this repository's profile", tone: 'wait' }
      : { stage: 'profile', label: "card on the board · waiting for an agent to draft this repository's profile", tone: 'agent' };
  }
  if (role === 'active') return { stage: 'drafting', label: 'card in progress · an agent is drafting it', tone: 'wait' };
  if (role === 'review' || role === 'blocked' || role === 'done') {
    const where = role === 'done' ? 'card done' : role === 'review' ? 'card in review' : 'card blocked';
    return { stage: 'stalled', label: `${where}, but no draft of it in lore/profiles/`, tone: 'agent' };
  }
  return { stage: 'draft', label: 'card on the board · waiting for an agent to draft it', tone: 'agent' };
}

export interface HiringSummary {
  hired: number;
  active: number;
  /** The one next step, and whose it is. */
  next: string;
  tone: HireStage['tone'];
  /** What the agent runs for it, or how the owner opens the owner HUD, shown after as a secondary hint. */
  command?: string;
  /** The owner's own step, open now while an agent's step comes first: approvals and activation never wait unseen. */
  also?: { text: string; command: string };
}

/**
 * The hires at a glance: how many, how many at work, and the one next step.
 * Null without a hire. `ready`: every unit the Staff view lists as ready for
 * the owner's approval (StaffView.units); what the hires' rows can approve
 * counts with them.
 */
export function hiringSummary(p: Proposal, ctx: StageContext & { activation?: 'none' | 'current' | 'blocked' | 'ready'; ready?: string[] } = {}): HiringSummary | null {
  const list = hires(p);
  if (!list.length) return null;
  const stages = list.map((x) => hireStage(p, x.id, ctx)!);
  const count = (...s: Stage[]) => stages.filter((x) => s.includes(x.stage)).length;
  const profile = ctx.units?.profile ?? null;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const base = { hired: list.length, active: count('active') };

  // The owner's step: approve what's ready (on each hire's row, or under Units), else activate.
  const ready = new Set(ctx.ready ?? []);
  const needs = list.flatMap((x) => ctx.units?.hires[x.id]?.needs ?? []);
  for (const u of needs) if (u.state === 'ready') ready.add(u.ref);
  const owner = ready.size
    ? { text: `you approve ${plural(ready.size, 'unit')}, in the owner HUD`, command: 'lore hud --owner' }
    : ctx.activation === 'ready'
      ? { text: 'you activate the staff, in the owner HUD', command: 'lore hud --owner' }
      : null;

  // The agents' step, in the order the work goes.
  const agent = ((): { next: string; command?: string } | null => {
    const missing = count('card');
    if (missing) return { next: `ask your agent to apply the choices (${plural(missing, 'hire')} without a card)`, command: 'lore probe apply' };
    // Not yet on a profile's staff: drafted or not, an agent's work comes first.
    const off = list.filter((x, i) => stages[i].stage !== 'active' && !ctx.units?.hires[x.id]?.onProfile).length;
    if (off && !profile) return { next: "an agent drafts this repository's profile (ask your agent)" };
    if (off) return { next: `an agent drafts ${plural(off, 'professional')} and puts ${off === 1 ? 'it' : 'them'} on the profile's staff (ask your agent)` };
    const reviews = new Set(needs.filter((u) => u.state === 'waiting' && /independent review|asked for changes|has errors|validate/.test(u.why ?? '')).map((u) => u.ref)).size;
    if (reviews) return { next: `an independent review of ${plural(reviews, 'draft')}: another agent session, or you (ask your agent)` };
    if (profile && !profile.hired && needs.some((u) => u.ref === profile.ref)) {
      return { next: "an agent hires this repository's profile (ask your agent)", command: `lore profile hire ${profile.id}` };
    }
    return null;
  })();

  if (agent) return { ...base, ...agent, tone: 'agent', ...(owner ? { also: owner } : {}) };
  if (owner) return { ...base, next: owner.text, tone: 'you', command: owner.command };
  if (base.active === base.hired) return { ...base, next: 'nothing: every hire is at work', tone: 'done' };
  return { ...base, next: 'see Activation and Units, below', tone: 'wait' };
}

// ── The owner's acts on a hire's row ────────────────────────────────
//
// Approve, then Activate, on the hired professional's row (owner ruling,
// 2026-12-12). Each is one click in the owner HUD's paired tab; until it can
// be pressed it is greyed, with its reason as visible text. Approve covers
// every unit the hire needs (HireUnits needs) at the digests shown.

export interface RowAct {
  enabled: boolean;
  /** Why it can't be pressed yet, shown beside it. */
  reason?: string;
}

export interface RowActs {
  /** At work: the row says so and offers nothing. */
  active: boolean;
  /** `done`: every unit it needs is approved. `units`: what one click approves, at the digests shown. */
  approve: RowAct & { done: boolean; units: { ref: string; digest: string }[] };
  /** `key`: the plan the page showed; `loosens`: what it lets go of, confirmed by a second click. */
  activate: RowAct & { key?: string; loosens: string[] };
}

/** Why a unit a hire needs holds its Approve, in a few words. */
function holdsApproval(u: StaffUnit): string {
  const why = u.why ?? '';
  if (u.state === 'suspended') return `${u.ref} is suspended`;
  if (/independent review/.test(why)) return `${u.ref} waits for an independent review`;
  if (/asked for changes/.test(why)) return `${u.ref}'s review asked for changes`;
  if (/has errors|validate/.test(why)) return `${u.ref} has errors to fix`;
  return `${u.ref} waits: ${why.replace(/^it /, '') || u.state}`;
}

/** Why Approve waits while no profile staffs the hire yet, from its stage. */
const APPROVE_WAITS: Partial<Record<Stage, string>> = {
  card: 'waiting for an agent to apply the choices',
  gone: 'its card was removed: ask your agent',
  profile: "waiting for an agent to draft this repository's profile",
  add: "waiting for an agent to add it to this repository's profile",
  draft: 'waiting for an agent to draft it',
  drafting: 'waiting for an agent to draft it',
  stalled: 'waiting for an agent to draft it',
};

/**
 * What a hire's row offers: Approve and Activate, each pressable or not, and
 * why. Null for a professional not hired. Approve needs every unit the hire
 * needs to be ready or approved; Activate needs them approved, in what
 * project.json hires, and an activation the page can show. Outside the
 * owner HUD's paired tab, nothing is pressable, and the reason says where.
 */
export function rowActs(
  p: Proposal,
  id: string,
  ctx: StageContext & { activation?: StaffView['activation']; owner?: { desk: boolean; paired: boolean } } = {},
): RowActs | null {
  const stage = hireStage(p, id, ctx);
  if (!stage) return null;
  const off = (reason?: string): RowAct => ({ enabled: false, ...(reason ? { reason } : {}) });
  if (stage.stage === 'active') return { active: true, approve: { ...off(), done: true, units: [] }, activate: { ...off(), loosens: [] } };
  const owner = ctx.owner ?? { desk: false, paired: false };
  const where = !owner.desk ? 'in the owner HUD' : !owner.paired ? "in the owner HUD's paired tab" : null;
  const carried = ctx.units?.hires[id];
  const needs = carried?.needs ?? [];
  const settledUnit = (u: StaffUnit) => u.state === 'approved' || u.state === 'active';

  let approve: RowActs['approve'];
  const holding = needs.find((u) => u.state !== 'ready' && !settledUnit(u));
  const pending = needs.filter((u) => u.state === 'ready');
  if (!needs.length) {
    const drafted = carried?.unit && !carried.onProfile && p.professionals.find((x) => x.id === id)?.from !== 'catalog';
    const reason = drafted ? "waiting for an agent to put it on the profile's staff" : (APPROVE_WAITS[stage.stage] ?? stage.label);
    approve = { ...off(reason), done: false, units: [] };
  } else if (holding) approve = { ...off(holdsApproval(holding)), done: false, units: [] };
  else if (!pending.length) approve = { ...off(), done: true, units: [] };
  else approve = { enabled: !where, ...(where ? { reason: where } : {}), done: false, units: pending.map((u) => ({ ref: u.ref, digest: u.digest })) };

  let activate: RowActs['activate'];
  const a = ctx.activation;
  if (!approve.done) activate = { ...off('approve first'), loosens: [] };
  else if (ctx.listed && !needs.every((u) => ctx.listed!.includes(u.ref))) activate = { ...off("an agent hires this repository's profile first"), loosens: [] };
  else if (a?.state === 'ready') activate = { enabled: !where, ...(where ? { reason: where } : {}), key: a.plan.key, loosens: a.plan.loosens };
  else if (a?.state === 'blocked' && a.waiting?.unapproved.length) {
    const n = a.waiting.unapproved.length;
    activate = { ...off(`${n} more unit${n === 1 ? '' : 's'} ${n === 1 ? 'waits' : 'wait'} for your approval (${a.waiting.unapproved.join(', ')})`), loosens: [] };
  } else if (a?.state === 'blocked') activate = { ...off(a.waiting?.suspended.length ? 'a unit it needs is suspended: see Activation' : 'not yet: see Activation'), loosens: [] };
  else if (a?.state === 'none') activate = { ...off("an agent hires this repository's profile first"), loosens: [] };
  else activate = { ...off('see Activation'), loosens: [] };
  return { active: false, approve, activate };
}
