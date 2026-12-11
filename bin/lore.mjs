#!/usr/bin/env node
// lore — LORE's command line.
//
//   lore init       [--repo <path>] [--dry-run] [--commit] [--agents <list>] [--profiles <ids> | --core-only] [--yes] [--no-open]
//   lore sync       [--repo <path>] [--dry-run]
//   lore check      [--repo <path>]
//   lore update     [--repo <path>] [--dry-run]
//   lore uninstall  [--repo <path>] [--dry-run] [--all [--yes]]
//   lore connect    [claude|codex] [--repo <path>]
//   lore memory     seed|check <memory-dir> [--repo <path>]
//   lore profile    list|show <id>[@<version>]|validate [<id>…]|resolve [--json]|status [--repo <path>]
//   lore profile    hire <profile>[@<version>]…   (selects it in project.json; nothing is active until the owner activates)
//   lore profile    new <id> [--extends <id>] [--profile] [--from <id@version> --version <x.y.z>] [--title <text>] --by <agent-id>
//   lore profile    review <id> --by <agent-id> --verdict pass|changes [--note <text>]
//   lore profile    approve [<id>…]|activate|remove <profile>|upgrade <profile> [--to <version>]|rollback [<digest>]
//   lore profile    approve [<id>…] --ask --by <agent-id> [--note <why>] [--wait]|activate --ask --by <agent-id> [--note <why>] [--wait]
//   lore profile    suspend <id> --by <agent-id> --reason <text>|unsuspend <id>
//   lore task       open [<id>] --paths <globs> [--kind <k>] [--add <roles>] [--card <id>] --by <agent-id>|show [<id>]
//   lore task       status <id> <item> <status> --by <agent-id> [--evidence <where>] [--reason <text>]|check <id> --by <agent-id>
//   lore task       review <id> --as <role> --by <agent-id> --verdict pass|changes [--note <text>]
//   lore task       rescope <id> [--paths …] [--kind <k>|--no-kind] [--add <roles>] [--drop <roles>] --by <agent-id>|owner
//   lore task       conflict <id> <a> <b> --note <text> --by <agent-id>|conflict <id> --settle <n> --note <text> --by owner
//   lore task       close <id> --by <agent-id>|migrate <id> --by <agent-id>
//   lore mode       [chat|commands]
//   lore shortcut   [desktop|start|menu|remove]
//   lore probe      [--repo <path>] [--json]   (no install needed; writes nothing)
//   lore probe      propose --by <agent-id> [--file <json>]|show [--json]|choose <id> hire|rules|later --by <agent-id>|apply --by <agent-id> [--area <key>] [--journal <file>]
//   lore worktree   [--hook <old> <new> <flag>]   (the post-checkout git hook)
//   lore hud        [--repo <path>] [--data <dir>] [--port <n>] [--no-open] [--foreground | --owner]
//   lore hud status [--repo <path>] [--data <dir>]
//   lore hud stop   [--repo <path>] [--data <dir>]
//   lore brief      [--repo <path>] [--data <dir>]
//   lore session    [--repo <path>] [--agent <id>]   (the agents' session hook)
//
// `lore init` installs LORE into the repository, privately (see
// hud/server/init.ts), wires the agents it finds (hud/server/agents.ts), and
// offers the profiles the repository's files point to (the Staffing step,
// hud/server/profiles/staffing.ts): choosing one selects it, and the owner
// approves and activates it at a terminal;
// `lore sync` regenerates what it generated after lore/LORE.md changes;
// `lore check` reports drift and exits 1; `lore connect` wires another agent.
// `lore profile` reads profiles and professionals from LORE's catalog and
// lore/profiles/ (hud/server/profiles/); `validate` exits 1 on an error, and
// `resolve` (what lore/profiles/project.json's hires add up to) when it doesn't
// resolve cleanly. The acts that change what's active (approve, activate,
// remove, rollback, unsuspend, switching an upgrade) need the owner at a
// terminal; agents review, suspend and preview upgrades.
// `lore task` applies the active staff to one piece of work: `open` says what
// applies, and `close` refuses while a must is open (hud/server/profiles/tasks.ts).
// `lore session` is what the agents' hooks run: it keeps those files current,
// starts the HUD, and prints the brief.
// `lore hud` runs the HUD in the background (one per repository) and opens
// it; run again, it reopens the one already running. --foreground keeps it
// in this terminal instead. --owner, in the owner's own terminal, runs the
// owner HUD there: it takes over from a background HUD, and the browser tab
// it opens can approve and activate profiles (hud/server/owner.ts). --data
// keeps the board and settings in a folder outside the repository, so the
// HUD only reads the repository.
// The commands run from the prebuilt files in hud/dist (npm run build).

import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, truncateSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const self = fileURLToPath(import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const suiteDir = path.join(root, 'suite', 'lore');
const catalogDir = path.join(root, 'suite', 'catalog');
const [command, ...args] = process.argv.slice(2);
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`lore: needs Node 20 or later (this is ${process.version})`);
  process.exit(1);
}
const sub = command === 'hud' && (args[0] === 'stop' || args[0] === 'status') ? args[0] : null;
const viaLauncher = /[\\/]\.lore[\\/]lore\.mjs$/.test(process.argv[1] ?? '');
const hudLauncher = process.platform === 'win32' ? '.lore\\hud' : '.lore/hud';
const slashed = (p) => p.split(path.sep).join('/');

/**
 * How an agent can run LORE again here: through the repository's launcher
 * when that is how this started (`lore` may not be on PATH), by absolute
 * path from a linked worktree, which has no .lore/ of its own.
 */
function cliFor(server, repo) {
  if (!viaLauncher) return 'lore';
  try {
    const { here, main } = server.locate(repo);
    return here === main ? 'node .lore/lore.mjs' : `node "${slashed(main)}/.lore/lore.mjs"`;
  } catch {
    return 'node .lore/lore.mjs';
  }
}

const VALUED = new Set([
  '--repo', '--data', '--port', '--agents', '--agent', '--by', '--verdict', '--note', '--reason', '--to', '--profiles',
  '--paths', '--kind', '--add', '--drop', '--card', '--evidence', '--as', '--settle',
  '--extends', '--version', '--from', '--title', '--file', '--area', '--journal',
]);
const positionals = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]));
const flag = (name) => args.includes(name);
function option(name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) fail(`${name} needs a value`);
  return value;
}
function fail(message) {
  console.error(`lore: ${message}`);
  process.exit(1);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadServer() {
  const built = new URL('../hud/dist/server/main.js', import.meta.url);
  if (!existsSync(built)) fail(`the HUD is not built yet — run \`npm run build\` in ${root}`);
  return import(built.href);
}

/**
 * Open a page in the browser; false when BROWSER=none asks not to (the
 * address is printed anyway). A `secret` link (the owner HUD's) is never
 * printed, not even when no browser opens.
 */
function openBrowser(url, { secret = false } = {}) {
  if (process.env.BROWSER === 'none') return false;
  const [cmd, cmdArgs] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.log(secret ? "No browser opened, and the owner link is never printed: open the HUD's address yourself to read it, or fix the browser and press Enter." : `Open ${url} in your browser.`));
  child.unref();
  return true;
}

const target = () => ({ repo: path.resolve(option('--repo') ?? process.cwd()), data: option('--data') && path.resolve(option('--data')) });

function portOption() {
  const text = option('--port');
  const port = text === undefined ? undefined : Number(text);
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536)) fail('--port must be a port number');
  return port;
}

async function describe(url) {
  const { getJson } = await loadServer();
  const meta = await getJson(`${url}/api/meta`).catch(() => null);
  if (!meta) return;
  console.log(`  board    ${meta.boardFile}`);
  console.log(`  journals ${meta.journals}`);
  if (meta.boardIgnored === false) {
    console.log(`  note     git would show ${meta.boardFile} as untracked: add /.lore/ to .git/info/exclude to keep it private`);
  }
}

/** Run the server here, recorded so `lore hud` and `lore hud stop` can find it. */
async function foreground() {
  const { startHud } = await loadServer();
  const { repo, data } = target();
  const hud = await startHud({ repo, data, port: portOption(), version, register: true, packageDir: root }).catch((err) => fail(err.message));
  console.log(`LORE HUD · ${hud.config.repoName} → ${hud.url}   (pid ${process.pid}, started ${new Date().toISOString()})`);
  await describe(hud.url);
  console.log('Ctrl+C to stop.');
  if (!flag('--no-open')) openBrowser(hud.url);
  const stop = () => hud.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

/**
 * `lore hud --owner`: the owner HUD (docs/plans/profile-system.md, slice 7).
 * It runs in this terminal, which must be a real one: that is what lets it
 * act for the owner, just as `lore profile approve` needs one. It takes over
 * from a background HUD, then opens a browser tab with a one-time link; that
 * tab can approve and activate profiles until the HUD stops or Enter opens
 * a new one. The link goes only to the browser, never to this terminal's
 * output, which an editor's tools can read. Board, journals and everything
 * else work as in any HUD, for agents too.
 */
async function ownerHud() {
  if (!(process.stdin.isTTY && process.stdout.isTTY)) {
    fail(
      "--owner needs your own terminal: that's what lets this HUD approve and activate profiles for you, and this shell has none (an agent's shell never does). Owner: run `lore hud --owner` in a terminal of your own.",
    );
  }
  const server = await loadServer();
  const { repo, data } = target();
  const found = await server.findHud({ repo, data }).catch((err) => fail(err.message));
  if (found.live) {
    await server.stopHud({ repo, data });
    console.log(`Stopped the HUD that was running (pid ${found.live.pid}) so the owner HUD can take its place.`);
  }
  const at = (d) => d.toTimeString().slice(0, 8);
  const desk = server.createOwnerDesk({
    events: {
      paired: (d) => console.log(`  ${at(d)}  a browser tab took the owner link: it can approve and activate for you`),
      reused: (d) =>
        console.log(
          `  ⚠ ${at(d)}  the owner link was offered again after a tab had used it. If your browser says the link was already used, something else had it: press Enter for a new link (it ends that session), and check \`lore profile status\`.`,
        ),
      acted: (line, d) => console.log(`  ${at(d)}  ${line}`),
    },
  });
  const hud = await server.startHud({ repo, data, port: portOption(), version, register: true, owner: desk, packageDir: root }).catch((err) => fail(err.message));
  console.log(`LORE owner HUD · ${hud.config.repoName} → ${hud.url}   (pid ${process.pid}, in this terminal)`);
  console.log('  The browser tab it opens can approve and activate profiles for you. Agents use this HUD as any other, without that.');
  console.log('  Enter: open a new owner tab (the one before stops acting for you) · Ctrl+C: stop the owner HUD');
  // One parameter only: on Windows, cmd's start reads & as a second command.
  const openOwner = () => {
    if (!openBrowser(`${hud.url}/?pair=${desk.mint()}`, { secret: true })) {
      console.log('  BROWSER=none: the owner link only goes to a browser and is never printed. Unset BROWSER, then press Enter.');
    }
  };
  if (flag('--no-open')) console.log('  --no-open: press Enter when you want the owner tab.');
  else openOwner();
  const { createInterface } = await import('node:readline');
  createInterface({ input: process.stdin }).on('line', openOwner);
  const stop = () =>
    hud.close().then(() => {
      console.log('Owner HUD stopped. Agents\' sessions start a background HUD again; `lore hud` starts one now.');
      process.exit(0);
    });
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

/**
 * Start the repository's HUD in the background, unless it is running.
 * Resolves once it answers, or after `waitMs` with `live: null` while it is
 * still starting. Throws if it exits while starting.
 */
async function startBackground({ repo, data, port, waitMs = 10_000 }) {
  const { findHud } = await loadServer();
  const found = await findHud({ repo, data });
  if (found.live) return { ...found, started: false };
  const { dataDir } = found.config;
  mkdirSync(dataDir, { recursive: true });

  // Sessions can start together (an editor restoring several at once): one
  // takes the lock and starts the HUD, the others wait for it.
  const lockPath = path.join(dataDir, 'hud.starting');
  const otherStart = async () => {
    for (let waited = 0; waited < waitMs; waited += 125) {
      await wait(125);
      const now = await findHud({ repo, data });
      if (now.live) return { ...now, started: false };
    }
    return { config: found.config, live: null, started: false };
  };
  try {
    closeSync(openSync(lockPath, 'wx'));
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    let age;
    try {
      age = Date.now() - statSync(lockPath).mtimeMs;
    } catch {
      return otherStart(); // released just now: that start has finished
    }
    if (age < 15_000) return otherStart();
    rmSync(lockPath, { force: true }); // left by a start that died
    closeSync(openSync(lockPath, 'wx'));
  }
  try {
    const now = await findHud({ repo, data });
    if (now.live) return { ...now, started: false };
    return await spawnHud({ repo, data, port, waitMs, found });
  } finally {
    rmSync(lockPath, { force: true });
  }
}

async function spawnHud({ repo, data, port, waitMs, found }) {
  const { findHud } = await loadServer();
  const { dataDir } = found.config;
  // The server's output goes to a small log in the data folder.
  const logPath = path.join(dataDir, 'hud.log');
  if (existsSync(logPath) && statSync(logPath).size > 256 * 1024) truncateSync(logPath, 0);
  const log = openSync(logPath, 'a');
  writeSync(log, `\n── ${new Date().toISOString()} lore hud ${version}\n`);
  const childArgs = [self, 'hud', '--foreground', '--no-open', '--repo', repo, ...(data ? ['--data', data] : []), ...(port !== undefined ? ['--port', String(port)] : [])];
  const child = spawn(process.execPath, childArgs, { detached: true, stdio: ['ignore', log, log], windowsHide: true });
  closeSync(log);
  let exited = null;
  child.on('exit', (code) => (exited = code ?? 1));
  child.unref();

  try {
    for (let waited = 0; waited < waitMs; waited += 125) {
      await wait(125);
      if (exited !== null) {
        const tail = readFileSync(logPath, 'utf8').trim().split('\n').slice(-6).join('\n');
        throw new Error(`the HUD stopped while starting (exit ${exited}). From ${logPath}:\n${tail}`);
      }
      const now = await findHud({ repo, data });
      if (now.live?.pid === child.pid) return { ...now, started: true, pid: child.pid, logPath };
    }
    return { config: found.config, live: null, started: true, pid: child.pid, logPath };
  } finally {
    // Nothing else holds the event loop (the server is detached and
    // unreferenced), so returning ends this process cleanly.
    child.removeAllListeners('exit');
  }
}

/** `lore hud`: start (or reuse) the repository's HUD in the background, then open it. */
async function background() {
  const { repo, data } = target();
  const port = portOption();
  const result = await startBackground({ repo, data, port }).catch((err) => fail(err.message));
  const { config, live } = result;
  if (!result.started && !live) fail('another start of this HUD did not finish within 10s; see `lore hud status`');
  if (!result.started) {
    console.log(`LORE HUD · ${config.repoName} is already running → ${live.url}`);
    if (port !== undefined && port !== live.port) console.log(`  note     it is on port ${live.port}; \`lore hud stop\` first to move it to ${port}`);
    if (!flag('--no-open')) openBrowser(live.url);
    return;
  }
  if (!live) fail(`the HUD did not come up within 10s; see ${result.logPath}`);
  console.log(`LORE HUD · ${config.repoName} → ${live.url}   (in the background, pid ${result.pid})`);
  await describe(live.url);
  console.log(`  stop     lore hud stop   ·   log ${result.logPath}`);
  if (!flag('--no-open')) openBrowser(live.url);
}

async function status() {
  const { findHud } = await loadServer();
  const { config, live } = await findHud(target()).catch((err) => fail(err.message));
  if (!live) {
    console.log(`LORE HUD · ${config.repoName}: not running. \`lore hud\` starts it.`);
    return;
  }
  console.log(`LORE HUD · ${config.repoName}: running → ${live.url}`);
  console.log(`  pid ${live.pid} · version ${live.version} · since ${live.startedAt}`);
}

async function stop() {
  const { stopHud, findHud } = await loadServer();
  const { config } = await findHud(target()).catch((err) => fail(err.message));
  const stopped = await stopHud(target());
  console.log(stopped ? `LORE HUD · ${config.repoName}: stopped (was ${stopped.url}, pid ${stopped.pid}).` : `LORE HUD · ${config.repoName}: was not running.`);
}

function nameOf(server, dir) {
  try {
    return server.resolveConfig(dir).repoName;
  } catch {
    return path.basename(dir);
  }
}

function configOf(server) {
  try {
    return server.resolveConfig(target().repo);
  } catch (err) {
    fail(err.message);
  }
}

/** .lore/config.json as it stands ({} when missing or unreadable). */
function settingsOf(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, '.lore', 'config.json'), 'utf8').replace(/^﻿/, ''));
  } catch {
    return {};
  }
}

const changedPaths = (plan) => [...new Set(plan.changes.filter((c) => c.kind === 'create' || c.kind === 'update' || c.kind === 'remove').map((c) => c.group ?? c.path))];

/** --agents claude,codex (or none) names them; otherwise init looks for them. */
function chooseAgents(server) {
  const listed = option('--agents');
  if (listed === undefined) {
    const found = server.detectAgents();
    return { ids: found.filter((f) => f.found).map((f) => f.id), found };
  }
  const ids = listed === 'none' ? [] : listed.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !server.isAgentId(id));
  if (unknown.length) fail(`--agents: unknown agent ${unknown.join(', ')} (use claude, codex, or none)`);
  return { ids, found: null };
}

/** gh: null when missing, else whether it is logged in. */
function ghStatus() {
  const run = spawnSync('gh', ['auth', 'status'], { stdio: 'ignore', timeout: 8000, windowsHide: true });
  return run.error ? null : run.status === 0;
}

function foundLine(found) {
  const gh = ghStatus();
  const parts = [
    ...found.map((f) => `${f.name} ${f.found ? '✓' : '–'}`),
    gh === null ? 'gh – (the HUD’s GitHub pane needs it)' : gh ? 'gh ✓' : 'gh ✓ (not logged in: `gh auth login`)',
    `Node ${process.versions.node.split('.')[0]} ✓`,
  ];
  return `Found: ${parts.join('  ')}`;
}

/** The default agent: asked when there is a choice and someone to ask. */
async function askDefault(server, ids) {
  if (ids.length < 2 || flag('--yes') || flag('--dry-run') || !process.stdin.isTTY || !process.stdout.isTTY) return ids[0];
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const menu = ids.map((id, i) => `[${i + 1}] ${server.AGENT_NAMES[id]}`).join('  ');
  const answer = (await rl.question(`? Default agent, the one LORE hands off to: ${menu}  (Enter: 1) `)).trim();
  rl.close();
  const n = Number(answer || '1');
  return ids[Number.isInteger(n) && n >= 1 && n <= ids.length ? n - 1 : 0];
}

function plan(server, options) {
  try {
    return server.planInit({ cwd: target().repo, suiteDir, packageDir: root, catalogDir, ...options });
  } catch (err) {
    fail(err.message);
  }
}

/** Print and (unless --dry-run) apply a plan; true when it changed something. */
function carryOut(server, planned) {
  const dryRun = flag('--dry-run');
  for (const line of server.describePlan(planned, dryRun)) console.log(line);
  const changed = server.pending(planned);
  if (changed && !dryRun) server.applyPlan(planned);
  console.log('');
  return changed;
}

/**
 * `lore init`'s Staffing step: what the repository shows against the signals
 * profiles declare, then the profiles to hire. --profiles names them,
 * --core-only says none, and at a terminal the owner chooses, core only by
 * default. --yes never hires anything. Returns the names chosen; the plan
 * checks them and adds them to lore/profiles/project.json.
 */
async function staffing(server, main) {
  const listed = option('--profiles');
  let set;
  try {
    set = server.loadRepoUnits({ repo: main, catalogDir, suiteDir });
  } catch (err) {
    if (listed !== undefined) fail(err.message);
    console.log(`Staffing: skipped (${err.message}).\n`);
    return [];
  }
  const found = server.discoverStaffing(set);
  for (const line of server.describeStaffing(found)) console.log(line);
  let chosen = [];
  if (flag('--core-only')) console.log('  Core only, as --core-only asks: nothing hired.');
  else if (listed !== undefined) {
    chosen = listed.split(',').map((s) => s.trim()).filter(Boolean);
    if (!chosen.length) fail('--profiles needs at least one profile id, like game or game@1.0.0 (or --core-only for none)');
  } else {
    const choices = server.hireChoices(found);
    if (choices.length && !flag('--yes') && !flag('--dry-run') && process.stdin.isTTY && process.stdout.isTTY) chosen = await askHire(server, set, choices);
    else {
      const hint = server.hireHint(found);
      if (hint) console.log(hint);
    }
  }
  console.log('');
  return chosen;
}

/** The owner picks what to hire: core only (the default), a recommended profile, or any they name. */
async function askHire(server, set, choices) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const menu = choices.map((c, i) => `[${i + 1}] ${c.label}`).join('  ');
    const answer = (await rl.question(`? Hire: ${menu}  (Enter: 1) `)).trim();
    const n = Number(answer || '1');
    const choice = choices[Number.isInteger(n) && n >= 1 && n <= choices.length ? n - 1 : 0];
    if (choice.refs) return choice.refs;
    for (;;) {
      const typed = (await rl.question('? Profiles to hire, separated by commas (`lore profile list` shows them; Enter: core only): ')).trim();
      if (!typed) return [];
      const { refs, problems } = server.pickProfiles(set, typed.split(','));
      if (!problems.length) return refs;
      for (const p of problems) console.log(`  ✗ ${p}`);
    }
  } finally {
    rl.close();
  }
}

/**
 * Once init has selected profiles: the owner, at a terminal, approves and
 * activates them now, through `lore profile`'s own acts and prompts.
 * Anywhere else (an agent's shell, a script, --yes), they wait for the
 * owner, and init says what's waiting and the commands.
 */
async function ownerStaffing(server, main, hired) {
  const load = () => server.loadRepoUnits({ repo: main, catalogDir, suiteDir });
  const gate = ownerGate();
  console.log('');
  if (!gate.terminal || flag('--yes')) {
    console.log(`Staffing: ${hired.join(', ')} selected, waiting for the owner. Until it's approved and activated, work runs on LORE's core rules.`);
    for (const line of server.awaitingOwner(load()).lines) console.log(line);
    console.log('Owner: `lore profile approve`, then `lore profile activate`, at a terminal. Or both in the owner HUD (`lore hud --owner`).');
    return;
  }
  const approved = await server.approve({ set: load(), gate }, []);
  for (const line of approved.lines) console.log(line);
  if (!server.awaitingOwner(load()).ready) {
    console.log("Not activated: `lore profile status` shows what's still waiting, and `lore profile activate` puts it to work once it's ready. Until then, work runs on LORE's core rules.");
    return;
  }
  console.log('');
  const activated = await server.activate({ set: load(), gate, suiteDir });
  for (const line of activated.lines) console.log(line);
  if (activated.regenerate) regenerate(server, main);
}

/** `lore init`, or `lore sync` (regenerate only). */
async function install(sync) {
  const server = await loadServer();
  const dryRun = flag('--dry-run');
  const { ids, found } = sync ? { ids: undefined, found: null } : chooseAgents(server);
  if (!sync && option('--profiles') !== undefined && flag('--core-only')) fail('--profiles and --core-only say opposite things: give one of them');
  const first = { commit: flag('--commit'), sync, agents: ids };
  let options = first;
  let planned = plan(server, options);
  console.log(`LORE ${version} · ${sync ? 'sync' : 'init'} · ${nameOf(server, planned.root)}${dryRun ? ' · dry run: nothing is written' : ''}`);
  if (found) console.log(foundLine(found));
  if (!sync && planned.agents.length && !server.isAgentId(settingsOf(planned.root).agent)) {
    options = { ...options, defaultAgent: await askDefault(server, planned.agents) };
  }
  if (!sync) {
    const profiles = await staffing(server, planned.main);
    if (profiles.length) options = { ...options, profiles };
  }
  if (options !== first) planned = plan(server, options);
  let changed = carryOut(server, planned);
  // Linked worktrees: sync refreshes them all; init sets up the one it ran in
  // (git's hook does the ones made from now on).
  const { here } = server.locate(target().repo);
  const dirs = sync ? server.checkouts(planned.main).slice(1) : here !== planned.main && !(dryRun && !planned.installed) ? [here] : [];
  const next = [...planned.next];
  changed =
    eachWorktree(server, planned.main, dirs, (wt) => {
      next.push(...wt.next.filter((n) => !next.includes(n)));
      return carryOut(server, wt);
    }) || changed;
  if (!changed) console.log(sync ? 'Everything LORE generates is current.' : 'Already set up: nothing changed.');
  else if (dryRun) console.log('Run it again without --dry-run to make these changes.');
  else if (sync) console.log('Synced.');
  else {
    console.log(
      planned.commit
        ? 'Shared: lore/ and the .gitignore block are yours to commit; the board, journals and generated files stay private.'
        : 'Private: none of it shows in git status. `lore init --commit` shares lore/ through the repository instead.',
    );
    const settings = settingsOf(planned.root);
    if (planned.agents.length) {
      const names = planned.agents.map((id) => `${server.AGENT_NAMES[id]}${settings.agent === id ? ' (default)' : ''}`);
      console.log(`Agents: ${names.join(', ')}. Each session starts with the board brief, and the HUD starts with it.`);
    } else {
      console.log('Agents: none found (Claude Code, Codex). `lore connect claude` or `lore connect codex` wires one later.');
    }
  }
  if (changed && !dryRun) for (const step of next) console.log(`Then: ${step}`);
  if (changed && !dryRun && !sync) {
    console.log(`Next: adapt lore/LORE.md and lore/policies/ to this repository (then \`lore sync\`); \`${hudLauncher}\` opens the board.`);
  }
  if (!sync && !dryRun && planned.hire.length) await ownerStaffing(server, planned.main, planned.hire);
  if (!sync && !dryRun) await offerShortcut(server, planned.main);
  if (!sync && !dryRun) {
    if (changed && !flag('--no-open') && !process.env.CI) await openHud(server, planned.main);
    await handOff(server, planned.main, here);
  }
}

/** Start the HUD through the repository's launcher, so it runs from .lore/runtime/ and not a passing npx copy, then open it once. */
async function openHud(server, main) {
  const launcher = path.join(main, '.lore', 'lore.mjs');
  if (!existsSync(launcher)) return;
  const run = spawnSync(process.execPath, [launcher, 'hud', '--no-open', '--repo', main], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  const live = (await server.findHud({ repo: main }).catch(() => null))?.live;
  if (!live) {
    const last = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim().split('\n').pop() || run.error?.message || 'no answer';
    console.log(`HUD: didn't start (${last}); \`${hudLauncher}\` tries again.`);
    return;
  }
  console.log(`HUD → ${live.url}${openBrowser(live.url) ? '  (opened)' : ''}`);
}

/** A board with no cards yet, or none at all (the HUD creates it). A board that isn't valid JSON is the owner's to fix. */
function boardEmpty(main) {
  let text;
  try {
    text = readFileSync(path.join(main, '.lore', 'board.json'), 'utf8');
  } catch {
    return true;
  }
  try {
    const board = JSON.parse(text.replace(/^﻿/, ''));
    return !Array.isArray(board.cards) || board.cards.length === 0;
  } catch {
    return false;
  }
}

async function confirm(question) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer === '' || answer === 'y' || answer === 'yes';
}

/**
 * The hand-off: while the board is empty, offer to start the default agent
 * here with its first prompt (memory, then the board, then the provider
 * memory table); otherwise, or when it can't be started from this
 * terminal, print the prompt to give it.
 */
async function handOff(server, main, here) {
  const agent = settingsOf(main).agent;
  if (!server.isAgentId(agent) || !boardEmpty(main)) return;
  const name = server.AGENT_NAMES[agent];
  let probe = false;
  try {
    probe = server.staffless(server.loadRepoUnits({ repo: main, catalogDir, suiteDir }));
  } catch {
    // lore/profiles/ doesn't read: `lore check` says why, and the hand-off goes on without the probe.
  }
  const mode = settingsOf(main).mode !== 'chat' && settingsOf(main).mode !== 'commands';
  const prompt = server.handoffPrompt(agent, here === main ? 'node .lore/lore.mjs' : `node ${slashed(main)}/.lore/lore.mjs`, server.barebonesHires(main), { probe, mode });
  const launch = server.agentLaunch(agent, prompt);
  if ('file' in launch && process.stdin.isTTY && process.stdout.isTTY) {
    if (flag('--yes') || (await confirm(`? Open ${name} now to fill the board with you? (Y/n) `))) {
      console.log(`Starting ${name} here; the board fills in on the HUD as you go.\n`);
      const run = spawnSync(launch.file, launch.args, { stdio: 'inherit', cwd: here, shell: launch.shell });
      if (!run.error) return;
      console.log(`${name} didn't start: ${run.error.message}`);
    }
  }
  const why = 'reason' in launch ? ` (${launch.reason}, so LORE can't start it for you)` : '';
  console.log(`\nTo fill the board, start ${name} in this folder${why} and give it this prompt:\n\n  ${prompt}\n`);
}

/**
 * `lore mode [chat|commands]`: how the owner works with LORE
 * (docs/plans/chat-and-probe.md, part 4). The session brief tells the agent:
 * in chat, the agent runs LORE's commands and explains them; with commands,
 * it gives the owner each command in full. Not an owner-gated setting: the
 * agent records what the owner says, and changes it whenever they ask.
 */
async function mode() {
  const server = await loadServer();
  const config = configOf(server);
  const [value, ...rest] = positionals;
  if (rest.length || (value !== undefined && value !== 'chat' && value !== 'commands')) fail('usage: lore mode [chat|commands]');
  if (!existsSync(path.join(config.mainRoot, '.lore'))) fail(`LORE isn't installed in ${config.repoName}: \`lore init\` first.`);
  if (value === undefined) {
    console.log(
      config.mode === 'chat'
        ? 'In chat: the agent runs LORE\'s commands and explains them, and brings decisions to the owner HUD as requests.'
        : config.mode === 'commands'
          ? "With commands: the agent gives the owner each of LORE's commands in full."
          : "Not recorded yet. `lore mode chat`: the agent runs LORE's commands and explains them. `lore mode commands`: the owner runs them.",
    );
    return;
  }
  try {
    server.writeSetting(config.mainRoot, 'mode', value);
  } catch (err) {
    fail(err.message);
  }
  console.log(
    value === 'chat'
      ? "Recorded: the owner works in chat. Agents run LORE's commands and explain them, and bring decisions to the owner HUD as requests."
      : "Recorded: the owner runs LORE's commands. Agents give each one in full.",
  );
}

/**
 * `lore shortcut [<place>|remove]`: a shortcut that opens the owner HUD in a
 * terminal (docs/plans/chat-and-probe.md, part 3). Made only when the owner
 * says yes: here, or when `lore init` or `lore update` asks at a terminal.
 */
async function shortcut() {
  const server = await loadServer();
  const config = configOf(server);
  const main = config.mainRoot;
  const [place, ...rest] = positionals;
  const places = server.placesFor();
  if (rest.length || (place !== undefined && place !== 'remove' && !places.includes(place))) {
    fail(places.length ? `usage: lore shortcut [${places.join('|')}|remove]` : "LORE doesn't make shortcuts on this system: `lore hud --owner` in a terminal opens the owner HUD.");
  }
  const recorded = settingsOf(main).shortcut;
  const file = recorded && typeof recorded === 'object' && typeof recorded.file === 'string' ? recorded.file : null;
  if (place === undefined) {
    if (file && existsSync(file)) console.log(`Shortcut: ${file} (opens the owner HUD in a terminal). \`lore shortcut remove\` deletes it.`);
    else console.log(`No shortcut${recorded === false ? ' (the owner said no)' : ''}. ${places.length ? `\`lore shortcut ${places[0]}\` makes one ${server.SAY_PLACE[places[0]]} that opens the owner HUD in a terminal${places.length > 1 ? `; ${places.slice(1).map((p) => `\`${p}\` ${server.SAY_PLACE[p]}`).join(', ')}` : ''}.` : ''}`);
    return;
  }
  if (place === 'remove') {
    const removed = file ? server.removeShortcut(file) : false;
    server.writeSetting(main, 'shortcut', false);
    console.log(removed ? `Removed ${file}.` : 'No shortcut of LORE\'s to remove.');
    return;
  }
  makeOwnerShortcut(server, main, place);
}

/** Make the owner HUD's shortcut in `place`, replacing one LORE made before, and record it. */
function makeOwnerShortcut(server, main, place) {
  const recorded = settingsOf(main).shortcut;
  const made = server.makeShortcut({ platform: process.platform, repo: main, name: nameOf(server, main), node: process.execPath }, place);
  for (const line of made.lines) console.log(line);
  if (!made.ok) process.exit(1);
  if (recorded?.file && path.resolve(recorded.file) !== path.resolve(made.file)) server.removeShortcut(recorded.file);
  server.writeSetting(main, 'shortcut', { place, file: made.file });
  console.log('A double-click opens a terminal running the owner HUD. `lore shortcut remove` deletes it; `lore uninstall` does too.');
}

/**
 * At a terminal, once: ask whether to make the owner HUD's shortcut
 * (Q4: never without the owner's yes). No is the default, and is
 * remembered, so it isn't asked again.
 */
async function offerShortcut(server, main) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || flag('--yes') || flag('--dry-run') || process.env.CI) return;
  if (!existsSync(path.join(main, '.lore', 'lore.mjs')) || settingsOf(main).shortcut !== undefined) return;
  const places = server.placesFor();
  if (!places.length) return;
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer;
  try {
    const menu = ['no', ...places.map((p) => server.SAY_PLACE[p])].map((label, i) => `[${i + 1}] ${label}`).join('  ');
    answer = (await rl.question(`? A shortcut that opens the owner HUD in a terminal, for approving and answering requests without typing a command: ${menu}  (Enter: 1) `)).trim();
  } finally {
    rl.close();
  }
  const n = Number(answer || '1');
  if (!Number.isInteger(n) || n < 2 || n > places.length + 1) {
    server.writeSetting(main, 'shortcut', false);
    console.log(`No shortcut. \`lore shortcut ${places[0]}\` makes one later.`);
    return;
  }
  makeOwnerShortcut(server, main, places[n - 2]);
}

async function check() {
  const server = await loadServer();
  let result;
  try {
    result = server.checkRepo({ cwd: target().repo, suiteDir, packageDir: root });
  } catch (err) {
    fail(err.message);
  }
  const name = nameOf(server, result.root);
  const failed = result.problems.length > 0 || result.visible.length > 0;
  if (!failed && !result.warnings.length) {
    console.log(`LORE ${version} · check · ${name}: everything LORE generates is current, and git ignores LORE's private files.`);
    return;
  }
  console.log(`LORE ${version} · check · ${name}`);
  for (const problem of result.problems) console.log(`  ✗ ${problem}`);
  if (result.visible.length) {
    const some = result.visible.slice(0, 3).join(', ') + (result.visible.length > 3 ? `, +${result.visible.length - 3}` : '');
    console.log(`  ✗ git would show ${result.visible.length} of LORE's private files (${some}); \`lore sync\` restores LORE's ignore rules`);
  }
  for (const warning of result.warnings) console.log(`  ! ${warning}`);
  if (failed) process.exit(1);
}

/** `lore connect <agent>`: wire one more agent; without one, say which are wired. */
async function connect() {
  const server = await loadServer();
  const id = positionals[0];
  if (id === undefined) {
    const config = configOf(server);
    const settings = settingsOf(config.mainRoot);
    const wired = Array.isArray(settings.agents) ? settings.agents : [];
    console.log(`LORE ${version} · agents · ${config.repoName}`);
    for (const f of server.detectAgents()) {
      const state = wired.includes(f.id) ? `connected${settings.agent === f.id ? ' (default)' : ''}` : 'not connected';
      console.log(`  ${f.name.padEnd(12)} ${state}${f.found ? ` · found: ${f.via}` : ' · not found on this machine'}`);
    }
    console.log('\n`lore connect claude` or `lore connect codex` wires one.');
    return;
  }
  if (!server.isAgentId(id)) fail(`unknown agent "${id}": use claude or codex`);
  let planned = plan(server, { sync: true, agents: [id] });
  if (!server.isAgentId(settingsOf(planned.root).agent)) planned = plan(server, { sync: true, agents: [id], defaultAgent: id });
  console.log(`LORE ${version} · connect ${id} · ${nameOf(server, planned.root)}`);
  const changed = carryOut(server, planned);
  console.log(changed ? `${server.AGENT_NAMES[id]} is connected: its sessions start with the board brief.` : `${server.AGENT_NAMES[id]} was already connected.`);
  if (changed) for (const step of planned.next) console.log(`Then: ${step}`);
}

/**
 * `lore memory seed|check <dir>`: Claude Code's memory folder as a hub of
 * policy areas (lore/policies/memory.md §0), with the repository's own copy
 * of the guard. Seeding also turns on the guard's hook.
 */
async function memory() {
  const server = await loadServer();
  const [action, dir] = positionals;
  if (!['seed', 'check'].includes(action) || !dir) fail('usage: lore memory seed|check <memory-dir>   (Claude Code: the folder holding its MEMORY.md)');
  const config = configOf(server);
  const script = [path.join(config.mainRoot, 'lore', 'scripts', 'provider-memory.mjs'), path.join(suiteDir, 'scripts', 'provider-memory.mjs')].find((f) => existsSync(f));
  const folder = path.resolve(dir);
  const run = spawnSync(process.execPath, [script, action === 'seed' ? 'init' : 'check', folder, '--repo', config.mainRoot], { stdio: 'inherit' });
  if (action === 'seed' && run.status === 0) {
    try {
      const planned = server.planInit({ cwd: config.mainRoot, suiteDir, packageDir: root, sync: true, agents: ['claude'], claudeMemory: folder.split(path.sep).join('/') });
      server.applyPlan(planned);
      console.log('memory: the guard now checks each memory write (a Claude Code hook in .claude/settings.local.json).');
    } catch (err) {
      console.log(`memory: seeded, but the guard's hook was not added: ${err.message}`);
    }
  }
  process.exit(run.status ?? 1);
}

/**
 * The owner, as the profile commands reach them: a real terminal (stdin and
 * stdout both), or none. Nothing stands in for it: no flag, no environment
 * variable, no piped answer.
 */
function ownerGate() {
  return {
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    async ask(question) {
      const { createInterface } = await import('node:readline/promises');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    },
    say(lines) {
      for (const line of lines) console.log(line);
    },
  };
}

/** After the lock or a suspension changes: the agents' files carry the new staff block. */
function regenerate(server, repo) {
  try {
    const planned = server.planInit({ cwd: repo, suiteDir, packageDir: root, sync: true });
    if (!server.pending(planned)) return;
    server.applyPlan(planned);
    console.log(`Regenerated ${changedPaths(planned).join(', ')}: the agents read the new staff from their next session.`);
  } catch (err) {
    console.log(`The agents' files weren't regenerated (${err.message}): \`lore sync\` does it.`);
  }
}

const READING = ['list', 'show', 'validate', 'resolve', 'status'];
const ACTS = ['hire', 'new', 'review', 'approve', 'activate', 'remove', 'upgrade', 'rollback', 'suspend', 'unsuspend'];

/**
 * `lore profile …`: the profiles and professionals this repository can see,
 * in LORE's catalog and its own lore/profiles/; what the ones project.json
 * hires add up to; drafting a new one (lore/policies/profiles.md,
 * hud/server/profiles/authoring.ts); and the acts that put them to work
 * (review, approve, activate, remove, upgrade, rollback, suspend,
 * unsuspend). The acts that change what's active need the owner at a
 * terminal (hud/server/profiles/lifecycle.ts).
 */
/**
 * `lore probe`: the repository's fingerprints, for an agent to read and
 * propose from (docs/plans/chat-and-probe.md, part 1). It needs no install,
 * and writes nothing.
 */
async function probe() {
  const server = await loadServer();
  const [action, ...rest] = positionals;
  if (action === undefined) {
    let bundle;
    try {
      bundle = server.probeRepo(target().repo, { catalogDir, suiteDir });
    } catch (err) {
      fail(err.message);
    }
    if (flag('--json')) {
      console.log(JSON.stringify(bundle, null, 2));
      return;
    }
    console.log(`LORE ${version} · probe · ${bundle.repo}`);
    for (const line of server.describeProbe(bundle)) console.log(line);
    return;
  }
  const PROBE_ACTIONS = ['propose', 'show', 'choose', 'apply'];
  if (!PROBE_ACTIONS.includes(action)) fail(`unknown probe command "${action}": use ${PROBE_ACTIONS.join(', ')}, or \`lore probe\` alone to read the repository`);
  const config = configOf(server);
  // Reading needs no install (Q7); a proposal, a choice and cards are LORE's records, so they do.
  if (!existsSync(path.join(config.mainRoot, 'lore')) || !existsSync(config.dataDir)) {
    fail(`LORE isn't installed in ${config.repoName}: \`lore probe\` reads it without an install, but recording a proposal needs one (\`lore init\`).`);
  }
  const by = option('--by');
  if (action === 'show') {
    const latest = server.latestProposal(config.dataDir);
    if (flag('--json')) {
      console.log(JSON.stringify(latest?.proposal ?? null, null, 2));
      return;
    }
    console.log(`LORE ${version} · probe show · ${config.repoName}`);
    if (!latest) {
      console.log('No proposal yet: an agent reads `lore probe` and records one (lore/policies/profiles.md §2).');
      return;
    }
    for (const line of server.describeProposal(latest.proposal)) console.log(line);
    const left = server.unchosen(latest.proposal);
    if (left) console.log(`\n${left} still to choose: the owner chooses in the HUD's Staff panel, or tells an agent, which records it.`);
    return;
  }
  console.log(`LORE ${version} · probe ${action} · ${config.repoName}`);
  let outcome;
  if (action === 'propose') {
    if (rest.length) fail('usage: lore probe propose --by <your agent id> [--file <proposal.json>]   (the proposal is JSON on stdin without --file)');
    const file = option('--file');
    if (!file && process.stdin.isTTY) fail('the proposal is JSON: give it on stdin, or with --file <path> (lore/policies/profiles.md §2).');
    let text;
    try {
      text = file ? readFileSync(path.resolve(file), 'utf8') : readFileSync(0, 'utf8');
    } catch (err) {
      fail(`couldn't read the proposal: ${err.message}`);
    }
    let raw;
    try {
      raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (err) {
      fail(`the proposal isn't JSON: ${err.message}`);
    }
    let units;
    try {
      units = server.loadRepoUnits({ repo: target().repo, catalogDir, suiteDir });
    } catch {
      units = undefined;
    }
    outcome = server.recordProposal(config.dataDir, config.mainRoot, raw, by, new Date(), units);
  } else if (action === 'choose') {
    const [id, choice] = rest;
    if (!id || !choice || rest.length > 2) fail('usage: lore probe choose <id> hire|rules|later --by <your agent id>');
    outcome = server.chooseProfessional(config.dataDir, id, choice, by);
  } else {
    if (rest.length) fail('usage: lore probe apply --by <your agent id> [--area <key>] [--journal <file>]');
    outcome = await server.applyProbe(config, by, { area: option('--area'), journal: option('--journal') });
  }
  for (const line of outcome.lines) console.log(line);
  if (!outcome.ok) process.exit(1);
}

async function profile() {
  const server = await loadServer();
  const [action = 'list', ...names] = positionals;
  if (![...READING, ...ACTS].includes(action)) fail(`unknown profile command "${action}": use ${[...READING, ...ACTS].join(', ')}`);
  let set;
  try {
    set = server.loadRepoUnits({ repo: target().repo, catalogDir: path.join(root, 'suite', 'catalog'), suiteDir });
  } catch (err) {
    fail(err.message);
  }
  const find = (name) =>
    server.lookupUnit(set, name) ?? fail(`no profile or professional "${name}" in ${set.labels.project}/ or LORE's catalog; \`lore profile list\` shows what there is`);
  if (action === 'show') {
    if (names.length !== 1) fail('usage: lore profile show <id>[@<version>]');
    for (const line of server.describeUnit(find(names[0]), set)) console.log(line);
    return;
  }
  if (action === 'resolve') {
    const project = server.readProject(set.projectDir, set.labels.project, set.reserved);
    const resolution = server.resolveProfiles(set, project);
    if (flag('--json')) console.log(JSON.stringify(resolution, null, 2));
    else {
      console.log(`LORE ${version} · profile resolve · ${nameOf(server, set.root)}`);
      for (const line of server.describeResolution(resolution, project.exists).lines) console.log(line);
    }
    if (!resolution.clean) process.exit(1);
    return;
  }
  console.log(`LORE ${version} · profile ${action} · ${nameOf(server, set.root)}`);
  if (action === 'status') {
    const { lines, ok } = server.describeStatus(set);
    for (const line of lines) console.log(line);
    if (!ok) process.exit(1);
    return;
  }
  if ((action === 'approve' || action === 'activate') && flag('--ask')) {
    await ask(server, set, action, names);
    return;
  }
  if (flag('--wait')) fail('--wait goes with --ask: `lore profile approve PROFILE-ID --ask --wait --by YOUR-ID`');
  if (ACTS.includes(action)) {
    const one = () => {
      if (names.length !== 1) fail(`usage: lore profile ${action} <id>[@<version>]`);
      return names[0];
    };
    const act = { set, gate: ownerGate(), suiteDir };
    const outcome =
      action === 'hire' ? server.hireProfiles(act, names)
      : action === 'new' ? await server.newProfileUnit(act, names[0], { by: option('--by'), extends: option('--extends'), profile: flag('--profile'), version: option('--version'), from: option('--from'), title: option('--title') })
      : action === 'review' ? await server.review(act, one(), { by: option('--by'), verdict: option('--verdict'), note: option('--note') })
      : action === 'approve' ? await server.approve(act, names)
      : action === 'activate' ? await server.activate(act)
      : action === 'remove' ? await server.removeProfile(act, one())
      : action === 'upgrade' ? await server.upgrade(act, one(), option('--to'))
      : action === 'rollback' ? await server.rollback(act, names[0])
      : action === 'suspend' ? await server.suspend(act, one(), { by: option('--by'), reason: option('--reason') })
      : await server.unsuspend(act, one(), { reason: option('--reason') });
    for (const line of outcome.lines) console.log(line);
    if (outcome.regenerate) regenerate(server, set.root);
    if (!outcome.ok) process.exit(1);
    return;
  }
  if (action === 'list') {
    for (const line of server.describeList(set, set.labels)) console.log(line);
    return;
  }
  const { lines, failed } = server.validateHere(set, names.length ? [...new Set(names.map(find))] : undefined);
  for (const line of lines) console.log(line);
  if (failed) process.exit(1);
}

/**
 * `lore profile approve [<id>…] --ask` and `lore profile activate --ask`: an
 * agent brings the decision to the owner HUD as a request; it decides
 * nothing itself (docs/plans/chat-and-probe.md, part 2). `--wait` waits
 * for the owner's answer, ten minutes at most.
 */
async function ask(server, set, action, names) {
  const config = configOf(server);
  if (action === 'activate' && names.length) fail('usage: lore profile activate --ask --by <your id> [--note <why>] [--wait]');
  const asked = action === 'approve' ? server.askApprove(config.dataDir, set, names, option('--by'), option('--note')) : server.askActivate(config.dataDir, set, option('--by'), option('--note'));
  for (const line of asked.lines) console.log(line);
  if (!asked.ok) process.exit(1);
  if (!asked.ids.length) return;
  // Where the owner answers: the owner HUD, if one is open, else how to open it.
  const { live } = await server.findHud({ repo: target().repo, data: target().data }).catch(() => ({ live: null }));
  const meta = live ? await server.getJson(`${live.url}/api/meta`).catch(() => null) : null;
  console.log(
    meta?.owner
      ? 'The owner HUD is open: the request is at the top of its Staff panel. Tell the owner it is waiting there.'
      : 'No owner HUD is open. Tell the owner: run `lore hud --owner` in your own terminal; the request is at the top of the Staff panel.',
  );
  if (!flag('--wait')) return;
  const ms = Number(process.env.LORE_WAIT_MS) || server.WAIT_MS;
  console.log(`Waiting for the owner's answer (${Math.round(ms / 60000) || '<1'} min at most)…`);
  const load = () => server.loadRepoUnits({ repo: target().repo, catalogDir, suiteDir });
  const answered = await server.waitForRequests(config.dataDir, asked.ids, load, ms);
  for (const r of answered) console.log(server.answerOf(r));
  const done = answered.every((r) => r.state === 'approved' || r.state === 'activated');
  if (done && action === 'activate') regenerate(server, set.root);
  if (!done) process.exit(1);
}

const TASK_ACTIONS = ['open', 'show', 'status', 'check', 'review', 'rescope', 'conflict', 'close', 'migrate'];

/**
 * `lore task …`: the hired staff applied to one piece of work
 * (hud/server/profiles/tasks.ts). Records live in the data folder's tasks/,
 * private like the board. The owner's acts on a task (dropping a role,
 * deciding its scope, settling a conflict raised in it, a review signed as
 * the owner) need a terminal, as the profile acts do.
 */
async function task() {
  const server = await loadServer();
  const [action, id, ...rest] = positionals;
  if (!TASK_ACTIONS.includes(action)) fail(`usage: lore task ${TASK_ACTIONS.join('|')} …   (\`lore help\` lists each)`);
  let set;
  let config;
  try {
    config = server.resolveConfig(target().repo, target().data);
    set = server.loadRepoUnits({ repo: target().repo, catalogDir, suiteDir });
  } catch (err) {
    fail(err.message);
  }
  const act = { set, gate: ownerGate(), tasksDir: server.tasksDirOf(config), boardPath: config.boardPath, here: config.repoRoot };
  const need = () => id ?? fail(`usage: lore task ${action} <id> …`);
  const by = option('--by');
  if (action !== 'show') console.log(`LORE ${version} · task ${action}${id ? ` ${id}` : ''} · ${nameOf(server, set.root)}`);
  const outcome =
    action === 'open' ? await server.openTask(act, { id, card: option('--card'), paths: option('--paths'), kind: option('--kind'), add: option('--add'), by })
    : action === 'show' ? server.showTask(act, id)
    : action === 'status' ? await server.setTaskStatus(act, need(), rest[0], rest[1], { by, evidence: option('--evidence'), reason: option('--reason') })
    : action === 'check' ? await server.checkTask(act, need(), { by })
    : action === 'review' ? await server.reviewTask(act, need(), { as: option('--as'), by, verdict: option('--verdict'), note: option('--note') })
    : action === 'rescope' ? await server.rescopeTask(act, need(), { paths: option('--paths'), kind: option('--kind'), noKind: flag('--no-kind'), add: option('--add'), drop: option('--drop'), by })
    : action === 'conflict' ? await server.taskConflict(act, need(), { ends: rest, note: option('--note'), by, settle: option('--settle') })
    : action === 'close' ? await server.closeTask(act, need(), { by })
    : await server.migrateTask(act, need(), { by });
  for (const line of outcome.lines) console.log(line);
  if (!outcome.ok) process.exit(1);
}

/**
 * The agents' session-start hook. Keeps LORE's generated files current,
 * starts the HUD (unless config.json says "autostart": false), and prints the
 * brief, which the agent reads. It must never fail or stall a session, so
 * each step reports instead of throwing.
 */
async function session() {
  const server = await loadServer();
  const { repo } = target();
  const notes = [];
  const refresh = (planned, where = '') => {
    if (!server.pending(planned)) return;
    server.applyPlan(planned);
    notes.push(`LORE regenerated ${where}${changedPaths(planned).join(', ')} to match lore/LORE.md and the repository.`);
  };
  try {
    refresh(server.planInit({ cwd: repo, suiteDir, packageDir: root, sync: true }));
    const { here, main } = server.locate(repo);
    if (here !== main) {
      refresh(server.planWorktree({ cwd: here }), 'in this worktree ');
    } else {
      // Worktrees git made without LORE's hook (core.hooksPath, or made before it) get set up here.
      for (const dir of server.checkouts(main).slice(1)) {
        if (existsSync(path.join(dir, 'lore', 'LORE.md'))) continue;
        try {
          refresh(server.planWorktree({ cwd: dir }), `the worktree ${slashed(path.relative(main, dir))}: `);
        } catch {
          // not ours to set up (its own lore/, or not a worktree any more)
        }
      }
    }
  } catch (err) {
    if (!(err instanceof server.InitError)) notes.push(`LORE could not refresh its files: ${err.message}`);
  }
  try {
    const { config, live } = await server.findHud({ repo });
    if (!live && config.autostart && !process.env.CI) await startBackground({ repo, waitMs: 4000 });
  } catch (err) {
    notes.push(`The HUD did not start: ${err.message.split('\n')[0]}`);
  }
  try {
    console.log(await server.brief({ repo, cli: cliFor(server, repo) }));
  } catch (err) {
    console.log(`LORE board brief unavailable: ${err.message}`);
  }
  for (const note of notes) console.log(note);
}

/** The linked worktrees' plans, one by one (a worktree LORE can't set up says why). */
function eachWorktree(server, main, dirs, run) {
  let changed = false;
  for (const dir of dirs) {
    const name = slashed(path.relative(main, dir));
    let planned;
    try {
      planned = server.planWorktree({ cwd: dir });
    } catch (err) {
      console.log(`Worktree ${name}: ${err.message}`);
      continue;
    }
    console.log(`Worktree ${name}:`);
    changed = run(planned) || changed;
  }
  return changed;
}

/**
 * `lore worktree`: set up the linked worktree this runs in. The git hook runs
 * it as `lore worktree --hook <old HEAD> <new HEAD> <1 for a branch checkout>`
 * after git makes a worktree or checks out a branch; then it is quiet, and
 * does nothing in the main checkout or when LORE isn't installed.
 */
async function worktree() {
  // A hook's environment points git at the checkout that ran it; LORE's own git calls look up others.
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR']) delete process.env[name];
  const server = await loadServer();
  const hook = flag('--hook');
  if (hook && positionals[2] === '0') return; // a file checkout, not a branch
  let planned;
  try {
    planned = server.planWorktree({ cwd: target().repo });
  } catch (err) {
    if (hook) return;
    fail(err.message);
  }
  if (hook) {
    if (!server.pending(planned)) return;
    server.applyPlan(planned);
    console.log(`LORE: this worktree is set up; agents here read LORE from ${slashed(planned.main)}.${planned.next.length ? ' Codex: trust this folder and its hook (/hooks) once.' : ''}`);
    return;
  }
  console.log(`LORE ${version} · worktree · ${slashed(planned.root)}`);
  const changed = carryOut(server, planned);
  console.log(changed ? 'This worktree is set up.' : 'This worktree is current.');
  if (changed) for (const step of planned.next) console.log(`Then: ${step}`);
}

/**
 * `lore update`, run by a newer LORE (`npx @dall337/lore@latest update`):
 * the runtime, launchers, generated files and hooks, in every checkout. The
 * owner's lore/ is left as it is; what the new suite has that it doesn't is
 * listed.
 */
async function update() {
  const server = await loadServer();
  const repo = target().repo;
  const planned = plan(server, { sync: true });
  const own = path.resolve(root) === path.resolve(planned.main, '.lore', 'runtime');
  console.log(`LORE ${version} · update · ${nameOf(server, planned.root)}${flag('--dry-run') ? ' · dry run: nothing is written' : ''}`);
  if (own) console.log('  note  this is the repository’s own copy of LORE (.lore/runtime/); to upgrade it, run `npx @dall337/lore@latest update`');
  const runtimeChanged = planned.changes.some((c) => c.group === '.lore/runtime/' && c.kind !== 'unchanged');
  let changed = carryOut(server, planned);
  changed = eachWorktree(server, planned.main, server.checkouts(planned.main).slice(1), (wt) => carryOut(server, wt)) || changed;

  // A running HUD still runs the old code: restart it on the new one.
  if (runtimeChanged && !flag('--dry-run')) {
    const { live } = await server.findHud({ repo }).catch(() => ({ live: null }));
    const meta = live ? await server.getJson(`${live.url}/api/meta`).catch(() => null) : null;
    if (live && meta?.owner) {
      console.log(`The owner HUD (pid ${live.pid}) still runs the LORE it started with: Ctrl+C in its terminal, then \`lore hud --owner\`, restarts it on ${version}.`);
    } else if (live) {
      await server.stopHud({ repo });
      const started = await startBackground({ repo, waitMs: 6000 }).catch(() => null);
      console.log(started?.live ? `HUD restarted on LORE ${version} → ${started.live.url}` : 'HUD stopped; `lore hud` starts it again.');
    }
  }
  const drift = server.suiteDrift(planned.main, suiteDir);
  if (drift.differ.length || drift.missing.length) {
    const missing = drift.missing.length ? ` and ${drift.missing.length} of its files are not in lore/ (${drift.missing.slice(0, 3).join(', ')}${drift.missing.length > 3 ? ', …' : ''})` : '';
    console.log(`lore/ is yours, so update leaves it: ${drift.differ.length} file(s) differ from LORE ${version}'s suite${missing}. Compare with ${slashed(suiteDir)}.`);
  }
  console.log(changed ? (flag('--dry-run') ? 'Run it again without --dry-run to make these changes.' : 'Updated.') : 'Everything LORE generates is current.');
  const offer = probeOffer(server, planned.main);
  if (offer) console.log(offer);
  if (!flag('--dry-run')) await offerShortcut(server, planned.main);
}

/**
 * What `lore update` says when nothing is hired: the proposal waiting for the
 * owner, or the probe an agent can run (docs/plans/chat-and-probe.md, part 1).
 */
function probeOffer(server, main) {
  try {
    if (!server.staffless(server.loadRepoUnits({ repo: main, catalogDir, suiteDir }))) return null;
    const latest = server.latestProposal(server.resolveConfig(main).dataDir);
    const left = latest ? server.unchosen(latest.proposal) : 0;
    if (latest && left) return `Proposed staff: ${left} still to choose, in the HUD's Staff panel (\`lore hud\`), or tell an agent your choice.`;
    if (latest) return null;
    return 'Nothing is hired here. An agent can probe this repository and propose the professionals its work could use: ask it to run `lore probe` (lore/policies/profiles.md §2).';
  } catch {
    return null;
  }
}

/**
 * `lore uninstall`: remove what init added (hud/server/uninstall.ts). The
 * owner's adapted lore/ and board stay unless --all, which asks first.
 */
async function uninstall() {
  const server = await loadServer();
  const repo = target().repo;
  const all = flag('--all');
  const dryRun = flag('--dry-run');
  let main;
  try {
    ({ main } = server.locate(repo));
  } catch (err) {
    fail(err.message);
  }
  if (all && !dryRun && !flag('--yes')) {
    if (!process.stdin.isTTY) fail('--all also deletes your adapted lore/ and the board (.lore/board.json); add --yes to confirm. Journals are never deleted.');
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('? --all also deletes your adapted lore/ and the board (.lore/board.json). Journals stay. Type "yes" to go on: ');
    rl.close();
    if (answer.trim().toLowerCase() !== 'yes') fail('nothing removed.');
  }
  console.log(`LORE ${version} · uninstall · ${nameOf(server, main)}${dryRun ? ' · dry run: nothing is removed' : ''}`);
  // The HUD runs from .lore/runtime/: stop it first.
  if (!dryRun) {
    const stopped = await server.stopHud({ repo }).catch(() => null);
    if (stopped) console.log(`  ✓ HUD stopped (was ${stopped.url})`);
  }
  const settings = settingsOf(main);
  // The owner HUD's shortcut is outside the repository: LORE made it, so LORE removes it.
  const shortcutFile = settings.shortcut && typeof settings.shortcut.file === 'string' ? settings.shortcut.file : null;
  if (shortcutFile && server.isLoreShortcut(shortcutFile) && existsSync(shortcutFile)) {
    if (dryRun) console.log(`  would remove the owner HUD's shortcut: ${shortcutFile}`);
    else if (server.removeShortcut(shortcutFile)) console.log(`  ✓ removed the owner HUD's shortcut: ${shortcutFile}`);
  }
  const memory = settings.memory?.claude;
  const codex = Array.isArray(settings.agents) && settings.agents.includes('codex');
  let plans;
  try {
    plans = server.planUninstall({ cwd: repo, suiteDir, all });
  } catch (err) {
    fail(err.message);
  }
  let changed = false;
  for (const [i, planned] of plans.entries()) {
    if (i > 0) {
      if (!server.pending(planned)) continue;
      console.log(`Worktree ${slashed(path.relative(main, planned.root))}:`);
    }
    changed = carryOut(server, planned) || changed;
  }
  if (!changed) console.log('Nothing of LORE’s to remove here.');
  else if (dryRun) console.log('Run it again without --dry-run to remove these.');
  else console.log('LORE is uninstalled.');
  const outside = [...(memory ? [`Claude's memory folder (${memory})`] : []), ...(codex ? ["Codex's folder and hook trust (/hooks in Codex)"] : [])];
  if (outside.length) console.log(`Outside the repository, left alone: ${outside.join('; ')}.`);
}

const USAGE = `lore ${version}

  lore init       install LORE in this repository, privately, wire the agents it finds, offer the profiles its files point to, and hand off to the default one
  lore sync       regenerate the files LORE generates, after editing lore/LORE.md
  lore check      report generated files that are missing or stale (exit 1)
  lore update     refresh LORE's runtime and generated files: run the new version (npx @dall337/lore@latest update)
  lore uninstall  remove what init added; keeps your adapted lore/ and board unless --all (journals always stay)
  lore connect    wire an agent: lore connect claude · lore connect codex (alone: which are wired)
  lore memory     lore memory seed <dir>: shape Claude Code's memory folder as LORE's hub (check: verify it)
  lore mode       how the owner works: chat (agents run LORE's commands and explain) or commands (the owner runs them); alone: which
  lore shortcut   a shortcut that opens the owner HUD in a terminal: desktop, start (Windows), menu (Linux) · remove; alone: where it is
  lore profile    the profiles and professionals here and in LORE's catalog: list · show <id> · validate (exit 1 on an error)
                  · resolve [--json]: what lore/profiles/project.json hires adds up to (exit 1 unless it resolves cleanly)
                  · status: the lock, its roles, drift, and what waits for the owner
                  · hire <profile>[@<version>] …: add it to lore/profiles/project.json (a plan change; nothing is active until the owner activates)
                  · new <id> [--extends <professional>] [--profile] [--from <id@version> --version <x.y.z>] --by <agent-id>: a draft in lore/profiles/
                  · review <id> --by <agent-id> --verdict pass|changes · suspend <id> --by <agent-id> --reason <text>
                  · upgrade <profile> [--to <version>]: the requirement diff (the owner switches project.json at a terminal)
                  · the owner, at a terminal: approve [<id>…] · activate · remove <profile> · rollback [<digest>] · unsuspend <id>
                    (approve and activate also in the owner HUD: lore hud --owner)
                  · an agent asks for them: approve [<id>…] --ask --by <agent-id> · activate --ask --by <agent-id>
                    (a request in the owner HUD; [--note <why>]; --wait waits for the answer, 10 min at most)
  lore task       the hired staff applied to one piece of work (records in .lore/tasks/, private)
                  · open [<id>] --paths <globs> [--kind <k>] [--add <roles>] [--card <card-id>] --by <agent-id>: what applies, and the claim suffix
                  · show [<id>]: every task, or one with each item's text and status
                  · status <id> <item> satisfied|failed|blocked|n/a|excepted|pending --by <agent-id> [--evidence <where>] [--reason <text>]
                  · check <id> --by <agent-id>: run its built-in checks here and record what they find (exit 1 if one fails)
                  · review <id> --as <role> --by <agent-id> --verdict pass|changes [--note <text>]: from someone who didn't work on it (D2)
                  · rescope <id> [--paths <globs>] [--kind <k> | --no-kind] [--add <roles>] --by <agent-id>
                  · conflict <id> <role-or-item> <role-or-item> --note <text> --by <agent-id>: blocks those roles until the owner decides
                  · close <id> --by <agent-id>: refuses while a must is open · migrate <id> --by <agent-id>: move it to the current lock
                  · the owner, at a terminal: rescope <id> [--drop <roles>] --by owner · conflict <id> --settle <n> --note <decision> --by owner
  lore probe      a repository's fingerprints, for an agent to propose what kind it is and the professionals it could hire
                  (README, manifests and their dependencies, folders, docs, CI, its own rules; no install needed; writes nothing; --json)
                  · propose --by <agent-id> [--file <json>]: record what you make of it (JSON on stdin without --file; lore/policies/profiles.md §2)
                  · show [--json]: the proposal and the owner's choices · choose <id> hire|rules|later --by <agent-id>: record the owner's choice
                  · apply --by <agent-id> [--area <key>] [--journal <file>]: the hires become cards on the board, in that area and linked to that journal (research starts when the owner asks)
  lore worktree   set up the linked worktree you're in (git's hook does this for new ones)
  lore hud        open the HUD for a repository (starts it in the background, or reopens it)
  lore hud --owner  the owner, in your own terminal: run the HUD here, with a browser tab that can approve and activate profiles
  lore hud status say whether this repository's HUD is running, and where
  lore hud stop   stop it
  lore brief      print the board summary for an agent

  --repo <path>   the repository (default: the current folder)
  --dry-run      init, sync: list what would change and write nothing
  --commit       init: share lore/ through the repository (rules in .gitignore, not .git/info/exclude)
  --agents <ids> init: wire exactly these (claude,codex or none) instead of looking for them
  --profiles <ids> init: select these profiles to hire (game, or game@1.0.0; comma-separated); the owner approves and activates them
  --core-only    init: hire no profile, and don't ask
  --yes          init: take the defaults without asking (never hires a profile; in a terminal, starts the default agent) · uninstall --all: don't ask
  --all          uninstall: also your adapted lore/ and the board (never journals)
  --data <dir>   keep the board and settings outside the repository (default <main checkout>/.lore)
  --port <n>     exact port (default: the repository's own stable port)
  --no-open      don't open the browser · init: don't start and open the HUD at the end (sessions start it)
  --foreground   keep the HUD in this terminal (Ctrl+C stops it)
  --owner        hud: the owner HUD, in your own terminal (Ctrl+C stops it; Enter opens a new owner tab)`;

if (command === 'init' || command === 'sync') {
  await install(command === 'sync');
} else if (command === 'check') {
  await check();
} else if (command === 'connect') {
  await connect();
} else if (command === 'memory') {
  await memory();
} else if (command === 'profile') {
  await profile();
} else if (command === 'task') {
  await task();
} else if (command === 'session') {
  await session();
} else if (command === 'worktree') {
  await worktree();
} else if (command === 'update') {
  await update();
} else if (command === 'uninstall') {
  await uninstall();
} else if (command === 'hud' && sub === 'status') {
  await status();
} else if (command === 'hud' && sub === 'stop') {
  await stop();
} else if (command === 'hud') {
  await (flag('--owner') ? ownerHud() : flag('--foreground') ? foreground() : background());
} else if (command === 'probe') {
  await probe();
} else if (command === 'mode') {
  await mode();
} else if (command === 'shortcut') {
  await shortcut();
} else if (command === 'brief') {
  const { brief } = await loadServer();
  // A brief must never block a session: report and exit 0.
  try {
    console.log(await brief({ ...target(), cli: cliFor(await loadServer(), target().repo) }));
  } catch (err) {
    console.log(`LORE board brief unavailable: ${err.message}`);
  }
} else if (!command || command === '--help' || command === '-h' || command === 'help') {
  console.log(USAGE);
} else if (command === '--version' || command === '-v') {
  console.log(version);
} else {
  fail(`unknown command "${command}"\n\n${USAGE}`);
}
