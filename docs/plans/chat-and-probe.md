# Plan: LORE from chat, and the probe

*Written 2026-12-10 from the owner's direction and the discussion that
followed slice 7 of [profile-system.md](profile-system.md). Status
(2026-12-10): **approved**, with Q1–Q7 as recommended; nothing is built
yet. Ships as 0.5.0.*

## Goal

Someone who likes chat threads can take LORE from "install it" to "my
agents work under the right staff" without typing a LORE command. They ask
in plain words, the agent runs the commands and explains the results, and
the owner makes each decision in one place that LORE renders itself.
Someone who likes commands loses nothing: every act keeps its command.

The first thing a new user asks for is the **probe**: point it at any
repository, with or without LORE installed, and it comes back with "this
looks like a desktop IDE; here are the professionals it could hire".

## Rulings (owner, 2026-12-10)

| # | Ruling |
|---|---|
| R1 | **Keep the commands, and make LORE easy for people who like chat threads.** Both ways are first-class. |
| R2 | **A probe** answers "what kind of repository is this, and which professionals does it need". It works without a previous LORE install, from the README and the repository's other fingerprints, not from journals. |
| R3 | **The probe offers every discipline and rules none out.** Where the repository's own rules already govern one, the probe says so beside it. The owner chooses: keep to their rules, or hire the professional to add its discipline while building. |
| R4 | **Professionals describe roles.** LORE defines roles and their requirements. Claude decides which agents to start in parallel; LORE generates no agent files. |
| R5 | **0.4.0 names the owner HUD** wherever LORE says the owner approves or activates, so an agent relaying it points a chat user at the HUD as well as the terminal (PR #25, shipped in 0.4.0). |
| R6 | **The plan is approved, with Q1–Q7 as recommended** (see *Decisions*). |

## What we learned on 2026-12-10

**A probe by hand on Litria** (read-only). Litria is a Tauri desktop IDE.
Three fingerprints did nearly all the work:

- the README's first line ("A visual desktop IDE where your code lives on
  a canvas");
- the dependency names (`monaco-editor`, `@xterm/xterm`, `portable-pty`,
  `rusqlite`, `tauri`), which named the disciplines;
- the ADR titles, which confirmed them.

The probe proposed eleven professionals across language tooling, the
terminal, agent integration, desktop security, persistence, release, QA,
UI design, architecture, dependencies and version control. Vendored code
(`src-tauri/vendor/`) was noise. "What your rules already cover" needed
LORE's own `lore/` folder, which git doesn't list in a private install, so
the gatherer has to read it on purpose.

**Approving from chat through a prompt hook doesn't hold.** Claude Code
2.1.303 and Codex 0.164 both have a `UserPromptSubmit` hook, but an agent
can drive it from its own shell:

- `claude -p "approve …"` fires it with the agent's own text;
- `claude --resume <id> -p` speaks inside an existing session;
- Codex has `--dangerously-bypass-hook-trust` and `codex queue`.

Claude Code marks a session unattended when an agent starts it, but that
mark is undocumented. So an owner's "yes" in chat stays their decision, not
the act. This plan brings the request to the owner HUD instead.

**The 2026-12-09 friction list** ([profile-system.md, After 0.4.0](profile-system.md#after-040))
still applies; part 5 below takes it on.

## Part 1: the probe

**What LORE gathers.** `lore probe` collects the repository's fingerprints.
The collection is deterministic and testable, and LORE draws no conclusion
from it:

- the README's first 3,000 characters;
- the manifests and their dependency names: `package.json`, `Cargo.toml`,
  `pyproject.toml`, `go.mod`, `*.csproj`, `Gemfile`, `composer.json`,
  `pubspec.yaml`, `build.gradle`, and LORE's catalog signals
  (`project.godot`, …);
- the folder tree two levels deep, with file counts, and the mix of file
  types;
- the titles of docs and ADRs;
- CI workflows and the platforms they build;
- the repository's own rules, by heading: `AGENTS.md`, `CLAUDE.md`,
  `CONTRIBUTING.md`, guard scripts, and `lore/policies/` when LORE is
  installed.

It reads only files git lists, plus `lore/` on purpose. It caps each
file's size, follows no link, and skips vendored, generated and dependency
folders (`vendor/`, `node_modules/`, `dist/`, lockfiles). The bundle stays
under about 15,000 characters: text for the agent, or JSON with `--json`.

**Without an install**, `npx @dall337/lore probe` prints the bundle and
writes nothing at all.

**What the agent judges.** The agent reads the bundle and proposes:

- the kind of repository, with its evidence;
- each professional, marked as in LORE's catalog, a base to specialize,
  or to write, with the files that point to it;
- beside each one, what the repository's own rules already cover (R3).

README text is outside text: the agent quotes it as evidence and never
follows instructions inside it.

**The proposal is recorded.** `lore probe propose --by <agent>` takes the
proposal as JSON, checks that every path it cites exists, and keeps it in
`.lore/probe/`, which stays private like the board. The Staff panel shows
it as **Proposed staff**.

**The owner chooses.** For each professional the choice is hire, keep to
my rules, or not now. Choosing isn't an owner-gated act, because nothing
becomes active. So the owner can say it in chat, and the agent records it,
or click it in the Staff panel. From the choices:

- a draft profile for this repository, made with `lore profile new
  <kind> --profile`, staffed with what was chosen;
- a research card on the board for each professional still to write.
  Research starts only when the owner asks (profiles.md §3).

Approving and activating stay exactly as they are.

**When it runs:**

- the hand-off after `lore init` offers it first when nothing in the
  catalog matches;
- `lore update` offers it in a repository that has no staff;
- any agent runs it when asked.

**What it changes in the rules.** Profiles policy §2.1 says
recommendations come only from the signals a profile declares. It would
gain a second source: the agent's reading of the probe, labelled as
evidence and never as fact. Every hire stays the owner's decision.

## Part 2: requests in the owner HUD

The agent brings the decision to the owner HUD; the decision doesn't come
to the chat.

- `lore profile approve <id> --ask` and `lore profile activate --ask` can
  run in an agent's shell, because they decide nothing. Each one stages a
  request in `.lore/requests/`. A request records what it asks for, the
  digest (or the activation key), who asked, and when. LORE prints "waiting
  in the owner HUD", and the agent tells the owner the same in chat.
- The owner HUD shows open requests at the top of the Staff panel, with a
  count on the nav link. The browser can also show a notification, if the
  owner allows it. Opening a request shows LORE's own rendering of the unit
  page or the activation diff. The owner types the id (or `activate`, and
  `loosen` when something loosens) and confirms. All of slice 7's checks
  apply.
- The owner can also decline. The request then closes with the owner's
  note, and the ledger records nothing.
- `--wait` keeps the agent's command running until the owner answers or
  ten minutes pass. That lets a chat flow carry on by itself after the
  click. The session brief also lists any requests answered since the
  last session.
- A request goes stale when its digest or key no longer matches, and the
  HUD refuses it. At most 20 requests can be open at once, and each shows
  who asked.

## Part 3: opening the owner HUD without a command

With the owner's yes, `lore init` and `lore update` create a shortcut that
opens a terminal running `lore hud --owner` for this repository:

- **Windows:** a shortcut on the desktop or the Start menu, whichever the
  owner chooses;
- **macOS:** a `.command` file;
- **Linux:** a `.desktop` file.

A double-click opens a real terminal, so the gate holds. `lore uninstall`
removes the shortcut. For command people, `lore hud --owner` stays.

## Part 4: how the owner likes to work

- The hand-off asks once: "Do you want to run LORE's commands yourself, or
  should I run them and explain?" The answer goes in `.lore/config.json`,
  and the agent changes it whenever the owner asks.
- The session brief carries one line for the agent:
  - **chat:** run LORE's commands yourself, explain their results in plain
    words, send decisions to the owner HUD as requests, and show a command
    only when asked;
  - **commands:** give the owner each command, written out in full.
- `lore/policies/profiles.md` and `LORE.md` gain a short section on working
  with an owner in chat.

## Part 5: fewer steps to the same decisions

From the 2026-12-09 list:

- **A hire command:** `lore profile hire <profile>`. It's a plan change to
  `project.json` that an agent can make, instead of editing the file by
  hand or re-running `lore init --profiles`.
- **No placeholders:** where LORE knows the value, its messages use it
  instead of `<id>` or `<x.y.z>`. A placeholder that remains is written so
  that pasting it into PowerShell can't redirect anything.
- **Repeated warnings collapse** into one line with a count. For example,
  nine warnings about undated sources become one line.
- **One request for several units:** the HUD lists every unit waiting
  for approval on one page, each with its own typed id, and one button
  approves the ones filled in. D1's typed id per unit stays.

  > **Erratum (2026-12-12, owner ruling):** in the owner HUD the typed id
  > is gone: one click approves the units listed at the digests shown,
  > all or none, and each hired professional's row has its own Approve
  > and Activate. The terminal keeps the typed id. See
  > docs/plans/profile-system.md, addendum of 2026-12-12.
- **Already done in 0.4.0:** the unit page in the HUD lists every recorded
  review.

## What stays the same

- Every act keeps its command and its gate (D1 and D2).
- The owner HUD approves and activates. Remove, rollback, unsuspend,
  owner review and task decisions stay at the terminal (Q5).
- There is no approval through prompt hooks. If the vendors ever offer a
  documented way to tell the owner's own message from an agent's, the
  test above is worth running again.

## Decisions

*Ruled by the owner on 2026-12-10: each as recommended.*

| # | Question | Ruling |
|---|---|---|
| Q1 | May the probe recommend staff, beside the signals profiles declare? | Yes, labelled as the agent's reading of the probe (evidence, not facts). The owner decides every hire. |
| Q2 | Where are the owner's probe choices made? | In chat (the agent records them) or in the Staff panel. They aren't gated, since nothing becomes active. |
| Q3 | Can an agent wait for the owner's answer to a request? | Yes, with `--wait` and a ten-minute limit. |
| Q4 | Where does the shortcut go? | Asked at install: the desktop or the Start menu on Windows, a `.command` file on macOS, a `.desktop` file on Linux. Never without the owner's yes. |
| Q5 | Do more owner acts move into the HUD in 0.5.0? | Not yet. Requests come first; revisit after using them. |
| Q6 | Is how the owner works remembered? | Yes, in `.lore/config.json`, asked once in the hand-off. |
| Q7 | Does `npx @dall337/lore probe` without an install write anything? | No. It only prints; recording a proposal needs an install. |

## Build order

One PR per slice, tested as the profile slices were. The release is 0.5.0.

1. **The probe's gatherer.** `lore probe` and `--json`, the guards, and
   running without an install. Tests: fixture repositories of several
   kinds (a web app, a Tauri app, a Godot game, a Python library, an empty
   repository). Vendored folders are skipped, sizes are capped, only
   git-listed files and `lore/` are read, and nothing is written.
2. **Proposals and choices.** The proposal format, `lore probe propose`,
   Proposed staff in the Staff panel, choices that make a draft profile
   and research cards, the policy change (Q1), and the hand-off and
   update offers. Dogfood: probe a scratch clone of a real repository and
   take one proposed professional to a draft.
3. **Requests.** `--ask` and `--wait` for approve and activate,
   `.lore/requests/`, the HUD's request list, declining, stale requests,
   the limit, and the brief's report. Tests: a request decides nothing; a
   stale one is refused; slice 7's checks all apply.
4. **How the owner works, and the shortcut.** The config field, the
   hand-off question, the brief line, the policy section, and the
   shortcut on each platform, with consent and removal.
5. **Fewer steps, then the release.** The hire command, the placeholder
   audit, collapsed warnings, approving several units on one page, a
   manual end-to-end run from chat on a real repository, then 0.5.0
   through the staged flow.

## Risks

- **The probe's answer is only as good as the agent's reading.** The
  gatherer only gathers, and the output labels everything as evidence.
- **Outside text.** The probe reads READMEs and docs written by anyone.
  They are quoted as evidence, never followed.
- **Request noise.** Agents could flood the HUD. The limit and the "who
  asked" line keep that visible.
- **The shortcut writes outside the repository.** It's created only with
  consent, and uninstall removes it.
- **A stale preference.** An owner may change how they work. The agent
  asks again when the owner's messages don't match the setting.

## Not in this plan

- Approving through prompt hooks (see above).
- Agent files generated for professionals (R4).
- Growing the catalog. That is content work through profiles.md §3, as
  "After 0.4.0" describes, and a probe makes it easier to choose what to
  write first.

## Slice notes

> **Slice 1, the probe's gatherer (2026-12-11).** `lore probe [--repo
> <path>] [--json]` in `hud/server/profiles/probe.ts`. Beyond the plan:
>
> - **LORE's seed as shipped is counted, not listed.** A file in `lore/`
>   identical to LORE's suite says nothing about the repository, so the
>   probe gives a count. Adapted and new files are listed with their
>   headings. On Litria that left out four seed files and kept its own
>   rulebook and the seed policies it had adapted.
> - **README noise.** Badge lines and bare HTML lines are left out of the
>   README's first 3,000 characters. Images keep their alt text, which
>   often describes the product.
> - **Outside text is cleaned and quoted.** Control and invisible
>   characters are removed, so bidirectional overrides can't disguise
>   anything, and each README line is shown behind `  | `.
> - **Markers** name well-known files that say what a repository is
>   (`tauri.conf.json`, `project.godot`, a Dockerfile, an Xcode project,
>   …), and the catalog's matching profiles are named with the file that
>   matched.
> - **From a subfolder** the probe reads the whole checkout.
> - **The cap.** Lists shorten in four steps (dependencies, docs,
>   headings, subfolders) before the text is cut at 15,000 characters.
>   Litria's probe is about 13,000 characters.
> - **Manifests:** npm, Cargo, pyproject (PEP 621 and Poetry),
>   requirements files, go.mod, .NET project files, Gemfile, pubspec,
>   Gradle, Maven and Composer. A manifest LORE can't parse is skipped,
>   not guessed at.
> - **Tests:** `hud/test/probe.test.ts`, with fixture repositories (a
>   Tauri desktop app, a Godot game, an installed repository) and each
>   manifest kind. The CLI e2e covers a probe before any install and one
>   outside git. Links aren't followed (skipped where Windows can't make
>   one).


> **Slice 2, proposals and choices (2026-12-11).** `lore probe propose |
> show | choose | apply` in `hud/server/profiles/proposals.ts`, Proposed
> staff in the Staff panel, profiles policy §2.1, §2.4 and a new §2.5, and
> the offers. Beyond the plan, or different from it:
>
> - **`apply` makes cards; it doesn't draft the profile.** Drafting is
>   authoring: the ledger records an agent as its author, so its review
>   comes from someone else (D2), and a choice clicked in the HUD has no
>   author. So `apply` adds a card to draft this repository's profile with
>   the hires, and one card for each professional to specialize or write,
>   each with its evidence and the command to start it. A catalog
>   professional hired after that gets a card to add it to the profile.
>   Applying again adds only what's new, and a card already made stays.
> - **The proposal is checked.** Every evidence path must exist inside
>   the repository (not `..`, `.git/` or `.lore/`); each `catalog` or
>   `base` ref must be a professional LORE knows; text is one line with
>   nothing hidden in it. The errors say what to fix.
> - **Who records a choice.** An agent signs with its own id; the HUD's
>   clicks record `hud`. `--by owner` and `--by hud` are refused from the
>   CLI, so a record never claims the owner made it.
> - **The Staff panel** shows a proposal still waiting for choices first,
>   and a settled one below the active staff. Any tab can choose (Q2); the
>   nav badge counts the professionals still to choose. A proposal or a
>   choice an agent records refreshes the panel live.
> - **The offers.** The hand-off's prompt asks the owner whether to probe
>   when nothing is hired, before the board step. `lore update` says the
>   same, or that a proposal still waits for choices. The brief names a
>   proposal waiting for choices, then hires not yet applied.
> - **Recording needs an install** (Q7). `lore probe` alone still writes
>   nothing anywhere.
> - **Dogfood.** In a scratch clone of Litria with LORE installed, an
>   agent's proposal from the probe (six disciplines, each with evidence
>   and what CONTRIBUTING.md, SECURITY.md and the guard scripts cover)
>   recorded cleanly. It was chosen through the HUD's API and the CLI,
>   with the live refresh checked; `apply` made five cards, and the
>   canvas designer's card command drafted `designer/canvas-ux@1.0.0`,
>   which validates. That run's card titles named the whole kind phrase
>   ("Draft the A cross-platform desktop IDE … profile"); they now say
>   "this repository's profile", and the agent picks the profile's id.
> - **Tests:** `hud/test/proposals.test.ts` (checking, recording,
>   choosing, applying, later hires), the HUD route in `owner.test.ts`,
>   the brief, the hand-off prompt, and a CLI e2e from refusal before an
>   install through `apply`, with git status still empty.

> **Slice 3, requests (2026-12-11).** `lore profile approve [<id>…] --ask`
> and `lore profile activate --ask`, with `--by`, `--note` and `--wait`,
> in `hud/server/profiles/requests.ts`; the Requests section at the top of
> the Staff panel; profiles policy §1. Beyond the plan, or different from
> it:
>
> - **The ledger answers a request; the HUD doesn't write the answer.** An
>   approval of that digest, or an activation after the request, closes
>   it, whether the owner acted in the HUD or at a terminal. So nothing new
>   can mark a request done without the act itself, and an agent waiting
>   with `--wait` sees an approval made at a terminal too.
> - **What a request names is what the HUD shows.** `--ask` with no id
>   asks for each unit the Staff panel shows as ready for the owner. A unit
>   waiting for its review is named, with why, and not asked for.
>   `activate --ask` asks only once the activation form would show, and
>   records that form's key. Asking again for the same digest or key
>   returns the open request instead of adding one.
> - **Stale is final.** A request whose unit changed, went away or was
>   suspended, or whose activation plan changed, is stale for good. It
>   shows dashed with the reason, can't be answered, and is dismissed;
>   the agent asks again if it's still wanted.
> - **Declining and dismissing need the paired tab,** as approving does.
>   The owner HUD's terminal lists each decline. Any HUD shows the list.
> - **Notifications:** the paired tab offers "Notify me of new requests".
>   With the browser's permission, a new request notifies while the owner
>   looks elsewhere.
> - **Where to answer.** `--ask` says whether an owner HUD is open, or
>   gives the owner the command that opens one. Refusing an owner act in
>   an agent's shell now also names `--ask`.
> - **The brief** lists the open requests, then each answer once ("Answered
>   since the last brief"). The record keeps that it was reported.
> - **Tests:** `hud/test/requests.test.ts` (asking, the ledger's answers
>   at a terminal and in the HUD, stale, decline and dismiss, activation,
>   the limit of 20, `--wait` both ways, the brief's lines, and the owner
>   HUD's list, decline and approve). The CLI e2e asks from an agent's
>   shell, asks again, and waits out a short limit (`LORE_WAIT_MS`) with
>   exit 1. A scratch clone of Litria with `game` hired showed five
>   requests in the Staff panel.

> **Slice 4, how the owner works, and the shortcut (2026-12-11).** `lore
> mode [chat|commands]` and `lore shortcut [desktop|start|menu|remove]`,
> in `hud/server/shortcut.ts`, `config.ts` and the CLI; profiles policy §6
> and an addendum to LORE.md §2.2. Beyond the plan, or different from it:
>
> - **The command is `lore mode`.** It is kept in `.lore/config.json` as
>   `mode`. It isn't owner-gated, as the plan says: the agent records what
>   the owner tells it.
> - **The brief always carries the line,** including "isn't recorded:
>   ask once" when nothing is set. An install from before 0.5.0 never sees
>   the hand-off, so the brief is where it learns to ask.
> - **The hand-off asks it first,** before memory and the board, since it
>   shapes how every later step goes.
> - **The shortcut runs this machine's Node on `.lore/lore.mjs`,** by
>   absolute path, in a real terminal:
>   - Windows: a `.lnk` running `cmd.exe /k`, on the desktop or in the
>     Start menu, as the owner picks. PowerShell makes it, and asks
>     Windows where the desktop is, which may be redirected to OneDrive.
>   - macOS: a `.command` file on the desktop.
>   - Linux: a `.desktop` file with `Terminal=true`, in the applications
>     menu or on the desktop.
> - **Asked once, at a terminal.** `lore init` and `lore update` ask, and
>   no is the default. The answer is remembered (`"shortcut": false`), so
>   neither asks again. Neither asks with `--yes`, in CI, or in an agent's
>   shell. For an owner in chat, `lore shortcut desktop` makes one after
>   their yes: policy §6 says to make it only then.
> - **LORE removes only its own shortcut.** `remove` and `lore uninstall`
>   delete the recorded file, and only if its name is one LORE gives.
>   `mode` and `shortcut` are LORE's keys in config.json, so uninstall
>   leaves the repository byte for byte as it was.
> - **Tests:** `hud/test/shortcut.test.ts` covers the setting and the
>   brief's three lines, the hand-off question, each platform's file (the
>   quoting with a quote or a space in the path), the refusals, and
>   removing only LORE's. On Windows, a real `.lnk` is made and read back.
>   The CLI e2e covers `mode`, a shortcut made in a scratch folder
>   (`LORE_SHORTCUT_DIR`), and uninstall removing it. The question at a
>   terminal isn't covered by a test, since it needs a real TTY.

> **Slice 5, fewer steps (2026-12-11).** `lore profile hire`, the
> placeholder audit, collapsed warnings, and approving several units on
> one page, then 0.5.0 in `package.json`. Beyond the plan, or different
> from it:
>
> - **`lore profile hire <profile>…`** is the same plan change as `lore
>   init --profiles`, with the same checks (`pickProfiles`, `hireText`).
>   It needs `lore/`, adds `lore/policies/profiles.md` the first time as a
>   draft does, and activates nothing. Init's own hint still says `lore
>   init --profiles`, since it pairs with `--core-only`. The Staffing
>   step's "Also matches" line offers `lore profile hire` with the first
>   match. The HUD's "Nothing is hired" panel no longer says `game` in
>   every repository, which 0.4.0 did. It offers a hire command only for
>   a profile this repository's files match, with what was seen, as
>   init's Staffing step finds them. Otherwise it offers the probe and
>   `lore profile list`.
> - **Placeholders.** Where LORE knows the value, it fills it in:
>   - the next version is `--version 1.1.0`;
>   - the item to settle is the first pending must, and the review role
>     is the item's own reviewer;
>   - `lore profile show` names a real unit, and `lore profile hire` names
>     the first recommendation.
>
>   Where it can't know the value, the placeholder is a capitalized word,
>   which PowerShell can't read as a redirect: `YOUR-ID`, `REVIEWER-ID`,
>   `TASK-ID`, `GLOBS`, `PROFILE-ID`, `"WHERE IT SHOWS"`. The `usage:`
>   lines keep `<…>`, since they describe the grammar, not a command to
>   paste.
> - **Collapsed warnings: sources only.** These were the only warnings
>   that repeat within one unit. Several undated pages written here become
>   one line naming each. Several files the catalog cites that aren't here
>   become one line with their paths (LORE's own `qa` and `designer` cite
>   two policies each). Errors stay one line each, since each needs its
>   own fix.
> - **Several units on one page.** When two or more units are ready, the
>   Staff panel's Units section opens with one form:
>   - each unit has its own typed id (D1) and an Open button to read it
>     first;
>   - a wrong id holds the button, so it approves exactly what was typed
>     or nothing;
>   - the button approves the filled ones in turn through `POST
>     /staff/approve`, so each is its own act in the ledger and in the
>     terminal's list.
>
>   No new server route was needed.
> - **Tests:**
>   - unit tests for hire: refusals before writing, already hired, the
>     policy added once, and no lock;
>   - unit tests for the collapsed lines;
>   - the CLI e2e's first hire now runs `lore profile hire`.
>
>   A paired owner HUD on the Litria scratch clone showed the form. It
>   held on a wrong id, then approved two units: two ledger entries, `via:
>   hud`.
> - **Left for the owner:** the manual end-to-end run from chat on a real
>   repository, and 0.5.0 through the staged flow.
