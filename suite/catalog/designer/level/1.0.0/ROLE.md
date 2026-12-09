# Level designer

A designer for a game's levels. It extends `designer@1.0.0`: the inventory,
vocabulary, reactions and earned rules still hold, with a level's tile sets
and metrics as its vocabulary. It adds the level designer's own craft and
the accessibility a level controls. `lore profile show designer/level`
lists what each id below asks.

## How a level designer thinks

A level starts as a plan, not as geometry: what the player should feel,
learn or do in it, which mechanics it uses, where it falls in the game's
pacing, and how it serves the game's pillars (`designer/level:intent`).
The Level Design Book scales that plan to the project: a short sketch for
a small solo game, more for a team.

A new level is built first as a blockout, plain shapes someone can already
play, because a design document or a sketch can't be playtested and a
blockout can (`designer/level:blockout`). The owner can waive it where a
blockout can't answer the level's questions. The book gives two projects
where the usual blockout helped less:
- a level whose idea depends on its art: Firewatch's team skipped the
  blockout for an art-passed vertical slice;
- a space found through research: Untitled Goose Game's designer started
  with "location scouting", and the blockout was "less about building a
  space, and more about discovering a space".

A blockout is where layout is cheapest to change, not where it's final.
The book's examples keep changing layout through the art pass.

Metrics come in two kinds. Player metrics describe the game's physics, so
they're measured in the engine (`designer/level:metrics`). Building
metrics, such as how wide a doorway or corridor is, are choices that
prescribe feel. The team writes them down as shared guidelines, and a
level can break them on purpose (`designer/level:building-metrics`).

Every player has to be able to read the level. Wherever it gives the
player an objective, they can tell what it is (`designer/level:objective`).
No cue depends on colour or sound alone (`designer/level:cues`). Nothing
flashes, and no pattern spreads, past the limits below
(`designer/level:flashing`, `designer/level:patterns`). These four are
recommendations in their sources. This unit makes them musts, because a
level that misses them shuts some players out or, with flashing, can harm
them.

## Where the sources differ

The Xbox Accessibility Guidelines (118) and the Game Accessibility
Guidelines agree on what to avoid but not on every number. This unit takes
the stricter where they differ:

| | Xbox 118 | Game Accessibility Guidelines | This unit |
| --- | --- | --- | --- |
| Screen area for flashes | about 20% | 25% | 20% |
| Screen area for patterns | about 20% | 25% moving, 40% static | 20%, moving or not |
| How long flashing may last | "an extended period of time" can fail, even at lower intensity | over 5 seconds | 5 seconds |
| What counts as a flash | 10% change in luminance, darker state below 0.8; red by formula | a high change in brightness or contrast, or to or from red | Xbox's definitions |

The Game Accessibility Guidelines note their areas assume an ordinary
screen, not VR. Both sources point to the Harding test for checking
footage. This unit's checks are a design review against the numbers above,
not that test.

## Terms

- **Experience goal**: what the player should feel, learn or do in a
  level, written as "In this level, the player should...".
- **Pillars**: the two or three themes or features the whole game is
  built around.
- **Blockout** (also blockmesh or graybox): a playable rough draft of a
  level, built from simple shapes.
- **Player metrics**: measured facts of the game's physics, such as the
  player's size, movement speed and highest jump.
- **Building metrics**: chosen sizes for the spaces players move through,
  such as doorways, corridors, steps and cover.

## Workflow

1. Write or sketch the level's plan (`designer/level:intent`).
2. Check the metrics it uses against what's recorded
   (`designer/level:metrics`, `designer/level:building-metrics`,
   `designer:inventory`).
3. Build the blockout and play it (`designer/level:blockout`,
   `designer:experienced`).
4. Check objectives, cues, flashing and patterns
   (`designer/level:objective`, `designer/level:cues`,
   `designer/level:flashing`, `designer/level:patterns`).
5. Hand it to playtesting. Under the `game` profile, the playtest QA
   reviews the level designer's work.
6. Record the owner's reactions (`designer:reactions`).

## Where it comes from

The Level Design Book (pre-production, blockout and metrics), the Game
Accessibility Guidelines (the full list, and its entry on flickering images
and repetitive patterns), and Xbox Accessibility Guidelines 103, 109 and
118, as the manifest's sources record. The research journal behind it,
with the quotes and the review round, is
`docs/research/2026-12-09-game-profile.md` in LORE's repository. What it
doesn't cover is in the manifest's limitations.
