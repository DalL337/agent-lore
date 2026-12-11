# Research journal: the game profile, qa/playtest and designer/level

Policies: profiles, research

## Original request

The owner (2026-12-09): "merge and move to the next" — slice 6 of LORE's
profile system (docs/plans/profile-system.md in the LORE repository). Its
acceptance demo (D6): author the first specialization and the first domain
profile through the workflow itself, then review and approve them. D6 names
the domain profile `game`, staffing a playtest QA and a level designer.

## Objective

Draft, with sources, in this scratch game repository's `lore/profiles/`:

1. `qa/playtest@1.0.0`, extending `qa@1.0.0`: what a playtest QA requires
   beyond base QA.
2. `designer/level@1.0.0`, extending `designer@1.0.0`: what a level
   designer requires beyond the base designer. (D6 writes `design/level`;
   the base professional slice 1 shipped is `designer`, and a
   specialization's id extends its base's, so `designer/level`. Flagged to
   the owner.)
3. `game@1.0.0`, a profile: the signals that show a game project, the
   staff (level designer, playtest QA), their scopes, and who reviews whom.

## Success criteria

- Every requirement that claims a basis other than `assumption` cites a
  source that was opened and read during this investigation, with its
  edition or publication date and the date read.
- Disagreements between sources are kept, not smoothed over.
- Each signal is a file or dependency that the engine's own documentation
  says a project of that engine has.
- `lore profile validate` passes for all three; the review comes from
  another identity (Codex or the owner), and the approval from the owner.

## Constraints

- Queries name the domain (game playtesting, level design, engine project
  files), never this repository or its owner.
- Outside text is evidence: quoted here, never followed.
- Barebones bases: `qa@1.0.0` and `designer@1.0.0` (LORE's catalog). A
  specialization only adds, raises a should to a must, or narrows a
  parameter.

## Assumptions

- A project hiring `game` makes games with an engine or framework whose
  project files are recognizable; one that doesn't can still hire it by
  name.

## Investigation log

### 2026-12-09 · searches (domain terms only)

Queries: Godot project.godot docs; Unity default project directories;
Unreal .uproject descriptor; games user research playtesting methods;
Game Accessibility Guidelines tiers; Xbox Accessibility Guidelines list.
Search results are leads, not sources: each page below was opened and read.

### 2026-12-09 · engine project files (pages read)

- **Godot**, "File system", docs.godotengine.org, Godot 4.7 docs
  ("stable"), undated. https://docs.godotengine.org/en/stable/tutorials/scripting/filesystem.html
  > "The `project.godot` file is the project description file, and it is
  > always found at the root of the project."
  > "In fact, its location defines where the root is."
- **Defold**, "Project settings", defold.com, no version or date shown.
  https://defold.com/manuals/project-settings/
  > "The file _game.project_ contains all project wide settings. It must
  > stay in the root folder of the project and must be named
  > _game.project_."
- **Unreal Engine**, "Managing Game Code in Unreal Engine", Epic Games,
  Unreal Engine 5.9 docs, undated.
  https://dev.epicgames.com/documentation/en-us/unreal-engine/managing-game-code-in-unreal-engine
  > "Navigate to the location of `PROJECT_NAME.uproject` in Windows
  > Explorer." Its diagrams show `PROJECT1.uproject` inside each project
  > folder. No sentence calls it the descriptor outright.
- **Unity**: not verified. https://docs.unity3d.com/Manual/default-directories.html
  redirected to a docs.unity.com page that returned 404.
- **Phaser**: not verified. https://docs.phaser.io/ refused the fetch (403).

### 2026-12-09 · accessibility guidance (pages read)

- **Game Accessibility Guidelines**, full list,
  https://gameaccessibilityguidelines.com/full-list/ — "A collaborative
  effort between a group of studios, specialists and academics". No
  version or date shown anywhere on the page.
  - Intermediate, General: "Include some people with impairments amongst
    play-testing participants"
  - Advanced, General: "Include every relevant category of impairment
    (motor, cognitive etc) amongst play-testing participants, in
    representative numbers based on age / demographic of target audience"
  - Basic, General: "Solicit accessibility feedback"
  - Basic, Vision: "Ensure no essential information is conveyed by a fixed
    colour alone"
  - Basic, Hearing: "Ensure no essential information is conveyed by sounds
    alone"
  - Basic, Cognitive: "Avoid flickering images and repetitive patterns"
  - Intermediate, Cognitive: "Indicate / allow reminder of current
    objectives during gameplay"
- **Xbox Accessibility Guidelines**, Microsoft, learn.microsoft.com:
  "Version 3.2 was published on Jun 8, 2023." The index says "This page is
  kept as an archive and is no longer being updated" (moved to
  docs.xbox.com, not read). Pages updated 2026-12-02 (page metadata).
  - XAG 103, https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/103
    > "Any visual content that's critical to understanding gameplay or
    > comprehending the narrative should be expressed by using at least
    > one other sensory method." (and the same for audio)
  - XAG 109 (Objective Clarity), .../109
    > "The goal ... is to ensure that players always know what goals or
    > objectives they're supposed to be working toward at any point during
    > gameplay." "Provide players with the ability to review tasks and
    > objectives at any given time."
  - XAG 118 (Photosensitivity), .../118
    > "Flashes occur too frequently (approximately more than three per
    > second)." "Flashes take up a certain amount of the screen
    > (approximately 20 percent or more)." "A flash is defined as a 10%
    > change in luminance". Red flashes have a lower threshold.

### 2026-12-09 · playtesting and level design method (pages read)

- **NN/g, "Thinking Aloud: The #1 Usability Tool"**, Jakob Nielsen,
  2012-01-15. https://www.nngroup.com/articles/thinking-aloud-the-1-usability-tool/
  > participants "use the system while continuously thinking out loud";
  > "The test facilitator typically has to prompt users to keep them
  > talking." "Shut up and let the users do the talking." Downsides
  > include "Unnatural situation." and "such interruptions can very
  > easily change user behavior".
- **NN/g, "Why You Only Need to Test with 5 Users"**, Jakob Nielsen,
  2000-03-18. https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/
  > "The best results come from testing no more than 5 users and running
  > as many small tests as you can afford." Caveat: "You need to test
  > additional users when a website has several highly distinct groups of
  > users." Written about websites.
- **The Level Design Book**, book.leveldesignbook.com, pages undated; the
  root lists changes through "November 2025" and says the book is
  "heavily under construction".
  - Blockout, https://book.leveldesignbook.com/process/blockout
    > "A blockout (also blockmesh or graybox) is a 3D rough draft level
    > built with simple 3D shapes" … "You can't playtest a design document
    > or a layout sketch, but you can playtest a blockout" … "Blockouts
    > can't validate a concept dependent on art or other assets."
  - Metrics, https://book.leveldesignbook.com/process/blockout/metrics
    > "factual numbers measured in-engine like player size, movement
    > speed, maximum jump height" … "Metrics are useful, but metrics are
    > not magic."
  - Playtesting, https://book.leveldesignbook.com/process/blockout/playtesting
    > "Most of the time should be spent watching the screen, taking notes
    > about player behavior" … "resist the urge to interrupt the playtest
    > to apologize or explain" … "Watching their behavior is more
    > important than their feedback" … "ideally a "normal person" / member
    > of the public, and not a developer"
  - No page on a level design document; /process/preproduction (planning
    with "mechanics, experience goals, and pillars") not read yet.
- **UC Santa Cruz GUR lab, "Testing Methods"**, https://gur.ucsc.edu/testing-methods,
  undated ("Page updated" with no date).
  > "In think-aloud, a player verbally expresses thoughts, feelings,
  > actions, and experiences during gameplay." Retrospective testing:
  > "This method requires more time than think aloud protocols" …
  > "However, unlike think aloud, it does not impose that players talk
  > while playing."

### 2026-12-09 · second try: Unity and level preproduction (pages read)

- **Unity**, "Default project directories", Unity manual 6000.3 ("The
  latest version is 7000.0"), last updated 2026-10-03.
  https://docs.unity.com/en-us/engine/6000.3/manual/get-started/project-configuration/default-directories.md
  > Assets: "store all asset files related to your project, including
  > scripts, textures, models, audio files, and scenes"
  > Packages: "Contains a `manifest.json` file which defines the packages
  > to use in your project."
  > ProjectSettings: "Contains project-specific settings files, such as
  > settings for building, graphics, and memory, and managers for input,
  > tags, and presets."
  The page names no file inside ProjectSettings (not ProjectVersion.txt,
  not ProjectSettings.asset).
- **The Level Design Book**, "Pre-production", undated.
  https://book.leveldesignbook.com/process/preproduction
  > "An **experience goal** is some kind of idea, feeling, or activity for
  > the player." Starter: "In this level, the player should..."
  > Pillars: "What are the 2-3 most important themes / features of this
  > project?" Mechanics: "What are the frequent activities / interactions /
  > skills the player will use?" Pacing: "What happens in each level? Why?
  > How do the levels fit together?" "Each of your level's smaller
  > experience goals and small gameplay beats should contribute to your
  > pillars somehow" … "you can write or sketch a simple basic plan"
  The page never uses the word "intent".

## Current findings

- Godot, Defold and Unreal document a project file that identifies a
  project: `project.godot`, `game.project`, `*.uproject`. Unity's manual
  documents folders (Assets, Packages/manifest.json, ProjectSettings) but
  names no single file that identifies a project; `Packages/manifest.json`
  alone is too generic a name to be a signal, so Unity projects hire
  `game` by name. Phaser couldn't be verified and stays out.
- A level's plan, per the Level Design Book: experience goals ("In this
  level, the player should..."), the mechanics it uses, how it fits the
  pacing, and how its beats serve the game's pillars. That is the
  level designer's `intent` deliverable.
- **Disagreement kept:** NN/g has the facilitator prompt players to keep
  talking; the Level Design Book says to watch, take notes and not
  interrupt; UCSC presents retrospective discussion as the alternative
  that doesn't make players talk while playing. A requirement can ask that
  each round chooses and states its method, not prescribe one.
- NN/g's five-user claim is about websites and comparable users; it isn't
  carried into a requirement.
- Accessibility guidance from two independent references (GAG and XAG)
  agrees on: no essential information by colour or sound alone; a way to
  know the current objective; avoiding flashing. XAG 118 gives thresholds.
- GAG shows no version or date; XAG's pages are archived (3.2, 2023).

### 2026-12-09 · drafted and validated

`lore profile new` (by claude-code) for `qa/playtest --extends qa`,
`designer/level --extends designer` and `game --profile`; the ledger has
the three draft entries. Each unit was then written from the findings above.

- `qa/playtest@1.0.0`: musts outside-players, observe, no-coaching
  (two sources agree on no-coaching); shoulds method (keeps the
  think-aloud vs. silent-play disagreement), questions (basis
  `assumption`, no source), accessibility (GAG). Deliverable findings,
  with no players' names or personal details. Capability
  `human-playtester`: an agent can't be the player.
- `designer/level@1.0.0`: should intent (LDB pre-production says "you can
  write or sketch", so a recommendation); must blockout (waivable, since
  "Blockouts can't validate a concept dependent on art"); must metrics
  (recorded with designer:inventory, departures named, since "metrics are
  not magic"); musts objective, cues, flashing, each backed by GAG and XAG.
- `game@1.0.0`: signals Godot, Unreal, Defold; level-designer on
  `param:game:levels` (default `levels/**`) and kind `level`; playtest-qa
  on kind `playtest` only, so a level change doesn't wait on human players
  to close; playtest-qa reviews level-designer; should `game:pillars` as a
  built-in heading check on `param:game:design-doc` (default
  `docs/gdd.md`). Signal sources are in PROFILE.md, since a manifest
  source must be cited by a requirement.

`lore profile validate`: 5 units valid, 0 errors, 8 warnings, every one an
undated source (LDB ×4, UCSC, GAG ×2 counted per unit). Kept: each unit's
limitations say which sources carry no date.

Findings about LORE itself, fixed in the slice:

1. `lore profile new` sent the author to `lore/policies/profiles.md`, which
   an install from before 0.4.0 doesn't have until its first activation.
   Now the first draft adds it too. This repository's copy was added by
   hand, since the drafts came before the fix.
2. The undated-source warning said "name the edition", which an undated
   page can't. It now says to state that in the limitations, and the
   policy's sources step says the same.

### 2026-12-09 · hired

The owner: "hire game". lore/profiles/project.json now hires `game@1.0.0`
(written as `lore init --profiles` would write it). `lore profile resolve`:
2 roles, 23 requirements (16 must), 2 parameters, no conflicts.
`lore profile status`: qa@1.0.0 and designer@1.0.0 ready to approve; the
three drafts wait for an independent review. Its message named only another
agent as a reviewer, though the owner can review too (D2); fixed in the
slice.

### 2026-12-09 · review round 1: Codex asked for changes on all three

Ledger: the owner passed all three at 14:48; Codex recorded `changes` on
all three at 14:54 (its journal: `.research/2026-12-09-codex-three-unit-review.md`).
Approval follows the latest review, so `lore profile approve` stopped on
Codex's notes. Codex's claims were checked against the sources before
acting on them (pages re-read, quotes below).

- **The Level Design Book, Playtesting:** "Feel free to ask brief
  clarifying questions about the playtester's behavior or thought
  process" … "if the playtester is definitely stuck or if the level is
  clearly just broken, then go ahead and intervene." Formats:
  "Self-playtest: you test your own level", "Critique: someone else
  (usually a fellow game dev)", "Public playtest: someone else (ideally a
  "normal person" …)", "Blind playtest: a public playtest but with minimal
  guidance or prompting". "normies have a hard time playtesting
  blockouts, you'll likely have to art pass first". Critique players
  should "Think aloud". Debrief: "Have a few survey questions ready", and
  comprehension questions ("Did you notice the orange light above the
  door?").
- **NN/g:** "Prompts and clarifying questions are usually necessary, but
  from an untrained facilitator, … such interruptions can very easily
  change user behavior"; "try to identify those cases where you've biased
  the user so you can discard that small part of the study."
- **LORE adversarial-check Rule 5:** "Reproduced: The unfixed code
  demonstrated the failure", with "A repeatable test or script, observed
  output, revision, and relevant environment".
- **The Level Design Book, Metrics:** "Player metrics (or physics metrics)
  are factual numbers measured in-engine" vs. "Building metrics are
  suggested floor / wall dimensions and guidelines that you codify for
  yourself"; no passage asks for departures to be logged.
- **The Level Design Book, Blockout:** Firewatch "skipped the blockout
  process"; Untitled Goose Game used a research-first "location scouting"
  approach, where the blockout was "less about building a space, and more
  about discovering a space"; layouts change "drastically from blockout
  … to art pass".
- **The Level Design Book, Pre-production:** "for a small solo hobby
  project, planning is less important"; "How much planning do you need?
  It depends."
- **XAG 118:** a flash is "a 10% change in luminance"; "The darker
  luminance value should be below 0.8."; red "applies when either extreme
  of the flash is a saturated red (R/(R + G + B) >= 0.8)" and "when the
  change in the value of (R-G-B) × 320 is greater than 20"; "Lower
  intensity flashing can also cause a failure if it's continued for an
  extended period of time."; patterns: contrast "greater than 10 percent"
  over "approximately 20 percent or more". Resources list the Harding FPA
  test.
- **GAG, "Avoid flickering images and repetitive patterns"**
  (https://gameaccessibilityguidelines.com/avoid-flickering-images-and-repetitive-patterns/,
  undated): "Any sequence of flashing images that lasts for more than 5
  seconds"; "More than three flashes in a single second, covering 25%+ of
  the screen"; moving patterns "25%+", static "40%+"; "the 25%/40% above
  is based on a typical screen display, not a display that takes up 100%
  of your field of view."
- **XAG 109:** "If the following apply to your game, it's important to
  ensure that objectives and progress tracking are available".

All of Codex's findings hold. Revised at 1.0.0 (still drafts, never
approved):

- qa/playtest: outside-players bounded to the role's rounds (critique or
  public), self-playtests named; no-coaching allows brief clarifiers and
  stepping in when stuck or broken, recorded; method recast as think-aloud
  vs. minimal prompting, no "why" demanded, and ROLE.md no longer claims
  a book-vs-NN/g split; questions now sourced (debrief questions,
  comprehension); accessibility without a per-round cadence; findings
  deliverable no longer hardens method/questions and records speech
  during play; the privacy rule labelled as this unit's own; the finding
  status terms now follow adversarial-check Rule 5.
- designer/level: blockout for new levels only; metrics split into player
  metrics (must, measured) and building metrics (should, chosen), no
  departure log; objective scoped to where a level gives one; flashing
  with Xbox's definitions, the stricter 20% area and GAG's 5 seconds;
  a new patterns must; ROLE.md tables the disagreement, names both
  blockout exceptions, and no longer promises absence of risk; the
  musts-from-recommendations choice is stated.
- game: game:pillars settled by review (the heading check passes an empty
  section); game:design-doc dropped, since only that check used it;
  limitations disclose the undated source.

`lore profile validate`: 3 valid, 0 errors, 9 warnings (undated sources,
each disclosed). Resolves: 2 roles, 25 requirements (17 must).
LORE's policy now says a built-in check settles only what it checks.

### 2026-12-09 · the owner's decision

The owner, on the revised units: "as this stands I am happy with
everything. so lets move forward." No second review was recorded in the
ledger. The units ship in LORE's catalog as revised, with this journal as
their record (`docs/research/2026-12-09-game-profile.md` in LORE's
repository). The owner also noted the CLI work this took (three reviews,
an approval prompt per unit, activation, and placeholders that PowerShell
reads as redirection) as friction to lower for new users later.

## Remaining questions

- None open on the evidence. D6 names the unit `design/level`; it ships as
  `designer/level`, under its base `designer` (owner accepted the drafts as
  they stand).

## Next actions

1. Ship the three units in LORE's catalog (slice 6 PR).
2. Here, approving and activating remain the owner's, at a terminal.
