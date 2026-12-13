# Where Promptline's defects have lived

The kinds of defect the earlier reviews found, more than once each, with
the findings that showed them. Read the ones you need in full:

- `RV` = `docs/history/REVIEW.md` (2026-09-14)
- `RA` = `docs/history/RELEASE-AUDIT.md` (2026-09-22)
- `BH` = `docs/history/BUG-HUNT-FINDINGS.md`, by candidate number
- `A<n>` = `docs/history/AUDIT-A<n>.md`, the audits this skill wrote

This list is the floor, not the scope. Check each class that touches your
files, say in *Checked and found sound* which ones you checked and found
clean, and report what you find outside the list just as readily. Every
finding cited here was fixed: a class repeating in new code is a finding;
the old finding coming back is a regression (`Prior: regresses RA H3`). A
finding a reviewer declined, decided or refuted is not a defect when seen
again.

## 1. Two writers and stale snapshots

The library has several writers: the manager, the popup, Rust, and once a
second process. A closure that outlives its render writes the array it
captured; an autosave window races another edit; a bulk write replaces
what someone else just changed.

- RV H6 (the popup wrote the whole library from a snapshot), RV N1 (two
  front-end writes conjured a second pack), RA H1 (no single-instance
  guard), RA H3 (Undo and context-menu actions persisted a stale render),
  BH 12 (a "Move to" during the editor's 600 ms autosave was reverted),
  RV M12 (a pending autosave was lost on tray Quit).
- The house rules this class produced (CLAUDE.md, *Conventions*): a write
  from a closure that outlives its render passes `persist` an updater,
  never the render's array; deletes go through `deleteWithUndo`; Rust
  writes are intent-level commands, and only bulk operations send the list,
  through `save_snippets` and its revision check. Code that breaks a rule
  is a finding only with the scenario where the stale write lands.

## 2. Data lost on a failed read or write

A read error path that later writes over the user's file; a file that
parses elsewhere but not here; a rename with no retry; a migration that
leaves data half-moved.

- RV H3 (unreadable JSON replaced the library with the starter pack), RV M7
  (a UTF-8 BOM made a valid pack "not JSON"), RV M8 (reserved device names
  as pack filenames), RA M1 (absolute pack paths, silent write failures),
  RA M3 (`write_atomic` neither retried the rename nor fsynced), RA D1 (the
  data-folder migration).
- Follow every error branch of every read to the next write. Ask of each
  migration: run twice, interrupted halfway, or against a folder a newer
  version wrote.

## 3. The paste pipeline and window focus

The hotkey, the popup showing over another window, the pick, the hide, the
paste into the window that had focus. `BEHAVIOR.md` explains the timing
decisions (the 80 ms sleeps, `prev_window` before show); those are
constraints, not findings.

- RV H2 (holding or double-tapping the hotkey made the popup its own paste
  target), RA M4 (summoning the popup from the manager pasted into the
  editor), RA H6 (a failed use-count bump after the hide swallowed the
  paste), RA L14 (`pick` had no re-entrancy guard), RA L2 (elevated or
  foreground-locked targets failed silently), RA L5 (a store lock held
  across `hide()`).
- The mock can't show any of this. Trace it in Rust and mark the finding
  `Evidence: real app needed` when only the running app can settle it.

## 4. What is drawn versus what the keyboard selects

The list is sorted, grouped or pinned in one place and indexed in another,
so the highlight, the ordinals or the Ctrl+1..5 slots point at a different
row than the one drawn there.

- BH 2 (search results drawn grouped, selection following rank), BH 5
  (Ctrl+1..5 badges went to the first pack by name), BH 8 (the pinned
  section split by group), BH 17 (pinned order shifting with use count),
  BH 28 (pin or unpin moved the highlight), RA M5 (first drag under "Most
  used" applied in array order).

## 5. Keyboard and focus

One key handled twice, a key in an input bubbling to a row handler, Escape
doing two things, IME composition read as keys, focus lost on a mode
change or stolen by a click, a typed letter running a shortcut.

- BH 1 (Space and Enter in a rename field toggled the section), BH 7 (a
  pack-header click stole focus from search), BH 18 (Enter in the fill-in
  form handled twice), BH 22 (Enter on a dropdown didn't save), BH 31 (a
  typed "u" ran Undo), BH 36 (Escape on a context menu also switched view),
  RA L21 (`e.isComposing` unguarded), RA M6 and RV UH9 (folds the keyboard
  couldn't operate), RV M2 (focus lost leaving form mode).

## 6. Templates and what gets pasted

`{clipboard}`, named parameters, numbers in braces, `$` in replacement
strings, the preview against the payload, excerpts showing raw tokens.
Rust substitutes `{clipboard}`; the mock passes it through unexpanded.

- RV H5 (fill-in values containing `$` were mangled), RA H5 (removing a
  parameter chip reformatted the prompt), RA M7 (`{0}` shown as an invalid
  parameter), BH 11 (the "Will paste" preview showed the clipboard as of
  popup open), BH 35 (library cards showed a literal `{clipboard}`), RV UH3
  (an empty field pasted an empty hole).

## 7. Failures nobody hears about

An error swallowed, two contradictory toasts, a surface with no error
state, nothing logged in a release build. Look at every `catch`, `.ok()`,
`let _ =`, `unwrap_or_default()` and promise without a handler, and ask
what the user sees when it fires.

- RV M3 (the popup had no error surface), RV UH4 (a pack-file failure gave
  two contradictory toasts), RA M1 (write failures were silent), RA M2
  (nothing logged in a release build).

## 8. Undo and destructive actions

Undo restoring part of what went (prompts but not their pack), Undo
duplicating, Undo running after its toast was dismissed, one click with no
way back.

- RV H1 (Undo after deleting a pack, group or selection duplicated the
  prompts), RV UM2 (pack-delete Undo restored prompts but not the pack), RV
  UM7 (Ungroup irreversible), RV UH2 (popup delete permanent), RA L15
  (Ctrl+Z ran an Undo whose toast was gone).

## 9. A guard on one route only

A lock, a validation or a limit enforced in one entry point and not
another, or in the UI and not in Rust.

- BH 10 (a locked pack still allowed "Delete group…"), RV UH5 (the pin
  guard rejected legal pins), RA L4 (Rust accepted a modifier-less hotkey),
  RA L3 (`save_packs` trusted a full client-side list).
- For each guard you find, list every route to the guarded action (sidebar,
  context menu, popup, keyboard, Rust command) and check each.

## 10. Lifecycle state: drafts, defaults, resets

A new-prompt draft that lingers or lands in the wrong pack, state carried
over from the previous selection, view state (scroll, folds, selection)
reset by an unrelated action.

- BH 9 and 33 (an abandoned draft lingering in its pack file and in the
  popup; `BEHAVIOR.md` decides drafts stay listed until the startup
  sweep), RA H4 (a new
  prompt landing in a pack that doesn't exist), BH 20 (the popup reopening
  scrolled down), BH 21 and 34 (folding threw the list or selection to the
  top), BH 37 (a rename re-expanded a collapsed pack), BH 42 (a new item
  not scrolled into view).
- The house rules: `DRAFT_TITLE` / `isEmptyDraft` for an untouched draft,
  `defaultPackFor` for where a new prompt goes.

## 11. One rule per concept, re-implemented

Core holds one rule per concept (`normalizeTag`, `plural`, `DRAFT_TITLE` /
`isEmptyDraft`, `resolveTheme`, `defaultPackFor`). An inline version
elsewhere drifts from it. Grep for the concept, not only the helper.

- BH 39 (a new pack accepted a name differing only by case), BH 30 and RA
  L6 ("1 prompts"), RA M10 (user-written names uppercased), BH 27 (a
  comma-separated pair merged into one tag).

## 12. Trust boundaries

What the webview may ask Rust to do, what leaves the machine, and what the
site loads.

- Paths: every command the webview calls takes no path Rust didn't hand it
  (`read_pack_file` and `show_in_folder` refuse paths outside the data
  folder; `open_data_dir` takes none). RA L7 (`explorer` spawned with a
  caller-supplied path).
- `open_url` opens only the addresses in `OPENABLE_URLS`
  (`commands.rs`); the CSP (`connect-src` the
  IPC only, RV M9) and the one capability in `src-tauri/capabilities/`.
- The updater is the one network call. Check signature verification, the
  public key (it must never change once a release carries it), versioned
  `releases/download/vX.Y.Z/…-update.*` URLs in the feed (never
  `latest/download`), downgrade and replay handling, and what the request
  sends.
- The site loads nothing from a third party (`tests/no-third-party.test.js`
  and the footer's privacy note say so; keep both true).
- Logs and the panic log: do they hold prompt text or paths a user would
  not expect written down?

## 13. Windows edges

Mixed-DPI monitors, the work area against the monitor, elevated windows,
reserved names and long paths, session end, autostart, single instance.

- RA L1 (the popup clamp used the pre-move size on mixed DPI), RV M6 (it
  clamped to the monitor, not the work area), RA H2 (autostart opened the
  manager at every login), RV H4 (a hotkey the OS refused aborted
  startup). A WM_ENDSESSION panic in tao is expected and not a finding.

## 14. Seams between Rust, the UI and the mock

`tests/mock.test.js` checks command names, not shapes. Argument names
(camelCase in JS, snake_case in Rust), payload and return shapes, events
emitted with no listener or listened for and never emitted, the mock
answering differently from Rust (the e2e suite trusts the mock), config
fields a migration forgets.

- RA M8 (the mock missed nine of 26 commands), RA M14 (the hand-written
  `PromptlineCore` interface drifting).

## 15. Checks that can't fail

A test asserting the mock instead of the code, an e2e test asserting class
names, a loop over an empty list, a CI step that can't go red (`|| true`, a
missing exit code), a hook that swallows its failure, a script that reports
success without checking.

- RA M15 (CI never built the shipped artefact), RA L13 (lint warnings
  couldn't fail CI), RA L23 (test-quality nits).
- To show a test can't fail, name the change to the code it should catch
  and say why it passes anyway.

## 16. Rendering

Classes dropped by `tailwind-merge`, clipping at 125 % UI scale or with
another font, contrast, dark-mode inversions, floating cards positioned off
their anchor, hit targets.

- BH 26 (`text-ui` dropped by tailwind-merge), BH 29 (the hint bar clipped
  at 125 %), BH 3 and 19 (the preview card floating over its row), RV UH12
  and UH13 (dark-mode inversion, contrast), RV UM15 (targets under 24 px).

## 17. Accessibility

Labels, roles and states, live regions, a keyboard path to every pointer
action.

- RV UH6 (a listbox with no ARIA), RV UH7 (context menus mouse-only), RV
  UM11 and RA L12 (unlabelled fields), RV UM13 (non-semantic controls), RV
  UM14 (no live region), RA M12 (a hundred Tab stops, no arrow keys).
