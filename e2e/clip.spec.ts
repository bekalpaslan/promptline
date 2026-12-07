// The launch clip on promptline.cc and in the README (SITE-01, D-01, D-02):
// Claude Code proposes a plan in a Windows Terminal, the hotkey brings the
// real popup over it, a click on Go ahead (set to Auto enter, its mark on
// the row) pastes it and presses Enter, and Claude starts on the plan. The
// approval pitch since 2026-12-07; until then the clip pasted a copied stack
// trace into Root cause first. `npm run clip` runs this via
// playwright.clip.config.ts (playwright.config.ts ignores it), then
// scripts/clip-encode.mjs encodes docs/clip/. Every frame is a screenshot of
// a staged state held for a counted number of frames, never wall-clock
// video, so a rerun writes the same frames (D-01).
import { expect, test, type Page } from "@playwright/test"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"

const FPS = 15 // documented; scripts/clip-encode.mjs uses the same number
const SECONDS = 10
const OUT = "test-results/clip-frames"
const THEMES = ["light", "dark"] as const satisfies readonly string[]

// Frame counts per state, summing to 150 (10.0s at 15 fps): the plan 1.6s,
// "Ctrl Alt V" + popup 1.0s, the pointer coming in 0.4s and 0.2s, on Go
// ahead 0.8s, the click 0.33s, pasted in Claude Code's input with Auto
// enter's Enter on screen 0.93s, sent
// 1.33s, and Claude at work on the plan 3.4s (the poster).
const T = { plan: 24, summon: 15, enter: 6, travel: 3, hover: 12, click: 5, pasted: 14, sent: 20, working: 51 }

interface Scene {
  keys(list: string[] | null, label?: string): void
  popup(show: boolean): void
  pointer(at: { x: number; y: number; down?: boolean } | null): void
  paste(text: string): void
  send(): void
  work(): void
}
interface Call {
  cmd: string
  args?: Record<string, unknown>
}

function reel(page: Page, dir: string) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  let n = 0
  return {
    async hold(frames: number) {
      // One screenshot per held state, written `frames` times: the state is
      // static for its whole hold, so this is what makes two runs byte-identical.
      const buf = await page.screenshot({ animations: "disabled", caret: "hide" })
      for (let i = 0; i < frames; i++) {
        writeFileSync(`${dir}/${String(n).padStart(4, "0")}.png`, buf)
        n++
      }
    },
    count() {
      return n
    },
  }
}

// The prompt the clip clicks, as the Starter pack ships it
const starter = JSON.parse(readFileSync("packs/starter.json", "utf8")) as { prompts: { title: string; text: string }[] }
const goAhead = starter.prompts.find((p) => p.title === "Go ahead")!

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

for (const theme of THEMES) {
  test(`clip (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await page.addInitScript(() => localStorage.setItem("theme", "system"))
    await page.goto("/e2e/clip-terminal.html")
    const scene = <K extends keyof Scene>(k: K, ...a: Parameters<Scene[K]>) =>
      page.evaluate(({ k, a }) => (window as unknown as { scene: Record<string, (...x: unknown[]) => void> }).scene[k](...a), { k: k as string, a: a as unknown[] })

    const frameEl = await page.locator("#popup").elementHandle()
    const frame = await frameEl!.contentFrame()
    if (!frame) throw new Error("popup iframe has no content frame")
    await frame.waitForFunction(() => (window as unknown as { __mock?: { calls: Call[] } }).__mock?.calls.some((c) => c.cmd === "get_snippets"))

    // The showcase's clipboard is a stack trace for the screenshots; this
    // reply takes none, so the clip's holds a line copied earlier (empty
    // would light the popup's empty-clipboard warning)
    await frame.evaluate(() => {
      const m = (window as unknown as { __mock: { clipboard: string; emit: (e: string) => void } }).__mock
      m.clipboard = "npm run dev"
      m.emit("popup-shown")
    })
    await expect(frame.getByText("TypeError")).toHaveCount(0)

    const r = reel(page, `${OUT}/${theme}`)
    await r.hold(T.plan)

    await scene("keys", ["Ctrl", "Alt", "V"])
    await scene("popup", true)
    // Go ahead is the first pin, and says it presses Enter: the mark beside its title
    const row = frame.getByRole("option", { name: "Go ahead, auto enter", exact: true })
    await expect(frame.getByRole("option").first()).toHaveAccessibleName("Go ahead, auto enter")
    const popupBox = (await page.locator("#popup").boundingBox())!
    const planBoxes = await page.locator(".plan").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => ({ x: b.x, y: b.y, width: b.width, height: b.height })))
    for (const b of planBoxes) expect(overlaps(popupBox, b)).toBe(false)
    await r.hold(T.summon)

    // The pointer comes in from below the popup and settles on the row,
    // level with its title, just left of the slot key, so the title, the
    // Auto enter mark and the text all stay in view
    await scene("keys", null)
    const mark = (await row.locator("[title^='Auto enter']").boundingBox())!
    const slot = (await row.getByText("Ctrl").boundingBox())!
    const target = { x: Math.round(slot.x - 28), y: Math.round(mark.y + mark.height / 2) }
    const path = [
      { x: target.x + 120, y: target.y + 150 },
      { x: target.x + 40, y: target.y + 50 },
    ]
    await scene("pointer", path[0])
    await r.hold(T.enter)
    await scene("pointer", path[1])
    await r.hold(T.travel)
    await page.mouse.move(target.x, target.y)
    await scene("pointer", target)
    await r.hold(T.hover)

    await scene("pointer", { ...target, down: true })
    await page.mouse.click(target.x, target.y)
    let calls: Call[] = []
    await expect(async () => {
      calls = await frame.evaluate(() => (window as unknown as { __mock: { calls: Call[] } }).__mock.calls.filter((c) => c.cmd === "paste_snippet"))
      expect(calls.length).toBe(1)
    }).toPass()
    // A click pastes, and Auto enter asks for the Enter after it
    expect(calls[0].args).toMatchObject({ text: goAhead.text, paste: true, autoEnter: true })
    await r.hold(T.click)

    // Pasted, and the Enter nobody pressed is Auto enter's
    await scene("pointer", null)
    await scene("popup", false)
    await scene("paste", goAhead.text)
    await scene("keys", ["Enter"], "Auto enter presses")
    await expect(page.locator("#typed")).toHaveText(goAhead.text)
    await expect(page.locator("#pointer")).toBeHidden()
    await r.hold(T.pasted)

    await scene("keys", null)
    await scene("send")
    await expect(page.locator("#sent-text")).toHaveText(goAhead.text)
    await r.hold(T.sent)

    await scene("work")
    await r.hold(T.working)

    expect(r.count()).toBe(FPS * SECONDS)
  })
}
