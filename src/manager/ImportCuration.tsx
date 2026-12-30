import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { C, type ImportRow, type ImportUndo } from "@/lib/core"
import { Chip } from "@/components/prompt-bits"
import { fieldVariants } from "@/components/field"
import { cn } from "@/lib/utils"
import { useManager } from "./state"
import { say, sayErr, sayUndo } from "./status"

/** `asNew`: a changed prompt the user would rather have beside the old one */
type Row = ImportRow & { asNew?: boolean }

// Import preview as a curation list: every prompt is reviewed (and can be
// excluded) before anything lands in the library. Shared by Settings → library
// imports and the Generate-with-AI dialog.
export function ImportCuration({
  raw: initialRaw,
  defaultName,
  targetPack,
  onClose,
  onImported,
}: {
  raw: string
  defaultName?: string
  /** A linked file's review: its prompts land in this pack, whatever name the file declares */
  targetPack?: string
  onClose: () => void
  /** Called after a successful import, in addition to onClose. */
  onImported?: () => void
}) {
  const m = useManager()
  // Bad JSON is shown inline with the text kept editable, not toasted away:
  // the user pasted it, and the fix is often one stray character
  const [draft, setDraft] = useState(initialRaw)
  const [raw, setRaw] = useState(initialRaw)
  const diag = useMemo(() => C.diagnosePack(raw), [raw])
  const singlePack = diag.ok && diag.packs.length === 1
  const multiPack = diag.ok && diag.packs.length > 1
  const [busy, setBusy] = useState(false)
  const [packName, setPackName] = useState(() => {
    if (!diag.ok || !singlePack) return ""
    if (targetPack) return targetPack
    const name = diag.packs[0].name
    return name === "Imported" && defaultName ? defaultName : name
  })
  // One row per prompt; a dupe (same title and text in the library) starts unticked
  const rowsFor = (d: typeof diag): Row[] => (d.ok ? C.importRows(d.packs, m.snippets, targetPack) : [])
  const [picked, setRows] = useState<Row[]>(() => rowsFor(diag))
  // What the linked pack holds is read from the library as it is now, not as
  // it was when the review opened: adding a prompt it has makes a second copy
  const now = rowsFor(diag)
  const rows = picked.map((r, i): Row => {
    const { held, replaces, elsewhere } = now[i] ?? r
    return { ...r, held, replaces, elsewhere, include: r.include && !held }
  })

  // Focus comes into the review when it opens and goes back when it closes,
  // rather than falling to the page with the button that had it
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = document.activeElement
    root.current?.focus({ preventScroll: true })
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus()
      })
    }
  }, [])
  const region = { ref: root, tabIndex: -1, role: "region", "aria-label": targetPack ? `Review for ${targetPack}` : "Import review" } as const

  if (!diag.ok) {
    return (
      <div {...region} className="mt-3 flex flex-col gap-2 rounded-md bg-secondary/60 p-3 text-ui text-muted-foreground focus-ring">
        <div role="alert" className="text-destructive">Can't import: {diag.message}</div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Pack JSON"
          spellCheck={false}
          rows={6}
          className={cn(fieldVariants(), "w-full resize-y p-2 font-mono")}
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => {
              setRaw(draft)
              setRows(rowsFor(C.diagnosePack(draft)))
            }}
          >
            Retry
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  const included = rows.filter((r) => r.include).length
  const dupes = rows.filter((r) => r.dupe).length
  const held = rows.filter((r) => r.held).length
  const updates = (r: Row) => !!r.replaces && !r.asNew
  const changed = rows.filter((r) => r.replaces).length
  const updating = rows.filter((r) => r.include && updates(r)).length
  const adding = included - updating
  // A linked file with nothing the pack lacks: said, with no list to tick
  if (targetPack && rows.length > 0 && held === rows.length) {
    return (
      <div {...region} className="mt-3 flex items-center gap-2 rounded-md bg-secondary/60 px-3 py-2 text-ui text-muted-foreground focus-ring">
        <span role="status">Nothing to add: this pack already has {rows.length === 1 ? "the file's one prompt" : `all ${rows.length} of the file's prompts`}</span>
        <Button size="sm" variant="secondary" className="ml-auto" onClick={onClose}>
          Close
        </Button>
      </div>
    )
  }
  const hiding = rows.filter((r) => r.hidden.length > 0).length
  const marks = [
    changed && `${changed} changed`,
    held && `${held} already in this pack`,
    dupes > held && `${dupes - held} already in ${targetPack ? "other packs" : "library"}`,
    hiding && `${hiding} with hidden text`,
  ].filter(Boolean)
  const setAll = (pred: (r: Row) => boolean) => setRows((rs) => rs.map((r) => ({ ...r, include: pred(r) })))

  const confirm = async () => {
    if (busy) return
    // "work" typed beside a pack "Work" means that pack, lock and all
    const names = m.packNames()
    const target = C.packNamed(names, packName.trim())
    if (singlePack && m.isLocked(target)) {
      sayErr(`Pack "${target}" is locked — pick another name`)
      return
    }
    setBusy(true)
    // A single-pack import lands in the name typed above; a prompt bound
    // for a locked pack is skipped and counted (C.curateImport)
    const { prompts, skippedLocked } = C.curateImport(rows.map((r) => (r.asNew ? { ...r, replaces: "" } : r)), m.isLocked, singlePack ? packName : undefined, names)
    const done: { undo?: ImportUndo } = {}
    try {
      // Into the current library, not this render's copy
      await m.persist((cur) => {
        const { list, undo } = C.applyImport(cur, prompts, () => crypto.randomUUID())
        done.undo = undo
        return list
      })
    } catch {
      setBusy(false) // persist already toasted; the list stays for a retry
      return
    }
    onClose()
    onImported?.()
    const undo = done.undo
    const updated = undo?.changed.length ?? 0
    const added = prompts.length - updated
    if (undo && updated) {
      // An update writes over what was there, so it can be taken back
      const quieted = undo.changed.filter((c) => c.before.autoEnter).length
      sayUndo(
        `Updated ${C.plural(updated, "prompt")}${added ? `, added ${added}` : ""}${quieted ? `; Auto paste is off on ${quieted === updated ? (updated === 1 ? "it" : "them") : quieted}` : ""}`,
        () => void m.persist((cur) => C.undoImport(cur, undo)).then(() => say("Restored"), () => {})
      )
      return
    }
    say(`Imported ${C.plural(added, "prompt")}${skippedLocked ? ` (${skippedLocked} skipped — locked pack)` : ""}`)
  }

  return (
    <div {...region} className="mt-3 flex max-h-75 flex-col rounded-md focus-ring bg-secondary/60 text-ui text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span>
          {C.plural(rows.length, "prompt")}
          {marks.length > 0 && ` (${marks.join(", ")})`}
        </span>
        {/* A linked file's prompts go to the pack that follows it */}
        {singlePack && !targetPack && (
          <>
            <label htmlFor="import-pack-name">as pack:</label>
            <input
              id="import-pack-name"
              value={packName}
              onChange={(e) => setPackName(e.target.value)}
              spellCheck={false}
              className={cn(fieldVariants({ size: "sm" }), "w-42")}
            />
          </>
        )}
        {/* Bulk selection: `dupes` was computed but never offered */}
        <span className="ml-auto flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => setAll(() => true)}>
            All
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setAll(() => false)}>
            None
          </Button>
          {dupes > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setAll(C.offersImport)}>
              Only new
            </Button>
          )}
        </span>
      </div>
      <div className="overflow-y-auto p-1 px-2">
        {rows.length === 0 && <div className="px-2 py-2">No usable prompts found in the pack.</div>}
        {rows.map((r, i) => {
          // Not a <label>: label activation forwards to the checkbox's hidden
          // form input, and WebView2 scrolls that input into view — jumping the
          // dialog to the top. Toggle in React; the checkbox is purely visual.
          const toggle = () =>
            setRows((rs) => rs.map((x, j) => (j === i ? { ...x, include: !x.include } : x)))
          const asNew = (on: boolean) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, asNew: on, include: true } : x)))
          return (
            <div key={i} className="flex items-center gap-2">
            <div
              role="checkbox"
              aria-checked={r.include}
              aria-disabled={r.held || undefined}
              tabIndex={r.held ? -1 : 0}
              className={cn("relative flex min-w-0 flex-1 select-none items-center gap-2 rounded-sm p-1 focus-ring", r.held ? "opacity-60" : "cursor-pointer hover:bg-secondary")}
              onClick={r.held ? undefined : toggle}
              onKeyDown={(e) => {
                if (r.held) return
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault()
                  toggle()
                }
              }}
            >
              <Checkbox checked={r.include} disabled={r.held} className="pointer-events-none" tabIndex={-1} aria-hidden />
              <span className="min-w-0 max-w-[50%] truncate font-semibold text-foreground" title={r.title}>{r.title}</span>
              {/* Pack and group names are whatever the file says: capped
                  so a long one leaves the row's title and text their room */}
              {multiPack && (
                <Chip tone="primary" title={`Pack: ${r.packName}`} className="max-w-[25%] overflow-hidden">
                  <span className="min-w-0 truncate">{r.packName}</span>
                </Chip>
              )}
              {r.group && (
                <Chip title={`Group: ${r.group}`} className="max-w-[25%] overflow-hidden">
                  <span className="min-w-0 truncate">{r.group}</span>
                </Chip>
              )}
              <span className="min-w-0 flex-1 truncate">{r.text.replace(/\s+/g, " ").slice(0, 80)}</span>
              {(r.held || (r.dupe && !r.replaces)) && (
                <Chip title={r.elsewhere ? `Already in ${r.elsewhere}` : undefined} className="max-w-[30%] overflow-hidden">
                  {r.held ? "in this pack" : r.elsewhere ? `in ${r.elsewhere}` : "dupe"}
                </Chip>
              )}
              {/* Seen, the Update switch beside the row says it */}
              {r.replaces && <span className="sr-only">changed</span>}
              {/* Starts unticked (C.importRows): what reaches a model or a
                  terminal is more than this row can show */}
              {r.hidden.length > 0 && (
                <Chip
                  tone="warn"
                  title={`${C.describeHidden(r.hidden)}: they don't show here, but whatever you paste into receives them`}
                >
                  hidden text
                </Chip>
              )}
            </div>
            {/* Beside the checkbox, not in it: a button inside one is
                neither to a screen reader */}
            {r.replaces && (
              <div role="group" aria-label={`How to bring in ${r.title}`} className="flex shrink-0 gap-0.5 rounded-md bg-secondary p-0.5">
                {[false, true].map((on) => (
                  <Button
                    key={String(on)}
                    size="xs"
                    variant="ghost"
                    aria-pressed={!!r.asNew === on}
                    title={on ? "Keep the pack's prompt and add the file's beside it" : "Replace the pack's prompt with the file's; its uses, pin and saved values stay"}
                    className={cn(!!r.asNew === on ? "bg-background text-foreground hover:bg-background" : "text-muted-foreground")}
                    onClick={() => asNew(on)}
                  >
                    {on ? "Add as new" : "Update"}
                  </Button>
                ))}
              </div>
            )}
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-3 py-2">
        <Button size="sm" disabled={included === 0 || busy} onClick={() => void confirm()}>
          {busy
            ? "Adding…"
            : updating
              ? `Update ${C.plural(updating, "prompt")}${adding ? `, add ${adding}` : ""}`
              : `Add ${C.plural(adding, "prompt")}`}
        </Button>
        <Button size="sm" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
