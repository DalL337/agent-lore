// LORE Board: a VS Code status-bar button that opens this repository's LORE
// HUD as the owner HUD, the full HUD with its staff actions.
// Install or update: `node vscode/install.mjs` from a LORE checkout
// (vscode/README.md).
//
// Click → run `node .lore/lore.mjs hud --owner` in a VS Code terminal whose
// process is Node itself. A real terminal, opened by the owner's own click,
// is what LORE asks before a HUD may approve and activate for the owner
// (`lore hud --owner` refuses without one; an agent's shell never has one).
// LORE takes over from any background HUD on the same address, then opens
// the browser tab that can act. The owner link goes only to the browser,
// never into the terminal's output.
// Click again while that terminal runs → Enter in it: LORE opens a new owner
// tab, and the tab before stops acting for the owner.
// Close the terminal (or Stop Server) → the owner HUD stops; agents'
// sessions start a background HUD again.
//
// It began as a private button in one adopting repository (0.1 to 0.3).
// Before 0.3.0 it ran `lore hud` with no terminal, which only ever reached
// the plain HUD, with no staff actions.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

/**
 * Where Node is. VS Code started from a desktop launcher often has a PATH
 * without the user's shell additions, so a Node installed through nvm is not
 * on it. Look on PATH, then in nvm's folder; null means use VS Code's own
 * runtime as Node.
 */
function findNode() {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  const nvm = process.env.NVM_DIR || path.join(os.homedir(), '.nvm');
  const versions = path.join(nvm, 'versions', 'node');
  try {
    const wanted = fs.readFileSync(path.join(nvm, 'alias', 'default'), 'utf8').trim().replace(/^v/, '');
    const installed = fs
      .readdirSync(versions)
      .filter((v) => fs.existsSync(path.join(versions, v, 'bin', exe)))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const pick = installed.filter((v) => v.replace(/^v/, '').startsWith(wanted)).pop() ?? installed.pop();
    if (pick) return path.join(versions, pick, 'bin', exe);
  } catch {
    // no nvm here
  }
  return null;
}

const NAME = 'LORE Board';
const TERMINAL = 'LORE owner HUD';
const IDLE = '$(project) Board';
const LIVE = '$(shield) Board';
const TIMEOUT_MS = 30_000;

function activate(context) {
  // LORE's launcher exists only in the main checkout; linked worktrees have none.
  const root = (vscode.workspace.workspaceFolders ?? [])
    .map((folder) => folder.uri.fsPath)
    .find((dir) => fs.existsSync(path.join(dir, '.lore', 'lore.mjs')));
  if (!root) return;
  vscode.commands.executeCommand('setContext', 'loreBoard.available', true);

  const node = findNode();
  const launcher = path.join(root, '.lore', 'lore.mjs');
  // No Node found: VS Code's own binary runs the script as Node.
  const runtime = node ?? process.execPath;
  const runtimeEnv = node ? undefined : { ELECTRON_RUN_AS_NODE: '1' };

  /** Run LORE's launcher with no terminal; resolves with its output, rejects with its last line. */
  const lore = (...args) =>
    new Promise((resolve, reject) => {
      execFile(
        runtime,
        [launcher, ...args, '--repo', root],
        {
          cwd: root,
          windowsHide: true,
          timeout: TIMEOUT_MS,
          env: runtimeEnv ? { ...process.env, ...runtimeEnv } : process.env,
        },
        (error, stdout, stderr) => {
          const output = `${stdout}${stderr}`.trim();
          if (error) reject(new Error(output.split('\n').pop() || error.message));
          else resolve(output);
        },
      );
    });

  const item = vscode.window.createStatusBarItem('loreBoard', vscode.StatusBarAlignment.Left, 0);
  item.name = NAME;
  item.command = 'loreBoard.open';
  item.show();

  /** The owner HUD's terminal this window started, while its process runs. */
  let owner = null;
  const running = () => owner !== null && owner.exitStatus === undefined;

  function show() {
    if (running()) {
      item.text = LIVE;
      item.tooltip = `${NAME}: the owner HUD is running in the "${TERMINAL}" terminal. Click for a new owner tab (the one before stops acting for you).`;
    } else {
      item.text = IDLE;
      item.tooltip = `${NAME}: open the owner HUD, the full LORE HUD, able to approve and activate staff`;
    }
  }
  show();

  function open() {
    if (running()) {
      // LORE's owner HUD reads Enter as "open a new owner tab".
      owner.sendText('', true);
      owner.show(true);
      return;
    }
    if (owner) owner.dispose(); // a finished run whose output is still on screen
    owner = vscode.window.createTerminal({
      name: TERMINAL,
      shellPath: runtime,
      shellArgs: [launcher, 'hud', '--owner', '--repo', root],
      cwd: root,
      env: runtimeEnv,
      iconPath: new vscode.ThemeIcon('shield'),
      isTransient: true,
    });
    owner.show(true);
    show();
  }

  async function stop() {
    if (running()) {
      owner.dispose();
      owner = null;
      show();
      vscode.window.showInformationMessage(`${NAME}: owner HUD stopped. Agents' sessions start a background HUD again.`);
      return;
    }
    try {
      const output = await lore('hud', 'stop');
      vscode.window.showInformationMessage(output.split('\n').pop() || `${NAME}: HUD stopped.`);
    } catch (err) {
      vscode.window.showErrorMessage(`${NAME}: the HUD did not stop: ${err.message}`);
    }
  }

  context.subscriptions.push(
    item,
    vscode.commands.registerCommand('loreBoard.open', open),
    vscode.commands.registerCommand('loreBoard.stop', stop),
    vscode.window.onDidCloseTerminal((closed) => {
      if (closed === owner) owner = null;
      show();
    }),
    vscode.window.onDidChangeTerminalState?.(() => show()) ?? { dispose() {} },
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
