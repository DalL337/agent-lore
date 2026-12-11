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
npx @dall337/lore init
```

`init` sets LORE up in one command, privately: `git status` stays empty
and nothing committed changes.

- It copies the suite into `lore/`, yours to adapt, and keeps it and
  everything else LORE writes out of git (rules in `.git/info/exclude`).
- It wires the agents it finds, Claude Code and Codex, so each session
  starts with a brief of the board and starts the HUD in the background.
  Codex runs the hook once you trust the folder and the hook (`/hooks`).
- New worktrees get LORE as git creates them.
- It opens the HUD, then offers to start your default agent to fill the
  board with you: seed its memory, survey the repository, propose areas
  and cards. Decline, and it prints the prompt to give the agent later.

`--dry-run` lists every file it would touch first. `--commit` shares
`lore/` through the repository instead, for teams. To refresh, run
`npx @dall337/lore@latest update`. `lore uninstall` takes LORE out again
and leaves the repository as it was: your adapted `lore/` and the board
stay unless you add `--all`, and journals always stay.

To try only the HUD, without installing anything:

```sh
npx @dall337/lore hud --data <folder>   # the board lives in <folder>; the repository is only read
npm i -g @dall337/lore                  # or install it: lore hud · lore hud status · lore hud stop · lore brief
```

`lore hud` runs a local, private page for the repository: its board, its
research journals, and its open GitHub work (see [The HUD](#the-hud)).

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
you (see [Try it](#try-it)), and its hand-off starts you on 4. To adopt
by hand instead:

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
- **`policies/profiles.md`** — how staff are hired, refined from
  research, reviewed and written (added 2026-12-09; see
  [Profiles](#profiles-the-staff-your-agents-work-as)).
- **`scripts/profile-check.mjs`** — the guard for profiles: the lock as
  the owner approved it, task records, and a branch's changes against its
  tasks (added 2026-12-09).
- **`policies/reserved/`** — empty scopes that accumulate rules as
  lessons are learned.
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
- **`memory/INDEX.md`** — a seeded, empty hub for the optional bundled web.
- **`exclude-additions.txt`** — the paths that keep LORE private, for
  `.git/info/exclude` (what `lore init` writes there).

## The HUD

*Added 2026-10-17.* `lore hud` opens a local, private page for one
repository: the board agents keep current (`lore/policies/board.md`), the
research journals with their status and policy tags, and an Inbox of open
PRs, issues, and journals no card tracks yet. Edits agents make to the
board file show up live. It writes only to `<repo>/.lore/`, or with
`--data` to a folder outside the repository, which leaves the repository
untouched. It needs Node 20+; GitHub data comes from the `gh` CLI when it
is available.
Details: [`hud/README.md`](hud/README.md).

## Profiles: the staff your agents work as

*Added 2026-12-10, in 0.4.0.* LORE's core rules apply to all work. A
**profile** adds the disciplines a kind of project needs, the way a
project manager staffs an office: `game` hires a level designer and a
playtest QA. Each is a **professional** that brings its discipline's
requirements. Nothing applies until you approve it, every unit is pinned
by its digest, and every act is recorded in a ledger that shows edits.

- **Hire.** `lore init` recommends profiles from what the repository
  holds (a `project.godot` points to `game`) and never activates one
  itself. `--profiles game` selects one in `lore/profiles/project.json`,
  and so does `lore profile hire game` *(0.5.0)*, later, which an agent can
  run for you. The catalog ships `qa`, `designer` and `game`.
- **Probe** *(0.5.0)*. For a repository the catalog doesn't cover,
  `npx @dall337/lore probe` gathers its fingerprints for an agent to read:
  the README, the manifests and their dependencies, the folders, docs and
  CI, and the repository's own rules. It needs no install and writes
  nothing. The agent proposes what kind of repository it is and the
  professionals it could hire; you choose in the HUD's Staff panel, or
  tell the agent.
- **Approve and activate: yours alone.** You approve each unit at its
  digest, then activate the staff, which writes `lore/profiles/lock.json`.
  Agents can't do either: LORE asks you to type a confirmation at a real
  terminal, and agents' shells have none. Run `lore profile approve` and
  `lore profile activate` in your terminal, or use the
  [owner HUD](#the-owner-hud). A unit written or adapted in your
  repository needs an independent review first, by another agent session
  or harness, or by you.
- **Requests** *(0.5.0)*. An agent working with you in chat brings the
  decision to you: `lore profile approve --ask` and `lore profile activate
  --ask` decide nothing, and put a request at the top of the owner HUD's
  Staff panel. You open it, decide there with the same checks, or
  decline it with a note.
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
terminal:

```sh
lore hud --owner
```

It takes over from the background HUD and opens a browser tab through a
one-time link. That tab can approve and activate, with the same words the
terminal asks you to type, until you press Ctrl+C. *(0.5.0)* When several
units wait, one form lists them all: type each one's id, and one button
approves the ones you filled in. Enter opens a new tab
and ends the old one's session. Every other HUD, including one an agent
starts, shows the same pages and can't act. The board works the same in
both.

*(0.5.0)* If you'd rather not type it, `lore init` and `lore update` offer
a shortcut once, at a terminal: on the desktop or in the Start menu on
Windows, a `.command` file on macOS, a `.desktop` file on Linux. A
double-click opens a terminal running the owner HUD. `lore shortcut`
makes or removes one later, and `lore uninstall` removes it.

If you work with your agent in chat, say so once: `lore mode chat`. The
session brief then tells the agent to run LORE's commands for you,
explain what they show, and bring your decisions to the owner HUD as
requests. `lore mode commands` has it give you each command in full.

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
