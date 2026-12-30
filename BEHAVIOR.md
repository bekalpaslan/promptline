# How Promptline behaves

A reference for anyone working on the code: what each surface does, and *why*
the non-obvious parts are the way they are. The README describes the app for
people using it; this describes it for people changing it.

Nothing here is a specification to conform to — it documents decisions already
made. Where a decision has a trap behind it, the trap is written down.

## Shape

Two webview windows and a tray icon, over one Rust core.

| Surface | Entry | Role |
|---|---|---|
| **Popup** | `popup.html` → `src/popup/` | The daily surface. Summoned by hotkey at the cursor, gone in a keystroke. |
| **Manager** | `index.html` → `src/manager/` | Editing, organising, settings. Opened by left-clicking the tray; built when first opened and let go five minutes after it is closed (*Launching and quitting*). |
| **Tray** | `lib.rs` | Left-click opens the manager; the menu opens it, quits, and offers *Update to X.Y.Z* when a newer release is waiting. Reuses `default_window_icon()`, so it needs no asset of its own. |

Both windows are one Vite build sharing `src/index.css`, `src/lib/`, and
`ui/core.js`. They are separate OS windows with separate JS contexts — they
share nothing at runtime except the files on disk and Tauri events.

`ui/core.js` is deliberately a plain UMD module rather than TypeScript: it holds
the pure logic (tokenizing, fuzzy scoring, pack parsing) and is covered by
`tests/core.test.js` running under bare `node --test`, with no build step in the
way. `src/lib/core.ts` bridges it into React.

**The sidebar never leaves the manager.** It is the library as a tree,
and whatever is selected in it fills the pane beside it: a prompt opens in
the editor, and a pack or group title shows its **overview** — the prompts
it holds as preview cards (a pack's ungrouped prompts, then each group under
a heading that opens that group), with the clipboard substituted as in every
preview. Clicking a title selects it the way clicking a row selects a
prompt, and opens it in the tree if it was folded, so the sidebar never
hides the rows the pane is showing; the chevron folds without selecting
(← and → from the keyboard, Collapse all from Display), and a double-click
renames. Until 0.2.19 the click folded and unfolded as well, like a folder
in a file tree, which took a pack's rows out of the sidebar on the most
common click in the window and cost a re-expand before the next prompt.
A search holds every fold open, so there the click only selects. An empty
library says so under New ("No packs yet. New makes one."), and an empty
pack's overview puts its one action, New prompt, beside the words rather
than at the heading's far right. The overview has no folds of its own and no mode to leave: a card
click opens that prompt, and the copy button in its corner (or Ctrl+C on a
focused card) copies it without opening it: the clipboard and saved config
values in, {date} and {time} expanded, as the popup's copy would, and
fill-in fields left as typed, which the toast counts ("fill in 2 fields
where you paste it") since the manager has no form to ask for them (core's
`expandForCopy`). The clipboard is read at the click, so copying the same
card twice never wraps the first copy. The editor's Prompt panel has the
same Copy at the right of its heading, copying what is in the field now,
unsaved edits included (`src/manager/copy.ts`, one copy for both). In the
sidebar's One list display there are no pack titles to select, so the
overview is of every prompt ("All prompts", in the list's order, each card
naming its pack and group, following the filter). A card carries a soft
shadow out from its edge (`shadow-card`), so the cards float a little
off the pane rather than sit flat on it (2026-10-10): the one surface
shadowed at rest. Switching to One list
turns an open overview into it, Escape reaches it from a prompt or from an
empty pane, and switching back to Packs returns the pane to the editor,
since that overview belongs to no pack. The editor's crumbs (pack, group)
open those overviews, and Escape goes up one level — from a prompt to its group (or
pack), from a group to its pack. This replaced a full-window library view
that hid the sidebar to draw the same tree a second time. The tree itself
(`packTree`) and the row order (`sortPrompts`) come from `ui/core.js`, one
shape for the sidebar and the overview so the two can't disagree. The
three-dot, right-click and Menu-key actions on packs, groups and prompts
are one hook too (`useLibraryMenus` in `menus.tsx`), with the inline
rename and the delete-group dialog it drives, so both surfaces offer the
same menu; only "Move up/down" is sidebar-only, since the overview's grid
has no row order to move within. Packs and groups move from that menu (and
Alt+Up/Down) only: a header is no drag handle, since a press on it
selects it. A prompt row lifts on press-and-hold and moves: a ghost of its
title travels with the pointer, and the tree shows where the release will
put it (2026-12-30). A slot the row's height, ringed in Focus with the
title dimmed in it, stands in the pack or group under the pointer (a
header, or any row under it; a row inside a group means the group), whose
header takes the hover fill, and the other rows slide to make room
(`row-slide.ts`, 160 ms, none with reduced motion). **The slot is the
truth, not the pointer**: while the list sorts itself (Most used, A–Z) it
opens at the prompt's sorted place (`C.landingIndex`), and only under
Custom, where the order is the user's, does it follow the pointer between
the rows, the prompt's own pack included, and save that place. So a drop
never switches the sort, which is what the user turned down in the drag
that arranged (through 0.2.22; 2026-10-10 to 2026-12-30 only the target's
header lit up and nothing moved). With no target (a locked pack, outside
the list, its own pack or group while the list sorts itself) the slot is
back where the row came from. A folded pack or group shows the slot under
its header and stays folded. The slot holds until the write lands, so the
row doesn't jump home in between. Ordering without the mouse stays on
Alt+Up/Down and the menu's Move up/down, which switch to Custom through
`C.placePrompt`. In one list there is nothing to drop on, so rows don't
lift there. A lifted row is put back where it was, with nothing written,
when the gesture breaks off rather than ends (Escape, the browser taking
the pointer, the window losing focus mid-drag): the release that came
after an Alt+Tab used to drop the row wherever the pointer had last been.
An
overview follows a rename of its pack
or group; one whose group is gone shows the pack. The folds and the
inline-rename state are the manager's as well (`folds.ts`, `renaming` on
the API), not the sidebar's: a rename from either surface carries the
folds keyed by the old name, a prompt created anywhere unfolds the pack
and group it lands in, and a New → Pack begun on any surface opens the
new pack's name for typing in the overview it selects. Each surface used
to hold its own copy of that state, so a rename from the overview left a
fold behind under the old name and a group created there stayed hidden
under a folded pack.

**The sidebar is one tree to the keyboard.** The list is a `tree` and every
row a `treeitem` carrying its level, its fold state and whether it is
selected; one row is the tab stop (the last one focused, else the open
prompt, the shown pack or group, or the first row), and Up/Down and
Home/End move between rows, Right unfolds a pack or group or steps to its
first child, Left folds or steps out to the parent, Enter or Space is the
click (with Ctrl and Shift for the selection; on a pack or group it shows
its overview and opens it in the tree), Alt+Up/Down moves a prompt, a pack or a group, and the Menu key or Shift+F10 opens the row's menu at it. While a search
holds every fold open, Left and Right only move. The row the keyboard is
on carries the hover grey and a 1 px hairline inside its edge in the
input-edge ink (`TREE_FOCUS`), no ring and no hue: the 2 px Focus glow
sat around it over the bar that then marked the cursor, and the user
had it go (2026-10-10); the hairline came 2026-10-16, when the critique
found a pointer resting on the tree drawing a second cursor in the same
grey. The open prompt's row, the shown pack's or group's header and
every row in a multi-select carry the Band grey (`TREE_SELECTED`), a
step heavier than the hover grey in both modes and no hue, so a glance
back from the pane finds the prompt it shows (the selection went
unmarked from 2026-10-10, when the Focus bar at rest read as a glow, to
2026-10-16, when the critique found the cursor lost at every Tab to the
pane and back; on a selected row the keyboard's hairline alone says
the cursor is here). The chevron and the three
dots are hidden from assistive tech, since those keys reach the same
actions, and a click on either keeps focus on the row. The rows used to be
`role=button` tab stops with real buttons nested inside: about a hundred
Tab presses to cross a library, no arrow keys, and a computed name that
read the chevron and the dots out along with the title.

Every field that commits on Enter (a rename, a new tag or field name, a
pack or group name typed into a menu) ignores the Enter that ends an IME
composition, which chooses the candidate (`commitKey` in `field.tsx`);
it used to commit half a Japanese or Chinese word.

**The tree tells its levels apart without colour.** A pack is a bold row
behind its fold chevron, a group a medium row, both in the body ink; a
prompt a medium row in the secondary grey (13/500, the one row-title
weight the popup's rows and the overview's cards use too; the sidebar's
400 and the cards' 600 had the same title in two weights, and the cards'
12 px body is the 13/20 body size since 2026-10-10; the rows wore the
body ink and the groups the grey until 2026-10-22, when the user, seeing
a group grown to the headers' size yet dimmer than its own rows, had the
inks swapped: the headers are the bright lines, the prompts the quiet
run under them, and the counts and the popup's first lines share the
rows' grey); a pack's and a
group's name are one step larger than a row's title (14 px, Tailwind's
`sm`, on the same 20 px line as the 13 px body, so no row changes height;
the user found the names lost among the rows at the body size, where
weight and ink alone had told the levels apart from 2026-10-10 to
2026-10-22) and the count beside a name keeps its own 12 px; a pack header is
28 px and a group header 24, a row's height, so the pack keeps the
taller row and a group is a quieter line among its rows (both were 28
until 2026-10-16, one silhouette told apart by ink alone); each level steps
17 px further in on the text (below), headers and rows
carry no side padding so every count ends flush on the rows' right
edge, and counts sit there in mono. A prompt row is 24 px, the row the popup draws in Compact
density (`treeRowClass`): the sidebar's rows were 28 px until 2026-10-10,
when the user, liking the popup's compact tree, asked for the sidebar to
match it (a title-only row is the compact row; the popup's two-line
Comfortable row is the same row with its excerpt line under the title,
42 px since 2026-12-30 (2 px between its lines, so a slot key and the pill
under it don't touch), with the same 2 px above the title: it had 4, and its titles sat
lower than the sidebar's, until 2026-10-10). A row's or header's box
spans the pack's width, so the hover grey, the drop highlight and the
right-edge column stay edge to edge; what steps is the text. A pack's
chevron stands on the box's edge, the edge the search box and New share
above the tree: its 16 px glyph sits at the start of a 20 px slot
(`TREE_GLYPH`) pulled 3 px out past the edge, the open chevron's own
margin inside its box, and its name starts where the slot ends, at 17;
the pack's own rows and its groups' chevrons stand on the pack's name
column, 17 px in; a group's name and its rows 17 px further, at 34
(`--tree-indent`, set by the run of children, `TreeChildren`; in rem, so
the UI scale carries it). Until 2026-11-30 the slot was 24 px with the
chevron centred in it, so the ink stood 7 px in and names stepped 24;
the user had the chevrons moved onto the edge, because the band between
the edge and the chevrons read as the tree being indented against the
controls above it, and a chevron now touches the edge of its row's
rounded fill. The slot and the flush edge came on 2026-10-22, when the user set
the tree against the dicehub UI kit's and took its 24 px step and its
rows with no side padding (4 px for a day first; from 2026-10-16 the
step was a 20 px column, the chevron and its gap, at 8 px side padding,
which put the chevron on the popup's search-icon column), kept the
28 px pack header, the counts and the rounded 24 px fill, and declined
its guide lines, its per-row delete icon and its inline badges. So a group's rows sit under the group's name and the pack's own
under the pack's, and a title says its level by where it stands even
after the header above has scrolled off. A row outside any run (the
sidebar's list sorted by uses or title, which has no headers) starts at
the edge. The step is on the text, not the box, on purpose: for
a while on 2026-10-10 the row boxes stood 8 px in under the chevrons,
and the user had the rows fill the width. From 2026-10-10 to 2026-10-16
every title stood on the chevron column and the levels differed by
weight and ink alone, on the thought that the header above says what the
rows belong to; the critique of 2026-10-16 found a group's prompts and
the pack's own one edge, indistinguishable once the group's header had
scrolled off, and the user chose the full step over indenting a group's
rows alone. Before 2026-10-10 the titles stood on the name column with
the rows hanging from a guide line under the group's chevron, 21 px
further in, and the sidebar's grip, then at the row's left, pushed its
titles past the names, which is why that layout went; the grip sits at
the row's right now. Packs sit 2 px apart (`TreeSection`) and a group
header 2 px off whatever is above it (`TreeGroup`), the rows' own gap:
the rhythm is 2 / 2 / 2 for pack / group / row, one flat run that the
17 px step alone divides (24 px from 2026-10-22 to 2026-11-30), as in the dicehub kit's tree (2026-10-22, the
user's choice over the 16 / 8 / 2 of 2026-10-16, when packs sat 16 px
apart to read as blocks among rows that tight and a group had 8 px of
air so a pack's loose rows, its header and its rows were not one run).
An open pack draws nothing of its own: its header is a row like any
other, its rows and groups sit 2 px under it on the list's ground, and
a folded pack is the header alone (a pack faded by the filter is
folded). From 2026-10-10 to 2026-10-16 an open pack was the expandable
panel (`components/panel.tsx`, below): the header on the panel's head
ground as its title line, the rows and groups on the lighter body ground
under it inside the 1 px edge, the way the Prompt field sits under its
title. The user had asked for that frame and, seeing it in the sidebar
for a week, found the card look wrong there and had it go; the trees
being one, it went from the popup too. The frame had pulled out by its
own border, so the scrollers held a pixel of padding for it; that pixel
went with it. In both windows, since the trees are one. A pinned prompt carries a quiet pin at the
right of its row in the sidebar, after the hover grip, and at the right
of its card's title in the overview (`PinMark`: the muted ink, small, no
colour); the popup's rows carry nothing, since its Pinned section says
it. Through 2026-10-10 the mark was a 1.5 px Warn bar at the row's left
edge in both trees and on the card, the selection bar's shape in the
pin's colour, with a legend at the sidebar's foot naming it (and the
open prompt's Focus bar, "viewed", while that lasted); the user found the
bars a glow and asked for a colourless pin, and the legend went with
them. Before that the sidebar drew a pin before a pinned title and the
popup's rows had a glyph column; both trees start a row with its title. The look is
written once, in `components/tree.tsx`, and
the popup's list draws the same tree with it: since 2026-10-10 the two
are one tree on two windows, so a change to a level's look lands in both
(the sidebar keeps its `treeitem`s and the popup its hidden buttons; what
a header *is* stays each window's own). Group names show as typed: uppercase
is for the app's own section labels, never for names the user wrote. The
accent hue marks state (the popup's keyboard selection once an arrow key
has moved it, focus, a search hit), not structure, per the design system's "ink first, hue second"; so the
`heading` tokens are ink colours. In the overview a group is a heading over
a hairline, not a panel.

**The highlight runs the panel's whole width, with square ends**, in both
windows (`INDENT` in `components/tree.tsx`, the user's call on 2026-12-30): selected, hovered or
under a drag, a row is a band from one edge of the panel to the other. Inset and rounded, it read as a
bordered box and the count touched the end of the fill. The panel's 8 px
inset is the row's own padding, so chevrons, names, counts and pins stand
on the search box's edges as before. In the popup the list breaks out of the
shell's side padding to the window's edges. Both lists draw their own
scrollbar (`components/list-scrollbar.tsx`) over the rows, in that right
inset: a native one takes its 8 px out of the rows, so the band stopped at
an empty strip. It shows whenever there is something to scroll, as every
scrollbar in the app does since that day (they were invisible until
hovered), only its thumb takes the pointer, and slot keys stay on the
search box's edge whether or not the list scrolls. The popup's counts end
6 px in from that edge, where the text in the key caps and pills above and
below them ends; the sidebar has neither, so its counts end on the edge.

**The one colour a tree may carry is a pack's own**, and it is the user's
choice, not the app's: a pack given a colour (*Packs and their files*)
shows an 8 px dot (`PackSwatch`, `components/tree.tsx`) at the right of
its header, before the lock and the count, in both windows. At the right,
with the header's other marks, rather than before the name: the name
column is the rule above (24 px a level), and a dot before the name would
push a coloured pack's name 12 px off its rows'. A pack without one
draws nothing, so the levels still tell themselves apart by size, weight,
ink and step alone, and a library that never chose a colour is the tree
described above.

**The expandable panel.** One look wherever the app folds a thing open
to something other than a run of rows (`components/panel.tsx`): the
editor's Prompt panel (its title line over the field), Settings' pack
cards (the name over the file and actions) and the popup's clipboard
line (the line over the clipboard's two ends). The look is three tokens
in `design/tokens.json` and the palettes' files (the user asked for it
to be named once, 2026-10-10): `panel-head`, the ground the name sits
on; `panel-body`, the lighter ground under it that holds what the thing
is made of; `panel-edge`, the 1 px line around (a hairline in Indigo;
none in Instrument since 2026-10-10, when the user had every panel's
line go, there the head ground on the sunk pane is the edge, and the
overview's cards, which take the same edge, keep their shadow). The
trees' open packs drew it too, 2026-10-10 to 2026-10-16 (above).

**The editor is the prompt and little else.** The bar above the pane
carries its crumb line (`EditorCrumbs`), which says where
the prompt sits (pack › group at the left, each crumb opening that
overview, the chevron after them opening the same Move-to menu a row's
right-click does, with the prompt's own place checked) and, in one group
at the right, holds its use count as "Used 7×" (a bare "7×", the
overview cards' form, said nothing on its own there; the user asked for
the word, 2026-10-16), a Pin toggle and a ⋯ menu. The Pin
button is pressed, in the pin's Warn, while the prompt is pinned, and
runs the same rule as the row menu's Pin item (`togglePin`: the slot
limit, the toasts); until 2026-10-10 the line showed "pinned" as a word
beside the crumbs, which said the state without offering the switch, and
the whole line was 12 px, a caption's size, against the pane's 13. The
⋯ opens the prompt's own menu, the one its row's right-click opens (Pin,
Move to, Add tag, Export, Delete), less Move up and down, which only the
sidebar has rows for. Under it the title
alone, at the heading size nothing else in the pane uses, then the text,
the tags, and the placeholders the text holds. Placement is the store's,
never a field of the autosave: the pack select and the free-text group
field went in 0.2.19, since a move written through the 600 ms debounce
could undo a move made from a menu meanwhile, and two controls for one
thing broke the one-indicator rule beside the selected row. Placeholders
are only what the text holds, each a chip of its kind with an inline ×
that takes the token out of the text (`removeParamToken`), plus one
"insert…" chip whose menu takes a typed name (`{{name}}` in braces for a
config parameter) and offers the built-ins and the library's field names
the text lacks; the three cards of "Advanced options" offered every name
in the library to a prompt that used one. The card has the menu's two
groups, under its kind of heading: *System*, the built-ins, there when the
text holds one; and *Custom*, always there: the fields, the insert chip,
and under them the config parameters with their values. A new prompt holds
none, so its groups also lay out what could go in, as + chips: every
built-in, and the names its pack's other prompts use (most used first, six
at most, `usedPlaceholders`). A name turns into the text's own chip once it
is in. The offers stay while the prompt is being written and are gone the
next time it opens. A token goes in at the caret, or at the end
until the text has had one (the field reports a caret at 0 before anyone
puts it there), with a space between it and a token beside it
(`C.insertToken`). It is typed into the field rather than set over it, so
Ctrl+Z takes it back out along with what was written before, and × likewise;
both leave focus in the text. Tags are the prompt's own as chips with an ×, and a box
that completes every other tag as it is typed.

**The editor autosaves, and says so in one place.** Every edit lands
through a 600 ms debounce (`update_snippet`, only the fields the editor
owns), and a caption at the tail of the title reads "Saving…" from the first
keystroke until the write lands, then "Saved" for two seconds. It is the
only feedback a successful save gets — a toast per save would fire on
every pause in typing — and a screen reader hears "Saved" once per landing
through a `role=status` region beside it, never the "Saving…". A failed
save is toasted by `updateSnippet`, so the caption only clears.

**The sidebar's width is the user's.** Its right edge is a handle (a
`separator`): drag it, or focus it and press ← / → (Shift for four times
the step, Home and End for the bounds); a double-click goes back to the
default, `clamp(13rem, 28%, 20rem)`. The width is kept in localStorage
(`sidebarWidth`, px) like the other view choices, written on release
rather than on every move, and clamped by `sidebarWidth` in core on every
render: never under the CSS floor of 13rem, never over 32rem or what
leaves the pane 18rem. The clamp is against the window as it is now, so
a wide sidebar dragged out in a maximised window gives the pane its room
back when the window shrinks, without forgetting the width it was given.

**The sidebar's filter is always there, and apart from the display.** The
field under the title takes the popup's syntax (`#tag`, `@pack`, `>group`,
then free-text words anywhere in the prompt: `matchesQuery` in core), with
Ctrl+F from anywhere in the manager and Escape clearing it. The
placeholder spells the grammar while the sidebar has room for it and
says "Filter" below 16rem (the window's minimum width, a large UI
scale), where it used to clip mid-word; the grammar stays in the tooltip.
Ctrl+N outside a field starts a draft where the pane is looking (the
shown pack or group, else the pack the last prompt went to), the popup's
Ctrl+N being the same key; New's menu stays the way to choose a place.
The filter is the manager's, not the sidebar's: while a query is set the
overview shows only its hits and says "2 of 12 match the filter" (a
group with no hits is left out), so the two views never disagree in one
frame, which they did until 0.2.19. An overview's headings
say what they count, "16 prompts" ("All prompts" keeps the number, its
title being the word), at 14 px beside the 18 px title and 12 beside a
group's 14; the tree keeps its bare numbers. The overview's title is set at the
heading size the editor's title uses, 18px at 600 (it was 20 at 700, the
largest text in a window capped at 18), with no "Pack" or "Group" label
above it, and one New prompt per overview: the pack's at its heading,
and a group's only when the group is what is shown; a group heading's ⋯
still offers New prompt in it.
Its filter
terms read as chips: the field is a plain input with transparent text over
a mirror that draws the same text, the terms on a ground and a hairline
(both drawn without padding, so the mirror lays out exactly like the input
and the caret stays where it belongs). While it holds text the tree opens
to its hits, a pack counts "hits / all", a pack without hits stays listed
but faded (so the tree keeps its shape), matched words are marked in
titles, and a line under the field counts them. A search
begun while a pack or group is shown stays inside it (a chip in the field;
its × or "N more elsewhere" widens it) and clearing the search drops the
scope. How the list is shown lives in the Display menu beside the field:
Packs or One list (each row then says where it lives), the order, and
collapse or expand all; a dot on the button means it is off the defaults
(packs, most used). The filter narrows the list the sidebar already
ordered; it never ranks, unlike the popup.

## The paste pipeline

The one flow everything else exists to serve. Hotkey to pasted text:

1. **`show_popup`** records the foreground window in `AppState.prev_window`
   *before* showing anything — once the popup takes focus, the window the user
   came from is unrecoverable.
   The hotkey is answered by `on_hotkey` (`paste.rs`), which calls
   `show_popup` only while the popup is hidden. A press while it is already
   up never records the foreground window again — that would make the popup
   its own paste target, and Ctrl+V would land on a window that has just
   been hidden — and does one of two things instead. A **second tap** while
   the popup is in front hides it (`dismiss_popup`, the path Esc takes:
   Keep open ends, the size is persisted under the store lock, the lock is
   released, then the window hides), the way Raycast and Alfred put theirs
   away. A press while the popup is up but **not in front** (kept open
   beside the work, after a paste handed the focus to the target) brings
   it to the front, as every press did before the toggle: from the work the
   gesture means "give me the palette", from inside it "put it away".
   In front is `GetForegroundWindow() == the popup's HWND`, not tao's
   focus bookkeeping: the webview child holds the keyboard focus, and the
   foreground window is the top level either way.
   Keys **held down** must not hide what they just summoned. Two guards:
   `global-hotkey` registers with `MOD_NOREPEAT`, so Windows sends no
   repeat notification while the keys stay down; and the hide is taken
   only once the plugin has reported the key *released* since the summon
   (`ShortcutState::Released`, which `global-hotkey` derives by polling
   `GetAsyncKeyState` every 50 ms on a thread of its own; `lib.rs` routes it
   to `note_hotkey_released`, an atomic that `show_popup` clears on every
   real summon). A press with no release before it is a repeat and only
   re-focuses. The release was chosen over a time window because autorepeat
   has no upper bound (a key held for a second repeats for a second) while
   a window short enough not to swallow a real double tap lets a long hold
   through; a release the poll missed costs one extra tap, nothing worse.
   A summon while the **manager** is the foreground window records no
   target at all (`paste_target` answers 0 for any of our own HWNDs): the
   user is editing prompt X, presses the hotkey to look at Y and hits
   Enter, and Y's text used to land in X's textarea, where autosave kept
   it. With no target, `paste_snippet` copies instead (below).
2. The popup is positioned at the cursor, then clamped to the *work area* of
   the monitor under the cursor — not its full bounds — so it can't open half
   off-screen or under the taskbar (`clamp_to_area`). The size it is
   clamped with is scaled to that monitor's DPI first: a hidden window
   keeps the DPI of wherever it last was and Windows rescales it on the
   move, so clamping with the old size on a 100% → 150% move left a third
   of the popup off-screen.
3. The user picks a prompt. If it needs runtime `{field}` values, the popup
   switches to form mode first, with every field empty. Nothing typed is
   kept: up to 0.2.9 the form pre-filled each field with its last value
   (`fieldValues`, marked "last used"), and a library written by those
   builds drops that key on its next save. Each field grows with its text,
   wrapped lines included, from one line to three, then scrolls; the fields and preview scroll together while the button stays
   in reach. An empty field is allowed and never silent, but quiet: its
   placeholder says it pastes nothing, the preview keeps its chip, and the
   button counts the empties. It used to be outlined in red, which shouted
   at every field of a form the user had only just opened. Enter in a field
   goes to the next field that is still empty and sends only when none is
   left ahead (`nextEmptyField`), and the hint bar says which: `↵ next
   field`, then `↵ paste`. Every field's Enter used to send, so the reflex
   Enter after the first value pasted "it broke between v0.2.18 and ." into
   the terminal. The step is forward only: a blank behind the caret was
   passed on purpose, and Enter from the last field sends with the blanks
   the button counted. Ctrl+Enter copies at once from any field, since it
   is asked for by name; Shift+Enter is still a newline. The field Enter
   moves to is scrolled in whole, with its label and its focus ring: at
   320×280 and a larger UI scale the scroller holds one field, and the
   next one arrived cut by the button. A form opened to copy (Ctrl+Enter
   or Ctrl+click on the row) reads `↵ copy` once, not `↵ paste · Ctrl ↵
   copy`.
4. **`paste_snippet`** reads the current clipboard, expands `{clipboard}`
   from it, writes the result to the clipboard, and only then hides the popup
   and bumps `uses`. The clipboard write comes first because it is the step
   that can fail (another program holding the clipboard open), and an error
   has to return to a window that is still on screen: the popup shows it in
   its feedback strip and nothing else happens. Copy-only (Ctrl+Enter) leaves
   the popup up for a moment to say `Copied "<title>" to clipboard` (named,
   so a copy can't be taken for another row's); the popup hides
   itself afterwards, and takes no pick in that moment (an Enter in those
   600 ms pasted what Ctrl+Enter had only copied). The command answers with a tag, `"pasted"` when the
   paste thread was spawned and `"copied"` when it fell back to copy-only
   (`paste_mode`): when the manager was the foreground window at summon
   time there is nothing sane to paste into (Enter would land the prompt in
   whatever editor field had focus), so Rust copies only and leaves the
   popup up, and the popup says `Copied "<title>" to clipboard — the
   manager was in front` and hides itself the way Ctrl+Enter does. That self-hide is a
   600 ms timer the next summon cancels: a hotkey press inside the pause
   used to have the freshly shown popup hidden under the user. One pick at
   a time: the popup ignores a second Enter while a paste is in flight (the
   row stays tinted until the popup is hidden or the paste fails), because
   a fast double Enter used to run the command twice, two Ctrl+V and
   `uses` +2. The `uses` bump is best effort in both halves, the
   read as much as the write: the popup is already hidden by then, so an
   error would reach nobody, and a library a sync client or scanner is
   holding for a moment must not turn into a paste that never happens with
   the prompt sitting on the clipboard.

   **A private clipboard stays private in the prompt** (since 2026-11-08).
   A password manager copies a secret with registered formats beside the
   text: `CanIncludeInClipboardHistory` and `CanUploadToCloudClipboard`
   holding 0, and sometimes `ExcludeClipboardContentFromMonitorProcessing`,
   so Win+V history and the cloud clipboard skip it. The prompt is new
   clipboard content, and it used to be written plainly, so a secret pasted
   through `{clipboard}` landed in the history and, with sync on, in the
   cloud (confirmed on 2026-11-08: the marks are on the secret and gone
   from the plain rewrite). Now, when the prompt uses `{clipboard}`,
   `paste_snippet` reads the marks beside the text it expands
   (`platform::clipboard_marks`, with Windows' clipboard change count taken
   before and after, so both describe the same copy; a change in between
   counts as marked), and if any is there it writes the prompt with history
   and cloud excluded, plus the monitoring mark when the source had it, in
   the same open of the clipboard as the text (`marks_to_write`,
   `set_text_marked`). It mirrors the source rather than excluding every
   prompt: an ordinary prompt stays in Win+V history to reuse, and a prompt
   without the token is written plainly whatever the clipboard holds. The
   manager's Copy expands `{clipboard}` in the webview, so
   `set_clipboard_text` can't see the token; it marks what it writes when
   the clipboard it replaces is marked and the new text contains that
   clipboard's text (`marks_carried_into`). An unmarked clipboard, nearly
   every one, costs three format lookups and never opens it.
5. A detached thread waits 80 ms, asks whether the remembered window will
   take input (`platform::input_block`, below), calls `SetForegroundWindow`
   on it, waits another 80 ms, and sends Ctrl+V via `SendInput`. Both
   results are checked: a refused `SetForegroundWindow` (a foreground lock
   held by another process) sends no Ctrl+V at
   all, since it would land in whichever window is in front; that, or a
   `SendInput` that inserted fewer events than asked, brings the popup
   back where it was (`report_paste_failed`: shown and focused, without
   re-recording `prev_window`) and emits `paste-failed` to it with
   `{ "message": "Couldn't paste into that window. The prompt is on your
   clipboard: press Ctrl+V there to paste it yourself." }` (what failed,
   then the recovery, with the key named; the one-sentence version lost
   its second half to truncation at the default width); the popup shows it
   in its feedback strip as an error that stays until Esc or the next
   summon, and the prompt is still on the clipboard to paste by hand. It
   used to fail with nothing said. While that message is up the popup
   re-reads the clipboard, so the line under the search box says "Last
   pasted prompt" (it kept showing what had been copied before, beside a
   message saying the prompt is on the clipboard), and Enter only clears
   the message, like Esc: the hint bar reads `Ctrl V in the target · ↵ Esc
   dismiss`. Enter used to send the row again, into the window that had
   just refused it, and a `{clipboard}` row would have wrapped the prompt
   in itself. The Enter after that picks as usual. The guard is in
   `pick`, the one function every way of picking goes through, so a slot
   key, a click, the action panel and the card's Copy button obey it too:
   it was on Enter alone, and each of the others re-sent the row.

   **A window above our integrity level is asked about first.** UIPI drops
   input aimed at an elevated window, and `SendInput` returns success, so
   nothing after the Ctrl+V can tell; the popup used to vanish with nothing
   pasted, nothing said and nothing logged (seen in an administrator Windows
   Terminal, 2026-11-06). `input_block` compares the integrity level of the
   window's process with Promptline's own, so a Promptline run as
   administrator still pastes into administrator windows. A window above
   ours gets no keystrokes, and the same recovery with "That window runs as
   administrator." for its first sentence. A level we may not read counts as
   blocked with the general message, since that is most likely another
   account's administrator window and naming it would be a guess; a window
   at our own level that lands there costs one Ctrl+V by hand. A window or
   process that has gone counts as open. The check runs after the popup has
   hidden, so it flickers on the way back, as every failed paste does.

   **The Ctrl+V carries no scan code, and Git Bash depends on it.** The
   events (`ctrl_v_inputs`) are virtual keys with `wScan` 0. mintty (Git
   Bash, wsltty) takes a Ctrl+V whose scan code is 0 as a paste, where a
   typed one reaches the program as ^V (wsltty#139), so the paste lands in
   Git Bash only because of that zero (checked by hand 2026-11-08, at the
   prompt and inside `claude`); a Windows test holds it. PuTTY, KiTTY and
   Emacs paste on Shift+Insert and very likely miss; that waits on a check
   with PuTTY installed, and there is no paste key per window class until
   someone asks.

The sleeps are load-bearing. Focus changes are asynchronous on Windows; sending
the keystroke immediately delivers it to whatever had focus a moment ago.

**The prompt stays on the clipboard afterwards.** Ctrl+V only lands if the
target window has a focused text field, and nothing here can know whether it
did. Restoring the previous clipboard — which is what this used to do — meant a
missed paste left the user with nothing at all: no paste, and the prompt gone.
Leaving it there makes a miss recoverable by pasting manually.

**A retry wraps the copy again, not the prompt.** Leaving the prompt there
used to cost the natural retry: a paste that missed, then the hotkey again,
expanded `{clipboard}` from the prompt itself and pasted it wrapped in
itself (and any two `{clipboard}` prompts in a row nested the same way).
`paste_snippet` now remembers what it wrote over, with Windows' clipboard
change count taken right after the write (`paste::LastWrite`); while the
clipboard still holds exactly that prompt at that count,
`effective_clipboard` answers with what the paste replaced, and with that
content's privacy marks, so a private copy stays private on the retry.
Anything written since, by any program, even the same text copied by hand,
moves the count and ends it, and the memory (which may hold a secret) is
dropped then; it is never saved. The popup's clipboard line
(`get_clipboard_text`) and the manager's Copy read the same answer, so all
three agree on what `{clipboard}` is. The popup used to say it instead: a
"Last pasted prompt" label and a Warn `paste, wraps last prompt` on the
Enter hint, which told the user about the wrap but still pasted it.

`send_ctrl_v` releases Shift, Alt and Ctrl before pressing Ctrl+V. The user may
still be physically holding the hotkey's modifiers, and a stray Shift turns the
paste into something else entirely.

**Search matches titles and tags fuzzily, bodies strictly, and a query's
words one by one.** `rankSnippets` ranks title matches above tag matches
above body matches, and the first two accept a subsequence (`rvw` finds
"Review"). The body tier does not: a four-letter query is a subsequence of
almost any paragraph, so that fallback matched nearly every prompt and
search stopped narrowing anything. A body has to contain the query
(`bodyScore`), or, for a multi-word query, start a word with each of its
words.

A query with a space in it is its words (`queryWords` in core, the one
definition of a word for every matcher, the sidebar's `matchesQuery`
included), and each word matches on its own, in any order: `cause root`,
`first root` and `rt frst` all find "Root cause first", and `debug review`
finds a prompt tagged with both. Until 2026-10-31 the query was one
subsequence with its space in it, so a title was found only by a prefix
typed in the title's own order and anything else fell through to the body
tier (review L5). All of a hit's words have to be in the one field: in the
title, else in the tag list, else each starting a word in the body. A word
in the title and the other in the body is no hit, because a row has one
place to say why it is listed (the underline in the title, or the body's
excerpt on its second line) and a hit spread over two fields has none. The
manager's filter does let words land in different fields, and in a pack
or group name: it only narrows a list that keeps its own order and shows
no reason, so it can afford to be wider. The two agree the one way that
matters: whatever the popup lists for a query of whole words, the sidebar
shows too (`tests/core.test.js`, the L5 cases).

How a multi-word hit ranks: as its worst word, the rule the body tier has
always had (its score is the furthest of its words), plus 500 when the
words are not met in the order typed. A word scores its position when
whole and 1000 plus the letters skipped when abbreviated, and titles and
tag lists are short, so that is one ladder: whole words in order, whole
words out of order, abbreviations in order, abbreviations out of order,
all under the next tier's 3000. The sum of the words' scores was the other
candidate, and was dropped because it lets two whole words late in a long
title fall behind one abbreviation and three abbreviated words climb into
the tag tier. Order is a secondary signal rather than a requirement
because people type the word they remember first, and a cheap lever
("type them in the title's order") is worth more than a miss. A query
typed whole and found whole still scores its position, as every query did
before, so a one-word query and a phrase rank exactly as they did, and the
Ctrl+1..5 slots on them have not moved.

**Delete asks, and the answer is Enter.** In the action panel, Delete (its
digit `5`, a click, or Enter on it) relabels to "Really delete?" and takes
the highlight and the keyboard focus with it, on the danger's soft fill
instead of the accent; the hint bar reads `↵ delete · Esc cancel` and the
status region says the question, since a screen reader does not re-read a
focused item whose label changed. Enter, `5` or a click then deletes. Esc
answers no and stays in the panel; arrowing or pointing at another item
withdraws the question, so it is never found still armed on the way back.
Until 2026-10-03 arming by digit left the highlight on Paste, so the Enter
that answered "Really delete?" pasted the prompt into the terminal, and the
item was keyed by its label, so arming it by Enter replaced the focused
button and focus fell to the body (critique popup P1).

**The popup has its own undo.** A delete from the action panel leaves
`Deleted "title"` in the feedback strip with an **Undo** button that
carries its keys as key caps, and puts the prompt back through
`add_snippet` with its old id, so nothing about it is lost. It is
popup-local on purpose: the manager may not be open, and a round trip
through it would depend on its state. The offer has no clock. It lasts the
session that deleted and survives one hide and summon, where the strip
shows it again; the summon after that starts clean, and a second delete
replaces it. It used to expire after eight seconds and on any summon, so
Esc, or a paste, inside that time made the delete permanent, against
"undoable, never lost". The bare "u" is honoured only in the session that
deleted and only while the search box is empty — every other key goes to
the search box, an unconditional "u" made a query like "unit tests"
impossible to type after a delete, and on the summon the offer survives
"u" is the first letter of whatever the user came back to type. Ctrl+Z
works whatever is typed. The button shows the keys that work right now:
`U` and `Ctrl Z`, `Ctrl Z` alone once something is typed or after a
summon, and none while the form, the create view or the action panel has
the keyboard (a click still undoes). The strip used to name both keys in a
sentence with nothing to click, and went on naming U after a query had
taken it. A restore whose write fails keeps the offer, so Ctrl+Z can try
again, unless another delete has taken its place; it used to be cleared
before the write, and a failed restore left the prompt nowhere.

**A result says why it is one.** A title match is underlined in the title.
A row the search found by its body shows, on its second line, the body
from just before the match with the matched words underlined
(`C.bodyExcerpt`, the same rule as `bodyScore`), in place of the prompt's
opening words; before, nothing on such a row said why it was in the list.
Under a `#tag` filter the row's one pill is the tag asked for, with the
others folded into `+N`: a row tagged *flow, debug* showed "flow +1" under
`#debug`. Ranking is unchanged. With no rows at all (no match, or an empty
library) the hint bar drops paste, copy, actions and preview, which have
nothing to act on, and offers `Ctrl N new prompt` when there is a clipboard
to save. The status region says "N prompts match" for any query, a `#tag`
as much as a word, and "1 prompt matches".

**The hint bar's breakpoints follow the UI scale.** Which hints the bar
shows is decided by container queries on the bar, in rem, so at 125% the
default window shows three hints on one line and a window widened to
520 px shows all five (the Keep open pin's gutter takes 38 px of the bar;
500 px did before it moved there, 2026-10-31). As viewport pixels they
kept showing five at 125%,
where the type is a quarter wider, and the bar wrapped at every width
(critique popup, 2026-10-03). At 125% in the 320 px minimum the warning
and the preview bars still take two lines. The clipboard's text on its
line sits plain, in mono, the line being a panel's head (on 2026-10-10
it was in a dashed well, and before that on Control grey; earlier still
on the built-in tint, which in Instrument is the
selection's own colour and sat right above the selected row); a row's tag
pill truncates at 7rem so a long tag no longer squeezes the first line;
the fill-in placeholder is full Ink 2 (at 70% it was 3:1); and with no
rows the status region says the list's own message, which a listbox, read
as options only, never voiced.

**The popup's list folds from the keyboard too.** Every pack and group
header is a stop in the ↑↓ order, above its rows, as in the sidebar's
tree; Pinned and Results are not, since they don't fold. On a header,
Enter folds or opens it, ← folds an open one, → opens a folded one and on
an open one steps onto its first row, and ← on a folded group steps out
and folds its pack (a pack whose prompts were all in groups had no row
whose ← folded it). Opening keeps the selection on the header: landing on
the first row threw it to the top of the list when a pack's groups were
all folded, since there was no row to land on. ← on a row folds its
group, or its pack on an ungrouped row, and moves the selection to that
header, so → undoes it at once. The bar reads `← ↵ fold` or `→ ↵ unfold`
with `↑ ↓ move` while a header is selected, a list with nothing open and
nothing pinned starts on its first header, and Ctrl+→ still unfolds every
pack and group at once. A selected header is announced as an option
("Everyday, folded, 12 prompts") in its place, since the header itself is
hidden from assistive tech. Through 0.2.20 the arrows moved over rows
only: a fold could be reopened from the keyboard only by Ctrl+→, which
opened everything, and with everything folded ↑↓ did nothing. Before
that, Ctrl+→ cleared pack folds only, and only while one was folded, so a
group folded with ← could only be reopened with the mouse.

**The clipboard has a line of its own under the search box.** Every
`{clipboard}` row pastes it, and the row shows only the word, so the line
says what the clipboard holds (one line, in mono with the *hidden text* badge, on the head of the clipboard's
panel; two lines or more open its body, below), that it is empty ("Clipboard is empty — prompts paste without
it": the fact in Warn while any prompt wraps the clipboard, and never
truncated; the consequence after it gives way at the 320 px minimum; those
rows carry the one tooltip and are described by the line for a
screen reader). After a paste the prompt stays on the clipboard, but the
line shows what the user copied before it, since that is what `{clipboard}`
takes until something else is copied (*A retry wraps the copy again*,
above); it used to name the prompt as "Last pasted prompt".
Before the line, an empty clipboard was a native tooltip on the row, and a
hole was found in the terminal.

**A row has one state, and a hole comes first.** Each row is one of five
(`C.rowIcon`, kept as `data-icon`), by what matters most before Enter:
`clipboard-empty` when the prompt wraps `{clipboard}`, the clipboard is
empty and no fill-in form will show the hole first; then the pin, except
under the Pinned heading; then the kind (a prompt that asks, one that
wraps the clipboard, a plain one). The state drives the row's tooltip, its
description for a screen reader, the hint bar and the action panel's
warnings. Through 0.2.22 it was also an icon at the row's left (a hollow
clipboard, a pin, a pencil, a filled clipboard, a page); since 2026-10-10
the rows start with their title, as the sidebar's do, and nothing is drawn
for the state: with an empty clipboard a dozen rows showed the hollow
icon at once, and the line and the hint already say it. The pin used to
win everywhere, so the pinned rows, the ones pasted most and by
`Ctrl+1..5` without a look at anything else, were the only rows that never
hollowed, and a pinned "Explain this error" pasted its hole into the
terminal unannounced (critique popup P1, 2026-10-03); the hole still comes
first in the state. A fill-in row keeps its kind: Enter opens its form,
whose preview shows "(clipboard is empty)" before anything is pasted.
"Empty" is one test for the line, the rows and the hint bar, and
whitespace alone counts: it pastes a hole as surely as nothing does, and
the line used to call it empty while the rows did not.

**An empty clipboard is said one way.** The line, the row's tooltip, the
hint bar and the action panel all say the prompt pastes *without* the
clipboard. The line and the tooltip used to say such rows "paste nothing",
which they don't: they paste the prompt with nothing where the clipboard
goes, and three wordings for one state read as three states (critique
popup, 2026-10-03). The Warn belongs to the one line and the one hint,
never to the rows. The `Ctrl N` key on the
line is drawn unavailable (half strength, `aria-disabled`) while there is
nothing to save; it still answers with "Copy something first" in the strip.

**Every hole Enter would send is said in Warn, on the Enter hint.** The
empty clipboard was the only one. A fill-in form whose Enter sends now
with fields still empty reads `↵ paste with 1 field empty` (the button's
words; `copy with…` in a form opened to copy), where it read a neutral `↵
paste` over a button that counted the hole. It still pastes at once, for
the reason below. (A third, `↵ paste, wraps last prompt`, went when a retry
stopped wrapping the prompt in itself.) A form opened to copy heads its preview "Will copy",
not "Will paste", and opening a form clears a passing remark such as "Copy
something first" from the strip (an Undo offer and an error stay). In
the narrowest bar there is (320 px at a 125% UI scale) a Warn hint stands
alone, without `Esc`, and the failed paste's bar keeps only `↵ Esc
dismiss`: with one more hint each of them wrapped to two lines, the empty
clipboard's included, and took a row from a window that has one.

**The hint bar says so too.** While the selected row would paste a hole,
`↵ paste` reads `↵ paste without clipboard` with the label in Warn: the bar
is where the eye checks what Enter does, and the icon alone is a quiet
signal. Enter still pastes at once; a second Enter to confirm would add a
step to the one gesture the popup exists for, and a prompt pasted without
its clipboard is sometimes what the user wants. The longer label takes the
room of the hints it displaces, so the bar stays one line: `Ctrl ↵ copy`
shows from 400 px, `Tab actions` and `→ preview` from 540 px, `← fold` not
at all. The action panel (Tab) replaces the bar's hints with its
own, so on such a row its first two items read "Paste without clipboard"
and "Copy without clipboard".

**The feedback strip wraps and errors are alerts.** The strip used to
truncate to one line with "— Esc to dismiss" appended, which at the default
width cut the failed paste's message to "…the prompt is on your clip…", the
half that says how to recover. It now wraps to two lines, the hint bar's
Esc reads *dismiss* while an error is up, and an error lands in a
`role="alert"` region (a confirmation stays a polite status): the popup
has just reappeared when a paste fails, and a polite announcement on a
window the user did not expect is easy to miss.

**Inserted text is isolated.** The clipboard and fill-in values in every
preview, and prompt titles, render in `<bdi>`, and bidi and control
characters in them are shown as ⟨RLO⟩, ⟨ESC⟩ (`revealControls`, applied by
`clipboardPreview`) rather than obeyed: a U+202E copied with a web page
used to reverse the preview's text after it, the *hidden text* badge and
the Copy button included, so the one warning built for that input read as
garbage. Tag characters and zero-width ones are counted by the badge and
left alone, since a flag emoji is made of tags.

**A fold moves the selection only out of the folded section.** ← folds
the selected row's group or pack, and the selection moves to its header
(above). A click on any other header, and Ctrl+→, leave the selection on the
row it was on: a click on "Everyday" used to carry the selection into
another pack, so the pointer changed what Enter pasted. ← closes a card
opened with →, and a second ← within 400 ms does nothing; it used to fold
the row's section, and folds are saved. While anything is folded the
status region adds the count. A line at the top of the list said it too
(`1 section folded · Ctrl → unfold`) until 2026-10-09, when the user took
it out: the folded headers show it, and the line was one more strip between
the clipboard and the prompts.

**One inset.** Every strip of the popup shares the search box's edges, and
its content starts 8 px in: the search icon, the clipboard icon, the
form's title and labels. The tree is the exception since 2026-10-22: its
rows carry no side padding (*The tree tells its levels apart without
colour*), so a pack's chevron stands on the edge itself and a row's
title 17 px in, on its header's name column (4 and 24 from 2026-10-22,
the chevron centred in its slot, until 2026-11-30; 8 and 28 from
2026-10-16, the chevron on the icon column, until the user took the
dicehub kit's flush rows). The hint bar is the other exception since 2026-10-10:
it runs edge to edge on the window, and its first key
starts on the strips' edge (*Keep open*, below). The list used to carry
2 px of side padding, so a row's fill was narrower than the box above it,
and the five strips began on five different lines (9, 8, 10, 6 and 4 px).
The search box's own padding is 8 px less its 1 px border (the manager's
filter box shares the class and moves with it). In the fill-in form and
the Ctrl+N view the boxes (fields, the preview, the button) run edge to
edge and the loose text (the title, labels, notes) starts 8 px in; fields
were inset 8 px, the preview 4 and the button 0. The list's scrollbar
stands in the rows' right inset, over them (*The tree tells its levels
apart without colour*), so it moves nothing. The form's scroller keeps its
scrollbar inside, where it shows only in a window too short for the form.

**The pointer never moves the selection.** Hover is the grey on the row
and, after a pause, the preview card; the keyboard selection moves on keys
or a click, and a click pastes the row it lands on. A right-click opens the
action panel for the row it lands on, and moves the selection there first,
as a click does but without pasting, so the panel, the hint bar and the
selected row name one prompt; the WebView's own menu never opens on a row.
Tab opens the panel for the selected row, and only that: with the pointer
resting on another row, Tab gave the actions of the first one, and "Edit in
manager" opened a prompt the user had not pointed at (2026-11-08). Tab with
a hover card up still means the selected row, not the card's, since the
hint bar's `Tab actions` speaks for the selected row. A hover card is the
pointer's: the hint bar keeps speaking for the selected row, and PgUp,
PgDn and ← act only on a card opened with →. Any open card used to switch
the bar to `↵ paste · ← back`, so with the pointer resting on one row (the
popup opens at the cursor) the card showed one prompt and Enter pasted
another. A hover card sits under its row (or above it), like the one →
opens; hung from the pointer it covered the lower half of the row it
describes. Its Copy button carries no key: `Ctrl ↵` copies the selected
row, and the card printed that key over another row's prompt. The action
panel words its two picks as the hint bar does ("Paste without clipboard",
"Copy without clipboard") while the row would paste a hole. A hover used to set the
selection too, so the pointer painted the selection tint (against
`DESIGN.md`'s Pointer Grey Rule) and a trackpad brush after summon changed
what Enter pasted. In the same spirit the search box's border takes the
focus colour only while the box has focus: it used to stay lit while a
query was set, a second lit thing beside the selected row, and the × already
says a query is set (`searchBoxClass`, both windows). Clearing a query
scrolls the browsing list back to the top: the offset a search left behind
outlived its results, and with the selection already at 0 the keep-in-view
effect had nothing to do, so the Pinned header sat under the fold.

**What a screen reader hears of a row** is the option's name, its title,
and a description: the `{N}` badge's "Asks for N values before pasting",
the clipboard line when the row would paste a hole, the card when it is
open. The first line, the pill and the slot key are `aria-hidden`: visible
text an option's name doesn't contain is read as a mismatch, and the
badge's words reach assistive tech through the description instead. The
clipboard line's key is named "New prompt from clipboard (Ctrl N)", its
visible text in its name for anyone who says what they see, and the
window's content is one `main` landmark.

**The list is a listbox of options and named groups, nothing else, to
assistive tech.** A pack's or group's header row (its fold button and
filter funnel) is `aria-hidden`: a listbox may hold only options and
groups of them, and the buttons inside it had Lighthouse report the tree
as malformed and a screen reader meet "Everyday 12" and "Filter by
@Everyday" as list content. The `group` around each pack and group carries
the name, the fold is reachable with ← and Ctrl+→ and the filter by typing
`@pack` or `>group`, and the buttons are `tabIndex` -1, so nothing hidden
is in the tab order (clicking one hands focus straight back to the search
box). A tree of `treeitem`s, like the sidebar, was the other way; it would
have made the headers keyboard rows, which they have never been here.

**The list's rhythm.** Rows sit 2 px apart (the rounded fill already
parts them) and packs 2 px apart too since 2026-10-22, the flat run of
the sidebar's tree (16 from 2026-10-10, when the sidebar took the
popup's compact row and the packs needed more air than a row's gap to
read as blocks, and 8 before). The rows were 6 and the packs 12 apart with
28 px headers before 0.2.21, a 50 px pitch for a 44 px row, which showed
seven prompts in the default window where eight fit at 44 and nine at
the 40 px row of 2026-10-10 (twelve in Compact). The list is the sidebar's tree (`components/tree.tsx`, see
*The tree tells its levels apart without colour* above): a pack's own
rows and its groups' chevron slots stand on its name column, a group's
rows on the group's name column, 17 px further (the Pinned and
Results rows stand where a pack's own do, under their pack-level
header, whose pin or search glyph sits in the slot a chevron would), a
group header has the rows' 2 px above it, and the headers are the
sidebar's, 28 px for a pack and 24 for a group. Through 0.2.22 the popup kept every title on
one edge with no indent and 24 px headers; the 2026-10-10 decision that
the two trees are one thing on two windows ended that, and the per-level
step came with the sidebar's on 2026-10-16.

**The selected row carries a bar once an arrow key has moved it, and
nothing else.** The keyboard's row, the selected pack or group header and
the action panel's highlighted item have a 1.5 px Focus bar at the left
edge (`SELECTED_BAR`) and no fill (2 px at first; a hair thinner once the
tint under it was gone), but only once ↓ or ↑ has moved the selection
since the summon (`navigated`): a popup that has just opened has its
first row selected for Enter and draws no bar on it, and the first arrow
key brings the bar out on the row or header it lands on. Before an arrow
key the action panel's highlighted item is the hover grey. The bar sat on
the selected row from the summon, and the sidebar's shown pack or group
and its open prompt and a context menu's focused item carried the same
bar, until 2026-10-10, when the user had the bar at rest go everywhere:
on the real screen it read as a glow. Until 2026-10-10 the bar sat over the
Selection tint: the tint alone, a dark blue-teal in dark mode, had read on
the real screen as a green row nobody had explained rather than as the
cursor, and once the bar said "cursor" the tint only said it again. The
pointer's grey never marks the keyboard's row.

**A clipboard of several lines shows its two ends.** The clipboard line
is the expandable panel (`components/panel.tsx`, since 2026-10-10, at
the user's ask; the packs folded open with it that week): its head is a 28 px line like a
pack header, the icon in the glyph column, then "Clipboard" (or "Last
pasted prompt", in Warn when the selected row would wrap it), a single
line's text in mono with the chevron that drops the whole clipboard
down, and `Ctrl N` at the right. When two or more lines hold text the
head shows the line count instead and the panel opens its body: the
first line holding text, then `⋯ 28 ⋯` (the lines between, when there
are any) and the last line holding text, in mono on the body ground,
with `Ctrl ↓` at its right (`Esc` while the clipboard is open). The whole
panel is the handle. The screen reader hears "Clipboard, 30 lines: first
line, 28 lines more, then: last line" from the head; the body is
decoration. Flattened onto one line, a trace showed about 24 characters
at the default width and 11 at the minimum, and never the line that says
what broke: a Python trace and a two-line "command, then error" copy both
put it last (critique popup, 2026-10-09); the two ends were a 40 px strip
in a dashed well (Control grey before) through 2026-10-10, and the panel
costs 24 px more, one row. A single line keeps the head alone
(`clipboardEnds` in core).

**A header never reads as a prompt.** The headers are the sidebar's: a
pack's name at 14/600 behind its chevron (Pinned's pin and Results'
magnifier stand in the chevron's place), a group's at 14/500 under it,
both in the body ink over rows in the secondary grey (13/500; the sizes
and inks of 2026-10-22, see *The tree tells its levels apart without
colour*), and the group's rows
where the pack's own are, their titles under the chevrons; no header or
row is filled at
rest, and a header under the pointer takes the rows' hover grey. An open
pack draws no frame, as in the sidebar (it did, 2026-10-10 to
2026-10-16; Pinned and Results are open packs). The pack
header sticks to the top of the list while its rows scroll, on the
shell's own ground, so the pack a
row belongs to stays named, and rows and group headers keep a 30 px scroll
margin (the 28 px header and its 2 px gap) so arrowing up never parks the
selection under it. Every count ends where the text in the rows' keys and
pills does, 6 px in from the edge those boxes share with the search box,
and the header's filter button waits
over the count (shown on hover) and takes a slot of its own only while
its filter is on; holding the slot put the counts 26 px in from the keys
and chips below them. Through 0.2.22 the popup parted its headers from
rows its own way, with every name on the title edge: first text alone
(through 0.2.20, when a group read as a prompt whose first line was
missing), then a band in its own colour under the pack and a hairline
after the group's name, with the weights pushed to 700 and 600 (2026-10-07
and 2026-10-09). On 2026-10-10 the two trees became one, drawn by
`components/tree.tsx` in both windows, and the sidebar's chevrons and
weights do that parting here too. `Ctrl` is printed once, on
the first slot's key; the rows under it show their digit alone in the same
column. Five `Ctrl` caps down the right edge were the loudest thing in the
list and said one thing five times (critique popup, 2026-10-03).

**A row is a title, a first line and one pill.** The title line carries
the slot key at its right edge (`Ctrl 1` on the first, the digit alone
after it), the row's own address, and the
second line is the prompt's first line with one tag pill, a +N for the
rest and the `{N}` badge. It carried up to three pills and the key, which
left the first line, the thing that tells two similar titles apart, about
fifteen characters at the default width; one pill keeps the hue that tells
a debug prompt from a review one at a glance. The pills are text, not
buttons: a row is a listbox option, which may hold no interactive
descendant, and every row's pills used to be in the tab order (a screen
reader met fifty-odd "Filter by #…" buttons inside the list). A click at a
pill still filters by it: the pill carries its tag as `data-tag` and the
row's click handler looks for it before taking the click as a pick.
The "New prompt from clipboard…" bar under the list is gone; its Ctrl+N
key sits at the right end of the clipboard line, since the clipboard is
its subject, and the list has the 32 px back on every summon.

**The clipboard panel.** The clipboard line flattens what it holds to one
cut row, and the useful part of a stack trace is usually its end. Ctrl+↓,
or a click on the line's text (it carries a chevron), drops the whole
clipboard down from the line as a panel over the list: the lines as they
paste, in mono, numbered when there is more than one, indentation and
blank lines kept, controls shown as ⟨RLO⟩ in Warn rather than obeyed
(`clipboardLines` in core), at most 400 lines with a note that the rest
still paste. It reaches down to the list's bottom edge and no further, so
the hint bar under it says what the keys do: ↑ ↓ scroll and PgUp PgDn
page (when it overflows; the page keys from 480 px), Ctrl N saves it as
a prompt (named from 400 px; below that its key cap on the clipboard
line says it), Esc and Enter put it away. Enter closes rather than pastes
because the row it would paste is under the panel, and Ctrl+1..5 close
it for the same reason without pasting: both pick a row the user can't
see. After a failed paste the bar keeps "Ctrl V in the target" first
while the panel is up, since the panel then shows the prompt that did
not land; Ctrl N leaves the bar to make room (its key cap is on the
line). A clipboard of two lines or more prints `Ctrl ↓` on its strip at
every width, and the bar leaves it out; for a single line the resting bar
names Ctrl ↓ from about 585 px, where a seventh hint fits on its line, and
below that the line's chevron and tooltip carry it. A wrapped line hangs
under its own first character (`indentColumns`), so a long `at …` frame
continues under "at" and not at the margin, and the panel sits on the
strips' edges, not 1 px outside them.
←, Tab and Ctrl+↓ close it too, and typing closes it on the way
into the search box, as it closes the preview card. A press outside it,
a summon, a pick, the form, the create view and the action panel all put
it away, and with an empty clipboard there is nothing to open. While it
is up the rows open no hover card.

**The copy names the next step.** A fill-in field is labelled in sentence
case by one rule (`fieldLabel`: "Standing instructions", "Goal 2"), not by
a CSS `capitalize` that gave "Call To Action". A field that is really an
unset `{{config}}` parameter says so under itself ("set it once in the
manager's editor, under Placeholders, and it stops asking"): downgrading was silent,
so a parameter the user never set was asked for every day with nothing
saying it needn't be. Ctrl+N with nothing on the clipboard is one line in
the strip ("Copy something first — Ctrl+N saves the clipboard") rather
than the whole window turning into a form whose only content was that
sentence; a search with no match points at Ctrl+N the same way while the
clipboard holds something. The action panel's hint counts its own items
("1-5 pick"; it said 1-9). ← for folding was the one key with no mention
on screen: the hint bar names it from 480 px, in a window the user has
widened (four resting hints and the Keep open pin fill the default
400 px, `→ preview` joins from 416, and a sixth hint wrapped the bar and
ate a row), and the pack and group headers name it in their tooltip at
every width. The `{N}` badge on a row is named "Asks for
N values before pasting" for a screen reader, which read its braces out.

**The action panel's items take focus.** Tab (or a right-click on a row)
opens it with focus on the highlighted item and the arrow keys move it, so a screen reader hears the
item change; Escape, or running an action, hands focus back to the search
box. The items used to be marked with `aria-current` while focus stayed in
the search box, which announced nothing as the highlight moved. The
preview card carries the prompt's whole title above its text: the row cuts
a long one and has no tooltip (the hover is the card), so the card is where
it can be read.

**The preview card never covers the row it describes.** → (or a hover)
opens it below the row when it fits there, above the row otherwise, and on
whichever side has more room, capped to that room and scrolling, when
neither fits; clamping it into the window used to slide it up over the
row near the bottom of the list. Its floor is the list's bottom edge, so it
never hangs over the feedback strip or the hint bar. One exception, since
2026-10-03: in a window too short to hold the card beside the row (under
120 px on the roomier side; the 320×280 minimum leaves about 85), or,
since 2026-10-10, where the card above the row would reach past the
list's top edge over the clipboard and the search box (the clipboard's
panel head made that the minimum's case), a card
opened with → takes the list's place and covers its row. It carries that
row's whole title, and three lines beside the row showed neither the
prompt nor its clipboard. A hover never does this: a card under the
pointer would hide the rows the pointer is crossing.

**The card is read from the keyboard.** Its text scrolls inside it and
PgUp / PgDn scroll it (→ is the keyboard's only way to see what will be
pasted, and a long prompt or a short window left the rest out of reach).
It opens with the clipboard's place in the prompt in view, one line of the
prompt above it: the card exists to show the clipboard in the prompt, and
it used to open on the opening words the row already shows. Copy is a row
of its own under the text, always in view, carrying `Ctrl ↵`; it used to
trail the prompt's last word like part of the sentence and scroll away
with it. While the card is open the hint bar reads `↵ paste · PgUp PgDn
scroll · ← back · Esc close`, the page keys only when there is more than
fits, and `Esc close` from 400 px (at the 320 px minimum the four wrapped
the bar beside the Keep open pin; ← is the card's own key). The card is
a `note`, not a `tooltip`, which may not hold a button.

**The card is always the selected row's, or closed.** Typing a query moves
the selection to the top result, and the card used to stay open on its old
position in the list: it showed one prompt while Enter pasted another, at
the moment the card is read to check what Enter will send. Any change of
the query closes it, before paint, as the arrow keys do; so does the list
changing under it for another reason (the library reloading, an Undo, a
fold), when the prompt at the card's position is no longer the one it
opened on.

**The minimum size keeps what matters in view.** In the Ctrl+N view the
fields scroll and **Save prompt** does not (it was the last thing in the
scroller, below the fold at 320×280, under a hint bar that said Enter
saves). An error in the strip gets three lines where a confirmation gets
two: the failed paste's message ends with how to recover, and two lines
cut it off before that at 320 px. The action panel is capped to the
window above the hint bar and scrolls, for a larger UI scale. The hint
bar drops its least-used hints
(actions, preview, newline) below 400 px, because at the 320 px minimum
width it wrapped to two lines and ate a row. Ctrl+N's pre-filled title is
the clipboard's first line cut at a word boundary within 40 characters
(`titleFromClipboard`), not mid-word. Title ties everywhere — the popup's
ranking and the manager's orders — compare numerically, so "Bulk prompt
2" comes before "Bulk prompt 10".

**Keep open** (Ctrl+K, or the pin at the right of the hint bar) turns
the popup from a one-shot into a palette beside the work, for runs of short
replies to an agent. While it is on (`AppState.keep_open`):

- The popup no longer hides when it loses focus, nor after a paste or a
  copy: the paste thread hands the focus to the target and the popup waits
  beside it, saying "Pasted …" in the strip. The next pick waits about
  300 ms, for the paste thread's Ctrl+V.
- A paste goes to the **last window outside Promptline** the user was in,
  not the one the popup was summoned over (`paste_window`). Rust follows
  the foreground window for the life of the process with an out-of-context
  `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` on the main thread
  (`platform::track_foreground`), skipping its own process's windows and
  the shell's (the taskbar, the desktop, the Alt+Tab and Task View
  switchers: `is_shell_class`), so a click on the taskbar to reach the
  popup doesn't become the target. Until another window has come to the
  front, the summon's window is used. A target that refuses (elevated,
  say) fails as any paste does.
- The hotkey pressed from the work brings the popup to the front (it is
  already visible), so no `popup-shown` refreshes it; the clipboard is
  read again whenever the window gets the focus instead, and typing lands
  in the search box. Pressed again while the popup is in front, it hides
  the popup and ends Keep open, as Esc does (*The paste pipeline*, step
  1); the popup's own pin state is reset by the next summon's
  `popup-shown`, the same as after Esc.
- The **hint bar** is the window's handle: a press anywhere on it moves the
  popup (`startDragging`, started in code because Tauri's
  `data-tauri-drag-region` answers only a press on the element itself and
  the hints are spans inside it), with the grab cursor, and the grabbing
  cursor for 260 ms on a press (Windows runs the move itself, so the
  release never reaches the page and a timer lets go). The bar
  (`components/foot.tsx`) is 32 px, with a rule above, the strips' 8 px
  inset, edge to edge on the window, in the micro size and the muted ink;
  the hints are in mono and 6 px apart. The shell's
  insets are the
  sidebar's too: 8 px at the sides and the top and 8 px between strips
  (the user wanted the two windows' margins the same, 2026-10-10; it was
  8 px all round with the bar inside, and both windows' sides and top
  were 12 px from then until the user's call of 2026-11-08). The
  frame (the shell's padding and the gaps between strips) drags too, but it
  was too thin to find. The popup stays where it is dragged until
  Keep open ends, and a later summon opens at the cursor again.
- The **Keep open pin** ends the bar: a 24 px button with a 16 px icon, its right edge on the
  strips' edge (the search box's, as the first hint is on the left), the
  same thumbtack a pinned prompt wears, outlined while off and filled and
  pressed (the secondary fill, the gear's, not the accent, which is the
  selected row's) while on. A click toggles it like Ctrl+K and leaves the
  keyboard in the search box (the press is prevented, so the button never
  takes focus; Tab skips it); the bar's drag skips a press on it. It has a
  gutter of its own, 38 px of the bar's right padding (the 8 px inset,
  the button, a hint gap), so no hint runs under it; the hints' breakpoints
  allow for the room it takes (the bar is the window less 48 px, not 18),
  which is why the resting bar's fifth hint waits for 416 px since
  2026-10-31. It replaced a toggle at the right of the search box and an
  open hand that marked the bar while kept open (the user's call,
  2026-10-31: the pin says what the bar is for, a palette kept beside the
  work and moved by this bar, and the popup's pin and a prompt's are one
  icon).
- The hint bar shows `Ctrl K kept open` where `Esc close` was.

**Auto paste** is a switch on a prompt (the editor's footer under the
prompt field, the switch leading: quiet like the "Prompt" header while
off, lit in Warn while on, the unset-config strip's tint, since Warn is
the colour that means "this changes what happens" in every theme; the
primary it first used is the accent in Indigo and the ink in Instrument,
so the band meant two things) for quick replies to an agent: LGTM, `/clear`, a "go on". `paste_snippet` takes `autoEnter`, and
after a Ctrl+V that was delivered the paste thread waits 120 ms (the input
queue keeps the keys in order; the pause is for an app that takes a large
paste slowly, a terminal collapsing it) and presses Enter. Only a paste
enters: a copy, Ctrl+Enter, the manager-in-front fallback and a refused
target never do. The popup says it before Enter does it: a ↵ mark beside
the row's title, the row's accessible name ("…, auto paste"), the hint
bar's `↵ paste and enter` (`enter without clipboard` in Warn, where the
paste would carry a hole),
the action panel's "Paste and enter", the form's "paste and enter", and
"Pasted and entered …" in a kept-open popup. The longer Enter label, like
Keep open's `Ctrl K kept open`, crowds the bar: while either shows, actions
wait for 540 px, preview for about 585, fold and the clipboard key leave it, and
beside `paste and enter`, copy goes below 400.
It was called *Auto enter* until 2026-12-30; the stored key and the code
keep that name (`autoEnter`), so a library already set needs no migration.

It is **personal state**, like `pinned`: `snippet.autoEnter` lives in
`snippets.json` only (left out while false), never in a pack file, an
export or an import, so a shared or agent-written pack can't arrive set to
run a command in a shell. For the same reason, updating a prompt from a
linked file switches it off ("Linked pack files"). The editor writes it at once through `persist`,
not through the text's autosave, whose `SnippetEdit` doesn't carry it, so
an edit never switches it off.

Every `hide_popup` ends it, so **Esc** closes and turns it off at once, and
it is never saved: a summon or a restart always starts without it. Ctrl+K
turns it off and leaves the popup up until the next blur.

## Placeholders

Handled in `ui/core.js`, shared by both windows so the popup's previews and
the manager's overview cards can never disagree.

| Token | Resolved |
|---|---|
| `{clipboard}` `{date}` `{time}` | At paste time, from the environment |
| `{lowercase_name}` | Runtime field — the popup asks, every time, starting empty |
| `{{lowercase_name}}` | Config parameter — from `configValues`, silently |

**Previews show the clipboard, not the word "clipboard".** `{clipboard}`
expands at paste time, so every preview — the popup's card, the fill-in
form's "Will paste", the overview's cards — substitutes the clipboard as it
is now, one line and cut at 240 characters (`clipboardPreview`), on the
builtin's tint so it still reads as a placeholder. A clipboard of two
lines or more shows as the popup's strip does: its first and last lines
holding text, on lines of their own in mono, with `⋯ N lines ⋯` between
when there are any, as one block on the tint (`clipboardEnds`). An empty clipboard shows
"(clipboard is empty)": that is what would paste, and hiding it is how a
hole gets pasted. A clipboard holding hidden characters (the import rule
under *Packs and their files*) gets a *hidden text* badge after it, with the
kinds in its tooltip: copied web text is where hidden instructions for a
model come from, and the preview is the last look before the paste. The overview re-reads the clipboard when the manager's
window regains focus and after a copy or cut in it; the popup already
re-reads on every summon and copy. The editor has no preview of its own
since 0.2.10: it showed the same expansion under the text it was typed in,
with a Copy button the popup's Ctrl+Enter already covers, and the prompt
is seen expanded wherever it is used instead.

Two rules that exist because their absence was worse:

- **An unset `{{config}}` downgrades to a runtime field** rather than pasting an
  empty hole. Silently pasting a gap into a prompt is the failure nobody notices
  until the AI answers the wrong question.
- **A name is lowercase letters, digits and `_`, never starting with a digit**
  (`isValidParam`). `{File}` and `{1st}` are named as plain text in a note
  under the editor's prompt field, and drawn as near-misses in every
  preview, rather than silently treated as literal text; `{0}` and `{1}` stay
  text, so format-string slots in pasted code never turn into questions.
  Every pattern that substitutes a name (`fillFields`, `expandConfig`,
  `downgradeUnsetConfig`) uses this same rule, or a valid name would be
  asked for and then never filled.

**One name, one value; a numbered copy asks again.** Writing `{goal}` twice
pastes the one value in both places. For a second value of the same kind,
the editor's chip for a field already in the text carries a +, which
inserts the next free numbered copy (`nextCopyName`: `{goal_2}`, then
`{goal_3}`, all counted from the same stem, whichever copy's + is used).
The first `{goal}` is never renamed, so its remembered value keeps working;
the fill-in form labels the copy "Goal 2".

## Packs and their files

A pack is just a name. It has no independent existence — `packNames()` is the
union of declared `PackMeta` and every `snippet.pack` in the library, so naming
a pack on a prompt conjures it. Imports and moves create packs this way.

**Packs are A–Z until the user arranges them, then in their order, in both
windows.** A pack moves one place at a time from its ⋯ menu (Move up,
Move down) or with Alt+Up/Down on its header, in the sidebar only; 0.2.13
also let a header be dragged, and that went in the next release because
the header's click was then the fold. A move sends the whole list as drawn to
`arrange_packs`, which reorders
`config.packs` to match and sets `packsArranged`: an order, not a registry,
so locks and files stay as they are on disk, a pack the list doesn't name
(one the popup made meanwhile) keeps its place at the end, and a name
without metadata (an empty draft's pack, see `packs_in_play`) is skipped
rather than declared. `C.orderPacks` is the one rule both windows and
`packTree` read: the registry's order once arranged, any pack it doesn't
hold after it A–Z; before that, A–Z whatever order the registry grew in, so
a library from before the flag looks the same until its first move. A new
pack in an arranged library therefore lands at the bottom. Pack order is
separate from the prompt order (Most used, A–Z, Custom): moving a pack
doesn't switch the prompts to Custom, and every prompt order keeps the
packs where the user put them. The popup reads the order with the config
on each show; the overview draws one pack and has nothing to arrange.

**A group moves within its pack the same way, but its order is the
library's.** A group has no metadata: its place is where its prompts first
appear among the pack's rows (`packTree`). So Move up/down on a group
(its ⋯ menu, Alt+Up/Down) takes the list as drawn (`C.displayOrder`),
swaps the group past its neighbour with `C.moveGroup`, which lays the
pack's prompts back into the slots they held (ungrouped run first, then
the groups in their new order; every other pack and every row inside a
group stays put), and saves it, switching the list to Custom as a prompt's
Move up/down does, or Most used would put the old order straight back. The popup
follows it: it ranks prompts by use, so it can't take the order from its
rows, and instead places each group where it first appears in the library
array (`C.groupOrder`), which is the manager's Custom order, the order a
move saves, and an imported pack's file order. Until 0.2.15 the popup sorted
groups A–Z, so an unarranged library can show its groups in a new order
there after the update: the order they were made or imported in.

**The manager's New asks where.** Its menu makes a pack straight away (named
"New pack", selected, its name open for typing), a group in a pack the user
picks, or a prompt in a pack or group the user picks from the library's
tree; locked packs are listed but disabled. There is no default placement
there: a New that guessed put prompts in packs nobody chose. A group, being
a label, starts life on a draft prompt, and is what gets selected and named;
the draft waits inside it, so a group left with only that draft goes when
the draft is swept (below). An empty library has one empty state, in the
pane, and its primary action is that same New menu (Generate beside it as
the secondary); the sidebar keeps only its New button. It used to show a
second "No prompts yet" of its own with a "New pack" button while the
pane's offered a "New prompt" that guessed a pack.

**Where a new prompt goes** when nothing chose — the popup's Ctrl+N, the
editor's and overview's empty-state buttons — is one rule for both windows
(`defaultPackFor` in `ui/core.js`): the pack that last received a prompt if it still exists and
is unlocked, else the default pack if it exists and is unlocked, else the
first unlocked pack, else a fresh "Unsorted"; a library with no packs at all
starts with the default pack. Both windows used to have their own version
and they disagreed once "My prompts" was locked. Only packs that exist are
candidates: the rule used to skip that check for the default pack, so a
library that had deleted "My prompts" saw Ctrl+N pre-select it and conjure
it again on save. The popup's pack select lists the packs that exist plus
the form's own choice, never a phantom default.

**A group is the same kind of thing one level down**: `snippet.group`, a
label scoped to its pack, empty meaning ungrouped. It has no metadata, no lock,
no file. Renaming a group rewrites the label on every prompt that carries it,
and renaming onto an existing name merges the two. Deleting a group deletes its
prompts, so it goes through the delete dialog, and the status bar offers Undo
afterwards. Since 0.2.19 every delete in the manager asks in that one
dialog (a prompt, a selection, a pack, a group), which names what goes and
that Undo follows; until then a prompt's delete was an armed button in the
editor and a pack's an armed menu item that disarmed on a timer, three ways
to confirm one kind of action. Ungroup on a selection clears the
label and nothing else: it used to move every selected prompt into the
first one's pack, so a selection spanning packs (one list view, a search)
was silently gathered into one. Pack files carry the label as an
optional `"group"` on each prompt; older files and libraries load with it
empty.

A prompt's group is set from the Move-to menu (a row's right-click, the
editor's crumb chevron): each pack is a submenu of its groups with "No
group" first and "New group…" last, the prompt's own place checked. Until
0.2.19 the editor had a free-text group field with a chevron for the
pack's groups (and before that a `<datalist>`, which Chromium filters by
what is typed, so a prompt already in a group was offered only that group).

**Pack operations that touch metadata and prompts happen in one Rust step
or in a fixed order.** `ensure_packs_backed` runs inside every save, so a
rename done as two frontend writes let it see prompts still carrying the old
name and conjure a second pack; `rename_pack` renames both at once. A delete
removes the prompts first (`save_snippets`, with Undo) and the metadata
second (`delete_pack`), for the same reason. And because the reconciler can
add metadata on any write, the manager re-reads pack metadata after every
write rather than trusting its own copy.

**Pack metadata is written by intent, never as a list.** Lock, colour
(below), delete, add
and "Create pack file…" (once "Give this pack a file…", which named the
mechanism rather than what the file is for, which is sharing; the hint
says so) are `set_pack_locked`, `set_pack_color`,
`delete_pack`, `add_pack` and
`add_pack_file`, each a read-modify-write of `config.json` under the store
lock that answers with the registry as `get_config` returns it, which the
manager takes as its copy. The manager used to hand back its whole pack
list (`save_packs`), and Rust retired every file the list no longer named:
a list from a stale render retired and re-created pack files, and a pack
that was empty in the library saw its real content move to `packs/deleted/`
with a fresh empty file in its place. `add_pack` refuses a name that reads
as an existing pack's (case variants share a file name on Windows), the
same check `rename_pack` makes, and an import whose name is a pack's in
another case lands in that pack, lock and all (`C.packNamed`); a file that
can't be created is a notice
and the pack exists anyway, since a pack is just a name, and the next sync
tries the file again. Locking a pack that exists only as a name on prompts
gives it metadata, as renaming does. The Undo of a pack delete restores
the prompts (which conjures the pack again, with a fresh file) and then
puts its lock back with `set_pack_locked`.

**A pack can carry a colour** (2026-10-31): a small dot on its header in
both windows, at the right before the lock and the count, for telling
packs apart where their prompts mix (a filtered sidebar, the popup's list
under a query, where every pack with a hit draws its header over its
hits). Colour-free by default: a pack with no colour draws nothing, so a
library that never set one looks as it did and the screenshots don't
move. The palette is six named colours (`PACK_COLORS` in `ui/core.js`:
Red, Orange, Amber, Green, Blue, Purple), each one of the theme's own
tokens (Danger, Warn, the field placeholder's gold, Success, the
clipboard placeholder's blue, the config placeholder's plum) rather than
a hue of its own, so the dot follows the theme and the mode and clears
the floors those tokens already clear; never a free picker, which would
need its own contrast work on six theme sides and make two libraries
look nothing alike. `config.json` stores the id (`"color": "red"`) on
the pack's `PackMeta` beside `locked`, left out while unset, so a config
from before it reads and writes the same; an id a build doesn't know
draws nothing rather than a wrong hue. It is personal state like `pinned`
and `autoEnter`: never in a pack file or an export, and an import never
sets one. It is set from the pack's menu (right-click or ⋯ on its header
in the sidebar) under *Colour*, a submenu of the names with *None* first
and the current one checked, as Move to lists a pack's groups: names
rather than a row of swatches because the menu's items are text, a name
is what a screen reader can say, and the header shows the colour itself
the moment the choice lands. The write is `set_pack_color`, a
read-modify-write of `config.json` like `set_pack_locked` (a pack that
exists only as a name on prompts gets its metadata by it, unlocked), and
the Undo of a pack delete puts the colour back after the lock. The dot is
decoration (`aria-hidden`): the sidebar header's label says the colour
after the count and the lock ("Work, 12 prompts, locked, red"), so a
screen-reader user can check the choice there as well as in the menu;
the popup's headers are hidden from assistive tech and its options say
nothing of it.

That is why file backing is reconciled rather than handled at creation.
**`ensure_packs_backed`** runs at startup and before every sync, giving every
name in play a `PackMeta` and a `.json` of its own. Handling it only in
`addPack` would miss every other route.

**`sync_pack_files`** writes each pack's shareable content — title, tags, text,
group, never `uses`/`pinned`/`configValues` — to its file on every save, but
only when the bytes would actually change: an autosave touches one prompt,
and rewriting every pack file each time only fed file watchers (the Generate
dialog polls its file, editors and sync clients watch the folder). A pack's
file is the app's output, not a two-way surface: nothing records what the app
last wrote, so an edit made there, by hand or by an agent, is overwritten by
the next save while the pack holds prompts. Changes come in through an import,
which is why the Generate dialog never hands an agent a live pack's file
(`packs/generated/`, below). Until 0.2.29 a topic naming an existing pack did:
the next save lost the agent's work, and the dialog read the pack's own
prompts as the agent's reply at its first poll.

**One tag rule everywhere** (`normalizeTag` in `ui/core.js`): lowercase,
with everything outside `[a-z0-9_-]` dropped. The editor's tag field, the
menu's "Add tag…" and `parsePacks` on import all apply it. They used to
differ: the editor and imports only trimmed and lowercased, so a pack could
carry "code review" as a tag that `#code review` could never find (the
filter parses it as `#code`); on import such a tag now becomes
`codereview`, which is what "Add tag…" already made of it.

Two guards follow from that:

- **An empty pack never overwrites its file.** The library's view of a pack is
  empty both when the user emptied it and when the file holds prompts that
  haven't been imported yet (an orphan adopted by name, below, or one an earlier
  release's Generate left). The two are indistinguishable here, and only
  one of them is safe to act on. The one exception is a file holding nothing but
  the manager's own swept "New prompt" drafts: that is the library's earlier
  output, not an agent's, and it is emptied so the draft doesn't linger.
- **Deleting a pack moves its file to `packs/deleted/`** instead of unlinking
  it, for the same reason (`delete_pack` retires the named pack's file;
  a rename moves or keeps the file, below, so nothing is ever retired by
  a rename).
- **A rename takes the file along when the app named it.** A file directly
  in `packs/` in the old name's series (`new-pack.json`, `new-pack-3.json`
  for "New pack") becomes the new name's (`workflow-prompts.json`, or the
  next free number) in the same `rename_pack` call, so a pack doesn't live
  on in `new-pack-3.json` forever. A file with any other name, one outside
  `packs/`, or one in `generated/` keeps its path: someone chose it, and a
  colleague or a tool may rely on it. A case-only rename names
  the same file. If the registry then fails to save, the file is moved
  back. Until 0.2.22 every rename kept the file, so packs renamed before
  it keep their old file names until they are renamed again.

**An export goes to the clipboard or to a file, in the JSON an import
reads.** A pack's menu offers *Export to clipboard* and *Export to file…*, and
Settings → Backup and import's *Export…* the same two, *To clipboard* and
*To file…*: a pack as one pack document
(`C.packToJson`: title, text, tags and group, none of the personal state),
the library as an array of every pack that holds a prompt. The file goes
through `export_pack_file`, whose Save dialog is Rust's and suggests the
name a pack file would take (`git-commands.json`, `promptline-library.json`);
the webview hands over the text and a name, never a path, like every other
command. It is a copy the user keeps, not a pack's file: nothing tracks it,
and exporting into `packs/` makes an orphan that a pack of the same name
could later adopt, as any file dropped there. Windows opens the dialog in
the folder last used from the app, which is often `packs/` after an import.

**An import flags hidden characters and leaves those prompts unticked**
(`hiddenChars` in `ui/core.js`, checked over the pack name, title, group and
text). A pack from a colleague, a website or an AI reply can carry text the
checklist cannot show but whatever it is pasted into receives: Unicode tag
characters, which models read as ASCII ("ASCII smuggling"); bidi controls,
which make a line display differently from how it reads; control
characters such as ESC, a terminal escape sequence; and zero-width and other
invisible characters. The row carries a *hidden text* badge whose tooltip
counts them by kind, the header counts the rows, and the row starts unticked
like a dupe, so adding it takes a deliberate tick. Nothing is stripped: the
text may be honest, and rewriting what the user imports would be a surprise
of its own. Invisibles with everyday uses pass when alone: a joiner inside an
emoji or a Persian word, a variation selector after an emoji (and the
selector-joiner pair in ❤️‍🔥), a direction mark in right-to-left text, a
soft hyphen, the tag run of a subdivision flag such as Scotland's; in a run
of two or more, or beside a hidden character, they count, since a run is how
zero-width steganography encodes its bits.

**A pack's path is stored relative to `packs/`** (`work.json`), and only a
file placed outside that folder keeps an absolute path. They used to be
absolute throughout, so a profile restored under another user name, moved
to another drive or roamed between machines pointed every pack at a folder
that no longer existed, and every pack write failed with nothing said.
`resolve_pack_path` turns the stored form into a path to open wherever one
is used; `relativize_pack_path` turns a path back into the stored form
(`add_pack`, `add_pack_file`, `ensure_packs_backed`), and a config from
before this (0.2.9) is brought over once on load. The frontend shows, reads
and reveals the path and never hands one back, so `get_config` and every
pack command resolve each path on the way out. A pack file that can't be
written is logged and raised as a notice once per session (the library
itself is safe in `snippets.json`), not on every autosave.

Orphans are never swept automatically. A file in `packs/` that no pack claims
may be one somebody just dropped there for importing. **Backing a pack adopts
such a file when it declares that very pack's name** (`pack_file_slot`): until
0.2.29 the Generate dialog created a new pack's file there before the pack
existed, so an import that conjured the pack used to find `<name>.json` taken
and back the pack with `<name>-2.json`, leaving the agent's file orphaned beside
it. Generate no longer writes there; copies from those releases may still hold
such a file. An adopted file is
never written over on adoption — it may still hold prompts the library has not
imported. A file claimed by another pack, or one that isn't a readable pack
document, is never taken.

**`packs/generated/`** holds the scratch file of every run of the Generate
dialog's agent path. In survey mode (empty topic) an agent writes the project's
pack into one, with a group per practice, and the pack is created on import
under whatever name the agent gave it. A new topic's file starts as an empty
pack document of that name. A topic naming an existing pack, in any case, starts
as a copy of it (`create_generated_file` with its name: title, tags, text and
group), and the instruction asks for new prompts only, since an import adds: a
reworded prompt arrives beside its original. A scratch file backs no pack, so it
lives below the top-level `packs/` that metadata points into, and it stays there
afterwards as a record of what was generated. Copy again keeps the file, since
the first instruction may already be with the agent.

**The dialog opens the review on a change, not on prompts.** It reads the file
right after making it, and each 2 s poll asks `agentFileReady(raw, baseline)`:
a readable pack with prompts that differs from that first read. The copy
starts with prompts, and those aren't the agent's reply. An agent that writes
exactly what was there never triggers it; "Import from file now" covers that.
Closing the dialog without importing leaves the file, and the notice names it
and Settings → Backup and import → Import… → From file…, the one route that
reaches every file the dialog makes, with a Show file button because the picker
doesn't start in that folder.

### Linked pack files

**A pack can follow a file in the user's project** (2026-12-16, BACKLOG
*Next* item 4), typically `<repo>\.promptline\<pack>.json` committed beside
`CLAUDE.md`, so a team's prompts live in git and a teammate who clones the
repo links the same file and has them. *Link a file…* is on a pack's menu
in the sidebar and at the foot of its panel in Settings → Packs, and an
empty pack's overview has a *Link to a file* card with *Browse…* (it takes
the name being typed first, as Enter would, as *New prompt* beside it does, by
click or by Tab; once linked, it is *Linked file*, with the
path and *Review…* until the first prompt is in; a locked pack has none);
the path
comes from Rust's Open dialog (`link_pack_file`), never from the webview,
and is stored on the pack's metadata as `link`, absolute, beside `path`.
The two are separate on purpose: `path` stays the pack's own file under
`packs/`, the app's output as above, and `link` is the user's file, which
the app **reads and never writes**. So nothing the sync does, no rename
and no delete can touch a file in someone's repository: `retire_pack_file`
only ever sees `path`, and deleting the pack drops the link with the rest of
its metadata and leaves the file where it is. `link` is personal state like
`locked` and `color`: never in a pack file or an export.

`link_pack_file` refuses a file under the data folder (one the app writes;
a pack following it would follow the app's own output) and a file another
pack already follows (compared without case, as Windows names files),
since two packs taking one file's prompts would split every change between
them. A pack that is only a name on prompts gets metadata by it, as
locking does. *Unlink* (`unlink_pack_file`) drops the link and leaves the
file alone.

**The manager reads every linked file when the link appears and whenever
it comes forward** (window focus and visibility), since a pull, a branch
switch or a teammate's edit happens in another window; reads are kept by
path, so a rename keeps them. What a file holds is judged by content, not
timestamps (`C.linkedFileState`): the count of its prompts the import
checklist would offer as new or changed, by the checklist's own rule, so the mark and the checklist always agree, and a
checkout or an export that rewrites the bytes without changing a prompt
leaves nothing to review. Four states, each a line under the path in the
pack's panel and a phrase in the sidebar header's label ("Team, 6 prompts,
linked file: up to date"):

- **up to date**: the link glyph on the header in the muted ink. When some of
  the file's prompts are only in other packs the line says so instead
  ("Nothing new: 2 prompts of the file's are in "Starter", not here");
- **N new or changed prompts to review**: the glyph in the accent, the
  panel's Review… button primary, and the menu's *Review linked file (N)…*;
- **can't read it**: the file isn't one pack (a merge left conflict
  markers, it holds an array of packs, it is empty), with the reason from
  `diagnosePack`; the glyph in Warn and Review disabled;
- **can't open it**: the file is gone (moved, deleted, on another branch)
  or unreadable; Warn, with the error.

Neither of the last two touches the library: the pack keeps its prompts,
and the next read that finds one pack picks up from there.

**A change comes in only through the checklist, and only when asked.** The
mark is quiet: nothing opens by itself, since git rewrites the file on its
own schedule. Review… (or the menu item, which opens Settings with the
pack's panel open and scrolled into view) shows the import checklist with
the pack as its target, whatever name the file declares, and the usual
rules: dupes unticked, hidden characters flagged and unticked. A locked
pack has no review: its panel says to unlock it first and Review… is off, in
the menu too. **A prompt the pack has under the same title with other text is
marked *changed* and, ticked, updates it in place**: the text is the file's,
and so are the tags and group when the file gives any; the id, uses, pin and
saved values stay. *Add as new* on the row keeps both. Until 2026-12-30 it was
offered as new and left a twin. The mark can't tell whose edit is newer, so an
update can write over one made in the app: its toast has Undo, which leaves
alone anything edited since. An update turns *Auto paste* off, since the text
it was switched on for isn't the text it would now send unread. With two
prompts of that title on either side there is no telling which became which,
and the row is a new one. Focus moves into the review as it opens and back to
Review… as it closes. A prompt the pack itself already holds is listed as *in this
pack* and can't be ticked, by hand or with All (`held` in `C.importRows`):
until 2026-12-30 it could, and each review added the file's prompts again.
A prompt only another pack holds is still a dupe that can be ticked, marked with that pack's name. With
nothing the pack lacks, the review says so and has no list, and it has no
pack name to edit, since the pack is the one that follows the file. Linking a file that holds prompts the library doesn't opens
the review at once; one with nothing new says so in the status bar.

**What this slice leaves out**, recorded so it isn't read as a bug: an edit
made in the app is not written back to the linked file (export the pack
over it with *Export to file…* to commit it); a prompt removed from the file
stays in the pack, since an import adds; and the Undo of a pack delete puts
back its prompts, lock and colour but not its link (a link is made only
through Rust's dialog, so Undo has no path it may hand back). The popup
draws no mark. BACKLOG's *Linked pack file* has the write-back design and
its two-writer hazards.

## State and where it lives

`%APPDATA%\io.github.bekalpaslan.promptline\` (the bundle identifier; it was
`com.promptline.app` until 0.2.9, a domain the project never owned, and
`migrate_data_dir` moves the old folder's contents into the new one on the
first start after the change, bringing the packs' file paths, absolute
until then, to their relative form in the moved config; a folder the move
cannot touch stays where it is and raises a notice):

| File | Holds |
|---|---|
| `snippets.json` | `Vec<Snippet>` — the library |
| `config.json` | Hotkey, pack metadata and order, prefs, popup size, first-run flag, the update check and the last version notified |
| `packs/*.json` | Per-pack shareable content, derived from the library and overwritten from it |
| `packs/deleted/*.json` | Files of deleted packs, retired rather than unlinked (numbered on repeats) |
| `packs/generated/*.json` | The scratch file of each Generate run on the agent path, some of them copies of existing packs |
| `*.corrupt-<unix seconds>` | A data file that failed to parse, moved aside untouched |
| `promptline.log` | Warnings and errors from the Rust side, the file to attach to a bug report |
| `reopen-after-update` | The version an install begun from the manager puts in place, so its relaunch opens the manager; removed at the next start |

**The log file is the release build's only voice.** `main.rs` builds
without a console, so everything the code used to `let _ =` away — a pack
file that wouldn't write, a retirement that failed, `SetForegroundWindow`
refusing a window, the autostart entry — was unobservable in the shipped
binary. `tauri-plugin-log` writes `warn` and above to `promptline.log` in
the data folder (one file, started over past 512 KB, local time; a debug
build echoes it to stdout), and every `notify` lands there too. Paths and
error text only, never prompt content. A panic writes one line there
before the app ends (`log_panics`): where it happened and on which
thread, without the message, since a panic's message can quote the text
it was handling (slicing a string prints the string). It used to end the
app with nothing logged. Registered in `setup` rather than
on the builder because the folder needs the app handle to locate; the
webview never calls it, so it has no capability.

**Every write goes through `write_atomic`**: the bytes land in a sibling
`.tmp` file that is flushed to disk (`sync_all`) and then renamed over the
target, so a crash or power loss mid-write leaves the previous file whole
instead of a truncated one. The rename is tried five times over about
300 ms when Windows answers "access denied" or a sharing violation: a sync
client, an indexer or a scanner holds a just-changed file for tens of
milliseconds, and an autosave that hit that window used to show "Couldn't
save" and throw the keystrokes away. A write that still fails removes its
`.tmp` so nothing is left behind.

**A file that won't parse is quarantined, never replaced in place.** Loading
distinguishes three cases. Missing means a first run and yields the Starter
pack: `packs/starter.json` compiled in with `include_str!`, so the seed and
the repo file can't drift (Starter and Claude Code are seeded: Starter is
fourteen everyday steering lines in the user's own voice since 2026-11-30,
cut from sixteen task templates that read as intimidating on a first
install and that a skill now does better, and `packs/claude-code.json`,
seeded beside it from the same day, is six Claude Code commands in a pack
of their own, so someone who doesn't use Claude Code deletes it in one go;
its ids take `claude-code-` where Starter's take `starter-`. The site's
screenshots show these two packs and nothing else; Everyday and Session Flow
stay files in `packs/` for Settings → Backup and import → Import…). Unparseable means the file is
renamed to `<name>.corrupt-<timestamp>`, a `Notice` is raised, and the
library starts *empty* — starting with the starters instead would look like
a reset rather than a loss, and the first
autosave would have buried the only copy of the user's prompts. A leading
byte order mark is not unparseable: an editor that saves one would
otherwise get a good library quarantined (`without_bom`). An I/O error
(a lock, a permission problem) is an error the command returns; nothing is
written, because the file may be perfectly good.

`Notice`s are the channel for anything the user must see that can happen
before the manager's webview is listening, or while there is no manager at
all: they are stored in `AppState`, the manager drains them with
`take_notices` when it loads and receives later ones through the `notice`
event, and shows each as a toast that stays until dismissed. When the
manager's webview is destroyed the queue is cleared, so the next one built
takes only what came while there was none, not every notice since launch.

Disk is the single source of truth; both windows re-read rather than caching
across each other. When one window writes, Rust emits an event so the other
re-fetches:

| Event | Meaning |
|---|---|
| `snippets-changed` | Another window wrote the library — re-fetch before saving over it; payload is the new revision |
| `edit-prompt` | Popup asked the manager to open a prompt; a manager built for it reads `__PROMPTLINE_OPENING__` instead |
| `popup-shown` / `first-popup` | Popup opened; the second only ever fires once |
| `paste-failed` | The target won't take input, or the paste thread could not focus it or send Ctrl+V; the popup is re-shown and shows the payload's `message` |
| `notice` | Rust hit something the user must see (quarantined file, refused hotkey); shown until dismissed |
| `quit-requested` | Quit or a Windows shutdown asks the manager to flush its autosave; it answers `quit_now` |
| `update-available` | A check found a newer version; payload `{ version, notes }`, or `null` when a later check finds nothing newer and takes the offer back |
| `update-offer` | The toast or the tray's *Update to X.Y.Z* was clicked; the manager opens the offer (a manager built for it, from `__PROMPTLINE_OPENING__`) |

Every delete in the manager goes through one `deleteWithUndo`, and both the
delete and the Undo read the *live* library, never the array captured by the
render that started them. An Undo built from a render's snapshot re-added the
deleted prompts on top of a list that still contained them, and the next
autosave wrote the duplicates to disk. The same rule covers every other
write from a closure that outlives its render: context-menu actions (pin,
move, tag, ungroup) and the Undo of a merge or a regroup pass `persist` an
*updater* that is applied to the latest library. An array captured at
`ctx.open` time carried the state of that moment back to disk up to 12 s
later, reverting a title typed in the editor or a use count bumped by the
popup in between — and the revision check could not see it, because the
manager's own reloads had kept the revision current while the closure's
array went stale.

**A library that can't be read is said so in the pane.** Until
`get_snippets` answers, the pane shows nothing; when the call fails, it
says the library didn't load and points at Settings → Backup and import → Open
folder, beside the persistent toast carrying the error. It used to show
the empty-library start ("No prompts yet", New), which read as an
invitation to begin over while the prompts sat unreadable on disk.
Clipboard and shell actions in the manager (copying a path, Show in
folder, reading the clipboard for an import or the Generate dialog) can
fail too, with another program holding the clipboard open or a folder
moved, and each says so in a toast rather than doing nothing.

`snippets-changed` exists because the manager used to cache at startup: a prompt
created in the popup stayed invisible until reload, and the manager's next
autosave would clobber it with its stale copy.

**Writes are intent-level where they can be, and revision-checked where they
can't.** The popup never sends the whole library: it creates with
`add_snippet`, pins with `patch_snippet`, deletes with
`delete_snippet`, and the editor's autosave is `update_snippet` with only the
fields the editor owns — each a read-modify-write on disk in Rust, so a
snapshot that is seconds old can't overwrite what the other window wrote
meanwhile (`uses`, `pinned` are the popup's; title, text, tags,
pack, group, `configValues` are the editor's). The manager's bulk operations
(move, tag, reorder, delete with Undo) still replace the array, so
`save_snippets` carries the revision the manager loaded and Rust refuses it as
`stale` if the file has moved on; the manager then reloads, tells the user,
and the change has to be redone. Every snippet command returns the library
with its revision (`save_snippets` the new revision alone), every pack command (lock, delete, add, file) returns the
pack registry, and the store lock serialises every read-modify-write.

**A pin remembers when it was pinned.** `pinnedAt` (ms since epoch, personal
state next to `uses` and `pinned`) is stamped when a prompt is pinned and
cleared when it is unpinned, and `rankSnippets` draws pinned rows in that
order. Ordering them by `uses` like the rest of the list made Ctrl+1..5 slots
swap as soon as one pin was pasted more often than another, which is the
opposite of what a pin is for. Legacy pins carry no stamp (0) and sort by
title among themselves. Every pin path goes through `C.withPin` (manager) or
`patch_snippet` (popup) so the stamp can't be forgotten. A popup pack heading
counts every prompt in the pack, its pinned ones included, even though those
rows are drawn up in the Pinned section — the count answers "how big is this
pack", the same number the manager's sidebar shows.

**Preferences are mirrored into `localStorage`** as well as `config.json`. The
popup must apply theme, scale and font on first paint — a round-trip to Rust
would show a flash of the wrong theme on every summon.

**The manager sweeps abandoned drafts at startup.** "+ New" creates a real
prompt titled "New prompt" with an empty body so the editor has something to
autosave into; one that was never filled in (that title, no text, never used)
is deleted when the manager next starts (roadmap 0.7). The popup cannot make
one: with an empty clipboard it refuses to save (L7), and a saved popup prompt
always has a body. Until the sweep runs, `rankSnippets` keeps such a draft out
of the popup's list and its Ctrl+1..5 slots (`isEmptyDraft`) — there is nothing
to paste from it — while the manager still lists and edits it. Such a draft
also backs no pack (`packs_in_play`): "New prompt" lands in the default pack,
and declaring that pack with metadata and a file the moment the draft was
written left a permanent empty "My prompts" behind once the draft was moved
to the pack the user meant, or swept. The pack is declared by the first save
that gives the draft a body or a title, like any other prompt's pack.

Migrations run on load in `apply_snippet_migrations` (v2 `category` becomes the
first tag; packless prompts get a default pack) and via `#[serde(default)]` on
every field added since. Old data must keep opening.

## Launching and quitting

**One process.** `tauri-plugin-single-instance` hands a second launch's
arguments to the running instance and exits it. Two processes over the same
files each kept their own revision counter, so the stale-write check could
not see the other's writes, and the second showed a second tray icon while
the first kept the hotkey. A second launch with no arguments (the Start
menu, the installer's finish page) opens the running instance's manager,
the same as a tray click.

**Autostart stays in the tray.** The autostart entry passes `--hidden`, and
`setup` builds no manager when it sees that argument; any other launch
opens it, and so does the relaunch that ends an update begun from the
manager, though it inherits `--hidden` (*Updates*). A login launch of a
tray app that opened a 1000×800 window over the desktop was the opposite
of what autostart is for.

**The manager exists only while it is wanted.** `tauri.conf.json` declares
it with `"create": false`, and `open_manager` builds it from that entry the
first time anything opens it: the tray, a second launch, the popup's Edit,
the update toast or tray item. Its WebView2 renderer is about 40 MB
(measured 2026-10-29 on 0.2.25 with the manager never opened: two
renderers, 36 and 42 MB private), and since fresh installs start with
Windows every sign-in carried one for a window most users never open. The
build runs on a thread of its own, because building a webview from a
synchronous command or an event handler deadlocks on Windows (Tauri's docs,
and the WebView2 issue they cite), and a click while one is under way is
dropped rather than building a second window. A manager that exists is
shown and told why through `edit-prompt` or `update-offer`; one built for
the occasion isn't listening yet, so Rust sets
`window.__PROMPTLINE_OPENING__` (`{ edit: id }` or `{ offer: true }`)
before its scripts run (`opening_script`), and the manager starts on that
prompt, or opens the offer once `get_update_state` names the version
(`src/manager/opening.ts`). Closing it still hides it, so a manager
reopened within five minutes is the one that was left, selection, scroll
and Undo toast included. After five minutes hidden and not reopened
(`manager_opened` counts opens, so a close, reopen and close starts the
clock again) `release_manager_later` destroys it, and the next open is a
fresh load, like a restart. Nothing needs flushing first: the editor's
autosave runs 600 ms after the last keystroke, and every other write is on
disk when its control answers. The first-run banner reads `popupSeen` again
on that load, so a banner closed with × is back until the popup has been
used, as after a restart.

**A fresh install starts with Windows.** A copy that isn't running neither
pastes nor checks for updates, and nothing brings it back after a restart,
so the first launch of a fresh install turns the entry on, once
(`enable_autostart_once`, decided 2026-11-06). Fresh is `is_fresh_install`,
read before anything saves `config.json`, and never after a failed folder
move, whose empty folder only looks fresh. So an upgrade, a reinstall over a
kept library and every later launch leave the entry alone, and a choice made
in Settings or the banner stands. Only a setup exe install does this
(`bundle_type()`; winget and Scoop run the same exe, and all three land in
`%LOCALAPPDATA%\Promptline`): a debug build has no bundle type and would
point the entry at `target/debug`, and the MSI's uninstaller would leave the
entry behind. Windows' Startup page outranks the default. `enable` overwrites
the StartupApproved value, so it is read first
(`platform::startup_entry_off`), and an entry turned off there, which Windows
remembers across an uninstall, stays off. A failed enable is a log line.

**The first-run banner says so.** While `get_autostart` answers yes, the
banner adds "Promptline starts with Windows" with a **Don't** button, which
turns the entry off and points at Settings → General. It reads the entry
rather than being told, so an MSI install or a failed enable claims nothing.
The line doesn't fade with the success line: the banner waits for Don't or
the ×, because a startup entry nobody was told about is the way this default
goes wrong. The banner and Settings' checkbox share one `autostart` state, so
either changes the other. This is not the onboarding dropped on 2026-09-26
(FIRST-02), which taught the gesture; this keeps the app running.

Tray Quit is a handshake, not an `app.exit`: Rust emits `quit-requested`,
the manager runs the editor's pending autosave (the 600 ms debounce would
otherwise lose the last edit) and answers with `quit_now`; Rust exits on
its own after 1.5 s if the webview never answers, so Quit can't hang.
`beforeunload` would not have done it — `app.exit` tears the webview down
without firing it.

**Shutting Windows down flushes the same way.** Shutdown, restart and
sign-out send every top-level window `WM_QUERYENDSESSION`, then
`WM_ENDSESSION`, and the process can be killed once that is answered. Tao
turns `WM_ENDSESSION` into `RunEvent::Exit`, by which point the webview can
send nothing, so the query is where the flush happens:
`platform::on_session_end` subclasses the popup's window (the query reaches
every top-level window, hidden ones too, and the popup lives as long as the
process while the manager may not exist), and on the query emits the same
`quit-requested` when there is a manager to ask, then holds its reply while it keeps
dispatching the thread's messages (the webview's invokes arrive through
them) until the manager's `quit_now` lands or 2 s pass. While
`session_ending` is set, `quit_now` only records that the flush is done;
Windows does the exiting. Tray Quit clears the flag, so a late answer from
a cancelled shutdown can't leave Quit waiting. The reply is always yes: an
app that holds up a shutdown gets Windows' "this app is preventing
shutdown" screen after 5 s. Measured against the debug build by sending the
query to the process's windows 5 ms after an edit: every reply was back and
the edit on disk within about 75 ms, well inside the 600 ms debounce.
That was with the hook on the manager's window. With it on the popup's
(2026-11-08, debug build, the query sent 3 s into continuous typing and
the process killed straight after), every keystroke but the last was on
disk; with no manager built, the reply came back at once and nothing
waited.
Tao ends its loop on `WM_ENDSESSION` and panics on the next message it
handles ("cannot move state from Destroyed") if the process is still
alive; at a real shutdown Windows has killed it by then, and a test that
sends `WM_ENDSESSION` by hand sees the panic, 0.2.14 included.

**Closing a window hides it, whichever window it is.** The manager going
to the tray is the visible half of that (its webview follows five minutes
later, above); the popup needs it just as much,
because it is created once at startup and never rebuilt — Alt+F4 on it used to
destroy the window, and `show_popup` then had nothing to show, leaving the
hotkey dead until a restart. The popup's size is persisted on the way out, the
same as on a blur — under the store lock, which every hide path
(`hide_popup`, `paste_snippet`, the close and blur handlers) releases
*before* hiding: hiding fires `Focused(false)`, whose handler takes the
same lock. It never deadlocked only because the focus event arrives
asynchronously, which is nothing to build on.

## Updates

**A GitHub-installed copy checks for a newer release on its own.** Once
about 10 s after startup, then whenever 24 h of wall-clock time have passed
since the last check that reached the feed
(checked hourly rather than slept for a day at a stretch, so the check
survives the machine sleeping through the exact moment it was due, and a
switch flipped in Settings meanwhile takes effect without a restart),
`update.rs` fetches one fixed URL — `https://promptline.cc/latest.json`,
the same for every install, with no version, target or arch baked into it
(D-12) — through `tauri-plugin-updater`'s own request (`tauri-plugin-updater/2.12.0`
as its User-Agent, `Accept: application/json`). Nothing about the user goes
into the request beyond what that GET inevitably carries: the IP address
to GitHub Pages, and later the installer download from GitHub Releases if
the user accepts. This is Rust talking to promptline.cc, never the webview,
so the Content Security Policy below needs no `connect-src` change.

**The switch is `Config.updateCheck`, on by default.** Unlike the hotkey,
an install upgrading from 0.2.16 or earlier gets it on too — there is no
pin, the release notes say so instead (D-01, D-02). Settings can turn it
off; the daily loop re-reads the config on every wake, so the change needs
no restart. Turning it off does not remove the manual button (03-03):
a user who wants no background network can still check by hand.

**A version notifies once.** `Config.updateNotified` remembers the last
version the user was told about — by the toast, by pressing Later, or by
checking by hand — and a check that finds the same version again shows
nothing more; a newer one notifies again (`should_notify`). Finding a
version also adds *Update to X.Y.Z* to the tray menu, between *Open
Promptline* and *Quit*, which stays offered until the update installs,
even past a toast that was silenced, or until a later check, automatic or
by hand, finds nothing newer than the running version: the feed was rolled
back past that release, so the offer is taken back from the state, the
tray item goes, and `update-available` carries `null` so the manager drops
it too (a check with no offer standing emits nothing). It used to stay
until a restart, About and the tray offering a withdrawn release that
*Check for updates* said wasn't there (A1-L4).
Clicking either the toast or the tray
item shows the manager and emits `update-offer` with `{ version, notes }`;
opening only ever happens on that click, so nothing steals focus from
whatever the user was doing (D-05).

**The offer shows the release's own notes, as plain text.** `UpdateOffer.tsx`
renders "Promptline X.Y.Z is available", then `notes` run through
`releaseNotesBlocks` (`ui/core.js`) — `### heading`s, `-`/`*` items, and
paragraphs, inline marks (`` `code` ``, `*em*`, `**strong**`, `[text](url)`)
dropped — as `<h3>`/`<ul>`/`<p>` in a scrollable region, never as HTML: no
link from the feed is ever live, and nothing it carries reaches
`innerHTML`. **Install and restart** flushes the editor's pending autosave
first (`pendingFlush`, the same one `quit-requested` uses) — the updater
plugin ends the process once the install starts, so anything still only
debounced would otherwise be lost — then calls `install_update`. A save
that fails stops it there: nothing installs, a toast says the edit isn't
saved, and the next Install tries the save again, since a failed autosave
leaves its flush parked (Quit retries it too, then quits anyway) and one
still in flight is waited on. The flush used to swallow the failure, and
a failed autosave left nothing to retry, so the install went ahead and
the edit was lost (A1-L2). While it installs, both buttons read
disabled and "Installing…" until it either restarts the app or fails,
when it says why and re-enables them. Until then nothing puts the offer
away: Escape and the overlay are ignored and the × goes, since
the download carries on whatever the dialog does and the process ends when
the installer starts. Until 2026-12 they closed it as if Later, and the
app then quit unannounced under whatever the user went back to editing
(A1-M1). Install keeps focus while disabled (`focusableWhenDisabled`: it
reads `aria-disabled` and stays the dialog's one stop), and a status line
above the buttons says the download can't be cancelled and Promptline
restarts once it's installed, which a screen reader announces; the
pressed button used to drop focus to the body, unannounced, and the next
Tab reached the × (A1-L5). A failed download or
signature check puts the update back in the state (unless a check meanwhile
found a newer one), so Install works again and About keeps its button; the
retry used to answer "No update is waiting". **Later** calls
`dismiss_update(version)` (silencing just that version, D-07) and closes,
same as Escape, the × or a click on the overlay. `App.tsx` opens the
dialog only when the state holds a found version, whatever event arrives,
and closes it when `update-available` arrives with null (a later check
found nothing newer, so the version is withdrawn): an open offer says
"Promptline X.Y.Z is no longer offered; you're on the latest version"
rather than vanish, and a later find goes to the About card without
reopening it unasked (A1-L4).

**Settings → About mirrors the same state.** A *Check for updates* button
beside the Version row (D-04, works with the automatic check off) calls
`check_for_updates` by hand: a version opens the same offer, none says
"You're on the latest version", and a failure says why. When the state
already holds a found version (from a startup/daily check, or from Later
on the offer) a second button, *Update to X.Y.Z*, reopens the offer
without asking again — the About card keeps offering what Later put off.
A *Check for updates automatically* checkbox saves through
`set_update_check`, optimistic with a revert and a toast on failure. All
of this — the buttons, the checkbox, and its help paragraph naming
`promptline.cc/latest.json` and how to turn the check off — waits for
`get_update_state` to answer; an old Rust without the command leaves
`update` null and the card shows none of it.

**About also carries the two links the app opens.** *Buy me a coffee*
ends the Version row. A *Bugs* row ends the card, below the update rows
and their paragraph so those stay together: *Report a bug* opens GitHub's
new-issue form with the bug template (`open_url`, see *What the webview
may point Rust at*), and beside it "The form asks for your version:
X.Y.Z" names the version the user runs, because the template asks for
it. Neither waits for `get_update_state`. The issue tracker got its link on 2026-11-08:
4e6d0fb's rule that the app links nothing until Discussions shows life
was read as covering Discussions, not bug reports, which the backlog's
demand gates count and which installed users had no way to reach.

**The toast is a real Windows notification, not the webview.** Shown under
the app's AUMID (`update::APP_ID`, the same string as `tauri.conf.json`'s
`identifier`), claimed at startup with
`SetCurrentProcessExplicitAppUserModelID` before any window exists, so
taskbar grouping and the toast's origin agree with the Start Menu shortcut
the installer made. A debug build skips claiming it — it has no installed
shortcut to agree with — and shows the toast under PowerShell's id instead
(`Toast::POWERSHELL_APP_ID`), which is expected and only affects how the
toast's origin reads while developing. The `Toast` itself is intentionally
leaked once per version shown: `tauri-winrt-notification`'s `Toast` isn't
`Send`, so it can't live in the `Mutex` the pending update does, and it has
to outlive the moment `show_toast` returns for a later click to still
reach its handler.

**A failed check is silent, and tried again within the hour.** Whether
it's offline, a bad response or a bad signature, the automatic check only
writes a warning to `promptline.log` — nothing is shown, so a flaky
connection never interrupts anyone. It doesn't count as the day's check:
the next hourly wake tries again (`wake`); nor does a wake skipped with
the switch off, so turning it back on doesn't wait out a day it never
checked in. It used to count, so a copy started with Windows whose check
at login ran before the network was up (Wi-Fi, an always-on VPN still
connecting) waited a full day, and one whose sessions were shorter than a
day might never check at all (A1-M2). A manual check (03-03's button) reports what happened, including
"you're on the latest version".

**Installing verifies the signature first, then runs the passive
installer.** `tauri-plugin-updater` checks the download against
`plugins.updater.pubkey` before anything runs, and from 0.2.28 it also
refuses a signature that doesn't name the version the feed offers
(`requireSignedVersion`). The feed itself isn't signed, so without that
it could offer an old build, whose signature names no version, under a
higher number; 0.2.17 to 0.2.25 were signed that way. `tauri build`
writes the version in, and `scripts/latest-json.mjs` won't write a feed
without it, since a signature that lacks it would fail at Install on
every copy. Only then does the plugin invoke the installer in passive
mode (a small progress window, no clicks, D-08),
which relaunches Promptline once it's done — install itself is Rust
awaiting `download_and_install`, then `app.restart()` for the platforms
where the installer doesn't already relaunch it.

**The relaunch opens the manager.** The plugin hands the installer the
running copy's arguments and the installer relaunches with them (NSIS
`/ARGS`, the MSI's `LAUNCHAPPARGS`), so a copy started with Windows came
back with `--hidden`, in the tray only, though the install was begun from
the manager (A1-L1). The plugin keeps those arguments to itself, so
before downloading `install` writes `reopen-after-update` in the data
folder, naming the version it installs, and takes it back if the install
fails. The next start reads and removes it in `setup`, before deciding
whether to open the manager (`reopen_after_update`), and opens it
whatever its arguments say when the mark names the running version; one left by an
install that never finished (the installer cancelled, the app quit
mid-download) names a version that isn't running and goes without opening
anything, so the next login launch still stays in the tray.

**A refused installer launch leaves the app as it was.** Just before the
launch the plugin runs the app's own hook (`step_aside`), which takes the
tray icon out of the notification area, so no ghost is left once the
process ends, and hides the windows. If Windows refuses to run the
installer (an AppLocker or WDAC rule on `%TEMP%`, Defender's attack
surface rules on a first-day release, antivirus removing the file),
`install` puts the tray icon back and shows the manager, where the error
is toasted, before it answers; a failed download or signature check never
reaches the hook and changes neither. The plugin's default hook destroyed
the tray icon for good, so such a failure left the app running with no
tray icon and its error in a hidden window (A1-L3).

**The feed links copies of the installers, not the installers.** From
0.2.28 its urls name `Promptline_X.Y.Z_x64-update.exe` and `.msi`, byte
copies only the feed links, so GitHub's download count on them says how
many copies took that update, which nothing else could: package managers
fetch the installers too, and the app reports nothing. The name means
nothing to the updater: it picks the installer type from the bytes, and
the signature covers those bytes, so the installer's `.sig` serves its
copy. The request is the one the app already made, to the same host.

**The updater's signature is over the code-signed installer.** From
0.2.28 `tauri build` signs the app and the installers with the Certum
certificate first and makes the updater's `.sig` last, so Authenticode
adds nothing after the updater signature is taken and neither invalidates
the other.

**Every build carries this.** Until 2026-10-29 a store build
(`--no-default-features` with `tauri.store.conf.json`) compiled the
plugin, the loop, the toast and the tray item out and answered
`supported: false`, for a Microsoft Store listing that would update the
copy itself. The listing was cancelled — Promptline is donations only,
nothing is sold — and the build, the Cargo feature and the flag went with
it: the updater plugin is always compiled in and the daily check is the
app's one network request.

## Content Security Policy

`tauri.conf.json` sets a CSP: only the app's own scripts, styles (inline
allowed — Tailwind and Base UI set style attributes), `data:` images (the
editor's select chevron) and fonts; `connect-src` is the IPC only. Tauri
injects it into the HTML it serves, so it is live in a release build and in
a dev build that uses the embedded assets; a page served by the Vite dev
server carries no CSP at all, which is why `devCsp` looks permissive (Fast
Refresh needs inline scripts and the HMR websocket) yet changes nothing
under `npm run dev`. Anything new that loads a remote resource, an inline
script, or a `blob:` URL has to be added to the policy first. The update
check and its download are made by Rust (see *Updates*), not the webview,
so neither adds anything here.

## The hotkey

**New installs default to Ctrl+Alt+V; a hotkey an install already has
never moves.** Ctrl+Shift+V, the default up to 0.2.16, is paste in
Windows Terminal and "paste without formatting" in browsers, the first
shortcut a developer trying the app would lose. The default lives in
`default_hotkey()` (`store.rs`), and serde fills it into any
`config.json` without a `hotkey` key, so changing it alone would have
moved every install that never recorded one. `settle_default_hotkey`
(`migrations.rs`) runs at startup after the folder moves and before
`ensure_packs_backed`, whose first save would otherwise write the new
default: a `config.json` without the key gets `ctrl+shift+v` written
into it, and a library (`snippets.json` or a file in `packs/`) with no
`config.json` gets a `config.json` holding `ctrl+shift+v`. Only a data
folder with none of the three (the log file doesn't count; the log
plugin creates it first) is a fresh install, and it takes Ctrl+Alt+V. A
`config.json` that fails to parse is still quarantined and replaced by
defaults, now Ctrl+Alt+V; the notice says the old hotkey is in the
quarantined file. Settings' Reset offers Ctrl+Alt+V to every install, old
or new, and its help text names that default and the collisions below,
not who still has Ctrl+Shift+V: it said so until 2026-10-22, when the
user had the sentence go (README and the site keep theirs).

**Ctrl+Alt+V is also AltGr+V, and a notice says so.** Windows treats the
right Alt key as Ctrl+Alt on layouts with the AltGr flag, and
`RegisterHotKey` (which `tauri-plugin-global-shortcut` reaches through
`global-hotkey` 0.8, with `MOD_CONTROL | MOD_ALT | MOD_NOREPEAT`) cannot
tell the two apart: a Ctrl+Alt+V registration fires on AltGr+V and
swallows the character. On the Czech (`00000405`), Slovak (`0000041b`),
Hungarian (`0000040e`), Croatian (`0000041a`) and Slovenian (`00000424`)
layouts AltGr+V types `@`, so a user on one of them loses `@` in every
window while Promptline runs (reproduced 2026-10-29 with
US-International: LCtrl+RAlt+E typed `é` unregistered; with the hotkey
registered, WM_HOTKEY arrived and nothing was typed). Microsoft's Win32
UX guide rules out Ctrl+Alt shortcuts for exactly this reason. So after a
registration succeeds, at startup and in `set_hotkey`,
`platform::altgr_char_for` (Windows only; the stub answers None) parses
the combination and, for one carrying Ctrl and Alt and a letter or digit,
asks every layout on `GetKeyboardLayoutList` what that key types with
both modifiers held (`ToUnicodeEx` with the leave-the-state-alone flag
`0x4`; nothing, a dead key or a control character is no hit) and names
the first layout that answers with printable text as the language bar
does ("Czech", from the registry's `Keyboard Layouts` key; the language's
display name when the layout isn't described there). The notice reads
"On your Czech keyboard layout, Ctrl+Alt+V is how you type @, and
Promptline takes it while it runs. Choose another combination under
Settings → Global hotkey." and travels the ordinary notice path
(`notify`, kind `hotkey-layout`: `take_notices` at startup, the `notice`
event later), so the manager shows it as a persistent toast like the
others, with one difference: Rust raises it on every launch, so the
manager keeps the message the user closed (`localStorage`, per webview
profile) and skips that one; a changed hotkey or layout changes the
message and the notice is back. A Windows-only test loads the Czech
layout for the test process (`LoadKeyboardLayoutW` with
`KLF_NOTELLSHELL`, unloaded again after; it leaves the user's layout
list as it was) and checks that it answers `@`. The default stays
Ctrl+Alt+V all the same, because every candidate loses something:
Ctrl+Shift+V is paste in Windows Terminal and browsers, Win combinations
are the shell's and Alt+letter combinations are menu accelerators
(Microsoft's guide rules those out too). Ctrl+Alt+V is also *Introduce
Variable* in JetBrains' default Windows keymap (Ctrl+Alt+M / F / P / N
are Extract Method, Introduce Field, Introduce Parameter and Inline),
which Promptline's system-wide registration takes from IntelliJ,
PyCharm, WebStorm and Rider; nothing on the machine says whether the
user has one, so that is no notice. It is also Paste Special in Word,
Excel and PowerPoint, and the first key of Visual Studio's debugger-window
chords (Ctrl+Alt+V, A for Autos; Ctrl+Alt+V, L for Locals), as checked on
2026-11-30; the README's limitations bullet carries the full list.
Settings' help names only the collisions that cost a character or an
IDE refactoring (the AltGr `@`, the JetBrains refactoring) and
Ctrl+Shift+V's Terminal paste, where the combination is recorded: a
paragraph naming every program that binds Ctrl+Alt+V would stop being
read, so the help is not the complete list.

The decision fails toward "existing install", because the two mistakes
are not equal: calling an existing install fresh moves its hotkey for
good, while calling a fresh one existing only costs it Ctrl+Shift+V.
`is_fresh_install` therefore counts only a plain "not found" as
absence; a lock or permission error on `config.json`, `snippets.json` or
`packs/` means existing. When the pin itself fails (`config.json` held
for longer than the rename retries, or read-only), `settle_default_hotkey`
returns false and startup does not call `ensure_packs_backed`, whose
save would write the new default over the install's hotkey; the session
registers the hotkey `config.json` still records, else Ctrl+Shift+V
(`session_hotkey`), and the next launch tries the pin again. The same
holds after a failed folder move (`migrate_data_dir` returns false): the
new folder is empty and would look fresh, but the library and its hotkey
are still in the old one, and a `config.json` written now would stop the
next launch's move from carrying the old one over. Skipping startup's own
save is not enough, since the first settings change or the popup's size
would write the file a moment later, so the launch is marked
(`AppState::config_frozen`) and `save_config` refuses for the rest of it:
a settings change answers "settings can't be saved this launch… Restart
Promptline to try again" in its toast, `set_hotkey` refuses before it
registers anything, the saves nobody asked for (the popup's size, the
first summon, pack backing) are skipped quietly, and `get_config` reports
the hotkey that is bound, not the default the file lacks. After a failed
move with `snippets.json` still in the old folder the library is marked
too (`library_frozen`): `write_snippets` refuses, because a library
written here is the file the next launch's move would find and skip,
stranding the real one. A paste still pastes; its use count is not kept.

The manager holds the hotkey as unknown until `get_config` answers, and
loads the config apart from the library, so a library that fails to load
(its own notice) cannot leave the first-run banner, the gear's tooltip,
the editor's empty-state hint and Settings naming a default the install
never registered. While it is unknown they say nothing about a specific
combination (the banner waits, the tooltip is just "Settings", the hint
says "the popup hotkey") and Settings shows an empty field with no
Reset button; a config that fails to load has its own notice.

A combination the OS refuses at startup — another program owns it — is a
notice, not a fatal error: the tray and the manager still come up, because
Settings is the only place the user could fix it. Changing the hotkey
registers the new combination *before* releasing the old one, so a refusal
leaves the old one working and the config unchanged. The `hotkey` field is
serde-defaulted like every other: a `config.json` without it (hand-edited,
or half-written) used to fail to parse and be quarantined, taking every
pack's lock and file path with it. A combination without a modifier is
refused in both places (`parse_hotkey`): the parser takes a bare `a`, and
a hand-edited config with one would capture that letter system-wide, so
`set_hotkey` returns an error and `resolve_hotkey` falls back to the
default, the same as for a string that doesn't parse at all.

The recorder in Settings emits only what `parse_hotkey` reads
(`hotkeyFromEvent` in `ui/core.js`: the held modifiers in a fixed order,
then a letter, digit, F1–F12, punctuation or named key such as `space` or
`arrowup`), and a Rust test parses every entry of that vocabulary with
every modifier. A keydown whose key the parser has no name for — Shift+1
arrives as `!`, a dead key as `Dead` — is refused at the recorder with a
message; it used to be recorded and fail at Apply.

**A second tap hides the popup; a held key does not.** The hotkey toggles:
pressed while the popup is hidden it summons it, pressed while the popup
is in front it hides it through the path Esc takes (Keep open ends too),
and pressed while the popup is up but behind the work (kept open) it
brings it to the front. Every press and release reaches the one handler
in `lib.rs` (`with_handler`), which routes `Pressed` to `paste::on_hotkey`
and `Released` to `paste::note_hotkey_released`; the release arrives on
`global-hotkey`'s polling thread, so what it sets is an atomic and the
handler touches no window on that event. The repeat guard and the reasons
for it are in *The paste pipeline*, step 1.

## Theming

**Two axes: a theme and a mode.** The theme is a palette with a light and
a dark side; the mode picks the side. Settings → Appearance has Theme
(Instrument, the default, Indigo, Clay, Graphite or Plum) as a select and Mode (System / Light
/ Dark) as a segmented control, next to density, font and scale, where the
other appearance choices already were; the sidebar used to carry a Light /
Dark toggle in its footer, permanent real estate for a choice made once.
System is the default mode for a fresh install and follows Windows live
(`resolveTheme` in `ui/core.js` turns the saved preference and the
`prefers-color-scheme` match into the class; `applyPrefs` listens for the
OS switching). An explicit choice saved by an older build stays what it
was, and the legacy "sand"/"sundown" values still read as dark. Instrument
is the theme every install had before there was a choice: a config without
the field reads as Instrument (`resolvePalette`), so an upgrade changes
nothing. In config.json and localStorage the mode is still `theme` and
the theme is `palette`, the names from before there was a second axis;
renaming the key would have meant a migration for a label. With the footer
gone and the "Prompts" heading with it (the window is Promptline and the
list is visibly prompts; the landmark keeps its name through
`aria-label`), the sidebar is search, Display and the Settings gear on one
row, then New and the tree, which runs to the window's foot; the bar above the pane
is the open prompt's crumb line, and there is no bar while an overview
or Settings is in the pane. Until 2026-10-10 the gear stood alone
in that bar and the crumbs were the editor's first line; the user wanted
the crumbs up there and the gear out of the pane's way. It sat at the
sidebar's foot, on a bar that held nothing else, until 2026-12-30, when
the user moved it up beside Display.

`.dark` on `<html>` swaps CSS custom properties. It also sets `color-scheme`,
which is what makes native UI the webview paints itself — scrollbars, `<select>`
popups, form controls — follow the theme. Tokens alone leave those light.
`data-theme` on `<html>` picks the palette the same way: `design/tokens.json`
is Instrument, `design/indigo.tokens.json` is Indigo,
`design/clay.tokens.json` is Clay, `design/graphite.tokens.json` is Graphite
and `design/plum.tokens.json` is Plum, the same format
and the same contrast floors, rendered by `npm run tokens` into regions
under `:root[data-theme="<id>"]` and `:root[data-theme="<id>"].dark`
(the attribute outranks `.dark` alone, so each theme keeps both modes).
Indigo is the AI Chat UI Pro look: a near-black ground, indigo as the one
accent, 10 px controls and 14 px cards. Clay (2026-10) is the look of the
Claude desktop app's sidebar: a near-black, neutral ground with warm
off-white text, a grey selection rather than a tinted one, clay as the one
accent and the primary button's fill, 8 px controls; its light side is
derived on ivory, since the reference was dark only. Clay keeps the
clipboard chip blue, the reference's one other colour, so the three
placeholder kinds stay apart from the accent.
Graphite (2026-11, chosen from five candidates put to a vote) has no hue of its
own: greys, with pure white or black as the accent. Colour is left only
where it means something (danger, warning, success, the placeholder kinds, a
tag's hue), and with `chip-tint` at 0% tags are outlines with no fill.
Plum (2026-12, one of November's five candidates, picked by the
maintainer for December) is an aubergine ground with rose as the one
accent and the primary button's fill, the softest corners of the set
(12 px controls); the light side is the same hues on blush white. Its
config chip is violet rather than the orchid the other themes keep,
which would sit too close to the rose.
Three things differ between the
themes beyond colours, each a token so the components stay one definition:
the search boxes' radius (`radius-search`, a pill in Indigo), how much of
a tag's hue a resting chip's ground and edge carry (`chip-tint` and
`chip-edge`, the `mix` section; Indigo's chips are tint plus edge, the
file's state pills), and the ground under the popup's hover card
(`code-ground`, the file's code block). The one exception is the sidebar's
New button: Instrument keeps it a dashed outline, because the accent is
text only there, Indigo fills it, because the file leads with a filled
primary, and Clay draws it as a plain row with the hover grey under the
pointer, as the reference draws its own New; a `data-theme` rule per
theme in `index.css` does that, not a token. Graphite and Plum have no
rule and keep Instrument's dashed outline. A
theme never chooses the font: Inter ships beside Outfit under Font, and
picking Indigo leaves the font where it was.

**Fonts are a choice of their own, in two settings.** Font sets the UI
face (`--app-font`); Code font, added on 2026-11-30, sets the monospace
face of everything a person types or presses, the kbd keys, placeholder
tokens, the clipboard strip and previews (`--app-mono`, which
`--font-mono` reads, with the old stack as its fallback). Both are saved in
`config.json` (`font`, `codeFont`) and mirrored to `localStorage` like the
other preferences. Every font Promptline ships is bundled, never fetched:
the webview's policy allows fonts from the app alone. On 2026-11-30 the
user picked from a list of OFL fonts, each previewed in the
`@fontsource-variable` package the app would bundle: seven UI faces (DM
Sans, Noto Sans, Onest, Red Hat Text, Sora, Urbanist, Work Sans) and two
code faces (JetBrains Mono, Source Code Pro). Code font's default is the
stack the app always had, Cascadia where Windows Terminal installed it,
then Consolas, so nothing changes until it is picked; the other two
ship with the app. A face's files load only once something on screen
uses it, so an unpicked font costs installer bytes and nothing else.

Three things are tokens on purpose and not literals, because each failed in
the theme it was not tuned for: the placeholder-kind colours
(`--param-builtin/-field/-config`, darker in light so chip text clears 4.5:1
on white), the segmented controls (`--segment-track/-active`, a raised tile in
dark instead of a hole), and the popup's floating shadows (`--shadow-pop`,
navy in light, black in dark). Focus is one colour (`--focus`) through one
utility (`focus-ring`, keyboard focus only). Tag hues stay dark-tuned in
`ui/core.js`; a chip sets `--tag` and the `tag-text` / `tag-tint` utilities
darken or fade it per theme — a `var(--tag)` inside a `:root` token would
resolve at `:root`, where `--tag` is unset.

**Every size is in rem, so Settings' UI scale reaches it.** The scale sets
the root font size; `text-ui` (13px at 100%, the body) was a literal
`13px`, so row titles, the search box and group headers stayed put at 125%
while the 12px first line grew to 15px and the 16px pack headers to 20px.
It and `text-micro` (11px: chips, key caps, the popup's hint bar, the `xs`
button) are the two named steps below Tailwind's `sm`; there is no
`text-[11px]` or `text-[13px]` anywhere. Pack and group titles in both
trees are `text-sm` (14px, the step above the body) at 600 and 500 since
2026-10-22, when the user found them lost among the 13px rows; they were
the body size from 2026-10-10, when the two trees became one, and before
that the popup's were `text-base` at 700 (0.2.22 to 2026-10-10), the
largest text in the popup above the prompt titles the window is for,
which is why the step is one and not three.
The `{N}` badge on a row is on the fill-in tint (it counts fill-ins) rather
than the warn tint, whose text read 4.1:1 on its 15% ground in light; and
a tag's text on a dark surface is the hue lifted a fifth towards white
(`tag-text-dark`), since the raw hues clear 4.5:1 on the page but not on
the Selection tint the selected row carried until 2026-10-10, where the
first row always sat; the lift stays. A confirmation
in the popup's strip (copied, saved, restored) is Success text with no
fill, as every confirmation in `DESIGN.md`; notes (undo offered, press Esc
again) keep the neutral fill.

What a prompt looks like in a list is drawn by one module for both windows,
`src/components/prompt-bits.tsx`: the key cap, the underline that marks a
search match, the token preview (popup hover card, fill-in form, overview
card), and the Chip. Every small label is a Chip — #tags,
`{placeholders}`, the `{N}` and `+N` badges, add-suggestions, the sidebar's
search scope, the import badges — and its whole look is the `chipVariants`
table there: a `tone` for what it is, a `size` for where it sits (16px in a
row, 20px beside an editor input, inline in wrapping text). There were
thirteen hand-styled versions once, in three text sizes and three weights,
and they drifted. A difference between chips belongs in that table, never at
a call site. Two lookalikes stay apart on purpose: a key cap is a key, not a
label, and the sidebar's search-box chip draws under the input's text, so it
cannot take padding.

The rest of what both windows draw follows the same rule, one definition
each: the preview box (`PREVIEW_BOX`, grey, 13px), a pack or group's `Count`
(the bare number), key combinations (`Keys`, one cap per key), menus
(`components/menu-styles.ts`: the popup's panel for the context menus too),
fields (`components/field.tsx`: every input, textarea and select filled and
borderless; the two search boxes are the bordered exception, being the field
each window is built around), the segmented control, and the two heading
roles (`section-title` on a manager panel, `section-label` over a run of
items in a list or menu). Hover is `--hover` grey everywhere; the accent
marks what is selected and nothing else.

## Windows-specific code

Confined to `platform.rs`: `foreground_window`, `focus_window`,
`input_block`, `send_ctrl_v`, `send_enter`, `left_button_down`, `open_url`,
the foreground hook Keep open follows (`track_foreground`,
`last_foreign_window`), the clipboard's privacy marks (`clipboard_marks`,
`clipboard_sequence`), the session-end subclass (`on_session_end`), the
AltGr layout probe (`altgr_char_for`), the Startup-page read
(`startup_entry_off`), and the AUMID and toast (`claim_app_id`,
`show_toast`). Everything else is meant to be portable; what isn't yet
is the Explorer call in `commands.rs` and two ungated `hwnd()` calls in
`paste.rs`.
A macOS port reimplements that file (CGEventPost, plus the Accessibility
permission) and those three calls.

The rest of the crate is split by concern, each file with its own tests:
`store.rs` (the data files: atomic writes, typed loads and quarantine, the
revision, the intent-level merges, notices), `packs.rs` (pack metadata and
paths, the reconciler, the file sync, adoption, retirement, the pack
commands' pure halves), `commands.rs` (what the webviews invoke, the
hotkey parser included), `paste.rs` (`show_popup`, `paste_snippet`, the
clamp, the popup's hide paths), `update.rs` (the update check, its loop,
toast and offer), `migrations.rs` (the v1
folder, the pre-0.2.9 data folder, the v2 snippet shape, the
default-hotkey pin), and `lib.rs` (`AppState`,
the tray, the window events, `run`). One `first_free` numbers every file
series (retired, quarantined, generated and pack files) and one
`since_epoch` stamps every time; both used to be written out per call
site. `AppState` also caches `popup_seen`, so a hotkey press no longer
parses `config.json` to learn whether it is the first.

**What the webview may point Rust at.** `read_pack_file` and
`show_in_folder` take a path from the frontend and admit it only when it
canonicalises to a file under the data folder (`path_within`, so `..` and
junctions can't escape), or when it is exactly, as a string, the `link`
some pack holds (`is_linked_path`): a link admits that one file and nothing
beside it, and a link is only ever made through Rust's Open dialog
(`link_pack_file`); every path the frontend can know comes from there. `open_data_dir` (Settings → "Open folder") takes no path at all:
it opens the data folder itself, the one place the library, the packs and
the log file all are. `open_url` opens only the addresses listed in
`OPENABLE_URLS` (today the two behind Settings → About's "Buy me a
coffee" and "Report a bug", the second GitHub's new-issue form with
`?template=bug_report.md`; the scheme's case doesn't matter, the rest must
match exactly, so another repository, template or query is refused) and refuses
anything else, then hands the listed string to `ShellExecuteW` as one
string, where the earlier `explorer <url>` let explorer parse the string
as its own command line. None of this matters
unless the bundle is compromised, which is the case it is for.

One oddity lives outside it: the popup hides on blur, but starting a
border-resize drag on an undecorated window *is* a blur, which would slam the
window shut mid-drag. `is_resize_drag` recognises the case — left button held,
cursor on or just outside the frame — and reclaims focus instead of hiding.

## Tests

```sh
npm test           # tests/*.test.js under node --test (see below)
npm run test:e2e   # e2e/popup.spec.ts and e2e/manager.spec.ts, both windows in Chromium on the fake backend
npm run test:rust  # the storage layer and its policies (see below)
npm run typecheck  # tsc over both windows, the Vite config and e2e/
```

`npm test` runs every `tests/*.test.js`; two of them guard the seams.
`tests/core.test.js` covers `ui/core.js`:
placeholders, fuzzy search and ranking, pack parsing, the rules the two
windows share (`defaultPackFor`, `removeParamToken`, pins). `tests/mock.test.js`
checks command parity: it scans `src/**` for every `invoke("…")`, `lib.rs`
for the `generate_handler![…]` list (each entry named by its module,
`commands::get_snippets`) and `src/lib/dev-mock.ts` for the
commands the fake backend answers, and fails when the three disagree — a
command the UI calls but the mock ignores hides a whole flow from the
browser walk, and one Rust never registered fails at runtime.
`tests/interface.test.js` checks that `ui/core.js`'s exports equal
`PromptlineCore` in `src/lib/core.ts`; `tests/tokens.test.js` covers the
token pipeline; the rest pin the README, the site, the release, clip and snapshot
scripts and the Generate dialog's instruction.

`npm run test:rust` is around 100 tests, each beside the module it covers
(`store.rs`, `packs.rs`, `commands.rs`, `paste.rs`, `migrations.rs`,
`update.rs`, `platform.rs`, with
the scratch folder and sample snippet they share in `lib.rs`), covering the
storage layer end to end: `write_atomic` (temp file, rename, nothing left behind),
loading with the missing / unparseable / I/O-error split and the byte-exact
quarantine of an unreadable file, the snippet and config migrations with
every field serde-defaulted (including a config without a hotkey), the
intent-level merges (`update` keeps what the popup owns, `patch` changes only
what is given, `add` replaces a duplicate id, `delete` reports change), the
pin stamp, pack filename sanitising and reserved Windows device names, pack
file adoption and write-only-when-changed, drafts backing no pack and a
draft-only file being emptied, `rename_pack` moving metadata and prompts
together and treating case variants as taken, the pack commands' pure halves
(lock finds or makes metadata, remove names the file to retire, a new name
is refused when it reads as an existing pack's, backing records the file),
the data-dir move from
`com.promptline.app` rewriting pack paths, and the starter pack's ids.

`npm run test:e2e` is the UI wiring, under Playwright: `e2e/popup.spec.ts`
and `e2e/manager.spec.ts` open each window at its real size against the
fake backend (`?mock`, the same `src/lib/dev-mock.ts` a manual browser walk
uses) and drive it the way a user does, through roles, names and keys. The
popup's cases follow "The paste pipeline": search tiers, `#tag`, Enter and
Ctrl+Enter and what `paste_snippet` was asked, the `"copied"` answer, the
double-Enter guard, the fill-in form and its empty-field button, Escape's
ladder, `paste-failed` staying until Esc, the action panel's armed delete
and the bare-U undo, Ctrl+N's title. The manager's follow "Shape": the
tree's counts and its single tab stop, folding, the editor's autosave
caption and one `update_snippet`, Ctrl+F and the `#tag` / `>group` filter,
the overview and Escape going up, Settings and the theme preference, New →
Pack and New → Prompt, delete-with-Undo through `save_snippets`, the
update offer (its title, notes and buttons, Install asking `install_update`,
Later silencing through `dismiss_update`, and the About card still
offering it afterward), the manual check finding a version and finding none, and the
automatic-check switch through `set_update_check`. What
the backend was asked is read from `window.__mock.calls`, so a case can
say what would have been pasted without a paste happening.

The split reflects what is worth testing: pure functions and file-level
policies with real edge cases, and the two windows' own decisions through
the fake backend. What only Rust and Windows do — the paste itself, the
hotkey, window focus, file dialogs — is verified by running the app
(`CLAUDE.md`, "Verifying UI changes").
