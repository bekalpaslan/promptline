---
name: refresh-map
description: Refresh Promptline's architecture map (docs/architecture/promptline.architecture.json) to a new commit and republish it. Use this whenever the user says "refresh the map", asks whether the map is due or stale, or after a release or merge that added or removed a window, command, event, file or folder; the release and maintenance skills call its due check. It decides whether a refresh is due from the surfaces the map draws, moves every source pointer with a script, validates, delivers and visual-checks with archify, republishes to the same artifact URL and commits the JSON alone.
argument-hint: '[empty = check against HEAD; a tag or commit = refresh to that, e.g. v0.2.34; "check" = only say whether it is due]'
---

# Refresh the architecture map

The map is for the human managing the project, not the product. What it
is, how proposals (`alternatives/`) and stories (`stories/`) are drawn, the
archify commands and the artifact URLs are in CLAUDE.md → *Architecture
map*; this skill is the refresh. The JSON is the source; the HTML,
screenshots and receipts beside it are gitignored.

The target is `$ARGUMENTS` (a tag or a pushed commit), else `HEAD`; the
target must be pushed, since every box's SRC links read it on GitHub.
`check` stops after step 1.

## 1. Is it due?

A refresh is due when a box or edge would change: a window, command,
event, file or folder added or removed. It is not due for a new guard or a
fix inside an existing write (0.2.31's frozen-config save), for moved line
numbers alone (the SRC links read the pinned revision), or for a new
`config.json` field (the map draws the file, not its fields; 0.2.32's
`codeFont`). A `git diff --stat` over the range lists dozens of files and
decides nothing; diff the surfaces the boxes and edges draw instead
(registered commands, emitted events, windows, data file names):

```sh
r=$(node -p "require('./docs/architecture/promptline.architecture.json').meta.repository.revision")
surface() { git grep -hoE '^\s+(commands|paste|update)::[a-z_]+|\.emit(_to)?\("[a-z-]+"|WebviewWindowBuilder::new\([^,]+, *"[a-z]+"|"[a-z_-]+\.(json|log)"' "$1" -- src-tauri/src | sed -E 's/^\s+//; s/^(commands|paste|update):://' | sort -u; }
diff <(surface $r) <(surface <target>)
```

An empty diff means not due: say so with the revision and stop. A `.json`
name only a test uses is noise; a command that only moved between files
doesn't show (check `generate_handler!` by eye if a file was split).

## 2. Move the pointers

On a `chore/map-<target>` branch (or the caller's branch):

```sh
node .claude/skills/refresh-map/scripts/remap-map.cjs <target>          # dry run: every pointer's move
node .claude/skills/refresh-map/scripts/remap-map.cjs <target> --write  # apply and set meta.repository.revision
```

A pointer flagged CHECK fell inside a changed hunk: open the file at the
target and fix it by hand. Then change the boxes and edges the step 1 diff
named (add, remove or relabel, keeping every id that doesn't change); a new
box's id also goes in the `focus` of each `meta.views` entry it is part of,
or that guided view leaves it out. Keep
a box at three pointers at most, with labels under 48 characters.

## 3. Validate, deliver, look

From `~/.claude/skills/archify`, with `--repo-root` exactly
`git rev-parse --show-toplevel`, letter for letter (`C:/users/…` for
`C:/Users/…` fails as `root-not-top-level`):

```sh
node bin/archify.mjs validate architecture <repo>/docs/architecture/promptline.architecture.json --quality showcase --repo-root <repo> --json
node bin/archify.mjs deliver  architecture <repo>/docs/architecture/promptline.architecture.json <repo>/docs/architecture/promptline.architecture.html --quality showcase --repo-root <repo> --json
node bin/archify.mjs visual-check <repo>/docs/architecture/promptline.architecture.html --json
```

All four viewports must pass containment: the verdict is
`containment.status` in `promptline.architecture.visual-check.json`,
beside the HTML. Fix a failure in the JSON (shorter labels, fewer
pointers), never by loosening the check.

## 4. Republish and commit

The map is the private artifact https://claude.ai/artifact/WWYhTYdWQDFZeaHXBmwBbC.
Read it once in the session first (`read_artifact` or `get_artifact`
gives the live version), or the publish is refused. Republish the
delivered HTML to the same slug with that version as `base_version`
(`publish_files` with the HTML as `index.html`, after `list_files`; or
`publish_version`). The "download link" warning is the viewer's Export
menu and is expected; Export does nothing inside claude.ai and works on
the local HTML.

Commit the JSON alone, `Map: refresh to <target>` with the surfaces that
changed in the body, and push. A structural change gets its own commit,
like `BEHAVIOR.md`.

## 5. Report

The revision before and after, the surfaces that changed (or "not due"),
pointers moved and fixed by hand, the containment verdict, the artifact
URL and the commit. A refresh took about ten minutes on 2026-09-23.
