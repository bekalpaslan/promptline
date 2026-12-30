import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { RiCheckLine, RiCloseLine } from "@remixicon/react"
import { Toaster } from "@/components/ui/sonner"
import { Button } from "@/components/ui/button"
import { Keys } from "@/components/prompt-bits"
import { C, isStoreError, type Library, type LinkedFileState, type OrderBy, type PackMeta, type Snippet, type SnippetEdit } from "@/lib/core"
import { applyPrefs } from "@/lib/prefs"
import { ManagerCtx, groupKey, type DeleteOpts, type LibraryFocus, type LibraryState, type ManagerApi, type Prefs, type Renaming, type View } from "./state"
import { type Config, DEFAULT_PACK, defaultPackFor, isLockedIn, packNames as packNamesOf } from "@/lib/library"
import { MANAGER_FOLD_KEYS, POPUP_FOLD_KEYS, useFolds } from "@/lib/folds"
import { say, sayErr, sayPersistent, sayUndo, undoLast } from "./status"
import { Sidebar } from "./Sidebar"
import { Editor, EditorCrumbs } from "./Editor"
import { Overview } from "./Overview"
import { Settings } from "./Settings"
import { GenerateDialog } from "./GenerateDialog"
import { UpdateOffer } from "./UpdateOffer"
import { opening } from "./opening"
import { getUpdateState, setUpdateCheck, UPDATE_AVAILABLE, UPDATE_OFFER, type UpdateInfo, type UpdateState } from "@/lib/update"

/** A linked pack file as last read: its text, or why it couldn't be read */
type LinkRead = { raw: string } | { error: string }

/** Something Rust needs the user to see; see `notify` in store.rs */
interface Notice {
  kind: string
  message: string
}

// Every notice stays until dismissed. The hotkey-layout one (the hotkey is
// how one of the user's keyboard layouts types a character) is advice, not
// a failure, and Rust raises it on every launch: so the manager keeps the
// message the user closed and skips that one. A changed hotkey or layout
// changes the message and the notice is back. Per webview profile, like
// the other localStorage mirrors; it isn't a preference worth exporting.
const DISMISSED_LAYOUT_NOTICE = "dismissed-hotkey-layout-notice"
function showNotice(n: Notice) {
  if (n.kind !== "hotkey-layout") {
    sayPersistent(n.message)
    return
  }
  if (localStorage.getItem(DISMISSED_LAYOUT_NOTICE) === n.message) return
  sayPersistent(n.message, () => localStorage.setItem(DISMISSED_LAYOUT_NOTICE, n.message))
}

export function App() {
  const [snippets, setSnippets] = useState<Snippet[]>([])
  const [libraryState, setLibraryState] = useState<LibraryState>("loading")
  const [packMeta, setPackMeta] = useState<PackMeta[]>([])
  // A–Z until the user drags a pack; then packMeta is in their order
  const [packsArranged, setPacksArranged] = useState(false)
  // A manager built for the popup's Edit starts on that prompt (`opening`)
  const [activeId, setActiveId] = useState<string | null>(opening.edit ?? null)
  const [selection, setSelectionState] = useState<Set<string>>(() => new Set(opening.edit ? [opening.edit] : []))
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(opening.edit ?? null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [genOpen, setGenOpen] = useState(false)
  const [update, setUpdate] = useState<UpdateState | null>(null)
  // Opens once get_update_state has said what is on offer
  const [offerOpen, setOfferOpen] = useState(!!opening.offer)
  // null until get_config answers: showing a default here would be wrong for
  // every install that registered something else (see the Init effect)
  const [hotkey, setHotkeyState] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<Prefs>({ theme: "dark", palette: "instrument", density: "comfortable", scale: "100", font: "system", codeFont: "cascadia" })
  const [firstRun, setFirstRun] = useState<"hidden" | "show" | "done">("hidden")
  const [autostart, setAutostartState] = useState<boolean | null>(null)
  // Whether the banner's startup line was answered with Don't
  const [startupDeclined, setStartupDeclined] = useState(false)
  const [view, setView] = useState<View>({ kind: "prompt" })
  // The sidebar's filter; the overview reads it too
  const [query, setQuery] = useState("")
  // One list order for the sidebar and the overview, so a drag that switches
  // to "custom" in one is what the other draws too
  const [orderBy, setOrderByState] = useState<OrderBy>(() => {
    const saved = localStorage.getItem("orderBy")
    return saved === "title" || saved === "custom" ? saved : "uses"
  })
  const setOrderBy = useCallback((order: OrderBy) => {
    setOrderByState(order)
    localStorage.setItem("orderBy", order)
  }, [])
  // The editor's debounced autosave, if one is pending (see quit-requested)
  const pendingFlush = useRef<(() => Promise<void>) | null>(null)

  // Latest snippets for callbacks that outlive a render (event listeners)
  const snippetsRef = useRef(snippets)
  snippetsRef.current = snippets
  // Revision of the library as last read; every full-array save is pinned
  // to it so a stale copy can never overwrite what the popup wrote
  const revisionRef = useRef(0)

  const applyLibrary = useCallback((lib: Library) => {
    snippetsRef.current = lib.snippets
    revisionRef.current = lib.revision
    setSnippets(lib.snippets)
  }, [])

  const reloadLibrary = useCallback(async () => {
    try {
      applyLibrary(await invoke<Library>("get_snippets"))
    } catch (e) {
      sayErr(`Couldn't reload the library: ${String(e)}`)
    }
  }, [applyLibrary])

  // Rust reconciles pack metadata on every save (`ensure_packs_backed` gives
  // any pack a prompt names an entry and a file), so after any write the
  // manager re-reads it rather than trusting its own copy
  const refreshPacks = useCallback(async () => {
    try {
      const config = await invoke<Config>("get_config")
      setPackMeta(Array.isArray(config.packs) ? config.packs : [])
      setPacksArranged(!!config.packsArranged)
    } catch {
      // the next write will try again
    }
  }, [])

  // An updater is applied to the *latest* library, not the render that
  // built the closure: menu actions and Undo callbacks outlive their render,
  // and an array captured then would carry the edits made since back to disk
  // (the revision check can't catch it — the manager's own reloads keep the
  // revision current while the closure's array goes stale)
  const persist = useCallback(async (nextOrUpdate: Snippet[] | ((current: Snippet[]) => Snippet[])) => {
    const next = typeof nextOrUpdate === "function" ? nextOrUpdate(snippetsRef.current) : nextOrUpdate
    setSnippets(next)
    snippetsRef.current = next
    try {
      revisionRef.current = await invoke<number>("save_snippets", {
        snippets: next,
        baseRevision: revisionRef.current,
      })
      await refreshPacks()
    } catch (e) {
      // Whatever happened, the UI must show what is on disk, not the
      // change that didn't land
      await reloadLibrary()
      if (isStoreError(e) && e.kind === "stale") {
        // Whoever wrote (the popup, a second window, a migration) is not
        // known here: a refusal means the change event has not landed yet
        sayErr("The library changed meanwhile — reloaded it; please redo that change")
      } else {
        sayErr(`Couldn't save: ${isStoreError(e) && e.kind === "failed" ? e.message : String(e)}`)
      }
      throw e
    }
  }, [reloadLibrary, refreshPacks])

  const updateSnippet = useCallback(async (id: string, edit: SnippetEdit) => {
    try {
      applyLibrary(await invoke<Library>("update_snippet", { id, edit }))
      await refreshPacks()
    } catch (e) {
      await reloadLibrary()
      sayErr(`Couldn't save: ${String(e)}`)
      throw e
    }
  }, [applyLibrary, reloadLibrary, refreshPacks])

  // Pack metadata is written by intent (lock, delete, add, file), never as
  // a list: each command is a read-modify-write in Rust that answers with
  // the registry, and a list handed back from a stale render used to retire
  // and re-create pack files. On failure the copy here is re-read anyway.
  const applyPacks = useCallback(async (answer: Promise<PackMeta[]>) => {
    try {
      const packs = await answer
      setPackMeta(packs)
      return packs
    } catch (e) {
      await refreshPacks()
      throw e
    }
  }, [refreshPacks])

  const setPackLocked = useCallback(async (name: string, locked: boolean) => {
    try {
      await applyPacks(invoke<PackMeta[]>("set_pack_locked", { name, locked }))
    } catch (e) {
      sayErr(`Couldn't ${locked ? "lock" : "unlock"} the pack: ${String(e)}`)
      throw e
    }
  }, [applyPacks])

  const setPackColor = useCallback(async (name: string, color: string | null) => {
    try {
      await applyPacks(invoke<PackMeta[]>("set_pack_color", { name, color }))
    } catch (e) {
      sayErr(`Couldn't colour the pack: ${String(e)}`)
      throw e
    }
  }, [applyPacks])

  // The order the sidebar drew after a drag; Rust keeps locks and files
  // as they are on disk and answers with the registry in that order
  const arrangePacks = useCallback(async (order: string[]) => {
    try {
      await applyPacks(invoke<PackMeta[]>("arrange_packs", { names: order }))
      setPacksArranged(true)
    } catch (e) {
      sayErr(`Couldn't move the pack: ${String(e)}`)
      throw e
    }
  }, [applyPacks])

  const addPackFile = useCallback(async (name: string) => {
    const packs = await applyPacks(invoke<PackMeta[]>("add_pack_file", { name }))
    return packs.find((p) => p.name === name)?.path ?? ""
  }, [applyPacks])

  // The sidebar's folds and the inline-rename state live here, not in the
  // sidebar: a rename or a New from the overview has to reach them too
  const { folds, togglePackFold, toggleGroupFold, setAll: setAllFolds, unfold, carryPackFolds, carryGroupFold } = useFolds(MANAGER_FOLD_KEYS, POPUP_FOLD_KEYS)
  const [renaming, setRenaming] = useState<Renaming | null>(null)
  const [renamingGroup, setRenamingGroup] = useState<Renaming | null>(null)

  const renamePack = useCallback(async (from: string, to: string) => {
    try {
      applyLibrary(await invoke<Library>("rename_pack", { from, to }))
      // An overview on the renamed pack follows it, and so do its folds
      setView((v) => (v.kind === "overview" && v.focus.pack === from ? { ...v, focus: { ...v.focus, pack: to } } : v))
      carryPackFolds(from, to)
    } catch (e) {
      sayErr(`Couldn't rename the pack: ${String(e)}`)
      throw e
    } finally {
      await refreshPacks()
    }
  }, [applyLibrary, refreshPacks, carryPackFolds])

  const deleteWithUndo = useCallback(async (ids: Iterable<string>, label: string, opts?: DeleteOpts) => {
    const { kept, removed } = C.removeByIds(snippetsRef.current, ids)
    if (!removed.length && !opts?.pack) return 0
    if (removed.length) await persist(kept)
    const gone = new Set(removed.map((r) => r.item.id))
    setActiveId((id) => (id && gone.has(id) ? null : id))
    setSelectionState((sel) => ([...sel].some((id) => gone.has(id)) ? new Set() : sel))
    setSelectionAnchor((a) => (a && gone.has(a) ? null : a))
    sayUndo(label, () => {
      void (async () => {
        try {
          if (removed.length) await persist(C.restoreRemoved(snippetsRef.current, removed))
          // Restoring prompts makes Rust conjure the pack again (with a fresh
          // file, the old one being in packs/deleted/) but without its lock;
          // set_pack_locked puts the lock back, and gives an empty pack its
          // metadata (and, through the sync, its file) again
          if (opts?.pack) await setPackLocked(opts.pack.name, opts.pack.locked)
          if (opts?.pack?.color) await setPackColor(opts.pack.name, opts.pack.color)
        } catch {
          return // already toasted
        }
        say("Restored")
      })()
    })
    return removed.length
  }, [persist, setPackLocked, setPackColor])

  // Prompts first, then metadata: while any prompt still names the pack,
  // the reconciler inside every save would put its metadata straight back
  const deletePack = useCallback(async (name: string) => {
    const ids = snippetsRef.current.filter((s) => (s.pack || DEFAULT_PACK) === name).map((s) => s.id)
    const pack = packMeta.find((p) => p.name === name) ?? { name, locked: false }
    await deleteWithUndo(ids, `Deleted pack "${name}" (${C.plural(ids.length, "prompt")})`, { pack })
    try {
      await applyPacks(invoke<PackMeta[]>("delete_pack", { name }))
    } catch (e) {
      sayErr(`Couldn't delete the pack: ${String(e)}`)
    }
  }, [packMeta, deleteWithUndo, applyPacks])

  const isLocked = useCallback((name: string) => isLockedIn(packMeta, name), [packMeta])

  const packNames = useCallback(
    (extra?: string) => packNamesOf(packMeta, snippets, { extra, arranged: packsArranged }),
    [packMeta, snippets, packsArranged]
  )

  const allTags = useCallback(() => C.tagsByCount(snippets), [snippets])

  // Opening a prompt is what brings the editor back from an overview
  const select = useCallback((id: string | null) => {
    setActiveId(id)
    if (id !== null) setView({ kind: "prompt" })
  }, [])

  // A pack or group is selected the way a prompt is: the pane shows it and
  // no prompt stays highlighted beside it
  const openOverview = useCallback((focus: LibraryFocus) => {
    setSettingsOpen(false)
    setActiveId(null)
    setSelectionState(new Set())
    setView({ kind: "overview", focus })
  }, [])
  const openAll = useCallback(() => {
    setSettingsOpen(false)
    setActiveId(null)
    setSelectionState(new Set())
    setView({ kind: "all" })
  }, [])
  // The Display menu's Packs / One list. A pane showing an overview follows
  // the switch: one list has no pack titles, so a pack's overview becomes
  // every prompt's, and back in packs that overview has nothing in the
  // sidebar to belong to, so the pane goes back to the editor.
  const [grouped, setGroupedState] = useState(() => localStorage.getItem("groupByPack") !== "0")
  const setGrouped = useCallback((on: boolean) => {
    setGroupedState(on)
    localStorage.setItem("groupByPack", on ? "1" : "0")
    setView((v) => (!on && v.kind === "overview" ? { kind: "all" } : on && v.kind === "all" ? { kind: "prompt" } : v))
  }, [])
  const showSettings = useCallback((open: boolean) => {
    setSettingsOpen(open)
    if (open) setView({ kind: "prompt" })
  }, [])

  // Linked pack files (BEHAVIOR.md "Linked pack files"): a pack's `link` is
  // read when it appears and whenever the manager comes forward, since a
  // git pull or a branch switch happens in another window. Reads are kept
  // by path, so a rename keeps them; what a file holds against the library
  // is derived, so an import that takes its prompts clears the mark at once.
  const [linkReads, setLinkReads] = useState<Record<string, LinkRead>>({})
  const linkKey = useMemo(() => packMeta.flatMap((p) => (p.link ? [p.link] : [])).join("\n"), [packMeta])
  const readLinks = useCallback(async (paths: string[]) => {
    const reads = await Promise.all(
      paths.map((path) =>
        invoke<string>("read_pack_file", { path }).then(
          (raw): [string, LinkRead] => [path, { raw }],
          (e): [string, LinkRead] => [path, { error: String(e) }]
        )
      )
    )
    setLinkReads(Object.fromEntries(reads))
  }, [])
  useEffect(() => {
    const paths = linkKey ? linkKey.split("\n") : []
    if (!paths.length) {
      setLinkReads({})
      return
    }
    void readLinks(paths)
    const again = () => {
      if (document.visibilityState === "visible") void readLinks(paths)
    }
    window.addEventListener("focus", again)
    document.addEventListener("visibilitychange", again)
    return () => {
      window.removeEventListener("focus", again)
      document.removeEventListener("visibilitychange", again)
    }
  }, [linkKey, readLinks])
  const linkStates = useMemo(() => {
    const out: Record<string, LinkedFileState> = {}
    for (const p of packMeta) {
      const read = p.link ? linkReads[p.link] : undefined
      if (!read) continue
      out[p.name] =
        "raw" in read
          ? C.linkedFileState(read.raw, snippets, p.name)
          : { status: "missing", fresh: 0, note: `Can't open it: ${read.error}` }
    }
    return out
  }, [packMeta, linkReads, snippets])
  const linkedRaw = useCallback(
    (name: string) => {
      const link = packMeta.find((p) => p.name === name)?.link
      const read = link ? linkReads[link] : undefined
      return read && "raw" in read ? read.raw : null
    },
    [packMeta, linkReads]
  )
  // The pack whose linked file is under review in Settings → Packs
  const [linkReview, setLinkReview] = useState<string | null>(null)
  const reviewLink = useCallback((name: string | null) => {
    setLinkReview(name)
    if (name) showSettings(true)
  }, [showSettings])

  const linkPackFile = useCallback(async (name: string) => {
    let packs: PackMeta[] | null
    try {
      packs = await invoke<PackMeta[] | null>("link_pack_file", { name })
    } catch (e) {
      await refreshPacks()
      sayErr(`Couldn't link the file: ${String(e)}`)
      return
    }
    if (!packs) return // the picker was cancelled
    setPackMeta(packs)
    const path = packs.find((p) => p.name === name)?.link
    if (!path) return
    // Read it here as well as in the effect, to say at once what it holds
    let raw: string
    try {
      raw = await invoke<string>("read_pack_file", { path })
    } catch (e) {
      sayErr(`"${name}" follows the file now, but it couldn't be read: ${String(e)}`)
      return
    }
    setLinkReads((r) => ({ ...r, [path]: { raw } }))
    const state = C.linkedFileState(raw, snippetsRef.current, name)
    if (state.status === "changed" && isLocked(name)) say(`"${name}" follows the file now. ${state.note}, once the pack is unlocked`)
    else if (state.status === "changed") reviewLink(name)
    else if (state.status === "unreadable") sayErr(`"${name}" follows the file now. ${state.note}`)
    else say(`"${name}" follows the file now. ${state.note}`)
  }, [refreshPacks, reviewLink, isLocked])

  const unlinkPackFile = useCallback(async (name: string) => {
    try {
      await applyPacks(invoke<PackMeta[]>("unlink_pack_file", { name }))
    } catch (e) {
      sayErr(`Couldn't unlink the file: ${String(e)}`)
      return
    }
    setLinkReview((r) => (r === name ? null : r))
    say(`"${name}" no longer follows its file; the file is untouched`)
  }, [applyPacks])

  const setSelection = useCallback((sel: Set<string>, anchor?: string | null) => {
    setSelectionState(sel)
    if (anchor !== undefined) setSelectionAnchor(anchor)
  }, [])

  const newPrompt = useCallback(async (into?: { pack: string; group?: string }) => {
    setSettingsOpen(false)
    // Default to the pack the user last saved a prompt into, not a fixed pack
    // (one rule with the popup: library.ts)
    const pack = into?.pack && !isLocked(into.pack) ? into.pack : defaultPackFor(packMeta, snippets)
    const group = (into?.pack && !isLocked(into.pack) && into.group) || ""
    // The draft lands inside: open the pack, and the group, so it is in view
    unfold(pack, group || undefined)
    const s: Snippet = {
      id: crypto.randomUUID(),
      title: C.DRAFT_TITLE,
      text: "",
      tags: [],
      pack,
      group,
      uses: 0,
      pinned: false,
      pinnedAt: 0,
      configValues: {},
    }
    try {
      applyLibrary(await invoke<Library>("add_snippet", { snippet: s }))
      await refreshPacks()
    } catch (e) {
      sayErr(`Couldn't create the prompt: ${String(e)}`)
      return false
    }
    setSelectionState(new Set([s.id]))
    setSelectionAnchor(s.id)
    setActiveId(s.id)
    setView({ kind: "prompt" })
    return true
  }, [isLocked, packMeta, snippets, applyLibrary, refreshPacks, unfold])

  const foldAll = useCallback(
    (fold: boolean) => {
      if (!fold) return setAllFolds(new Set(), new Set())
      setAllFolds(
        new Set(packNames()),
        new Set(snippets.filter((s) => s.group).map((s) => groupKey(s.pack || DEFAULT_PACK, s.group)))
      )
    },
    [setAllFolds, packNames, snippets]
  )

  const addPack = useCallback(
    async (name: string, opts?: { quiet?: boolean }) => {
      if (!name) return false
      // New packs are file-backed: they own a .json under the profile that
      // the app keeps current — grab the file to back up or share the pack.
      // Rust refuses a name that reads as an existing pack's (case variants
      // would share a file name on Windows), and a file that can't be
      // written is its notice: the pack exists either way. Nothing is said
      // when the caller opens the name for typing straight away (New →
      // Pack), which announces the pack once its real name is committed.
      try {
        await applyPacks(invoke<PackMeta[]>("add_pack", { name }))
      } catch (e) {
        sayErr(String(e))
        return false
      }
      if (!opts?.quiet) say(`Pack "${name}" created`)
      return true
    },
    [applyPacks]
  )

  const savePrefs = useCallback(
    async (next: Partial<Prefs>) => {
      const merged = { ...prefs, ...next }
      setPrefs(merged)
      localStorage.setItem("theme", merged.theme)
      localStorage.setItem("palette", merged.palette)
      localStorage.setItem("density", merged.density)
      localStorage.setItem("scale", merged.scale)
      localStorage.setItem("font", merged.font)
      localStorage.setItem("codeFont", merged.codeFont)
      applyPrefs()
      try {
        await invoke("save_prefs", {
          prefs: {
            theme: merged.theme,
            palette: merged.palette,
            density: merged.density,
            scale: merged.scale,
            font: merged.font,
            codeFont: merged.codeFont,
          },
        })
      } catch (e) {
        sayErr(`Couldn't save the preferences: ${String(e)}`)
        return false
      }
      return true
    },
    [prefs]
  )

  // The offer opens either from an event (a found version, unasked) or from
  // Settings' manual check (which already has the answer); `info` records it
  // when given, so a manual find and Later-then-reopen show the same version
  const openUpdateOffer = useCallback((info?: UpdateInfo) => {
    if (info) setUpdate((u) => (u ? { ...u, available: info } : u))
    setOfferOpen(true)
  }, [])

  const setAutoUpdateCheck = useCallback(async (enabled: boolean) => {
    setUpdate((u) => (u ? { ...u, autoCheck: enabled } : u))
    try {
      await setUpdateCheck(enabled)
    } catch (e) {
      setUpdate((u) => (u ? { ...u, autoCheck: !enabled } : u))
      sayErr(`Couldn't save the setting: ${String(e)}`)
    }
  }, [])

  // Unanswered (a registry read refused), it stays as it was: the toggle
  // itself says what happened when it is tried
  const readAutostart = useCallback(async () => {
    await invoke<boolean>("get_autostart").then(setAutostartState, () => {})
  }, [])

  const setAutostart = useCallback(async (enabled: boolean) => {
    setAutostartState(enabled)
    try {
      await invoke("set_autostart", { enabled })
    } catch (e) {
      setAutostartState(!enabled)
      throw e
    }
  }, [])

  // ---- Init ----
  useEffect(() => {
    // StrictMode runs this twice in development; a run whose effect was
    // cleaned up applies nothing, or the second draft sweep would be refused
    // as stale by the first one's save and toast "Couldn't load"
    let cancelled = false
    void (async () => {
      try {
        const lib = await invoke<Library>("get_snippets")
        if (cancelled) return
        // GC abandoned "+ New" drafts (default title, no text, never used)
        const snips = lib.snippets.filter((s) => !C.isEmptyDraft(s))
        if (snips.length !== lib.snippets.length) {
          // Its own try: a sweep that is refused (the popup wrote first, a
          // full disk) is not a library that failed to load. The drafts
          // stay for the next launch's sweep.
          try {
            lib.revision = await invoke<number>("save_snippets", { snippets: snips, baseRevision: lib.revision })
            lib.snippets = snips
          } catch (e) {
            if (cancelled) return
            console.warn("the draft sweep didn't save", e)
          }
        }
        applyLibrary(lib)
        setLibraryState("ready")
      } catch (e) {
        if (cancelled) return
        // The pane says so too (Editor): an empty list here is not an empty
        // library, and "No prompts yet" with a New button would read as one
        setLibraryState("failed")
        sayPersistent(`Couldn't load the library: ${String(e)}`)
      }
      // Its own try: a library that won't load must not leave the hotkey,
      // the packs' registry and the preferences unset
      try {
        const config = await invoke<Config>("get_config")
        if (cancelled) return
        setHotkeyState(config.hotkey)
        setPackMeta(Array.isArray(config.packs) ? config.packs : [])
        setPacksArranged(!!config.packsArranged)
        // "system" follows the OS; the legacy "sand"/"sundown" read as dark
        const theme = config.theme === "light" || config.theme === "system" ? config.theme : "dark"
        const loaded: Prefs = {
          theme,
          palette: C.resolvePalette(config.palette),
          density: config.density || "comfortable",
          scale: config.scale || "100",
          font: config.font || "system",
          codeFont: config.codeFont || "cascadia",
        }
        setPrefs(loaded)
        localStorage.setItem("theme", loaded.theme)
        localStorage.setItem("palette", loaded.palette)
        localStorage.setItem("density", loaded.density)
        localStorage.setItem("scale", loaded.scale)
        localStorage.setItem("font", loaded.font)
        localStorage.setItem("codeFont", loaded.codeFont)
        applyPrefs()
        if (!config.popupSeen) {
          setFirstRun("show")
          void readAutostart()
        }
      } catch (e) {
        if (cancelled) return
        sayPersistent(`Couldn't load your settings: ${String(e)}`)
      }
      // Anything Rust hit before this window was listening (a quarantined
      // file, a refused hotkey) is shown now and stays until dismissed
      const notices = await invoke<Notice[]>("take_notices").catch(() => [] as Notice[])
      if (cancelled) return
      for (const n of notices) showNotice(n)
    })()
    return () => {
      cancelled = true
    }
  }, [applyLibrary, readAutostart])

  // An old Rust answering null is fine: `update` stays null and the manager
  // shows no update controls
  useEffect(() => {
    getUpdateState().then(setUpdate).catch(() => {})
  }, [])

  // The startup line reads the entry rather than being told about it, so an
  // MSI install or a refused enable claims nothing
  const startupOn = firstRun !== "hidden" && autostart === true && !startupDeclined
  const startupOff = firstRun !== "hidden" && autostart === false && startupDeclined

  // The first-run banner's "done" state fades on its own, unless the startup
  // line is still open: that one waits for an answer or the ×, since a
  // startup entry nobody was told about is the way this default goes wrong.
  // The timer lives here rather than inside a state updater, which must
  // stay pure
  useEffect(() => {
    if (firstRun !== "done" || startupOn) return
    const t = setTimeout(() => setFirstRun("hidden"), 6000)
    return () => clearTimeout(t)
  }, [firstRun, startupOn])

  const declineStartup = async () => {
    try {
      await setAutostart(false)
      setStartupDeclined(true)
    } catch (e) {
      sayErr(`Couldn't turn off Start with Windows: ${String(e)}`)
    }
  }

  // ---- Events from the Rust side ----
  useEffect(() => {
    const unEdit = listen<string>("edit-prompt", ({ payload }) => {
      setSettingsOpen(false)
      setSelectionState(new Set([payload]))
      setSelectionAnchor(payload)
      setActiveId(payload)
      setView({ kind: "prompt" })
    })
    const unNotice = listen<Notice>("notice", ({ payload }) => showNotice(payload))
    // A check (automatic or by hand, elsewhere) found a version: update the
    // About card's offer, but don't pop anything over what the user is doing.
    // Null is a check that found nothing newer while a version was on offer
    // (the feed went back): the offer is withdrawn, and closed, so a later
    // find can't reopen it unasked (A1-L4)
    const unUpdateAvailable = listen<UpdateInfo | null>(UPDATE_AVAILABLE, ({ payload }) => {
      setUpdate((u) => (u ? { ...u, available: payload } : u))
      if (!payload) setOfferOpen(false)
    })
    // The toast or the tray item was clicked: open the offer
    const unUpdateOffer = listen<UpdateInfo>(UPDATE_OFFER, ({ payload }) => {
      setUpdate((u) => (u ? { ...u, available: payload } : u))
      setOfferOpen(true)
    })
    const unFirst = listen("first-popup", () => setFirstRun((state) => (state === "show" ? "done" : state)))
    // The popup writes too (create-from-clipboard, pins, use counts) — refresh
    const unChanged = listen<number>("snippets-changed", () => void reloadLibrary())
    // Tray Quit asks first so a pending autosave reaches disk; Rust exits on
    // its own after a grace period if this never answers
    const unQuit = listen("quit-requested", () => {
      void (async () => {
        try {
          await pendingFlush.current?.()
        } catch {
          // A save that fails is toasted by updateSnippet; Quit goes ahead,
          // as Rust would after its grace period anyway
        } finally {
          await invoke("quit_now")
        }
      })()
    })
    return () => {
      void unEdit.then((f) => f())
      void unNotice.then((f) => f())
      void unUpdateAvailable.then((f) => f())
      void unUpdateOffer.then((f) => f())
      void unFirst.then((f) => f())
      void unChanged.then((f) => f())
      void unQuit.then((f) => f())
    }
  }, [reloadLibrary])

  // Ctrl+Z outside a text field takes the Undo on offer. Escape leaves
  // Settings; otherwise it goes up a level: from the editor to the
  // overview of the prompt's group (or pack), from a group to its pack.
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
    const onKey = (e: KeyboardEvent) => {
      // Autofill can send a keydown with no key, and a keydown during IME
      // composition carries a key that is not a command: nothing to act on
      if (!e.key || e.isComposing) return
      if (e.key.toLowerCase() === "z" && e.ctrlKey && !e.shiftKey && !e.altKey && !typing(e.target)) {
        if (undoLast()) e.preventDefault()
      } else if (e.key.toLowerCase() === "n" && e.ctrlKey && !e.shiftKey && !e.altKey && !typing(e.target)) {
        // Ctrl+N: a new prompt where the pane is looking (the shown pack or
        // group, else the pack the last one went to), the popup's Ctrl+N
        // being the same key; New's menu stays the way to choose a place
        if (document.querySelector('[role="dialog"], [role="menu"]')) return
        e.preventDefault()
        void newPrompt(view.kind === "overview" ? view.focus : undefined)
      } else if (e.key === "Escape" && !typing(e.target) && !e.defaultPrevented) {
        // An armed delete takes the Escape first (capture-phase listeners);
        // a dialog or a context menu closing on it must not also switch the
        // mode behind it (the menu's own listener registers later, so it
        // runs after this one and its preventDefault comes too late)
        if (settingsOpen) setSettingsOpen(false)
        else if (document.querySelector('[role="dialog"], [role="menu"]')) return
        else if (view.kind === "overview") {
          if (view.focus.group) openOverview({ pack: view.focus.pack })
        } else if (view.kind === "prompt") {
          // In one list a prompt's level up is the list itself, and with no
          // prompt open Escape still reaches it: there is no pack title to
          // click in one list
          const s = activeId ? snippetsRef.current.find((x) => x.id === activeId) : undefined
          if (!grouped) openAll()
          else if (s) openOverview({ pack: s.pack || DEFAULT_PACK, group: s.group || undefined })
        }
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [settingsOpen, view, activeId, openOverview, openAll, grouped, newPrompt])

  const api = useMemo<ManagerApi>(
    () => ({
      snippets,
      libraryState,
      packMeta,
      activeId,
      selection,
      selectionAnchor,
      hotkey,
      prefs,
      view,
      openOverview,
      openAll,
      grouped,
      setGrouped,
      query,
      setQuery,
      orderBy,
      setOrderBy,
      isLocked,
      packNames,
      allTags,
      persist,
      updateSnippet,
      setPackLocked,
      setPackColor,
      arrangePacks,
      deletePack,
      addPackFile,
      linkStates,
      linkedRaw,
      linkPackFile,
      unlinkPackFile,
      linkReview,
      reviewLink,
      renamePack,
      deleteWithUndo,
      select,
      setSelection,
      newPrompt,
      folds,
      togglePackFold,
      toggleGroupFold,
      foldAll,
      unfold,
      carryGroupFold,
      renaming,
      setRenaming,
      renamingGroup,
      setRenamingGroup,
      addPack,
      savePrefs,
      setHotkey: setHotkeyState,
      openGenerate: () => setGenOpen(true),
      settingsOpen,
      showSettings,
      pendingFlush,
      update,
      openUpdateOffer,
      setAutoUpdateCheck,
      autostart,
      readAutostart,
      setAutostart,
    }),
    [snippets, libraryState, packMeta, activeId, selection, selectionAnchor, hotkey, prefs, view, openOverview, openAll, grouped, setGrouped, query, showSettings, orderBy, setOrderBy, isLocked, packNames, allTags, persist, updateSnippet, setPackLocked, setPackColor, arrangePacks, deletePack, addPackFile, linkStates, linkedRaw, linkPackFile, unlinkPackFile, linkReview, reviewLink, renamePack, deleteWithUndo, select, setSelection, newPrompt, folds, togglePackFold, toggleGroupFold, foldAll, unfold, carryGroupFold, renaming, renamingGroup, addPack, savePrefs, settingsOpen, update, openUpdateOffer, setAutoUpdateCheck, autostart, readAutostart, setAutostart]
  )

  // null until the config has loaded: the banner, the tooltip and the hints
  // say nothing about the hotkey rather than name one that may not be bound
  const fmtHotkey = hotkey ? C.fmtHotkey(hotkey) : null

  return (
    <ManagerCtx.Provider value={api}>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        {firstRun !== "hidden" && (firstRun === "done" || fmtHotkey) && (
          <div className="flex items-center gap-2 border-b border-border bg-primary/8 px-4 py-2 text-ui text-primary">
            <div className="flex min-w-0 flex-col gap-1">
              {firstRun === "done" ? (
                <span className="text-(--success)"><RiCheckLine aria-hidden className="mr-1 inline size-3.5 align-[-2px]" />That's it — pick a prompt and it pastes right where you were.</span>
              ) : (
                <span>
                  Press <Keys combo={fmtHotkey ?? ""} />{" "}
                  in any app to open your prompts — try it now
                </span>
              )}
              {startupOn && (
                <span className="flex flex-wrap items-center gap-2">
                  Promptline starts with Windows, so the hotkey still works after a restart.
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label="Don't start with Windows"
                    onClick={() => void declineStartup()}
                  >
                    Don't
                  </Button>
                </span>
              )}
              {startupOff && <span>It won't start with Windows. Change that under Settings → General.</span>}
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              className="ml-auto text-muted-foreground"
              title="Dismiss"
              aria-label="Dismiss"
              onClick={() => setFirstRun("hidden")}
            >
              <RiCloseLine className="size-4" />
            </Button>
          </div>
        )}

        <main className="flex min-h-0 flex-1 overflow-hidden">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            {/* The bar above the pane is the open prompt's crumb line (where
                it sits, its use count, Pin, its menu), and only that: with
                an overview or Settings in the pane there is no bar (an empty
                ruled strip stood there, 2026-10-10). The Settings gear that
                stood here alone sits at the sidebar's top right. */}
            <EditorCrumbs />
            {settingsOpen ? (
              <Settings />
            ) : view.kind === "overview" ? (
              <Overview focus={view.focus} />
            ) : view.kind === "all" ? (
              <Overview focus={null} />
            ) : (
              <Editor key={activeId ?? "none"} />
            )}
          </div>
        </main>

        <GenerateDialog open={genOpen} onOpenChange={setGenOpen} />
        <UpdateOffer
          open={offerOpen && !!update?.available}
          info={update?.available ?? null}
          onClose={() => setOfferOpen(false)}
          flush={() => pendingFlush.current?.() ?? Promise.resolve()}
        />
        {/* Bottom-right: top-right sat over the editor's title row */}
        <Toaster position="bottom-right" />
      </div>
    </ManagerCtx.Provider>
  )
}
