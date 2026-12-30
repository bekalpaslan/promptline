# Promptline

**[promptline.cc](https://promptline.cc)** · [Download](https://github.com/bekalpaslan/promptline/releases/latest) · [Buy me a coffee](https://buymeacoffee.com/alpaslanbek)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/clip/clip-dark.gif">
    <img src="docs/clip/clip-light.gif" width="720" alt="Claude Code in a terminal proposes a three-step plan and asks to go ahead; Ctrl+Alt+V opens the Promptline popup, Go ahead is clicked, and Promptline pastes it and presses Enter">
  </picture>
</p>

**Stop retyping the same prompts. Click and paste instead.**

- **Write it once, click it forever.** Save "Go ahead" or any prompt you keep
  typing; press `Ctrl+Alt+V` and click it into Claude Code, Codex or Cursor.
- **Packs are files agents write.** One JSON file per project; point Claude
  Code or Codex at your repo and it drafts the pack for you to review.
- **No telemetry, no account.** One update check, at startup and once a day, off in a click.
  Your prompts are JSON files on your disk.

A tiny tray app for developers who run coding agents all day. Hit the
global hotkey (default `Ctrl+Alt+V`), a popup appears at your cursor with
your prompt library — pick one and it's pasted straight into the app you were
just using: Claude Code or Codex in a terminal, ChatGPT or claude.ai in the
browser, Cursor, a PR comment box, anywhere.

## The killer move

Your agent stops to ask, and you answer with the same words you typed an hour
ago. Now it's one click: the agent proposes a plan, you press the hotkey and
click **"Go ahead"**, and it's pasted where you were. Turn on **Auto paste** for
that prompt and Promptline presses Enter for you, so it's sent too.

## Install

Windows 10/11 only. Download an installer from the
[Releases page](https://github.com/bekalpaslan/promptline/releases):

- `Promptline_X.Y.Z_x64-setup.exe` — the setup exe (NSIS); smaller, and the
  one to pick if in doubt
- `Promptline_X.Y.Z_x64_en-US.msi` — the MSI, for those who prefer it

Or from a terminal, with winget:

```powershell
winget install AlpaslanBek.Promptline
```

or [Scoop](https://scoop.sh):

```powershell
scoop bucket add promptline https://github.com/bekalpaslan/scoop-bucket
scoop install promptline
```

Both run the same setup exe from the release, so the install is the same
one and it updates itself the same way.

The setup exe installs for the current user only, under
`%LOCALAPPDATA%\Promptline`, so there is no admin prompt; the MSI installs
for all users under Program Files and asks for admin. If Microsoft Edge WebView2 is missing (it ships
with Windows 11 and most Windows 10 machines), the installer downloads its
bootstrapper, which is the one moment installation needs the network.

The installers are code-signed from 0.2.28, so Windows names the publisher
(Open Source Developer Alpaslan Bek), and Smart App Control doesn't block
them for being unsigned. SmartScreen can still show "Windows protected your
PC" while a release builds its reputation — choose **More info → Run anyway**.
The [Code signing policy](https://promptline.cc/code-signing/) says what is
signed and who signs it.

After installing, Promptline sits in the tray: left-click the icon for the
manager, press the hotkey anywhere for the popup. A setup exe install, which
is what winget and Scoop run too, starts with Windows from its first launch,
so the hotkey still works after a restart. The manager says so, with a
**Don't** button, and **Settings → General** changes it later; an MSI install
leaves it off. Promptline checks for a
newer release at startup and once a day; when there is one, Windows shows a
notification and the tray menu offers **Update to X.Y.Z**. Installing is a
click, a small progress window and a restart, and your prompts, packs and
settings carry over untouched. Each installer updates with its own kind:
a setup exe install with the next setup exe, an MSI install with the next
MSI. The first release with the check is still installed by hand; from
then on it updates itself, with the check on even for a library carried
over from an older version. Turn it off under **Settings → About**.

### In Herdr

If you run your agents in [Herdr](https://herdr.dev), its Promptline mod shows
the same library in a panel beside your terminals: click a prompt and it's
pasted into the one you're in. [How to add it](integrations/herdr/README.md).

### Build from source

Requires Rust and Node 24. `npm run build:unsigned` produces the same two installers
under `src-tauri/target/release/bundle/` (`nsis/` and `msi/`). See
[Development](#development).

## Why not…

**Why not Espanso or AutoHotkey?** Espanso is a good text expander:
snippets in YAML files, found by a trigger or its search bar, and it can put
your clipboard inside a snippet. AutoHotkey does whatever you script. Both
are set up in a text editor. Promptline is set up in a window: a library you
search at your cursor, a preview with your clipboard already inside, pins and
your most used prompts first.

**Why not Raycast snippets?** Raycast is a fine launcher, on Windows too,
and its snippets take the clipboard. The difference is where the library
lives: a Promptline pack is a plain JSON file you can commit, an agent can
write one through Generate, and every import goes through a checklist
first.

**Why not slash commands in Claude Code, or Cursor rules?** They're the
right tool inside the one tool they belong to; Windows Terminal's snippets
are the same, with no clipboard to put inside. A prompt library hotkey
works everywhere: the same library pastes into the terminal, the browser,
the IDE and a PR comment box.

**Why not a clipboard manager?** Ditto and the Windows clipboard history
remember what you copied, and do it well. Promptline is what you meant to
say about it: your clipboard, inside the prompt you picked.

**Why not PowerToys Advanced Paste?** It runs a model over your clipboard,
a model you configure, and pastes what the model said. Promptline runs no
model and sends nothing anywhere: it pastes the prompt you picked, your
clipboard inside, into the agent you were already talking to, the one with
your repo open.

**Why not a Notion page of prompts?** It keeps prompts tidy, and it's two
windows and a copy away. Promptline is one hotkey away, in every window,
with your clipboard already inside.

## Uninstall

**Settings → Apps → Installed apps** (Apps & Features), like any other
program. The setup exe's uninstaller offers a **Delete the application
data** checkbox: leave it off to keep your library for a reinstall, tick
it to remove the data folder too. Either way it removes the autostart
entry it made, so nothing of Promptline runs at the next login. The MSI's
uninstaller removes the program only; turn autostart off in **Settings**
first.

## Back up / sync

Everything Promptline knows is in one folder,
`%APPDATA%\io.github.bekalpaslan.promptline\` — copy it to back up, restore
it to bring a library back. To share prompts rather than the whole library,
use the pack files: every pack owns a `.json` under `…\packs\` that the app
keeps current, so you can copy one to a colleague or commit it to a project;
the other side imports it from **Settings → Backup and import** (see
[Data](#data)).

A pack can also **follow a file in your project**, such as
`<repo>\.promptline\team.json` committed beside your `CLAUDE.md`: **Link a
file…** on the pack's menu, or **Browse…** on a new, empty pack. Promptline reads that file and never writes it.
When it holds prompts you don't have (a teammate's, after a `git pull`), the
pack's header shows a link mark in the accent colour, and **Review linked
file…** opens the usual import checklist with the pack as its target. A
prompt you have whose text changed in the file updates yours in place, keeping
its uses and pin (or pick **Add as new** to keep both), and **Undo** takes an
update back. A locked pack has to be unlocked first. Edits
you make in Promptline stay in your library; to commit them, export the pack
over the file with **Export to file…**.

## Known limitations

- **Windows only, for now.** A macOS port is planned, with no date yet; it
  needs the Windows-specific parts rewritten (see [Stack](#stack)).
- **SmartScreen can still warn** about a new release, signed or not (above).
- **Elevated windows don't accept the paste.** Windows blocks keystrokes
  from a normal process into a window running as administrator (an elevated
  terminal, Regedit, an installer). The popup tells you when that happens;
  the prompt is on your clipboard, so paste it by hand.
- **WebView2 download at install** on the few machines that lack it (above).
- **An install from 0.2.16 or earlier keeps `Ctrl+Shift+V`.** New installs
  start on `Ctrl+Alt+V`, and an upgrade never moves a hotkey you already
  have. `Ctrl+Shift+V` is *paste* in Windows Terminal and *paste without
  formatting* in browsers; Promptline wins while it runs, and those apps
  lose the shortcut. Record `Ctrl+Alt+V` (or anything else) in
  **Settings** if you miss either.
- **`Ctrl+Alt+V` is also `AltGr+V`, which types `@` on Czech, Slovak,
  Hungarian, Croatian and Slovenian layouts**, and Windows can't tell the
  two apart: while Promptline runs it takes the keystroke and no `@`
  appears. The manager says so at startup when one of your layouts is
  affected. `Ctrl+Alt+V` is also *Introduce Variable* in JetBrains IDEs
  (IntelliJ, PyCharm, WebStorm, Rider), *Paste Special* in Word, Excel and
  PowerPoint, and the first half of Visual Studio's debugger-window
  shortcuts (`Ctrl+Alt+V, A` for Autos, `Ctrl+Alt+V, L` for Locals), and
  Promptline takes it from all of them too. Record another combination in
  **Settings** if you need any of these.

**No telemetry. One update check, off in a click.** At startup and once a
day Promptline fetches one small file, `https://promptline.cc/latest.json`,
to see whether a newer release exists. The address is fixed and the same
for everyone; the request carries nothing about you (no version, no ID, no
usage). Like any web request it reaches GitHub Pages, which hosts
promptline.cc and logs IP addresses, and it names the updater library as
its user agent (`tauri-plugin-updater/2.12.0`). If you accept an update,
the installer downloads from GitHub Releases and is installed only if its
signature matches the key built into the app. Turn the check off under
**Settings → About**; *Check for updates* there still works by hand.
Nothing else leaves your machine except what you paste. A prompt that takes
in something your password manager copied as private is marked private the
same way, so Windows keeps it out of clipboard history and cloud sync too.
If something goes
wrong it writes `promptline.log` under the data folder; attach it to a bug
report.

## Placeholders

| Token | Expands to |
|---|---|
| `{clipboard}` | whatever was on the clipboard when you hit the hotkey |
| `{date}` / `{time}` | current date / time |
| any other `{lowercase_word}` | a runtime fill-in field — the popup asks before pasting |
| `{{lowercase_word}}` | a config parameter — set its value once (editor → Placeholders), it pastes silently every time |

Unset config parameters downgrade to fill-in fields instead of pasting holes.
The editor's **Placeholders** card shows what the prompt's text holds, each
as a chip with an × that takes it out of the text, the config values beside
their names, and one "insert…" chip for adding more: a typed name, or a
built-in or a field name the rest of your library already uses. A new prompt
also lays out the built-ins and the names its pack uses, a click each. They go
in at the cursor, and **Ctrl+Z** takes them back out.

## The popup

- **Enter** pastes · **Ctrl+Enter / Ctrl+click** copies only · **Esc** (or
  the hotkey again) closes
- **Ctrl+1..5** pastes the top results instantly — pins (max 5) always sit on
  top, so they become stable muscle-memory slots
- **Tab** (or a right-click on a row) opens an action panel: paste / copy / pin / edit in manager / delete
- **→** shows the full-prompt preview card (also on mouse hover), with the
  prompt's whole title above its text; **PgUp** / **PgDn** scroll it and
  **←** closes it
- A line under the search box says what the clipboard holds (several
  lines show their first and last), that it is empty (the hint bar then
  says the selected prompt pastes without it), or that it still holds the
  last prompt you pasted; its **Ctrl N** key saves it as a new prompt, and
  **Ctrl+↓** drops the whole clipboard down to read
- Search is fuzzy over titles, tags, and bodies with match highlighting;
  `#tag`, `@pack` and `>group` terms filter (`#debug root cause`); click a tag pill to filter by it
- With no query, prompts sort by how often you use them, grouped under
  collapsible pack sections with a collapsible sub-header per group (**←**
  folds the selected row's group or pack, **Ctrl+→** unfolds everything);
  searching flattens them into one ranked list
- **Ctrl+N** turns whatever you just copied into a new prompt without leaving
  the popup — title pre-filled from the first line, pick its pack, confirm.
  Esc with an edited title asks once before discarding
- Deleting from the action panel asks once more, then offers **Undo**
  (a button, **Ctrl Z**) until the summon after next; copy-only confirms, and any
  failure shows in a feedback strip instead of vanishing
- The whole popup is keyboard-operable and screen-reader labelled (a real
  listbox, announced results, collapsible pack sections from the keyboard)
- **Drag the window edge** to resize; the size is remembered
- **Ctrl+K** (or the pin at the right of the hint bar) keeps the popup open
  beside your work: it stays up after a paste and pastes into the last
  window you used, so a run of short replies to an agent is one click each.
  Drag the hint bar to move it; **Esc** (or the hotkey, while the popup is
  in front) closes it and ends Keep open
- **Auto paste** (a toggle under a prompt's text in the editor) presses
  Enter for you after the paste, for quick replies like "LGTM" or `/clear`.
  The popup marks those rows with ↵ and its hint bar says "paste and
  enter"; a copy never enters. It stays in your library and never travels
  in a pack file or an export
- The prompt stays on your clipboard after pasting — if the app you came from
  had no text field focused, the keystroke lands nowhere, so click into one and
  paste it yourself

## The manager (left-click the tray icon)

- **Autosaves** — no Save button, no lost drafts; Quit from the tray waits for
  a pending save. Deletes are two-click, and **Undo** covers a deleted prompt,
  a deleted pack (the pack comes back, not just its prompts), an ungroup, a
  regroup, and a merge
- Sidebar groups by **pack** (collapsible); each pack and group header has a
  menu button on hover (right-click works too) to rename / lock / export
  (to the clipboard or a file) / delete it; right-click prompts for multi-select actions (move to pack or
  group, add tag, pin/unpin, export, delete) — Ctrl/Shift+click to select
  several. Inline renames commit on Enter only
- **Groups** sit inside a pack: one pack per project, a group per practice
  (debugging, review, docs…). Right-click a pack header → **New group** to
  start one with a fresh prompt; set a prompt's group in the editor or from
  the right-click menu; dragging a prompt into another group moves it there.
  Right-click a group header (or use its ⋯) to start a new prompt in it,
  rename it, ungroup its prompts, or delete the group — deleting removes its prompts after a confirmation dialog
- **Locked packs** (🔒) refuse new prompts and can't be deleted, nor can their
  groups, until unlocked
- **New** above the list makes a pack, a group or a prompt, and always asks
  where: a group picks its pack, a prompt picks a pack or a group in one.
  A new pack or group is selected with its name ready to type. **Generate pack
  with AI** (also under New) takes a topic, hands you an instruction to paste into any AI chat,
  and imports its reply — every prompt is reviewed in a checklist (bulk
  select, per-row pack names, a prompt hiding invisible or direction-changing
  characters flagged and unticked, and malformed JSON is editable in place)
  before anything is added. With a coding agent, leave the topic empty and it surveys
  the project it runs in, writing one pack per daily practice; the dialog
  watches for the agent's file with an elapsed clock and a Stop button, and
  no pack exists until you import
- Sort by uses, title, or **Custom** — **Alt+Up / Alt+Down** (or **Move up
  / Move down** in a row's menu) moves the selected row and switches to
  your own order; press and hold a row to lift it, then drag it to another
  pack or group, or under **Custom** to another place in its own. The list
  opens a gap where it will land
- Clicking a pack or group header shows its prompts in the pane and opens it
  in the tree; the chevron (or ←) folds it. **Ctrl+N** starts a prompt where
  the pane is looking, **Ctrl+F** reaches the filter
- Packs are listed A–Z until you arrange them: **Move up / Move down** in a
  pack's ⋯ menu (or **Alt+Up / Alt+Down** on its header). The popup lists
  packs in the same order. Groups move within their pack the same way
- Every control is reachable from the keyboard, including context menus, and
  labelled for screen readers
- **Settings** (⚙, at the sidebar's top right): record a hotkey by pressing it,
  then **Apply** it; autostart (a login launch stays in the tray; the
  manager opens from the tray icon); theme (Instrument, the default,
  Indigo, Clay, Graphite or Plum, each with a light and a dark side); mode (System / Light / Dark,
  System follows Windows); popup density; UI font (system, Outfit, Inter,
  DM Sans, Noto Sans, Onest, Red Hat Text, Sora, Urbanist, Work Sans, serif
  or mono); code font for keys, placeholders and the clipboard (Cascadia,
  JetBrains Mono or Source Code Pro); UI scale (90–125%); **Packs** — each pack and its file,
  with rows to copy its path, show it in Explorer, import from it, export
  it, or create its file, plus Generate and New pack; **Backup and import**
  — export the whole library to the clipboard or a file, import from the
  clipboard or a file, or **Open folder** to see the data folder (library,
  packs and the log file) in Explorer; and **About**, with the version
  you're running, the update check, and **Report a bug**, which opens a
  new issue on GitHub in your browser

## Data

Everything lives in `%APPDATA%\io.github.bekalpaslan.promptline\` as plain JSON — snippets,
packs, and preferences. Pack format docs: [`packs/TEMPLATE.md`](packs/TEMPLATE.md).
A fresh install starts with two packs, compiled in. The Starter pack, from
[`packs/starter.json`](packs/starter.json): fourteen short everyday lines
for steering an assistant (*Go ahead*, *Plan first*, *I didn't understand*
with your clipboard in it, …), and the Claude Code pack beside it,
[`packs/claude-code.json`](packs/claude-code.json), six commands (`claude`,
`/clear`, `/compact`, …) to delete in one go if you don't use it; the
other curated packs in
[`packs/`](packs/) (Everyday, Session Flow) are files to bring in through
Settings → Backup and import → Import… → From file…. Older data formats
migrate automatically, and a library from a release before 0.2.9 (which kept it under
`%APPDATA%\com.promptline.app\`) is moved to the new folder on first start.

Every pack owns a file under `…\packs\` from the moment it exists — however it
came about, including packs conjured by an import — and the app keeps it
current, so it's always there to share or back up. The file is the app's
output: an edit made in it is overwritten on the next save, so changes come in
through an import, and Generate gives an agent a file of its own to write.
Deleting a pack moves its file to `…\packs\deleted\` rather than unlinking it:
the file may hold prompts written there but never imported, and deleting a pack
in the app shouldn't be able to destroy them.

## Development

Requires Rust and Node 24 (`.nvmrc`).

```sh
npm install
npm run dev        # run in dev mode (starts Vite + Tauri; UI hot-reloads)
npm run build:unsigned  # produce the installers (src-tauri/target/release/bundle)
npm run build      # the same, signed (needs the release key and the code-signing certificate)
npm run ui:build   # typecheck + build the frontend only
npm test           # JS core tests (node --test)
npm run tokens     # render design/tokens.json into src/index.css (tokens:check verifies)
                   # edited tokens on the design-system page? ask Claude to pull
                   # its project/tokens.json into design/tokens.json, then run this
npm run design:build  # bundle the real components + previews for the design-system artifact (design/dist)
npm run test:rust  # Rust unit tests (cargo test)
npm run lint       # ESLint over the whole tree (`npx eslint src` for the app alone)
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, the frontend build,
`cargo fmt`/`clippy` and the three test suites (node, Playwright, Rust) on every push and pull request; a
`v*` tag also builds both installers and keeps them as workflow artefacts
(the release itself is still made by hand, because the signing key needs a
person). CI's installers are unsigned.

The frontend is a two-entry Vite app (`index.html` → manager window,
`popup.html` → popup window) under `src/`. Shared pure logic lives in
`ui/core.js` (UMD; bridged into React via `src/lib/core.ts`, covered by tests).

[`BEHAVIOR.md`](BEHAVIOR.md) covers what each surface does and why the
non-obvious parts are built the way they are — start there before changing
the paste pipeline or anything touching pack files.
[`CONTRIBUTING.md`](CONTRIBUTING.md) has the checks and conventions;
[`SECURITY.md`](SECURITY.md) says what the app touches and how to report a
problem.

## Stack

Tauri 2 (Rust) + React 19 + Vite + Tailwind v4 + [shadcn/ui](https://ui.shadcn.com)
(Base UI primitives, Segoe UI by default with Outfit and Inter bundled, Remix
Icon). Windows-specific parts (focus restore via `SetForegroundWindow`, paste
via `SendInput`) are isolated in `src-tauri/src/platform.rs`; a macOS port
needs that file reimplemented (CGEventPost + Accessibility permission), plus
the Explorer call in `commands.rs` and the two `hwnd()` calls in `paste.rs`.

## Support

Promptline is free and stays free: the source is MIT and every release's
installers are on GitHub. If it saves you time,
[buy me a coffee](https://buymeacoffee.com/alpaslanbek); the **Sponsor**
button at the top of the repository goes to the same page.

Questions, ideas and the prompts you reach for most go to
[Discussions](https://github.com/bekalpaslan/promptline/discussions); bugs
go to the [issue tracker](https://github.com/bekalpaslan/promptline/issues).

## Credits

- [Outfit](https://github.com/Outfitio/Outfit-Fonts), one of the UI fonts, by the
  Outfit Project Authors under the SIL Open Font License 1.1, like the
  other bundled fonts (Inter, DM Sans, Noto Sans, Onest, Red Hat Text,
  Sora, Urbanist, Work Sans, JetBrains Mono and Source Code Pro)
- [Remix Icon](https://remixicon.com), the icons, by Remix Design under the
  Remix Icon License 1.0
- [Tauri](https://tauri.app), the shell that turns a Rust core and a webview
  into a Windows app
- [shadcn/ui](https://ui.shadcn.com) on [Base UI](https://base-ui.com), the
  components

The full licence texts and the rest of the bundled dependencies are in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md), which also ships with
the installer.

## License

MIT — see [`LICENSE`](LICENSE).
