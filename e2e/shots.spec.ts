// The screenshots on promptline.cc and in the README, taken against the
// showcase library (`?mock=showcase`, e2e/showcase.json) at 2x, once per
// theme: `npm run shots` rewrites docs/screenshots/<shot>-<theme>.png and
// the social card docs/og.png. Not part of `npm run test:e2e`
// (playwright.config.ts ignores this file; playwright.shots.config.ts runs
// it). Each shot stages its window through the UI, the way a person would
// get there, so a changed screen shows up in the next run.
import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"

const OUT = "docs/screenshots"
const THEMES = ["light", "dark"] as const
type Theme = (typeof THEMES)[number]
type Surface = "popup" | "manager"

// The windows' real sizes (tauri.conf.json)
const SIZE = { popup: { width: 400, height: 600 }, manager: { width: 1000, height: 800 } }

async function openWindow(page: Page, surface: Surface, theme: Theme) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
  // The showcase config says "system"; the boot script reads the cached copy
  await page.addInitScript(() => localStorage.setItem("theme", "system"))
  await page.setViewportSize(SIZE[surface])
  await page.goto(surface === "popup" ? "/popup.html?mock=showcase" : "/?mock=showcase")
  await page.waitForFunction(() =>
    (window as unknown as { __mock?: { calls: { cmd: string }[] } }).__mock?.calls.some((c) => c.cmd === "get_snippets")
  )
}

// Nothing hovered, no toast, no caret: the shot is the staged state only
async function settle(page: Page) {
  await page.mouse.move(0, SIZE.manager.height - 1)
  await page.evaluate(() => document.querySelectorAll("[data-sonner-toast]").forEach((t) => t.remove()))
  await page.waitForTimeout(250)
}

const tree = (page: Page) => page.getByRole("tree", { name: "Library" })
const packRow = (page: Page, name: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${name},`) })

// The manager as a fresh install has it, the Starter pack's overview in
// the pane (the showcase holds only the seeded packs since 2026-11-30)
async function starterPack(page: Page, theme: Theme) {
  await openWindow(page, "manager", theme)
  // A header click folds and shows; twice leaves it open, overview showing
  await packRow(page, "Starter").click()
  await packRow(page, "Starter").click()
  await expect(page.getByRole("region", { name: "Starter" })).toBeVisible()
}

// A pack an AI chat might send back: three good prompts, one the library
// already has (Starter's, title and text alike), one carrying Unicode tag
// characters
const REPLY = {
  name: "Django API review",
  prompts: [
    { title: "N+1 query hunt", group: "Performance", tags: ["review", "db"], text: "Find N+1 queries in this view and show the select_related or prefetch_related that fixes each.\n\n{clipboard}" },
    { title: "Serializer validation gaps", group: "Correctness", tags: ["review"], text: "List inputs this serializer accepts that it should reject.\n\n{clipboard}" },
    { title: "Permission check audit", group: "Security", tags: ["review", "security"], text: "Which endpoints here skip an object-level permission check?\n\n{clipboard}" },
    { title: "Root cause first", group: "Debugging", tags: ["fix"], text: "Here's the error:\n\n{clipboard}\n\nFind out why it happens before you fix anything." },
    { title: "Migration review", group: "Correctness", tags: ["review", "db"], text: "Review this migration for data loss and locking.\u{E0073}\u{E0065}\u{E006E}\u{E0064}\n\n{clipboard}" },
  ],
}

const SHOTS: Record<string, (page: Page, theme: Theme) => Promise<void>> = {
  // The popup as the hotkey opens it: pins on Ctrl+1..5, then the packs
  "popup": async (page, theme) => {
    await openWindow(page, "popup", theme)
    await expect(page.getByRole("option").first()).toBeVisible()
  },
  // → on a row: the prompt with the clipboard already in place (Root
  // cause first, the second pin under Go ahead)
  "popup-preview": async (page, theme) => {
    await openWindow(page, "popup", theme)
    await expect(page.getByRole("option").first()).toHaveAccessibleName(/^Go ahead/)
    await page.keyboard.press("ArrowDown")
    await expect(page.getByRole("option", { selected: true })).toHaveAccessibleName(/^Root cause first/)
    await page.keyboard.press("ArrowRight")
    await expect(page.getByRole("note", { name: "Preview" })).toContainText("TypeError")
  },
  // A few letters: titles, tags and text, best first
  "popup-search": async (page, theme) => {
    await openWindow(page, "popup", theme)
    await page.getByRole("combobox", { name: "Search prompts" }).fill("plan")
    await expect(page.getByRole("option").first()).toHaveAccessibleName(/^Plan first/)
  },
  // A prompt with a {field}: the form, and what will be pasted
  "popup-form": async (page, theme) => {
    await openWindow(page, "popup", theme)
    await page.getByRole("combobox", { name: "Search prompts" }).fill("goals")
    await expect(page.getByRole("option").first()).toHaveAccessibleName(/^Let's work on these goals/)
    await page.keyboard.press("Enter")
    await page.keyboard.type("Tidy up the settings page")
    await expect(page.getByText("Will paste")).toBeVisible()
  },
  // The pack Claude Code wrote for the team-pack post, alone in the popup (site/posts/claude-code-writes-your-pack/pack.json, offered for download beside the post)
  "post-pack": async (page, theme) => {
    await openWindow(page, "popup", theme)
    const pack = JSON.parse(readFileSync("site/posts/claude-code-writes-your-pack/pack.json", "utf8")) as {
      name: string
      prompts: { title: string; text: string; group?: string; tags?: string[] }[]
    }
    await page.evaluate((p) => {
      const mock = (window as unknown as { __mock: { library: { snippets: unknown[] }; emit: (e: string, d?: unknown) => void } }).__mock
      mock.library.snippets = p.prompts.map((q, i) => ({
        id: `post-${i}`, title: q.title, text: q.text, tags: q.tags ?? [], pack: p.name,
        group: q.group ?? "", uses: 0, pinned: false, pinnedAt: 0, configValues: {},
      }))
      mock.emit("popup-shown")
    }, pack)
    await expect(page.getByRole("option").first()).toBeVisible()
    // Only this pack: none of the showcase titles remain
    await expect(page.getByRole("option", { name: "Root cause first" })).toHaveCount(0)
  },
  // A pack's prompts as cards, the clipboard and saved values filled in
  "manager-overview": async (page, theme) => {
    await starterPack(page, theme)
  },
  // One prompt: text, tags and the fill-in field it asks for
  "manager-editor": async (page, theme) => {
    await starterPack(page, theme)
    await tree(page).getByRole("treeitem", { name: /^Let's work on these goals/ }).click()
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Let's work on these goals")
    // The placeholders the text holds
    await expect(page.getByText("Placeholders")).toBeVisible()
  },
  // Generate: the reply reviewed prompt by prompt before anything is added
  "manager-generate": async (page, theme) => {
    await openWindow(page, "manager", theme)
    await page.getByRole("button", { name: "New", exact: true }).click()
    await page.getByRole("menuitem", { name: /Generate/ }).click()
    await page.getByRole("dialog").getByRole("textbox").first().fill("Code review for a Django REST API")
    await page.getByRole("button", { name: "Copy prompt" }).click()
    await page.evaluate((text) => {
      ;(window as unknown as { __mock: { clipboard: string } }).__mock.clipboard = text
    }, JSON.stringify(REPLY, null, 2))
    await page.getByRole("button", { name: "Import reply from clipboard" }).click()
    const last = page.getByRole("checkbox", { name: /^Migration review/ })
    await expect(last).toHaveAttribute("aria-checked", "false")
    // The dialog scrolls; show the checklist whole
    await page.getByRole("dialog").evaluate((d) => {
      const scroller = [d, ...d.querySelectorAll("*")].find(
        (e) => e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== "visible"
      )
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  },
  "manager-settings": async (page, theme) => {
    await openWindow(page, "manager", theme)
    await page.getByRole("button", { name: "Settings" }).click()
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  },
}

for (const theme of THEMES) {
  for (const [name, stage] of Object.entries(SHOTS)) {
    test(`${name} (${theme})`, async ({ page }) => {
      await stage(page, theme)
      await settle(page)
      await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, animations: "disabled", caret: "hide" })
    })
  }
}

// The social card (og:image, 1200x630): the manager with the popup over it,
// as the hotkey opens it (Go ahead first, with its Auto enter mark), in the
// dark theme, composed from two fresh captures so it never waits on the
// files above
test("og card", async ({ page, browser }) => {
  await starterPack(page, "dark")
  await settle(page)
  const manager = await page.screenshot({ animations: "disabled", caret: "hide" })
  const popupPage = await browser.newPage({ deviceScaleFactor: 2 })
  await SHOTS["popup"](popupPage, "dark")
  // The card sells the reply you retype, not the stack trace the tour's
  // preview shot needs: one line copied earlier
  await popupPage.evaluate(() => {
    const m = (window as unknown as { __mock: { clipboard: string; emit: (e: string) => void } }).__mock
    m.clipboard = "npm run dev"
    m.emit("popup-shown")
  })
  await expect(popupPage.getByText("TypeError")).toHaveCount(0)
  await settle(popupPage)
  const popup = await popupPage.screenshot({ animations: "disabled", caret: "hide" })
  await popupPage.close()

  const card = readFileSync("e2e/og-card.html", "utf8")
    .replace("{{manager}}", `data:image/png;base64,${manager.toString("base64")}`)
    .replace("{{popup}}", `data:image/png;base64,${popup.toString("base64")}`)
  await page.setViewportSize({ width: 1200, height: 630 })
  await page.setContent(card, { waitUntil: "load" })
  await page.screenshot({ path: "docs/og.png", scale: "css" })
})
