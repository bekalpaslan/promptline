// A fake Tauri backend for looking at the UI in a plain browser: `npx vite`
// then open `/?mock` (manager) or `/popup.html?mock` (popup). Nothing here
// ships: main.tsx calls it only under `import.meta.env.DEV`, so a build
// drops it. See CLAUDE.md ("Verifying UI changes") for when this is enough
// and when to drive the real app instead.
//
// The library is seeded from packs/*.json plus a small grouped pack (it
// carries a {clipboard} and a {field} in one pack, which the shipped packs
// don't), held in memory per page: the manager and
// the popup are separate pages and don't see each other's writes, and a
// reload starts over. `?mock=empty` starts with no prompts (first run).
// `?mock=showcase` is the library the screenshots show (e2e/showcase.json:
// what a fresh install is seeded with, the packs its `order` names, with
// pins, uses and a staged clipboard; since 2026-11-30 no demo pack and no
// import-only pack, so the site shows what a new user gets).
//
// `window.__mock` is the handle for a test driver:
//   calls              every invoke as { cmd, args }, oldest first
//   clipboard          what get_clipboard_text answers; set it to change it
//   files              path → text of the files Generate made; read_pack_file
//                      answers from it, so set one to stand in for an agent.
//                      A linked file lives here too: edit it to stand in for
//                      a git pull, delete it to make the file missing
//   pick               the file the next link_pack_file "picks"
//                      (C:\repo\.promptline\team.json, seeded with a small
//                      team pack the first time); null cancels the picker
//   emit(event, data)  fire a backend event ("edit-prompt", "popup-shown",
//                      "paste-failed" with { message }, …)
//   library            the current { snippets, revision }
//   pasteResult        what paste_snippet answers: "pasted" (default) or
//                      "copied" (the manager was in front, copy-only)
//   autostart          what get_autostart answers; set_autostart changes it
//   update             { autoCheck, available, next } — `next` is
//                      what the next check_for_updates finds; set it before
//                      calling to stage a discovered version. A check that
//                      finds nothing while `available` is set clears it and
//                      emits update-available with null, as Rust does
//   fail               a Set of command names; each of them rejects with
//                      "mock: <cmd> refused" while it is in the set, the way
//                      a clipboard held open or a missing folder would
// Commands it doesn't know resolve to null and are logged to the console,
// so a new command shows up there instead of failing silently.
//
// `?mock=library-error` is an install upgraded from 0.2.16 whose library
// can't be read: get_snippets throws, and get_config still answers with the
// hotkey it kept, ctrl+shift+v. Only `mode === "empty"` empties the
// library; `mode === "showcase"` seeds the demo one.
//
// `?mock=first` is a first launch of a setup exe install: the popup has
// never been seen, so the manager shows its first-run banner over the seeded
// library, and Start with Windows has just been turned on. `?mock=first-off`
// is the same launch with it off: an MSI install, or an enable that failed.

import type { Library, PackMeta, Snippet } from "@/lib/core"
import { C } from "@/lib/core"
import type { UpdateInfo } from "@/lib/update"

interface Call {
  cmd: string
  args: Record<string, unknown> | undefined
}

// Exercises what the shipped packs don't: groups, a {clipboard} and a
// {field} in one pack, a pin
const GROUPED_PACK = {
  name: "Mock Groups",
  prompts: [
    { title: "Explain this error", group: "Debugging", tags: ["debug"], text: "Explain this error:\n\n{clipboard}" },
    { title: "Bisect a regression", group: "Debugging", tags: ["debug"], text: "Help me bisect: it broke between {good} and {bad}." },
    { title: "Review for bugs", group: "Review", tags: ["review"], text: "Review this diff for bugs only:\n\n{clipboard}" },
    { title: "Loose prompt", tags: [], text: "A prompt in no group." },
  ],
}

// What a pack file "on disk" holds when the UI reads one: one prompt that is
// new and one that duplicates a seeded prompt, so import curation has both
// rows to show
const MOCK_FILE_PACK = (path: string) => ({
  name: "From file",
  prompts: [
    { title: `Read from ${path.split(/[\\/]/).pop()}`, tags: ["file"], text: "A prompt that only the file had.\n\n{clipboard}" },
    { title: "Explain this error", tags: ["debug"], text: "Explain this error:\n\n{clipboard}" },
  ],
})

interface Showcase {
  clipboard: string
  order: string[]
  packs: { name: string; prompts: { title: string; text: string; tags?: string[]; group?: string }[] }[]
  pins: string[]
  uses: Record<string, number>
  config: Record<string, Record<string, string>>
  // Titles set to Auto paste, a personal switch no pack file carries
  autoEnter?: string[]
}

const shippedPacks = () =>
  Object.values(import.meta.glob<string>("/packs/*.json", { query: "?raw", import: "default", eager: true })).flatMap(
    (raw) => C.parsePacks(raw)
  )

const showcaseData = () =>
  Object.values(import.meta.glob<Showcase>("/e2e/showcase.json", { import: "default", eager: true }))[0]

function showcaseSeed(sc: Showcase): Snippet[] {
  let n = 0
  const shipped = shippedPacks().filter((p) => sc.order.includes(p.name))
  return [...shipped, ...sc.packs].flatMap((p) =>
    p.prompts.map((q) => {
      const pin = sc.pins.indexOf(q.title)
      return {
        id: `show-${n++}`,
        title: q.title,
        text: q.text,
        tags: q.tags ?? [],
        pack: p.name,
        group: q.group ?? "",
        uses: sc.uses[q.title] ?? 0,
        pinned: pin >= 0,
        pinnedAt: pin >= 0 ? pin + 1 : 0,
        configValues: sc.config[q.title] ?? {},
        ...(sc.autoEnter?.includes(q.title) ? { autoEnter: true } : {}),
      }
    })
  )
}

function seed(empty: boolean): Snippet[] {
  if (empty) return []
  const packs = [...shippedPacks(), GROUPED_PACK]
  let n = 0
  return packs.flatMap((p) =>
    p.prompts.map((q, i) => ({
      id: `mock-${n++}`,
      title: q.title,
      text: q.text,
      tags: q.tags ?? [],
      pack: p.name,
      group: q.group ?? "",
      uses: Math.max(0, 8 - i),
      pinned: i === 0,
      pinnedAt: i === 0 ? 1 : 0,
      configValues: {},
    }))
  )
}

// What a team keeps in its repository, as the linked file starts
const TEAM_FILE_PACK = {
  name: "Team",
  prompts: [
    { title: "Our review checklist", tags: ["review"], text: "Review this diff against our checklist: tests, names, error paths." },
    { title: "Release notes in our voice", tags: ["release"], text: "Write release notes for these commits in the user's terms." },
  ],
}

export function installMock(mode: string | null) {
  const showcase = mode === "showcase" ? showcaseData() : null
  const lib: Library = { snippets: showcase ? showcaseSeed(showcase) : seed(mode === "empty"), revision: 1 }
  let packs: PackMeta[] = showcase
    ? showcase.order.map((name) => ({ name, locked: false, path: `C:\\Users\\you\\AppData\\Roaming\\io.github.bekalpaslan.promptline\\packs\\${name.toLowerCase().replace(/\W+/g, "-")}.json` }))
    : []
  let packsArranged = !!showcase
  // The showcase follows the system theme, so a shot can ask for either
  // The hotkey a new install registers (Settings' DEFAULT_HOTKEY), in the lowercase form Rust stores
  const config = { hotkey: mode === "library-error" ? "ctrl+shift+v" : "ctrl+alt+v", theme: showcase ? "system" : "dark", palette: "instrument", density: "comfortable", scale: "100", font: "system", codeFont: "cascadia" }
  const calls: Call[] = []
  const callbacks = new Map<number, (data: unknown) => void>()
  const listeners = new Map<string, number[]>()
  let nextId = 1

  const snapshot = (): Library => ({ snippets: lib.snippets.map((s) => ({ ...s })), revision: lib.revision })
  const write = (next: Snippet[]) => {
    lib.snippets = next
    lib.revision++
  }
  const byId = (id: unknown) => {
    const s = lib.snippets.find((x) => x.id === id)
    if (!s) throw `No prompt with id ${String(id)}`
    return s
  }

  const mock = {
    calls,
    clipboard: showcase?.clipboard ?? "TypeError: cannot read properties of undefined (reading 'id')",
    files: {} as Record<string, string>,
    pick: "C:\\repo\\.promptline\\team.json" as string | null,
    library: lib,
    pasteResult: "pasted" as "pasted" | "copied",
    fail: new Set<string>(),
    autostart: mode === "first",
    update: {
      autoCheck: true,
      available: null as UpdateInfo | null,
      next: null as UpdateInfo | null,
    },
    emit(event: string, payload?: unknown) {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload })
    },
  }

  const commands: Record<string, (a: Record<string, unknown>) => unknown> = {
    get_snippets: () => {
      if (mode === "library-error") throw "the library file couldn't be read"
      return snapshot()
    },
    get_config: () => ({ ...config, packs, packsArranged, popupSeen: mode !== "first" && mode !== "first-off" }),
    take_notices: () => [],
    get_clipboard_text: () => mock.clipboard,
    set_clipboard_text: (a) => void (mock.clipboard = String(a.text)),
    get_autostart: () => mock.autostart,
    add_snippet: (a) => {
      const s = a.snippet as Snippet
      write([...lib.snippets.filter((x) => x.id !== s.id), s])
      return snapshot()
    },
    update_snippet: (a) => {
      Object.assign(byId(a.id), a.edit)
      write(lib.snippets)
      return snapshot()
    },
    patch_snippet: (a) => {
      const s = byId(a.id)
      const p = a.patch as { pinned?: boolean }
      if (p.pinned !== undefined) Object.assign(s, { pinned: p.pinned, pinnedAt: p.pinned ? Date.now() : 0 })
      write(lib.snippets)
      return snapshot()
    },
    delete_snippet: (a) => {
      write(lib.snippets.filter((x) => x.id !== a.id))
      return snapshot()
    },
    // The revision check is the real one's: a stale base is refused
    save_snippets: (a) => {
      if (a.baseRevision != null && a.baseRevision !== lib.revision) throw { kind: "stale", revision: lib.revision }
      write(a.snippets as Snippet[])
      return lib.revision
    },
    // Pack metadata by intent, each answering with the registry (paths
    // resolved) the way Rust does; a pack that is only a name on prompts
    // gets metadata when locked or given a file
    set_pack_locked: (a) => {
      const name = String(a.name)
      const locked = a.locked === true
      packs = packs.some((p) => p.name === name)
        ? packs.map((p) => (p.name === name ? { ...p, locked } : p))
        : [...packs, { name, locked, path: "" }]
      return packs
    },
    // The colour is left out while unset, as Rust leaves it out of config.json
    set_pack_color: (a) => {
      const name = String(a.name)
      const color = typeof a.color === "string" && a.color ? a.color : undefined
      const recolour = (p: PackMeta): PackMeta => {
        const next = { ...p }
        delete next.color
        if (color) next.color = color
        return next
      }
      packs = packs.some((p) => p.name === name)
        ? packs.map((p) => (p.name === name ? recolour(p) : p))
        : [...packs, recolour({ name, locked: false, path: "" })]
      return packs
    },
    // Rust keeps only the names it has metadata for; the mock has no
    // reconciler, so a pack named only on prompts gets an entry here
    arrange_packs: (a) => {
      const names = (a.names as string[]).map(String)
      const meta = (n: string) => packs.find((p) => p.name === n) ?? { name: n, locked: false, path: "" }
      packs = [...names.map(meta), ...packs.filter((p) => !names.includes(p.name))]
      packsArranged = true
      return packs
    },
    delete_pack: (a) => (packs = packs.filter((p) => p.name !== a.name)),
    add_pack: (a) => {
      const name = String(a.name)
      const taken = [...packs.map((p) => p.name), ...lib.snippets.map((s) => s.pack)].find(
        (n) => n.toLowerCase() === name.toLowerCase()
      )
      if (taken) throw `Pack "${taken}" already exists`
      packs = [...packs, { name, locked: false, path: `C:\\mock\\packs\\${name}.json` }]
      return packs
    },
    add_pack_file: (a) => {
      const name = String(a.name)
      const path = `C:\\mock\\packs\\${name}.json`
      packs = packs.some((p) => p.name === name)
        ? packs.map((p) => (p.name === name ? { ...p, path: p.path || path } : p))
        : [...packs, { name, locked: false, path }]
      return packs
    },
    rename_pack: (a) => {
      packs = packs.map((p) => (p.name === a.from ? { ...p, name: String(a.to) } : p))
      write(lib.snippets.map((s) => (s.pack === a.from ? { ...s, pack: String(a.to) } : s)))
      return snapshot()
    },
    save_prefs: (a) => void Object.assign(config, (a as { prefs: object }).prefs),
    set_hotkey: (a) => void (config.hotkey = String(a.hotkey)),
    create_generated_file: (a) => {
      const path = `C:\\mock\\packs\\generated\\generated-${Object.keys(mock.files).length + 1}.json`
      const prompts = lib.snippets
        .filter((s) => s.pack === a.name)
        .map(({ title, tags, text, group }) => ({ title, tags, text, ...(group ? { group } : {}) }))
      mock.files[path] = a.name ? JSON.stringify({ name: a.name, prompts }, null, 2) : "[]"
      return path
    },
    // File readers answer with a small pack, so the import paths can be
    // walked: Settings' "import from this pack's file" reads it, and the
    // generate dialog's agent step reads what `files` holds for its file
    read_pack_file: (a) => {
      const path = String(a.path)
      // A linked file is the user's: it is there or it isn't
      if (packs.some((p) => p.link === path)) {
        if (mock.files[path] === undefined) throw `${path}: The system cannot find the file specified. (os error 2)`
        return mock.files[path]
      }
      return mock.files[path] ?? JSON.stringify(MOCK_FILE_PACK(path), null, 2)
    },
    // The picker "picks" `pick`; Rust's refusals are kept: a file another
    // pack follows, and one in the data folder
    link_pack_file: (a) => {
      const name = String(a.name)
      const path = mock.pick
      if (path === null) return null
      if (path.toLowerCase().includes("\\io.github.bekalpaslan.promptline\\") || path.startsWith("C:\\mock\\")) {
        throw "That file is one Promptline writes. Link a file in your project instead, such as <repo>\\.promptline\\<pack>.json"
      }
      const other = packs.find((p) => p.name !== name && p.link?.toLowerCase() === path.toLowerCase())
      if (other) throw `Pack "${other.name}" already follows that file`
      mock.files[path] ??= JSON.stringify(TEAM_FILE_PACK, null, 2)
      packs = packs.some((p) => p.name === name)
        ? packs.map((p) => (p.name === name ? { ...p, link: path } : p))
        : [...packs, { name, locked: false, path: "", link: path }]
      return packs
    },
    unlink_pack_file: (a) => {
      packs = packs.map((p) => {
        if (p.name !== a.name) return p
        const next = { ...p }
        delete next.link
        return next
      })
      return packs
    },
    import_pack_file: () => JSON.stringify(MOCK_FILE_PACK("picked.json"), null, 2),
    // The Save dialog "picks" a file named from `name`; `calls` holds the text
    export_pack_file: (a) => `C:\\mock\\export\\${String(a.name)}.json`,
    // Window and shell commands: nothing to do in a browser, but they must
    // not read as unhandled (an unhandled `hide_popup` would be a real bug)
    edit_in_manager: () => null,
    hide_popup: () => null,
    // Keep open answers the state it set, as Rust does
    set_keep_open: (a) => a.on === true,
    quit_now: () => null,
    open_url: () => null,
    show_in_folder: () => null,
    open_data_dir: () => null,
    set_autostart: (a) => void (mock.autostart = a.enabled === true),
    get_update_state: () => ({
      autoCheck: mock.update.autoCheck,
      available: mock.update.available,
    }),
    set_update_check: (a) => void (mock.update.autoCheck = a.enabled === true),
    // As Rust's `check`: a find is stored and announced; nothing newer while
    // a find is stored clears it and announces null (the feed went back)
    check_for_updates: () => {
      if (mock.update.next) {
        mock.update.available = mock.update.next
        mock.emit("update-available", mock.update.next)
      } else if (mock.update.available) {
        mock.update.available = null
        mock.emit("update-available", null)
      }
      return mock.update.next
    },
    install_update: () => null,
    dismiss_update: () => null,
    // The paste itself can't happen here; `calls` shows what would be pasted.
    // The real one bumps `uses`, and the manager relies on the change event.
    // It answers "pasted", or "copied" when Rust fell back to copy-only
    // because the manager was the foreground window (`pasteResult` sets it)
    paste_snippet: (a) => {
      const s = lib.snippets.find((x) => x.id === a.id)
      if (s) {
        s.uses = (s.uses || 0) + 1
        write(lib.snippets)
      }
      return a.paste ? mock.pasteResult : "copied"
    },
    // @tauri-apps/api/event: listen / unlisten
    "plugin:event|listen": (a) => {
      const ids = listeners.get(String(a.event)) ?? []
      listeners.set(String(a.event), [...ids, a.handler as number])
      return a.handler
    },
    "plugin:event|unlisten": () => null,
    // @tauri-apps/api/window: the hint bar moves the window; nothing to move here
    "plugin:window|start_dragging": () => null,
  }

  Object.assign(window, {
    __mock: mock,
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "mock" }, currentWebview: { label: "mock" } },
      transformCallback(cb: (data: unknown) => void) {
        const id = nextId++
        callbacks.set(id, cb)
        return id
      },
      unregisterCallback: (id: number) => callbacks.delete(id),
      convertFileSrc: (path: string) => path,
      // A promise either way, as the real invoke answers: a command's throw
      // arrives as the rejection the UI's catch blocks read
      invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
        calls.push({ cmd, args })
        return Promise.resolve().then(() => {
          if (mock.fail.has(cmd)) throw `mock: ${cmd} refused`
          const run = commands[cmd]
          if (!run) {
            console.info(`[mock] unhandled command ${cmd}`, args)
            return null
          }
          return run(args ?? {})
        })
      },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      unregisterListener(event: string, id: number) {
        listeners.set(event, (listeners.get(event) ?? []).filter((x) => x !== id))
      },
    },
  })
  console.info(`[mock] fake Tauri backend: ${lib.snippets.length} prompts`)
}
