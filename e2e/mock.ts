// The test driver's side of `window.__mock` (src/lib/dev-mock.ts): open a
// window against the fake backend, read the invokes it made, set the
// clipboard and fire backend events. Everything here goes through
// page.evaluate, so a spec never reaches into React.
import type { Page } from "@playwright/test"

export interface Call {
  cmd: string
  args: Record<string, unknown> | undefined
}

export interface MockSnippet {
  id: string
  title: string
  text: string
  tags: string[]
  pack: string
  group: string
  uses: number
  pinned: boolean
  autoEnter?: boolean
}

type Surface = "popup" | "manager"

// `mode` is the `?mock=` value: "" for the seeded library, "empty" for a first run
export async function open(page: Page, surface: Surface, mode = "") {
  const path = surface === "popup" ? "/popup.html" : "/"
  // The real windows: the popup opens at 400×600, the manager at 1000×800
  await page.setViewportSize(surface === "popup" ? { width: 400, height: 600 } : { width: 1000, height: 800 })
  await page.goto(`${path}?mock${mode ? `=${mode}` : ""}`)
  // The mock is installed before React renders, and `get_snippets` is the
  // first thing either window asks for; the first paint follows it
  await page.waitForFunction(() => (window as unknown as { __mock?: { calls: Call[] } }).__mock?.calls.some((c) => c.cmd === "get_snippets"))
}

export function calls(page: Page, cmd?: string): Promise<Call[]> {
  return page.evaluate((cmd) => {
    const all = (window as unknown as { __mock: { calls: Call[] } }).__mock.calls
    return cmd ? all.filter((c) => c.cmd === cmd) : all
  }, cmd)
}

export function library(page: Page): Promise<MockSnippet[]> {
  return page.evaluate(() => (window as unknown as { __mock: { library: { snippets: MockSnippet[] } } }).__mock.library.snippets)
}

export function setClipboard(page: Page, text: string) {
  return page.evaluate((text) => void ((window as unknown as { __mock: { clipboard: string } }).__mock.clipboard = text), text)
}

// Stands in for an agent writing the file Generate handed it
export function writeFile(page: Page, path: string, text: string) {
  return page.evaluate(
    ([path, text]) => void ((window as unknown as { __mock: { files: Record<string, string> } }).__mock.files[path] = text),
    [path, text]
  )
}

export function readFile(page: Page, path: string): Promise<string> {
  return page.evaluate((path) => (window as unknown as { __mock: { files: Record<string, string> } }).__mock.files[path], path)
}

// Stands in for the user deleting or moving a file (a linked pack's, say)
export function deleteFile(page: Page, path: string) {
  return page.evaluate((path) => void delete (window as unknown as { __mock: { files: Record<string, string> } }).__mock.files[path], path)
}

// The file the next link_pack_file "picks" in its dialog; null cancels it
export function setPick(page: Page, path: string | null) {
  return page.evaluate((path) => void ((window as unknown as { __mock: { pick: string | null } }).__mock.pick = path), path)
}

// Makes every call of `cmd` reject from now on (the mock's `fail` set)
export function failCommand(page: Page, cmd: string) {
  return page.evaluate((cmd) => void (window as unknown as { __mock: { fail: Set<string> } }).__mock.fail.add(cmd), cmd)
}

export function setPasteResult(page: Page, result: "pasted" | "copied") {
  return page.evaluate((result) => void ((window as unknown as { __mock: { pasteResult: string } }).__mock.pasteResult = result), result)
}

export function emit(page: Page, event: string, payload?: unknown) {
  return page.evaluate(
    ([event, payload]) => (window as unknown as { __mock: { emit(e: string, p?: unknown): void } }).__mock.emit(event as string, payload),
    [event, payload]
  )
}

export interface MockUpdateInfo {
  version: string
  notes: string
}

// Patches `window.__mock.update` before a check: `next` stages what the
// next check_for_updates finds, `available`/`autoCheck` set the state
// get_update_state answers straight away
export function setUpdate(
  page: Page,
  patch: Partial<{ autoCheck: boolean; available: MockUpdateInfo | null; next: MockUpdateInfo | null }>
) {
  return page.evaluate(
    (patch) =>
      Object.assign(
        (window as unknown as { __mock: { update: Record<string, unknown> } }).__mock.update,
        patch
      ),
    patch
  )
}
