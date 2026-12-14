// LORE Board, the VS Code extension in vscode/: its button and terminal
// against a stand-in `vscode` module, its manifest, and the VSIX its
// installer writes. Runs with `npm test`, no VS Code needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { manifestOf, vsixEntries, zip } from '../install.mjs';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const extensionPath = require.resolve('../extension.js');

/** A stand-in for the parts of the `vscode` API the extension uses. */
function fakeVscode(folders) {
  const made = [];
  const closeHandlers = [];
  const registered = {};
  const log = [];
  const api = {
    made,
    registered,
    log,
    item: null,
    close: (t) => closeHandlers.forEach((f) => f(t)),
    StatusBarAlignment: { Left: 1, Right: 2 },
    ThemeIcon: class {
      constructor(id) {
        this.id = id;
      }
    },
    workspace: { workspaceFolders: folders.map((fsPath) => ({ uri: { fsPath } })) },
    commands: {
      executeCommand: (...args) => log.push(['exec', ...args]),
      registerCommand: (id, fn) => {
        registered[id] = fn;
        return { dispose() {} };
      },
    },
    window: {
      createStatusBarItem: (id, alignment, priority) => {
        api.item = { id, alignment, priority, shown: false, show() { this.shown = true; }, dispose() {} };
        return api.item;
      },
      createTerminal: (opts) => {
        const t = {
          opts,
          sent: [],
          shown: 0,
          disposed: false,
          exitStatus: undefined,
          sendText(text, enter) { this.sent.push([text, enter]); },
          show() { this.shown += 1; },
          dispose() { this.disposed = true; },
        };
        made.push(t);
        return t;
      },
      onDidCloseTerminal: (fn) => {
        closeHandlers.push(fn);
        return { dispose() {} };
      },
      onDidChangeTerminalState: () => ({ dispose() {} }),
      showInformationMessage: (m) => log.push(['info', m]),
      showErrorMessage: (m) => log.push(['error', m]),
    },
  };
  return api;
}

/** Load the extension fresh against `vscode`, and activate it. */
function activateWith(vscode) {
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'vscode' ? vscode : original.call(this, request, ...rest);
  };
  try {
    delete require.cache[extensionPath];
    const ext = require(extensionPath);
    const context = { subscriptions: [] };
    ext.activate(context);
    return context;
  } finally {
    Module._load = original;
  }
}

/** A folder that looks like a repository with LORE installed. */
function loreRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'lore-board-test-'));
  mkdirSync(path.join(root, '.lore'));
  writeFileSync(path.join(root, '.lore', 'lore.mjs'), '');
  return root;
}

test('stays out of a workspace without LORE', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'lore-board-test-'));
  try {
    const vscode = fakeVscode([empty]);
    const context = activateWith(vscode);
    assert.equal(vscode.item, null);
    assert.equal(context.subscriptions.length, 0);
    assert.deepEqual(vscode.log, []);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('the button opens the owner HUD in a real terminal, and follows its life', () => {
  const root = loreRepo();
  try {
    const vscode = fakeVscode([root]);
    activateWith(vscode);
    assert.deepEqual(vscode.log[0], ['exec', 'setContext', 'loreBoard.available', true]);
    assert.equal(vscode.item.command, 'loreBoard.open');
    assert.ok(vscode.item.shown);
    assert.match(vscode.item.text, /\$\(project\) Board/);

    // First click: a terminal whose process is Node running `lore.mjs hud --owner` in the repository.
    vscode.registered['loreBoard.open']();
    const [t] = vscode.made;
    assert.equal(t.opts.name, 'LORE owner HUD');
    assert.ok(path.isAbsolute(t.opts.shellPath));
    assert.deepEqual(t.opts.shellArgs, [path.join(root, '.lore', 'lore.mjs'), 'hud', '--owner', '--repo', root]);
    assert.equal(t.opts.cwd, root);
    assert.equal(t.shown, 1);
    assert.match(vscode.item.text, /\$\(shield\) Board/);

    // Clicking while it runs presses Enter in it (a new owner tab), with no second terminal.
    vscode.registered['loreBoard.open']();
    assert.equal(vscode.made.length, 1);
    assert.deepEqual(t.sent, [['', true]]);

    // Once its process ends, the next click clears it away and starts a fresh one.
    t.exitStatus = { code: 1 };
    vscode.registered['loreBoard.open']();
    assert.equal(t.disposed, true);
    assert.equal(vscode.made.length, 2);

    // Closing the terminal resets the button.
    const t2 = vscode.made[1];
    t2.exitStatus = { code: 0 };
    vscode.close(t2);
    assert.match(vscode.item.text, /\$\(project\) Board/);

    // Stop while it runs closes the owner HUD's terminal.
    vscode.registered['loreBoard.open']();
    const t3 = vscode.made[2];
    vscode.registered['loreBoard.stop']();
    assert.equal(t3.disposed, true);
    assert.ok(vscode.log.some(([kind, m]) => kind === 'info' && /owner HUD stopped/.test(m)));
    assert.match(vscode.item.text, /\$\(project\) Board/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the manifest activates only in trusted LORE workspaces', () => {
  const pkg = manifestOf();
  assert.equal(`${pkg.publisher}.${pkg.name}`, 'dall337.lore-board');
  assert.deepEqual(pkg.activationEvents, ['workspaceContains:.lore/lore.mjs']);
  // A click runs the opened repository's own .lore/lore.mjs, so Restricted Mode keeps it off.
  assert.equal(pkg.capabilities.untrustedWorkspaces.supported, false);
  assert.deepEqual(
    pkg.contributes.commands.map((c) => c.command),
    ['loreBoard.open', 'loreBoard.stop'],
  );
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});

/** The entries of a zip, read back from its central directory. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'end of central directory');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50, 'central record');
    const size = buf.readUInt32LE(at + 24); // uncompressed size
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    assert.equal(buf.readUInt32LE(local), 0x04034b50, 'local header');
    const localNameLen = buf.readUInt16LE(local + 26);
    const packedLen = buf.readUInt32LE(local + 18);
    const start = local + 30 + localNameLen;
    const data = inflateRawSync(buf.subarray(start, start + packedLen));
    assert.equal(data.length, size);
    out.set(name, data);
    at += 46 + nameLen;
  }
  return out;
}

test('the installer writes a VSIX that holds the extension as it is', () => {
  const entries = unzip(zip(vsixEntries()));
  assert.deepEqual([...entries.keys()], [
    '[Content_Types].xml',
    'extension.vsixmanifest',
    'extension/package.json',
    'extension/extension.js',
  ]);
  const here = new URL('..', import.meta.url);
  assert.deepEqual(entries.get('extension/extension.js'), readFileSync(new URL('extension.js', here)));
  assert.deepEqual(entries.get('extension/package.json'), readFileSync(new URL('package.json', here)));
  const pkg = manifestOf();
  const manifest = entries.get('extension.vsixmanifest').toString('utf8');
  assert.match(manifest, new RegExp(`Id="${pkg.name}" Version="${pkg.version.replace(/\./g, '\\.')}" Publisher="${pkg.publisher}"`));
});
