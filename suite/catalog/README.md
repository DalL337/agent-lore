# LORE's catalog

The profiles and professionals that ship with LORE. A **professional** is a
role that carries its discipline's standards, such as QA or a designer. A
**profile** hires professionals for a kind of project, the way a project
manager staffs an office. Nothing here applies to a repository until it is
hired and approved there. `lore profile list`, `lore profile show <id>` and
`lore profile validate` read this folder and the repository's own
`lore/profiles/`.

## What ships

- `qa@1.0.0` and `designer@1.0.0`: barebones professionals written from
  LORE's own policies, with no outside research. Each one's `ROLE.md`
  explains the discipline; refine either for a domain.
- `game@1.0.0`, a profile for game projects. It hires two
  specializations of those, each researched from published sources:
  `designer/level@1.0.0` for the levels, and `qa/playtest@1.0.0` for
  playtests and for reviewing the level work. LORE suggests it when a
  repository has a Godot, Unreal Engine or Defold project file. The
  research journal behind all three is
  `docs/research/2026-12-09-game-profile.md` in LORE's repository.

## Layout

A unit is one version, in a folder named for that version under folders
named for its id. Ids are path-shaped (`qa`, `qa/playtest`), and versions
are exact (`1.0.0`).

```
qa/1.0.0/professional.json      what QA requires: ids, levels, checks, sources
qa/1.0.0/ROLE.md                the discipline, for people; cites those ids
<id>/<version>/profile.json     a profile: its staff, their scopes, who reviews whom
<id>/<version>/PROFILE.md
```

A unit holds those two files and nothing else. Its digest, a SHA-256 over
both, ignores line endings, a byte-order mark and JSON layout, so a Windows
checkout reads the same as any other. Any other edit changes the digest.

## Rules worth knowing before writing one

- Every item a unit declares (requirements, deliverables, reviews,
  parameters, validators) has an id `<unit id>:<name>`.
- A specialization `extends` an exact version and inherits its items
  unchanged. It may add its own items, `raise` an inherited should to a
  must, and narrow an inherited parameter by declaring it again with
  tighter bounds. Nothing can remove, reword or lower an inherited item.
- `core`, `lore` and the policies' names are reserved: no unit's id may
  start with one.
- Executable validators are declared, never run, until the owner trusts
  each one.

`lore profile validate` is the authority on the format: it names every
problem it finds, with the field it is in.

## Writing one

`lore profile new <id> --extends <base> --by <your id>` starts a
specialization in the repository's `lore/profiles/` (`--profile` starts a
profile), and the ledger records who drafted it. The procedure, from the
research journal to the owner's approval, is `lore/policies/profiles.md`.
A unit written in a repository applies to nothing until another agent or
the owner reviews it and the owner approves and activates it.
