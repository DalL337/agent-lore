# LORE HUD

A local, private page for one repository's work: the **board** (one card
per unit of work), the **journals** agents keep under the research policy,
and an **Inbox** of live work no card tracks yet. Agents keep the board
current as work moves (`policies/board.md`); the page follows their edits
live.

```
lore hud          start it in the background and open it (or reopen the one already running)
lore hud --owner  the owner HUD, in your own terminal: its tab can approve and activate profiles
lore hud status   is it running, and where
lore hud stop     stop it
lore brief        the board in a few lines, for an agent's session start
```

Options: `--repo <path>` (default: the current folder), `--data <dir>`,
`--port <n>`, `--no-open`, and `--foreground` to keep the HUD in the
terminal (Ctrl+C stops it).

- **One per repository.** A running HUD records itself in
  `<data>/hud.json`; `lore hud` reopens it instead of starting a second.
  The record is trusted only when the server at its address confirms its
  process id. The background server logs to `<data>/hud.log`.
- **A stable address.** Each repository gets its own port in 5200–5999,
  derived from where it lives, so its address can be bookmarked. Set
  `"port"` in `config.json` to choose one; `--port` overrides both (exact).
- **The board's title** is `"name"` from `config.json`, else the git
  remote's repository name, else the folder name.
- **Worktrees share one board.** LORE's private files (the board, the
  journals, an untracked `lore/` folder) exist only in the main checkout,
  so the HUD resolves them there from any linked worktree; branch and
  status come from the worktree it was started in. After `lore init`, a
  git hook gives each new worktree generated files pointing there (never
  links: on Windows `git worktree remove` follows them and deletes what
  they point at).
- **It starts with your agent.** After `lore init`, each Claude Code or
  Codex session starts with a hook that runs `lore session`: it prints the
  brief, starts the HUD in the background if it isn't running (no browser
  tab), and keeps LORE's generated files current. `"autostart": false` in
  `config.json` stops it starting the HUD. `.lore/hud` opens the page
  without `lore` on your PATH. `lore init` itself starts the HUD and
  opens it once, at the end (`--no-open` skips that). `BROWSER=none`
  stops any `lore` command from opening a tab.

`--data <dir>` keeps the board and settings in a folder outside the
repository instead of `<repo>/.lore/`. The repository is then only read:
journals, policies, `gh`, and git (with `GIT_OPTIONAL_LOCKS=0`, so not even
the git index is refreshed). It is a way to try the HUD on a repository
without adding anything to it.

## What it reads and writes

| | Where | Notes |
|---|---|---|
| Board | `<repo>/.lore/board.json` in the main checkout (or `<data>/board.json`) | Created on first run. Private: keep `/.lore/` out of git (`.git/info/exclude`). |
| Settings | `<repo>/.lore/config.json` (or `<data>/config.json`) | Optional: `{ "name": "…", "journals": ".research", "policies": "lore/policies", "port": 5231, "autostart": true }`; relative paths resolve against the main checkout. `lore init` adds `"agents"` (the ones it wired), `"agent"` (the default), and `"memory"` (Claude's seeded memory folder); `"runtime"` points the launcher at another LORE checkout. |
| Running instance | `<data>/hud.json`, `<data>/hud.log` | Written by the HUD while it runs; removed by `lore hud stop`. |
| Journals | `<repo>/.research/*.md` | Read only; the HUD never edits a journal. |
| Policies | `lore/policies/`, else `policies/` | Names for the journal policy tags; `research-policy.md` reads as `research`. |
| GitHub | `gh` CLI, if installed and logged in | Open PRs and issues, recent merges, the latest release. Optional. |
| Staff | `lore/profiles/` (project.json, lock.json, ledger.jsonl, the units), LORE's catalog | Read on each request. The owner HUD's two acts append to the ledger and write the lock, as `lore profile approve` and `activate` do. |
| Tasks | `<data>/tasks/*.json` | Read only: the card drawer shows a linked card's task. Only `lore task` writes them. |

## On the page

- **Board.** The page is the board. Six columns by default. A column's
  `role` (intake, active, review, blocked, done) tells the HUD where Inbox
  items land, which columns stack, and which counts the header shows.
  Drag cards, or Alt+arrow keys on a focused card. Click an area chip to
  dim everything outside that area; Esc clears it.
- **Stacked columns.** Intake and done columns start stacked: each card is
  a one-line strip (areas and title) that opens in place on hover or
  keyboard focus. The three-bar button in any column header stacks it or
  deals it out; the choice is remembered per browser and repository.
  Dealt-out cards keep their notes to two lines and show three link chips
  plus a "+N" that names the rest.
- **Drawer.** *Journals* and *GitHub* in the top bar open their panel in a
  drawer below the bar (clicking again closes it); the journal and PR
  counts beside them open the same panels, Journals on the matching tab.
  A journal or card opened from a panel stacks on top of it, with a back
  step (Esc). The drawer pushes the board aside or overlays it, chosen in
  its header and remembered per browser; narrow windows always overlay.
  `?panel=journals&jf=stale` reopens a panel after a refresh.
- **Inbox.** Open PRs, active journals, and open issues that no card
  links to. A journal on the board covers the PRs it opened (those opened
  from the day before it started to three weeks after). *Make card*
  creates the card in the column for its kind; *Dismiss* hides an item
  for good (restorable).
- **Journals.** Status comes from the sections the research policy
  requires: *concluded* (Final Conclusions, a `Status: complete` line, or
  Next Actions that say the work is over), *open* (touched in the last 7
  days), *stale*, or *closed* by the owner. A journal written after it
  was closed reopens by itself. Policy tags: solid for the journal's
  `Policies:` line, dotted for policies it only mentions; click one to
  filter the list.
- **GitHub.** Open PRs and issues, recent merges. Without `gh` or a
  GitHub remote, the panel says why and everything else works.
- **Staff.** What `lore/profiles/project.json` hires and the lock holds:
  each unit with where it stands (active, approved, ready for the owner,
  waiting, and why), its reviews, and a page with its requirements, what
  it inherits, its sources and its role document. Activating shows the
  requirement diff, by id and with each requirement's text, and marks
  what it lets go of. The count beside *Staff* is what waits for the
  owner.
- **A card's task.** A card linked to a task (`lore task open --card`)
  shows it in the drawer: its roles, each item with its status and
  evidence, and what else keeps it open.

## API

JSON over loopback; POST bodies must be `application/json`.

| Route | Does |
|---|---|
| `GET /api/meta` | repository name, journals folder, board file, policies; `cli`, how the owner runs LORE here (`node .lore/lore.mjs` in a per-project install, `lore` with a global one), which every command the page shows uses |
| `GET /api/board` | the board |
| `POST /api/board/card` `{ card }` | create, or merge-update by `id` (`null` clears a field) |
| `POST /api/board/move` `{ id, column, index }` | move a card |
| `POST /api/board/area` `{ key, description }` | add an area or change its description; `description: null` takes away one no card names |
| `POST /api/board/delete` `{ id }` | delete a card |
| `POST /api/board/journal` `{ file, state: "closed" \| null }` | close or reopen a journal |
| `POST /api/board/inbox` `{ key, dismissed }` | dismiss or restore an Inbox item (`*` restores all) |
| `GET /api/journals`, `GET /api/journal?file=` | journal summaries; one journal's text |
| `GET /api/repo` | GitHub and git state (`?force` skips the one-minute cache) |
| `GET /api/staff`, `GET /api/staff/unit?ref=` | the hired staff, with the latest proposal and where each of its hires stands in `lore/profiles/` (`hireUnits`); one unit in full |
| `GET /api/tasks?card=` | the tasks linked to a card |
| `GET /api/owner` | `{ desk, paired }`: is this the owner HUD, and is this tab the one it paired |
| `POST /api/owner/pair` `{ pass }` | owner HUD only: trade the one-time pass for this tab's session |
| `POST /api/staff/approve` `{ units: [{ ref, digest }] }` | owner HUD's paired tab only: approve units at the digests shown, in one click, all or none (`{ ref, digest }` for one) |
| `POST /api/staff/activate` `{ key, loosen }` | owner HUD's paired tab only: activate the plan shown (`key`) in one click; a plan that loosens needs `loosen: true`, the owner's second click |
| `GET /api/events` | Server-Sent Events: `board`, `journals`, `staff`, `tasks` when files change on disk |

Every board change re-reads the file first and writes atomically, so an
agent's edit made in between is never lost. A board file that is not
valid JSON is reported and left untouched.

## Security

The server binds to 127.0.0.1 and answers only requests addressed to
loopback by name or address, which stops DNS-rebinding pages. It refuses
cross-origin requests and non-JSON POSTs, reads journals only from the
journals folder, and serves the page only from its own build.

Anything on this computer can call the API, agents included, so the
board is open to them by design. The owner's two acts are not. Only a
HUD whose own process runs at a real terminal (`lore hud --owner`) takes
them, and only from the tab it paired: the CLI opens that tab with a
one-time pass, never printed, which the page trades for a session kept in
the tab's `sessionStorage` and sent as `X-Lore-Owner`. One tab holds it at
a time. A background HUD has no owner at all. A program that reads the
pass from the browser's launch command in that moment, or drives your
browser, isn't stopped; your tab is then refused the link and the
terminal says so, and every act is in the ledger (`via: hud`) and the next
agent brief.

## Development

```
npm install
npm run typecheck     # TypeScript, no emit
npm test              # unit and API tests (Node runs the TypeScript directly)
npm run build         # page → hud/dist/client, server → hud/dist/server
npm run test:e2e      # build, then drive the page in headless Chrome
npm run demo          # build, then open the HUD on a throwaway copy of the demo repo
```

`hud/fixtures/demo` is a small made-up repository (a board, five
journals, policy stubs) used by the tests and the demo. The HUD resolves
`--repo` to its git top level, so the fixture only acts as its own
repository from a copy outside this checkout; the tests, the e2e run, and
`npm run demo` all copy it to the temp folder.

The page is plain TypeScript and DOM (no framework), bundled by Vite with
JetBrains Mono (SIL Open Font License, shipped in
`dist/client/licenses/`). The server uses Node built-ins only, so a built
HUD needs nothing from `node_modules` at run time.
