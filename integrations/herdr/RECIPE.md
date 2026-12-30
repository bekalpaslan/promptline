# Promptline

The same [Promptline](https://promptline.cc) library you open with its hotkey, in a panel beside your terminals. Click a prompt and it's pasted into the focused one, with its fields filled in and `{clipboard}` replaced by what you copied. Packs, groups, pins and search come from Promptline, and an edit there shows up here. Windows only, and it needs Promptline installed (free and open source, `winget install AlpaslanBek.Promptline`).

![Promptline](preview.png)

**Before you add it,** what it touches: it reads `snippets.json` and `config.json` in Promptline's data folder (`%APPDATA%\io.github.bekalpaslan.promptline`) and never writes them. A click puts the prompt on your clipboard, where it stays, and pastes it. If the library isn't in the usual folder it runs `cmd.exe /d /c echo %APPDATA%` to find it, again every ten seconds until there is one. It makes no network calls.

**A prompt can press Enter.** One set to *Auto paste* in Promptline (marked `↵`) is sent as soon as it's pasted, into whichever terminal is focused.

## What you see

A panel docked on the right, 280px wide, in the theme's `background`, 13px text.

- **Header,** 36px: "Prompts", the number of prompts (`dim`), and a button that folds the panel.
- **Search field,** 30px high, 8px corners.
- **The list:** "Pinned" first when there are pins, then each pack in the order Promptline shows them, then the groups inside a pack. Headers are 28px in `foreground` with a chevron and a count; prompts are 26px in `muted`, indented 14px a level.
- **Marks at a prompt's right edge:** `{2}` in `accent` when it asks for two values, `↵` in `dim` for Auto paste.
- **Folded,** the panel is a 40px rail with one icon.

## How it behaves

- **Click a prompt:** it's pasted into the focused terminal. Saved config values, `{date}`, `{time}` and `{clipboard}` are filled in first.
- **Rest the pointer on a prompt** for about half a second and a card opens to its left, over the terminals: the title, up to 12 lines of the prompt (700 characters) with saved config values filled in, `{fields}` in `accent` and `{clipboard}` in `ansi6`, and a last line saying what a click does. While it's open it follows the pointer from row to row at once.
- **A prompt that asks for values** opens a form in the panel: a text area per field, a live "Will paste" preview, and a button that counts the fields still empty. Enter goes to the next empty field and pastes from the last one, Shift+Enter is a new line, Ctrl+Enter pastes at once, Esc goes back. An empty field pastes nothing.
- **Search** ranks as Promptline's popup does: title, then tags, then text.
- **Headers** fold and stay folded.
- **An edit in Promptline** shows up by itself.
- **Command palette:** "Fold or open Promptline prompts" (`promptline.toggle`) and "Search Promptline prompts" (`promptline.search`). `keys.json` binds search to `ctrl-shift-i`, which opens a folded panel too; fold has no key.
- It doesn't show agent status, and pastes the same whatever the agent is doing.

## Built from

- `mods/promptline/main.js`: the view. `mod.json` docks it with `"place": "right"`.
- `library.js`: reading the two files, and the rules that need no window.
- `core.js`: Promptline's own search, order and placeholder code, copied by a script. Don't edit it.
- From `herdr`: `readTextFile`, `watchFolder`, `focused`, `layout`, `nextCommand`, `notify`, `theme`, `home`, `exec`. Commands: `terminal.paste`, `terminal.send_key`, `layout.resize`.
- The clipboard goes through `cx.read_from_clipboard()` and `cx.write_to_clipboard()`.

## Watch out

- **`{clipboard}` after a paste.** The pasted prompt is now the clipboard, so a second paste would wrap the first. The panel remembers what was there before its own write and uses that while the clipboard still holds the prompt.
- **Herdr's own layouts don't take a new panel.** Copied in while the shipped `main` is showing, the mod loads but appears nowhere. Clone the layout first (`layout.clone`), or add a 280px block for it to the clone's `work-body` row.
- **Focus.** A field has the keyboard when you paste from search or the form. Blur it, wait a moment (40 ms), and check the focused terminal is still the same one before `terminal.paste`.
- **Enter in a text area** adds its line break before `submit` arrives, so that break is taken back out.
- **The hover card** is a `Popup` pinned to a 1px trigger at the row's left edge, not a `HoverCard`: that one opens above or below its row, over the list you're moving through. The card shows `{clipboard}` as a name, since the clipboard can be private.
- **The rail** needs the panel's block to sit in a row. In a stack or a column the panel has no fold button and `promptline.toggle` does nothing.
- **`herdr-app check` passes with an empty list,** because the library loads after the first render. Look at the window too (`herdr-app shot`).
- **Not in WSL mode:** with "This computer" set to a WSL distribution, the library isn't found.
- It's read-only, so a paste from here doesn't add to a prompt's use count in Promptline.
- Built and tested on herdr-app 0.1.21.

### Optional: a button beside Files and Changes

Only if the person asks. The default layout's tab bar has no slot for one, so it takes personal copies that Herdr no longer updates: clone the layout (`layout.clone`) and `sheet-tabs` (`mod.clone`), point the layout's `tabs` block at the clone, and move the panel's block into the `panel-body` stack with the id `prompts`. In the clone, add `"prompts"` to `enabled`, to `iconWidths`, 88 to `panelWidths`, and a `panelButton("prompts", "Prompts", "mods/promptline/prompts.svg")` after Changes.

## Done when

- The panel lists the same prompts, packs and pins as Promptline.
- Clicking a prompt with no marks puts its text in the focused terminal and doesn't send it.
- Clicking one with `↵` pastes and sends it.
- A prompt with two fields pastes both values, in place.
- Renaming a prompt in Promptline renames it here within a few seconds.
- With Promptline's folder missing, the panel says so and says where to get Promptline.
