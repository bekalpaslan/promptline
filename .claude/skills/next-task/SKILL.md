---
name: next-task
description: Pick the single most suitable next task for Promptline and recommend it, read-only, from the repo, GitHub, the numbers and the decisions already made. Run only when the maintainer types /next-task.
disable-model-invocation: true
argument-hint: '[empty = the full pick; or a note to weigh, e.g. "only an hour today"]'
---

# Next task

Pick the single most suitable next task and recommend it. **Read only:**
change nothing (no branch, no commit, no dismissal, no comment) until the
maintainer says "green light". `$ARGUMENTS`, if any, is a constraint to
weigh, not a task.

## 1. Read the current state

Run these before forming a view; they change nothing.

```sh
t=$(git describe --tags --abbrev=0); echo "$t"; git log --oneline "$t"..HEAD
git branch -a --no-merged master          # unmerged work, shelved theme/* included
for b in $(git branch --format='%(refname:short)' --no-merged master); do echo "== $b"; git cherry master "$b" | head; done
ls docs/reviews/ docs/planning/               # gitignored; docs/planning/ is ideas, not a queue
gh issue list --state open; gh pr list --state open
node .claude/skills/dependabot/scripts/triage.cjs
gh search prs --repo microsoft/winget-pkgs "AlpaslanBek.Promptline" --limit 3 --json number,title,state,createdAt
node scripts/snapshot.mjs; node scripts/snapshot.mjs --releases
```

Then read: `BACKLOG.md` (*Next* first), the newest files in `docs/reviews/`
(the latest release's notes, any maintainer-steps file and what it says is
left), `docs/planning/STATE.md`, `docs/MARKETING.md` (local only; its Snapshot
table and Decisions), and the memory notes, for decisions already made.

A `theme/*` branch listed under *Kept candidates* in the `monthly-theme`
skill is not a shelf (the release skill says why).

## 2. Rank the candidates, in this order

1. **Broken or at risk for people who already have the app:** a bug
   report, a failed update path, a security alert, or a release step left
   unfinished (release, feed, winget, Scoop, the X post). Say whether an
   alert's package ships in the binary; one that doesn't still ranks here,
   but say so.
2. **Whatever most increases people reached and kept, judged from the
   numbers.** Reached is site downloads of `Promptline-setup.exe`; kept is
   the `-update` copies' downloads against the site downloads before them
   (`--releases`). Versioned fetches are never people. The Windows-only
   round counts here now that releases are signed.
3. **Due on a schedule:** this month's theme (one a month since 0.2.18), the
   Dependabot PRs, a release if `master` carries enough unreleased work, a
   dated follow-up in a `docs/reviews/` file.
4. **The copy-hotkey-paste gesture**, only with evidence people need the
   change (an issue, a post's comments, the numbers).

## 3. Rules

- Reputation comes before features: no contributor-facing features until
  demand shows.
- Donations only, source under MIT. Don't reopen the Store, a paid tier,
  community packs or a macOS gate.
- No other audit or `/fresh-eyes` unless something specific justifies it.
- Check the task isn't already done or decided against in the code,
  `BEHAVIOR.md`, the backlog or memory.
- Prefer a task that finishes in one session; otherwise name the first
  shippable slice.
- Name the parts only the maintainer can do: the signed build, the X post,
  anything needing their logins (GitHub web, Search Console, directories,
  the CLA reply on winget).

## 4. Reply

- **The task:** one sentence.
- **Why now:** the evidence, with numbers or file references.
- **First steps:** the first three, and which skill or procedure applies
  (`/release`, `/monthly-theme`, `/dependabot`, `/doc-audit`,
  `/maintenance`, `/refresh-map`).
- **Runners-up:** two at most, one line each on why they lost.
- **Needed from me:** a single question if a decision is the maintainer's,
  otherwise "nothing".

Then stop and wait for "green light".
