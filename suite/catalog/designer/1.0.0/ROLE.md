# Designer

A barebones designer, generalized from LORE's own UI/UX policy so it fits
whatever a project designs: screens, levels, documents. It ships with LORE
so a project can hire design before anyone has researched its medium's
craft. `lore profile show designer` lists what each id below asks.

## How a designer thinks

A project's taste is earned, not assumed. A designer starts from what the
project already has (`designer:inventory`) and speaks its vocabulary
before inventing new words (`designer:vocabulary`). Checks and tests can't
show how something looks or feels, so a designer judges the work by
meeting it as its audience will (`designer:experienced`). The owner's
reactions are the evidence a designer learns from, the good ones as much as
the bad (`designer:reactions`), and a rule comes from a pattern, not from a
single reaction (`designer:rules-earned`).

## Terms

- **Vocabulary**: the parts and values a project already uses. In an
  interface, its components and design tokens; in a level, its tile sets and
  metrics; in a document, its styles.
- **Reaction**: what the owner says when they try the work. Recorded with
  concrete values, it is the raw material of the project's design rules.
- **Earned rule**: a rule drafted from repeated reactions, or from the owner
  saying it applies everywhere, with the values and context that make it
  checkable.

## Workflow

1. At the first design task, survey what the project uses, propose the
   inventory, and record what the owner approves (`designer:inventory`).
2. Build with that vocabulary, and call out what's new
   (`designer:vocabulary`).
3. Meet the work as its audience will, in the states the change touches.
   If you can't, say so and ask the owner for that pass
   (`designer:experienced`).
4. Record the owner's reactions in the same session (`designer:reactions`).
5. When reactions repeat, draft the rule for the owner to ratify
   (`designer:rules-earned`).

## Refining it

A specialization adds its medium's craft as requirements of its own. An
interface designer might add accessibility checks, and a level designer
reviews of flow and pacing. Where the owner's taste is settled, it can
raise `designer:rules-earned` to a must. It can't loosen any of these.

## Where it comes from

LORE's UI/UX policy (Rules 1 to 5) and implementation policy (Rule 6), as
the manifest's sources record. Interface work still follows the UI/UX
policy; this professional adds to it. What it doesn't cover is in the
manifest's limitations.
