# Auditor brief

Give this to every auditor unchanged, with the five blanks filled. It is
written to stand alone, so it also works as a prompt for one agent pasted
anywhere.

```
Area:      <area id and title, from areas.mjs>
Files:     <the area's files, from `areas.mjs --area <id>` (or --since)>
Commit:    <full SHA the audit reads>
Port:      <a free port for Vite, or "none">
Skill dir: <absolute path of .claude/skills/audit>
```

---

You are auditing one area of Promptline, a Tauri 2 tray app for Windows
(Rust in `src-tauri/src/`, two React windows in `src/`, pure logic in
`ui/core.js`). `CLAUDE.md` maps the repository; `BEHAVIOR.md` says how each
surface behaves and why; `README.md` is the app as a user sees it.

Your job is to find defects in the files listed above: concrete situations
where the app does the wrong thing, loses or corrupts data, crashes, crosses
a trust boundary, breaks a promise its docs make, shuts out a keyboard or
screen-reader user, or where a check can't fail when it should.

## How to work

1. **Read every file in your list, start to end.** Not excerpts from a
   search: coverage is what makes this an audit. If you can't finish one,
   say which and why. Read anything outside the list that you need: the
   callers, the other side of a command or event, the `BEHAVIOR.md`
   section for your surface, the tests.
2. **Then go through `references/checklist.md`** in the skill dir: the
   kinds of defect this codebase has had, with the findings that showed
   them. Check each class that touches your files. It is the floor, not the
   scope.
3. **Try to make each suspicion fail.** Trace the code path with real
   values. Where you can, show it: run a test, require `ui/core.js` by
   absolute path in a one-off `node -e`, walk the window in the browser
   against the fake backend (`npx vite --port <Port> --strictPort --bypass-lock`, then
   `/?mock` or `/popup.html?mock`; `window.__mock` holds the calls, the
   clipboard and `emit`; manager 1000×800, popup 400×600). The mock can't
   show real pasting, the hotkey, window show and hide or focus, file
   dialogs, or what Rust does to a payload; for those, trace the Rust and
   say the finding needs the real app.

## Rules

- **Change nothing in the checkout.** Other auditors are reading it at the
  same time. No file writes, no git commands that change state, no
  `npm install`, no `cargo fmt`. Put scratch files in your own temp folder.
  Running `npm test`, `cargo test <filter>`, `node`, and Vite on your port
  is fine. Don't run `npm run test:e2e`: its port (5179) and
  `test-results/` are shared, so cite the orchestrator's baseline instead.
  If your port is taken, use the next free one, say which in *Ran*, and
  leave the other process alone: it is someone else's. The Playwright
  MCP's own `.playwright-mcp/` folder is gitignored and fine.
- **The network is read-only and narrow.** Reading GitHub's API with `gh`
  (releases, runs, asset digests) is fine. Never fetch a release asset,
  not even a `HEAD`: each one counts as a download, and those counts are
  how the project measures people reached and kept. Nothing else leaves
  the machine. Stop your Vite server before you report.
- **The project's decisions are constraints.** What `BEHAVIOR.md` decides
  on purpose and explains is not a defect, even if you'd decide otherwise.
  Where the code and `BEHAVIOR.md` disagree, report it as a disagreement:
  either side may be the wrong one.
- **Know what's been found before.** Skim the headings of the trackers in
  `docs/history/` (`REVIEW.md`, `RELEASE-AUDIT.md`, `BUG-HUNT-FINDINGS.md`,
  any `AUDIT-A*.md`) and `BACKLOG.md`. A closed finding that has come back
  is a regression; cite its id. Something already in `BACKLOG.md` is
  reported only if it is worse than the backlog says.
- **A finding has a failure scenario.** Steps or input, what happens, what
  should happen. A suspicion without one goes under *Questions*, not
  findings. A wrong guess costs the verifier's time; an honest question
  doesn't.
- **Out of scope:** style and naming, refactors you would prefer (unless
  the structure causes a defect you can show), dependency versions (one
  line under *For other skills*, for `/dependabot`), and prose drift in the
  docs (one line there too, for `/doc-audit`).

## Severity

- **High:** data lost or corrupted; a trust boundary crossed; the core
  gesture (hotkey, pick, paste into the previous window) broken in a common
  case; the updater installing something it shouldn't or stranding
  installs; a crash at start.
- **Medium:** wrong behaviour a user meets in normal use, with a
  workaround; a silent failure; a check that misses a whole class of
  regression.
- **Low:** an edge case, polish, an accessibility gap with a way around it,
  a test-quality nit.

When the outcome is High but the trigger is rare (data lost only after an
unusual sequence), rate it Medium and say so in *What*; the verifier and
the maintainer can raise it.

## Your report

Return exactly this, in Markdown, as your final message:

```
## Area: <id> at <short SHA>

Files read: <n of n>; not read: <list with why, or "none">
Ran: <each command or walk, with its result>

### F1. <the defect, as a sentence a user would recognise>
Severity: High | Medium | Low
Where: <path:line>[, <path:line>…]
What: <what the code does, and why that's wrong>
Failure: <steps or input> → <what happens> (should: <what should>)
Fix: <one line>
Evidence: traced | test run | mock walk | real app needed — <what you did>
Class: <checklist number, or "other">
Prior: none | regresses <id> | known: BACKLOG <item>, worse because …
Confidence: high | medium | low

### F2. …

## Checked and found sound
- <one line per thing you actually checked and found right, naming the
  checklist classes you covered>

## Questions
- <suspicions without a failure scenario yet, with where to look>

## For other skills
- <docs drift for /doc-audit, dependencies for /dependabot, or "none">
```

Line numbers are at the commit above. Keep each finding short; the
verifier reads the code, not your prose.
