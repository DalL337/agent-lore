// LORE's commands as the HUD shows them. LORE's own text writes each command
// as `lore …`; in a per-project install only the repository's launcher runs
// (`node .lore/lore.mjs …`), and a terminal answers `lore` with "not
// recognized". The page rewrites every command it shows to the invocation
// the server reports for its repository (HudMeta.cli, server/config.ts cliIn).

/** LORE's subcommands: only `lore` followed by one of these is a command, never "lore/profiles/" or prose. */
const SUBCOMMANDS = ['hud', 'probe', 'profile', 'task', 'check', 'init', 'update', 'sync', 'mode', 'session', 'brief', 'connect', 'memory', 'worktree', 'uninstall', 'shortcut'];
const COMMAND = new RegExp(`(^|[\\s\`'"(])lore (?=(?:${SUBCOMMANDS.join('|')})\\b)`, 'g');

/** Every `lore <subcommand>` in a text, run the way this repository runs LORE. */
export function withCli(text: string, cli = 'lore'): string {
  return cli === 'lore' ? text : text.replace(COMMAND, (_m, before: string) => `${before}${cli} `);
}
