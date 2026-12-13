// The Staff panel (docs/plans/profile-system.md, slice 7): what
// lore/profiles/project.json hires and the lock holds, each unit with where
// it stands with the owner, its reviews, its requirements and its document,
// and what activating would change, requirement by requirement.
//
// In the owner HUD's paired tab (`lore hud --owner`, server/owner.ts) the
// owner approves each unit and activates the staff here, typing the same
// words the terminal asks for. Anywhere else the page shows everything and
// gives the commands the owner runs at a terminal. Agents can read all of
// it; none of it acts for them.

import { CARD_STATE, CHOICE_LABEL, CHOSEN_LABEL, choiceToast, hiredNote, hireStage, hiringSummary, proposalHint, rowOrder, rowSummary, settled, unchosen, whoChose } from '../shared/proposal.ts';
import type { HiredNote, HireStage, StageContext } from '../shared/proposal.ts';
import type { DiffLine, Led, OwnerRequest, Proposal, ProposalChoice, ProposedProfessional, StaffActivation, StaffUnit, StaffUnitDetail, StaffView, UnitState } from '../shared/types.ts';
import { toast } from './actions.ts';
import { api, ownerSession, setOwnerSession } from './api.ts';
import { h, localStamp, mount, type Child } from './dom.ts';
import { openUnit } from './drawer.ts';
import { renderMarkdown } from './markdown.ts';
import { rerender, say, state } from './state.ts';

/** An error from the server, its commands run the way this repository runs LORE. */
const message = (err: unknown) => say(err instanceof Error ? err.message : String(err));

export const STATE_LED: Record<UnitState, Led> = {
  active: 'green',
  approved: 'blue',
  ready: 'pulse',
  waiting: 'amber',
  changed: 'red',
  suspended: 'red',
};
const STATE_LABEL: Record<UnitState, string> = {
  active: 'active',
  approved: 'approved',
  ready: 'ready for you',
  waiting: 'waiting',
  changed: 'changed',
  suspended: 'suspended',
};

// ── Loading and pairing ─────────────────────────────────────────────

/** The open requests the page has seen, so only new ones notify; null before the first load. */
let seenRequests: Set<string> | null = null;

export async function loadStaff() {
  try {
    state.staff = await api.staff();
    state.staffError = null;
    notifyRequests(state.staff.requests ?? []);
  } catch (err) {
    state.staffError = message(err);
  }
  rerender();
}

const askedFor = (r: OwnerRequest) => (r.kind === 'approve' ? `approve ${r.ref}` : 'activate the staff');

/** A browser notification for each new request, in the paired tab, when the owner allowed it and is looking elsewhere. */
function notifyRequests(list: OwnerRequest[]) {
  const open = list.filter((r) => r.state === 'open');
  const fresh = seenRequests ? open.filter((r) => !seenRequests!.has(r.id)) : [];
  seenRequests = new Set(open.map((r) => r.id));
  if (!fresh.length || !state.owner.paired || document.visibilityState === 'visible') return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  for (const r of fresh) new Notification(`LORE · ${state.meta?.repo ?? 'owner HUD'}`, { body: `${r.by} asks you to ${askedFor(r)}`, tag: r.id });
}

export async function loadOwner() {
  try {
    state.owner = await api.owner();
  } catch {
    state.owner = { desk: false, paired: false };
  }
  // A session the HUD no longer knows (it restarted, or another tab paired) is dropped.
  if (!state.owner.paired && ownerSession()) setOwnerSession(null);
  rerender();
}

/**
 * A tab `lore hud --owner` opened carries a one-time pass: take it out of
 * the address at once, then trade it for this tab's session. True when the
 * address had one.
 */
export async function pairFromUrl(): Promise<boolean> {
  const url = new URL(location.href);
  const pass = url.searchParams.get('pair');
  if (pass === null) return false;
  url.searchParams.delete('pair');
  history.replaceState(null, '', url);
  try {
    setOwnerSession((await api.pair(pass)).session);
    state.pairError = null;
    toast('This tab acts for you: it can approve and activate profiles');
  } catch (err) {
    setOwnerSession(null);
    state.pairError = message(err);
  }
  await loadOwner();
  return true;
}

/**
 * The nav's count: units waiting on the owner, a staff ready to activate,
 * proposed professionals not chosen yet, and stale requests to dismiss. An
 * open request points at a unit or an activation counted already.
 */
export function staffAttention(): number {
  const v = state.staff;
  if (!v) return 0;
  return (
    v.units.filter((u) => u.state === 'ready').length +
    (v.activation.state === 'ready' ? 1 : 0) +
    (v.proposal ? unchosen(v.proposal) : 0) +
    (v.requests ?? []).filter((r) => r.state === 'stale').length
  );
}

// ── Small parts ─────────────────────────────────────────────────────

/** A command to run, with a click to copy it. */
function command(text: string): HTMLElement {
  const shown = say(text);
  return h(
    'button',
    {
      type: 'button',
      class: 'cmd',
      title: 'Copy',
      onclick: () => void navigator.clipboard?.writeText(shown).then(() => toast('Copied')),
    },
    h('code', null, shown),
  );
}

function stateTag(s: UnitState): HTMLElement {
  return h('span', { class: 'unit-state', 'data-state': s }, h('span', { class: 'led', 'data-led': STATE_LED[s], 'aria-hidden': 'true' }), STATE_LABEL[s]);
}

const level = (l: 'must' | 'should') => h('span', { class: 'level', 'data-level': l }, l);

function diffLines(lines: DiffLine[]): HTMLElement {
  if (!lines.length) return h('p', { class: 'muted small' }, 'No requirement changes.');
  return h(
    'div',
    { class: 'diff' },
    lines.map((l) =>
      h(
        'div',
        { class: 'diff-line', 'data-mark': l.mark, 'data-loosens': l.loosens ? 'true' : null },
        h('span', { class: 'diff-mark', 'aria-hidden': 'true' }, l.mark),
        h(
          'div',
          { class: 'diff-body' },
          h('div', { class: 'diff-id' }, h('span', { class: 'mono' }, l.id), level(l.level), l.loosens ? h('span', { class: 'loosens' }, 'loosens') : null),
          l.text ? h('p', null, l.text) : null,
        ),
      ),
    ),
  );
}

/** Who acts here: this tab (paired), the owner HUD in another tab, or nobody (a background HUD). */
function ownerNote(): HTMLElement {
  const { desk, paired } = state.owner;
  if (paired) return h('p', { class: 'hint' }, 'This tab acts for you: it can approve and activate. The terminal running the owner HUD lists each act, and the ledger records it.');
  return h(
    'div',
    { class: 'owner-note' },
    state.pairError ? h('div', { class: 'banner banner-error' }, say(state.pairError)) : null,
    desk
      ? h('p', { class: 'hint hint-amber' }, 'This is the owner HUD, but this tab is not the one it paired. Press Enter in its terminal for a tab that can act for you.')
      : h(
          'p',
          { class: 'muted small' },
          'To approve and activate from here, run this in your own terminal; it takes over this HUD and opens a tab that can act for you. No agent can, from any HUD.',
        ),
    desk ? null : command('lore hud --owner'),
  );
}

function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'staff-sec' }, h('h3', null, title), children);
}

/** The requirement diff behind its counts: open when it's short, or when something loosens. */
function requirementChanges(lines: DiffLine[]): HTMLElement {
  const count = (mark: DiffLine['mark']) => lines.filter((l) => l.mark === mark).length;
  const parts = [
    count('+') && `${count('+')} added`,
    count('↑') && `${count('↑')} raised`,
    count('~') && `${count('~')} changed`,
    count('↓') && `${count('↓')} lowered`,
    count('−') && `${count('−')} removed`,
  ].filter(Boolean);
  const loosens = lines.filter((l) => l.loosens).length;
  return h(
    'details',
    { class: 'changes', open: lines.length <= 12 || loosens > 0 },
    h('summary', null, h('span', { class: 'changes-title' }, 'Requirements'), ` ${parts.join(' · ') || 'no change'}`, loosens ? h('span', { class: 'loosens' }, `${loosens} loosen${loosens === 1 ? 's' : ''}`) : null),
    diffLines(lines),
  );
}

// ── The panel ───────────────────────────────────────────────────────

let rendered = '';
/** What the owner has typed into the activation form, kept across renders. */
const typed = new Map<string, string>();

/** Render the panel; unchanged data leaves it as it is, so typing isn't lost to an unrelated update. */
export function renderStaff(el: HTMLElement) {
  // A choice playing out (its button's new words, then the fold) holds the panel still; it renders when that's done.
  if (holding) return;
  const cards = Object.values(state.staff?.proposal?.applied?.cards ?? {}).map((id) => state.board?.cards.find((c) => c.id === id)?.column ?? '');
  const signature = JSON.stringify([state.staff, state.staffError, state.owner, state.pairError, [...reopened], state.meta?.cli, cards]);
  if (signature === rendered && el.childElementCount) return;
  rendered = signature;
  const v = state.staff;
  mount(
    el,
    ownerNote(),
    state.staffError ? h('div', { class: 'banner banner-error' }, `lore/profiles/: ${state.staffError}`) : null,
    // What's actionable first: activating, when it's the one step left; otherwise the units to approve.
    v
      ? [
          requests(v),
          problems(v),
          // A proposal still waiting for choices, or for hires' cards, comes before the rest; a settled one stays below, for reference.
          v.proposal && !settled(v.proposal) ? proposal(v.proposal, v) : null,
          hiredSection(v),
          ...(v.activation.state === 'ready' ? [activation(v), units(v)] : [units(v), activation(v)]),
          roles(v),
          v.proposal && settled(v.proposal) ? proposal(v.proposal, v) : null,
          ledger(v),
        ]
      : state.staffError
        ? null
        : h('p', { class: 'muted' }, 'Loading…'),
  );
}

function problems(v: StaffView): Child {
  return [
    v.problems.length
      ? h(
          'div',
          { class: 'banner banner-error' },
          h('strong', null, say(`${v.problems.length} problem${v.problems.length === 1 ? '' : 's'} \`lore check\` fails on`)),
          h('ul', null, v.problems.map((p) => h('li', null, say(p)))),
          "Don't rely on the roles they touch until they're settled.",
        )
      : null,
    v.warnings.length ? h('div', { class: 'hint hint-amber' }, h('ul', null, v.warnings.map((w) => h('li', null, say(w))))) : null,
  ];
}

/** The owner's hires by name, each with where it stands. */
function hireList(v: StaffView, list: HiredNote['hires']): HTMLElement | null {
  if (!list.length) return null;
  return h(
    'ul',
    { class: 'plain hired-list' },
    list.map((x) =>
      h(
        'li',
        null,
        h('span', { class: 'choice-state', 'data-choice': 'hire' }, h('span', { class: 'check', 'aria-hidden': 'true' }, '✓'), x.title),
        stageTag(v.proposal ? hireStage(v.proposal, x.id, stageContext(v)) : null, x.onBoard),
      ),
    ),
  );
}

/**
 * Once project.json hires a profile, Activation has its own section; the
 * owner's hires from the proposal keep theirs, above it, each with where it
 * stands and the one next step. (Before then, the Hired section is this.)
 */
function hiredSection(v: StaffView): HTMLElement | null {
  if (v.activation.state === 'none' || !v.proposal) return null;
  const list = hiredNote(v.project, v.proposal).hires;
  if (!list.length) return null;
  const n = list.length;
  return section('Hired', h('p', { class: 'muted' }, `You hired ${n === 1 ? 'one professional' : `${n} professionals`} from the proposed staff:`), hireList(v, list), hiringLine(v.proposal, v));
}

/** The activation section, with an id a request's Open button scrolls to. */
function activation(v: StaffView): HTMLElement {
  const el = activationSection(v);
  el.id = 'staff-activation';
  return el;
}

function activationSection(v: StaffView): HTMLElement {
  const a = v.activation;
  if (a.state === 'none') {
    // The other way to staff: the proposal, when there is one, or the probe that makes one.
    const probe = (or: boolean): Child =>
      v.proposal
        ? `${or ? 'Or choose' : 'Choose'} from the proposed staff in this panel.`
        : [`${or ? 'Or ask' : 'Ask'} an agent to probe this repository and propose the professionals its work could use: it runs `, h('span', { class: 'mono' }, say('lore probe')), '.'];
    // The owner's hires in a proposal, by name with their cards: recorded choices, and what puts them to work.
    const note = hiredNote(v.project, v.proposal);
    return section(
      'Hired',
      h('p', { class: 'muted' }, note.lead),
      hireList(v, note.hires),
      v.proposal ? hiringLine(v.proposal, v) : null,
      note.tail ? h('p', { class: 'muted small' }, note.tail) : null,
      // Only what this repository's files point to is offered by name; nothing else is guessed.
      a.matches.length
        ? [
            h('p', { class: 'muted small' }, `${a.matches.length === 1 ? 'A profile matches' : 'Profiles match'} what's here. Hiring only selects; nothing applies until you approve and activate.`),
            a.matches.map((m) =>
              h(
                'div',
                { class: 'match' },
                h('div', { class: 'unit-top' }, h('span', { class: 'mono unit-ref' }, m.ref), h('span', { class: 'unit-title' }, m.title)),
                h('div', { class: 'muted small' }, `seen: ${m.seen.join(' · ')}`),
                command(`lore profile hire ${m.ref.split('@')[0]}`),
              ),
            ),
            h('p', { class: 'muted small' }, probe(true)),
          ]
        : [
            h('p', { class: 'muted small' }, "No profile in LORE's catalog matches this repository's files. ", probe(false)),
            h('p', { class: 'muted small' }, 'Every profile there is, matching or not:'),
            command('lore profile list'),
          ],
    );
  }
  if (a.state === 'current') return section('Activation', h('p', { class: 'hint' }, 'Active: the lock matches what project.json hires.'));
  if (a.state === 'blocked') {
    const w = a.waiting;
    if (w && !w.suspended.length) {
      const n = w.unapproved.length;
      return section('Activation', h('p', { class: 'muted' }, `Activating waits for your approval of ${n === 1 ? 'one unit' : `${n} units`}, under Units (${w.unapproved.join(', ')}).`));
    }
    return section('Activation', h('p', { class: 'muted small' }, 'Not yet:'), h('pre', { class: 'lines' }, say(a.lines.join('\n'))));
  }
  return activationForm(a.plan);
}

function activationForm(plan: StaffActivation): HTMLElement {
  const paired = state.owner.paired;
  const result = h('div', { class: 'act-result' });
  const inputs = plan.confirm.map((c) => {
    const id = `${plan.key}:${c.word}`;
    const input = h('input', {
      class: 'mono',
      value: typed.get(id) ?? '',
      placeholder: `type ${c.word}`,
      autocomplete: 'off',
      spellcheck: 'false',
      disabled: !paired,
      'aria-label': `${c.question} Type ${c.word} to confirm.`,
      oninput: () => {
        typed.set(id, input.value);
        sync();
      },
    });
    return { c, input };
  });
  const button = h('button', { type: 'submit', class: 'pill pill-primary', disabled: true }, 'Activate');
  const sync = () => {
    button.disabled = !paired || !inputs.every(({ c, input }) => input.value.trim() === c.word);
  };
  sync();
  const submit = async () => {
    button.toggleAttribute('data-busy', true);
    try {
      const out = await api.activate(plan.key, Object.fromEntries(inputs.map(({ c, input }) => [c.word, input.value])));
      if (out.ok) {
        for (const { c } of inputs) typed.delete(`${plan.key}:${c.word}`);
        toast('Activated');
      }
      mount(result, h('pre', { class: `lines${out.ok ? '' : ' lines-error'}` }, say(out.lines.join('\n'))));
      await loadStaff();
    } catch (err) {
      mount(result, h('div', { class: 'banner banner-error' }, message(err)));
      await loadOwner();
    }
    button.removeAttribute('data-busy');
  };
  const n = plan.roles.length;
  return section(
    'Ready to activate',
    h(
      'p',
      { class: 'muted small' },
      `${plan.hired.join(', ') || 'nothing hired'} · ${n} role${n === 1 ? '' : 's'} · ${plan.replacing ? `replaces the lock of ${plan.replacing.slice(0, 10)}` : 'the first lock'}`,
    ),
    plan.units.length
      ? h('div', { class: 'unit-changes' }, plan.units.map((u) => h('button', { type: 'button', class: 'chip', 'data-change': u.change, onclick: () => openUnit(u.ref) }, `${u.change} ${u.ref}`)))
      : null,
    requirementChanges(plan.requirements),
    plan.waivers.length ? [h('h4', null, 'Waivers'), h('ul', { class: 'plain' }, plan.waivers.map((w) => h('li', null, w)))] : null,
    h('h4', null, 'Roles'),
    h('ul', { class: 'plain' }, plan.roles.map((r) => h('li', null, h('span', { class: 'mono' }, r.key), ` · ${r.professional}`))),
    h(
      'form',
      {
        class: 'confirm',
        onsubmit: (e: Event) => {
          e.preventDefault();
          if (!button.disabled) void submit();
        },
      },
      inputs.map(({ c, input }) =>
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, c.question, ' ', h('span', { class: 'muted' }, `Type "${c.word}" to confirm.`)), input),
      ),
      h('div', { class: 'editor-actions' }, button, paired ? null : h('span', { class: 'muted small' }, 'Or at your terminal:'), paired ? null : command('lore profile activate')),
    ),
    result,
  );
}

// ── Requests (agents asking for an owner act) ───────────────────────

/** What agents brought to the owner HUD: each opens the page that answers it, and the owner can decline it with a note. */
function requests(v: StaffView): HTMLElement | null {
  const list = v.requests ?? [];
  if (!list.length) return null;
  const paired = state.owner.paired;
  const open = list.filter((r) => r.state === 'open').length;
  const canNotify = paired && 'Notification' in window && Notification.permission === 'default';
  return section(
    `Requests${open ? ` (${open})` : ''}`,
    h(
      'p',
      { class: 'muted small' },
      'Agents asked for these. Each opens the page where you decide, with the same checks as ever; declining tells the agent no, and records nothing.',
    ),
    canNotify
      ? h(
          'button',
          { type: 'button', class: 'pill pill-quiet', onclick: () => void Notification.requestPermission().then(() => { rendered = ''; rerender(); }) },
          'Notify me of new requests',
        )
      : null,
    h('div', { class: 'unit-list' }, list.map((r) => requestRow(r, paired))),
  );
}

function requestRow(r: OwnerRequest, paired: boolean): HTMLElement {
  const stale = r.state === 'stale';
  const result = h('div', { class: 'act-result' });
  const note = h('input', { class: 'mono', placeholder: stale ? 'A note for the agent (optional)' : 'Why not? A note for the agent (optional)', maxlength: '200', disabled: !paired, 'aria-label': 'A note for the agent' });
  const decline = h('button', { type: 'submit', class: 'pill pill-quiet', disabled: !paired }, stale ? 'Dismiss' : 'Decline');
  const send = async () => {
    decline.toggleAttribute('data-busy', true);
    try {
      const out = await api.decline(r.id, note.value.trim());
      if (out.ok) toast(stale ? 'Dismissed' : 'Declined');
      else mount(result, h('pre', { class: 'lines lines-error' }, say(out.lines.join('\n'))));
      await loadStaff();
    } catch (err) {
      mount(result, h('div', { class: 'banner banner-error' }, message(err)));
      await loadOwner();
    }
    decline.removeAttribute('data-busy');
  };
  const openIt = () => {
    if (r.kind === 'approve') openUnit(r.ref!);
    else document.getElementById('staff-activation')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return h(
    'div',
    { class: 'role-row request-row', 'data-state': r.state },
    h(
      'div',
      { class: 'unit-top' },
      h('span', { class: 'unit-title' }, r.kind === 'approve' ? ['Approve ', h('span', { class: 'mono' }, r.ref!)] : 'Activate the staff'),
      stale ? h('span', { class: 'loosens' }, 'stale') : null,
    ),
    h('div', { class: 'muted small' }, `asked by ${r.by} · ${localStamp(r.at)}${r.kind === 'approve' ? ` · ${r.digest!.slice(7, 19)}` : ''}`),
    r.note ? h('div', { class: 'unit-why small' }, `“${r.note}”`) : null,
    stale ? h('p', { class: 'hint hint-amber small' }, say(`Stale: ${r.closed?.note ?? 'it no longer matches'}. It can't be answered; dismiss it, and the agent asks again if it's still wanted.`)) : null,
    h(
      'form',
      {
        class: 'editor-actions',
        onsubmit: (e: Event) => {
          e.preventDefault();
          if (!decline.disabled) void send();
        },
      },
      stale ? null : h('button', { type: 'button', class: 'pill pill-primary', onclick: openIt }, r.kind === 'approve' ? 'Open the unit' : 'Show the activation'),
      paired ? note : null,
      paired ? decline : null,
    ),
    result,
  );
}

// ── Proposed staff (the probe) ──────────────────────────────────────

const CHOICE_HINT: Record<ProposalChoice, string> = {
  hire: 'Hire it: its research and its draft start when you ask, and nothing applies until you approve and activate',
  rules: "Keep to the repository's own rules for this discipline: no professional for it",
  later: 'Not now: nothing is hired for it, and a later probe can offer it again',
};
const FROM_LABEL = (x: Proposal['professionals'][number]) =>
  x.from === 'catalog' ? `in LORE's catalog: ${x.ref}` : x.from === 'base' ? `specializes ${x.ref}` : 'to write for this repository';

/** Decided professionals the owner reopened with Change, to choose again; a choice folds them back. Kept per proposal. */
const reopened = new Set<string>();
let reopenedFor = '';
/** True while a choice plays out: live updates wait, so the row isn't swapped out from under its own animation. */
let holding = false;

/** How long a pressed button shows its new words before its row folds, and how long the fold and the reopening take. */
const BEAT_MS = 450;
const FOLD_MS = 280;
const OPEN_MS = 320;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rowEl = (id: string) => document.querySelector<HTMLElement>(`.proposal-row[data-id="${CSS.escape(id)}"]`);

/** Render the panel now, past the unchanged-data check (local state such as a reopened row changed). */
function renderNow() {
  rendered = '';
  rerender();
}

/** The pressed button takes its new words at once, before anything is sent: the control itself acknowledges the press. */
function pressed(row: HTMLElement, button: HTMLButtonElement, choice: ProposalChoice) {
  for (const b of row.querySelectorAll<HTMLButtonElement>('.choices .pill')) {
    const c = b.dataset.choice as ProposalChoice;
    const on = b === button;
    b.classList.toggle('pill-chosen', on);
    b.setAttribute('aria-pressed', String(on));
    b.replaceChildren(...(on ? [h('span', { class: 'check', 'aria-hidden': 'true' }, '✓'), CHOSEN_LABEL[choice]] : [CHOICE_LABEL[c]]));
  }
  row.setAttribute('aria-busy', 'true');
}

/** Fold a row toward one line; skipped when the owner asked for less motion. */
async function fold(row: HTMLElement) {
  if (still()) return;
  const from = row.getBoundingClientRect().height;
  row.style.overflow = 'hidden';
  await row
    .animate([{ height: `${from}px`, opacity: 1 }, { height: '62px', opacity: 0.5 }], { duration: FOLD_MS, easing: 'ease-in-out' })
    .finished.catch(() => {});
}

/** Ease a row that just rendered from its old height to its new one. */
function settle(row: HTMLElement | null, from: number, ms: number) {
  if (!row || still()) return;
  const to = row.getBoundingClientRect().height;
  row.style.overflow = 'hidden';
  const a = row.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: ms, easing: 'ease' });
  void a.finished.catch(() => {}).then(() => row.style.removeProperty('overflow'));
}

/** After a choice: the next professional still to choose, else the Change button of the row just folded. */
function focusAfter(id: string) {
  const next = document.querySelector<HTMLElement>('.proposal-row:not(.is-folded) .choices .pill');
  (next ?? rowEl(id)?.querySelector<HTMLElement>('.fold-change'))?.focus();
}

/**
 * A choice: the button says it at once (Hired, Kept to your rules, Set
 * aside), the request goes, and once the server records it the row folds to
 * one line. A refusal puts back what the server holds, with an error toast.
 */
async function choose(id: string, choice: ProposalChoice, row: HTMLElement, button: HTMLButtonElement) {
  const hadFocus = row.contains(document.activeElement);
  holding = true;
  pressed(row, button, choice);
  let out: { lines: string[] } | null = null;
  let failed: unknown = null;
  await Promise.all([api.choose(id, choice).then((o) => void (out = o), (err) => void (failed = err)), pause(BEAT_MS)]);
  if (failed !== null) {
    holding = false;
    renderNow();
    toast(message(failed), 'error');
    if (hadFocus) rowEl(id)?.querySelector<HTMLElement>('.choices .pill[aria-pressed="true"], .choices .pill, .fold-change')?.focus();
    return;
  }
  await fold(row);
  reopened.delete(id);
  holding = false;
  await loadStaff();
  renderNow();
  const folded = rowEl(id);
  if (folded && !still()) folded.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  // The reloaded proposal says what happens next; if it didn't reload, the server's own line still confirms the choice.
  const now = state.staff?.proposal;
  toast(now?.choices[id]?.choice === choice ? choiceToast(now, id) : say((out as { lines: string[] } | null)?.lines[0] ?? 'Recorded.'));
  if (hadFocus) focusAfter(id);
}

/** Pressing the choice already made, in a reopened row, keeps it: nothing is sent, and the row folds back. */
async function keep(p: Proposal, id: string, row: HTMLElement) {
  const hadFocus = row.contains(document.activeElement);
  holding = true;
  await fold(row);
  reopened.delete(id);
  holding = false;
  renderNow();
  toast(choiceToast(p, id, true));
  if (hadFocus) rowEl(id)?.querySelector<HTMLElement>('.fold-change')?.focus();
}

/** Change: a folded row opens again, with its choice pressed, to choose anew. */
function reopen(id: string) {
  const from = rowEl(id)?.getBoundingClientRect().height ?? 0;
  reopened.add(id);
  renderNow();
  const row = rowEl(id);
  settle(row, from, OPEN_MS);
  row?.querySelector<HTMLElement>('.choices .pill[aria-pressed="true"]')?.focus();
}

const evidence = (paths: string[]) => paths.map((e, i) => [i ? ', ' : '', h('span', { class: 'mono' }, e)]);

/** What a hire's stage is read from: its unit, its card's column, and what the Units section lists. */
const stageContext = (v: StaffView): StageContext => ({ units: v.hireUnits, board: state.board, listed: v.units.map((u) => u.ref) });

/** Where a hire stands, after its Hired: from its unit, else its card (shared/proposal.ts hireStage). */
function stageTag(stage: HireStage | null, onBoard: boolean): HTMLElement {
  return stage
    ? h('span', { class: 'hire-stage small', 'data-tone': stage.tone, 'data-stage': stage.stage }, stage.label)
    : h('span', { class: 'card-state small', 'data-card': onBoard ? 'board' : 'waiting' }, CARD_STATE[onBoard ? 'board' : 'waiting']);
}

/** The hires at a glance: how many, how many at work, and the one next step, never a dead end. */
function hiringLine(p: Proposal, v: StaffView): HTMLElement | null {
  const ready = v.units.filter((u) => u.state === 'ready').map((u) => u.ref);
  const s = hiringSummary(p, { ...stageContext(v), activation: v.activation.state, ready });
  if (!s) return null;
  const mono = (c: string) => h('span', { class: 'mono' }, say(c));
  return h(
    'p',
    { class: 'hire-summary small', 'data-tone': s.tone },
    h('strong', null, `${s.hired} hired · ${s.active} active`),
    ` · next: ${s.next}`,
    s.command ? (s.tone === 'you' ? [' (open it with ', mono(s.command), ')'] : [': it runs ', mono(s.command)]) : null,
    '.',
    s.also ? [' Open to you now: ', s.also.text, ' (open it with ', mono(s.also.command), ').'] : null,
  );
}

/** A decided professional on one line: its state, its card for a hire, who chose and when, and Change. */
function foldedRow(p: Proposal, x: ProposedProfessional, v: StaffView): HTMLElement {
  const s = rowSummary(p, x.id, localStamp)!;
  return h(
    'div',
    { class: 'role-row proposal-row is-folded', 'data-id': x.id, 'data-choice': s.choice },
    h(
      'div',
      { class: 'fold-line' },
      h(
        'div',
        { class: 'fold-main' },
        h('span', { class: 'unit-title' }, x.title),
        h('span', { class: 'choice-state', 'data-choice': s.choice }, h('span', { class: 'check', 'aria-hidden': 'true' }, '✓'), s.label),
        s.card ? stageTag(hireStage(p, x.id, stageContext(v)), s.card === 'board') : null,
      ),
      h('button', { type: 'button', class: 'pill pill-quiet fold-change', 'aria-expanded': 'false', 'aria-label': `Change your choice for ${x.title}`, onclick: () => (holding ? undefined : reopen(x.id)) }, 'Change'),
      h('span', { class: 'chosen-by small' }, `${s.when} · ${s.who}`),
    ),
  );
}

/** A professional with its reasons and the three choices: still to choose, or reopened with Change. */
function openRow(p: Proposal, x: ProposedProfessional): HTMLElement {
  const made = p.choices[x.id];
  const chosen = made?.choice;
  const row: HTMLElement = h(
    'div',
    { class: 'role-row proposal-row', 'data-id': x.id, 'data-choice': chosen ?? null, 'data-reopened': made ? 'true' : null },
    h('div', { class: 'unit-top' }, h('span', { class: 'unit-title' }, x.title), h('span', { class: 'muted small' }, FROM_LABEL(x))),
    h('div', { class: 'unit-why small' }, x.why),
    h('div', { class: 'muted small' }, 'Evidence: ', evidence(x.evidence)),
    x.covered ? h('div', { class: 'small hint' }, `Your rules already cover: ${x.covered}`) : null,
    x.paths?.length ? h('div', { class: 'muted small' }, 'Scope: ', evidence(x.paths)) : null,
    h(
      'div',
      { class: 'choices', role: 'group', 'aria-label': `Your choice for ${x.title}` },
      (Object.keys(CHOICE_LABEL) as ProposalChoice[]).map((c) => {
        const button: HTMLButtonElement = h(
          'button',
          {
            type: 'button',
            class: `pill pill-choice${chosen === c ? ' pill-chosen' : ''}`,
            'data-choice': c,
            'aria-pressed': chosen === c ? 'true' : 'false',
            title: chosen === c ? 'Keep this choice' : CHOICE_HINT[c],
            // One choice plays out at a time; a click meanwhile would be lost to its re-render.
            onclick: () => void (holding ? undefined : chosen === c ? keep(p, x.id, row) : choose(x.id, c, row, button)),
          },
          chosen === c ? [h('span', { class: 'check', 'aria-hidden': 'true' }, '✓'), CHOSEN_LABEL[c]] : CHOICE_LABEL[c],
        );
        return button;
      }),
      made ? h('span', { class: 'chosen-by small' }, `${localStamp(made.at)} · ${whoChose(made.by)}`) : null,
    ),
  );
  return row;
}

/**
 * What an agent made of `lore probe`: the kind of repository and every
 * discipline its work touches, each with its evidence and what the
 * repository's own rules already cover. Choosing isn't an owner-gated act,
 * since nothing becomes active, so any tab can choose. The professionals
 * still to choose come first, expanded; each one decided folds to a line.
 */
function proposal(p: Proposal, v: StaffView): HTMLElement {
  if (reopenedFor !== p.at) {
    reopened.clear();
    reopenedFor = p.at;
  }
  const hint = proposalHint(p, localStamp);
  return section(
    'Proposed staff',
    h('p', null, h('strong', null, p.kind.name), h('span', { class: 'muted small' }, ` · an agent's reading of the repository (${p.by}, ${localStamp(p.at)}): evidence, not fact`)),
    h('p', { class: 'muted small' }, 'Evidence: ', evidence(p.kind.evidence)),
    h('div', { class: 'unit-list' }, rowOrder(p).map((x) => (p.choices[x.id] && !reopened.has(x.id) ? foldedRow(p, x, v) : openRow(p, x)))),
    h(
      'p',
      { class: hint.tone === 'quiet' ? 'muted small' : `hint${hint.tone === 'todo' ? ' hint-amber' : ''}` },
      hint.text,
      hint.command ? h('span', { class: 'mono' }, say(hint.command)) : null,
      hint.after ?? null,
    ),
  );
}

function unitRow(u: StaffUnit): HTMLElement {
  const last = u.reviews.at(-1);
  return h(
    'button',
    { type: 'button', class: 'unit-row', onclick: () => openUnit(u.ref) },
    h('div', { class: 'unit-top' }, h('span', { class: 'mono unit-ref' }, u.ref), h('span', { class: 'unit-title' }, u.title ?? ''), stateTag(u.state)),
    h(
      'div',
      { class: 'unit-facts muted small' },
      `${u.kind} · ${u.fromCatalog ? "LORE's catalog, unchanged" : 'written or adapted here'} · ${u.short}`,
      last ? ` · reviewed by ${last.by}: ${last.verdict}` : '',
    ),
    u.why ? h('div', { class: 'unit-why small' }, u.why) : null,
  );
}

function units(v: StaffView): HTMLElement | null {
  if (!v.units.length) return null;
  const ready = v.units.filter((u) => u.state === 'ready');
  return section('Units', ready.length > 1 ? approveSeveral(ready) : null, h('div', { class: 'unit-list' }, v.units.map(unitRow)));
}

/**
 * Every unit ready for approval on one form (docs/plans/chat-and-probe.md,
 * part 5): each keeps its own typed id (D1), and one button approves the
 * ones filled in, one act each, as the unit page does.
 */
function approveSeveral(ready: StaffUnit[]): HTMLElement {
  const paired = state.owner.paired;
  const result = h('div', { class: 'act-result' });
  const key = (u: StaffUnit) => `approve:${u.ref}:${u.digest}`;
  const rows = ready.map((u) => {
    const input = h('input', {
      class: 'mono',
      value: typed.get(key(u)) ?? '',
      placeholder: `type ${u.id}`,
      autocomplete: 'off',
      spellcheck: 'false',
      disabled: !paired,
      'aria-label': `Type ${u.id} to approve ${u.ref}`,
      oninput: () => {
        typed.set(key(u), input.value);
        sync();
      },
    });
    return { u, input };
  });
  const filled = () => rows.filter(({ input }) => input.value.trim() !== '');
  const button = h('button', { type: 'submit', class: 'pill pill-primary', disabled: true }, 'Approve');
  const sync = () => {
    const chosen = filled();
    for (const { u, input } of rows) input.setAttribute('aria-invalid', String(input.value.trim() !== '' && input.value.trim() !== u.id));
    // A wrong id anywhere holds the button: it approves exactly what was typed, or nothing.
    button.disabled = !paired || !chosen.length || chosen.some(({ u, input }) => input.value.trim() !== u.id);
    button.textContent = chosen.length > 1 ? `Approve ${chosen.length}` : 'Approve';
  };
  sync();
  const submit = async () => {
    button.toggleAttribute('data-busy', true);
    const failed: string[] = [];
    let approved = 0;
    try {
      for (const { u, input } of filled()) {
        const out = await api.approve(u.ref, u.digest, input.value);
        if (out.ok) {
          approved++;
          typed.delete(key(u));
        } else failed.push(`${u.ref}:`, ...out.lines.map((l) => `  ${l}`));
      }
    } catch (err) {
      failed.push(message(err));
      await loadOwner();
    }
    if (approved) toast(`Approved ${approved === 1 ? 'one unit' : `${approved} units`}`);
    if (failed.length) mount(result, h('pre', { class: 'lines lines-error' }, say(failed.join('\n'))));
    button.removeAttribute('data-busy');
    // Each approval is its own act; what's left to approve renders from the new state.
    if (approved) await loadStaff();
  };
  return h(
    'form',
    {
      class: 'confirm approve approve-several',
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (!button.disabled) void submit();
      },
    },
    h('p', null, `${ready.length} units are ready for your approval. Open each to read what it asks of the agents, then type its id to approve it; leave one empty to decide later.`),
    rows.map(({ u, input }) =>
      h(
        'div',
        { class: 'approve-row' },
        h('span', { class: 'field-label' }, h('span', { class: 'mono' }, u.ref), ' ', h('span', { class: 'muted' }, `${u.short}${u.fromCatalog ? " · LORE's catalog, unchanged" : ''}`)),
        input,
        h('button', { type: 'button', class: 'pill', onclick: () => openUnit(u.ref) }, 'Open'),
      ),
    ),
    h('div', { class: 'editor-actions' }, button, paired ? null : h('span', { class: 'muted small' }, 'Or at your terminal:'), paired ? null : command('lore profile approve')),
    result,
  );
}

function roles(v: StaffView): HTMLElement | null {
  if (!v.lock) return null;
  return section(
    'Active staff',
    h('p', { class: 'muted small' }, `${v.lock.where} · activated ${localStamp(v.lock.activated)} · ${v.lock.hired.join(', ') || 'nothing hired'} · ${v.lock.short}`),
    v.roles.length
      ? h(
          'div',
          { class: 'role-list' },
          v.roles.map((r) =>
            h(
              'div',
              { class: 'role-row' },
              h('div', { class: 'unit-top' }, h('span', { class: 'mono' }, r.key), h('span', { class: 'muted' }, r.professional), r.flags.map((f) => h('span', { class: 'loosens' }, f))),
              h(
                'div',
                { class: 'muted small' },
                [r.scope.paths.length ? `paths ${r.scope.paths.join(', ')}` : '', r.scope.kinds.length ? `kinds ${r.scope.kinds.join(', ')}` : ''].filter(Boolean).join(' · ') || 'no scope',
              ),
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'No roles.'),
  );
}

function ledger(v: StaffView): HTMLElement | null {
  if (!v.ledger) return null;
  return section(
    'Ledger',
    h('p', { class: 'muted small' }, `${v.ledger.where} · ${v.ledger.entries} entr${v.ledger.entries === 1 ? 'y' : 'ies'} · ${v.ledger.intact ? 'history intact' : 'history changed'}`),
    v.acts.length ? h('ul', { class: 'plain small' }, v.acts.map((a) => h('li', null, a))) : h('p', { class: 'muted small' }, 'No owner acts in the last 14 days.'),
  );
}

// ── A unit's page ───────────────────────────────────────────────────

/** One unit, in full: what approving it means, its reviews, requirements and document. `current` says whether the drawer still shows it. */
export async function renderUnitPage(body: HTMLElement, ref: string, current: () => boolean) {
  mount(body, h('p', { class: 'muted' }, 'Loading…'));
  let d: StaffUnitDetail;
  try {
    d = await api.unit(ref);
  } catch (err) {
    if (current()) mount(body, h('div', { class: 'banner banner-error' }, message(err)));
    return;
  }
  if (!current()) return;
  const doc = h('div', { class: 'md' });
  if (d.doc) doc.innerHTML = renderMarkdown(d.doc);
  const list = (title: string, items: Child[]) => (items.length ? [h('h4', null, title), h('ul', { class: 'plain' }, items.map((i) => h('li', null, i)))] : null);
  mount(
    body,
    h(
      'div',
      { class: 'unit-page' },
      h('div', { class: 'jmeta' }, stateTag(d.state), h('span', { class: 'muted' }, `${d.kind} · ${d.title ?? ''}`)),
      h(
        'dl',
        { class: 'facts' },
        h('dt', null, 'digest'),
        h('dd', { class: 'mono' }, d.digest),
        h('dt', null, 'from'),
        h('dd', null, d.fromCatalog ? `LORE's catalog, unchanged (${d.where})` : `written or adapted here (${d.where})`),
        d.author ? [h('dt', null, 'drafted by'), h('dd', null, d.author)] : null,
        d.extends.length ? [h('dt', null, 'extends'), h('dd', { class: 'mono' }, d.extends.join(' → '))] : null,
        d.approved ? [h('dt', null, 'approved'), h('dd', null, localStamp(d.approved))] : null,
      ),
      approval(d, body, current),
      section(
        'Reviews',
        d.reviews.length
          ? h(
              'ul',
              { class: 'plain' },
              d.reviews.map((r) => h('li', null, h('span', { class: 'verdict', 'data-verdict': r.verdict }, r.verdict), ` ${r.by} · ${localStamp(r.at)}`, r.note ? ` · ${r.note}` : '')),
            )
          : h('p', { class: 'muted small' }, d.fromCatalog ? "None needed: it's LORE's catalog copy, unchanged." : 'None of these files yet.'),
        d.reviews.length > 1 ? h('p', { class: 'muted small' }, 'The latest review decides.') : null,
      ),
      d.compared ? section(`Against ${d.compared.with}, which the lock holds`, diffLines(d.compared.lines)) : null,
      d.issues.length
        ? h('div', { class: 'banner banner-error' }, h('ul', null, d.issues.map((i) => h('li', null, say(`${i.level}: ${i.message}${i.at ? ` (${i.at})` : ''}`)))))
        : null,
      d.description ? h('p', null, d.description) : null,
      d.limitations ? h('p', { class: 'hint hint-amber' }, `Limitations: ${d.limitations}`) : null,
      section(
        `Requirements (${d.requirements.length})`,
        d.requirements.map((q) =>
          h(
            'div',
            { class: 'req' },
            h('div', { class: 'diff-id' }, h('span', { class: 'mono' }, q.id), level(q.level), q.waivable ? h('span', { class: 'muted small' }, 'waivable') : null),
            h('p', null, q.text),
            h(
              'p',
              { class: 'muted small' },
              [q.check, q.basis, q.sources.length ? `sources: ${q.sources.join(', ')}` : '', q.args ? `args: ${Object.entries(q.args).map(([k, v]) => `${k} = ${v}`).join(', ')}` : '']
                .filter(Boolean)
                .join(' · '),
            ),
            q.conflicts.map((c) => h('p', { class: 'small hint-amber hint' }, `conflicts with ${c.with}: ${c.note}`)),
          ),
        ),
        d.inherited.length ? [h('h4', null, `Inherited (${d.inherited.length})`), h('ul', { class: 'plain small' }, d.inherited.map((q) => h('li', null, level(q.level), ' ', h('span', { class: 'mono' }, q.id), ` from ${q.from}`)))] : null,
      ),
      list('Deliverables', d.deliverables.map((x) => [h('span', { class: 'mono' }, x.id), ` · ${x.text}`])),
      list('Reviews of its work', d.workReviews.map((x) => [h('span', { class: 'mono' }, x.id), ` · by ${x.by === 'owner' ? 'the owner' : 'a peer'} · ${x.text}`])),
      d.capabilities.length ? h('p', { class: 'small' }, `Needs: ${d.capabilities.join(', ')}`) : null,
      list(
        'Staff',
        d.staff.map((s) => [h('span', { class: 'mono' }, s.role), ` · ${s.professional} · ${[s.paths.length ? `paths ${s.paths.join(', ')}` : '', s.kinds.length ? `kinds ${s.kinds.join(', ')}` : ''].filter(Boolean).join(' · ')}`]),
      ),
      list('Who reviews whom', d.reviewing.map((r) => `${r.by} reviews ${r.of}`)),
      list('Signals (evidence for discovery, never for enforcement)', d.signals),
      list('Requires', d.requires),
      list('Conflicts', d.conflicts.map((c) => `${c.with}: ${c.note}`)),
      list('Parameters', d.parameters.map((p) => [h('span', { class: 'mono' }, p.id), ` · ${p.bounds}${p.text ? ` · ${p.text}` : ''}`])),
      list(
        'Sources',
        d.sources.map((s) => [
          h('span', { class: 'mono' }, s.id),
          ' · ',
          s.url && /^https?:\/\//.test(s.url) ? h('a', { href: s.url, target: '_blank', rel: 'noreferrer' }, s.title) : s.title,
          [s.publisher, s.version, s.published && `published ${s.published}`, s.retrieved && `read ${s.retrieved}`, s.path].filter(Boolean).map((x) => ` · ${x}`).join(''),
        ]),
      ),
      d.doc ? section(d.docName, doc) : h('p', { class: 'muted' }, `No ${d.docName}.`),
    ),
  );
}

/** What approving this unit takes: the form in the paired tab, the command elsewhere, or why it waits. */
function approval(d: StaffUnitDetail, body: HTMLElement, current: () => boolean): Child {
  if (d.state === 'active') return h('p', { class: 'hint' }, 'Active: the lock holds it at this digest.');
  if (d.state === 'approved') return h('p', { class: 'hint' }, `Approved ${localStamp(d.approved)}. Activating puts it to work.`);
  if (!d.approvable) return d.why ? h('p', { class: 'hint hint-amber' }, say(d.why.replace(/^it /, 'It '))) : null;
  const paired = state.owner.paired;
  const result = h('div', { class: 'act-result' });
  const input = h('input', {
    class: 'mono',
    placeholder: `type ${d.id}`,
    autocomplete: 'off',
    spellcheck: 'false',
    disabled: !paired,
    'aria-label': `Type ${d.id} to approve it`,
    oninput: () => (button.disabled = input.value.trim() !== d.id),
  });
  const button = h('button', { type: 'submit', class: 'pill pill-primary', disabled: true }, 'Approve');
  const submit = async () => {
    button.toggleAttribute('data-busy', true);
    try {
      const out = await api.approve(d.ref, d.digest, input.value);
      if (out.ok) {
        toast(`Approved ${d.ref}`);
        await loadStaff();
        if (current()) await renderUnitPage(body, d.ref, current);
        return;
      }
      mount(result, h('pre', { class: 'lines lines-error' }, say(out.lines.join('\n'))));
    } catch (err) {
      mount(result, h('div', { class: 'banner banner-error' }, message(err)));
      await loadOwner();
    }
    button.removeAttribute('data-busy');
  };
  return h(
    'form',
    {
      class: 'confirm approve',
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (!button.disabled) void submit();
      },
    },
    h('p', null, `Ready for your approval${d.fromCatalog ? '' : ', after its review'}. Read what it asks of the agents below, then:`),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, `Approve ${d.ref} at ${d.short}? `, h('span', { class: 'muted' }, `Type "${d.id}" to approve it.`)), input),
    h('div', { class: 'editor-actions' }, button, paired ? null : h('span', { class: 'muted small' }, 'Or at your terminal:'), paired ? null : command(`lore profile approve ${d.ref}`)),
    result,
  );
}
