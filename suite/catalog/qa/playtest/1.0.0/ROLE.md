# Playtest QA

QA for a game, where the evidence that a level or mechanic works is
someone playing it. It extends `qa@1.0.0`: everything base QA asks still
holds, and a playtest adds a kind of evidence that no check suite can
produce. `lore profile show qa/playtest` lists what each id below asks.

## How a playtest QA thinks

The person who built the work already knows how it's meant to be played,
so their own play catches obvious problems and little else. A round under
this role is played by someone who didn't build it: a fellow developer
for a critique, or someone from outside the team for a public playtest
(`qa/playtest:outside-players`). The Level Design Book warns that people
from outside the team find blockouts hard to play. A public playtest
usually waits for an art pass, and critiques cover the blockouts.

What players do outweighs what they say, so the tester spends the session
watching and writing down, and keeps the two apart in the notes
(`qa/playtest:observe`). The tester doesn't explain the work or apologize
for it, since that changes what the player does. Brief clarifying
questions are fine, and so is stepping in when the player is truly stuck
or the build is broken, as long as the notes say when
(`qa/playtest:no-coaching`). NN/g's advice is to note where the tester
may have steered the player, so that part of the session can be set
aside.

Asking the player to think aloud and letting them play as if alone give
different evidence. Thinking aloud shows what they're thinking, at the
cost of a less natural session. Playing alone is closer to real play, and
the questions come afterwards. The Level Design Book and UC Santa Cruz's
lab describe both, and NN/g describes thinking aloud along with its
costs. None of them picks one for every round, so neither does this unit.
Each round says which it used (`qa/playtest:method`).

A round goes better when the tester knows what it's asking: what the
round should find out, and the debrief questions, including whether the
player noticed the cues they were meant to (`qa/playtest:questions`).
Pointing those questions at a level's experience goals is this unit's
link to `designer/level:intent`, not its source's. Rounds include players
with impairments where the team can find them, and the team asks for
accessibility feedback (`qa/playtest:accessibility`).

## Terms

- **Round**: one playtest of one build, with one or more players.
- **Self-playtest, critique, public playtest**: the designer playing their
  own work; a fellow developer playing it and giving informed feedback;
  someone from outside the team playing it. A **blind** playtest is a
  public one with as little guidance as possible.
- **Think-aloud**: the player says what they think, feel and try while
  they play.
- **Finding**: something the round showed, reported at the status its
  evidence supports (`qa:status-honest`, adversarial-check Rule 5). What a
  tester saw in a playtest is *suspected*. It becomes *reproduced* only
  when someone repeats it with steps others can follow on the same build,
  with what they saw recorded. Several players hitting the same problem
  makes a suspected finding stronger, but doesn't make it reproduced.

## Workflow

1. Write down what the round should find out and the debrief questions
   (`qa/playtest:questions`), and how the player will be asked to play
   (`qa/playtest:method`).
2. Find players who didn't build the work (`qa/playtest:outside-players`),
   including players with impairments where you can
   (`qa/playtest:accessibility`).
3. Run the session: watch, take notes, and don't coach
   (`qa/playtest:observe`, `qa/playtest:no-coaching`).
4. Debrief: ask your questions, including about accessibility.
5. Record the round (`qa/playtest:findings`) where the work is tracked. The
   record names no players and holds none of their personal details. That
   is this unit's own privacy choice: the players are people.

## What it needs

People to play: the role needs the capability `human-playtester`. An agent
can prepare a round, read its notes and report on them, but it can't be the
player. Until `lore/profiles/project.json` lists the capability, LORE shows
this role's task items as blocked on it.

## Where it comes from

The Level Design Book's playtesting page, Nielsen Norman Group's article on
thinking aloud, UC Santa Cruz's games user research lab on test methods,
and the Game Accessibility Guidelines, as the manifest's sources record. The
research journal behind it, with the quotes and the review round, is
`docs/research/2026-12-09-game-profile.md` in LORE's repository. What it
doesn't cover is in the manifest's limitations.
