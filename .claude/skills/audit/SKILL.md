---
name: audit
description: A full, detailed defect audit of Promptline's code, run by parallel agents that each read every file of one area, with every finding checked by an agent that didn't report it, written up as a tracker in docs/history/ in RELEASE-AUDIT.md's shape, and, when asked, a fix wave that closes the findings. Use this whenever the user asks for an audit, a code review of the whole codebase or of an area, a deep or end-to-end review, a bug hunt across the repo, a security review of the app, a pre-release check of the code, or "what's broken" since a release, even without the word audit. Not for one diff or PR (that's /code-review), not for the docs (that's /doc-audit), and not for open-ended "what would you improve" (that's /fresh-eyes).
argument-hint: '[empty = the whole repository; an area id, e.g. "popup"; "since v0.2.33"; "plan" = the plan only; "fix <ids | High | all>"]'
---

# Audit

A defect audit of the code: every file read by an auditor who owns it,
every finding tried by a verifier who didn't write it, and one tracker the
maintainer can work from and tests can cite. It is the review CLAUDE.md
describes under *Where things are written down* ("copy RELEASE-AUDIT.md's
shape"), made repeatable. It runs when asked; CLAUDE.md's *start from the
backlog, not from another audit* still holds otherwise.

How it differs from its neighbours: `/code-review` reads one diff;
`/fresh-eyes` lets agents choose areas and proposes improvements;
`/doc-audit` checks the prose. This one covers every file of the code and
looks for defects: wrong behaviour, lost data, crossed boundaries, checks
that can't fail.

You orchestrate; you don't audit. Invoking this skill is the request for
multi-agent work.

## The pieces

- `scripts/areas.mjs`: the areas, which files each owns, and what no
  auditor reads and why. `node <skill>/scripts/areas.mjs` prints the plan;
  `--since <ref>` keeps only changed files; `--area <id>` prints one
  area's files for a brief; `--json` for all of it. It exits 1 when a
  tracked file is in no area and not excluded: add it to the script, and
  commit that with the tracker.
- `references/brief.md`: every auditor's brief, given unchanged with the
  blanks filled.
- `references/checklist.md`: the kinds of defect this codebase has had, by
  finding id. Auditors read it themselves; don't summarise it into a brief.
- `references/verify.md`: every verifier's brief.
- `references/tracker.md`: the tracker's template.

## Arguments

- **Empty**: the whole repository, every area.
- **An area id** (`popup`, `rust-store`, …) or several: only those.
- **`since <tag or commit>`**: only files changed since then, by area. The
  cheap, routine form: after a release, or before one.
- **`plan`**: steps 1 and 2 only. Show the plan and the agent count, and
  stop.
- **`fix <ids | High | all>`**: no audit; close findings from the newest
  tracker (or the one named). See *Fixing*.

## The run

### 1. Prepare once

- A clean tree on a fresh `master` (`git status`; `git pull --ff-only`),
  then `git switch -c chore/audit-<YYYY-MM-DD>`. Note the full SHA: every
  brief names it.
- `npm ci` if `node_modules` is missing or older than the lock, and a
  `cargo build --manifest-path src-tauri/Cargo.toml` so auditors' `cargo
  test` runs don't each compile from cold.
- The seven checks from CLAUDE.md *Checks*, once, for the baseline, plus
  CI on master (`gh run list --branch master --limit 1`) and the version
  in the five places (CLAUDE.md *Releasing*, step 2). Auditors don't run
  `npm run test:e2e` (its port and `test-results/` are shared); they cite
  this run. A red check is recorded in the tracker, not fixed here; say so before fanning
  out if it would undermine the run (a broken build, say).

### 2. Plan

- Run `areas.mjs` with the scope. Exit 1 means unmapped files: map them
  first.
- One auditor per area, each under about 4 000 lines of code it must
  read. Count what needs reading: Rust tests below `#[cfg(test)]`,
  `design/*.tokens.json`, the component previews and the generated
  `site/packs/*/` pages count for little. At 2026-12 that meant tooling
  three ways (`e2e/`; `tests/`; scripts, CI, hooks and skill scripts) and
  shared-ui two (`ui/core.js` with `src/lib/`; components, styles,
  `design/`). In `since` mode, skip empty areas and merge small ones into
  one auditor.
- Add, for a whole-repository run (and for `since` when they apply):
  - **The seams pass**: one auditor who owns no files and reads the
    contracts between them: every `invoke` against its Rust handler and
    the mock in `src/lib/dev-mock.ts`, every `emit` against its `listen`,
    argument names and payload shapes, config fields against
    `migrations.rs`. File-owned auditors miss what sits between files.
    Give it `brief.md` with *Area:* `seams` (checklist class 14) and
    *Files:* "none owned; the contracts, starting from `commands.rs`,
    `lib.rs`'s `generate_handler!`, `src/lib/dev-mock.ts`, and each
    `emit(` and `listen(`". *Files read* then means contracts traced.
  - **The UI walk**: one auditor per window who drives it in the browser
    against the fake backend at the real sizes, keyboard first, then the
    pointer, then both themes. Give each `brief.md` with *Area:*
    `walk-manager` or `walk-popup` (checklist classes 4, 5, 16, 17) and
    *Files:* "none owned; walk `/?mock` (or `/popup.html?mock`) and its
    variants (`=empty`, `=first`, `=library-error`) at the real sizes".
    *Files read* then means pages and states walked. Two walkers can't
    share one Playwright MCP profile: give one the Playwright MCP and the
    other the Chrome DevTools MCP.
- Give every agent that might start Vite its own port (5175–5178 are often
  taken; pick from 5180 up).
- For `plan`, stop here and show the table: areas, files, lines, agents.

### 3. Audit

Start every auditor at once, in the background, each with `brief.md`
verbatim and its blanks filled. Add nothing about what you expect them to
find: an opinion in a brief becomes the finding.

### 4. Merge

One entry per underlying defect, whatever each auditor called it and
however many found it. The seams pass and the area auditors will overlap.
Give each a provisional id `<area>-F<n>` (auditors number their own
`F1`, `F2`…, so bare numbers collide) and keep every auditor's
*Checked and found sound*, *Questions* and *For other skills* lists.

### 5. Verify

Every finding goes to a verifier that didn't report it, with `verify.md`.
Batch Medium and Low by area (one verifier per batch); give each High its
own verifier. Tell each verifier the other findings' titles so it can spot
duplicates. For a High a trace can't settle, start its verifier with
`isolation: "worktree"` and add to its brief: "You may write a failing
test in your worktree after `git reset --hard <Commit>`, `npm ci` and a
Rust build.

- `CONFIRMED` and `CORRECTED` go into the tracker, corrected where
  corrected.
- `DECISION` goes under *Decisions* as `A<n>-D…`, with the verifier's
  question, options and pick.
- `REFUTED`, `DUPLICATE` and `DECIDED` go under *Dropped*, one line each.
- `NEEDS REAL APP` goes in as `UNVERIFIED` with the verifier's steps. For a
  High, offer the maintainer the CDP route from CLAUDE.md *Verifying UI
  changes* (it stops the installed app and backs up the data folder, so it
  needs their yes).
- Where auditor and verifier disagree on severity, take the verifier's
  unless it contradicts the scale in `brief.md`; note the disagreement in
  the finding.

### 6. What's missing

Before writing, compare what was planned with what was done: files no
auditor reports reading, checklist classes no one reports checking, a
surface no one walked. Run one targeted auditor for a real gap; list the
rest under *Coverage*.

### 7. Write the tracker and report

- Write `docs/history/AUDIT-A<n>.md` from `references/tracker.md`. Write
  *Security posture* from the class-12 lines in the auditors' *Checked
  and found sound*, and *Coverage* from `areas.mjs --json` (its
  `excluded` list carries the reasons). Ids are
  `A<n>-H1`, `A<n>-M1`, `A<n>-L1`, `A<n>-D1`, numbered within each
  severity after sorting by how much each costs users.
- Commit the tracker alone (plus any `areas.mjs` mapping change) on the
  branch: `Audit A<n>: tracker, <N> findings`, with the attribution line.
  Nothing else changes in an audit run.
- Report in the reply: the scope and baseline in two lines, the progress
  table, the Decisions as questions with the recommended option, the Highs
  one line each, and the path to the tracker. Ask whether to merge the
  branch and whether to start a fix wave. Don't merge or push on your own.

## Fixing

`/audit fix <ids | High | all>` closes findings from a tracker, following
CLAUDE.md *Working in parallel*:

- Group the findings into waves by **file ownership from their `Where`
  lines**, not by the audit's areas or by topic. Two findings that touch
  one file go to one fixer. A finding that touches everything (a split, a
  rename across files) runs last, alone.
- Each fixer works in its own worktree (`isolation: "worktree"`) and is
  told: run `git merge --ff-only master` first (harness worktrees start
  stale), `npm ci` and a Rust build; its file list, and that every other
  file is someone else's; the contract with any fixer on the other side of
  a seam, written into both prompts; one commit per finding, subject in
  the repo's style, with a test named for the finding (`a1_h3_…` in Rust,
  `'<behaviour> (A1-H3)'` in node and Playwright) where one can be
  written; the seven checks except `npm run test:e2e` (its port and
  `test-results/` are shared; you run it from the main checkout after
  merging), with one exception: the one fixer whose findings touch the UI
  runs it, so its new Playwright cases run before merging, and is told it
  is the only one and to report rather than reuse a port 5179 already
  held. A fixer who touches no Rust may skip the three Rust checks; `unix2dos` on the files it touched; its own `BEHAVIOR.md`
  sections only; and to report each id as DONE, DECLINED or PARTIAL with a
  Resolution block in the tracker's format.
- You merge the branches, keep both sides of any `BEHAVIOR.md` conflict,
  paste the resolutions into the tracker, set each **Status** and the
  progress table, and commit that. Then remove every worktree (`git
  worktree unlock` first if the harness locked it, then `remove --force`),
  delete the branches, and run the seven checks from the main checkout.
- Report what closed, what didn't and why. Merging to `master` and pushing
  wait for the maintainer.

## Not yours to trade away

1. **Every file in scope is read by its auditor**, start to end. A cap or a
   skip is written into *Coverage* with its reason. Sampling makes this a
   different review, and the tracker would claim a coverage it doesn't
   have.
2. **Every finding is tried by an agent that didn't report it.** The bug
   hunts showed how often a plausible, specific candidate is wrong or a
   re-report (`BUG-HUNT-FINDINGS.md`: candidates 13–16, 19 and 25
   re-reported earlier ones; 40, 41 and 43 were refuted).
3. **Nothing is dropped silently.** Refuted, duplicate and decided findings
   are listed with the reason, so the next audit doesn't re-litigate them.
4. **The project's decisions are constraints.** What `BEHAVIOR.md` decides
   and explains is not a finding.
5. **One shared checkout, unchanged.** Auditors and verifiers write
   nothing to it; a repro test that needs code goes in the verifier's own
   worktree.
6. **The tracker is the orchestrator's.** Agents report in its format; you
   paste. An audit run commits only the tracker and the area map; code
   changes only in a fix wave.

## Yours to decide

Models and effort per role, how to split large areas, verifier batching,
whether the UI walk is worth it for a `since` run, and whether a gap is
worth another agent. Spend in proportion: a whole-repository run is about
twelve auditors and as many verifiers again; `since` after a small release
can be three or four agents in all.

## Why it's built this way

From the 2026-09-14 review, the 2026-09-22 release audit (49 findings,
closed in a day by four file-owned fixers) and the bug-hunt benchmark:

- **Areas are cut by files, not topics.** Topic-owned agents would have
  collided in `Sidebar.tsx`, `menus.tsx` and `lib.rs`; file-owned ones
  merged with one `BEHAVIOR.md` conflict. The map lives in a script so it
  can't silently miss a new file.
- **The seams pass exists because file ownership hides contracts.** The
  mock missing nine commands (RA M8) and two front-end writes conjuring a
  pack (RV N1) sat between files nobody owned together.
- **The checklist comes from this codebase's own history**, so auditors
  start from where defects have lived here rather than from a generic
  list, and are told it is the floor, not the scope.
- **Auditors report in the tracker's fields** (severity, file and line,
  failure scenario, one-line fix, what is solid), so the tracker writes
  itself and the "what is solid" half survives.
- **Ids carry the audit's number** because the earlier trackers each have
  their own `H1`, and test names cite ids.
