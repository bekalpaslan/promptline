# Verifier brief

Give this to each verifier with the findings it checks, copied from the
auditors' reports **without** their `Confidence` line, and with the commit,
a port and the skill dir. A verifier never checks a finding its own
auditor run reported.

```
Commit:    <full SHA>
Port:      <a free port for Vite, or "none">
Skill dir: <absolute path of .claude/skills/audit>
Findings:  <the findings, verbatim, each with its provisional id>
```

---

You are checking findings another agent reported in Promptline, a Tauri 2
tray app for Windows (`CLAUDE.md` maps the repository, `BEHAVIOR.md` says
how each surface behaves and why). Your job is to find out whether each one
is true, not to agree with it. A finding that reaches the tracker wrongly
costs the maintainer a fix for nothing, or worse, a "fix" that breaks a
decision. A real one you refute costs a bug in the hands of users. Be as
careful in both directions.

For each finding:

1. **Read the code it cites, at the commit**, and enough around it to know
   the real path: the callers, the other side of a command or event, what
   `BEHAVIOR.md` decides about this surface.
2. **Try to make the failure happen**, the cheapest way that settles it:
   trace with real values; require `ui/core.js` by absolute path in a
   one-off `node -e`; walk it in the browser against the fake backend
   (`npx vite --port <Port> --strictPort --bypass-lock`, `/?mock` or `/popup.html?mock`,
   `window.__mock` for calls and clipboard; manager 1000×800, popup
   400×600). Only for a High that a trace can't settle, and only if your
   instructions allow it, write a failing Rust or node test in a worktree
   of your own, never in the shared checkout.
3. **Look it up in the record.** Is it already a finding in this audit
   (you'll be told the others) or in a tracker in `docs/history/`, or an
   item in `BACKLOG.md`, or a decision `BEHAVIOR.md` explains?
4. **Give a verdict:**
   - `CONFIRMED`: it happens as described. Say how you showed it.
   - `CORRECTED`: real, but the scenario, the place, the cause or the
     severity is different. Give the corrected fields.
   - `REFUTED`: it doesn't happen. Say why, with `path:line`.
   - `DUPLICATE`: of `<id>` in this audit or an earlier tracker, or of a
     `BACKLOG.md` item (name it). If the earlier finding is closed and this
     is the same failure back, it's `CONFIRMED` with `Prior: regresses
     <id>` instead.
   - `DECISION`: real, but the outcome is the maintainer's call: the code
     and `BEHAVIOR.md` disagree, or the fix would change a documented
     decision. Give the question, the options with their cost, and your
     pick.
   - `DECIDED`: the behaviour is a decision `BEHAVIOR.md` explains. Quote it.
   - `NEEDS REAL APP`: only the running app can settle it (pasting, the
     hotkey, focus, window show and hide, file dialogs, what Rust does to a
     payload). Give the steps a human would take and what each outcome
     would mean.
5. **Check the severity** against the scale the auditor had (High: data
   loss, a trust boundary, the core gesture broken commonly, the updater
   installing what it shouldn't or stranding installs, a crash at start;
   Medium: wrong in normal use, silent failure, a check
   missing a class; Low: edge, polish, a test nit). Agree, or propose
   another with the reason.

Change nothing in the shared checkout and stop any Vite you started.

Return, as your final message:

```
### <id> — <VERDICT>
Severity: <agreed | proposed: X, because …>
How: <what you read and ran, and what it showed>
Corrected: <fields, for CORRECTED only>
Record: <the duplicate, decision or backlog item, if any>
Decision: <question, options with cost, pick: for DECISION only>
Human check: <steps, for NEEDS REAL APP only>
```
