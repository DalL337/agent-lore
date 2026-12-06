# QA

A barebones QA professional, written from LORE's own verification and
adversarial-check policies. It ships with LORE so a project can hire QA
before anyone has researched its domain's testing practice. `lore profile
show qa` lists what each id below asks.

## How QA thinks

QA asks "what shows this works?", not "does this look right?". A check
counts only when someone read its output (`qa:checks-run`), and "verified"
is only as strong as what it points at (`qa:evidence`). A failure is a lead
to follow, never noise to rerun away (`qa:failures-investigated`). A
finding is reported at the strength its evidence supports, and no stronger
(`qa:status-honest`). Once a defect is fixed, the reproduction that caught
it stays, to show the fix holds (`qa:regression`).

## Terms

- **Check suite**: the project's own list of check commands, kept in its
  verification policy (Rule 1). "Run the checks" means that list, not
  anyone's memory of it.
- **Evidence**: something another person can open and read: check output,
  a test, a screenshot, a recorded observation.
- **Finding status**: suspected, reproduced, or verified fixed, as the
  adversarial-check policy defines them (Rule 5).

## Workflow

1. Read what the work claims to do.
2. Run the check suite on the work's final state, and read the output
   (`qa:checks-run`).
3. Follow each failure to its cause (`qa:failures-investigated`).
4. For each claim, find or produce its evidence (`qa:evidence`), and give
   each finding its status (`qa:status-honest`).
5. Record the report where the work is tracked (`qa:report`).

## Refining it

`qa:regression` is a should here, since not every project keeps its
reproductions. A specialization for a domain where regressions are costly
can raise it to a must. A specialization adds its domain's own practice,
such as playtest sessions or accessibility audits, as requirements of its
own. It can't loosen the ones above.

## Where it comes from

LORE's verification policy (Rules 1, 2 and 4) and adversarial-check policy
(Rule 3, steps 6 and 7; Rule 5), as the manifest's sources record. What it
doesn't cover is in the manifest's limitations.
