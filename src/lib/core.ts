// Bridge to the shared UMD core (ui/core.js) — pure logic used by the legacy
// UI, the node:test suite, and this React app. Importing the file registers
// window.PromptlineCore as a side effect; this module re-exports it typed.
import "../../ui/core.js"

export interface Snippet {
  id: string
  title: string
  text: string
  tags: string[]
  pack: string
  /** Group within the pack; empty = ungrouped */
  group: string
  uses: number
  pinned: boolean
  /** When this prompt was pinned (ms since epoch); 0 = not pinned, or a legacy pin */
  pinnedAt: number
  configValues: Record<string, string>
  /**
   * Auto paste: press Enter after pasting it (the editor's toggle under the
   * prompt). Personal state like `pinned`: never in a pack file, export or
   * import. Absent while off (Rust leaves it out of snippets.json).
   */
  autoEnter?: boolean
}

/** What every snippet command returns: the library and the revision it was read at */
export interface Library {
  snippets: Snippet[]
  revision: number
}

/** The fields the manager's editor owns; see `SnippetEdit` in lib.rs */
export type SnippetEdit = Pick<Snippet, "title" | "text" | "tags" | "pack" | "group" | "configValues">

/** What the popup changes; see `SnippetPatch` in lib.rs */
export type SnippetPatch = Partial<Pick<Snippet, "pinned">>

/** A refused write, typed; see `StoreError` in lib.rs */
export type StoreError = { kind: "stale"; revision: number } | { kind: "failed"; message: string }

export const isStoreError = (e: unknown): e is StoreError =>
  typeof e === "object" && e !== null && "kind" in e

export type TokenPart =
  | { type: "text"; value: string }
  | { type: "builtin" | "field" | "config" | "bad"; name: string; raw: string }

export interface PackMeta {
  name: string
  locked: boolean
  path?: string
  /** The swatch on its header: a `PackColor` id; absent while unset. Personal state like `locked`. */
  color?: string
  /** The file in the user's project this pack follows (link_pack_file), absolute; never written by the app. Personal state. */
  link?: string
}

/** One of the colours a pack can take: a theme token, named (`PACK_COLORS` in ui/core.js) */
export interface PackColor {
  /** What config.json stores */
  id: string
  /** The menu's word for it */
  label: string
  /** The token in design/tokens.json */
  token: string
  /** The CSS variable that token renders to, what the swatch is filled with */
  cssVar: string
}

export interface ParsedQuery {
  text: string
  tags: string[]
  packs: string[]
  groups: string[]
}

/** The manager's list order: pins first by use or title, or the array order itself */
export type OrderBy = "uses" | "title" | "custom"

/** One pack of the library tree: its ungrouped run, then its groups in first-appearance order */
export interface PackNode<T> {
  name: string
  /** Every prompt in the pack, grouped or not */
  count: number
  ungrouped: T[]
  groups: { name: string; items: T[] }[]
}

/** The sidebar's closed packs (names) and groups (groupKeys) */
export interface Folds {
  packs: ReadonlySet<string>
  groups: ReadonlySet<string>
}

/**
 * One row of the sidebar's tree as drawn. `key` is what the roving focus
 * remembers and what the row's data-key carries; `parent` is the key Left
 * moves to.
 */
export type TreeRow =
  | { key: string; kind: "pack"; name: string; count: number; level: 1; expanded: boolean; hasChildren: boolean; parent?: undefined }
  | { key: string; kind: "group"; pack: string; group: string; count: number; level: 2; expanded: boolean; hasChildren: boolean; parent: string }
  | { key: string; kind: "prompt"; id: string; level: 1 | 2 | 3; parent?: string }

/** Characters of one kind that render as nothing or reorder what is shown, and how many */
export interface HiddenFound {
  kind: "tag" | "bidi" | "control" | "invisible"
  count: number
}

/** One prompt of an import under review: where it goes, whether the library has it, what it hides, whether it is ticked */
export interface ImportRow extends ParsedPrompt {
  packName: string
  dupe: boolean
  /** The linked pack under review already has it: shown, never added */
  held: boolean
  /** Its text is that of a prompt the linked pack has under this title, edited: that prompt's id, or "" */
  replaces: string
  /** The other pack that has it, when the linked pack under review doesn't, or "" */
  elsewhere: string
  hidden: HiddenFound[]
  include: boolean
}

/** What an import adds (`C.curateImport`); `replaces` is the prompt it updates in place */
export type ImportPrompt = Pick<Snippet, "title" | "text" | "tags" | "pack" | "group"> & { replaces?: string }

/** What `C.undoImport` needs to take an import back out */
export interface ImportUndo {
  changed: { before: Snippet; after: Snippet }[]
  added: Snippet[]
}

/**
 * A linked pack file's state (`C.linkedFileState`): `missing` is the
 * manager's own, when the file can't be read at all. `note` is the line
 * shown under the path.
 */
export interface LinkedFileState {
  status: "current" | "changed" | "unreadable" | "missing"
  fresh: number
  note: string
}

/** The modifier flags and key of a keydown, as the hotkey recorder reads them */
export type HotkeyEvent = Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "key">

/** A removed item and the index it sat at, for Undo */
export interface Removed<T> {
  item: T
  index: number
}

export interface FuzzyResult {
  score: number
  indices: number[]
}

/** A prompt as it appears in a pack file, after parsing */
export interface ParsedPrompt {
  title: string
  text: string
  tags: string[]
  group: string
}

export interface ParsedPack {
  name: string
  prompts: ParsedPrompt[]
}

/** Result of `diagnosePack`: a discriminated union, so `packs` needs no `!` */
export type PackDiagnosis =
  | { ok: true; packs: ParsedPack[] }
  | { ok: false; code: "empty" | "not-json" | "malformed" | "wrong-shape"; message: string }

// Hand-written against ui/core.js. tests/interface.test.js parses the member
// names out of this block and checks them against the module's exports, so
// a renamed or added export fails `npm test` instead of both windows at
// runtime; the signatures themselves are still by hand (audit M14). Keep one
// member per line, name first.
export type RowIconName = "clipboard-empty" | "pin" | "asks" | "clipboard" | "plain"

interface PromptlineCore {
  /** The built-in placeholder names: clipboard, date, time */
  RESERVED: readonly string[]
  /** Lowercase letters, digits and `_`, never starting with a digit */
  isValidParam: (name: string) => boolean
  tokenize: (text: string) => TokenPart[]
  customFields: (text: string) => string[]
  /** Another copy of a field with its own value: the next free `<stem>_<n>`, from 2 */
  nextCopyName: (name: string, text: string) => string
  dropNumberedCopies: (names: Iterable<string>) => string[]
  /** The field and config names these prompts use, most used first; `config` = mostly written {{name}} */
  usedPlaceholders: (snippets: Pick<Snippet, "text">[]) => { name: string; config: boolean }[]
  removeParamToken: (text: string, name: string) => string
  /** The text with a token put over [start, end), spaced from the tokens (or, appended, the word) beside it */
  insertToken: (text: string, start: number, end: number, token: string, appended?: boolean) => { text: string; caret: number }
  /** The one replacement that turns `from` into `to` */
  textChange: (from: string, to: string) => { start: number; end: number; insert: string }
  configNames: (text: string) => string[]
  expandConfig: (text: string, values?: Record<string, string>) => string
  downgradeUnsetConfig: (text: string) => string
  configValue: (configValues: Record<string, string> | null | undefined, name: string) => string
  requiredInputs: (snippet: Pick<Snippet, "text" | "configValues">) => string[]
  /** Substitute runtime {field} values literally (safe for `$` patterns) */
  fillFields: (text: string, values?: Record<string, string>) => string
  /** The fill-in form's Enter: the next empty field after `from`, or -1 to submit */
  nextEmptyField: (fields: string[], values: Record<string, string> | null | undefined, from: number) => number
  /** {date} and {time} from `now` (the clock when omitted) */
  expandBuiltins: (text: string, now?: Date) => string
  fuzzyScore: (query: string, target: string) => FuzzyResult | null
  /** How well a prompt body answers a query: contiguous, or every word a word-prefix. Lower is better; null is no match. */
  bodyScore: (query: string, text: string) => { score: number } | null
  /** A body-only search hit, as a row shows it: the body on one line from just before the first hit, and what to underline; null when the body didn't match */
  bodyExcerpt: (query: string, text: string, lead?: number) => { text: string; indices: number[] } | null
  /** The title "+ New" gives a draft; with an empty body and no uses it is swept at startup */
  DRAFT_TITLE: "New prompt"
  /** An untouched "+ New" draft: the manager's to finish, never the popup's to paste */
  isEmptyDraft: (snippet: Pick<Snippet, "title" | "text" | "uses">) => boolean
  /** The popup's list order: filters, then pins/uses or title>tag>body fuzzy tiers */
  rankSnippets: (query: string, snippets: Snippet[]) => { s: Snippet; indices: number[] | null }[]
  /** The Ctrl+1..5 slots: the first `max` (5) ranked entries that are on screen; drafts never */
  slotEntries: <E extends { s: Pick<Snippet, "id" | "title" | "text" | "uses"> }>(ranked: E[], visibleIds: Iterable<string>, max?: number) => E[]
  /** Title split into code-point runs marked hit/miss from UTF-16 match indices */
  highlightSegments: (title: string, indices: number[] | null) => { text: string; hit: boolean }[]
  parseQuery: (raw: string) => ParsedQuery
  /** `@name`, or `@"two words"` when the name has whitespace */
  filterTerm: (prefix: "#" | "@" | ">", name: string) => string
  matchesFilters: (snippet: Pick<Snippet, "tags" | "pack" | "group">, query: Pick<ParsedQuery, "tags" | "packs" | "groups">) => boolean
  /** The sidebar filter: filter terms, then every free-text word in title, tags, pack, group or body */
  matchesQuery: (snippet: Pick<Snippet, "title" | "text" | "tags" | "pack" | "group">, query: ParsedQuery) => boolean
  TAG_COLORS: Record<string, string>
  tagColor: (tag: string) => string
  /** The colours a pack's header swatch can take, each a theme token */
  PACK_COLORS: readonly PackColor[]
  /** The colour behind a stored id; null for none and for an id this build doesn't know */
  packColor: (id: string | null | undefined) => PackColor | null
  stripFences: (raw: string) => string
  /** Throws on garbage; prefer `diagnosePack` for user-facing errors */
  parsePacks: (raw: string) => ParsedPack[]
  diagnosePack: (raw: string) => PackDiagnosis
  /** Whether an agent's file holds a pack with prompts that differs from `baseline`, what it held when made */
  agentFileReady: (raw: string, baseline: string) => boolean
  /** Where a new prompt goes: last used → default → first unlocked → "Unsorted" */
  defaultPackFor: (lastPack: string | null, names: string[], isLocked: (name: string) => boolean, defaultPack: string) => string
  /** Whether pinning `ids` fits under `max`, counting only newly pinned rows */
  pinPlan: (snippets: Pick<Snippet, "id" | "pinned">[], ids: Iterable<string>, max: number) => { ok: boolean; already: number; toPin: number; room: number }
  /** Pin or unpin one snippet, stamping the pin order that Ctrl+1..5 follows */
  withPin: <T extends Pick<Snippet, "pinned" | "pinnedAt">>(snippet: T, pinned: boolean, now?: number) => T
  /** Shareable pack JSON; group only when set, never personal state */
  packToJson: (name: string, prompts: Pick<Snippet, "title" | "text" | "tags" | "group">[]) => { name: string; prompts: { title: string; text: string; tags: string[]; group?: string }[] }
  removeByIds: <T extends { id: string }>(list: T[], ids: Iterable<string>) => { kept: T[]; removed: Removed<T>[] }
  restoreRemoved: <T extends { id: string }>(list: T[], removed: Removed<T>[]) => T[]
  /** A copy of `list` in the manager's order; "custom" keeps the array order */
  sortPrompts: <T extends Pick<Snippet, "title" | "uses" | "pinned">>(list: T[], orderBy: string) => T[]
  /** Pack names A–Z, or in the `arranged` order (the registry's) with any other after it A–Z */
  orderPacks: (names: string[], arranged: string[] | null) => string[]
  /** `order` with `name` moved before `target`, or after it when `after` */
  movePack: (order: string[], name: string, target: string, after: boolean) => string[]
  /** `list` (in display order) with `group` swapped past its neighbour in `pack`; null at the edge */
  moveGroup: <T extends Pick<Snippet, "pack" | "group">>(list: T[], pack: string, group: string, dir: -1 | 1, defaultPack: string) => T[] | null
  /** Packs in `packNames` order (every one, even empty; others after by name) with their groups and prompts, in the given row order */
  packTree: <T extends Pick<Snippet, "pack" | "group">>(snippets: T[], packNames: string[], defaultPack: string) => PackNode<T>[]
  /** A group's identity: its pack and its label */
  groupKey: (pack: string, group: string) => string
  /** Each group's place in its pack (first appearance in the library array), keyed by `groupKey` */
  groupOrder: (snippets: Pick<Snippet, "pack" | "group">[], defaultPack: string) => Map<string, number>
  /** The library in the order the sidebar draws it (sorted, by pack when grouped); "custom" is the array itself */
  displayOrder: <T extends Pick<Snippet, "title" | "uses" | "pinned" | "pack" | "group">>(snippets: T[], orderBy: OrderBy, grouped: boolean, packNames: string[], defaultPack: string) => T[]
  /** `list` with prompt `id` moved before `targetId` (after it when `after`), taking the target's group when `adoptGroup`; null when either id is missing */
  placePrompt: <T extends Pick<Snippet, "id" | "group">>(list: T[], id: string, targetId: string, after: boolean, adoptGroup: boolean) => T[] | null
  /** The tree without the prompt being dragged, and where it sat; null when it isn't there */
  liftPrompt: <T extends Pick<Snippet, "id" | "pack" | "group">>(tree: PackNode<T>[], id: string) => { tree: PackNode<T>[]; home: { pack: string; group: string; index: number } } | null
  /** Where a sorted list puts the prompt among `items` */
  landingIndex: (items: Snippet[], prompt: Snippet, orderBy: string) => number
  /** Every row of the grouped sidebar in order, folds applied (a search holds them all open) */
  treeRows: (tree: PackNode<Pick<Snippet, "id">>[], folds: Folds, searching: boolean) => TreeRow[]
  /** `base`, then `base 2`, `base 3`, … : the first not in `taken`, case-insensitively */
  freeName: (base: string, taken: string[]) => string
  packNamed: (names: string[] | undefined, name: string) => string
  /** The groups in a pack, each once, A–Z */
  groupsIn: (snippets: Pick<Snippet, "pack" | "group">[], pack: string, defaultPack: string) => string[]
  /** Every tag in the library, most used first */
  tagsByCount: (snippets: Pick<Snippet, "tags">[]) => string[]
  /** An import's review rows: a prompt the library already has (same title and text) is a dupe, unticked; one with hidden characters starts unticked too */
  importRows: (packs: ParsedPack[], library: (Pick<Snippet, "title" | "text"> & Partial<Pick<Snippet, "pack" | "id">>)[], targetPack?: string) => ImportRow[]
  /** Whether a row holds something the library, or the linked pack, doesn't have yet */
  offersImport: (row: Pick<ImportRow, "dupe" | "held" | "replaces">) => boolean
  /** The ticked rows as prompts to add, renamed into `targetName` when given, minus those bound for a locked pack */
  curateImport: (rows: ImportRow[], isLocked: (pack: string) => boolean, targetName?: string, packNames?: string[]) => { prompts: ImportPrompt[]; skippedLocked: number }
  /** The library with an import's updates in place and its additions at the end */
  applyImport: (list: Snippet[], prompts: ImportPrompt[], newId: () => string) => { list: Snippet[]; undo: ImportUndo }
  /** Take an import back out of the library as it is now, leaving what was edited since */
  undoImport: (list: Snippet[], undo: ImportUndo) => Snippet[]
  /** What a pack's linked file holds against the library: prompts to review, up to date, or why it can't be read */
  linkedFileState: (raw: string | null | undefined, library: (Pick<Snippet, "title" | "text"> & Partial<Pick<Snippet, "pack" | "id">>)[], pack?: string) => LinkedFileState
  /** Tag characters, bidi controls, control characters and invisibles in `text`, by kind; [] when there are none */
  hiddenChars: (text: string | null | undefined) => HiddenFound[]
  /** "14 tag characters and 2 direction controls" */
  describeHidden: (found: HiddenFound[]) => string
  /** A keydown's key in the hotkey vocabulary (" " is "space"), or null for one the parser has no name for */
  hotkeyKeyName: (key: string | undefined) => string | null
  /** The combination a keydown stands for ("ctrl+shift+v"), or null: no key, a modifier alone, no modifier, or an unnameable key */
  hotkeyFromEvent: (e: HotkeyEvent) => string | null
  /** `text` with bidi and control characters shown as ⟨RLO⟩, ⟨ESC⟩…, so a preview reads them instead of obeying them */
  revealControls: (text: string | null | undefined) => string
  /** A field's label to the user: "standing_instructions" as "Standing instructions", "goal_2" as "Goal 2" */
  fieldLabel: (name: string | null | undefined) => string
  /** How many lines `text` has, a trailing newline not counted; 0 when empty */
  lineCount: (text: string | null | undefined) => number
  /** The clipboard as the popup's panel shows it: its lines (as `lineCount` counts them) with controls revealed, at most `max` (400); `total` is how many there are */
  clipboardLines: (clip: string | null | undefined, max?: number) => { lines: string[]; total: number }
  /** What a preview shows for {clipboard}: one line, controls revealed, cut at `max` (240), or "(clipboard is empty)" */
  clipboardPreview: (clip: string | null | undefined, max?: number) => string
  /** A clipboard of two or more lines with text: its first and last such lines, each as `clipboardPreview` shows text, the number of lines between them, and `lineCount`; null otherwise */
  clipboardEnds: (clip: string | null | undefined, max?: number) => { head: string; tail: string; between: number; total: number } | null
  /** Columns a line's leading spaces and tabs take, tabs at `tabSize` (4) */
  indentColumns: (line: string | null | undefined, tabSize?: number) => number
  /** The one icon a popup row shows: a hole first, then the pin (not under the Pinned heading), then the kind */
  rowIcon: (row: { pinned: boolean; asks: boolean; clip: boolean }, clipEmpty: boolean, underPinned: boolean) => RowIconName
  /** What a paste would produce, minus the fill-in form: config and built-ins expanded, the clipboard substituted, {field}s kept */
  expandForCopy: (text: string, configValues: Record<string, string>, clip: string | null | undefined, now?: Date) => string
  /** Ctrl+N's pre-filled title: the first line, cut at a word boundary within `max` (40); "" when empty */
  titleFromClipboard: (text: string | null | undefined, max?: number) => string
  /** A tag as stored: lowercase, nothing outside [a-z0-9_-] */
  normalizeTag: (raw: string) => string
  /** "1 prompt", "2 prompts"; pass the plural for an irregular word */
  plural: (n: number, word: string, pluralWord?: string) => string
  resolveTheme: (pref: string | null | undefined, systemDark: boolean) => "light" | "dark"
  /** The saved palette as `data-theme` on <html>: "indigo", "clay", "graphite" or "plum", or "instrument" for anything else */
  resolvePalette: (pref: string | null | undefined) => "instrument" | "indigo" | "clay" | "graphite" | "plum"
  /** The dragged sidebar width clamped to 13rem..min(32rem, window − 18rem); width null keeps the CSS default */
  sidebarWidth: (saved: string | number | null | undefined, windowWidth: number, rem: number) => { width: number | null; min: number; max: number }
  fmtHotkey: (combo: string) => string
  /** Release notes (markdown) as blocks for the update offer: ### headings, - items, paragraphs; inline marks and link targets dropped */
  releaseNotesBlocks: (markdown: string | null | undefined) => { kind: "heading" | "item" | "text"; text: string }[]
}

export const C = (window as unknown as { PromptlineCore: PromptlineCore }).PromptlineCore
