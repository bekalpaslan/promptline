# Promptline

Your [Promptline](https://promptline.cc) library in a panel beside your terminals in [Herdr](https://herdr.dev). Click a prompt and it's in the terminal you're working in.

![A Herdr window: Claude Code asking one question at a time after that prompt was clicked in the Promptline panel on the right](preview.png)

The *Prompts* button in the top bar is an optional extra; [`RECIPE.md`](RECIPE.md) says how to add it.

It's the same library Promptline opens on its hotkey, so there's nothing to set up twice: your packs, groups and pins are already there, and an edit in Promptline shows up here by itself.

## Before you install

- Windows only, and Promptline has to be installed. It's free and open source: `winget install AlpaslanBek.Promptline`, or [download it](https://promptline.cc).
- The panel reads two of Promptline's files, the library and its settings, and never writes to them. It makes no network calls.
- A prompt you click replaces what's on your clipboard.

## Install

Tell the agent you run in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/bekalpaslan/promptline/tree/master/integrations/herdr
```

By hand:

1. If you use one of Herdr's own layouts, make a copy of it first. Herdr adds new panels only to a layout of your own:

   ```sh
   herdr-app do layout.clone '{"name":"main"}'
   ```

2. Copy [`mods/promptline`](mods/promptline) into `~/.config/herdr-app/mods/`. The panel appears on the right.
3. Check that it loads: `herdr-app check ~/.config/herdr-app/mods/promptline`
4. For the search key, add the line in [`keys.json`](keys.json) to your `~/.config/herdr-app/keys.json`.

To update, copy the folder again. To remove it, delete the folder and the panel's block in your layout.

## Use

| Do this | To |
|---|---|
| Click a prompt | Paste it into the focused terminal |
| Rest the pointer on one | Read it before you paste |
| Press `Ctrl+Shift+I` | Search titles, tags and text |
| Click a pack or group name | Fold it |
| Click the icon at the top | Fold the panel to a thin rail |

Two marks at a prompt's right edge:

- **`{2}`** asks for two values first, in a short form with a preview of what will be pasted.
- **`↵`** is set to *Auto paste* in Promptline: it's sent as soon as it's pasted, so check which terminal is focused.

`{clipboard}`, `{date}` and `{time}` are filled in when you click. Copy a sentence, click *I didn't understand*, and the prompt quotes it.

## If the panel is empty

- **It says there's no Promptline library:** install Promptline and start it once.
- **"This computer" is a WSL distribution in Herdr:** the panel can't find the library there.

[`RECIPE.md`](RECIPE.md) has every detail, for an agent that builds or changes the panel. Something wrong? [Open an issue](https://github.com/bekalpaslan/promptline/issues).

MIT, see [`LICENSE`](LICENSE).
