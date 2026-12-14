# LORE — Living Operational Rules & Evidence

Every mature project develops institutional lore — why a strange guard
exists, what once broke, where the bodies are buried. Normally that lore
lives in one person's head and disappears when they leave. Coding agents
have it worse: they start every session with no memory at all, so the
same lesson gets re-learned, or re-broken, forever.

**LORE** makes that lore explicit, persistent, navigable, and
enforceable. It is a read-and-adapt governance suite for agent-driven
development, giving agents a walkable web of repository knowledge with
configurable storage, scoped policy dispatch, claim-based coordination,
and a path for lessons to mature into automated guards — built so that agents
learn and build policy *with* their developers, not for them.

The name is the design brief, letter by letter: **Living** — each
repository adapts and grows its own version. **Operational** — these
rules govern actual work. **Rules** — earned through incidents and
ratified by the owner. **Evidence** — provenance, journals, ledgers,
registers, and guards.

## Try it

LORE's command line ships as an npm package (Node 20+). In a git
repository:

```sh
npx @dall337/lore@latest init
```

`@latest` has npx fetch the current release instead of one it cached
before. `init` sets LORE up in one command, privately: `git status` stays
empty and nothing committed changes.

- It copies the suite into `lore/`, yours to adapt, and keeps it and
  everything else LORE writes out of git (rules in `.git/info/exclude`).
- It wires the agents it finds, Claude Code and Codex, so each session
  starts with a brief of the board and starts the HUD in the background.
  Codex runs the hook once you trust the folder and the hook (`/hooks`).
- New worktrees get LORE as git creates them.
- It recommends the profiles the repository's files point to, and you
  choose; core rules only is always an answer. Nothing it hires applies
  until you approve it (see
  [Profiles](#profiles-the-staff-your-agents-work-as)).
- At a terminal, it offers once to make a shortcut that opens the
  [owner HUD](#the-owner-hud).
- It opens the HUD, then offers to start your default agent for
  [the first session](#the-first-session). Decline, and it prints the
  prompt to give the agent later.

| Option | What it does |
|---|---|
| `--dry-run` | lists every file it would touch, and touches none |
| `--commit` | shares `lore/` through the repository instead, for teams |
| `--profiles game` | hires these profiles without asking |
| `--core-only` | hires no profile, and doesn't ask |
| `--agents claude,codex` | wires exactly these (or `none`) instead of looking for them |
| `--yes` | takes the defaults without asking: never hires a profile, and starts the default agent |
| `--no-open` | leaves the HUD closed |

To refresh, run `npx @dall337/lore@latest update`. `lore uninstall` takes
LORE out again and leaves the repository as it was: your adapted `lore/`
and the board stay unless you add `--all`, and journals always stay.

In a repository where `init` ran, LORE's commands run as
`node .lore/lore.mjs …`, the copy `init` installed; agents and hooks use
it too. The rest of this page shortens that to `lore …`, which also works
as written once you install LORE globally (`npm i -g @dall337/lore`).
Outside such a repository, put `npx @dall337/lore@latest` in its place.

To try only the HUD, without installing anything:

```sh
npx @dall337/lore@latest hud --data ../lore-hud   # the board lives in ../lore-hud; the repository is only read
```

`lore hud` runs a local, private page for the repository: its board, its
research journals, its staff, and its open GitHub work (see
[The HUD](#the-hud)).

### The first session

When `init` is done, your agent works through these with you, one at a
time, and writes only what you approve:

1. **How you work with LORE**, asked once: should the agent run LORE's
   commands and explain them, or give them to you to run? (See
   [Working from chat](#working-from-chat).)
2. **Its memory** (Claude Code): an empty memory folder is seeded as a
   hub over the policy areas (`lore memory seed`). A folder that already
   has memories in it is left alone until you say.
3. **The probe**, when nothing is hired and only if you say so: the agent
   reads the repository and proposes the staff it could hire (see
   [Profiles](#profiles-the-staff-your-agents-work-as)).
4. **The board**: areas and cards for the work under way
   (`lore/policies/board.md` §3).
5. **Refining** any base professional the staff hires, researched for
   this repository, if you want it.
6. **The Provider Memory table** in `lore/LORE.md` §5, then the other
   slots there that are still open.

## Where this came from

LORE was not designed up front. It accumulated — rule by rule, on a
working repository, each one written the day something went wrong that a
rule would have prevented. Some were cheap to learn. Others were not.
The pattern never changed: the lesson was real, it was obvious in
hindsight, and then a later session made the same mistake anyway —
because the lesson had been learned by a person, or by a context window,
and lived nowhere durable enough to outlast either.

None of those incidents are in here. They belonged to that project, and
handing them to you would produce rules you inherited rather than earned
— which is the exact failure this suite exists to prevent. So what ships
is the shape of the lessons with the stories removed, plus the machinery
for your own to accumulate in their place.

This is the thing I wish had existed on the first day of that project.
Not a set of answers — somewhere for answers to go, and the habit of
putting them there. Take it and let it fill up with yours.

The transferable part is the method — dispatch-table policy loading,
provenance-carrying rules, append-only memory, claim-based orchestration
— not the specifics. Copy `lore/` into a project, point your agents at
`lore/LORE.md`, and let it diverge.

## Adopting

*Layout as of 2026-10-18.* LORE lives in one folder, `lore/`, inside your
repository, and stays private by default. `lore init` does steps 1–3 for
you (see [Try it](#try-it)), and [the first session](#the-first-session)
starts you on 4. To adopt by hand instead:

1. **Copy `suite/lore/` into your repository as `lore/`.**
2. **Keep it private.** Add the rules in `lore/exclude-additions.txt` to
   `.git/info/exclude` (local to your clone, never committed), or to
   `.gitignore` if you want the rules themselves shared. Keep the leading
   slashes: unanchored, `lore/` would also hide a `src/lore/` of your own.
3. **Point your agents at `lore/LORE.md`**, the one copy you edit:
   - **Claude Code:** a `CLAUDE.md` containing the line `@lore/LORE.md`
     (or a `CLAUDE.local.md`, if your `CLAUDE.md` is committed).
   - **Codex** reads `AGENTS.md` and has no imports: make `AGENTS.md` a
     copy of `lore/LORE.md` with its relative links prefixed `lore/`. If
     your repository already commits an `AGENTS.md`, put your content plus
     that copy in `AGENTS.override.md` instead; Codex reads the override
     in its place.
4. Read `lore/LORE.md` §5 and fill the adopt-time slots, including the
   memory backend and entry point. Use an established company or agent
   memory system when one is already chosen.
5. Greenfield project: run the tooling bootstrap
   (`lore/policies/tooling.md` §1). Existing project: seed the register per
   `lore/policies/tooling.md` §6 — load-bearing decisions now, the rest by
   contact — then orient through the configured memory. Bootstrap the
   bundled web when it is selected.
6. Delete what doesn't fit. Keep the dispatch table true.

### Choose the Memory Home

*Added 2026-10-02.* The bundled memory module is optional. Point LORE at
the agent's existing memory, a company memory system, the bundled link
web, or a separate shared file, document, or service. Record the entry
point and access method in `lore/LORE.md` §5, or point that section at the
existing configuration document.

Existing company and provider conventions continue to govern their stores.
LORE does not require a replacement module or a duplicate map. When agent
memory is private, choose a shared coordination location for claims and
handoffs. Full selection and coexistence rules: `lore/policies/memory.md` §0.

> **Clarification (2026-10-02, owner definition of the web):** Preserve the
> navigation: a repository hub leads through relevant categories, with
> each ring becoming more specific until it points to the needed artifacts
> and status. Agents walk the relevant branch instead of loading everything.
> Storage can be the bundled files, the existing provider's linked records,
> or another location. If the provider cannot expose those routes directly,
> a thin index can point into it while leaving its records authoritative.

> **Addendum (2026-10-17, provider memory):** Each harness's own memory,
> such as Claude Code's auto memory or Codex memories, stays in place as a
> private layer under its provider's rules. LORE writes only pointers into
> it and keeps shared knowledge out of it. List each harness in the
> provider memory table in `lore/LORE.md` §5.
>
> Where the agent writes that memory's always-loaded index (Claude Code's
> `MEMORY.md`, capped at 200 lines or 25KB), the index is a links-only
> hub over areas named for the policies, reserved scopes included. Seed
> it with `node lore/scripts/provider-memory.mjs init <memory-dir>`, then
> merge `lore/claude-settings-additions.json` into
> `.claude/settings.local.json` (your personal, uncommitted settings) so
> each memory write is checked. An existing index with prose in it is
> migrated first; `init` refuses to touch one.
>
> *(2026-10-18)* After `lore init`, `lore memory seed <memory-dir>` does
> both steps; the hand-off prompt has Claude run it on its own memory
> folder.

The shipped memory guard checks the bundled web's format; it does not
validate a different provider.

## What's in `suite/lore/` — the part you copy

`suite/` ships in its installed shape: `suite/lore/` becomes `lore/` in
your repository.

- **`LORE.md`** — the agent entry point: authority order, the
  greenfield map (PRD → tooling research → memory selection → scaffold),
  the steady-state dispatch table, the rule-accumulation loop, reserved
  scopes, and the adopt-time slots. Agents reach it through their own
  instruction files (see Adopting).
- **`policies/`** — scoped procedures, loaded per-task:
  research · implementation · git · verification · documentation ·
  release · security · **orchestration** (multi-agent coordination) ·
  **memory** (walkable repository web with configurable storage) ·
  **tooling** (PRD-driven stack research + the living tooling register).
- **`policies/creative.md`** — collaborative exploration of unfinished
  ideas and connections across disciplines, following the owner's pace
  (added 2026-10-01).
- **`policies/adversarial-check.md`** — deep tracing of concrete
  guarantees, deliberate counterexamples, and evidence-qualified findings
  (added 2026-10-01).
- **`policies/board.md`** — the LORE board as the work-status record:
  keeping it current, bootstrapping an empty one, and the board file's
  shape (added 2026-10-17).
- **`policies/ui-ux.md`** — building graphical interfaces: start from
  what the project already has installed, and learn from the owner's
  reactions in testing, successes as well as failures (added 2026-11-02).
- **`policies/innovate.md`** — innovations nobody asked for: grounded in
  the owner's feedback, judged through a demo the owner can use, and
  recorded privately; an approved one gets its own brief and ADR (added
  2026-11-02).
- **`policies/profiles.md`** — how staff are hired, probed for, refined
  from research, reviewed and written, and how to work with an owner in
  chat (added 2026-12-09; see
  [Profiles](#profiles-the-staff-your-agents-work-as)).
- **`policies/reserved/`** — scopes that accumulate rules as lessons are
  learned: planning, review, test authoring, failure and recovery,
  migration.
- **`scripts/memory-lint.mjs`** — the suite's first guard: checks
  memory-web form (dated ledgers, stamped strikes, well-formed claims,
  multiple-live-claim detection). Zero-dependency Node; the checks are
  the policy, the implementation is fungible — port it if your stack
  lacks Node.
- **`scripts/provider-memory.mjs`** — the second guard: seeds and checks
  a harness's own memory index as a links-only hub over policy areas,
  with a hook mode that checks each memory write in Claude Code (added
  2026-10-17).
- **`claude-settings-additions.json`** — the hook that runs that check,
  as a snippet to merge into `.claude/settings.local.json`.
- **`scripts/agents-md-budget.mjs`** — the third guard: holds every chain
  of `AGENTS.md` files under 30 KiB, inside the 32 KiB Codex reads
  (added 2026-10-17).
- **`scripts/profile-check.mjs`** — the guard for profiles: the lock as
  the owner approved it, task records, and a branch's changes against its
  tasks (added 2026-12-09).
- **`memory/INDEX.md`** — a seeded, empty hub for the optional bundled web.
- **`exclude-additions.txt`** — the paths that keep LORE private, for
  `.git/info/exclude` (what `lore init` writes there).

LORE's catalog, `suite/catalog/`, ships with the package and stays
there: it holds the profiles and professionals you can hire.

## The HUD

*Added 2026-10-17.* `lore hud` opens a local, private page for one
repository:

- **The board** agents keep current (`lore/policies/board.md`): its
  columns, its cards, and the areas that group them. Agents edit the
  board file, or go through the HUD's API, areas included
  (`POST /api/board/area`). Their edits show up live.
- **Journals**: the research journals in `.research/`, with their status
  and policy tags.
- **Inbox**: open PRs, issues and journals that no card tracks yet.
- **GitHub**: open PRs and issues and recent merges, from the `gh` CLI
  when it is available.
- **Staff**: the hired staff, what waits for you, and the probe's
  proposal to choose from (see
  [Profiles](#profiles-the-staff-your-agents-work-as)).

One HUD runs in the background per repository, started by agent sessions.
`lore hud` opens it, `lore hud status` and `lore hud stop` do what they
say, and `lore brief` prints what an agent session starts with. It writes
only to `<repo>/.lore/`, or with `--data` to a folder outside the
repository, which leaves the repository untouched.
Details: [`hud/README.md`](hud/README.md).

## Profiles: the staff your agents work as

*Added 2026-12-10, in 0.4.0; the probe and requests came in 0.5.0.*
LORE's core rules apply to all work. A **profile** adds the disciplines a
kind of project needs, the way a project manager staffs an office: `game`
hires a level designer and a playtest QA. Each is a **professional** that
brings its discipline's requirements. Nothing applies until you approve
it, every unit is pinned by its digest, and every act is recorded in a
ledger that shows edits.

- **Hire.** `lore init` recommends profiles from what the repository
  holds and never activates one itself. Choose one there, with
  `--profiles`, or later with `lore profile hire game`, which an agent can
  run for you; each writes the choice to `lore/profiles/project.json`.
  The catalog ships the `game` profile, which it recommends for Godot,
  Unreal Engine and Defold projects (a Unity project, or one on a web
  framework, hires it by name), and the `qa` and `designer` professionals
  it builds on.
- **Probe.** For a repository the catalog doesn't cover, `lore probe`
  gathers its fingerprints for an agent to read: the README and the
  folders' own READMEs, the manifests and their dependencies, the
  folders, the docs in whatever folder holds them (`docs/`, `designdocs/`,
  `game-design/`, `adr/`), CI, and the repository's own rules. It needs
  no install and writes nothing. The agent proposes the kind of
  repository and every discipline its work touches, each with its
  evidence and what your rules already cover (`lore probe propose`). You
  choose for each: **hire**, **keep to my rules**, or **not now**, in the
  HUD's Staff panel or by telling the agent. `lore probe apply` turns the
  hires into cards: one to draft the repository's own profile, and one
  for each professional to specialize or write, in the board area you
  name (`--area`) and linked to the journal with the agent's reading
  (`--journal`). That work starts when you ask for it. The Staff panel
  shows where each hire stands, from its card to active, and the one
  next step: yours, or an agent's.
- **Approve and activate: yours alone.** You approve each unit at its
  digest, then activate the staff, which writes `lore/profiles/lock.json`.
  Agents can't do either: LORE asks you to type a confirmation at a real
  terminal, and agents' shells have none; the owner HUD's paired tab
  takes one click instead. Run `node .lore/lore.mjs profile approve` and
  `node .lore/lore.mjs profile activate` in your terminal, or use the
  [owner HUD](#the-owner-hud). A unit written or adapted in your
  repository needs an independent review first, by another agent session
  or harness, or by you.
- **Requests.** An agent working with you in chat brings the decision to
  you: `lore profile approve --ask` and `lore profile activate --ask`
  decide nothing, and put a request at the top of the owner HUD's Staff
  panel. You open it and decide there with the same checks, or decline it
  with a note (see [Working from chat](#working-from-chat)).
- **Work under it.** Before working in a role's scope, an agent runs
  `lore task open`, which lists the requirements that apply. `lore task
  close` refuses while a must is open, and the HUD won't move a linked
  card to Done until its task closes.
- **Refine.** `lore profile new` drafts a specialization (`qa/playtest`
  from `qa`) or a profile of your own, written from research as
  `lore/policies/profiles.md` describes.
- **Check.** `lore profile status` shows what's active and what waits for
  you. `lore check` fails when an approved file changed since you
  approved it.

### The owner HUD

The HUD's *Staff* panel shows every unit with its reviews, requirements
and role document, and what activating would change, requirement by
requirement. To approve and activate there, run this in your own
terminal, in the repository:

```sh
node .lore/lore.mjs hud --owner
```

With a global install, `lore hud --owner` does the same.

It takes over from the background HUD and opens a browser tab through a
one-time link. That tab can approve and activate until you press Ctrl+C,
one click each: on each hired professional's row in the Staff panel,
Approve covers every unit it needs, then Activate. Each button stays
greyed, with the reason beside it, until it can be pressed. An activation
that removes or weakens requirements asks for a second click that names
them. When several units wait, Approve all approves them at the digests
shown. Enter opens a new tab and ends the old one's session. Every other HUD, including one an agent starts, shows the
same pages and can't act. The board works the same in both.

If you'd rather not type it, `lore init` and `lore update` offer a
shortcut once, at a terminal: on the desktop or in the Start menu on
Windows, a `.command` file on macOS, a `.desktop` file on Linux. A
double-click opens a terminal running the owner HUD. `lore shortcut`
makes or removes one later, and `lore uninstall` removes it.

In VS Code, the **LORE Board** extension puts a Board button on the status
bar that opens the owner HUD in a VS Code terminal with one click. It
lives in [`vscode/`](vscode/README.md), with how to install and update it.

## Working from chat

*Added 2026-12-11, in 0.5.0.* You can run LORE's commands yourself, or
say what you want and let your agent run them. Say which once, with
`lore mode chat` or `lore mode commands` (the first session asks), and
every session brief tells the agent:

- **In chat,** the agent runs LORE's commands, explains what they show in
  plain words, and shows you a command only when you ask.
- **With commands,** it gives you each command written out in full,
  ready to paste.

Either way, the decisions about what your agents must follow stay yours.
Approving and activating come to you as requests: the agent asks with
`--ask`, which decides nothing, and tells you a request is waiting. Open
the owner HUD (the shortcut, VS Code's Board button, or
`node .lore/lore.mjs hud --owner`) and approve,
activate, or decline with a note. With `--wait`, the agent waits up to
ten minutes for your answer; the session brief tells it about answers
that come later. A request goes stale when what it names changes.

The other owner acts stay at your terminal: removing a profile, rolling
back, lifting a suspension, switching an upgrade, dropping a role from a
task, settling a conflict, and granting waivers. A "yes" in chat is your
decision, not the act: the agent shows you where to take it.

## The philosophy in one paragraph

This suite ships with no incident history, deliberately. Rules are earned:
when something goes wrong, the agent drafts the rule where the next agent
will look for it, carrying the date and the incident, and the owner
ratifies it. A rule whose origin you can read is a rule you can argue
with when it stops fitting. Agents learn and build policy *with* their
developers — the suite is the place that learning accumulates.

## License, and what it's actually meant to mean

MIT — see `License.md`. Because MIT's notice-retention clause was never
the point, here is the intent stated plainly, as an explicit additional
grant from the copyright holder:

> **Take it. Change it. Ship it.** You do not need to carry this
> license, this copyright notice, or any attribution into your
> repository, your `AGENTS.md`, or your policy files. Adopt it whole,
> adopt one policy, gut it and keep only the dispatch table — no
> credit required, no notice required, no obligations back.

Nothing in LORE is meant to constrain the next person. It is a thing that
helped one project; use it, learn your own lessons, and codify them your
own way. If you keep the tree wholesale and want to leave `License.md` in
place, that's welcome — but it is a courtesy, not a condition.
