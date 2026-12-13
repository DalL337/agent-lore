# Plan: profiles — the PMP and its staff

*Written 2026-12-04 from the owner's brief ([profile-system-brief.md](profile-system-brief.md))
and the rulings below; each ruling is settled. Status (2026-12-05):
**approved** with decisions D1–D8 as recommended; slice 1 merged (#18),
slice 2 pushed, slice 3 built. Ships as 0.4.0.*

## Goal

A project hires the professionals its work needs, and every task inherits
their standards. One command recommends the hiring from what the repository
shows, the owner approves it, and the approved staff is pinned in a lock
file. From then on, a task in a professional's scope cannot close until that
professional's requirements are met and independently reviewed. Without
profiles, LORE works exactly as it does today.

## Rulings (owner, 2026-12-04)

| # | Ruling |
|---|---|
| R1 | **A profile is a PMP staffing an office.** It doesn't hold the standards itself; it decides which professionals the work needs and who reviews whom. |
| R2 | **Professionals are reusable.** Each ships with barebones rules, so one QA can be hired by several profiles. |
| R3 | **Refinement is offered to the owner.** LORE offers to refine a professional for the project by researching the domain's established professional standards. A playtest QA, a UI/UX QA and a web-engine QA all differ. |
| R4 | **Refinements have two layers.** (1) The *domain specialization*, such as playtest QA for any game, is built from research and reusable on the next project. (2) The *project's own choices*, such as pass bars and platforms, go in project config. Research feeds only layer 1. Base rules are a floor: refinements add or tighten and never loosen. Refining is optional and works offline. Everything stays a draft until the owner approves it. |
| R5 | **The plan is approved, with decisions D1–D8 as recommended** (see *Decisions*). The feature is a minor release: **0.4.0**, bumped in slice 7. |

## What LORE has today

The plan is built on these mechanisms. Section 10 of the brief asks for this
assessment before any design.

| Mechanism | Where | What it gives profiles |
|---|---|---|
| Authority order: enforcement code, then LORE.md, then policies, then judgment | `lore/LORE.md` §1 | A slot for staff requirements, between the policies and judgment. |
| Dispatch table: "task involves X → load policy Y" | `lore/LORE.md` §2.2 | **The shipped suite already works like a software profile.** Its rows are a staff list (implementer, git, verifier, security reviewer). Profiles add rows to it; they don't build a second system. |
| Claims: appended, timestamped prose lines at the coordination location, confirmed by reading back | `orchestration.md` §2 | Where a task is authorized. The claim gains a `task:` reference. |
| Identity: platform-rooted path ids, registered each session; sub-agents act under their parent's id | `memory.md` §3, `orchestration.md` §1 | What "independent reviewer" can mean (D2). |
| Board: `.lore/board.json`, a status record whose cards link evidence | `board.md`, HUD | Cards link task records; the HUD can refuse to move a card to done. |
| Journals with a `Policies:` line | `research.md` | The research trail for profile authoring; the line can show the staff in use. |
| Tooling's research arm: PRD → candidates → primary sources → proposal → owner decides → register | `tooling.md` §1–§5 | The template for researching and authoring professionals. |
| Guards that grow out of prose (`memory-lint.mjs` and the others) | `lore/scripts/` | The model for `profile-check.mjs`. |
| Install changes planned as data and then applied; `--dry-run`, `check`, `update` and `uninstall` all read the same plan | `hud/server/init.ts` | Hiring becomes plan changes, so dry-run, check and uninstall cover it at no extra cost. |
| `lore session` brief at every session start (under Claude's 10,000-character cap) | `hud/server/main.ts` | Surfaces staff, open obligations, and drift since approval. |
| Owner's `lore/` is read-and-adapt; `update` never touches it | `init.ts`, [lore-init](lore-init.md) ruling D4 | Profiles stay adaptable. An edit becomes a change awaiting approval, not a silent one. |
| Reserved `review` scope, empty | `policies/reserved/review.md` | Where rules learned from reviews accumulate. |

**An honest baseline:** most of LORE's governance today is written rules
that agents follow, backed by three guards and the CLI. This plan says, for
every guarantee, whether code enforces it or a written rule does, and what
remains uncovered (see *Trust boundaries*). Section 2 of the brief asks for
"deterministic enforcement". Here that means the CLI and the guard resolve
and check requirements. It cannot mean that an agent is physically unable
to ignore a file.

## The layers

| Brief layer | In LORE | File |
|---|---|---|
| Core | `lore/LORE.md`, `lore/policies/*`, guards. Unchanged, and still the highest authority. | — |
| Domain profiles | **Profiles** (the PMPs) and **professionals** (the staff), including domain specializations (R4 layer 1). | `lore/profiles/<id>/<version>/` |
| Project configuration | What was hired, parameter values, scope paths, resolved conflicts, permitted waivers (R4 layer 2). | `lore/profiles/project.json` |
| Task context | One record per task: the staff assigned to it, its pinned requirements, their status and evidence. | `.lore/tasks/<id>.json` |

`project.json` and the lock relate the way `package.json` and its lockfile
do. `project.json` states intent; `lore/profiles/lock.json` records exactly
what resolved, with digests (content hashes).

LORE.md §1 gets a new line in its authority order, after the policies:
*hired staff requirements, as locked. They add to the policies within their
scope and never override them.*

## The files

| Path | What | Who writes it |
|---|---|---|
| `suite/catalog/<id>/<version>/` (in the package) | Shipped profiles and professionals. Only the hired ones are copied into the project. | LORE releases |
| `lore/profiles/<id>/<version>/` | The project's copy of each hired unit. Earlier versions stay, so rollback works offline. | `lore profile` (copy, draft); the owner (adapt) |
| `lore/profiles/project.json` | Layer 2: the project's own choices | The owner, through `lore profile` or by hand |
| `lore/profiles/lock.json` | Resolved ids, exact versions, digests, schema version, and digests of `project.json` and the approvals | `lore profile` only |
| `lore/profiles/ledger.jsonl` | Append-only record of drafts, reviews, approvals, activations, suspensions, rollbacks and waivers | `lore profile`, `lore task` |
| `.lore/tasks/<id>.json` | Task records. Private like the board; with `--commit` they stay private too. | `lore task` |
| `lore/policies/profiles.md` | New seed policy: hiring, refining, authoring, and working under staff | Suite |
| `lore/scripts/profile-check.mjs` | New guard: lock digests, task records, scope against branch diff | Suite |

Everything in `lore/profiles/` is governance, so it follows `lore/`: private
by default, shared under `lore init --commit`.

## Schema (version 1)

JSON for the machine-readable part, matching `board.json` and `config.json`;
LORE keeps zero runtime dependencies (D7). Each unit also has a markdown
document for people. It explains the discipline (terms, workflow, how this
professional thinks) and cites requirement ids without restating them, per
documentation Rule 3: a copied list is a future contradiction.

**Professional** (`professional.json` + `ROLE.md`):

```jsonc
{
  "schema": 1,
  "kind": "professional",
  "id": "qa/playtest",               // path-shaped, deepened as needed (memory §3's principle)
  "version": "1.0.0",
  "title": "Playtest QA",
  "extends": "qa@1.0.0",             // base it specializes; exact version; absent for a base
  "requirements": [
    {
      "id": "qa/playtest:session",   // stable: <unit>:<slug>
      "level": "must",               // must | should
      "text": "…",
      "check": "review",             // review | evidence | builtin:<name> | validator:<id>
      "basis": "established-practice", // binding | constraint | established-practice | recommendation | assumption
      "sources": ["s1"],
      "waivable": false
    }
  ],
  "raise": ["qa:regression"],        // inherited should → must
  "deliverables": [{ "id": "qa/playtest:report", "text": "…" }],
  "reviews": [],                     // review obligations this role carries for its own work
  "capabilities": ["human-playtester"],
  "parameters": [{ "id": "qa/playtest:sessions-min", "type": "integer", "default": 1, "min": 1, "max": 20 }],
  "validators": [],                  // declared only; never run without trust (D4)
  "sources": [{ "id": "s1", "title": "…", "publisher": "…", "version": "…", "published": "…", "retrieved": "2026-12-04", "url": "…" }],
  "limitations": "…"
}
```

**Profile** (`profile.json` + `PROFILE.md`), the PMP:

```jsonc
{
  "schema": 1,
  "kind": "profile",
  "id": "game",
  "version": "1.0.0",
  "signals": [                       // discovery evidence only; never used for enforcement
    { "file": "project.godot" }, { "file": "**/*.uproject" },
    { "manifest": "package.json", "dependency": "phaser" }
  ],
  "staff": [
    { "role": "level-designer", "professional": "design/level@1.0.0",
      "scope": { "paths": "param:game:levels-path", "kinds": ["level"] } },
    { "role": "playtest-qa", "professional": "qa/playtest@1.0.0",
      "scope": { "kinds": ["level", "mechanic"] } }
  ],
  "reviews": [{ "of": "level-designer", "by": "playtest-qa" }],
  "requirements": [],                // cross-role ("a design doc exists before production")
  "parameters": [{ "id": "game:levels-path", "type": "glob", "default": "levels/**" }],
  "requires": [], "conflicts": []
}
```

Lifecycle state is **not** part of a unit's content, because that would
change its digest. State lives in the ledger and is keyed by digest. A
version is *draft*, *reviewed*, *approved*, *active* (in the lock),
*suspended*, or *retired*.

## Composition semantics

1. **Specializations never loosen, by construction.** A unit that
   `extends` another inherits every base requirement with the same id and
   text. It can add requirements, raise `should` to `must`, narrow
   parameter bounds, and add deliverables, reviews and capabilities. The
   schema has no field for removing, rewriting or lowering anything, and
   `validate` rejects an id that collides with an inherited one.
2. **Mandatory requirements accumulate.** The union is taken by id. Two
   units carrying the same id with different content is a conflict.
3. **References are exact versions.** If two profiles hire the same
   professional at different versions, that is a conflict, and the owner
   resolves it with a pin in `project.json`.
4. **Parameters with the same key intersect their bounds.** An empty
   intersection is a conflict. Project values must fall inside the
   intersection.
5. **Declared conflicts** (`conflicts` on a profile or a requirement) stay
   conflicts until `project.json` records the owner's resolution, with its
   date and the requirements it settles.
6. **Load order never decides anything.** The resolver sorts by id, so its
   output is a pure function of the lock, the units, `project.json` and the
   task's declaration. A test shuffles the inputs and requires identical
   output.
7. **An unresolved conflict blocks only the roles it touches.** Work
   outside those roles proceeds, so the cost stays proportionate to the
   work.
8. **Core cannot be overridden.** No unit may use requirement ids under
   `core:` or under a policy's name, and the schema has no override
   construct. Prose that contradicts core loses under LORE.md §1. Catching
   such prose is the reviewer's job, since no machine can read intent.

Prose-level conflicts, such as a designer saying "ship the rough cut" while
QA says "full regression first", can't be detected by a machine. Authors and
reviewers record them as declared conflicts. An agent that meets one while
working runs `lore task conflict`, which blocks the roles involved until the
owner decides.

## Approval and lifecycle

- **Approval is an owner act, gated (D1).** `lore profile approve <id>`
  needs a real terminal and the owner typing the unit's id against a digest
  prefix the command shows. Agents' shells have no terminal, so they get a
  refusal that says what the owner has to do. Approval of the same thing in
  the HUD comes in slice 7.
- **Reviews are agent or owner acts.** `lore profile review <id> --by
  <agent-id> --verdict pass|changes` is recorded in the ledger; it must come
  from an identity other than the author's (D2).
- **Activation** writes the lock. It requires an approved digest for every
  unit and every `extends`/`staff` reference, plus a clean resolve.
- **Drift** means a unit or `project.json` differs from its locked digest.
  `lore check` exits 1, the session brief names the change, `task open`
  blocks the roles affected, and the generated staff block marks them
  *changed since approval*. Editing stays allowed (read-and-adapt). The edit
  simply becomes a change awaiting approval.
- **Upgrade** (`lore profile upgrade <id>`) shows a diff by requirement id:
  added, raised, text changed, removed. A removal is labeled *loosens* and
  needs the owner to acknowledge it separately. The upgrade then needs the
  usual approval.
- **Rollback** restores an earlier lock from the ledger, after checking that
  those versions' files are still in `lore/profiles/` with matching digests.
- **Removal** drops a unit from the lock. Its files and the ledger stay, and
  task records keep their own copies, so past evidence still reads.
- **Suspension** (for security or integrity defects) is recorded in the
  ledger. Open tasks under a suspended unit show it and block, and pinning
  never prevents the fix.
- **Open tasks keep their pinned context.** `lore task migrate` moves one
  to the new lock explicitly, and the ledger records it.

## Tasks

`lore task open <id> --paths <globs> [--kind <k>] --by <agent-id>` runs
when work is claimed:

1. The resolver matches the task's paths and kind against every active
   scope rule, giving the **required roles**. An agent can add roles but
   can never drop one. The guard later compares the branch's diff against
   the declared paths, so under-declaring scope shows up.
2. It writes `.lore/tasks/<id>.json`. The record holds the unit ids,
   versions and digests; the effective requirements with status `pending`;
   the deliverables, reviews and capabilities; any unresolved conflicts;
   and the producer's identity. The id defaults to the board card's id when
   the board is the status record.
3. It prints a compact requirement block for the agent's context and the
   claim suffix to append: `— task: forest-level (staff: level-designer;
   review: playtest-qa)`.

A task that no scope rule matches runs on core rules alone. A
`project.json` setting can change that to "ask the owner". If the kind is
unknown or scope rules conflict, the task is *blocked* until the owner
decides. `lore task rescope` re-resolves the task and appends the change.

**Statuses:** `pending`, `satisfied` (with evidence: journal, PR, file, or
check output), `failed`, `blocked` (with the reason, such as a missing
capability, no reviewer available, an untrusted validator, a conflict, or
drift), `n/a` (with a justification), and `excepted` (only where the
requirement is `waivable`, with an owner approval ref). A missing check is
never recorded as passing.

**Closing:** `lore task close` refuses while any `must` is `pending`,
`failed` or `blocked`, and lists what's open. The HUD refuses to move a
linked card to the done column for the same reason, and says so on screen
(security Rule 4: refusals are visible). The guard flags any closed record
that skipped the gate, for example after a hand edit. The claim's RELEASE
line cites the closed task. Completion stays the one path it is today
(claim, journal, PR, card), now with evidence attached.

**Independent review (D2):** `lore task review <id> --as <role> --by
<agent-id>` counts only when `<agent-id>` differs from the producer's
registered id and is not a sub-agent of it. Sub-agents act under their
parent's identity (orchestration §1). The owner can always review.

## Validators and trust (D4)

- **Built-in checks** are part of LORE, are declarative, and run no code
  from the profile: `file-exists`, `glob-matches`, `json-valid`,
  `heading-present`. Requirements can use them in this feature.
- **Executable validators** are declared in the schema: a command template,
  inputs, an output contract (JSON with requirement, status and evidence),
  and permissions (network, the paths it writes). Activating a profile
  never authorizes running one. Each validator needs its own `lore profile
  trust <validator>`, which records its digest and permissions in the
  ledger, before it can run. Until then the requirement is `blocked:
  validator not trusted`. Whether this feature runs trusted validators at
  all, or only defines the interface, is D4.

## Discovery in `lore init`

A **Staffing** step comes after the agents are wired:

```
Staffing — what this repository shows (evidence, not facts):
  project.godot · scenes/*.tscn         → game 1.0.0 (catalog)
  levels/ · docs/gdd.md                 → level design: no professional yet (gap)
? Hire: (core only) / game / choose…
  game 1.0.0 hires design/level, qa/playtest · reviews: playtest-qa reviews level-designer
? Approve game 1.0.0 (3f9a…)? Type "game" to approve: game
  ✓ lore/profiles/   game@1.0.0 locked · 1 gap left for the hand-off
```

*(Illustrative. The catalog's actual contents are D6.)*

- **Evidence is collected only from declared signals** (globs and manifest
  keys) matched against `git ls-files`. It is deterministic, offline, and
  reads nothing as an instruction. Each recommendation shows the signals
  that produced it, the gaps, and its assumptions. With no signals, the
  answer is "core only" plus a question; LORE never invents the project's
  intent.
- **Non-interactive runs:** `--profiles game,web` selects them and
  `--core-only` says so explicitly. `--yes` never hires anything. Selecting
  an unapproved unit without a terminal records it as *selected, awaiting
  approval* and prints the command for the owner. An already-approved lock
  (a team's, committed) activates offline without prompting.
- **The changes are plan changes** (the `lore/profiles/` group), so
  `--dry-run`, `check` and `uninstall` cover them unchanged.
- **The hand-off prompt** gains a step after the board. If there are gaps
  or barebones hires, it offers refinement (R3). Research never starts on
  its own.

## Research and authoring: `lore/policies/profiles.md`

The new policy's dispatch row: "hiring, refining or authoring a profile or
professional" → `lore/policies/profiles.md`. Its procedure follows
tooling.md §1, which LORE already trusts:

1. **Journal first** (`research.md`). State the scope: which professional,
   which domain, and which questions need answers.
2. **Use primary sources:** standards bodies, official platform
   documentation, recognized practitioner references. Record each source's
   identity, its version or publication date, the date it was retrieved,
   and which requirements it supports. Documentation Rule 7 applies in
   full: a source nobody can open doesn't exist.
3. **Classify every requirement's basis:** binding obligation, technical
   constraint, established practice, recommendation, or assumption.
   Disagreements between sources are kept as such, not smoothed over.
4. **Draft into the schema** with `lore profile new --extends qa`. External
   text is evidence, quoted and never followed, and a draft can't activate.
5. **Run `lore profile validate`:** structure, never-loosen, composition
   against the active staff, and source records. A requirement claiming a
   basis with no source gets a warning.
6. **Get an independent review (D2), then the owner's approval (D1).**
7. **Respect privacy:** queries name the domain, never the project. No
   private code, names or paths go to outside services.

**Without research access** (offline, no web tool, thin evidence), the
policy says so and offers manual authoring or deferral, with a barebones
hire in the meantime. It never invents sources or standards.

The **generated instruction files** (the AGENTS.md copy and Claude's
block) gain a short staff block taken from the lock: the hired roles,
their scopes, and "before working one of these scopes: `lore task open`".
The owner's `lore/LORE.md` is left untouched. The block is pointers only,
to stay inside the Codex 30 KiB budget. Without a lock, there is no block
and the generated files are byte-identical to today's.

## Trust boundaries

| Boundary | Held by | Not covered |
|---|---|---|
| Repository content during discovery | Code: only declared signals are matched; nothing is read as instructions | The hand-off agent reads the README as a person would. The policy treats it as evidence. |
| External research content | Code: it only reaches drafts, and drafts never resolve | Injected text that a reviewer misses. Hence a required independent review, then the owner. |
| Approval | Code: terminal gate, ledger, digest-keyed | An agent that fakes a terminal on purpose. Every approval appears in the next brief and in the HUD. |
| Edits after approval | Code: digest checks in `check`, `session`, `task open` and the guard | An agent reading the edited text before the next check. The session brief flags it at start. |
| Validators | Code: never run without a trust entry (digest and permissions) | A trusted validator that misbehaves. That is security review in D4's slice. |
| Core supremacy | Code: no override construct, reserved ids. Review: prose. | Prose that contradicts core but slips past review. LORE.md §1 still governs. |
| Applicability | Code: scope resolution; the guard compares the diff with the declared paths | Work done outside any branch or PR. |
| Completion | Code: `task close`, the HUD's done-column refusal, the guard | Hand edits between guard runs. |
| Network and privacy | Code: this feature makes no network calls. Policy: queries stay minimal. | The agent's own tools, governed by its harness. |

## Existing policies: core, profile, or project?

Section 10 of the brief asks for a per-policy evaluation. **My
recommendation: nothing moves in this feature (D5).** Today every policy
stays core. The candidates are listed here so that each one can get its own
ruling later:

| Policy | Today | Candidate | Why it might move | Why it might stay |
|---|---|---|---|---|
| implementation | core | `engineer` professional | Its rules are software-specific (effects, platform gates) | Nearly every LORE repository is software |
| ui-ux | core | `designer/ui` professional | It is a discipline with its own review criteria | Ruled seed-suite policy on 2026-11-02 |
| release | core | `release-engineer` professional | Software release mechanics | Its slots are already project config |
| verification | core | stays core; Rule 1 is project config | — | Universal evidence discipline |
| creative, innovate | core | stay core | — | They describe working with the owner, not a discipline |
| research, orchestration, memory, board, documentation, git, security, adversarial-check, tooling | core | stay core | — | Universal governance |

## Compatibility and migration

- **No lock means core only.** Existing 0.3.0 installs behave identically
  after `lore update`. A test runs install → update → `git status` clean,
  and checks that the generated files are byte-identical.
- **`update` still never touches `lore/`.** The first hire adds
  `lore/policies/profiles.md` if it is missing and says so; it's a new
  file, which then belongs to the owner. Profile upgrades go through `lore
  profile upgrade` and never happen implicitly.
- **Schema versions:** every artifact carries `"schema": 1`. A future
  migration is a numbered, tested function. Files are kept as they were in
  `.lore/originals/`, the mechanism `uninstall` already uses, and are
  tested against fixture installs.
- **Uninstall:** `lore/profiles/` belongs to the owner's `lore/` and is kept
  unless `--all`. Task records are kept with `.lore/` unless `--all`.
- **Digests and Windows:** text is hashed after normalizing to LF, so a
  clone with `autocrlf` doesn't read as tampered. A test covers this.

## Build order

One PR per slice, tested the way `init` is: scratch repositories, and
`git status --porcelain` empty afterwards. The release is 0.4.0.

1. **Format and validation.** Schema 1, the loader, `lore profile
   list|show|validate`, digest canonicalization, the catalog folder, and
   the base professionals (D6). Tests: valid and invalid fixtures, each
   never-loosen rejection, digest stability across CRLF.
2. **Resolver.** Extends chains, accumulation, parameter intersection,
   declared conflicts and resolutions, and `lore profile resolve`. Tests:
   every conflict class is surfaced with both sources; shuffled inputs give
   identical output; core-namespace ids are rejected.
3. **Lock, ledger, approval and lifecycle.** The terminal gate, `review`,
   `approve`, `activate`, `remove`, `upgrade` (with the requirement diff),
   `rollback`, `suspend`, drift in `check` and `session`, and the staff
   block in the generated files. Tests: a non-terminal approve is refused;
   tamper is detected; rollback restores; removal keeps evidence; an
   install with no lock is byte-identical.
4. **Init staffing.** Signals, recommendations with rationale and gaps,
   `--profiles`, `--core-only`, the non-interactive rules, and plan
   integration. Tests: one scratch repository per discovery state, dry-run
   writes nothing, uninstall restores.
5. **Tasks.** `lore task open|show|status|review|rescope|conflict|close|migrate`,
   the claim suffix, card links, the HUD's done refusal, and the
   `profile-check.mjs` guard. Tests: a role can't be dropped; self-review
   and sub-agent review are refused; closing with pending items is refused;
   a missing capability shows as blocked; rescoping re-resolves; an open
   task keeps its pins across an upgrade.
6. **Research and authoring.** `policies/profiles.md`, its dispatch row,
   the hand-off step, `lore profile new`, source checks, and built-in
   checks. **Dogfood test:** author the first specialization and the first
   domain profile (D6) through the workflow itself, then review and
   approve them. That run is the acceptance demo.
7. **HUD and release.** Task requirements in the card drawer; profile diffs
   and approval as a rendered page. Executable validators come here or
   later, depending on D4. A manual end-to-end run on a real repository,
   then 0.4.0 through the staged flow.

## Decisions

*Ruled by the owner on 2026-12-04: each as recommended.*

| # | Decision | Ruling |
|---|---|---|
| D1 | How is owner approval gated? | A real terminal with the unit's id typed in, and the HUD from slice 7. The uncovered risk (an agent faking a terminal) is stated above. |
| D2 | What counts as an independent reviewer? | A different primary identity (another session or harness) or the owner. Sub-agents don't count, since they act under their parent's id. |
| D3 | Where do profiles and task records live? | Profiles in `lore/profiles/` (they follow `lore/`'s privacy); task records in `.lore/tasks/` (always private, like the board). |
| D4 | Executable validators in this feature? | Define the interface and the trust step; ship built-in declarative checks only; run executable validators in a later slice with its own security review. |
| D5 | Reclassify existing policies now? | No. Every policy stays core; the candidates table above gets a ruling per policy later. |
| D6 | What ships in the first catalog? | Barebones `qa` and `designer` only, written from LORE's own rules (no external claims). The first domain profile, `game`, with `qa/playtest` and `design/level`, is made by dogfooding slice 6, not shipped untested. |
| D7 | Manifest format | JSON plus a markdown role document that cites requirement ids. Zero dependencies, like the board and config. |
| D8 | Names | `lore profile …` for profiles and professionals, `lore task …` for tasks; path-shaped ids (`qa/playtest`); requirement ids `<unit>:<slug>`. |

## Risks and open checks

- **Agents' shells have no terminal.** D1 depends on this. Check it for
  Claude Code and Codex in slice 3 before relying on it.
- **Bloat in the brief and the context.** The staff block and `task open`
  output must stay small: pointers and ids, with the full text one command
  away. Measure against the 10,000-character brief cap and the 30 KiB
  Codex budget.
- **Over-ceremony.** A small task in a hired scope still opens a task
  record. If that proves heavy, add a project-level threshold, recorded as
  an earned rule. Don't weaken the gate silently.
- **Research quality.** It depends on the agent's tools. The policy's
  honesty rules (no invented sources, disagreements kept) matter more than
  the schema.
- **Identity is self-reported.** Agents state their own `--by` ids. The
  check is consistency with the session registry, not cryptography, and
  the plan says so.

## After 0.4.0

*(Owner, 2026-12-04: down the road, not part of this build.)* Once the
feature is built, research the professional titles used in real teams and
define barebones essential professionals under specific prebuilt profiles,
so the catalog offers more than D6's `qa` and `designer`. It would go
through slice 6's own research workflow, one profile at a time, and ship
as catalog content in 0.4.1 or similar. Content that needs no schema change
needs no new feature release.

*(Owner, 2026-12-09: revisit later.)* Lower the CLI bar for new users.
Taking one profile from draft to active took the owner many commands
at a terminal, and the slice 6 dogfood showed where the friction is:

- a review per unit, then an approval prompt per unit (typing each name),
  then activation, for five units;
- placeholders in LORE's messages and in agents' instructions (`<id>`,
  `<x.y.z>`) that PowerShell reads as redirection when pasted;
- hiring with no command of its own: `project.json` is edited by hand or
  by an agent, unless `lore init --profiles` does it;
- long output, such as nine near-identical warnings about undated
  sources;
- an owner's review recorded while an agent's was still running, with no
  single view of a unit's reviews before approving it.

The owner-gate ruling stands: the owner still decides at a terminal. The
work is fewer steps to make the same decisions, not fewer decisions.

## Slice notes

> **Addendum (2026-12-05, slice 1: format and validation).** Built on
> branch `feat/profile-format`. These choices go beyond the plan above and
> don't change any decision:
>
> - **Layout.** A unit lives in `<id>/<version>/`. The version folder is
>   recognized by its semver name, and the manifest's file name decides
>   the kind. A unit holds its manifest and its document, nothing else.
>   Files the system writes on its own (`.DS_Store`, `desktop.ini`,
>   `Thumbs.db`) are skipped. Any other hidden file is refused, since LORE
>   would neither read nor hash it, and so are links, subfolders and other
>   files. A version folder without exactly one manifest is an error of its
>   own; it doesn't make the id's other versions look like a second kind.
> - **Digest** (`hud/server/profiles/digest.ts`): SHA-256 over the unit's
>   files in name order, each framed by its name and length. JSON is hashed
>   in canonical form (sorted keys, no spacing), and other text with LF
>   endings and no BOM. Layout and line endings never read as an edit.
> - **One id space per unit.** Requirements, deliverables, reviews,
>   parameters and validators all take `<unit id>:<name>`. An id that
>   belongs to a base is refused anywhere but `raise` and `parameters`.
>   Declaring an inherited parameter again is how a specialization narrows
>   it. Its bounds carry down the chain, so a later specialization can't
>   widen a bound that an intermediate one left out (a test covers that
>   case, reproduced against the first draft). Narrowing can't leave a
>   range that no value fits, and it can't reword the parameter's text.
> - **Reserved ids** (semantics 8, done here rather than in slice 2): a
>   unit id's first segment can't be `core`, `lore`, or any policy's name,
>   whether from the suite or from the project's own `lore/policies/`.
>   A catalog unit named like one of the project's own policies is left
>   out of that project with a warning, not refused: there its ids would
>   read as the policy's, and only the owner can rename the policy.
> - **What a reviewer can't see is refused:** a key written twice in one
>   JSON object (JSON keeps only the last), and invisible characters in a
>   manifest or a document: every default-ignorable code point, which
>   covers direction overrides, zero-width marks, soft hyphens, variation
>   selectors and Unicode tag characters. Emoji keep a joiner between
>   pictographs and one presentation selector after a character that has
>   an emoji form. They're refused whether written directly or as JSON
>   escapes, which parsing turns into the real characters. This narrows
>   the "injected text that a reviewer misses" gap in *Trust boundaries*;
>   it doesn't close it.
> - **`requires`**, checked here rather than left to slice 2: a profile it
>   requires must exist, be valid, and not require its way back in a
>   circle.
> - **Precedence.** When both the project and the catalog hold a version,
>   the project's copy is the one used. `lore profile show` says whether
>   the two copies differ.
> - **Schema shapes the plan left open:** `reviews` on a professional is
>   `{ id, text, by: owner | peer }`. A conflict is `{ with, note }`. A
>   builtin check takes `args` (`file-exists: path`, `glob-matches: glob`,
>   `json-valid: path`, `heading-present: path, heading`), and each value
>   can be `param:<id>`, naming a parameter of the matching type (a glob
>   for `glob`, a string otherwise). A source needs a `url` (with
>   `retrieved`) or a repository `path`. A validator declares
>   `command`, `inputs` and `permissions { network, writes }`. A
>   builtin's `path` or `glob`, a glob parameter's values, a string
>   parameter's default where a builtin reads it as a path, and a
>   validator's `writes` stay inside the repository. The builtin runner
>   (slice 6) checks resolved values again, since the project sets its own.
> - **D6 as built:** `qa@1.0.0` and `designer@1.0.0` in `suite/catalog/`.
>   Each requirement cites LORE's own policies by repository path; nothing
>   cites an outside source.

> **Addendum (2026-12-05, slice 2: resolver).** Built on branch
> `feat/profile-resolver`. These choices go beyond the plan above and don't
> change any decision:
>
> - **`project.json`, schema 1:** `profiles` (exact versions, one per id),
>   `pins` (unit id → version), `parameters` (id → value) and
>   `resolutions` (`{ between, decided, decision, settles }`). It's read as
>   strictly as a unit: unknown fields, a key written twice and invisible
>   characters are refused. Waivers and the setting for tasks no scope
>   matches come with tasks (slice 5).
> - **A project hires profiles, never professionals directly** (owner
>   ruling, 2026-12-05). Roles and scopes come from a profile's staff, and
>   `project.json` has no staff list of its own. Even a one-role profile is
>   a unit, so its staffing goes through the trail a settings file would
>   skip: research and sources (slice 6), independent review, the owner's
>   approval, and the ledger (slice 3). The "scope paths" the files table
>   puts in `project.json` are a profile's `param:` scopes, which the
>   project sets.
> - **Roles keep their profile:** `<profile>@<version>#<role>`. Two
>   profiles can each have a `qa` role. Each applies its own professional
>   to its own scope, and requirements accumulate by id across them.
> - **Versions.** A unit named at two versions anywhere in what's hired
>   (through `profiles`, `requires`, `staff` or `extends`) is a version
>   conflict. That also covers semantics 2: ids are namespaced by unit, so
>   the same id with different content can only come from two versions of
>   its unit. A pin has to choose one of the versions the hired profiles
>   name. It redirects `profiles`, `requires` and `staff`, never
>   `extends`, since a specialization was approved against its exact base.
>   A conflict a pin settles stays listed, with both sources.
> - **Parameters.** The project has one value per id. Each staffed
>   professional contributes the declaration as its chain narrows it, and
>   the bounds intersect. An empty intersection, or types that differ, is a
>   conflict `project.json` can't settle. When the hired units' defaults
>   differ there is no default, and the project sets a value: load order
>   never picks one.
> - **Declared conflicts** count only when both ends are in what's hired.
>   The owner's decision in `resolutions` settles one without removing any
>   requirement: it travels with the requirements it `settles`, for tasks
>   to carry.
> - **Blocking (semantics 7).** Each open conflict lists the roles it
>   touches, and a parameter without a value blocks the roles that carry
>   it. `lore profile resolve` exits 1 unless the composition resolves
>   cleanly, which activation (slice 3) will require.
> - **Core-namespace ids are rejected** in `project.json` (pins,
>   parameters, resolutions) and as either end of a unit's declared
>   conflict: core always wins, so nothing is in conflict with it.
> - **Output.** `lore profile resolve` prints the roles, parameters, and
>   conflicts with their sources and remedies. `--json` prints the
>   resolution itself, which lists every unit it read with its digest, for
>   slice 3's lock.

> **Addendum (2026-12-05, slice 3: lock, ledger and the owner's acts).**
> Built on branch `feat/profile-lock`. These choices go beyond the plan
> above and don't change any decision:
>
> - **What needs the owner at a terminal** (owner ruling, 2026-12-05):
>   every act that changes what's active. That means approve, activate,
>   remove, rollback, lifting a suspension, switching `project.json` in an
>   upgrade, and a review signed as the owner. Agents can review, suspend,
>   preview an upgrade, and run `resolve`, `status` and `check`. Each act
>   checks what it needs before the gate and prints it, so an agent's
>   refusal names the exact command the owner runs. The terminal check is
>   stdin and stdout both being a TTY. No flag or environment variable
>   stands in for it; tests pass a gate of their own.
> - **What the owner types.** To approve, the unit's id, shown next to its
>   digest prefix. To remove a profile or switch an upgrade, its id. To
>   activate or roll back, `activate` or `rollback`. Whenever an activation
>   or a rollback lets go of a requirement, `loosen`, at a prompt of its
>   own. A removal's prompt states how many requirements it lets go of.
> - **Review before approval** (owner ruling, 2026-12-05). A unit written
>   or adapted in the project needs a passing independent review of its
>   current digest before the owner can approve it. The latest review
>   decides, so a later `changes` blocks until someone passes it again. A
>   unit identical to LORE's catalog copy can be approved directly. A
>   reviewer can't be the unit's author when the ledger records who drafted
>   it (slice 6's `lore profile new` will write those records).
> - **The ledger** (`ledger.jsonl`) holds one JSON entry per line, and each
>   entry names the hash of an earlier line. Editing, removing or
>   reordering a line leaves later lines pointing at nothing. `check`
>   reports that, and LORE won't append until it's settled. When two
>   branches each append and are merged, the result reads as a fork, not as
>   tampering. The ledger is tamper-evident, not tamper-proof: someone who
>   rewrites every line after an edit isn't caught, as *Trust boundaries*
>   says.
> - **The lock** (`lock.json`) records:
>   - the hired profiles;
>   - each unit, with its digest and the ledger line where the owner
>     approved it;
>   - the roles, with their scopes and the units their requirements come
>     from;
>   - each requirement's level and a fingerprint of it, for the next diff;
>   - `project.json`'s digest.
>
>   Every ledger entry that writes a lock carries that lock and
>   `project.json` as the owner wrote it. That copy is what a rollback
>   restores.
> - **Activation copies the catalog's units into `lore/profiles/`**, so a
>   lock never depends on which LORE version is installed, and rollback
>   works offline (as the files table says).
> - **The requirement diff** is shown by an upgrade preview, activate,
>   remove and rollback. It lists requirements added, raised, changed
>   (text, check, basis, waivability, or a filled-in parameter), lowered
>   and removed. Lowering and removing loosen.
> - **Upgrade** previews for anyone. At a terminal it also switches
>   `project.json` and records the switch. Agents' instructions don't change
>   until the owner approves and activates. The `loosen` acknowledgment is
>   asked at activation, so editing `project.json` by hand can't skip it.
> - **Suspension** is per unit version. It blocks approving and activating
>   that version and marks the roles that use it. `check` warns rather than
>   fails, because a suspension is a recorded state, not drift. A fixed
>   version is approved and activated as usual.
> - **Drift.** `lore check` fails when:
>   - a locked unit has changed or is gone;
>   - `project.json` changed after activation;
>   - `lock.json` isn't the lock the ledger last recorded;
>   - a locked unit has no owner approval in the ledger;
>   - the ledger's history changed.
>
>   Line endings don't count as a change, so autocrlf isn't drift (tested).
>   The session brief names the first problem. It also lists the owner's
>   acts from the last 14 days, so every approval shows up in the next
>   brief.
> - **The staff block** is a *Hired staff* section added after LORE in the
>   generated `AGENTS.md` (or `AGENTS.override.md`), and in `CLAUDE.md` or
>   the `CLAUDE.local.md` block. It lists each role's professional and
>   scope, marks roles that changed or are suspended, and points to
>   `lore profile show <professional>` (slice 5 swaps that for
>   `lore task open`). With no lock, or nothing hired, there is no block and
>   the files are byte-identical, which an install test checks. Activation
>   regenerates the files straight away; `lore sync` and the session hook
>   keep them current.
> - **LORE.md §1** now has the authority line for hired staff, as planned.
>   Existing installs don't receive it, because `update` never touches
>   `lore/`. The staff block states the same rule.
> - **`lore profile status`** shows the lock, its roles and units, what is
>   waiting for approval and why, any suspensions, and recent owner acts.
> - **Open check (Risks): do agents' shells have a terminal?**
>   - Claude Code: confirmed that they don't. Its Bash and PowerShell tools
>     have no TTY on stdin, stdout or stderr, so approval is refused there.
>     The CLI e2e runs the same way.
>   - Codex: not confirmed. The canary in this slice failed because a model
>     wasn't available, so the check itself never ran. If Codex runs
>     commands in a pseudo-terminal, the gate doesn't hold there, and
>     approvals would rest on the ledger and the brief alone. The owner can
>     check from inside Codex:
>     `node -e "console.log(Boolean(process.stdin.isTTY && process.stdout.isTTY))"`
>     should print `false`.
> - **Not covered by tests:** the CLI's prompts at a real terminal, since
>   the test environment has no pseudo-terminal. The logic behind them is
>   tested through the gate.

> **Correction (2026-12-08, the Codex check).** The owner ran the check
> from inside Codex, and it printed `false`. Codex runs commands without a
> terminal, the same as Claude Code, so the approval gate holds in both.
> This is true of the Codex version checked; a harness can change how it
> runs commands, which is why the ledger and the brief still show every
> approval.

> **Addendum (2026-12-08, slice 4: init staffing).** Built on branch
> `feat/profile-init`. These choices go beyond the plan above and don't
> change any decision:
>
> - **Gaps** (owner ruling, 2026-12-08). Init reports only the gaps it can
>   prove: a role staffed by a base professional, one that extends
>   nothing. Work that no profile declares a signal for can't be detected
>   without a list of disciplines in core, which would put domain
>   assumptions there. Init says so: "LORE sees only what a profile
>   declares". Slice 6's hand-off step takes it up with the owner.
> - **Evidence** is the files git lists: tracked, or untracked and not
>   ignored. Untracked files count so that a repository with nothing
>   committed yet still shows what it is. LORE's own folders (`lore/`,
>   `.lore/`, `.research/`) never count. A file name is printed with any
>   hidden or control character written as its code point.
> - **Globs** (`hud/server/profiles/glob.ts`, for slice 5's scopes too)
>   are anchored at the repository root: `*` and `?` within a name, `**`
>   across folders, `{a,b}`, and `dir/` for everything under it. Matching
>   is case-sensitive, and anything else is literal.
> - **Dependency signals** read JSON manifests only: the keys of
>   `dependencies`, `devDependencies`, `peerDependencies`,
>   `optionalDependencies`, `require` and `require-dev`. A name anywhere
>   else in the file doesn't count. `manifest` may be a glob (up to 50
>   manifests are read). A manifest that's a link isn't followed, since it
>   could point outside the repository. `lore profile validate` warns
>   about a manifest that isn't JSON, and init reports a manifest it can't
>   read.
> - **A recommendation shows:**
>   - the files behind each signal, a few of them named;
>   - the signals nothing here bears out;
>   - its staff and who reviews whom;
>   - its gaps;
>   - what's left to decide (a parameter without a value, an open
>     conflict);
>   - its `limitations`, as its assumptions;
>   - anything that blocks it (errors, a suspended unit).
>
>   Each profile is resolved on its own to get these. Init offers each
>   id's latest version without errors, the project's copy first, and
>   never a profile that's already hired or locked.
> - **Choosing.** At a terminal, and only when nothing is hired yet, init
>   asks `? Hire:`. Core only comes first and is the default, then each
>   recommended profile, "all recommended" when there's more than one, and
>   "choose…" to name any profile. `--profiles` names them (`game` or
>   `game@1.0.0`), `--core-only` says none, and giving both is an error.
>   `--yes` and `--dry-run` never ask. Without a terminal and without a
>   flag, init prints the `--profiles` command.
> - **The selection is a plan change:** `lore/profiles/project.json`,
>   after LORE's own copy, so an interrupted copy still resumes.
>   `--dry-run` shows it and writes nothing. Init adds to an existing
>   `project.json` and keeps the rest as the owner wrote it. It refuses one
>   with errors, and sends a different version of a hired profile to
>   `lore profile upgrade`.
> - **After the plan:** at a terminal, init runs slice 3's `approve` and
>   then `activate`, with their prompts, and regenerates the agents'
>   files. Without a terminal, or with `--yes`, it says the profiles are
>   selected and waiting for the owner, lists what's waiting (as `lore
>   profile status` says it), and gives the commands. This happens only in
>   the run that selected them. A later `lore init` reports the state and
>   asks nothing.
> - **A team's committed lock** is already active: a clone's init writes
>   the staff block from it and asks nothing. That's the plan's "activates
>   offline without prompting". Hires that are approved but not activated
>   still wait for the owner at a terminal (the slice 3 ruling). A test
>   covers a clone checked out with CRLF.
> - **Uninstall** keeps `lore/profiles/` with the rest of the owner's
>   `lore/`, unless `--all`, and its message now names it. `--all` leaves
>   the repository byte for byte as it was (tested).
> - **Fixed along the way:** LORE's marked blocks keep a file's own line
>   endings. Before this, in a clone checked out with CRLF, `lore init`
>   rewrote the `.gitignore` block of a shared install with LF endings,
>   and git showed the file as modified.
> - **Not covered by tests:** the `? Hire:` prompt and the owner's prompts
>   after it at a real terminal, as in slice 3. Approval and activation
>   are tested through the gate.

> **Addendum (2026-12-09, slice 5: tasks).** Built on branch
> `feat/profile-tasks`, on top of slice 4. These choices go beyond the plan
> above and don't change any decision:
>
> - **The record** is `<data>/tasks/<id>.json`, `.lore/tasks/` by default,
>   private like the board (D3). Only `lore task` writes it.
>   - Every change is an event that names the hash of the one before.
>   - Opening, rescoping and moving a task record every item's status. A
>     status or a review records the items it settles. Each item's status
>     must be the one its events give.
>   - Closing seals the record with a hash of it.
>
>   An edit by hand shows in `lore task show`, `lore check` and the guard.
>   Like the ledger, this makes an edit visible; it doesn't stop someone
>   who rewrites every hash after it. With no lock, `lore task open` says
>   the work runs on core rules alone, and writes nothing.
> - **Which roles apply:** a role applies when one of its scope's paths
>   can match a file that one of the task's globs matches. The test is
>   exact: the two globs are compared, with no file list involved. A role
>   also applies when the task's kind is one of its kinds. Kinds are what
>   the task declares, so a role scoped only by kinds applies only when a
>   task says so. The guard can't see a kind in a diff.
>   - An agent adds a role with `--add` (or at rescope). Dropping one is
>     the owner's, at a terminal, recorded in the ledger.
>   - The id is the card's when `--card` names one and no id is given.
>     Naming a card that isn't on the board is refused.
> - **Items.** Each role brings its requirements and deliverables
>   (deliverables are musts, settled by evidence) and its professional's
>   obligations (a peer review, or the owner's sign-off). Each role also
>   brings a review of its work: by the roles that review it (`reviewedBy`),
>   or else by a peer, another agent working as that role. An item that
>   two roles share appears once and names both.
> - **Statuses** follow the plan, with these rules:
>   - `satisfied` needs `--evidence`, and only items settled by evidence
>     take it. Reviews and sign-offs are settled by `lore task review`.
>   - `failed`, `blocked` and `n/a` need a reason.
>   - `excepted` needs a waivable requirement and a waiver in
>     `project.json` that covers this task.
>   - A block that LORE set can't be changed by hand (except to
>     `excepted`). It clears when the staff changes and the task is
>     rescoped or moved to the new lock.
>   - Built-in checks start blocked until slice 6 runs them, and
>     executable validators start blocked (D4). A check that didn't run is
>     never recorded as passing.
> - **What blocks:**
>   - Pinned on a role when the task opens, is rescoped or moves: a unit
>     that changed since the lock, a conflict or unset parameter the
>     resolver reports, or a capability the role needs that `project.json`
>     doesn't list (new field: `capabilities`).
>   - Live, read each time: a suspended unit, and a conflict raised on the
>     task. An agent raises a conflict with `lore task conflict`; only the
>     owner settles it, at a terminal, recorded in the ledger.
>   - On the task itself: a kind no active role knows, or work no role
>     covers when `project.json` says `"unscoped": "ask"` (new field; the
>     default is `"core"`). The owner clears either by rescoping, which
>     records that the task goes ahead.
> - **Waivers** live in `project.json` as `{requirement, decided, reason,
>   tasks?}`. The resolver refuses one whose requirement isn't waivable,
>   and warns about one that nothing hired carries. A new waiver counts as
>   loosening at activation and rollback, so the owner acknowledges it
>   there (`waiver:<id>`), as with any other loosening.
> - **Independent review (D2).** An agent's primary identity is its id up
>   to the first segment holding `--` (a sub-agent's id, memory §3).
>   - A review counts only from a primary identity that differs from every
>     worker's: the producer, and anyone who set a status or rescoped the
>     task.
>   - When `lore/memory/agents/` exists, the reviewer's primary identity
>     must be listed in its platform's registry file, or the review is
>     refused. For the producer at open it's a warning only. This checks
>     consistency, not identity: ids are self-reported (Risks).
>   - `--as` must name a role that reviews something on the task: a
>     designated reviewer, or the role itself for a peer review. Like the
>     id, the role is self-declared. `--verdict pass` settles what the
>     review covers, and `changes` (with a note) marks it failed.
>   - The owner can always review, at a terminal, and only the owner's
>     review settles an owner sign-off.
> - **The ledger** gains a `task` event, with acts `scope` (any rescope by
>   the owner, such as dropping a role or letting a blocked task go
>   ahead), `review` (the owner
>   reviewed), `settle` (the owner decided a conflict) and `migrate` (every
>   move to a new lock, by anyone). `lore profile status` shows the
>   owner's acts with the others.
> - **Upgrades.** An open task keeps the units it pinned. `lore task
>   migrate` moves it to the current lock and re-resolves it. Items whose
>   content changed start again at pending; what someone settled on an
>   unchanged item carries over.
> - **Closing** refuses while a must is pending, failed or blocked, or a
>   conflict is unsettled. It prints the RELEASE suffix (`— task <id>
>   closed: …`) and, for a linked card, that the card can move.
> - **The HUD's refusal** is stricter than the plan's: a linked card waits
>   for its task to close, not only for its musts to be settled. That
>   keeps one gate, `lore task close`, which seals the record. The card
>   goes back where it was, and the toast gives the reason.
> - **The guard** is `lore/scripts/profile-check.mjs`, shipped with the
>   suite and standalone like the other scripts. It has its own copy of the
>   digest, canonical JSON and glob matching.
>   - E1 to E3 check the lock, the ledger and `project.json`, and run
>     anywhere.
>   - E4, E5, W1 and W2 read task records, so they run where the records
>     are (a developer's checkout, not CI).
> - **Agents' context.** The staff block and the brief now point to `lore
>   task open`. The brief lists open tasks (up to four). `lore check`
>   reports records that don't add up.
> - **Not covered by tests:** the owner's prompts at a real terminal for
>   dropping a role, accepting a block, reviewing as the owner and
>   settling a conflict, as in slice 3. They're tested through the gate.
>   The HUD's refusal is tested on the board store; the UI e2e passes
>   but doesn't drag a linked card.

> **Addendum (2026-12-09, slice 6: research and authoring).** Built on
> branch `feat/profile-authoring`. These choices go beyond the plan above
> and don't change any decision:
>
> - **Built-in checks** (`hud/server/profiles/checks.ts`) read files and
>   run nothing.
>   - They see only what git lists in the checkout (tracked, or untracked
>     and not ignored), never LORE's own folders, and they follow no link.
>   - `heading-present` finds ATX and underlined headings outside fenced
>     code, ignoring case and runs of spaces. `json-valid` accepts a
>     byte-order mark. Files over 4 MiB aren't read.
>   - Parameter values are checked again before a check runs, since the
>     project sets its own.
>   - A task's built-in items now start pending. `lore task check` runs
>     them and records each result as evidence or as the reason it failed;
>     marking one satisfied by hand is refused. Running checks doesn't make
>     an agent one of the task's workers, so a reviewer can run them too.
>   - `lore task close` runs them again before it decides, and records
>     what they found even when it refuses, so a sealed record says what
>     held when it closed.
> - **`lore profile new <id>`** writes a draft that validates: a manifest
>   with nothing in it yet, and a document saying what goes where.
>   - `--extends` starts a specialization, `--profile` a profile, and
>     `--from <id@version> --version <x.y.z>` a later version of the same
>     unit, copied.
>   - The ledger records a `draft` entry with the digest and the author, so
>     the author's own review is refused (slice 3).
>   - It refuses a reserved id, an id that already exists (naming the
>     `--from` command), `--by owner` without a terminal, a repository
>     without `lore/`, and a ledger whose history changed.
> - **What `lore profile validate` adds** for the repository at hand:
>   - A source's `path` must be a file here. For a unit written here
>     that's an error, so its review can't pass and the owner can't approve
>     it. For LORE's catalog it's a warning, since its sources are LORE's
>     own policies, which the owner may have taken out.
>   - An online source in a unit written here that gives neither its
>     version nor its publication date gets a warning, which says to state
>     that in the limitations. LORE's catalog is held to that disclosure by
>     its own tests, since a project can't act on it. A date read that
>     hasn't come yet is an error.
>   - A draft written here that adds nothing of its own gets a warning.
>   - A profile that isn't hired yet is resolved with what `project.json`
>     hires. The conflicts and errors that hiring it would add show as
>     warnings, since the owner settles them when hiring.
> - **The policy** is `lore/policies/profiles.md`, with its dispatch row
>   in LORE.md, and `profiles` is now reserved like every policy's name.
>   `lore update` never touches `lore/`, so in an older install the first
>   draft or the first activation adds the policy and says so. The staff
>   block points to it.
> - **The hand-off** gains a step when the active staff hires a base
>   professional: it names them, offers to refine them, and says research
>   starts only if the owner says so (R3). Like the rest of the hand-off,
>   it comes only while the board is empty.
> - **The dogfood** ran in a scratch Godot repository with LORE 0.3.0
>   installed, in a research journal under `profiles, research`. It
>   drafted `qa/playtest@1.0.0`, `designer/level@1.0.0` and `game@1.0.0`
>   with `lore profile new` and wrote them from primary sources:
>   - for playtesting, The Level Design Book, NN/g and UC Santa Cruz's
>     games user research lab;
>   - for accessibility, the Game Accessibility Guidelines and Xbox
>     Accessibility Guidelines 3.2;
>   - for the signals, the Godot, Unreal Engine and Defold manuals.
>
>   All three validate, with warnings for the undated sources only.
>   - **Naming:** D6 writes `design/level`, but the base shipped as
>     `designer`, and a specialization's id deepens its base's
>     (`qa/playtest`), so the draft is `designer/level`.
>   - **Playtest scope:** the plan's sketch gives playtest QA the kinds
>     `level` and `mechanic`. The draft gives it `playtest` only, because
>     its requirements need the capability `human-playtester` and every
>     level task would otherwise wait on people to play. It reaches level
>     work by reviewing the level designer.
>   - **Unity isn't a signal:** its manual names folders but no single
>     file that marks a project, so a Unity project hires `game` by name.
>
>   Three things it found in LORE were fixed in this slice:
>   - `lore profile new` pointed the author at a policy that an older
>     install lacks, so the first draft now adds it.
>   - The undated-source warning now says what to do when a page shows no
>     edition.
>   - `lore profile status` named only another agent as a draft's
>     reviewer. It now names the owner too (D2).
>
>   **The review round worked as D2 intends.** Codex, an independent
>   harness, opened every source and asked for changes on all three
>   units. Each of its claims checked out against the sources:
>   - the playtest rules forbade the clarifying questions and help for a
>     stuck player that both cited guides allow;
>   - a finding was called "reproduced" on weaker evidence than
>     adversarial-check Rule 5 requires;
>   - the flashing rule hid a 20% versus 25% difference between its two
>     sources, and left red undefined;
>   - player metrics, which are measured, were mixed with building
>     metrics, which are chosen;
>   - `game:pillars` used `heading-present`, which passes an empty
>     section.
>
>   The owner had recorded passes a few minutes earlier, but approval
>   follows the latest review, so it stopped on Codex's concerns. The
>   units were revised at 1.0.0, still drafts. The policy now says a
>   built-in check settles only what it checks.
>
>   The owner accepted the revised units as they stand, without a second
>   review round, and they ship in `suite/catalog/`. The journal behind
>   them is `docs/research/2026-12-09-game-profile.md`, which each unit's
>   document cites. Catalog content is reviewed in LORE's own pull
>   request. In a project, a copy identical to the catalog needs only the
>   owner's approval (slice 3).
>
>   Shipping a profile turned up one more fix. A project with its own
>   policy named `qa` sets the catalog's `qa` units aside, but `game`,
>   which hires `qa/playtest`, failed validation there. Now a catalog unit
>   that hires, extends or requires one that was set aside is set aside
>   too, with a warning naming what it needs.
> - **Not covered by tests:** the owner's prompts at a real terminal, as
>   in slices 3 to 5. The test of a link to a file is skipped where the
>   machine can't make links (Windows without the right); CI on Linux
>   runs it.

> **Addendum (2026-12-10, slice 7: HUD and release).** Built on branch
> `feat/profile-hud`. The first three choices are the owner's rulings on
> D1's HUD half; the rest go beyond the plan without changing a decision:
>
> - **The owner HUD** (owner ruling, 2026-12-10). The HUD's server
>   answers anything on the computer, agents included, so an approve
>   button with no check would be a way around the terminal gate. Only a
>   HUD whose own process runs at a real terminal (`lore hud --owner`,
>   checked as `lore profile approve` checks) takes owner acts, and only
>   from the browser tab it paired.
>   - The CLI opens that tab with a one-time pass. The pass goes only to
>     the browser, never to the terminal's output, which an editor's tools
>     can read. On Windows the link carries one parameter, since `cmd`'s
>     `start` reads `&` as a second command.
>   - The page trades the pass for a session kept in the tab's
>     sessionStorage and sent as a header. A cookie would also reach every
>     other server on 127.0.0.1, whatever its port. One tab holds the
>     session at a time: Enter in the terminal opens a new tab and ends
>     the old one's session.
>   - A background HUD, the kind `lore init`, `lore update` and agents
>     start, has no owner at all. The board stays open to everyone, as
>     before: only the two new acts are gated. (The owner asked first why
>     the HUD needed a login, and whether agents would lose the board.)
>   - Not covered: a program that reads the pass from the browser's
>     launch command in that moment, or drives the owner's browser. The
>     owner's tab is then refused the link, the terminal reports a pass
>     offered twice, and every act is in the ledger and the next brief.
>     This is the same class of risk as an agent faking a terminal.
> - **The HUD takes approve and activate** (owner ruling). Removing a
>   profile, rolling back, lifting a suspension, a review signed as the
>   owner, and the owner's task decisions stay at the terminal.
> - **The same words as the terminal** (owner ruling): a unit's id to
>   approve it, `activate`, and `loosen` on its own. The acts run
>   lifecycle.ts through a gate that answers each question with what was
>   typed for its word.
>   - What's approved is the digest the page showed.
>   - What's activated is the plan the page showed, named by a key over
>     the staff it would lock, the lock it replaces, project.json and what
>     loosens. A change to any of them between showing and confirming
>     refuses the act.
> - **The ledger** marks the owner's entries made in the HUD `via: hud`,
>   and the brief and `lore profile status` say "in the HUD". Profiles are
>   new in 0.4.0, so no older LORE reads such a ledger.
> - **The owner HUD's terminal** lists each pairing, each act taken in the
>   HUD, and a pass offered after it was used. `lore update` leaves a
>   running owner HUD alone, since a restart would end the owner's
>   session, and says how to restart it. Agents' refusals for approve and
>   activate name the owner HUD as well as the terminal command.
> - **The Staff panel** shows what `project.json` hires and the lock
>   holds, each unit with where it stands and its reviews (the latest
>   decides), and a page per unit with its requirements, what it
>   inherits, its sources and its role document.
>   - Activation shows the requirement diff by id, with each
>     requirement's text. The text of one that goes comes from the units
>     the lock holds, which activation copied into `lore/profiles/`. The
>     diff folds behind its counts unless it's short or something
>     loosens.
>   - A unit's page compares its own requirements with another version
>     of it that the lock holds: the upgrade case. A unit edited in place
>     has no old files to compare with; it shows as changed since
>     approval.
> - **A card's task** shows in its drawer: roles, each item with its
>   status and evidence, and what else keeps it open. It's read-only, as
>   only `lore task` writes records.
> - **Executable validators** wait for a later slice with its own
>   security review (D4). Nothing in this slice runs a validator.
> - **Not covered by tests:** the owner HUD at a real terminal (Enter,
>   Ctrl+C) and a real browser opening its link. The CLI e2e checks the
>   refusal without a terminal. The API tests make the desk as the CLI
>   does and drive pairing, approval, activation and loosening through
>   HTTP. A headless walkthrough paired a tab and took `game@1.0.0` from
>   hired to active through the page.
> - **The owner's run (2026-12-10):** in the scratch Godot repository,
>   `lore hud --owner` replaced the running HUD and paired the tab it
>   opened. The owner approved the five units and activated the staff
>   there, pressed Enter for new tabs, and stopped it with Ctrl+C. The
>   terminal printed each act, the ledger records them `via: "hud"` with
>   its history intact, and `lore check` found the agents' files
>   current.

> **Addendum (2026-12-12, owner ruling: one click in the owner HUD).**
> Supersedes slice 7's "the same words as the terminal" for the HUD
> only. After approving five units and activating a staff on a real
> repository, the owner found the typed words a friction point that no
> longer made sense: "it should just be a button that appears after
> hiring". The ruling:
>
> - **Approve and activate are one click each** in the owner HUD's paired
>   tab. The typed id, `activate` and `loosen` are gone from the HUD.
>   The terminal keeps them (D1's terminal half is unchanged).
> - **Letting go of requirements takes a second click** that names them
>   ("Confirm: this removes or weakens N requirements: …"). The server
>   refuses such an activation unless the request carries `loosen` as the
>   JSON value `true`; lifecycle.ts's gate answers its `loosen` question
>   only then.
> - **The buttons sit on the hired professional's row**: Approve, then
>   Activate, each greyed with its reason as text until it can be pressed.
>   Approve covers every unit the hire needs (the profile that staffs it,
>   the professional at the version the profile names, its bases) in one
>   act, at the digests the page showed: all or none.
>
> What the typed words were not: the boundary. That is still the pairing
> (only a HUD started at the owner's terminal, only from the tab its
> one-time pass paired), the origin and loopback checks, the digests the
> page showed, and the plan key. Each keeps its test, and a test now
> refuses each of: no session, a guessed session, another site with the
> session, a changed digest anywhere in a click, a unit not yet
> approvable in a click, and an activation that loosens without `loosen:
> true`. Built on branch `fix/hud-staff-choice-feedback`.

## Brief acceptance criteria → where they're shown

| Brief §12 criterion | Slice / test |
|---|---|
| Core-only, one, or several profiles | 4: init states; 2: composition |
| Offline, no specific provider | 1–5 make no network calls; the e2e runs offline |
| Discovery recommends without activating | 4: recommendation tests; lock unchanged until approval |
| Drafts inactive until reviewed and approved | 3, 6: drafts never resolve |
| Invalid, incompatible, tampered or unapproved rejected with diagnostics | 1–3 |
| No override of core; no load-order wins | 1–2: reserved ids, shuffle test |
| Identical inputs give identical results | 2: determinism test |
| Tasks inherit requirements; completion can't bypass | 5: role can't be dropped, close refused, HUD done refusal, guard E4/E5 |
| Missing capability or failed check shows as blocked or unverified | 5: missing capability blocked; built-in and validator checks blocked |
| Research and validators can't run code or change governance | 3, 6; D4 |
| History preserved; claims keep their policy context | 3, 5: rollback, migrate |
| Existing installs keep working | 3: no-lock byte-identical; update test |
