# Promptline audit A1 — 2026-12-14 — tracker

The live source of truth for this audit's findings. Every finding carries
its severity, location, failure scenario and proposed fix; a **Status**
line and a **Resolution** block record what was done. Statuses: `TODO`,
`IN PROGRESS`, `BLOCKED`, `DONE`, `DECLINED`, `DECISION` (the maintainer's
call, not a task), `UNVERIFIED` (needs the real app; the steps are in the
finding). `DONE` means the failure scenario is fixed and verified by the
checks listed in the resolution. Agents never edit this file; the
orchestrator pastes their resolutions in.

Scope: the `updater` area from `.claude/skills/audit/scripts/areas.mjs`
at `d7bab1e` (`chore/audit-2026-12-14`): `src-tauri/src/update.rs`,
`src/lib/update.ts`, `src/manager/UpdateOffer.tsx`,
`scripts/latest-json.mjs`, `scripts/update-trial.mjs`, `site/latest.json`,
`.claude/skills/release/scripts/verify-updater-sig.cjs` and
`tests/latest-json.test.js`. Two auditors read it independently: one at
`024248a` as the trial of the skill's brief (none of the area's files
differ between the two commits; that trial didn't yet own the test file),
and one at `d7bab1e` with the final brief and no sight of the trial's
report. Their findings were merged into ten, and every one was checked by
one of two verifiers that reported none of them. No seams pass or UI walk
ran as separate agents (this is an area run): the area auditors traced the
updater's five commands and two events against the mock (class 14) and
walked the update dialog in the mock themselves. Line numbers are from
`d7bab1e` and drift as fixes land.

Baseline before any change: `npx tsc -b --noEmit` clean, `npm run lint`
clean, `npm test` 312/312, `npm run test:e2e` 167/167, `npm run
test:rust` 110/110, `cargo fmt --check` clean, `cargo clippy -D warnings`
clean. CI green on `origin/master` at `024248a` (run 48394903665); local
`master` is five commits ahead (the audit skill), unpushed. Version 0.2.33
in all five places.

Security posture: the updater stays the one network call and its trust
chain holds. One fixed https endpoint with no template variables, sending
only `User-Agent` and `Accept`; the webview never fetches and the CSP's
`connect-src` is the IPC only. The plugin verifies minisign over the
downloaded bytes before installing, reads the trusted comment only after
the global signature passes, and requires the signed version to equal the
announced one (`requireSignedVersion`, read by a test through the plugin's
own config). Only a version greater than the running one is offered, so an
older signed feed can't be replayed as a downgrade. The installer type is
taken from the bytes. The live feed names the versioned
`releases/download/v0.2.33/…-update.*` copies, whose release digests match
the local installers and whose signatures are byte-equal to the local
`.sig` files (read from the GitHub API; no asset was fetched). The public
key is unchanged at v0.2.17, v0.2.28, v0.2.33 and `HEAD`; nothing yet
enforces that (A1-M3). Release notes render as text nodes only.

Constraints: the deliberate decisions in `BEHAVIOR.md` *Updates* were
treated as constraints, not findings: a failed check is silent, the tray
item stays offered past a silenced toast, Later closes the offer the same
as Escape or the overlay. A1-M1 and A1-L4 change behaviour the section
describes, so each fix updates it in the same commit.

---

## Progress summary

| Status | High | Medium | Low | Decisions | Total |
|---|---|---|---|---|---|
| TODO | 0 | 3 | 7 | 0 | 10 |
| DONE | 0 | 0 | 0 | 0 | 0 |
| **Total** | **0** | **3** | **7** | **0** | **10** |

Fix first: A1-M3 (one test pins the public key, the cheapest guard against
the worst outcome in the area), then A1-M1 and A1-L5 together (both in
`UpdateOffer.tsx`), then A1-M2. The Lows can follow in any order; A1-L1,
A1-L3 and A1-L4 are Rust and change what the update leaves behind, so
they suit one fixer.

---

## Medium

### A1-M1. Escape, the overlay or × during "Installing…" closes the offer as if cancelled, and the app then quits mid-edit
**Status:** TODO
**Where:** `src/manager/UpdateOffer.tsx:48`, `:29-32`, `:95-100`;
`src/components/ui/dialog.tsx:43`, `:60-75`; `src-tauri/src/update.rs:173-191`.
Area `updater`.
**What:** `onOpenChange={(v) => !v && later()}` ignores `installing`, and
the dialog's × (`showCloseButton`, on by default) is never disabled. While
the Later button reads disabled, Escape, an overlay click or × still runs
`later()`: `dismiss_update` is called, the dialog vanishes, and the
download carries on unseen. The editor's pending autosave was flushed once,
before `install_update`; when the plugin's `install_inner` launches the
installer it calls `std::process::exit(0)`, so anything typed after the
dialog closed and not yet saved is lost. Each keystroke restarts the
600 ms debounce, so a user typing without a pause loses everything since
their last pause. `BEHAVIOR.md` *Updates* already says both buttons read
disabled until the app restarts or the install fails, and that Escape and
the overlay act as Later: the code doesn't honour the first while Later is
disabled.
**Failure:** Install and restart → Escape (or ×, or the overlay) while
"Installing…" → the dialog closes as if cancelled → the user edits a
prompt → the download finishes and the process exits; the unsaved typing
is gone and the restart comes unannounced (should: the offer can't be
dismissed while installing, or it says the install continues).
**Fix:** ignore `onOpenChange(false)` and hide or disable the × while
`installing`.
**Verified:** CONFIRMED. Mock walk at 1000×800 by both auditors and the
verifier: Escape, a click on ×, and a pointer event on the overlay each
logged `install_update` then `dismiss_update {"version":"9.9.9"}` with Later
disabled; the editor then took typing and `update_snippet` fired after the
debounce. The exit traced through the plugin; the exact timing needs the
real app.
**Prior:** none.

### A1-M2. A failed startup check (network not up yet) waits a full day for the next try
**Status:** TODO
**Where:** `src-tauri/src/update.rs:216-227` (`last = Some(now)` at
`:225`), `:235-243`, `:121-130`. Area `updater`.
**What:** once a daily tick is due, `last` is set whatever happened:
`auto_check` returns `()`, so a failed check (offline, captive portal, VPN
still connecting) counts the same as a success, and so does a tick skipped
because the switch was off. `due` is then false for 24 hours. Copies start
with Windows by default, so a machine whose sessions are shorter than a day
depends on the check 10 s after login alone. `BEHAVIOR.md` decides that a
failed check is silent; nothing there decides it should wait a day.
Secondary: turning the switch on after a skipped tick waits up to 24 h,
weaker than "takes effect without a restart" reads.
**Failure:** login → autostart → the check at +10 s fails because Wi-Fi or
an always-on VPN isn't connected → the machine is used for eight hours and
shut down → repeats daily → no automatic check ever succeeds, and nothing
says so (should: a failed check retries at the next hourly wake).
**Fix:** have `auto_check` report whether it reached the feed, and set
`last` only then (and not on a tick skipped while disabled).
**Verified:** CONFIRMED by trace. How common the trigger is was not
measured (the maintainer's `promptline.log` holds no network failures
either way).
**Prior:** none.

### A1-M3. No check fails if the updater public key changes, the one change that strands every install
**Status:** TODO
**Where:** `.claude/skills/release/scripts/verify-updater-sig.cjs:32`;
`src-tauri/tauri.conf.json:80`; `src-tauri/src/update.rs:333-351`. Area
`updater`.
**What:** `verify-updater-sig` checks a build against the pubkey in the
current `tauri.conf.json`; installed copies trust the key compiled into
them. No test pins the key: the Rust tests pin the identifier and
`requireSignedVersion`, not `plugins.updater.pubkey`. CLAUDE.md's custody
note says the key must never change once a release carries it; nothing
enforces it.
**Failure:** the whole keypair changes (the key file regenerated with
`tauri signer generate -w` after a lost password, or by an agent clearing a
signing error) and its public half is pasted into the config → every check
passes, `verify-updater-sig` prints `ok` twice, `latest-json` writes the
feed → every copy at 0.2.17–0.2.33 refuses the update at Install (should:
a check fails because the key differs from the one released copies trust).
A change to the config key alone is caught today, since the release is
still signed with the real key and the verify step fails.
**Fix:** a Rust or node test that pins the pubkey (or its hash), so a
change is a conscious edit of the test; or have `verify-updater-sig` also
verify against the previous tag's pubkey.
**Verified:** CORRECTED (the trigger narrowed from "the config key changes"
to "the keypair changes"). Shown with a throwaway minisign key: a fake
bundle signed with it passes the verify script given the new key and fails
against the released one.
**Prior:** none (`BACKLOG.md`'s feed-signature check is related but checks
the signature, not the key).

---

## Low

### A1-L1. After Install and restart, a copy started with Windows comes back hidden in the tray
**Status:** TODO
**Where:** `src-tauri/src/update.rs:178`; `src-tauri/src/lib.rs:375`,
`:443`; tauri-plugin-updater 2.12.0 `lib.rs:96`, `updater.rs:887-909`; the
NSIS template's `.onInstSuccess`. Area `updater`.
**What:** the plugin passes the running process's arguments to the
installer (`/ARGS`), which relaunches the app with them. A login launch
carries `--hidden`, so the relaunched copy builds no manager. Fresh installs
start with Windows, so this is the usual update; the MSI path does the same
through `LAUNCHAPPARGS`. `BEHAVIOR.md`'s "autostart stays in the tray"
decides login launches, not relaunches after an update.
**Failure:** a login-launched copy → click the update toast → Install and
restart → the progress window closes → only the tray icon remains. A
Start-menu-launched copy reopens the manager (should: the manager comes back
after an install begun from it).
**Fix:** before `download_and_install`, record a one-shot "open the manager
on next start" flag that `setup` reads.
**Verified:** CONFIRMED by trace through the plugin and the NSIS template in
the installed CLI; a real-app run would only confirm it.
**Prior:** none.

### A1-L2. A save that fails just before Install doesn't stop the install
**Status:** TODO
**Where:** `src/manager/UpdateOffer.tsx:37-38`; `src/manager/Editor.tsx:233`,
`:253-256`, `:268`; `src/manager/App.tsx:152-155`. Area `updater`.
**What:** the parked flush is `commit().catch(() => {})`, so it never
rejects, and `install()` calls `install_update` whatever happened. `commit`
clears `pendingFlush` before it awaits the save, so after a failed
autosave nothing is left for Install (or Quit) to retry.
**Failure:** a save fails (data folder locked or full) → toast "Couldn't
save" → Install and restart → the update runs and the process exits; the
edit is lost (should: stop and say the edit isn't saved).
**Fix:** give install a flush that rethrows, and abort the install on
failure.
**Verified:** CONFIRMED in the mock two ways with
`__mock.fail.add("update_snippet")`: after a failed autosave the calls were
`update_snippet`, `install_update`; with Install inside the debounce,
`update_snippet` (refused), `get_snippets`, `install_update`, with the
"Couldn't save" toast still up as the dialog went to "Installing…". Quit
also proceeds after a failed flush, which looks deliberate there (Rust exits
after a grace period anyway).
**Prior:** none.

### A1-L3. If Windows refuses to launch the downloaded installer, the app is left with no tray icon and its error in a hidden window
**Status:** TODO
**Where:** tauri-plugin-updater 2.12.0 `updater.rs:847-880`, `lib.rs:120-123`;
tauri 2.11.6 `app.rs:1108-1119`; `src-tauri/src/update.rs:178-185`;
`src/manager/UpdateOffer.tsx:38-41`. Area `updater`.
**What:** the plugin's default `on_before_exit` calls
`cleanup_before_exit()`, which drops every tray icon and hides every window
before `ShellExecuteW` runs. When the launch fails, `install` returns `Err`
and the update goes back in the slot, but the tray is gone (so
`offer_update_in_tray` finds nothing) and the manager, where the error is
toasted, is hidden. Download, signature and temp-write failures return
before the hook and are unaffected.
**Failure:** a path-based AppLocker/WDAC rule blocks executables in
`%TEMP%`, Defender's ASR prevalence rule blocks a first-day release, or
antivirus removes the file between write and launch → Install → everything
disappears and nothing installs; the app runs on with no tray icon,
reachable only by the hotkey or a second launch (should: on failure the
tray and the manager stay, and the error is shown).
**Fix:** pass `app.updater_builder().on_before_exit(…)` a hook that doesn't
tear down, or rebuild the tray and re-show the manager when install returns
`Err`.
**Verified:** CONFIRMED by trace; the failure itself needs the real app and
a blocked launch.
**Prior:** none.

### A1-L4. After the feed is rolled back, a running copy keeps offering the withdrawn release while "Check for updates" says it's up to date
**Status:** TODO
**Where:** `src-tauri/src/update.rs:139-141`, `:146-148`, `:100-107`;
`src-tauri/src/lib.rs:333-350`; `src/manager/App.tsx:420`, `:572`, `:576`;
`src/manager/Settings.tsx:55-57`, `:278-284`. Area `updater`.
**What:** `check` returns `Ok(None)` without clearing `UpdateSlot`; nothing
takes the tray's "Update to X.Y.Z" item away (`offer_update_in_tray` is the
only `set_menu` after setup), and the manager's `available` is only ever
set. A copy that found X.Y.Z keeps the stale offer until it restarts.
**Failure:** a copy finds 0.2.34 → the maintainer reverts
`site/latest.json` to 0.2.33 → Check for updates toasts "You're on the
latest version", yet About and the tray still offer 0.2.34; Install
installs it (the versioned asset still exists) or, if the assets were
deleted, fails and keeps failing (should: a check that finds nothing newer
clears the slot, the tray item and `available`).
**Fix:** on `Ok(None)`, clear the slot, rebuild the tray without the item,
and emit an event that sets `available` to null; qualify `BEHAVIOR.md`'s
"stays offered until the update installs" in the same commit.
**Verified:** CONFIRMED by trace and a mock walk of the UI half. Severity:
one auditor rated it Medium, the other and the verifier Low. Low stands:
the release procedure never lowers the feed (all 17 feed commits went
forward), the usual remedy is X.Y.Z+1, which replaces the stale entry, and
the withdrawn build is still signed with the real key.
**Prior:** none.

### A1-L5. Clicking Install drops keyboard focus out of the dialog, and nothing announces the install
**Status:** TODO
**Where:** `src/manager/UpdateOffer.tsx:95-100`. Area `updater`.
**What:** the focused Install button becomes disabled, so focus falls to
`<body>`; the next Tab lands on the dialog's ×, which dismisses the offer
(A1-M1). The dialog has no `role="status"` or live region for
"Installing…". The popup had the same pattern fixed before (`BEHAVIOR.md`,
"focus fell to the body", critique P1).
**Failure:** keyboard Tab to Install, Enter → `document.activeElement` is
`BODY` → a screen reader hears nothing; the next Tab and Enter dismiss the
offer (should: focus stays in the dialog and the state is announced).
**Fix:** keep the button focusable (`focusableWhenDisabled` or
`aria-disabled`) or move focus to a status line, and add `role="status"`.
**Verified:** CONFIRMED in the mock.
**Prior:** none.

### A1-L6. The published-feed test passes for a feed with no platforms, and checks nothing about its urls
**Status:** TODO
**Where:** `tests/latest-json.test.js:130-136`. Area `updater`.
**What:** the test loops over `Object.entries(feed.platforms)`, so
`platforms: {}` runs the loop zero times and passes, though the plugin
resolves the platform before comparing versions and every copy, up to date
or not, would fail with `TargetsNotFound`. A missing msi key, a url at
`latest/download`, at the installer instead of its `-update` copy, or at
another version's tag also passes. No other test reads `site/latest.json`;
only a hand edit can produce these (the guard hook covers Claude sessions
only).
**Failure:** hand-edit `site/latest.json` to `"platforms": {}`, drop the
msi key, or point a url at `v0.2.32` → `npm test` stays green (should:
fail).
**Fix:** assert both `windows-x86_64-nsis` and `windows-x86_64-msi` are
present and each url equals `buildFeed`'s url for `feed.version`; also
assert `pub_date` is RFC 3339 (the hand-edit side of A1-L7).
**Verified:** CONFIRMED: the test's loop passed on the real feed, on
`platforms: {}`, on a copy with both urls wrong, and on one with the msi key
removed.
**Prior:** none.

### A1-L7. latest-json.mjs writes a feed with any --pub-date, and a value that isn't RFC 3339 breaks every copy's check
**Status:** TODO
**Where:** `scripts/latest-json.mjs:130`, `:81-101`, `:18`;
tauri-plugin-updater 2.12.0 `updater.rs:1479-1483`. Area `updater`.
**What:** `buildFeed` validates the version and signatures but passes
`pubDate` through unchecked; the plugin parses `pub_date` as RFC 3339 and
fails the whole response otherwise (the automatic check silently, the
manual one with an error). The release steps don't pass the flag, but the
usage line advertises it, and the tests feed `'x'` as a date. `flag()` also
takes whatever follows, so `--pub-date --out x` makes `"--out"` the date.
**Failure:** `node scripts/latest-json.mjs --notes n.md --pub-date
2026-12-07` → exit 0 and `"pub_date": "2026-12-07"` → once pushed, every
copy fails to parse the feed and never sees the release (should: the script
refuses the date).
**Fix:** in `buildFeed`, reject a `pubDate` that isn't a full RFC 3339
date-time with an offset; make `flag()` refuse a value that starts with
`--`.
**Verified:** CONFIRMED: the CLI wrote the bad date into a scratch feed and
exited 0; the plugin's parse traced.
**Prior:** none.

---

## What is solid

The updater's trust chain is sound end to end (see *Security posture*).
`verify-updater-sig.cjs` handles minisign's prehashed (`ED`) signatures,
checks both the file signature and the global signature over the
signature and trusted comment, checks the version field, and exits 1 on any
mismatch (shown against a tampered bundle). `latest-json.mjs` refuses a
missing, unversioned or mismatched `.sig`, never writes `latest/download`,
writes nothing when it fails, and cuts the notes at the last `### Install`.
`update-trial.mjs` overrides the real signing key with its throwaway one,
clears the code-signing thumbprint, and keeps
`dangerousInsecureTransportProtocol` in the trial config only. In Rust the
store lock is always taken before the update slot, never the reverse, and
no lock is held across the main-thread tray and toast calls; a failed
install puts the update back unless a newer one arrived (`put_back`), and
the notify-once rule has passing tests. The five commands, their argument
names (`enabled`, `version`), the camelCase `UpdateState` and both events
(`update-available`, `update-offer`) match between Rust, the manager and
the mock. `UpdateOffer`'s hooks are ordered correctly and the notes render
as text.

## Coverage

| Area | Files | Read | Checklist classes covered |
|---|---|---|---|
| updater | 8 | 8 (second auditor; the trial read the 7 it owned) | 1, 2, 5, 7, 9, 12, 14, 15, 16, 17 |

Classes 3, 4, 6, 8, 10 and 11 don't touch this area's files; class 13
came up only through A1-L1. No separate seams pass or UI walk (an area
run); both auditors covered the updater's contracts and its dialog in the
mock. Excluded by `areas.mjs` as everywhere: prose (`/doc-audit`), lock
files (`/dependabot`), `docs/`, icons, `LICENSE`.

## Dropped

None: every finding was confirmed.

## Questions left open

- Neither the check nor the download has a timeout (the builder sets none;
  the plugin hard-codes `Update.timeout: None` at `updater.rs:595`). Could a
  proxy that accepts the connection and never answers hold "Checking…" or
  "Installing…" up forever and park the daily loop thread
  (`update.rs:223`)? Raised by both auditors.
- `update.rs:219` calls `load_config_from_disk` without the store lock,
  and that function can quarantine the file and save defaults
  (`store.rs:623-636`). No reachable race was found. Raised by both
  auditors.
- `App.tsx:531` reads `get_update_state` once and never retries: does one
  config read error leave a manager with no update controls, and toast
  clicks opening nothing?
- MSI updates raise UAC after the app has exited: if the user declines, is
  Promptline left stopped and not relaunched? Needs the real app.
- If `thread::sleep` on Windows counts suspended time, a laptop resumed
  more than 24 h after its last check runs the check the moment it wakes,
  before Wi-Fi is back, which widens A1-M2. The comment at `update.rs:196-198`
  assumes it doesn't.
- `update-trial.mjs` runs commands with `shell: true` and unquoted paths,
  so a checkout path with spaces would break it.

## For other skills

- `/doc-audit`: `scripts/latest-json.mjs:20-21` says "a Releasing step
  curls the written URLs afterward"; CLAUDE.md Releasing step 6 forbids
  fetching them, since even a `HEAD` counts as a "kept" download.
- `/doc-audit`: `latest-json.mjs:5-6` and `update-trial.mjs:13-14, 25-29,
  127, 134` cite local-only `docs/planning` files and the 0.2.16/0.2.17
  versions; the trial pairs now sort below the installed release.
- `/doc-audit`: `BEHAVIOR.md` *Updates* doesn't say the relaunch carries the
  launch arguments (A1-L1).
- `/dependabot`: none.
