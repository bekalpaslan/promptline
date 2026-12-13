# Tracker template

The audit's output, written by the orchestrator to
`docs/history/AUDIT-A<n>.md` (`n` = one more than the highest existing
`AUDIT-A*.md`, starting at 1). It copies `docs/history/RELEASE-AUDIT.md`'s
shape; read that file once for the tone and density. Finding ids carry the
audit's prefix, `A<n>-H1`, so test names can cite them without colliding
with the older trackers' bare `H1`.

Fill the angle brackets. Drop a section only when it would be empty, and
say so in *Scope* when you do.

````md
# Promptline audit A<n> — <YYYY-MM-DD> — tracker

The live source of truth for this audit's findings. Every finding carries
its severity, location, failure scenario and proposed fix; a **Status**
line and a **Resolution** block record what was done. Statuses: `TODO`,
`IN PROGRESS`, `BLOCKED`, `DONE`, `DECLINED`, `DECISION` (the maintainer's
call, not a task), `UNVERIFIED` (needs the real app; the steps are in the
finding). `DONE` means the failure scenario is fixed and verified by the
checks listed in the resolution. Agents never edit this file; the
orchestrator pastes their resolutions in.

Scope: <whole repository | areas … | files changed since <ref>> at
`<short SHA>` (`<branch>`). <n> auditors, one per area from
`.claude/skills/audit/scripts/areas.mjs` (<list the areas, and any split>),
plus <the seams pass, the UI walk>. Every finding was checked by a verifier
that didn't report it. Line numbers are from `<short SHA>` and drift as
fixes land.

Baseline before any change: <each of the seven checks with its result>,
<CI on master: green/red, run id>, version <X.Y.Z> in all five places.

Security posture: <one paragraph: the webview surface, paths, the updater,
the network, the site's third parties; what was checked and found sound>.

Constraints: the deliberate decisions in `BEHAVIOR.md` were treated as
constraints, not findings (<name the ones that came up>).

---

## Progress summary

| Status | High | Medium | Low | Decisions | Total |
|---|---|---|---|---|---|
| TODO | | | | | |
| UNVERIFIED | | | | | |
| DONE | | | | | |
| **Total** | | | | | |

<Order to take them in, and which should be fixed before the next release.>

---

## Decisions (the maintainer's)

### A<n>-D1. <the question>
**Status:** DECISION
**Where:** <path:line>
**What:** <the situation and why it needs a call, not a fix>
**Options:** <each option and what it costs>
**Recommended:** <the auditors' and verifiers' pick, and why>

---

## High

### A<n>-H1. <the defect, as a sentence a user would recognise>
**Status:** TODO
**Where:** <path:line>, … Area `<id>`.
**What:** <what the code does and why that's wrong>
**Failure:** <steps or input> → <what happens> (should: <what should>)
**Fix:** <the proposed fix>
**Verified:** <CONFIRMED or CORRECTED, and how: trace, test, mock walk>
**Human check:** <the verifier's steps: UNVERIFIED findings only>
**Prior:** <none | regresses <id> | BACKLOG item>

## Medium

### A<n>-M1. …

## Low

### A<n>-L1. …

---

## What is solid

<A paragraph per area worth one: what the auditors checked and found right,
from their *Checked and found sound* lists. This is the half of an audit
that says where not to spend time.>

## Coverage

| Area | Files | Read | Checklist classes covered |
|---|---|---|---|
| <id> | <n> | <n> | <numbers> |

<Files nobody read, and why. Classes no auditor reported checking.>

## Dropped

- <id> <title>: REFUTED — <why, path:line>
- <id> <title>: DUPLICATE of <id>
- <id> <title>: DECIDED — `BEHAVIOR.md` <section>

## Questions left open

- <auditors' questions that nobody turned into a finding, with where to look>

## For other skills

- <docs drift for /doc-audit, dependencies for /dependabot>
````

When a finding is fixed, append under it, as `RELEASE-AUDIT.md` does:

```md
**Resolution:**
- *Implementation:* <what changed, in which files>
- *Tests added:* `<test name citing A<n>-H1>`
- *Docs:* <BEHAVIOR.md section, or "none">
```

and set its **Status** and the progress table.
