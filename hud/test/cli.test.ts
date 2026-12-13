// The commands the HUD shows run the way the repository runs LORE: in a
// per-project install only `node .lore/lore.mjs …` runs (no `lore` on PATH),
// so the server reports the invocation (HudMeta.cli, server/config.ts cliIn)
// and the page rewrites every `lore <subcommand>` it shows (shared/cli.ts).

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, test } from 'node:test';
import { cliIn } from '../server/config.ts';
import { startHud } from '../server/main.ts';
import { withCli } from '../shared/cli.ts';
import type { HudMeta } from '../shared/types.ts';
import { cleanup, emptyRepo } from './helpers.ts';

after(cleanup);

const LAUNCHER = 'node .lore/lore.mjs';

test('withCli rewrites each LORE command and nothing else', () => {
  assert.equal(withCli('Run `lore hud --owner` in your own terminal.', LAUNCHER), 'Run `node .lore/lore.mjs hud --owner` in your own terminal.');
  assert.equal(withCli('lore profile approve qa@1.0.0', LAUNCHER), 'node .lore/lore.mjs profile approve qa@1.0.0');
  assert.equal(
    withCli('2 problems (`lore check` lists them); then lore profile activate, or lore task close.', LAUNCHER),
    '2 problems (`node .lore/lore.mjs check` lists them); then node .lore/lore.mjs profile activate, or node .lore/lore.mjs task close.',
  );
  for (const prose of ["lore/profiles/project.json doesn't exist yet", "LORE's catalog", 'explore hud designs', 'the lore of the project', 'folklore probe']) {
    assert.equal(withCli(prose, LAUNCHER), prose, prose);
  }
  assert.equal(withCli('Run `lore hud --owner`.'), 'Run `lore hud --owner`.', 'a global install keeps lore');
  assert.equal(withCli('Run `lore hud --owner`.', 'lore'), 'Run `lore hud --owner`.');
  assert.equal(withCli('`lore probe apply`', 'node "C:/work/game/.lore/lore.mjs"'), '`node "C:/work/game/.lore/lore.mjs" probe apply`', 'a worktree runs the main checkout’s launcher');
});

test('cliIn: the launcher where LORE is installed here, by absolute path from a linked worktree, else lore', async () => {
  const main = await emptyRepo();
  assert.equal(cliIn({ repoRoot: main, mainRoot: main }), 'lore', 'no launcher: a global install');
  await mkdir(path.join(main, '.lore'), { recursive: true });
  await writeFile(path.join(main, '.lore', 'lore.mjs'), '// launcher\n');
  assert.equal(cliIn({ repoRoot: main, mainRoot: main }), LAUNCHER);
  const worktree = path.join(path.dirname(main), `${path.basename(main)}-wt`);
  assert.equal(cliIn({ repoRoot: worktree, mainRoot: main }), `node "${path.resolve(main).split(path.sep).join('/')}/.lore/lore.mjs"`);
});

test('GET /api/meta reports how the owner runs LORE in the repository it serves', async () => {
  const installed = await emptyRepo();
  await mkdir(path.join(installed, '.lore'), { recursive: true });
  await writeFile(path.join(installed, '.lore', 'lore.mjs'), '// launcher\n');
  const bare = await emptyRepo();
  for (const [repo, cli] of [
    [installed, LAUNCHER],
    [bare, 'lore'],
  ] as const) {
    const hud = await startHud({ repo, port: 0, clientDir: null, version: 'test' });
    try {
      const meta = (await (await fetch(`${hud.url}/api/meta`)).json()) as HudMeta;
      assert.equal(meta.cli, cli, repo);
    } finally {
      await hud.close();
    }
  }
});
