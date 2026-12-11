// How the owner works, and the owner HUD's shortcut: 0.5.0 slice 4
// (docs/plans/chat-and-probe.md, parts 3 and 4). The setting the brief
// reads and the hand-off asks for, and a shortcut per platform, made only
// where asked, named so LORE removes only its own.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { handoffPrompt } from '../server/agents.ts';
import { resolveConfig } from '../server/config.ts';
import { brief, modeLine, writeSetting } from '../server/main.ts';
import { fileName, isOurs, makeShortcut, removeShortcut, shortcutText, windowsTarget, type ShortcutSpec } from '../server/shortcut.ts';
import { cleanup, demoRepo, emptyRepo } from './helpers.ts';

after(cleanup);

// ── How the owner works ────────────────────────────────────────────────

test('the mode is kept in .lore/config.json beside the owner’s own keys, and the brief tells the agent how to work', async () => {
  const dir = await demoRepo();
  await mkdir(path.join(dir, '.lore'), { recursive: true });
  await writeFile(path.join(dir, '.lore', 'config.json'), '{ "name": "Demo", "port": 5300 }\n');
  assert.equal(resolveConfig(dir).mode, null);
  assert.match(await brief({ repo: dir }), /^How the owner works with LORE isn't recorded: ask them once .*\(`lore mode chat` or `lore mode commands`\)\.$/m);

  writeSetting(dir, 'mode', 'chat');
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, '.lore', 'config.json'), 'utf8')), { name: 'Demo', port: 5300, mode: 'chat' });
  assert.equal(resolveConfig(dir).mode, 'chat');
  const chat = await brief({ repo: dir, cli: 'node .lore/lore.mjs' });
  assert.match(chat, /^The owner works in chat: run LORE's commands yourself .*requests \(`--ask`\); show a command only when asked \(`node \.lore\/lore\.mjs mode` changes this\)\.$/m);

  writeSetting(dir, 'mode', 'commands');
  assert.match(modeLine(resolveConfig(dir).mode, 'lore'), /^The owner runs LORE's commands: give each one written out in full, ready to paste/);
  writeSetting(dir, 'mode', undefined);
  assert.equal('mode' in JSON.parse(readFileSync(path.join(dir, '.lore', 'config.json'), 'utf8')), false);

  await writeFile(path.join(dir, '.lore', 'config.json'), '{ "mode": "sometimes" }\n');
  assert.equal(resolveConfig(dir).mode, null, 'a value LORE doesn’t know counts as unrecorded');
});

test('the hand-off asks how the owner works first, until they have said', () => {
  const asks = handoffPrompt('codex', 'node .lore/lore.mjs', [], { mode: true });
  assert.match(asks, /^LORE was just installed.* 1\) First ask me how I like to work with LORE: .*Record my answer with node \.lore\/lore\.mjs mode chat, or node \.lore\/lore\.mjs mode commands, and work that way from here\. 2\) The board is empty/);
  assert.doesNotMatch(asks, /["%^&|<>!\r\n`]/, 'nothing cmd.exe would change');
  assert.doesNotMatch(handoffPrompt('codex'), /how I like to work/);
  const both = handoffPrompt('claude', 'node .lore/lore.mjs', [], { mode: true, probe: true });
  assert.match(both, /1\) First ask me how I like to work.* 2\) Your memory: .* 3\) Nothing is hired .* 4\) The board is empty/);
});

// ── The shortcut ───────────────────────────────────────────────────────

const spec = (platform: NodeJS.Platform, repo: string, name = "Lit'ria: the IDE"): ShortcutSpec => ({ platform, repo, name, node: process.execPath });

test('each platform’s shortcut runs this Node on the repository’s launcher, in a terminal', () => {
  const repo = path.join(path.sep, 'work', "it's here");
  const mac = shortcutText(spec('darwin', repo));
  assert.match(mac, /^#!\/bin\/sh\n/);
  assert.ok(mac.includes(`cd '${path.sep}work${path.sep}it'\\''s here' || exit 1`), mac);
  assert.ok(mac.includes(`hud --owner\n`));
  assert.equal(fileName(spec('darwin', repo)), "LORE owner HUD - Lit'ria- the IDE.command", 'no colon in a file name');

  const linux = shortcutText(spec('linux', '/home/a/my "app"'));
  assert.match(linux, /^\[Desktop Entry\]\nType=Application\nName=LORE owner HUD · Lit'ria: the IDE\n/);
  assert.match(linux, /^Exec=".+" "\/home\/a\/my \\"app\\"\/\.lore\/lore\.mjs" hud --owner$/m);
  assert.match(linux, /^Terminal=true$/m);
  assert.equal(fileName(spec('linux', repo)), 'lore-owner-hud-lit-ria-the-ide.desktop');

  const win = windowsTarget(spec('win32', 'C:\\work\\app'), 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(win.target, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(win.args, `/k ""${process.execPath}" "C:\\work\\app\\.lore\\lore.mjs" hud --owner"`, 'quoted once more for /k, which strips the outer pair');
  assert.equal(fileName(spec('win32', repo)), "LORE owner HUD - Lit'ria- the IDE.lnk");

  for (const f of ['LORE owner HUD - x.lnk', 'LORE owner HUD - x.command', 'lore-owner-hud-x.desktop']) assert.equal(isOurs(path.join('d', f)), true, f);
  for (const f of ['notes.txt', 'LORE owner HUD.lnk', 'lore-owner-hud-X.desktop', 'evil.lnk']) assert.equal(isOurs(path.join('d', f)), false, f);
});

test('making a shortcut: where this system has one, only once LORE is installed; removing deletes only LORE’s', async () => {
  const repo = await emptyRepo();
  const out = await emptyRepo();
  const env = { ...process.env, LORE_SHORTCUT_DIR: out };
  assert.match(makeShortcut(spec('darwin', repo), 'start', env).lines[0], /On this system a shortcut goes on the desktop \(`desktop`\)\./);
  assert.match(makeShortcut(spec('freebsd', repo), 'desktop', env).lines[0], /LORE doesn't make shortcuts on this system/);
  assert.match(makeShortcut(spec('linux', repo), 'menu', env).lines[0], /LORE isn't installed here/);

  await mkdir(path.join(repo, '.lore'), { recursive: true });
  await writeFile(path.join(repo, '.lore', 'lore.mjs'), '');
  for (const platform of ['linux', 'darwin'] as const) {
    const made = makeShortcut(spec(platform, repo), 'desktop', env);
    assert.equal(made.ok, true, made.lines.join('\n'));
    assert.equal(path.dirname(made.file!), out);
    assert.equal(readFileSync(made.file!, 'utf8'), shortcutText(spec(platform, repo)));
    if (process.platform !== 'win32') assert.equal(statSync(made.file!).mode & 0o111, 0o111, 'runnable');
    assert.equal(removeShortcut(made.file!), true);
    assert.equal(existsSync(made.file!), false);
    assert.equal(removeShortcut(made.file!), false, 'gone already');
  }
  const theirs = path.join(out, 'notes.txt');
  await writeFile(theirs, 'mine');
  assert.equal(removeShortcut(theirs), false);
  assert.equal(readFileSync(theirs, 'utf8'), 'mine', 'a file LORE didn’t name is never deleted');
});

test('on Windows, a .lnk that opens cmd.exe running the owner HUD', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const repo = await emptyRepo();
  const out = await emptyRepo();
  await mkdir(path.join(repo, '.lore'), { recursive: true });
  await writeFile(path.join(repo, '.lore', 'lore.mjs'), '');
  const made = makeShortcut(spec('win32', repo, 'Demo'), 'start', { ...process.env, LORE_SHORTCUT_DIR: out });
  assert.equal(made.ok, true, made.lines.join('\n'));
  assert.equal(made.file, path.join(out, 'LORE owner HUD - Demo.lnk'));
  const read = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${made.file!.replace(/'/g, "''")}'); "$($s.TargetPath)|$($s.Arguments)|$($s.WorkingDirectory)"`],
    { encoding: 'utf8' },
  ).trim();
  const [target, args, cwd] = read.split('|');
  assert.match(target, /cmd\.exe$/i);
  assert.equal(args, windowsTarget(spec('win32', repo, 'Demo')).args);
  assert.equal(cwd, repo);
  assert.equal(removeShortcut(made.file!), true);
});
