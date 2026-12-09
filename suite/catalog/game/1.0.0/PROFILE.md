# Game

Staffs a project that makes a game. It hires a level designer for the
levels and a playtest QA for the playtests, and has the playtest QA review
the level designer's work. `lore profile show game` lists the staff,
scopes and parameters.

## Signals

LORE suggests this profile when the repository holds the file an engine's
manual says marks a project:

| Engine | File | Where the manual says so (read 2026-12-09) |
| --- | --- | --- |
| Godot | `project.godot` | "File system", Godot 4.7 docs: "The `project.godot` file is the project description file, and it is always found at the root of the project." https://docs.godotengine.org/en/stable/tutorials/scripting/filesystem.html |
| Unreal Engine | `*.uproject` | "Managing Game Code in Unreal Engine", Unreal Engine 5.9 docs: each project folder holds `PROJECT_NAME.uproject`. https://dev.epicgames.com/documentation/en-us/unreal-engine/managing-game-code-in-unreal-engine |
| Defold | `game.project` | "Project settings": "It must stay in the root folder of the project and must be named _game.project_." https://defold.com/manuals/project-settings/ |

Signals are evidence for a suggestion, never for enforcement: the owner
decides what to hire. Unity's manual (6000.3, "Default project
directories") describes `Assets`, `Packages/manifest.json` and
`ProjectSettings` but names no single file that marks a project, so Unity
isn't a signal. A Unity project, or a game built on a web framework, hires
`game` by name.

## Staff

- **level-designer** (`designer/level@1.0.0`) covers the levels: the paths
  in `game:levels` (default `levels/**`) and tasks of the kind `level`.
- **playtest-qa** (`qa/playtest@1.0.0`) covers tasks of the kind
  `playtest`, one per playtest round, and reviews the level designer's
  work.

Playtest QA's scope is its rounds, not every level task. Its requirements
need people to play (the capability `human-playtester`), and a level change
shouldn't wait on a playtest before it can close. It reaches level work
through its review, and the level designer hands levels to playtesting.

## Across the staff

`game:pillars` asks that the design document names the game's two or three
pillars, so level plans can point back to them (`designer/level:intent`).
A reviewer settles it by reading the document. A built-in heading check
would show only that a section exists, not that it names anything. It's a
should: The Level Design Book scales planning to the project, and a small
game without written pillars can still close its tasks, with the gap on
record.

## Where it comes from

The Level Design Book's pre-production page for the pillars, as the
manifest's sources record, and the engine manuals in the table above for
the signals. The research journal behind it, with the quotes and the
review round, is `docs/research/2026-12-09-game-profile.md` in LORE's
repository. What it doesn't cover is in the manifest's limitations.
