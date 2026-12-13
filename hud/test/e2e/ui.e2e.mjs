// End-to-end check of the built HUD in a headless Chromium browser: it acts
// like a user and checks the board file on disk after each action.
//
//   npm run test:e2e        (builds first)
//
// Finds Chrome, Edge or Chromium on its own; set CHROME_PATH to choose one.
// Exits 0 when every check passes and the page logged no errors.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = setTimeout(() => {
  console.error('ui.e2e: timed out');
  process.exit(2);
}, 120_000);

function findBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const local = process.env.LOCALAPPDATA ?? '';
  const files = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(local, 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  const file = files.find((f) => existsSync(f));
  if (file) return file;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    if (spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0) return name;
  }
  return null;
}

const browser = findBrowser();
if (!browser) {
  console.error('ui.e2e: no Chrome, Edge or Chromium found; set CHROME_PATH');
  process.exit(1);
}
const built = path.join(root, 'hud/dist/server/main.js');
if (!existsSync(built)) {
  console.error('ui.e2e: build the HUD first (npm run build)');
  process.exit(1);
}
const { startHud } = await import(pathToFileURL(built).href);

const demo = await mkdtemp(path.join(tmpdir(), 'lore-e2e-demo-'));
await cp(path.join(root, 'hud/fixtures/demo'), demo, { recursive: true });
// On Windows, cp keeps each file's modified time, so the journals would age
// with this checkout. Start them all fresh.
const now = new Date();
for (const f of await readdir(path.join(demo, '.research'))) await utimes(path.join(demo, '.research', f), now, now);
// One journal untouched for a month, so the stale views have something in them.
const aged = new Date(Date.now() - 30 * 86_400_000);
await utimes(path.join(demo, '.research/2026-09-20-cache-eviction.md'), aged, aged);
const boardFile = path.join(demo, '.lore', 'board.json');
const disk = async () => JSON.parse(await readFile(boardFile, 'utf8'));
// A per-project install, as `lore init` leaves one: only its launcher runs, so every command the page shows goes through it.
await writeFile(path.join(demo, '.lore', 'lore.mjs'), '// the launcher lore init writes\n');
const CLI = 'node .lore/lore.mjs';
const profile = await mkdtemp(path.join(tmpdir(), 'lore-e2e-profile-'));
const hud = await startHud({ repo: demo, port: 0, version: 'e2e' });
/** The owner HUD the last part starts, and its repository. */
let ownerHud = null;
const ownerDemo = await mkdtemp(path.join(tmpdir(), 'lore-e2e-owner-'));

const chrome = spawn(
  browser,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    // CI runners (Ubuntu 24.04) block the sandbox's user namespaces; the page under test is our own.
    ...(process.env.CI ? ['--no-sandbox'] : []),
    'about:blank',
  ],
  { stdio: 'ignore' },
);
let debugPort = null;
for (let i = 0; i < 100 && !debugPort; i++) {
  await wait(100);
  debugPort = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').then((t) => t.split('\n')[0].trim()).catch(() => null);
}
let target = null;
for (let i = 0; i < 50 && !target; i++) {
  target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json()).catch(() => null);
  if (!target) await wait(100);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));

let seq = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((x) => x.value ?? x.description).join(' '));
});
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
async function until(expression, label) {
  for (let i = 0; i < 50; i++) {
    if (await js(expression)) return true;
    await wait(100);
  }
  throw new Error(`never true: ${label}`);
}
const VK = { ArrowRight: 39, Enter: 13, Escape: 27 };
async function key(k, modifiers = 0) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, modifiers, windowsVirtualKeyCode: VK[k] });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, modifiers, windowsVirtualKeyCode: VK[k] });
}
const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${hud.url}/` });
  await until(`!!document.querySelector('.card') && !!document.querySelector('.inbox-row')`, 'page loaded');

  // Inbox → Make card lands in the active column with the journal linked.
  await js(`[...document.querySelectorAll('.inbox-row')].find((r) => r.textContent.includes('Export file format')).querySelector('.pill-primary').click()`);
  await until(`![...document.querySelectorAll('.inbox-row')].some((r) => r.textContent.includes('Export file format'))`, 'inbox row gone');
  let b = await disk();
  let made = b.cards.find((c) => c.links?.journals?.includes('2026-10-16-export-format.md'));
  check('Inbox → Make card', made?.column === 'doing' && made?.title === 'Export file format', JSON.stringify(made && { column: made.column, title: made.title }));

  // New card through the editor (Ctrl+Enter submits); areas take the board's spelling.
  await js(`[...document.querySelectorAll('button')].find((x) => x.textContent === 'New card').click()`);
  await until(`document.querySelector('.drawer.open input[name=title]') === document.activeElement`, 'editor open');
  await send('Input.insertText', { text: 'Typed in the editor' });
  await js(`(() => { document.querySelector('.drawer input[name=area]').value = 'API Ui'; return true; })()`);
  await key('Enter', 2 /* ctrl */);
  await until(`!document.querySelector('.drawer.open')`, 'editor closed');
  b = await disk();
  made = b.cards.find((c) => c.title === 'Typed in the editor');
  check('New card via the editor', made?.column === 'next' && JSON.stringify(made.area) === '["api","ui"]', JSON.stringify(made && { column: made.column, area: made.area }));

  // Alt+ArrowRight moves a focused card one column right.
  await js(`document.querySelector('.card[data-id="csv-import"]').focus()`);
  await key('ArrowRight', 1 /* alt */);
  await until(`fetch('/api/board').then((r) => r.json()).then((x) => x.cards.find((c) => c.id === 'csv-import').column === 'next')`, 'moved');
  check('Alt+→ moves a card', (await disk()).cards.find((c) => c.id === 'csv-import').column === 'next');

  // Clearing a field in the editor sticks (null clears).
  await js(`document.querySelector('.card[data-id="rate-limits"]').click()`);
  await until(`!!document.querySelector('.drawer.open textarea[name=notes]')`, 'editor open');
  await js(`(() => { document.querySelector('.drawer textarea[name=notes]').value = ''; document.querySelector('.drawer form').requestSubmit(); return true; })()`);
  await until(`!document.querySelector('.drawer.open')`, 'saved');
  check('An emptied field is cleared', (await disk()).cards.find((c) => c.id === 'rate-limits').notes === undefined);

  // An outside edit (an agent writing the file) shows up live, and keyboard
  // focus stays on the card it was on, though every card is rebuilt.
  await js(`document.querySelector('.card[data-id="csv-import"]').focus()`);
  b = await disk();
  b.cards.push({ id: 'from-agent', title: 'Written by an agent', column: 'blocked' });
  await writeFile(boardFile, JSON.stringify(b, null, 2));
  check('An outside edit appears live', await until(`!!document.querySelector('.card[data-id="from-agent"]')`, 'live push').catch(() => false));
  const focusAfter = await js(`({ id: document.activeElement?.dataset?.id ?? null, connected: document.activeElement?.isConnected })`);
  check('Keyboard focus survives a live update', focusAfter.id === 'csv-import' && focusAfter.connected, JSON.stringify(focusAfter));

  // Area lens from a chip click; Esc clears it.
  await js(`document.querySelector('.card[data-id="search-index"] .area').click()`);
  const dimmed = await js(`document.querySelectorAll('.card.is-dim').length`);
  await key('Escape');
  const cleared = await js(`document.querySelectorAll('.card.is-dim').length === 0 && !location.search.includes('area=')`);
  check('The area lens dims, Esc clears', dimmed > 0 && cleared, `${dimmed} dimmed`);

  // Journals live in the drawer: the nav link opens it, and closes it again.
  const navJournals = `document.querySelector('.nav-link[data-panel=journals]')`;
  await js(`${navJournals}.click()`);
  await until(`!!document.querySelector('.drawer.open .jrow')`, 'journals drawer');
  const opened = await js(`({ expanded: ${navJournals}.getAttribute('aria-expanded'), url: location.search })`);
  await js(`${navJournals}.click()`);
  const closed = await js(`!document.querySelector('.drawer.open') && !location.search.includes('panel=')`);
  check('The Journals link toggles its drawer', opened.expanded === 'true' && opened.url.includes('panel=journals') && closed, JSON.stringify(opened));

  // A count opens the drawer on its tab.
  await js(`[...document.querySelectorAll('.stat-btn')].find((b) => b.textContent.includes('stale')).click()`);
  await until(`!!document.querySelector('.drawer.open .jrow')`, 'stale journals');
  const stale = await js(`({ tab: document.querySelector('.drawer .filter[aria-selected=true]').textContent, rows: document.querySelectorAll('.drawer .jrow').length, url: location.search })`);
  check('The stale count opens Journals on Stale', stale.tab.startsWith('Stale') && stale.rows === 1 && stale.url.includes('jf=stale'), JSON.stringify(stale));


  // Policy lens from a journal chip, inside the drawer.
  await js(`[...document.querySelectorAll('.drawer .filter')].find((b) => b.textContent.startsWith('All')).click()`);
  await js(`document.querySelector('.drawer .jrow .chip-policy').click()`);
  const lens = await js(`({ match: document.querySelectorAll('.drawer .jrow.is-match').length, url: location.search })`);
  check('A policy chip filters the journals', lens.match > 0 && lens.url.includes('policy='), JSON.stringify(lens));
  await js(`document.querySelector('.drawer .filter-clear').click()`);

  // Reader opened from the list; back returns to the list with its tab kept.
  await js(`document.querySelector('.drawer .jrow').click()`);
  await until(`!!document.querySelector('.drawer .md')`, 'reader');
  const backLabel = await js(`document.querySelector('.drawer-back')?.textContent`);
  await js(`document.querySelector('.drawer-back').click()`);
  const backAt = await js(`({ rows: document.querySelectorAll('.drawer .jrow').length, tab: document.querySelector('.drawer .filter[aria-selected=true]').textContent })`);
  check('Back from a journal returns to the list', backLabel === '← Journals' && backAt.rows === 5 && backAt.tab.startsWith('All'), JSON.stringify({ backLabel, ...backAt }));

  // Push narrows the page beside the drawer; overlay leaves it; the choice survives a reload.
  const margin = `parseFloat(getComputedStyle(document.querySelector('main')).marginRight)`;
  await js(`[...document.querySelectorAll('.seg')].find((b) => b.textContent === 'Push').click()`);
  await wait(350);
  const pushed = await js(margin);
  await js(`[...document.querySelectorAll('.seg')].find((b) => b.textContent === 'Overlay').click()`);
  await wait(350);
  const overlaid = await js(margin);
  await send('Page.reload');
  await until(`!!document.querySelector('.drawer.open .jrow')`, 'panel reopened after reload');
  const remembered = await js(`document.querySelector('.seg[aria-pressed=true]').textContent`);
  check('Push and overlay, remembered across a reload', pushed > 400 && overlaid === 0 && remembered === 'Overlay', JSON.stringify({ pushed, overlaid, remembered }));

  // Saving a card opened over a panel returns to the panel.
  await js(`document.querySelector('.card[data-id="webhook-retries"]').click()`);
  await until(`!!document.querySelector('.drawer.open form.editor')`, 'editor over panel');
  await js(`document.querySelector('.drawer form').requestSubmit()`);
  await until(`!!document.querySelector('.drawer.open .jrow')`, 'back to journals');
  check('Saving a card returns to the open panel', true);
  await js(`document.querySelector('.drawer [aria-label=Close]').click()`);

  // A strip opens with an eased height, not a jump: sample its details frame by frame.
  // (Looked up each frame: a live update may rebuild the card meanwhile.)
  const heights = await js(`new Promise((resolve) => {
    const strip = () => document.querySelector('.card.is-strip[data-id="retry-writes"]');
    const seen = [];
    const t0 = performance.now();
    strip().focus();
    (function frame() {
      seen.push(Math.round(strip().querySelector('.card-more').getBoundingClientRect().height));
      if (performance.now() - t0 < 900) requestAnimationFrame(frame);
      else resolve(seen);
    })();
  })`);
  const final = heights[heights.length - 1];
  const between = heights.filter((h) => h > 0 && h < final).length;
  check('A strip eases open (no jump)', heights[0] === 0 && final > 20 && between >= 3, `0 → ${final}px with ${between} in-between frames`);
  await js(`document.activeElement.blur()`);
  await wait(800);

  // Hover intent: a pointer just landing does nothing; resting opens it; a brief
  // slip off and back keeps it open; leaving closes it.
  const strip = `document.querySelector('.card.is-strip[data-id="ci-on-prs"]')`;
  const center = await js(`(() => { const r = ${strip}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 10 }; })()`);
  const moreHeight = `Math.round(${strip}.querySelector('.card-more').getBoundingClientRect().height)`;
  const pointer = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await pointer(center.x, center.y);
  await wait(200);
  const landing = await js(moreHeight);
  await wait(1000);
  const rested = await js(moreHeight);
  await pointer(5, 5);
  await wait(80);
  await pointer(center.x, center.y);
  await wait(600);
  const afterSlip = await js(moreHeight);
  await pointer(5, 5);
  await wait(900);
  const left = await js(moreHeight);
  check(
    'Hover opens on intent, forgives a slip, closes on leaving',
    landing === 0 && rested > 15 && afterSlip === rested && left === 0,
    JSON.stringify({ landing, rested, afterSlip, left }),
  );

  // Intake and done columns start stacked; a column's toggle deals it out, and that sticks.
  const stackState = `({ backlog: !!document.querySelector('.col-body[data-column=backlog].is-stacked'), next: !!document.querySelector('.col-body[data-column=next].is-stacked'), done: !!document.querySelector('.col-body[data-column=done].is-stacked') })`;
  const before = await js(stackState);
  await js(`document.querySelector('.col-body[data-column=backlog]').closest('.col').querySelector('.stack-toggle').click()`);
  await send('Page.reload');
  await until(`!!document.querySelector('.card')`, 'reloaded');
  await until(`!document.querySelector('.col-body[data-column=backlog].is-stacked')`, 'backlog dealt out').catch(() => {});
  const after = await js(stackState);
  check('Stacked columns: intake and done by default; a toggle sticks', before.backlog && !before.next && before.done && !after.backlog && after.done, JSON.stringify({ before, after }));

  // Staff: this HUD started in the background, so it shows the hires and acts for no one.
  await js(`document.querySelector('.nav-link[data-panel=staff]').click()`);
  await until(`!!document.querySelector('.drawer.open .staff-sec')`, 'staff drawer');
  const staff = await js(`({ text: document.querySelector('.drawer-body').textContent, owner: [...document.querySelectorAll('.drawer .cmd')].map((c) => c.textContent), forms: document.querySelectorAll('.drawer .confirm').length })`);
  check('Staff, from a background HUD: what is hired, and the owner HUD to act, opened the way this install runs LORE', /Nothing is hired/.test(staff.text) && staff.owner.includes(`${CLI} hud --owner`) && !/(^|[\s`(])lore (hud|probe|profile|check|task)\b/.test(staff.text) && staff.forms === 0, JSON.stringify(staff.owner));

  // Proposed staff, applied once by an agent: QA hired then; the Game UI designer and a docs writer still to choose.
  const at = new Date().toISOString();
  const probeFile = path.join(demo, '.lore', 'probe', 'e2e.json');
  const intake = (b) => b.columns.find((c) => c.role === 'intake').id;
  const profileCard = ((b) => b.cards.find((c) => c.column === intake(b)).id)(await disk());
  await mkdir(path.dirname(probeFile), { recursive: true });
  await writeFile(
    probeFile,
    JSON.stringify({
      schema: 1,
      at,
      by: 'claude-e2e',
      kind: { name: 'A demo service', evidence: ['lore/'] },
      professionals: [
        { id: 'qa', title: 'QA', from: 'catalog', ref: 'qa@1.0.0', why: 'It has tests.', evidence: ['lore/'] },
        { id: 'game-ui', title: 'Game UI designer', from: 'write', why: 'Menus and the HUD.', evidence: ['lore/'] },
        { id: 'docs', title: 'Docs writer', from: 'write', why: 'It has a README.', evidence: ['lore/'] },
      ],
      choices: { qa: { choice: 'hire', by: 'claude-e2e', at } },
      applied: { at, by: 'claude-e2e', cards: { ':profile': profileCard }, hired: ['qa'] },
    }),
  );
  await send('Page.reload');
  await until(`!!document.querySelector('.card')`, 'reloaded for the proposal');
  await js(`document.querySelector('.drawer.open .staff-sec') || document.querySelector('.nav-link[data-panel=staff]').click()`);
  await until(`!!document.querySelector('.drawer.open .proposal-row[data-id=game-ui]')`, 'proposal rendered');
  const toasts = `[...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent)`;
  const row = (id) => `document.querySelector('.proposal-row[data-id=${id}]')`;
  const hiredList = `[...document.querySelectorAll('.hired-list li')].map((li) => li.textContent)`;
  const first = await js(`(() => {
    const qa = ${row('qa')};
    return { order: [...document.querySelectorAll('.proposal-row')].map((r) => r.dataset.id + (r.classList.contains('is-folded') ? ':folded' : ':open')),
      state: qa.querySelector('.choice-state')?.textContent, card: qa.querySelector('.hire-stage')?.textContent, by: qa.querySelector('.chosen-by')?.textContent,
      summary: document.querySelector('.hire-summary')?.textContent,
      change: !!qa.querySelector('.fold-change'), pills: qa.querySelectorAll('.choices .pill').length, hired: ${hiredList},
      height: Math.round(${row('game-ui')}.querySelector('.choices .pill').getBoundingClientRect().height) };
  })()`);
  check(
    'Proposed staff: the one still to choose is open at the top; the decided one is a line (Hired, where it stands, who) with Change; "Hired" names it; the summary says the next step',
    first.order.join() === 'game-ui:open,docs:open,qa:folded' && first.state === '✓Hired' && first.card === "card on the board · waiting for an agent to draft this repository's profile" && /recorded by claude-e2e/.test(first.by ?? '') &&
      first.change && first.pills === 0 && first.hired.join() === "✓QAcard on the board · waiting for an agent to draft this repository's profile" && first.height >= 44 &&
      first.summary === "1 hired · 0 active · next: an agent drafts this repository's profile (ask your agent).",
    JSON.stringify(first),
  );
  // Change opens it with its choice pressed and focused; pressing that choice again keeps it and folds it back.
  await js(`${row('qa')}.querySelector('.fold-change').click()`);
  await until(`!${row('qa')}.classList.contains('is-folded')`, 'QA reopened');
  const reopened = await js(`(() => { const b = ${row('qa')}.querySelector('.pill[aria-pressed=true]'); return { text: b?.textContent, focused: document.activeElement === b, others: [...${row('qa')}.querySelectorAll('.pill[aria-pressed=false]')].map((x) => x.textContent) }; })()`);
  check('Proposed staff: Change reopens the row, its choice pressed ("Hired") and focused', reopened.text === '✓Hired' && reopened.focused && reopened.others.join() === 'Keep to my rules,Not now', JSON.stringify(reopened));
  await js(`${row('qa')}.querySelector('.pill[aria-pressed=true]').click()`);
  await until(`${row('qa')}?.classList.contains('is-folded')`, 'QA folded back');
  await until(`${toasts}.some((t) => t.startsWith('QA: still hired'))`, 'kept toast');
  const kept = await js(`({ toast: ${toasts}.find((t) => t.startsWith('QA: still')), focus: document.activeElement?.classList.contains('fold-change') && document.activeElement.closest('.proposal-row')?.dataset.id })`);
  check('Proposed staff: pressing the choice again keeps it, folds the row, and focuses its Change', kept.toast === 'QA: still hired (recorded by claude-e2e). Its card is on the board. 2 still to choose.' && kept.focus === 'qa', JSON.stringify(kept));
  // Hire: the button says Hired at once; once recorded, the row folds, waiting for its card, and focus goes to the next one still to choose.
  const flipped = await js(`(() => { const b = [...${row('game-ui')}.querySelectorAll('.pill')].find((x) => x.textContent === 'Hire'); b.focus(); b.click(); return { text: b.textContent, pressed: b.getAttribute('aria-pressed') }; })()`);
  await until(`${row('game-ui')}?.classList.contains('is-folded')`, 'Game UI designer folded');
  await until(`${toasts}.some((t) => t.startsWith('Game UI designer: hired.'))`, 'choice toast');
  const focused = `({ row: document.activeElement?.closest('.proposal-row')?.dataset.id, text: document.activeElement?.textContent })`;
  const chose = await js(`({ toast: ${toasts}.find((t) => t.startsWith('Game UI designer')), state: ${row('game-ui')}.querySelector('.choice-state')?.textContent, card: ${row('game-ui')}.querySelector('.hire-stage')?.textContent,
    by: ${row('game-ui')}.querySelector('.chosen-by')?.textContent, hired: ${hiredList}, focus: ${focused} })`);
  const recorded = JSON.parse(await readFile(probeFile, 'utf8')).choices['game-ui'];
  check(
    'Proposed staff: Hire turns into "Hired" on the spot, then the row folds (waiting for its card), "Hired" lists it, and focus moves to the next one to choose',
    flipped.text === '✓Hired' && flipped.pressed === 'true' &&
      chose.state === '✓Hired' && chose.card === 'waiting for its card' && /in the HUD/.test(chose.by ?? '') &&
      chose.toast === 'Game UI designer: hired. An agent adds its card when you ask it to apply the choices. 1 still to choose.' &&
      chose.hired.join() === "✓QAcard on the board · waiting for an agent to draft this repository's profile,✓Game UI designerwaiting for its card" && chose.focus.row === 'docs' && chose.focus.text === 'Hire' &&
      recorded?.choice === 'hire' && recorded?.by === 'hud',
    JSON.stringify({ flipped, ...chose, recorded }),
  );
  // Not now on the last one: "Set aside", folded, focus on its Change; the amber hint names the hire without a card.
  const flipLast = await js(`(() => { const b = [...${row('docs')}.querySelectorAll('.pill')].find((x) => x.textContent === 'Not now'); b.focus(); b.click(); return b.textContent; })()`);
  await until(`${row('docs')}?.classList.contains('is-folded')`, 'docs folded');
  await until(`${toasts}.some((t) => t.startsWith('Docs writer: set aside.'))`, 'set-aside toast');
  const last = await js(`({ toast: ${toasts}.find((t) => t.startsWith('Docs writer')), state: ${row('docs')}.querySelector('.choice-state')?.textContent, card: !!${row('docs')}.querySelector('.hire-stage, .card-state'),
    hint: ${row('docs')}.closest('.staff-sec').querySelector('p.hint-amber')?.textContent, summary: document.querySelector('.hire-summary')?.textContent, open: document.querySelectorAll('.proposal-row:not(.is-folded)').length, focus: ${focused} })`);
  check(
    'Proposed staff: the last choice folds too ("Set aside"), focus goes to its Change, and the amber hint asks for an apply',
    flipLast === '✓Set aside' && last.state === '✓Set aside' && !last.card && last.open === 0 &&
      last.toast === 'Docs writer: set aside. Nothing is hired for it, and a later probe can offer it again.' &&
      last.hint === `1 hire isn't on the board yet: Game UI designer. Ask your agent to apply it: it runs ${CLI} probe apply, which adds only the missing card.` &&
      last.summary === `2 hired · 0 active · next: ask your agent to apply the choices (1 hire without a card): it runs ${CLI} probe apply.` &&
      last.focus.row === 'docs' && last.focus.text === 'Change',
    JSON.stringify({ flipLast, ...last }),
  );
  // A choice the server refuses: the button's new words go back, with an error toast; nothing folds as the refused choice.
  await js(`window.realFetch = window.fetch; window.fetch = (u, o) => String(u).includes('/probe/choose') ? Promise.resolve(new Response(JSON.stringify({ error: 'refused in the test' }), { status: 409, headers: { 'Content-Type': 'application/json' } })) : window.realFetch(u, o)`);
  await js(`${row('game-ui')}.querySelector('.fold-change').click()`);
  await until(`!${row('game-ui')}.classList.contains('is-folded')`, 'Game UI designer reopened');
  const flip2 = await js(`(() => { const b = [...${row('game-ui')}.querySelectorAll('.pill')].find((x) => x.textContent === 'Not now'); b.click(); return b.textContent; })()`);
  await until(`${toasts}.includes('refused in the test')`, 'refusal toast');
  const refused = await js(`({ open: !${row('game-ui')}.classList.contains('is-folded'), pressed: ${row('game-ui')}.querySelector('.pill[aria-pressed=true]')?.textContent, setAside: ${row('game-ui')}.textContent.includes('Set aside'), error: !!document.querySelector('#toasts .toast-error') })`);
  await js(`window.fetch = window.realFetch`);
  const still = JSON.parse(await readFile(probeFile, 'utf8')).choices['game-ui'];
  check(
    'Proposed staff: a refused choice goes back to what the server holds, with an error toast',
    flip2 === '✓Set aside' && refused.open && refused.pressed === '✓Hired' && !refused.setAside && refused.error && still?.choice === 'hire',
    JSON.stringify({ flip2, ...refused, still }),
  );

  // A pairing link is taken out of the address at once, and a refused one says why.
  await send('Page.navigate', { url: `${hud.url}/?pair=not-a-pass` });
  await until(`!!document.querySelector('.drawer.open .banner-error')`, 'pairing refused');
  const pairing = await js(`({ url: location.search, says: document.querySelector('.drawer .banner-error').textContent })`);
  check('A pairing link leaves the address; a background HUD refuses it, naming the owner HUD the way this install runs LORE', !pairing.url.includes('pair=') && pairing.says.includes(`${CLI} hud --owner`), JSON.stringify(pairing));

  // The owner HUD: Hire, then Approve, then Activate, each one click on the hire's row; nothing to type.
  // project.json hires LORE's game profile; the proposal offers two of its professionals, neither chosen yet.
  await cp(path.join(root, 'hud/fixtures/demo'), ownerDemo, { recursive: true });
  await mkdir(path.join(ownerDemo, 'lore', 'profiles'), { recursive: true });
  await writeFile(path.join(ownerDemo, 'lore', 'profiles', 'project.json'), `${JSON.stringify({ schema: 1, profiles: ['game@1.0.0'] }, null, 2)}\n`);
  await mkdir(path.join(ownerDemo, '.lore', 'probe'), { recursive: true });
  await writeFile(
    path.join(ownerDemo, '.lore', 'probe', 'owner.json'),
    JSON.stringify({
      schema: 1,
      at: new Date().toISOString(),
      by: 'claude-e2e',
      kind: { name: 'A game', evidence: ['lore/'] },
      professionals: [
        { id: 'level', title: 'Level designer', from: 'catalog', ref: 'designer/level@1.0.0', why: 'Levels are the content.', evidence: ['lore/'] },
        { id: 'playtest', title: 'Playtest QA', from: 'catalog', ref: 'qa/playtest@1.0.0', why: 'It ships builds to players.', evidence: ['lore/'] },
      ],
      choices: {},
    }),
  );
  const { createOwnerDesk } = await import(pathToFileURL(built).href);
  const desk = createOwnerDesk();
  ownerHud = await startHud({ repo: ownerDemo, port: 0, version: 'e2e', owner: desk });
  await send('Page.navigate', { url: `${ownerHud.url}/?panel=staff&pair=${desk.mint()}` });
  await until(`!!document.querySelector('.drawer.open .proposal-row[data-id=playtest] .choices')`, 'owner HUD proposal');
  await until(`!document.querySelector('.drawer .banner-error') && [...document.querySelectorAll('.drawer .pill')].some((b) => b.textContent.startsWith('Approve all'))`, 'paired');
  const actsOf = (id) => `(() => { const r = document.querySelector('.proposal-row[data-id=${id}]'); return r && { folded: r.classList.contains('is-folded'), stage: r.querySelector('.hire-stage')?.textContent, buttons: [...r.querySelectorAll('.row-acts button')].map((b) => (b.disabled ? '(' : '') + b.textContent + (b.disabled ? ')' : '')), why: [...r.querySelectorAll('.row-acts .act-why')].map((w) => w.textContent) }; })()`;
  const typedFields = `document.querySelectorAll('.drawer input[placeholder^="type "], .drawer .confirm input').length`;
  const clickRow = (id, act) => js(`document.querySelector('.proposal-row[data-id=${id}] [data-act=${act}]').click()`);
  const hireIt = async (id) => {
    await js(`[...document.querySelector('.proposal-row[data-id=${id}]').querySelectorAll('.choices .pill')].find((b) => b.textContent === 'Hire').click()`);
    await until(`document.querySelector('.proposal-row[data-id=${id}]')?.classList.contains('is-folded') && !!document.querySelector('.proposal-row[data-id=${id}] .row-acts')`, `${id} hired`);
  };
  await hireIt('level');
  const hiredLevel = await js(actsOf('level'));
  check(
    'Owner HUD: once hired, the row offers Approve for every unit it needs (the profile, itself, its base); Activate is greyed with its reason',
    hiredLevel.folded && hiredLevel.stage === 'ready for your approval' && hiredLevel.buttons.join() === 'Approve 3 units,(Activate)' && hiredLevel.why.join() === 'approve first' && (await js(typedFields)) === 0,
    JSON.stringify(hiredLevel),
  );
  await clickRow('level', 'approve');
  await until(`(${actsOf('level')})?.buttons[0] === '(✓Approved)'`, 'level approved');
  const approvedLevel = await js(actsOf('level'));
  const ledgerFile = path.join(ownerDemo, 'lore', 'profiles', 'ledger.jsonl');
  const approvals = () => readFile(ledgerFile, 'utf8').then((t) => t.trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'approve').map((e) => `${e.ref}:${e.via}`));
  check(
    'Owner HUD: one click approves the three, as the owner, in the HUD; Activate waits for the units another hire needs, and says which',
    (await approvals()).sort().join() === 'designer/level@1.0.0:hud,designer@1.0.0:hud,game@1.0.0:hud' &&
      approvedLevel.why.join() === '2 more units wait for your approval (qa/playtest@1.0.0, qa@1.0.0)',
    JSON.stringify({ approvedLevel, approvals: await approvals() }),
  );
  await hireIt('playtest');
  const hiredPlaytest = await js(actsOf('playtest'));
  await clickRow('playtest', 'approve');
  await until(`(${actsOf('playtest')})?.buttons.join() === '(✓Approved),Activate'`, 'playtest approved, activate ready');
  const ready = { level: await js(actsOf('level')), playtest: await js(actsOf('playtest')) };
  check(
    'Owner HUD: the second hire approves only what is left (2 units); then Activate is pressable on both rows',
    hiredPlaytest.buttons.join() === 'Approve 2 units,(Activate)' && ready.level.buttons.join() === '(✓Approved),Activate' && ready.playtest.why.length === 0,
    JSON.stringify({ hiredPlaytest, ready }),
  );
  await clickRow('playtest', 'activate');
  await until(`(${actsOf('playtest')})?.stage === 'active' && (${actsOf('level')})?.stage === 'active'`, 'activated');
  const activated = { level: await js(actsOf('level')), playtest: await js(actsOf('playtest')), toast: await js(`[...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent).find((t) => t.startsWith('Activated'))`) };
  const lock = JSON.parse(await readFile(path.join(ownerDemo, 'lore', 'profiles', 'lock.json'), 'utf8'));
  check(
    'Owner HUD: Activate, one click, writes the lock; both rows say active and offer nothing more; no field asked for typing',
    activated.level.buttons.length === 0 && activated.playtest.buttons.length === 0 && activated.toast === 'Activated: Playtest QA is at work.' && lock.hired.join() === 'game@1.0.0' && (await js(typedFields)) === 0,
    JSON.stringify({ activated, hired: lock.hired }),
  );
} catch (err) {
  check('run', false, err.message);
} finally {
  console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'console errors: none');
  ws.close();
  chrome.kill();
  await hud.close();
  await ownerHud?.close();
  await wait(300);
  await Promise.all([demo, ownerDemo, profile].map((d) => rm(d, { recursive: true, force: true }).catch(() => {})));
  clearTimeout(deadline);
}
process.exit(results.every(Boolean) && errors.length === 0 ? 0 : 1);
