import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { C } from "@/lib/core"
import { dismissUpdate, installUpdate, type UpdateInfo } from "@/lib/update"
import { say, sayErr } from "./status"

// The notes are the release's own text, rendered as plain blocks
// (`C.releaseNotesBlocks`), never as HTML: nothing from the feed reaches
// `innerHTML`, so a malformed or hostile release note can't run script or
// carry a live link. Install flushes the editor's pending autosave first —
// the updater plugin ends the process once the install starts, so anything
// still only debounced in the editor would otherwise be lost. A save that
// fails stops the install.
export function UpdateOffer({
  open,
  info,
  onClose,
  flush,
}: {
  open: boolean
  info: UpdateInfo | null
  onClose: () => void
  flush: () => Promise<void>
}) {
  const [installing, setInstalling] = useState(false)

  // A later check that finds nothing newer takes the version back (the feed
  // went back a release; App closes the offer, A1-L4). Said, so an open
  // offer doesn't just vanish from under the pointer
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (info) {
      shown.current = open ? info.version : null
    } else if (shown.current) {
      say(`Promptline ${shown.current} is no longer offered; you're on the latest version`)
      shown.current = null
    }
  }, [open, info])

  if (!info) return null

  const later = () => {
    void dismissUpdate(info.version).catch(() => {})
    onClose()
  }

  const install = async () => {
    setInstalling(true)
    try {
      await flush()
    } catch {
      // The save has said why. Installing now would end the process with
      // the edit only in the editor; the next Install tries the save again
      // (A1-L2)
      sayErr("The update didn't start: your last edit isn't saved. Install tries the save again.")
      setInstalling(false)
      return
    }
    try {
      await installUpdate()
    } catch (e) {
      sayErr(`Couldn't install the update: ${String(e)}`)
      setInstalling(false)
    }
  }

  const blocks = C.releaseNotesBlocks(info.notes)

  // While it installs, nothing puts the offer away: Escape and the overlay
  // are ignored and the × goes. The download carries on whatever the dialog
  // does and the plugin ends the process when the installer starts, so
  // closing it only hid that the app was about to quit under whatever the
  // user went back to editing (A1-M1)
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !installing && later()}>
      <DialogContent showCloseButton={!installing}>
        <DialogHeader>
          <DialogTitle>Promptline {info.version} is available</DialogTitle>
          <DialogDescription>
            You have {__APP_VERSION__}. Installing shows a small progress window, then Promptline restarts.
          </DialogDescription>
        </DialogHeader>
        {blocks.length > 0 && (
          <div role="region" aria-label="Release notes" className="max-h-[50vh] overflow-y-auto text-ui">
            {(() => {
              const rendered: React.ReactNode[] = []
              let pendingItems: string[] = []
              const flushItems = (key: string) => {
                if (pendingItems.length) {
                  rendered.push(
                    <ul key={key} className="list-disc pl-5">
                      {pendingItems.map((text, i) => (
                        <li key={i}>{text}</li>
                      ))}
                    </ul>
                  )
                  pendingItems = []
                }
              }
              blocks.forEach((b, i) => {
                if (b.kind === "item") {
                  pendingItems.push(b.text)
                  return
                }
                flushItems(`ul-${i}`)
                if (b.kind === "heading") {
                  rendered.push(
                    <h3 key={i} className="text-ui font-semibold">
                      {b.text}
                    </h3>
                  )
                } else {
                  rendered.push(<p key={i}>{b.text}</p>)
                }
              })
              flushItems("ul-end")
              return rendered
            })()}
          </div>
        )}
        {/* Always in the tree, so the line is announced when it fills; out
            of the layout (sr-only) until then. Pressing Install disabled the
            focused button and dropped focus to the body, so a screen reader
            heard nothing, and the next Tab reached the × (A1-L5) */}
        <p role="status" className={installing ? "text-ui text-muted-foreground" : "sr-only"}>
          {installing && "Downloading the update. It can't be cancelled now; Promptline restarts once it's installed."}
        </p>
        <DialogFooter>
          <Button size="sm" variant="secondary" disabled={installing} onClick={later}>
            Later
          </Button>
          {/* Focusable while disabled (aria-disabled, not the attribute), so
              focus stays on it, the one stop left in the dialog */}
          <Button
            size="sm"
            disabled={installing}
            focusableWhenDisabled
            className="aria-disabled:opacity-50"
            onClick={() => void install()}
          >
            {installing ? "Installing…" : "Install and restart"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
