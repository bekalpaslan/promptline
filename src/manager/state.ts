import { createContext, useContext } from "react"
import { C, type LinkedFileState, type OrderBy, type PackMeta, type Snippet, type SnippetEdit } from "@/lib/core"
import type { UpdateInfo, UpdateState } from "@/lib/update"

export { DEFAULT_PACK, MAX_PINS } from "@/lib/library"

export interface Prefs {
  theme: string // the mode: "system" | "light" | "dark" (legacy "sand"/"sundown" map to dark)
  palette: string // the theme: "instrument" | "indigo" | "clay" | "graphite" | "plum" (lib/prefs.ts PALETTES)
  density: string
  scale: string
  font: string // id into FONTS (lib/prefs.ts)
  codeFont: string // id into CODE_FONTS (lib/prefs.ts)
}

/** Extras a delete can carry so Undo brings back everything it removed. */
export interface DeleteOpts {
  /** A pack's metadata (lock flag, colour) to restore with its prompts (set_pack_locked, set_pack_color); its file is re-created */
  pack?: PackMeta
}

/** A pack, or a group in one, selected in the sidebar and shown in the pane */
export interface LibraryFocus {
  pack: string
  group?: string
}

/**
 * What the pane beside the sidebar shows: a prompt in the editor (or the
 * empty state when none is open), the overview of a pack or group that
 * was selected in the sidebar, or, in the sidebar's One list display, the
 * overview of every prompt. The sidebar itself never goes away.
 */
export type View = { kind: "prompt" } | { kind: "overview"; focus: LibraryFocus } | { kind: "all" }

// Groups are labels on prompts, scoped to a pack; this is their identity key
// (core's, so the sidebar's rows and the folds agree on it)
export const groupKey = C.groupKey

/** Which surface draws a rename field: the sidebar's row or the overview's heading */
export type Surface = "sidebar" | "overview" | "editor" | "settings"
/** A pack name (or a groupKey) open for typing, on one surface */
export interface Renaming {
  name: string
  surface: Surface
  /** Just created under a placeholder name: committing the field is what announces it */
  fresh?: boolean
}

/**
 * Whether the library has arrived: the pane shows nothing until it has,
 * and says so when it couldn't, rather than offering the empty-library
 * start to someone whose prompts are on disk but unreadable
 */
export type LibraryState = "loading" | "ready" | "failed"

export interface ManagerApi {
  snippets: Snippet[]
  libraryState: LibraryState
  packMeta: PackMeta[]
  activeId: string | null
  selection: Set<string>
  /** The registered hotkey as Rust stores it; null until get_config has answered */
  hotkey: string | null
  prefs: Prefs
  view: View
  /** Show a pack's or a group's prompts in the pane; the prompt selection clears */
  openOverview: (focus: LibraryFocus) => void
  /** Show every prompt in the pane (the One list display's overview); the prompt selection clears */
  openAll: () => void
  /**
   * The sidebar's Display: packs (true) or one list (false); persisted in
   * localStorage. Owned here because the pane follows it: in one list there
   * are no pack titles to select, so the overview is of every prompt.
   */
  grouped: boolean
  setGrouped: (on: boolean) => void
  /**
   * The sidebar's filter text, owned here so the overview can show only the
   * hits: the two used to disagree in one frame (two rows in the tree, all
   * twelve cards in the pane)
   */
  query: string
  setQuery: (query: string) => void
  /** How the sidebar and the overview order prompts; persisted in localStorage */
  orderBy: OrderBy
  setOrderBy: (order: OrderBy) => void
  isLocked: (name: string) => boolean
  packNames: (extra?: string) => string[]
  allTags: () => string[]
  /**
   * Replace the snippet list and persist it (save_snippets). Refused if the
   * library changed on disk since it was loaded (the popup wrote): the
   * manager then reloads, shows an error, and rejects — the caller's change
   * was not applied and must be redone. Pass an updater from any closure
   * that outlives its render (menu actions, Undo callbacks): it is applied
   * to the latest library, so edits made in between are not reverted.
   */
  persist: (next: Snippet[] | ((current: Snippet[]) => Snippet[])) => Promise<void>
  /** Save one prompt's editable fields by id, merged on disk (update_snippet). */
  updateSnippet: (id: string, edit: SnippetEdit) => Promise<void>
  /**
   * Pack metadata is written by intent, never as a list (a stale list
   * retired and re-created pack files): each of these is one read-modify-
   * write in Rust that answers with the registry, which replaces `packMeta`.
   */
  /** Lock or unlock a pack (set_pack_locked); a pack that is only a name on prompts gets metadata */
  setPackLocked: (name: string, locked: boolean) => Promise<void>
  /** Colour a pack, or clear its colour with null (set_pack_color); personal state like the lock */
  setPackColor: (name: string, color: string | null) => Promise<void>
  /** Put the packs in this order, the whole list as drawn (arrange_packs); packNames follows it from then on */
  arrangePacks: (order: string[]) => Promise<void>
  /** Delete a pack: its prompts first, with Undo, then its metadata (delete_pack retires the file) */
  deletePack: (name: string) => Promise<void>
  /** Give a pack without a file one (add_pack_file), filled from the library; resolves with the path */
  addPackFile: (name: string) => Promise<string>
  /** Each linked pack's file against the library, by pack name; absent until its first read */
  linkStates: Record<string, LinkedFileState>
  /** The text of a pack's linked file as last read, or null (not linked, not read, or unreadable) */
  linkedRaw: (name: string) => string | null
  /** Pick a file for a pack to follow (link_pack_file); opens the review when it holds prompts the library doesn't */
  linkPackFile: (name: string) => Promise<void>
  /** Stop a pack following its file (unlink_pack_file); the file is left as it is */
  unlinkPackFile: (name: string) => Promise<void>
  /** The pack whose linked file is under review in Settings → Packs, or null */
  linkReview: string | null
  /** Open (Settings with it) or close a linked file's review */
  reviewLink: (name: string | null) => void
  /** Rename a pack on its metadata and every prompt, atomically in Rust (rename_pack). */
  renamePack: (from: string, to: string) => Promise<void>
  /**
   * Remove prompts and offer Undo in the status bar. Both the delete and the
   * restore read the *latest* library, never a render's snapshot, so Undo
   * can't duplicate what it puts back. Clears selection/active if they were
   * among the removed. Resolves with the number removed.
   */
  deleteWithUndo: (ids: Iterable<string>, label: string, opts?: DeleteOpts) => Promise<number>
  select: (id: string | null) => void
  setSelection: (sel: Set<string>, anchor?: string | null) => void
  selectionAnchor: string | null
  /**
   * Create a draft prompt and open it; `into` overrides the default
   * pack/group, and that pack (and group) is unfolded in the sidebar so the
   * draft is in view wherever it was asked for.
   */
  /** Resolves false when the write failed (already toasted) */
  newPrompt: (into?: { pack: string; group?: string }) => Promise<boolean>
  /**
   * The sidebar's folds: pack names and groupKeys that are closed. Owned
   * here so a rename from any surface carries them (`renamePack` does; the
   * menus' renameGroup calls `carryGroupFold`) and `newPrompt` can unfold.
   */
  folds: { packs: ReadonlySet<string>; groups: ReadonlySet<string> }
  togglePackFold: (name: string) => void
  toggleGroupFold: (key: string) => void
  foldAll: (fold: boolean) => void
  /** Open a pack, and a group in it, in the tree: a title click shows what it holds, never hides it */
  unfold: (pack: string, group?: string) => void
  carryGroupFold: (pack: string, from: string, to: string) => void
  /**
   * The pack, or the group (a groupKey), whose name is open for typing,
   * and on which surface: the sidebar row and the overview heading share
   * one state so a New → Pack begun anywhere opens its name in the
   * overview it lands in.
   */
  renaming: Renaming | null
  setRenaming: (next: Renaming | null) => void
  renamingGroup: Renaming | null
  setRenamingGroup: (next: Renaming | null) => void
  /** Create a pack with its file (add_pack); `quiet` skips the "created" toast (the caller announces it later) */
  /** Both resolve false when the write failed (already toasted) */
  addPack: (name: string, opts?: { quiet?: boolean }) => Promise<boolean>
  savePrefs: (next: Partial<Prefs>) => Promise<boolean>
  setHotkey: (hotkey: string) => void
  openGenerate: () => void
  settingsOpen: boolean
  showSettings: (open: boolean) => void
  /**
   * Where the editor parks its pending autosave so a quit request can
   * flush it: set while a save is scheduled, cleared when it lands.
   */
  pendingFlush: { current: (() => Promise<void>) | null }
  /** Support, the auto-check setting and any found version; null until `get_update_state` answers */
  update: UpdateState | null
  /** Open the offer dialog; `info` records a just-found version first (a manual check's answer) */
  openUpdateOffer: (info?: UpdateInfo) => void
  /** Save the automatic-check setting (set_update_check), optimistic with a revert on failure */
  setAutoUpdateCheck: (enabled: boolean) => Promise<void>
  /** Whether Windows starts Promptline at sign-in; null until `get_autostart` first answers */
  autostart: boolean | null
  /** Ask Windows again: its Startup page can change the answer while the app runs */
  readAutostart: () => Promise<void>
  /** Turn it on or off (set_autostart), optimistic with a revert; rejects with the reason */
  setAutostart: (enabled: boolean) => Promise<void>
}

export const ManagerCtx = createContext<ManagerApi | null>(null)
export const useManager = (): ManagerApi => {
  const api = useContext(ManagerCtx)
  if (!api) throw new Error("useManager must be used inside <ManagerCtx.Provider>")
  return api
}
