// A card's task, in its drawer (docs/plans/profile-system.md, slice 7): the
// roles the hired staff put on the work, each requirement with its status
// and evidence, and what keeps the task open. Read-only: only `lore task`
// changes a record, and the card moves to Done once its task closes.

import type { TaskStatus, TaskView } from '../shared/types.ts';
import { api } from './api.ts';
import { h, localStamp, mount } from './dom.ts';
import { say } from './state.ts';

const MARK: Record<TaskStatus, string> = { pending: '○', satisfied: '✓', failed: '✗', blocked: '⊘', 'n/a': '–', excepted: '≈' };

function task(t: TaskView): HTMLElement {
  const state = t.closed ? 'closed' : t.openMusts || t.blockers.length ? 'open' : 'ready';
  const musts = t.items.filter((i) => i.level === 'must').length;
  return h(
    'section',
    { class: 'task', 'data-state': state },
    h(
      'div',
      { class: 'task-head' },
      h('span', { class: 'status-tag', 'data-status': state === 'closed' ? 'concluded' : state === 'ready' ? 'concluded' : 'open' }, state === 'ready' ? 'ready to close' : state),
      h('span', { class: 'mono' }, `task ${t.id}`),
      h('span', { class: 'muted small' }, `${t.closed ? musts : musts - t.openMusts}/${musts} musts settled · opened ${localStamp(t.opened)} by ${t.by}${t.branch ? ` on ${t.branch}` : ''}`),
    ),
    t.problems.length
      ? h('div', { class: 'banner banner-error' }, "This record doesn't add up, so it was edited by hand:", h('ul', null, t.problems.map((p) => h('li', null, p))))
      : null,
    h(
      'div',
      { class: 'task-roles' },
      t.roles.length
        ? t.roles.map((r) => h('span', { class: 'chip', title: r.why }, h('span', { class: 'mono' }, r.label), ` · ${r.professional}`))
        : h('span', { class: 'muted small' }, 'No role applies: core rules alone.'),
    ),
    t.roles.flatMap((r) => r.blocked.map((b) => h('p', { class: 'hint hint-amber small' }, say(`${r.label} is blocked: ${b}`)))),
    t.closed
      ? h('p', { class: 'hint small' }, `Closed ${localStamp(t.closed.at)} by ${t.closed.by}.`)
      : t.blockers.length
        ? h('div', { class: 'hint hint-amber small' }, 'Also keeps it open:', h('ul', { class: 'plain' }, t.blockers.map((o) => h('li', null, say(o)))))
        : t.openMusts
          ? null
          : h('p', { class: 'hint small' }, say('Nothing keeps it open: whoever works on it closes it (`lore task close`), and the card can then move to Done.')),
    h(
      'div',
      { class: 'task-items' },
      t.items.map((i) =>
        h(
          'div',
          { class: 'task-item', 'data-status': i.status },
          h('span', { class: 'task-mark', title: i.status, 'aria-label': i.status }, MARK[i.status]),
          h(
            'div',
            null,
            h(
              'div',
              { class: 'diff-id' },
              h('span', { class: 'mono' }, i.id),
              h('span', { class: 'level', 'data-level': i.level }, i.level),
              h('span', { class: 'muted small' }, `${i.sort === 'requirement' ? i.check : i.sort} · ${i.status}${i.by ? ` (${i.by}${i.at ? `, ${i.at.slice(0, 10)}` : ''})` : ''}`),
            ),
            h('p', null, i.text),
            i.evidence ? h('p', { class: 'small muted' }, `evidence: ${i.evidence}`) : null,
            i.reason ? h('p', { class: 'small muted' }, `${i.status === 'n/a' ? 'why' : 'reason'}: ${i.reason}`) : null,
          ),
        ),
      ),
    ),
    t.conflicts.length
      ? h('ul', { class: 'plain small' }, t.conflicts.map((c) => h('li', null, `conflict #${c.n}: ${c.between.join(' ~ ')}: ${c.note}${c.settled ? ' · decided' : ' · waits for the owner'}`)))
      : null,
    h('p', { class: 'muted small mono task-claim' }, say(t.claim)),
  );
}

/**
 * The tasks linked to a card, filled in once they load; empty (and hidden)
 * when there are none. `refresh` reloads it, when a record changes.
 */
export function taskSection(cardId: string): { el: HTMLElement; refresh(): Promise<void> } {
  const el = h('div', { class: 'card-tasks' });
  const refresh = async () => {
    let tasks: TaskView[];
    try {
      tasks = await api.tasks(cardId);
    } catch (err) {
      mount(el, h('div', { class: 'banner banner-error' }, `Tasks: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    mount(el, tasks.length ? [h('h3', { class: 'card-tasks-head' }, tasks.length === 1 ? 'Task' : `Tasks (${tasks.length})`), tasks.map(task)] : null);
  };
  void refresh();
  return { el, refresh };
}
