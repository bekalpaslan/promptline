import { useEffect, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { RiArrowDownSLine, RiArrowRightSLine, RiLock2Fill } from "@remixicon/react"
import { Button } from "@/components/ui/button"
import { commitKey, fieldVariants } from "@/components/field"
import { C, type PackMeta } from "@/lib/core"
import { Panel, PanelBody } from "@/components/panel"
import { cn } from "@/lib/utils"
import { DEFAULT_PACK, useManager } from "./state"
import { ImportCuration } from "./ImportCuration"
import { say, sayErr } from "./status"
import { exportToClipboard, packJson } from "./export"
import { Card } from "./settings-bits"

// Packs: what the library holds and where each one's file is; the
// actions that make a pack sit under the list. Backup and import
// are the library-wide jobs, in their own card, each behind one
// button with a two-item menu: seven buttons in two rows mixed the
// four jobs.
export function PacksCard({
  importRaw,
  setImportRaw,
  askDeletePack,
}: {
  /** The pack text under review, shared with the Backup and import card's Import menu, which sets it too */
  importRaw: string | null
  setImportRaw: (raw: string | null) => void
  /** The one delete dialog (menus.tsx), the Settings pane's instance */
  askDeletePack: (name: string, count: number) => void
}) {
  const m = useManager()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [newPackMode, setNewPackMode] = useState(false)
  // A review opened from the sidebar's menu opens its pack's panel, which
  // stays open when the review closes
  const reviewing = m.linkReview
  useEffect(() => {
    if (reviewing) setExpanded((s) => (s.has(reviewing) ? s : new Set(s).add(reviewing)))
  }, [reviewing])
  return (
    <Card title="Packs">
      <div className="flex flex-col gap-1.5">
        {m.packNames().length === 0 && (
          <p className="text-ui text-muted-foreground">No packs yet. New pack makes an empty one; Generate drafts one with an AI.</p>
        )}
        {m.packNames().map((name) => {
          const meta = m.packMeta.find((p) => p.name === name)
          const count = m.snippets.filter((s) => (s.pack || DEFAULT_PACK) === name).length
          // A linked file's review opens its pack's panel (from the sidebar's menu too)
          const isOpen = expanded.has(name) || m.linkReview === name
          const Chev = isOpen ? RiArrowDownSLine : RiArrowRightSLine
          return (
            // The expandable panel (components/panel.tsx), as the trees'
            // pack frames and the editor's Prompt panel: the name on the
            // head, the file and its actions on the body
            <Panel key={name} className="overflow-hidden">
              {/* A real disclosure button: Enter/Space work, state is announced */}
              <button
                type="button"
                aria-expanded={isOpen}
                className="flex w-full cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui text-foreground hover:bg-hover"
                onClick={() => {
                  const next = new Set(expanded)
                  // Closing the panel closes a review open in it
                  if (isOpen) {
                    next.delete(name)
                    if (m.linkReview === name) m.reviewLink(null)
                  } else next.add(name)
                  setExpanded(next)
                }}
              >
                <Chev className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate" title={name}>
                  <bdi>{name}</bdi>
                </span>
                {m.isLocked(name) && <RiLock2Fill className="size-3 shrink-0 text-(--warn)" aria-label="locked" />}
                <span className="text-xs tabular-nums text-muted-foreground">{C.plural(count, "prompt")}</span>
              </button>
              {isOpen && (
                <PanelBody className="flex flex-col gap-2 px-2.5 py-2 text-ui text-muted-foreground">
                  <div className="break-all">{meta?.path || "This pack has no file yet"}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {meta?.path ? (
                      <>
                        <Button
                          size="compact"
                          variant="secondary"
                          onClick={() =>
                            void invoke("set_clipboard_text", { text: meta.path }).then(
                              () => say("Path copied"),
                              (e) => sayErr(`Couldn't copy the path: ${String(e)}`)
                            )
                          }
                        >
                          Copy path
                        </Button>
                        <Button
                          size="compact"
                          variant="secondary"
                          onClick={() =>
                            void invoke("show_in_folder", { path: meta.path }).catch((e) =>
                              sayErr(`Couldn't open the folder: ${String(e)}`)
                            )
                          }
                        >
                          Show in folder
                        </Button>
                        <Button
                          size="compact"
                          variant="secondary"
                          onClick={() =>
                            void invoke<string>("read_pack_file", { path: meta.path })
                              .then(setImportRaw)
                              .catch((e) => sayErr(`Couldn't read the pack file: ${String(e)}`))
                          }
                        >
                          Import from this file…
                        </Button>
                        <Button
                          size="compact"
                          variant="secondary"
                          onClick={() => void exportToClipboard(packJson(m.snippets, name), `Pack "${name}"`)}
                        >
                          Export to clipboard
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="compact"
                        variant="secondary"
                        title="For sharing"
                        onClick={() =>
                          void m.addPackFile(name).then(
                            () => say(`"${name}" now has a file`),
                            (e) => sayErr(`Couldn't create a file for "${name}": ${String(e)}`)
                          )
                        }
                      >
                        Create pack file…
                      </Button>
                    )}
                    <Button
                      size="compact"
                      variant="destructive"
                      disabled={m.isLocked(name)}
                      title={m.isLocked(name) ? "Unlock the pack first (its menu in the sidebar)" : undefined}
                      onClick={() => askDeletePack(name, count)}
                    >
                      {m.isLocked(name) ? "Delete (locked)" : "Delete pack…"}
                    </Button>
                  </div>
                  <LinkedFile name={name} meta={meta} />
                </PanelBody>
              )}
            </Panel>
          )
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="compact" onClick={() => m.openGenerate()}>
          Generate pack with AI…
        </Button>
        {newPackMode ? (
          <input
            autoFocus
            placeholder="Pack name — Enter to create"
            spellCheck={false}
            className={cn(fieldVariants({ size: "sm" }), "min-w-40 flex-1")}
            onKeyDown={(e) => {
              if (e.key === "Escape") setNewPackMode(false)
              if (commitKey(e)) {
                const name = e.currentTarget.value.trim()
                setNewPackMode(false)
                if (name) void m.addPack(name)
              }
            }}
            onBlur={() => setNewPackMode(false)}
          />
        ) : (
          <Button size="compact" variant="secondary" onClick={() => setNewPackMode(true)}>
            New pack
          </Button>
        )}
      </div>
      {importRaw !== null && <ImportCuration raw={importRaw} onClose={() => setImportRaw(null)} />}
      <p className="mt-3 text-ui leading-relaxed text-muted-foreground">
        Click a pack to see its file. Pack files under %APPDATA%\io.github.bekalpaslan.promptline\packs\ are always
        current — copy one to share or back up. An edit made in a file is overwritten on the next save, so bring
        changes in with Import. Imports are reviewed prompt-by-prompt before anything is added. A pack can also follow
        a file in your project, such as &lt;repo&gt;\.promptline\team.json kept in git: Promptline reads it, never
        writes it, and marks the pack when the file holds prompts you don't have.
      </p>
    </Card>
  )
}

// A pack's linked file (BEHAVIOR.md "Linked pack files"): a file in the
// user's project the pack follows, read and never written. Unlinked, one
// button; linked, the path, what it holds against the library, and the
// review, which is the import checklist with the pack as its target.
function LinkedFile({ name, meta }: { name: string; meta?: PackMeta }) {
  const m = useManager()
  const ref = useRef<HTMLDivElement>(null)
  const reviewing = m.linkReview === name
  const raw = m.linkedRaw(name)
  const locked = m.isLocked(name)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const wasReviewing = useRef(false)
  useEffect(() => {
    // Opened from the sidebar's menu, the review may be below the fold
    if (reviewing) ref.current?.scrollIntoView({ block: "nearest" })
    // Closed, focus is back on the button that opens it
    else if (wasReviewing.current && document.activeElement === document.body) reviewButton.current?.focus()
    wasReviewing.current = reviewing
  }, [reviewing])
  if (!meta?.link) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
        <Button
          size="compact"
          variant="secondary"
          title="Follow a pack file kept in your project, such as <repo>\.promptline\team.json"
          onClick={() => void m.linkPackFile(name)}
        >
          Link a file…
        </Button>
      </div>
    )
  }
  const state = m.linkStates[name]
  return (
    <div ref={ref} className="flex flex-col gap-2 border-t border-border pt-2">
      <div>
        <span className="text-foreground">Follows </span>
        <span className="break-all">{meta.link}</span>
      </div>
      {state && (
        <div className={cn(state.status === "changed" ? "text-foreground" : state.status === "current" ? "" : "text-(--warn)")}>
          {state.note}
        </div>
      )}
      {/* Said before the review, whose only answer would be no */}
      {locked && <div>The pack is locked. Unlock it from its menu in the sidebar to bring the file's changes in.</div>}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="compact"
          ref={reviewButton}
          variant={state?.status === "changed" && !locked ? "default" : "secondary"}
          // Nothing to review in a file that isn't one pack: the note says why
          disabled={locked || raw === null || reviewing || state?.status === "unreadable"}
          onClick={() => m.reviewLink(name)}
        >
          Review…
        </Button>
        <Button
          size="compact"
          variant="secondary"
          onClick={() =>
            void invoke("show_in_folder", { path: meta.link }).catch((e) => sayErr(`Couldn't open the folder: ${String(e)}`))
          }
        >
          Show in folder
        </Button>
        <Button size="compact" variant="secondary" onClick={() => void m.unlinkPackFile(name)}>
          Unlink
        </Button>
      </div>
      {reviewing && !locked && raw !== null && (
        <ImportCuration key={raw} raw={raw} targetPack={name} onClose={() => m.reviewLink(null)} />
      )}
    </div>
  )
}
