// Entry points for the `lore` CLI: `startHud` serves the HUD for one
// repository; `brief` prints the board summary agents see at session start;
// init.ts installs LORE (`lore init`, `lore sync`, `lore check`).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { columnWithRole } from '../shared/boardOps.ts';
import { inboxItems } from '../shared/inbox.ts';
import { hiresWithoutCards } from '../shared/proposal.ts';
import type { Board, HudMeta } from '../shared/types.ts';
import { createBoardStore } from './board.ts';
import { boardIgnored, cliIn, defaultPortFor, display, listPolicies, resolveConfig, type HudConfig } from './config.ts';
import { createHudServer, type StaffApi } from './http.ts';
import { applyPlan, pending, planInit, readConfig } from './init.ts';
import { clearInstance, getJson, liveInstance, stopInstance, writeInstance, type HudInstance } from './instance.ts';
import { createJournalIndex } from './journals.ts';
import type { OwnerDesk } from './owner.ts';
import { ownerActs } from './profiles/lifecycle.ts';
import { lockStatus } from './profiles/lock.ts';
import { readProject } from './profiles/project.ts';
import { loadRepoUnits, type RepoUnits } from './profiles/units.ts';
import { gatherProbe } from './profiles/probe.ts';
import { applyProposal, chooseInHud, latestProposal, PROBE_DIR, unchosen } from './profiles/proposals.ts';
import { declineRequest, readRequests, requestLines, REQUESTS_DIR, settleRequests } from './profiles/requests.ts';
import { doneRefusal, openTasks, TASKS_DIR } from './profiles/tasks.ts';
import { createRepoState } from './repo.ts';
import { activateInHud, approveInHud, hireUnits, staffView, taskViews, unitDetail } from './staff.ts';

export { getJson, resolveConfig, type HudConfig, type HudInstance };
export { applyPlan, checkouts, checkRepo, describePlan, InitError, locate, pending, planInit, planWorktree, suiteDrift, type InitPlan } from './init.ts';
export { planUninstall } from './uninstall.ts';
export { isOurs as isLoreShortcut, makeShortcut, placesFor, removeShortcut, SAY_PLACE } from './shortcut.ts';
export { createOwnerDesk, type OwnerDesk, type OwnerEvents } from './owner.ts';
export { AGENT_IDS, AGENT_NAMES, agentLaunch, detectAgents, handoffPrompt, isAgentId, onPath } from './agents.ts';
export { loadRepoUnits, lookup as lookupUnit } from './profiles/units.ts';
export { describeList, describeResolution, describeUnit, describeValidation } from './profiles/describe.ts';
export { barebonesHires, hire as hireProfiles, newUnit as newProfileUnit, validateHere } from './profiles/authoring.ts';
export { readProject } from './profiles/project.ts';
export { resolve as resolveProfiles } from './profiles/resolve.ts';
export { activate, approve, awaitingOwner, describeStatus, remove as removeProfile, review, rollback, suspend, unsuspend, upgrade } from './profiles/lifecycle.ts';
export { describeStaffing, discover as discoverStaffing, hireChoices, hireHint, pickProfiles } from './profiles/staffing.ts';
export { describeProbe, gatherProbe, type ProbeBundle } from './profiles/probe.ts';
export { chooseProfessional, describeProposal, latestProposal, recordProposal, unchosen } from './profiles/proposals.ts';
export { answerOf, askActivate, askApprove, WAIT_MS, waitForRequests } from './profiles/requests.ts';

/**
 * `lore probe`: a repository's fingerprints. It names the catalog profiles
 * whose signals match when LORE's units load, and works without them.
 */
export function probeRepo(repo: string, options: { catalogDir: string; suiteDir?: string }) {
  let units: ReturnType<typeof loadRepoUnits> | undefined;
  try {
    units = loadRepoUnits({ repo, catalogDir: options.catalogDir, suiteDir: options.suiteDir });
  } catch {
    units = undefined;
  }
  return gatherProbe(repo, { units, suiteDir: options.suiteDir });
}

/**
 * Set one of LORE's keys in .lore/config.json, keeping the rest as the owner
 * wrote them; `undefined` removes it. For how the owner works (`lore mode`)
 * and the owner HUD's shortcut.
 */
export function writeSetting(main: string, key: 'mode' | 'shortcut', value: unknown) {
  const { config } = readConfig(main);
  const next: Record<string, unknown> = { ...config };
  if (value === undefined) delete next[key];
  else next[key] = value;
  mkdirSync(path.join(main, '.lore'), { recursive: true });
  writeFileSync(path.join(main, '.lore', 'config.json'), `${JSON.stringify(next, null, 2)}\n`);
}

/**
 * Nothing hired here: no profile in project.json and no lock. The hand-off
 * and `lore update` offer the probe then (docs/plans/chat-and-probe.md, part 1).
 */
export function staffless(set: RepoUnits): boolean {
  const hired = readProject(set.projectDir, set.labels.project, set.reserved).config?.profiles ?? [];
  return !hired.length && !lockStatus(set.root, set.labels.project).file.lock;
}

/**
 * `lore probe apply`: the owner's hires become cards on the repository's
 * board, in an area of it (`--area`) and linked to the journal the reading
 * was recorded in (`--journal`), as the agent's other cards are.
 */
export async function applyProbe(config: HudConfig, by: string | undefined, options: { area?: string; journal?: string } = {}) {
  let journal: string | undefined;
  if (options.journal !== undefined) {
    // A name in the journals folder, as cards link journals; a path to it works too.
    journal = path.basename(options.journal);
    if (!/^[^\\/]+\.md$/.test(journal) || !existsSync(path.join(config.journalsDir, journal))) {
      return { ok: false, lines: [`--journal ${options.journal}: no such journal in ${path.relative(config.mainRoot, config.journalsDir) || config.journalsDir}/.`] };
    }
  }
  return applyProposal(config.dataDir, boardStore(config), by, new Date(), { area: options.area, journal });
}

const boardStore = (config: HudConfig) => createBoardStore(config.boardPath, { doneRefusal: (id) => doneRefusal(tasksDirOf(config), id) });
export {
  check as checkTask,
  close as closeTask,
  conflict as taskConflict,
  migrate as migrateTask,
  open as openTask,
  rescope as rescopeTask,
  review as reviewTask,
  setStatus as setTaskStatus,
  show as showTask,
} from './profiles/tasks.ts';

export interface StartOptions {
  repo: string;
  /** Data folder (board, settings); defaults to <main checkout>/.lore. Outside the repo, the HUD never writes into it. */
  data?: string;
  /** Exact port (0 = any); otherwise config.json's port, else the repository's stable default, then the next free ones. */
  port?: number;
  version?: string;
  /** Built page; defaults to the client build next to this server build. */
  clientDir?: string | null;
  /** Record this server in <data>/hud.json so `lore hud` reuses it and `lore hud stop` finds it. */
  register?: boolean;
  /**
   * The owner HUD's desk (`lore hud --owner`, at the owner's terminal): with
   * it, the browser it pairs can approve and activate. The caller decides
   * that the owner is there; nothing here stands in for that.
   */
  owner?: OwnerDesk;
  /** The LORE package (holding suite/): its catalog, its suite, and what regenerating the agents' files copies. Found beside this server by default. */
  packageDir?: string;
}

export interface RunningHud {
  url: string;
  config: HudConfig;
  meta: HudMeta;
  close(): Promise<void>;
}

const PORT_TRIES = 10;

/** The repository's running HUD, if any (confirmed by asking it). */
export async function findHud(options: { repo: string; data?: string }): Promise<{ config: HudConfig; live: HudInstance | null }> {
  const config = resolveConfig(options.repo, options.data);
  return { config, live: await liveInstance(config) };
}

/** Stop the repository's running HUD; null when none was running. */
export async function stopHud(options: { repo: string; data?: string }): Promise<HudInstance | null> {
  return stopInstance(resolveConfig(options.repo, options.data));
}

function defaultClientDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [path.join(here, '..', 'client'), path.join(here, '..', 'dist', 'client')]) {
    if (existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return null;
}

/** Task records (slice 5): in the data folder, private like the board. */
export const tasksDirOf = (config: HudConfig) => path.join(config.dataDir, TASKS_DIR);

/** The LORE package this server came from: the nearest folder above it holding suite/catalog. */
function defaultPackageDir(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(dir, 'suite', 'catalog')) && existsSync(path.join(dir, 'package.json'))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

/** How to work with this owner (docs/plans/chat-and-probe.md, part 4): one line of the brief. */
export function modeLine(mode: HudConfig['mode'], cli: string): string {
  if (mode === 'chat') {
    return `The owner works in chat: run LORE's commands yourself and explain what they show in plain words; bring the owner's decisions to the owner HUD as requests (\`--ask\`); show a command only when asked (\`${cli} mode\` changes this).`;
  }
  if (mode === 'commands') return `The owner runs LORE's commands: give each one written out in full, ready to paste (\`${cli} mode\` changes this).`;
  return `How the owner works with LORE isn't recorded: ask them once whether they run LORE's commands themselves or want you to run them and explain, then record it (\`${cli} mode chat\` or \`${cli} mode commands\`).`;
}

/** The repository's units, read with the catalog of the LORE package this server came from; null when that fails. */
function unitsOf(config: HudConfig) {
  const pkg = defaultPackageDir();
  if (!pkg) return null;
  try {
    return loadRepoUnits({ repo: config.repoRoot, catalogDir: path.join(pkg, 'suite', 'catalog'), suiteDir: path.join(pkg, 'suite', 'lore') });
  } catch {
    return null;
  }
}

/** Whose lore/profiles/ this checkout reads: its own when it has one (a shared lore/), else the main checkout's. */
const profilesRootOf = (config: HudConfig) => (existsSync(path.join(config.repoRoot, 'lore', 'profiles')) ? config.repoRoot : config.mainRoot);

/**
 * The Staff panel's reads and the owner's two acts. Each call reads
 * lore/profiles/ afresh, as each `lore profile` command does. After an
 * activation the agents' files are regenerated, as the CLI does.
 */
function staffApi(config: HudConfig, packageDir: string | null): StaffApi {
  const suiteDir = packageDir ? path.join(packageDir, 'suite', 'lore') : undefined;
  const catalogDir = packageDir ? path.join(packageDir, 'suite', 'catalog') : path.join(config.dataDir, 'no-catalog');
  const load = () => loadRepoUnits({ repo: config.repoRoot, catalogDir, suiteDir });
  return {
    view() {
      const set = load();
      const requests = settleRequests(config.dataDir, set).filter((r) => r.state === 'open' || r.state === 'stale');
      const proposal = latestProposal(config.dataDir)?.proposal ?? null;
      return { ...staffView(set), proposal, hireUnits: proposal ? hireUnits(set, proposal) : null, requests };
    },
    decline: (id, note) => declineRequest(config.dataDir, id, note),
    choose: (id, choice) => chooseInHud(config.dataDir, id, choice),
    unit: (ref) => unitDetail(load(), ref),
    tasks: (card) => taskViews(tasksDirOf(config), profilesRootOf(config), card),
    approve: (ref, digest, typed) => approveInHud({ set: load(), suiteDir }, ref, digest, typed),
    async activate(key, answers) {
      const set = load();
      const outcome = await activateInHud({ set, suiteDir }, key, answers);
      if (!outcome.regenerate || !suiteDir) return outcome;
      try {
        const planned = planInit({ cwd: set.root, suiteDir, packageDir: packageDir!, sync: true });
        if (pending(planned)) {
          applyPlan(planned);
          const paths = [...new Set(planned.changes.filter((c) => c.kind === 'create' || c.kind === 'update' || c.kind === 'remove').map((c) => c.group ?? c.path))];
          outcome.lines.push(`Regenerated ${paths.join(', ')}: the agents read the new staff from their next session.`);
        }
      } catch (err) {
        outcome.lines.push(`The agents' files weren't regenerated (${(err as Error).message}): \`lore sync\` does it.`);
      }
      return outcome;
    },
  };
}

function services(config: HudConfig, version: string, owner = false) {
  const board = boardStore(config);
  const policyNames = () => listPolicies(config).map((p) => ({ name: p.name, stem: path.basename(p.path, '.md') }));
  const journals = createJournalIndex(config.journalsDir, policyNames);
  const meta = (): HudMeta => ({
    repo: config.repoName,
    journals: display(config, config.journalsDir),
    boardFile: display(config, config.boardPath),
    policies: listPolicies(config),
    boardIgnored: boardIgnored(config),
    version,
    pid: process.pid,
    owner,
    cli: cliIn(config),
  });
  return { board, journals, meta };
}

export async function startHud(options: StartOptions): Promise<RunningHud> {
  const config = resolveConfig(options.repo, options.data);
  const { board, journals, meta } = services(config, options.version ?? 'dev', Boolean(options.owner));
  const hud = createHudServer({
    board,
    journals,
    repo: createRepoState(config.repoRoot),
    meta,
    staff: staffApi(config, options.packageDir ?? defaultPackageDir()),
    owner: options.owner ?? null,
    clientDir: options.clientDir === undefined ? defaultClientDir() : options.clientDir,
    watch: {
      boardPath: config.boardPath,
      journalsDir: config.journalsDir,
      profilesDir: path.join(profilesRootOf(config), 'lore', 'profiles'),
      tasksDir: tasksDirOf(config),
      probeDir: path.join(config.dataDir, PROBE_DIR),
      requestsDir: path.join(config.dataDir, REQUESTS_DIR),
    },
  });

  // An explicit port is exact (0 = any). Otherwise the configured port, else
  // the repository's stable default; if taken, the next few.
  const first = options.port ?? config.port ?? defaultPortFor(config.mainRoot);
  const tries = options.port === undefined ? PORT_TRIES : 1;
  let port = first;
  for (let i = 0; ; i++) {
    try {
      await new Promise<void>((resolve, reject) => {
        hud.server.once('error', reject);
        hud.server.listen(port, '127.0.0.1', () => {
          hud.server.off('error', reject);
          resolve();
        });
      });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || i + 1 >= tries) throw err;
      port += 1;
    }
  }
  const address = hud.server.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  const url = `http://127.0.0.1:${actual}`;
  const version = options.version ?? 'dev';
  if (options.register) {
    writeInstance(config, { pid: process.pid, port: actual, url, version, startedAt: new Date().toISOString(), repo: config.repoName });
  }
  return {
    url,
    config,
    meta: meta(),
    close: async () => {
      if (options.register) clearInstance(config, process.pid);
      await hud.close();
    },
  };
}

const MAX_TITLES = 6;
const MAX_ROLES = 6;
const MAX_ACTS = 4;
const MAX_TASKS = 4;

/**
 * The hired staff in a few lines: the roles the owner activated, what
 * changed since (drift, suspensions), and the owner's recent acts, so an
 * approval never goes unseen (docs/plans/profile-system.md, Trust
 * boundaries). Nothing when nothing is hired.
 */
function staffLines(config: HudConfig, cli: string): string[] {
  const status = lockStatus(profilesRootOf(config));
  const lock = status.file.lock;
  const out: string[] = [];
  if (lock?.roles.length) {
    const roles = lock.roles.slice(0, MAX_ROLES).map((r) => `${r.role} (${r.professional})`);
    const more = lock.roles.length > MAX_ROLES ? ` · +${lock.roles.length - MAX_ROLES}` : '';
    out.push(
      `Staff (lore/profiles/lock.json, activated ${lock.activated.slice(0, 10)}): ${roles.join(' · ')}${more}. Before working in a role's scope, open a task: \`${cli} task open TASK-ID --paths GLOBS --by YOUR-ID\` lists what applies.`,
    );
    const open = openTasks(tasksDirOf(config));
    if (open.length) {
      const some = open.slice(0, MAX_TASKS).map((t) => `${t.id} (${t.open ? `${t.open} open` : 'ready to close'})`);
      out.push(`Tasks: ${open.length} open: ${some.join(' · ')}${open.length > MAX_TASKS ? ` · +${open.length - MAX_TASKS}` : ''} (\`${cli} task show\`).`);
    }
  } else if (!status.file.exists) {
    const project = readProject(status.projectDir, status.label, []);
    const hired = project.config?.profiles ?? [];
    if (hired.length) {
      out.push(`Staff: none active yet. ${project.where} hires ${hired.join(', ')}; the owner approves and activates it (\`${cli} profile status\` shows what's waiting).`);
    }
  }
  if (status.problems.length) {
    const n = status.problems.length;
    out.push(
      `⚠ Staff: ${n} problem${n === 1 ? '' : 's'}, the first: ${clip(status.problems[0], 220)} (\`${cli} check\` lists them). Don't rely on the roles they touch until the owner settles them.`,
    );
  }
  for (const s of status.suspended) out.push(`⚠ Suspended: ${s.ref}${s.note ? ` (${clip(s.note, 80)})` : ''}: its roles are blocked.`);
  if (readRequests(config.dataDir).length) out.push(...requestLines(config.dataDir, unitsOf(config), cli));
  const proposed = latestProposal(config.dataDir)?.proposal;
  if (proposed) {
    const left = unchosen(proposed);
    const hires = proposed.professionals.filter((x) => proposed.choices[x.id]?.choice === 'hire').length;
    if (left) out.push(`Proposed staff (${clip(proposed.kind.name, 60)}): ${left} of ${proposed.professionals.length} still to choose. The owner chooses in the HUD's Staff panel, or tells you and you record it (\`${cli} probe show\`).`);
    else if (hires && !proposed.applied) out.push(`Proposed staff: the owner chose ${hires} to hire. \`${cli} probe apply --by YOUR-ID\` adds their cards to the board.`);
    else {
      // Hires chosen after the last apply have no card yet; applying again adds only theirs.
      const missing = hiresWithoutCards(proposed);
      const one = missing.length === 1;
      if (missing.length) out.push(`Proposed staff: ${missing.length} of the owner's hires ${one ? 'has' : 'have'} no card yet (${clip(missing.map((x) => x.title).join(', '), 120)}). \`${cli} probe apply --by YOUR-ID\` adds only ${one ? 'its card' : 'theirs'}.`);
    }
  }
  const acts = ownerActs(status.ledger, new Date());
  if (acts.length) out.push(`Owner acts in the ledger, last 14 days: ${acts.slice(0, MAX_ACTS).join(' · ')}${acts.length > MAX_ACTS ? ` · +${acts.length - MAX_ACTS}` : ''}`);
  return out;
}
const clip = (s: string, n = 52) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The board in a few lines, for an agent's session start. Offline and
 * read-only: it never creates the board and never calls GitHub. `cli` is
 * how the agent can run LORE here (`node .lore/lore.mjs` when `lore` may
 * not be on PATH).
 */
export async function brief(options: { repo: string; data?: string; cli?: string }): Promise<string> {
  const config = resolveConfig(options.repo, options.data);
  const { board: store, journals, meta } = services(config, 'brief');
  const m = meta();
  // In a linked worktree, LORE's files are in the main checkout: name them by absolute path.
  if (path.resolve(config.repoRoot) !== path.resolve(config.mainRoot)) {
    const abs = (p: string) => path.resolve(config.mainRoot, p).split(path.sep).join('/');
    m.boardFile = abs(m.boardFile);
    m.journals = abs(m.journals);
    m.policies = m.policies.map((p) => ({ ...p, path: abs(p.path) }));
  }
  const hud = `${options.cli ?? 'lore'} hud`;
  const out = [`=== LORE board · ${m.repo} (${m.boardFile} · \`${hud}\` to open it) ===`];

  let board: Board | null = null;
  try {
    board = await store.peek();
    if (!board) {
      const policy = m.policies.find((p) => p.name === 'board');
      out.push(`No board yet. Ask the owner whether to bootstrap one${policy ? ` (${policy.path} §3)` : ''}; the board file is written with its first card.`);
    } else if (board.cards.length === 0) {
      out.push(`The board is empty: bootstrap it with the owner (read the repository, propose areas and cards, write what they approve).`);
    } else {
      const quiet = new Set([columnWithRole(board, 'intake')?.id, columnWithRole(board, 'done')?.id]);
      for (const col of board.columns) {
        const cards = board.cards.filter((c) => c.column === col.id);
        if (quiet.has(col.id) || !cards.length) continue;
        const titles = cards.slice(0, MAX_TITLES).map((c) => clip(c.title));
        const more = cards.length > MAX_TITLES ? ` · +${cards.length - MAX_TITLES}` : '';
        out.push(`${col.title} (${cards.length}): ${titles.join(' · ')}${more}`);
      }
      const intake = columnWithRole(board, 'intake');
      const done = columnWithRole(board, 'done');
      const count = (id?: string) => board!.cards.filter((c) => c.column === id).length;
      const top = done && board.cards.find((c) => c.column === done.id);
      const tail = [
        intake ? `${intake.title} ${count(intake.id)}` : null,
        done ? `${done.title} ${count(done.id)}${top ? ` (top: ${clip(top.title, 44)})` : ''}` : null,
      ].filter(Boolean);
      if (tail.length) out.push(tail.join(' · '));
    }
  } catch (err) {
    out.push(`${m.boardFile} unreadable: ${(err as Error).message} — fix it before relying on the board.`);
  }

  try {
    const list = await journals.list(board?.journals ?? {});
    const by = (s: string) => list.filter((j) => j.status === s);
    const open = by('open');
    if (list.length) {
      out.push(
        `Journals (${m.journals}): ${open.length} open · ${by('stale').length} stale · ${by('concluded').length} concluded` +
          (open.length ? ` — newest open: ${open.slice(0, 3).map((j) => clip(j.file.replace(/\.md$/, ''), 40)).join(', ')}` : ''),
      );
    }
    if (board && board.cards.length) {
      // Same rule as the page's Inbox, minus GitHub (the brief stays offline).
      const untracked = inboxItems(board, list, [], []);
      if (untracked.length) {
        out.push(
          `Inbox — active journals no card links (add or link a card if this is your work): ` +
            untracked.slice(0, 4).map((i) => clip((i.file ?? i.label).replace(/\.md$/, ''), 44)).join(', ') +
            (untracked.length > 4 ? ` · +${untracked.length - 4}` : ''),
        );
      }
    }
  } catch {
    // The journal summary is a nicety; the board lines above are what matter.
  }

  try {
    out.push(...staffLines(config, options.cli ?? 'lore'));
  } catch {
    // Read from lore/profiles/; `lore check` reports what's wrong there.
  }

  // Where the owner can see the board: the agent can point them at it, or start it.
  const live = await liveInstance(config);
  out.push(live ? `HUD: ${live.url} (running)` : `HUD: not running — \`${hud}\` starts it and opens the browser.`);
  out.push(modeLine(config.mode, options.cli ?? 'lore'));

  const policy = m.policies.find((p) => p.name === 'board');
  out.push(
    `Keep the board current: when work moves — it starts, a PR opens or merges, a ruling is owed — update ${m.boardFile} in the same session` +
      (policy ? ` (${policy.path}).` : '.'),
  );
  return out.join('\n');
}
