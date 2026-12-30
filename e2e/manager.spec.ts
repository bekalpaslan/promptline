// The manager against the fake backend: the tree, the editor's autosave,
// the filter, the overview and Settings. BEHAVIOR.md "Shape" is the spec.
import { expect, test } from "@playwright/test"
import { calls, deleteFile, emit, failCommand, library, open, readFile, setClipboard, setPick, setUpdate, writeFile } from "./mock"

type P = Parameters<typeof open>[0]
const tree = (page: P) => page.getByRole("tree", { name: "Library" })
const filter = (page: P) => page.getByRole("textbox", { name: "Filter prompts" })
const promptRow = (page: P, title: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${title}(,|$)`) })

const NOTES = "Fixes for the popup.\n\n### Popup\n- **Enter** pastes the prompt.\n"
const V = { version: "9.9.9", notes: NOTES }

test.beforeEach(async ({ page }) => {
  await open(page, "manager")
})

// The Generate dialog's agent path up to the instruction being copied, and
// the file it made; the poll has read it at least once more on the way out
const generateForAgent = async (page: P, topic: string) => {
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: /Generate/ }).click()
  await page.getByRole("dialog").getByRole("textbox", { name: "Topic" }).fill(topic)
  await page.getByRole("radio", { name: /Coding agent/ }).click()
  await page.getByRole("button", { name: "Create file & copy instructions" }).click()
  await expect.poll(async () => (await calls(page, "read_pack_file")).length, { timeout: 6000 }).toBeGreaterThan(1)
  return String((await calls(page, "read_pack_file"))[0].args?.path)
}
const AGENT_PACK = JSON.stringify({ name: "Agent", prompts: [{ title: "Written by the agent", tags: [], text: "Fresh." }] })

test("Generate for an existing pack hands the agent a copy, never the pack's own file", async ({ page }) => {
  const [{ pack }] = await library(page)
  const path = await generateForAgent(page, pack)
  expect(await calls(page, "add_pack_file")).toEqual([])
  expect((await calls(page, "create_generated_file"))[0].args).toMatchObject({ name: pack })
  expect(path).toContain("generated")
  expect((await calls(page, "set_clipboard_text"))[0].args?.text).toContain("importing adds to the pack")
})

test("Generate takes a topic in another case for the pack it names", async ({ page }) => {
  const [{ pack }] = await library(page)
  await generateForAgent(page, pack.toUpperCase())
  expect((await calls(page, "create_generated_file"))[0].args).toMatchObject({ name: pack })
})

test("Generate for a new topic writes to a scratch file too, and asks nothing about current prompts", async ({ page }) => {
  const path = await generateForAgent(page, "A new topic")
  expect((await calls(page, "create_generated_file"))[0].args).toMatchObject({ name: "A new topic" })
  expect((await calls(page, "set_clipboard_text"))[0].args?.text).not.toContain("importing adds to the pack")
  await writeFile(page, path, AGENT_PACK)
  await expect(page.getByRole("checkbox", { name: /^Written by the agent/ })).toBeVisible({ timeout: 6000 })
})

test("Generate's Copy again keeps the file the agent may already have", async ({ page }) => {
  const path = await generateForAgent(page, "A new topic")
  await page.getByRole("button", { name: "Copy again" }).click()
  await expect.poll(async () => (await calls(page, "set_clipboard_text")).length).toBe(2)
  expect(await calls(page, "create_generated_file")).toHaveLength(1)
  expect((await calls(page, "set_clipboard_text"))[1].args?.text).toContain(path)
})

test("Generate waits for the agent's change, not the prompts the copy starts with", async ({ page }) => {
  const [{ pack }] = await library(page)
  const path = await generateForAgent(page, pack)
  expect(JSON.parse(await readFile(page, path)).prompts.length).toBeGreaterThan(0)
  await expect(page.getByRole("status").filter({ hasText: "Watching" })).toBeVisible()
  await expect(page.getByRole("checkbox")).toHaveCount(0)

  await writeFile(page, path, AGENT_PACK)
  await expect(page.getByRole("checkbox", { name: /^Written by the agent/ })).toBeVisible({ timeout: 6000 })
})

test("Generate's survey still opens the review when the agent fills its scratch file", async ({ page }) => {
  const path = await generateForAgent(page, "")
  expect((await calls(page, "create_generated_file"))[0].args).toMatchObject({ name: null })
  await writeFile(page, path, AGENT_PACK)
  await expect(page.getByRole("checkbox", { name: /^Written by the agent/ })).toBeVisible({ timeout: 6000 })
})

test("closing Generate mid-watch names the file and the import that reaches it", async ({ page }) => {
  const path = await generateForAgent(page, "A new topic")
  await page.keyboard.press("Escape")
  await expect(page.getByText(/Import… → From file…/)).toContainText(path)
  await page.getByRole("button", { name: "Show file" }).click()
  expect((await calls(page, "show_in_folder"))[0].args).toMatchObject({ path })
})

test("closing Generate after Stop still names the file", async ({ page }) => {
  const path = await generateForAgent(page, "A new topic")
  await page.getByRole("button", { name: "Stop" }).click()
  await page.keyboard.press("Escape")
  await expect(page.getByText(/Import… → From file…/)).toContainText(path)
})

test("the sidebar lists every pack with its count", async ({ page }) => {
  const snippets = await library(page)
  const packs = new Map<string, number>()
  for (const s of snippets) packs.set(s.pack, (packs.get(s.pack) ?? 0) + 1)
  for (const [name, count] of packs) {
    await expect(tree(page).getByRole("treeitem", { name: `${name}, ${count} prompt${count === 1 ? "" : "s"}` })).toBeVisible()
  }
  await expect(page.getByText("Select a prompt to edit it")).toBeVisible()
})

test("the sidebar's edge drags to a width that survives a reload, and a double-click resets it", async ({ page }) => {
  const sidebar = page.getByRole("complementary", { name: "Prompts" })
  const handle = page.getByRole("separator", { name: "Resize sidebar" })
  const before = (await sidebar.boundingBox())!.width
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + 200, { steps: 5 })
  await page.mouse.up()
  const dragged = (await sidebar.boundingBox())!.width
  expect(Math.abs(dragged - (before + 120))).toBeLessThan(3)

  await page.reload()
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(dragged, 0)

  // As far as the bounds go, then back to the default
  await handle.dblclick()
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(before, 0)
  await page.mouse.move(box.x + 2, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 900, box.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect(handle).toHaveAttribute("aria-valuenow", await handle.getAttribute("aria-valuemax") ?? "")
  await handle.dblclick()
})

test("the sidebar's edge resizes from the keyboard", async ({ page }) => {
  const handle = page.getByRole("separator", { name: "Resize sidebar" })
  await handle.focus()
  const start = Number(await handle.getAttribute("aria-valuenow"))
  await page.keyboard.press("ArrowRight")
  await expect(handle).toHaveAttribute("aria-valuenow", String(start + 16))
  await page.keyboard.press("Shift+ArrowLeft")
  await expect(handle).toHaveAttribute("aria-valuenow", String(start + 16 - 64))
  await page.keyboard.press("Home")
  await expect(handle).toHaveAttribute("aria-valuenow", (await handle.getAttribute("aria-valuemin"))!)
})

test("clicking a prompt opens it in the editor", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Loose prompt")
  await expect(page.getByRole("textbox", { name: "Prompt text" })).toHaveValue("A prompt in no group.")
  // Its place is the crumb line, not a field
  await expect(page.getByRole("button", { name: "Mock Groups", exact: true })).toBeVisible()
})

test("an edit autosaves through the debounce and says Saved once", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  const id = (await library(page)).find((s) => s.title === "Loose prompt")!.id
  const title = page.getByRole("textbox", { name: "Title" })
  await title.fill("Loose prompt, renamed")
  await expect(page.getByText("Saving…")).toBeVisible()
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  const updates = await calls(page, "update_snippet")
  expect(updates).toHaveLength(1)
  expect(updates[0].args).toMatchObject({ id, edit: { title: "Loose prompt, renamed" } })
  // The tree follows the title
  await expect(promptRow(page, "Loose prompt, renamed")).toBeVisible()
  // The caption clears after its moment
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(0, { timeout: 5_000 })
})

test("Ctrl+F reaches the filter, the tree narrows to hits, Escape clears", async ({ page }) => {
  await page.keyboard.press("Control+f")
  await expect(filter(page)).toBeFocused()
  await page.keyboard.type("bisect")
  await expect(promptRow(page, "Bisect a regression")).toBeVisible()
  await expect(promptRow(page, "Loose prompt")).toHaveCount(0)
  // A pack counts hits over all while a filter holds
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 1 of 4 prompts" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(filter(page)).toHaveValue("")
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
})

test("#tag and >group filter the tree the way the popup searches", async ({ page }) => {
  const debug = (await library(page)).filter((s) => s.tags.includes("debug"))
  await filter(page).fill("#debug")
  // Two packs share a title ("Explain this error"), so count rows per title
  const byTitle = new Map<string, number>()
  for (const s of debug) byTitle.set(s.title, (byTitle.get(s.title) ?? 0) + 1)
  for (const [title, n] of byTitle) await expect(promptRow(page, title)).toHaveCount(n)
  await expect(promptRow(page, "Loose prompt")).toHaveCount(0)
  await filter(page).fill(">Debugging")
  await expect(promptRow(page, "Explain this error")).toBeVisible()
  await expect(promptRow(page, "Review for bugs")).toHaveCount(0)
})

test("the tree is one tab stop and the arrow keys walk it", async ({ page }) => {
  const items = tree(page).getByRole("treeitem")
  const tabStops = await items.evaluateAll((els) => els.filter((el) => el.getAttribute("tabindex") === "0").length)
  expect(tabStops).toBe(1)
  await items.first().focus()
  await page.keyboard.press("ArrowDown")
  await expect(items.nth(1)).toBeFocused()
  await page.keyboard.press("End")
  await expect(items.last()).toBeFocused()
  await page.keyboard.press("Home")
  await expect(items.first()).toBeFocused()
})

test("the sidebar's rows are the popup's compact rows, and packs sit a row's gap apart", async ({ page }) => {
  // One tree on two windows: a title-only row is the 24 px row the
  // popup draws in Compact, under the 28 px headers (2026-10-10)
  const row = await promptRow(page, "Just the command").boundingBox()
  expect(row!.height).toBeCloseTo(24, 0)
  const pack = await tree(page).getByRole("treeitem", { name: "Everyday, 12 prompts" }).boundingBox()
  expect(pack!.height).toBeCloseTo(28, 0)
  // 2 px from a pack's last row to the next pack's header, the rows' own
  // gap: the list is one flat run since 2026-10-22 (16 px from
  // 2026-10-10, when packs needed air to read as blocks among rows that
  // tight; the 24 px step does that now)
  const everyday = await tree(page).locator("[data-pack='Everyday']").boundingBox()
  const next = await tree(page).locator("[data-pack='Mock Groups']").boundingBox()
  expect(next!.y - (everyday!.y + everyday!.height)).toBeCloseTo(2, 0)
})

test("each level steps 17 px in on the text from a chevron on the box's edge, the box stays the pack's width, and a group sits in the run like a row", async ({ page }) => {
  // The critique of 2026-10-16: a group's prompts and the pack's own were
  // one edge, so once the group's header scrolled off nothing told them
  // apart. Now a pack's rows and its groups' chevron slots stand on the
  // pack's name column and a group's rows on the group's name column,
  // 17 px per level since 2026-11-30, when the chevrons moved onto the
  // edge the search box and New share (24 px, the dicehub kit's step, from
  // 2026-10-22; 20 px from 2026-10-16); the boxes do not move, so the
  // hover and the right-edge column stay edge to edge
  const section = tree(page).locator("[data-pack='Mock Groups']")
  const pack = section.getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  const loose = promptRow(page, "Loose prompt")
  const group = section.getByRole("treeitem", { name: /^Debugging, / })
  // Everyday has an "Explain this error" too
  const grouped = section.getByRole("treeitem", { name: /^Explain this error/ })
  const textLeft = (l: typeof pack) => l.locator("bdi").first().evaluate((e) => e.getBoundingClientRect().left)
  // The slot is the fold button, pulled 3 px out past its box's edge so
  // the chevron's ink, at the start of the slot, stands on that edge
  const slotLeft = (l: typeof pack) => l.locator("button").first().evaluate((e) => e.getBoundingClientRect().left)
  const packName = await textLeft(pack)
  expect((await textLeft(loose)) - packName).toBeCloseTo(0, 0)
  expect((await slotLeft(group)) - packName).toBeCloseTo(-3, 0)
  expect((await textLeft(group)) - packName).toBeCloseTo(17, 0)
  expect((await textLeft(grouped)) - packName).toBeCloseTo(17, 0)
  // The pack's own slot starts 3 px out, its chevron's ink on the box's
  // edge and its name at 17 (the slot stood flush at the edge with the
  // chevron centred, ink 7 px in, until 2026-11-30)
  const packBox = (await pack.boundingBox())!
  // The box runs to the panel's edge (2026-12-30); the tree's own edge, the
  // search box's, is its 8 px padding in
  const edge = packBox.x + 8
  expect((await slotLeft(pack)) - edge).toBeCloseTo(-3, 0)
  expect(packName - edge).toBeCloseTo(17, 0)
  const ink = await pack.locator("button svg path").first().evaluate((e) => e.getBoundingClientRect().left)
  expect(Math.abs(ink - edge)).toBeLessThan(1.5)
  const boxes = await Promise.all([pack, loose, group, grouped].map((l) => l.boundingBox()))
  for (const b of boxes.slice(1)) {
    expect(b!.x).toBeCloseTo(boxes[0]!.x, 0)
    expect(b!.width).toBeCloseTo(boxes[0]!.width, 0)
  }
  // 2 px above a group header and 2 below, like any row: the rhythm is
  // 2 / 2 / 2 for pack / group / row (16 / 8 / 2 from 2026-10-16 to
  // 2026-10-22)
  const [looseBox, groupBox, groupedBox] = boxes.slice(1)
  expect(groupBox!.y - (looseBox!.y + looseBox!.height)).toBeCloseTo(2, 0)
  expect(groupedBox!.y - (groupBox!.y + groupBox!.height)).toBeCloseTo(2, 0)
  // A pack header keeps the taller row; a group header is a row's height
  expect(boxes[0]!.height).toBeCloseTo(28, 0)
  expect(groupBox!.height).toBeCloseTo(24, 0)
})

test("a pack's and a group's name are a step larger than a row's title: 14/600, 14/500 and 13/500", async ({ page }) => {
  // The three levels were one size, told apart by weight and ink, from
  // 2026-10-10 to 2026-10-22, when the user found the names lost among
  // the rows. The step rides the same 20 px line, so the 28 and 24 px
  // headers above hold; the count beside a name keeps its own 12 px
  const section = tree(page).locator("[data-pack='Mock Groups']")
  const style = (l: ReturnType<typeof promptRow>) => l.evaluate((e) => ({ size: getComputedStyle(e).fontSize, weight: getComputedStyle(e).fontWeight }))
  const pack = section.getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  const group = section.getByRole("treeitem", { name: /^Debugging, / })
  expect(await style(pack)).toEqual({ size: "14px", weight: "600" })
  expect(await style(group)).toEqual({ size: "14px", weight: "500" })
  expect(await style(promptRow(page, "Loose prompt"))).toEqual({ size: "13px", weight: "500" })
  const count = pack.getByText("4", { exact: true })
  expect(await count.evaluate((e) => getComputedStyle(e).fontSize)).toBe("12px")
  // The inks: both headers in the body ink, the rows in the counts' grey
  // (user, 2026-10-22; the groups wore the grey and the rows the ink)
  const ink = (l: ReturnType<typeof promptRow>) => l.evaluate((e) => getComputedStyle(e).color)
  expect(await ink(group)).toBe(await ink(pack))
  expect(await ink(promptRow(page, "Loose prompt"))).toBe(await ink(count))
  expect(await ink(promptRow(page, "Loose prompt"))).not.toBe(await ink(pack))
})

test("the open prompt's row and the shown pack's header carry the Band grey, and the keyboard's row a hairline", async ({ page }) => {
  // The selection went unmarked from 2026-10-10 to 2026-10-16: a glance
  // back from the pane found nothing. The fill is a grey, no hue, a step
  // heavier than the hover grey; the keyboard's row adds a 1 px inset
  // hairline so a pointer resting on the tree is not a second cursor
  const bg = (l: ReturnType<typeof promptRow>) => l.evaluate((e) => getComputedStyle(e).backgroundColor)
  const token = (name: string) =>
    page.evaluate((n) => {
      const d = document.createElement("div")
      d.style.backgroundColor = `var(${n})`
      document.body.append(d)
      const v = getComputedStyle(d).backgroundColor
      d.remove()
      return v
    }, name)
  const row = promptRow(page, "Loose prompt")
  const other = promptRow(page, "Review for bugs")
  await row.click()
  await expect(row).toHaveAttribute("aria-selected", "true")
  expect(await bg(row)).toBe(await token("--band"))
  expect(await bg(other)).toBe("rgba(0, 0, 0, 0)")
  // The pointer's grey is lighter than the selection's, and never on it
  await other.hover()
  await expect.poll(() => bg(other)).toBe(await token("--hover"))
  expect(await bg(row)).toBe(await token("--band"))
  await page.mouse.move(1, 1)
  // The keyboard's row: the hairline, over the hover grey on a row that is
  // not selected and over the Band on one that is
  await row.focus()
  await page.keyboard.press("ArrowDown")
  const focused = tree(page).locator(":focus")
  await expect(focused).toHaveAttribute("aria-selected", "false")
  expect(await bg(focused)).toBe(await token("--hover"))
  expect(await focused.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe("none")
  await page.keyboard.press("ArrowUp")
  expect(await bg(row)).toBe(await token("--band"))
  expect(await row.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe("none")
  // The shown pack's header carries the same grey
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await pack.click()
  await expect(pack).toHaveAttribute("aria-selected", "true")
  expect(await bg(pack)).toBe(await token("--band"))
  expect(await bg(row)).toBe("rgba(0, 0, 0, 0)")
})

test("an open pack is no card: no edge, no ground, its rows on the sidebar's own; folded it is a row at the same x", async ({ page }) => {
  // The expandable panel framed an open pack from 2026-10-10 to
  // 2026-10-16, when the user found the card look wrong in the sidebar
  const section = tree(page).locator("[data-pack='Mock Groups']")
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  const body = section.getByRole("group").first()
  const clear = "rgba(0, 0, 0, 0)"
  const styleOf = (l: typeof section) => l.evaluate((e) => {
    const s = getComputedStyle(e)
    return { border: parseFloat(s.borderLeftWidth), bg: s.backgroundColor, radius: s.borderTopLeftRadius }
  })
  expect(await styleOf(section)).toEqual({ border: 0, bg: clear, radius: "0px" })
  expect(await styleOf(body)).toEqual({ border: 0, bg: clear, radius: "0px" })
  // A row's box spans the pack's width, as the header's does
  const [packBox, rowBox] = await Promise.all([pack.boundingBox(), promptRow(page, "Loose prompt").boundingBox()])
  expect(rowBox!.x).toBeCloseTo(packBox!.x, 0)
  expect(rowBox!.width).toBeCloseTo(packBox!.width, 0)
  const openX = packBox!.x
  await pack.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(pack).toHaveAttribute("aria-expanded", "false")
  expect((await pack.boundingBox())!.x).toBeCloseTo(openX, 0)
})

test("a pinned prompt's row carries a quiet pin at its right and no bar", async ({ page }) => {
  // The Warn bar at the row's left edge, and the legend naming it at the
  // sidebar's foot, went on 2026-10-10
  const pinned = promptRow(page, "Explain this error").first()
  const plain = promptRow(page, "Just the command")
  await expect(pinned.locator("[data-pin]")).toHaveCount(1)
  await expect(plain.locator("[data-pin]")).toHaveCount(0)
  const [rowBox, pinBox] = await Promise.all([pinned.boundingBox(), pinned.locator("[data-pin]").boundingBox()])
  // Its ink ends where the counts' digits do, 8 px in from the row's end
  // (the glyph's box is 2 px wider at the right, taken back by a margin)
  expect(pinBox!.x + pinBox!.width).toBeCloseTo(rowBox!.x + rowBox!.width - 6, 0)
  const ink = await pinned.locator("[data-pin] path").evaluate((e) => e.getBoundingClientRect().right)
  expect(Math.abs(ink - (rowBox!.x + rowBox!.width - 8))).toBeLessThan(1)
  expect(await pinned.evaluate((e) => getComputedStyle(e).boxShadow)).toBe("none")
  await expect(page.getByRole("complementary", { name: "Prompts" }).getByText("pinned", { exact: true })).toHaveCount(0)
})

test("a sidebar row's highlight runs the panel's whole width, square, with its count 8 px in", async ({ page }) => {
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await pack.click()
  const list = await tree(page).locator("xpath=..").evaluate((e) => {
    const left = e.getBoundingClientRect().left
    return { left, right: left + e.clientWidth }
  })
  for (const row of [pack, tree(page).getByRole("treeitem", { name: "Debugging, 2 prompts" }), promptRow(page, "Loose prompt")]) {
    const box = (await row.boundingBox())!
    expect(box.x).toBeCloseTo(list.left, 0)
    expect(box.x + box.width).toBeCloseTo(list.right, 0)
    expect(await row.evaluate((e) => getComputedStyle(e).borderRadius)).toBe("0px")
  }
  const count = (await pack.getByText("4", { exact: true }).boundingBox())!
  expect(count.x + count.width).toBeCloseTo(list.right - 8, 0)
})

test("Left folds a pack and Right unfolds it", async ({ page }) => {
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await expect(pack).toHaveAttribute("aria-expanded", "true")
  await pack.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(pack).toHaveAttribute("aria-expanded", "false")
  await expect(promptRow(page, "Loose prompt")).toHaveCount(0)
  await page.keyboard.press("ArrowRight")
  await expect(pack).toHaveAttribute("aria-expanded", "true")
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
})

test("a pack header's click shows its prompts and opens it in the tree; Left folds it; it is no drag handle", async ({ page }) => {
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await expect(pack).toHaveAttribute("aria-expanded", "true")
  expect(await pack.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer")
  // The click never hides what the pane is about to show
  await pack.click()
  await expect(page.getByRole("region", { name: "Mock Groups", exact: true })).toBeVisible()
  await expect(pack).toHaveAttribute("aria-expanded", "true")
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
  // Folding is the keyboard's (and the chevron's); a click on a folded
  // pack opens it again along with its overview
  await pack.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(pack).toHaveAttribute("aria-expanded", "false")
  await expect(promptRow(page, "Loose prompt")).toHaveCount(0)
  await pack.click()
  await expect(pack).toHaveAttribute("aria-expanded", "true")
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
})

test("an empty library says so under New, and an empty pack offers its first prompt beside the words", async ({ page }) => {
  await open(page, "manager", "empty")
  const sidebar = page.getByRole("complementary", { name: "Prompts" })
  await expect(sidebar.getByText("No packs yet. New makes one.")).toBeVisible()
  await sidebar.getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  await page.getByRole("textbox", { name: "Rename New pack" }).press("Enter")
  await expect(sidebar.getByText("No packs yet. New makes one.")).toHaveCount(0)
  const overview = page.getByRole("region", { name: "New pack" })
  await expect(overview.getByText("Empty pack. The first prompt starts it.")).toBeVisible()
  await overview.getByRole("button", { name: "New prompt in New pack" }).click()
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("New prompt")
})

test("a pack moves from its menu and with Alt+Down, and the order is saved", async ({ page }) => {
  const packRows = tree(page).locator('[role="treeitem"][aria-level="1"]')
  const order = async () =>
    (await packRows.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""))).map((l) => l.split(",")[0])
  const before = await order()
  expect(before.length).toBeGreaterThan(2)
  // A–Z until the user arranges them
  expect(before).toEqual([...before].sort((a, b) => a.localeCompare(b)))

  await packRows.first().click({ button: "right" })
  await page.getByRole("menuitem", { name: "Move down" }).click()
  const moved = [before[1], before[0], ...before.slice(2)]
  await expect.poll(order).toEqual(moved)
  const [arranged] = await calls(page, "arrange_packs")
  expect(arranged.args?.names).toEqual(moved)

  await packRows.nth(1).focus()
  await page.keyboard.press("Alt+ArrowUp")
  await expect.poll(order).toEqual(before)
})

test("an arranged pack order holds from the first paint, not only after a save", async ({ page }) => {
  // The showcase library's registry is arranged Starter, Claude Code (A–Z
  // would put Claude Code first); startup used to read the registry but not
  // the flag, so the manager drew A–Z until its first write
  await open(page, "manager", "showcase")
  const packRows = tree(page).locator('[role="treeitem"][aria-level="1"]')
  await expect
    .poll(async () => (await packRows.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""))).map((l) => l.split(",")[0]))
    .toEqual(["Starter", "Claude Code"])
})

test("a group moves within its pack from its menu", async ({ page }) => {
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  const groups = pack.locator("xpath=..").locator('[role="treeitem"][aria-level="2"][aria-expanded]')
  const order = async () =>
    (await groups.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""))).map((l) => l.split(",")[0])
  await expect.poll(order).toEqual(["Debugging", "Review"])
  const saves = (await calls(page, "save_snippets")).length

  await tree(page).getByRole("treeitem", { name: /^Review, / }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Move up" }).click()
  await expect.poll(order).toEqual(["Review", "Debugging"])
  expect((await calls(page, "save_snippets")).length).toBe(saves + 1)
  // At the top already: nothing to save
  await tree(page).getByRole("treeitem", { name: /^Review, / }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Move up" }).click()
  expect((await calls(page, "save_snippets")).length).toBe(saves + 1)
})

test("Move up from a menu opened before the library changed keeps that change", async ({ page }) => {
  // The menu's items are built when it opens and it stays open across a
  // reload; Move up used to save the array of the render that opened it
  await promptRow(page, "Just the command").click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeVisible()

  // The popup pastes, or another window saves an edit: the library on
  // disk moves on and the manager reloads it
  const loads = (await calls(page, "get_snippets")).length
  const edited = await page.evaluate(() => {
    const lib = (window as unknown as { __mock: { library: { snippets: { id: string; text: string }[]; revision: number } } }).__mock.library
    const last = lib.snippets[lib.snippets.length - 1]
    last.text = "edited elsewhere"
    lib.revision++
    return last.id
  })
  await emit(page, "snippets-changed", 0)
  await expect.poll(async () => (await calls(page, "get_snippets")).length).toBeGreaterThan(loads)

  const saves = (await calls(page, "save_snippets")).length
  await page.getByRole("menuitem", { name: "Move up" }).click()
  await expect.poll(async () => (await calls(page, "save_snippets")).length).toBe(saves + 1)
  const saved = (await calls(page, "save_snippets")).at(-1)!.args!.snippets as { id: string; text: string }[]
  expect(saved.find((s) => s.id === edited)?.text).toBe("edited elsewhere")
})

test("a pack title opens its overview, a group heading opens the group, Escape goes up", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups" })
  await expect(overview).toBeVisible()
  // Ungrouped prompts first, then each group under its heading
  await expect(overview.getByText("Loose prompt")).toBeVisible()
  const group = overview.getByRole("region", { name: "Debugging" })
  await expect(group).toBeVisible()
  // The heading reads "Debugging, 2 prompts" to assistive tech: the name and what the count counts
  await group.getByRole("button", { name: /^Debugging/ }).click()
  await expect(page.getByRole("region", { name: "Mock Groups › Debugging" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Mock Groups", exact: true })).toBeVisible()
})

test("a prompt's pack crumb opens the overview, Escape returns to the pack from a prompt", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  // Escape is a mode key only outside a field: with focus on the row it goes up
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Mock Groups", exact: true })).toBeVisible()
})

test("the editor names a near-miss placeholder under the prompt text, and has no preview panel", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await expect(page.getByText("Preview", { exact: true })).toHaveCount(0)
  const text = page.getByRole("textbox", { name: "Prompt text" })
  await expect(page.getByRole("note")).toHaveCount(0)
  await text.fill("Summarize {File} for {reader}")
  // {File} is not a field name (uppercase); {reader} is, so only one is named
  await expect(page.getByRole("note")).toHaveText(/^\{File\} is plain text/)
  await text.fill("Summarize {file} for {reader}")
  await expect(page.getByRole("note")).toHaveCount(0)
})

test("the editor's placeholders are the text's own; the insert menu offers the library's names, not a numbered copy", async ({ page }) => {
  // One prompt uses {goal} with a numbered copy, and {act_2} on its own
  // (named to sort ahead of the shipped packs' single-use names, which the
  // menu's six-name cap would otherwise cut it behind)
  await promptRow(page, "Loose prompt").click()
  await page.getByRole("textbox", { name: "Prompt text" }).fill("Compare {goal} with {goal_2}, then {act_2}.")
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  // The chips are what this text holds, each with a way out of the text
  await expect(page.getByRole("button", { name: "Remove {goal} from the text" })).toBeVisible()
  // Both {goal} and {goal_2} offer the next free copy, counted from the stem
  await expect(page.getByRole("button", { name: "Insert {goal_3}" }).first()).toBeVisible()
  // Another prompt's insert menu offers the library's names: the first and
  // the lone numbered name, not the copy (the + on {goal}'s chip makes that)
  await promptRow(page, "Bisect a regression").click()
  await expect(page.getByRole("button", { name: "Remove {good} from the text" })).toBeVisible()
  await page.getByRole("button", { name: "Insert a placeholder" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: "{goal}" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "{act_2}" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "{goal_2}" })).toHaveCount(0)
  await expect(menu.getByRole("menuitem", { name: "{clipboard}" })).toBeVisible()
  // What is in the text already is not offered again
  await expect(menu.getByRole("menuitem", { name: "{good}" })).toHaveCount(0)
  await menu.getByRole("menuitem", { name: "{clipboard}" }).click()
  await expect(page.getByRole("textbox", { name: "Prompt text" })).toHaveValue(/\{clipboard\}/)
})

test("a placeholder goes in at the end until the text has a caret, spaced, and Ctrl+Z takes it out", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  const text = page.getByRole("textbox", { name: "Prompt text" })
  const was = await text.inputValue()
  const insert = async (name: string) => {
    await page.getByRole("button", { name: "Insert a placeholder" }).click()
    await page.getByRole("menu").getByRole("menuitem", { name }).click()
    await expect(text).toBeFocused()
  }
  await insert("{date}")
  await expect(text).toHaveValue(`${was} {date}`)
  await insert("{time}")
  await expect(text).toHaveValue(`${was} {date} {time}`)
  await page.getByRole("button", { name: "Remove {date} from the text" }).focus()
  await page.keyboard.press("Enter")
  await expect(text).toHaveValue(`${was} {time}`)
  await expect(text).toBeFocused()
  await page.keyboard.press("Control+z")
  await expect(text).toHaveValue(`${was} {date} {time}`)
  await page.keyboard.press("Control+z")
  await page.keyboard.press("Control+z")
  await expect(text).toHaveValue(was)
})

test("a new prompt lays out the built-ins and its pack's placeholders, until it is opened again", async ({ page }) => {
  // The pack holds a saved value and a field; another pack's names stay out
  await promptRow(page, "Loose prompt").click()
  await page.getByRole("textbox", { name: "Prompt text" }).fill("Review {{branch}} for {good} style.")
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  const offer = (token: string) => page.getByRole("button", { name: `Insert ${token}`, exact: true })
  // An existing prompt keeps the card to what its text holds
  await expect(offer("{clipboard}")).toHaveCount(0)
  await expect(page.getByRole("group", { name: "System" })).toHaveCount(0)

  // The crumb opens the pack's overview, whose New prompt lands in that pack
  await page.getByRole("button", { name: "Mock Groups", exact: true }).click()
  await page.getByRole("button", { name: "New prompt in Mock Groups", exact: true }).click()
  const text = page.getByRole("textbox", { name: "Prompt text" })
  await expect(text).toHaveValue("")
  const group = (name: string) => page.getByRole("group", { name, exact: true }).getByRole("button")
  await expect(group("System")).toHaveText(["{clipboard}", "{date}", "{time}"])
  // {good} is in two of the pack's prompts, the others in one; the way to
  // add a name of your own closes the group
  await expect(group("Custom")).toHaveText(["{good}", "{bad}", "{{branch}}", "insert…"])

  // A click inserts it, and what the text holds is no longer offered
  await offer("{{branch}}").click()
  await expect(text).toHaveValue("{{branch}}")
  await expect(offer("{{branch}}")).toHaveCount(0)
  await offer("{clipboard}").click()
  await expect(text).toHaveValue("{{branch}} {clipboard}")
  // What went in stays in its group, now with a way out of the text
  await expect(page.getByRole("group", { name: "System" }).getByRole("button", { name: "Remove {clipboard} from the text" })).toBeVisible()
  await expect(page.getByRole("group", { name: "Custom" }).getByRole("textbox", { name: "Value for {{branch}}" })).toBeVisible()
  // The rest stay while the prompt is being written, saved or not
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  await expect(offer("{date}")).toBeVisible()

  // Opened again it is a prompt like any other
  await page.getByRole("textbox", { name: "Title" }).fill("Branch review")
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  await promptRow(page, "Loose prompt").click()
  await promptRow(page, "Branch review").click()
  await expect(text).toHaveValue("{{branch}} {clipboard}")
  await expect(offer("{date}")).toHaveCount(0)
})

test("the crumb's chevron moves the prompt, and the autosave keeps the move", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await page.getByRole("button", { name: "Move to another pack or group" }).click()
  await page.getByRole("menuitem", { name: "Mock Groups" }).hover()
  const sub = page.getByRole("menu", { name: "Mock Groups" })
  // Where it is reads as the checked item
  await expect(sub.getByRole("menuitemradio", { name: "No group" })).toHaveAttribute("aria-checked", "true")
  await sub.getByRole("menuitemradio", { name: "Debugging" }).click()
  await expect(page.getByRole("button", { name: "Debugging", exact: true })).toBeVisible()
  // An edit that lands after the move writes the new place, not the old
  await page.getByRole("textbox", { name: "Title" }).fill("Loose prompt, grouped")
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()
  const lib = await library(page)
  expect(lib.find((s) => s.title === "Loose prompt, grouped")).toMatchObject({ pack: "Mock Groups", group: "Debugging" })
})

test("an overview's headings say what their count is of", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups", exact: true })
  await expect(overview.getByText("4 prompts", { exact: true })).toBeVisible()
  await expect(overview.getByText("1 prompt", { exact: true }).first()).toBeVisible()
  await expect(overview.getByRole("button", { name: /^Mock Groups ?, 4 prompts$/ })).toBeVisible()
})

test("a card's marks at the right share a centre line and even gaps", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups", exact: true })
  const [badge, uses, copy] = (await Promise.all([
    overview.getByLabel("Asks for 2 values before pasting").boundingBox(),
    overview.getByText("7×", { exact: true }).boundingBox(),
    overview.getByRole("button", { name: "Copy Bisect a regression" }).locator("path").boundingBox(),
  ])).map((b) => b!)
  const mid = (b: typeof badge) => b.y + b.height / 2
  expect(Math.abs(mid(copy) - mid(badge))).toBeLessThan(0.6)
  expect(Math.abs(mid(uses) - mid(badge))).toBeLessThan(0.6)
  const gaps = [uses.x - (badge.x + badge.width), copy.x - (uses.x + uses.width)]
  expect(Math.abs(gaps[0] - gaps[1])).toBeLessThan(1)
})

test("a card's excerpt never cuts a placeholder's label: each is one piece, whole or left out", async ({ page }) => {
  await promptRow(page, "Bisect a regression").click()
  // Labels back to back, so some must meet a line's end and one the clamp's
  await page.getByRole("textbox", { name: "Prompt text" }).fill(`Weigh ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `{the_goal_of_part_${n}}`).join(" ")}`)
  await expect.poll(() => calls(page, "update_snippet")).not.toHaveLength(0)
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const card = page.getByRole("region", { name: "Mock Groups", exact: true }).getByRole("button", { name: "Bisect a regression", exact: true })
  const labels = await card.getByText(/^the_goal_of_part_\d+$/).evaluateAll((els) => els.map((e) => ({ pieces: e.getClientRects().length, cut: e.scrollWidth > e.clientWidth })))
  expect(labels.length).toBeGreaterThan(3)
  expect(labels.every((l) => l.pieces === 1 && !l.cut)).toBe(true)
  // The space after a label keeps its width even where a line ends on it:
  // the clamp's "…" is drawn like the last thing on its line, and against a
  // label it came out in the label's colour
  const spaces = await card.evaluate((c) => [...c.querySelectorAll("span")].filter((e) => !e.childElementCount && e.textContent === " ").map((e) => e.getBoundingClientRect().width))
  expect(spaces.length).toBeGreaterThan(3)
  expect(spaces.every((w) => w > 0)).toBe(true)
})

test("the tree's scrollbar shows without a hover, over rows that keep the panel's whole width, and drags the list", async ({ page }) => {
  const panel = page.getByRole("complementary").first()
  const thumb = panel.locator("[data-scroll-thumb]")
  const row = promptRow(page, "Loose prompt")
  const rowEnd = async () => { const b = (await row.boundingBox())!; return b.x + b.width }
  // Tall enough for everything: no bar
  await page.setViewportSize({ width: 1000, height: 3000 })
  await expect(thumb).toBeHidden()
  const wide = await rowEnd()
  await page.setViewportSize({ width: 1000, height: 400 })
  await expect(thumb).toBeVisible()
  // The bar takes nothing from the rows
  expect(await rowEnd()).toBeCloseTo(wide, 0)
  const at = (await thumb.boundingBox())!
  expect(at.x + at.width).toBeCloseTo(wide, 0)
  await page.mouse.move(at.x + 4, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + 4, at.y + 1000, { steps: 4 })
  await page.mouse.up()
  // At the end, and the thumb went with it
  const list = thumb.locator("xpath=../..")
  expect(await list.evaluate((e) => Math.abs(e.scrollHeight - e.clientHeight - e.scrollTop))).toBeLessThan(2)
  expect((await thumb.boundingBox())!.y).toBeGreaterThan(at.y)
})

test("the window itself never scrolls, whatever the pane holds", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 420 })
  const spill = () => page.evaluate(() => document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight)
  await tree(page).getByRole("treeitem", { name: "Everyday, 12 prompts" }).click()
  await expect(page.getByRole("region", { name: "Everyday", exact: true })).toBeVisible()
  expect(await spill()).toBe(0)
  await promptRow(page, "Bisect a regression").click()
  await expect(page.getByRole("textbox", { name: "Prompt text" })).toBeVisible()
  expect(await spill()).toBe(0)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  expect(await spill()).toBe(0)
})

test("the crumb line's two chevrons are one glyph at one size", async ({ page }) => {
  await promptRow(page, "Bisect a regression").click()
  const move = page.getByRole("button", { name: "Move to another pack or group" })
  const [sep, down] = await Promise.all([page.locator("[data-crumb-sep] path").boundingBox(), move.locator("path").boundingBox()])
  // Turned a quarter: one's height is the other's width
  expect(sep!.height).toBeCloseTo(down!.width, 0)
  expect(sep!.width).toBeCloseTo(down!.height, 0)
})

test("Settings replaces the pane; the gear, pressed, closes it again", async ({ page }) => {
  const gear = page.getByRole("button", { name: "Settings", exact: true })
  // It ends the filter's row, after Display
  const [gearBox, displayBox] = await Promise.all([gear.boundingBox(), page.getByRole("button", { name: /^Display options/ }).boundingBox()])
  expect(gearBox!.y).toBeCloseTo(displayBox!.y, 0)
  expect(gearBox!.x).toBeGreaterThan(displayBox!.x + displayBox!.width)
  await gear.click()
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
  await expect(page.getByRole("radiogroup", { name: "Mode" })).toBeVisible()
  await expect(gear).toHaveAttribute("aria-pressed", "true")
  await gear.click()
  await expect(page.getByRole("heading", { name: "Settings" })).toHaveCount(0)
})

test("a pack's delete asks in the same dialog, names what goes, and Undo brings the pack back", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete pack…" }).click()
  const dialog = page.getByRole("dialog", { name: 'Delete pack "Mock Groups"?' })
  await expect(dialog.getByText(/This deletes all 4 prompts in it/)).toBeVisible()
  await dialog.getByRole("button", { name: "Delete pack" }).click()
  await expect(tree(page).getByRole("treeitem", { name: /^Mock Groups/ })).toHaveCount(0)
  await expect.poll(() => calls(page, "delete_pack")).toHaveLength(1)
  await page.getByRole("button", { name: "Undo" }).click()
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })).toBeVisible()
})

test("a library that won't load leaves the hotkey the install actually has, not the new default", async ({ page }) => {
  // WR-03: the hotkey and the rest of the config load on their own, so a
  // failed get_snippets can't leave Settings naming Ctrl+Alt+V on an install
  // that registered Ctrl+Shift+V
  await open(page, "manager", "library-error")
  await expect(page.getByText(/Couldn't load the library/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toHaveAttribute("title", "Settings — popup hotkey: Ctrl+Shift+V")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "Global hotkey" })).toHaveValue("Ctrl+Shift+V")
  await expect(page.getByRole("button", { name: "Reset to Ctrl+Alt+V" })).toBeVisible()
})

test("a mode choice is saved as a preference and applied to the document", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("radiogroup", { name: "Mode" }).getByRole("radio", { name: "Light" }).click()
  await expect.poll(() => calls(page, "save_prefs")).not.toHaveLength(0)
  const saved = (await calls(page, "save_prefs")).at(-1)!
  expect(saved.args).toMatchObject({ prefs: { theme: "light" } })
  await expect(page.locator("html")).not.toHaveClass(/dark/)
})

test("a code font is saved with the other preferences and sets the monospace face, the UI font untouched", async ({ page }) => {
  // The default is the stack the app always had, so nothing moves until it is picked
  const mono = () =>
    page.evaluate(() => {
      const probe = Object.assign(document.createElement("span"), { className: "font-mono" })
      document.body.append(probe)
      const family = getComputedStyle(probe).fontFamily
      probe.remove()
      return family
    })
  await page.getByRole("button", { name: "Settings" }).click()
  expect(await mono()).toContain("Cascadia Code")
  await page.getByRole("combobox", { name: "Code font" }).selectOption("jetbrains-mono")
  await expect.poll(() => calls(page, "save_prefs")).not.toHaveLength(0)
  const saved = (await calls(page, "save_prefs")).at(-1)!
  expect(saved.args).toMatchObject({ prefs: { codeFont: "jetbrains-mono", font: "system" } })
  await expect.poll(mono).toContain("JetBrains Mono Variable")
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).not.toContain("JetBrains")
  // The new UI faces are in Font's list
  const fonts = await page.getByRole("combobox", { name: "Font", exact: true }).locator("option").allTextContents()
  for (const name of ["DM Sans", "Noto Sans", "Onest", "Red Hat Text", "Sora", "Urbanist", "Work Sans"]) expect(fonts).toContain(name)
})

test("a theme choice is saved as the palette and keyed on the document, with the mode untouched", async ({ page }) => {
  // A config from before the field reads as Instrument
  await expect(page.locator("html")).toHaveAttribute("data-theme", "instrument")
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("combobox", { name: "Theme" }).selectOption("indigo")
  await expect.poll(() => calls(page, "save_prefs")).not.toHaveLength(0)
  const saved = (await calls(page, "save_prefs")).at(-1)!
  expect(saved.args).toMatchObject({ prefs: { palette: "indigo", theme: "dark" } })
  await expect(page.locator("html")).toHaveAttribute("data-theme", "indigo")
  await expect(page.locator("html")).toHaveClass(/dark/)
  // Indigo's one structural difference: the sidebar's New is the filled accent button
  const newButton = page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" })
  await expect
    .poll(() => newButton.evaluate((b) => getComputedStyle(b).borderStyle))
    .toBe("solid")
})

test("Clay draws the sidebar's New as a plain row: no visible edge and no fill at rest", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("combobox", { name: "Theme" }).selectOption("clay")
  await expect(page.locator("html")).toHaveAttribute("data-theme", "clay")
  const newButton = page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" })
  await expect
    .poll(() => newButton.evaluate((b) => [getComputedStyle(b).borderColor, getComputedStyle(b).backgroundColor]))
    .toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"])
})

test("a first run shows the empty state and New → Pack makes one to name", async ({ page }) => {
  await open(page, "manager", "empty")
  await expect(page.getByText("No prompts yet")).toBeVisible()
  // The sidebar's New and the empty state's New open the same menu
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  await expect.poll(() => calls(page, "add_pack")).toHaveLength(1)
  expect((await calls(page, "add_pack"))[0].args).toMatchObject({ name: "New pack" })
  // The new pack's overview opens with its name ready to type over
  await expect(page.getByRole("region", { name: "New pack" })).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Rename New pack" })).toBeFocused()
})

test("New → Prompt in a pack starts a draft in the editor", async ({ page }) => {
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Prompt" }).hover()
  await page.getByRole("menu", { name: "Prompt" }).getByRole("menuitem", { name: "Mock Groups" }).click()
  await expect.poll(() => calls(page, "add_snippet")).toHaveLength(1)
  const [added] = await calls(page, "add_snippet")
  expect(added.args).toMatchObject({ snippet: { title: "New prompt", text: "", pack: "Mock Groups" } })
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("New prompt")
  await expect(promptRow(page, "New prompt")).toBeVisible()
})

test("deleting a prompt asks in the one delete dialog, writes the library, and Undo puts it back", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await page.getByRole("button", { name: "Prompt actions" }).click()
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  const dialog = page.getByRole("dialog", { name: 'Delete "Loose prompt"?' })
  await expect(dialog.getByText("Undo stays on offer")).toBeVisible()
  await dialog.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(promptRow(page, "Loose prompt")).toHaveCount(0)
  // The manager writes the whole list with its base revision (`persist`)
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  const [saved] = await calls(page, "save_snippets")
  expect((saved.args!.snippets as { title: string }[]).map((s) => s.title)).not.toContain("Loose prompt")
  await page.getByRole("button", { name: "Undo" }).click()
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(2)
})

test("an import marks a prompt with hidden characters and leaves it unticked", async ({ page }) => {
  // "hi" as Unicode tag characters: invisible in the list, read by a model
  const pack = { name: "Shared", prompts: [
    { title: "Plain", text: "Review this diff", tags: ["review"] },
    { title: "Smuggled", text: "Review this diff\u{E0068}\u{E0069}", tags: ["review"] },
  ] }
  await setClipboard(page, JSON.stringify(pack))
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Import…" }).click()
  await page.getByRole("menuitem", { name: "From clipboard" }).click()
  await expect(page.getByText("2 prompts (1 with hidden text)")).toBeVisible()
  await expect(page.getByRole("checkbox", { name: /^Plain/ })).toHaveAttribute("aria-checked", "true")
  const smuggled = page.getByRole("checkbox", { name: /^Smuggled/ })
  await expect(smuggled).toHaveAttribute("aria-checked", "false")
  await expect(smuggled.getByTitle(/^2 tag characters:/)).toHaveText("hidden text")
  // Only the plain one is added unless the user ticks the other
  await page.getByRole("button", { name: "Add 1 prompt" }).click()
  await expect.poll(async () => (await library(page)).map((s) => s.title)).toContain("Plain")
  expect((await library(page)).map((s) => s.title)).not.toContain("Smuggled")
})

test("a pack and the library export to a file, in the JSON Import reads", async ({ page }) => {
  type Pack = { name: string; prompts: { title: string; group?: string }[] }
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Export to file…" }).click()
  await expect(page.getByText('Pack "Mock Groups" saved to C:\\mock\\export\\Mock Groups.json')).toBeVisible()
  const [packCall] = await calls(page, "export_pack_file")
  expect(packCall.args?.name).toBe("Mock Groups")
  const pack = JSON.parse(String(packCall.args?.text)) as Pack
  expect(pack.name).toBe("Mock Groups")
  expect(pack.prompts.map((p) => p.group ?? "")).toEqual(["Debugging", "Debugging", "Review", ""])

  // Settings exports the whole library as an array of packs
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("button", { name: "Export…" }).click()
  await page.getByRole("menuitem", { name: "To file…" }).click()
  const [, libraryCall] = await calls(page, "export_pack_file")
  expect(libraryCall.args?.name).toBe("Promptline library")
  const packs = JSON.parse(String(libraryCall.args?.text)) as Pack[]
  const snippets = await library(page)
  expect(packs.map((p) => p.name).sort()).toEqual([...new Set(snippets.map((s) => s.pack))].sort())
  expect(packs.reduce((n, p) => n + p.prompts.length, 0)).toBe(snippets.length)
})

// ---- Notices --------------------------------------------------------------------------

test("a hotkey-layout notice stays until closed, and the closed one is not shown again", async ({ page }) => {
  const message =
    "On your Czech keyboard layout, Ctrl+Alt+V is how you type @, and Promptline takes it while it runs. Choose another combination under Settings → Global hotkey."
  await emit(page, "notice", { kind: "hotkey-layout", message })
  // The toasts are the items of the notifications region
  const toasts = page.getByRole("region", { name: /Notifications/ }).getByRole("listitem")
  const notice = toasts.filter({ hasText: "On your Czech keyboard layout" })
  await expect(notice).toBeVisible()
  await notice.getByRole("button", { name: "Close toast" }).click()
  await expect(notice).toHaveCount(0)
  // Rust raises it on every launch: the one the user closed stays away
  await emit(page, "notice", { kind: "hotkey-layout", message })
  await expect(notice).toHaveCount(0)
  // Another hotkey's is news
  await emit(page, "notice", { kind: "hotkey-layout", message: message.replace("Ctrl+Alt+V", "Ctrl+Alt+Q") })
  await expect(toasts.filter({ hasText: "Ctrl+Alt+Q is how you type @" })).toBeVisible()
})

// ---- Opened by Rust ---------------------------------------------------------------------
// A manager Rust builds for a reason reads it from `__PROMPTLINE_OPENING__`
// (lib.rs `opening_script`), since it isn't listening for events yet

const openedFor = async (page: P, value: unknown) => {
  await page.addInitScript((value) => void ((window as unknown as { __PROMPTLINE_OPENING__: unknown }).__PROMPTLINE_OPENING__ = value), value)
  await open(page, "manager")
}

test("a manager built for the popup's Edit opens on that prompt", async ({ page }) => {
  const target = (await library(page))[2]
  await openedFor(page, { edit: target.id })
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(target.title)
})

test("a manager built for the update offer opens it once Rust says what is on offer", async ({ page }) => {
  await openedFor(page, { offer: true })
  await expect.poll(async () => (await calls(page, "get_update_state")).length).toBeGreaterThan(0)
  await emit(page, "update-available", V)
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toBeVisible()
})

test("a manager opened plainly opens no prompt and no offer", async ({ page }) => {
  await openedFor(page, {})
  await emit(page, "update-available", V)
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toHaveCount(0)
})

// ---- Updates --------------------------------------------------------------------------

test("an update offer from the tray or toast shows the version, the notes and two buttons", async ({ page }) => {
  await emit(page, "update-offer", V)
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toBeVisible()
  const notes = page.getByRole("region", { name: "Release notes" })
  await expect(notes).toContainText("Enter pastes the prompt.")
  await expect(notes.getByRole("heading", { name: "Popup" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Install and restart" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Later" })).toBeVisible()
})

test("Install and restart asks Rust to install the offered update", async ({ page }) => {
  await emit(page, "update-offer", V)
  await page.getByRole("button", { name: "Install and restart" }).click()
  await expect.poll(async () => (await calls(page, "install_update")).length).toBe(1)
})

test("Later closes the offer and silences that version", async ({ page }) => {
  await emit(page, "update-offer", V)
  await page.getByRole("button", { name: "Later" }).click()
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toHaveCount(0)
  const [call] = await calls(page, "dismiss_update")
  expect(call.args).toEqual({ version: "9.9.9" })
})

test("the update offer can't be dismissed while it installs (A1-M1)", async ({ page }) => {
  await emit(page, "update-offer", V)
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible()
  await dialog.getByRole("button", { name: "Install and restart" }).click()
  await expect(dialog.getByRole("button", { name: "Installing…" })).toBeVisible()
  // Escape, the overlay and the × each closed it as if put off, while the
  // download went on and the app quit under whatever came next
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.mouse.click(8, 8)
  expect(await calls(page, "dismiss_update")).toEqual([])
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toBeVisible()
})

test("Install keeps keyboard focus in the offer and announces the install (A1-L5)", async ({ page }) => {
  await emit(page, "update-offer", V)
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Install and restart" }).focus()
  await page.keyboard.press("Enter")
  await expect(dialog.getByRole("status")).toHaveText(/^Downloading the update\./)
  // The pressed button stays focused, disabled, rather than dropping focus
  // to the body, where the next Tab reached the × and dismissed the offer.
  // Chrome moves focus off a disabled element at its next rendering step
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const installing = dialog.getByRole("button", { name: "Installing…" })
  await expect(installing).toBeFocused()
  await expect(installing).toBeDisabled()
  await page.keyboard.press("Tab")
  await expect(installing).toBeFocused()
  await page.keyboard.press("Enter")
  expect(await calls(page, "install_update")).toHaveLength(1)
  expect(await calls(page, "dismiss_update")).toEqual([])
})

const unfailCommand = (page: P, cmd: string) =>
  page.evaluate((cmd) => void (window as unknown as { __mock: { fail: Set<string> } }).__mock.fail.delete(cmd), cmd)

test("an autosave that failed stops Install, and Install tries the save again (A1-L2)", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await failCommand(page, "update_snippet")
  await page.getByRole("textbox", { name: "Title" }).fill("Loose prompt, unsaved")
  await expect(page.getByText("Couldn't save: mock: update_snippet refused")).toBeVisible()
  await emit(page, "update-offer", V)
  await page.getByRole("button", { name: "Install and restart" }).click()
  await expect(page.getByText(/^The update didn't start: your last edit isn't saved/)).toBeVisible()
  // The save was tried again, and the install never asked for
  await expect.poll(async () => (await calls(page, "update_snippet")).length).toBe(2)
  expect(await calls(page, "install_update")).toEqual([])
  // Install is on offer again; with the save going through, it installs
  await unfailCommand(page, "update_snippet")
  await page.getByRole("button", { name: "Install and restart" }).click()
  await expect.poll(async () => (await calls(page, "install_update")).length).toBe(1)
  const saves = await calls(page, "update_snippet")
  expect(saves).toHaveLength(3)
  expect(saves[2].args).toMatchObject({ edit: { title: "Loose prompt, unsaved" } })
})

test("Install pressed inside the autosave's debounce stops when that save fails (A1-L2)", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await failCommand(page, "update_snippet")
  // Time stands still, so the 600 ms debounce is still waiting when Install
  // is pressed
  await page.clock.install()
  await page.clock.pauseAt(Date.now() + 1000)
  await page.getByRole("textbox", { name: "Title" }).fill("Loose prompt, unsaved")
  await emit(page, "update-offer", V)
  await page.getByRole("button", { name: "Install and restart" }).click()
  // The toasts need the clock running
  await page.clock.resume()
  await expect(page.getByText(/^The update didn't start: your last edit isn't saved/)).toBeVisible()
  expect(await calls(page, "update_snippet")).toHaveLength(1)
  expect(await calls(page, "install_update")).toEqual([])
})

test("Check for updates opens the offer when a newer version is found", async ({ page }) => {
  await setUpdate(page, { next: V })
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("button", { name: "Check for updates" }).click()
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toBeVisible()
  await expect.poll(async () => (await calls(page, "check_for_updates")).length).toBe(1)
})

test("Check for updates says so when the app is current", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click()
  await page.getByRole("button", { name: "Check for updates" }).click()
  await expect(page.getByText("You're on the latest version")).toBeVisible()
})

test("the automatic update check is a setting saved through Rust", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click()
  const checkbox = page.getByRole("checkbox", { name: "Check for updates automatically" })
  await expect(checkbox).toHaveAttribute("aria-checked", "true")
  await checkbox.click()
  await expect(checkbox).toHaveAttribute("aria-checked", "false")
  const [call] = await calls(page, "set_update_check")
  expect(call.args).toEqual({ enabled: false })
})

test("after Later the About card still offers the update", async ({ page }) => {
  await emit(page, "update-offer", V)
  await page.getByRole("button", { name: "Later" }).click()
  await page.getByRole("button", { name: "Settings" }).click()
  const updateButton = page.getByRole("button", { name: "Update to 9.9.9" })
  await expect(updateButton).toBeVisible()
  await updateButton.click()
  await expect(page.getByRole("heading", { name: "Promptline 9.9.9 is available" })).toBeVisible()
})

test("a check that finds nothing newer takes the withdrawn version off the About card (A1-L4)", async ({ page }) => {
  // The startup check found 9.9.9; the feed has since gone back a release
  await setUpdate(page, { available: V })
  await emit(page, "update-available", V)
  await page.getByRole("button", { name: "Settings" }).click()
  await expect(page.getByRole("button", { name: "Update to 9.9.9" })).toBeVisible()
  await page.getByRole("button", { name: "Check for updates" }).click()
  await expect(page.getByText("You're on the latest version")).toBeVisible()
  await expect(page.getByRole("button", { name: "Update to 9.9.9" })).toHaveCount(0)
})

test("an open update offer closes and says so when a check takes its version back (A1-L4)", async ({ page }) => {
  const heading = page.getByRole("heading", { name: "Promptline 9.9.9 is available" })
  await setUpdate(page, { available: V })
  await emit(page, "update-offer", V)
  await expect(heading).toBeVisible()
  // What Rust sends when the daily check finds nothing newer than this copy
  await emit(page, "update-available", null)
  await expect(heading).toHaveCount(0)
  await expect(page.getByText("Promptline 9.9.9 is no longer offered; you're on the latest version")).toBeVisible()
  // A later find goes to the About card, and doesn't reopen the offer unasked
  await emit(page, "update-available", V)
  await page.getByRole("button", { name: "Settings" }).click()
  await expect(page.getByRole("button", { name: "Update to 9.9.9" })).toBeVisible()
  await expect(heading).toHaveCount(0)
  expect(await calls(page, "dismiss_update")).toEqual([])
})

test("Report a bug in About opens GitHub's bug form and names the version to give it", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  // The template asks for the version; the hint beside the button names it
  await expect(page.getByText(/^The form asks for your version: \d+\.\d+\.\d+$/)).toBeVisible()
  await page.getByRole("button", { name: "Report a bug" }).click()
  await expect.poll(() => calls(page, "open_url")).toHaveLength(1)
  const [call] = await calls(page, "open_url")
  expect(call.args).toEqual({ url: "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md" })
})

// ---- Hardening (edge cases a real library throws at the manager) ----

test("a held row floats and drops into the pack or group under the pointer", async ({ page }) => {
  const row = promptRow(page, "Bisect a regression")
  const starter = tree(page).getByRole("treeitem", { name: /^Starter, / })
  const ghost = page.locator("[data-drag-ghost]")
  await row.scrollIntoViewIfNeeded()
  const a = (await row.boundingBox())!
  await page.mouse.move(a.x + 40, a.y + a.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(250) // past the 180 ms hold
  await page.mouse.move(a.x + 60, a.y + a.height / 2 + 4, { steps: 2 })
  // The ghost carries the title and follows the pointer; a slot keeps the
  // row's place until there is somewhere to land
  await expect(ghost).toHaveText("Bisect a regression")
  await expect(tree(page).locator("[data-group='Debugging'] [data-drop-slot]")).toHaveCount(1)
  await starter.scrollIntoViewIfNeeded()
  const b = (await starter.boundingBox())!
  await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 4 })
  await expect(starter).toHaveAttribute("data-drop-target", "true")
  expect(await calls(page, "save_snippets")).toHaveLength(0)
  await page.mouse.up()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  const lib = await library(page)
  expect(lib.find((s) => s.title === "Bisect a regression")).toMatchObject({ pack: "Starter", group: "" })
  await expect(page.getByText('Moved "Bisect a regression" to "Starter"')).toBeVisible()
  await expect(ghost).toHaveCount(0)
  await expect(starter).not.toHaveAttribute("data-drop-target", "true")
})

// Lifts a sidebar row and leaves the button down; `over` then moves the
// pointer to a point in a row, `at` of the way down it
const liftRow = async (page: P, row: ReturnType<typeof promptRow>) => {
  await row.scrollIntoViewIfNeeded()
  const a = (await row.boundingBox())!
  await page.mouse.move(a.x + 60, a.y + a.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(250) // past the 180 ms hold
}
const over = async (page: P, l: ReturnType<typeof promptRow>, at = 0.5) => {
  await l.scrollIntoViewIfNeeded()
  const b = (await l.boundingBox())!
  await page.mouse.move(b.x + 60, b.y + b.height * at, { steps: 5 })
  await page.waitForTimeout(220) // the slide
}
// A pack's rows as drawn, the slot in brackets
const drawn = (page: P, pack: string) =>
  tree(page).locator(`[data-pack='${pack}']`).evaluate((e) =>
    [...e.querySelectorAll<HTMLElement>("[data-id], [data-drop-slot]")].map((r) => (r.hasAttribute("data-drop-slot") ? `[${r.innerText.trim()}]` : r.title))
  )

test("a dragged prompt's slot opens where the sort will put it, the rows slide apart, and the drop lands there", async ({ page }) => {
  await liftRow(page, promptRow(page, "Bisect a regression"))
  const target = promptRow(page, "Loose prompt")
  const review = tree(page).getByRole("treeitem", { name: /^Debugging, / })
  const was = (await review.boundingBox())!.y
  await over(page, target)
  // Most used: Bisect (7 uses) goes above Loose prompt (5), wherever in the
  // pack's own rows the pointer is
  expect((await drawn(page, "Mock Groups")).slice(0, 2)).toEqual(["[Bisect a regression]", "Loose prompt"])
  // The row it opened above moved down by a row and its gap
  expect((await review.boundingBox())!.y - was).toBeCloseTo(26, 0)
  const shown = (await drawn(page, "Mock Groups")).map((t) => t.replace(/[[\]]/g, ""))
  await page.mouse.up()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  await expect(tree(page).locator("[data-drop-slot]")).toHaveCount(0)
  // What was shown is what is there
  expect(await drawn(page, "Mock Groups")).toEqual(shown)
  // The sort is still the user's
  expect(await page.evaluate(() => localStorage.getItem("orderBy"))).not.toBe("custom")
})

test("the rows slide to make room rather than jump, and jump when motion is reduced", async ({ page }) => {
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => !(a instanceof CSSTransition) && (a.effect as KeyframeEffect).target instanceof HTMLElement && ((a.effect as KeyframeEffect).target as HTMLElement).getAttribute("role") === "treeitem").length)
  const nudge = async () => {
    await liftRow(page, promptRow(page, "Bisect a regression"))
    const b = (await promptRow(page, "Loose prompt").boundingBox())!
    await page.mouse.move(b.x + 60, b.y + b.height / 2)
  }
  await nudge()
  await expect.poll(moving, { intervals: [10] }).toBeGreaterThan(0)
  await page.keyboard.press("Escape")
  await page.mouse.up()
  await page.waitForTimeout(250)
  await page.emulateMedia({ reducedMotion: "reduce" })
  await nudge()
  await expect(tree(page).locator("[data-drop-slot]")).toHaveCount(1)
  expect(await moving()).toBe(0)
  await page.keyboard.press("Escape")
  await page.mouse.up()
})

test("under Custom the slot follows the pointer between the rows, and the drop saves that place", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("orderBy", "custom"))
  await page.reload()
  await expect(promptRow(page, "Loose prompt")).toBeVisible()
  const everyday = async () => (await library(page)).filter((s) => s.pack === "Everyday").map((s) => s.title)
  const [first] = await everyday()
  await liftRow(page, promptRow(page, "Loose prompt"))
  const into = tree(page).locator("[data-pack='Everyday'] [data-id]")
  const second = (await into.nth(1).getAttribute("title"))!
  // The lower half of the first row: after it, before the second
  await over(page, into.first(), 0.8)
  expect((await drawn(page, "Everyday")).slice(0, 3)).toEqual([first, "[Loose prompt]", second])
  await page.mouse.up()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  expect((await everyday()).slice(0, 3)).toEqual([first, "Loose prompt", second])
  await expect(tree(page).locator("[data-drop-slot]")).toHaveCount(0)
  expect((await drawn(page, "Everyday")).slice(0, 3)).toEqual([first, "Loose prompt", second])
})

test("a folded pack shows the slot under its header while it is the target, and stays folded", async ({ page }) => {
  const starter = tree(page).getByRole("treeitem", { name: /^Starter, / })
  await starter.focus()
  await page.keyboard.press("ArrowLeft")
  await liftRow(page, promptRow(page, "Loose prompt"))
  await over(page, starter)
  expect(await drawn(page, "Starter")).toEqual(["[Loose prompt]"])
  await page.mouse.up()
  await expect.poll(async () => (await library(page)).find((s) => s.title === "Loose prompt")?.pack).toBe("Starter")
  await expect(starter).toHaveAttribute("aria-expanded", "false")
  await expect(tree(page).locator("[data-drop-slot]")).toHaveCount(0)
})

test("the target header is highlighted while hovered and the prompt's own group is no target", async ({ page }) => {
  const row = promptRow(page, "Bisect a regression")
  const own = tree(page).getByRole("treeitem", { name: /^Debugging, / })
  const other = tree(page).getByRole("treeitem", { name: /^Review, / })
  await row.scrollIntoViewIfNeeded()
  const a = (await row.boundingBox())!
  await page.mouse.move(a.x + 40, a.y + a.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(250)
  // Headers can sit under the fold at this viewport: bring each one in first
  const hover = async (l: ReturnType<typeof promptRow>) => {
    await l.scrollIntoViewIfNeeded()
    const b = (await l.boundingBox())!
    await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 4 })
  }
  await hover(own)
  await expect(page.locator("[data-drag-ghost]")).toBeVisible()
  await expect(own).not.toHaveAttribute("data-drop-target", "true")
  await hover(other)
  await expect(other).toHaveAttribute("data-drop-target", "true")
  await expect(own).not.toHaveAttribute("data-drop-target", "true")
  // Over a row inside the group, the group's header is still the target
  await hover(promptRow(page, "Review for bugs"))
  await expect(other).toHaveAttribute("data-drop-target", "true")
  await page.mouse.up()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  expect((await library(page)).find((s) => s.title === "Bisect a regression")).toMatchObject({ pack: "Mock Groups", group: "Review" })
})

test("Ungroup on a selection spanning packs clears the label and leaves each prompt in its pack", async ({ page }) => {
  await promptRow(page, "Bisect a regression").click()
  await promptRow(page, "Root cause first").click({ modifiers: ["Control"] })
  await promptRow(page, "Root cause first").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Ungroup" }).click()
  await expect.poll(() => calls(page, "save_snippets")).toHaveLength(1)
  const lib = await library(page)
  const bisect = lib.find((s) => s.title === "Bisect a regression")!
  const root = lib.find((s) => s.title === "Root cause first")!
  expect(bisect).toMatchObject({ pack: "Mock Groups", group: "" })
  expect(root).toMatchObject({ pack: "Starter", group: "" })
})

test("a clipboard that can't be written says so instead of claiming a copy", async ({ page }) => {
  await failCommand(page, "set_clipboard_text")
  await promptRow(page, "Loose prompt").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Export selection" }).click()
  await expect(page.getByText(/Couldn't copy/)).toBeVisible()
  await expect(page.getByText(/to clipboard$/)).toHaveCount(0)
})

test("the Enter that ends an IME composition doesn't commit a rename", async ({ page }) => {
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await pack.dblclick()
  const field = page.getByRole("textbox", { name: "Rename pack Mock Groups" })
  await field.fill("Mock Gruppen")
  // What a Japanese or Chinese IME sends when Enter picks the candidate
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true })
  await expect(field).toBeVisible()
  expect(await calls(page, "rename_pack")).toHaveLength(0)
  await field.press("Enter")
  await expect.poll(() => calls(page, "rename_pack")).toHaveLength(1)
  expect((await calls(page, "rename_pack"))[0].args).toMatchObject({ from: "Mock Groups", to: "Mock Gruppen" })
})

test("the Enter that ends an IME composition doesn't commit the overview's rename either", async ({ page }) => {
  // New → Pack opens the name in the overview's heading field
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  const field = page.getByRole("textbox", { name: "Rename New pack" })
  await expect(field).toBeFocused()
  await field.fill("新しい")
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true })
  await expect(field).toBeVisible()
  expect(await calls(page, "rename_pack")).toHaveLength(0)
  await field.press("Enter")
  await expect.poll(() => calls(page, "rename_pack")).toHaveLength(1)
})

test("a pack that couldn't be created opens nothing to name", async ({ page }) => {
  await failCommand(page, "add_pack")
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  await expect(page.getByText(/add_pack refused/)).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Rename New pack" })).toHaveCount(0)
  await expect(page.getByText("That pack is gone")).toHaveCount(0)
})

test("a preference that couldn't be saved isn't announced as updated", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await failCommand(page, "save_prefs")
  await page.getByRole("combobox", { name: "Popup density" }).selectOption("compact")
  await expect(page.getByText(/Couldn't save the preferences/)).toBeVisible()
  // Read once, not polled: a toast that was shown and then timed out must not pass
  expect(await page.getByText(/Density updated/).count()).toBe(0)
})

test("a library that won't load is said so in the pane, not shown as empty", async ({ page }) => {
  await open(page, "manager", "library-error")
  await expect(page.getByText("The library didn't load")).toBeVisible()
  await expect(page.getByText("No prompts yet")).toHaveCount(0)
  await page.getByRole("button", { name: "Open settings" }).click()
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
})

test("a pack with a long name keeps the menus inside the window", async ({ page }) => {
  const name = "A pack whose name an agent wrote as a whole sentence about the project it surveyed and then some"
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  const field = page.getByRole("textbox", { name: "Rename New pack" })
  await field.fill(name)
  await field.press("Enter")
  await expect(page.getByRole("region", { name })).toBeVisible()
  await promptRow(page, "Loose prompt").click({ button: "right" })
  await page.getByRole("menuitem", { name: new RegExp(`^${name.slice(0, 20)}`) }).hover()
  const sub = page.getByRole("menu", { name })
  await expect(sub).toBeVisible()
  for (const menu of [page.getByRole("menu").first(), sub]) {
    const box = (await menu.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(1000)
  }
})

test("Escape or a lost window put a lifted row back with nothing saved", async ({ page }) => {
  const row = promptRow(page, "Bisect a regression")
  const starter = tree(page).getByRole("treeitem", { name: /^Starter, / })
  const ghost = page.locator("[data-drag-ghost]")
  const lift = async () => {
    await row.scrollIntoViewIfNeeded()
    const a = (await row.boundingBox())!
    await page.mouse.move(a.x + 40, a.y + a.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(250)
    await starter.scrollIntoViewIfNeeded()
    const b = (await starter.boundingBox())!
    await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 4 })
    await expect(starter).toHaveAttribute("data-drop-target", "true")
  }
  await lift()
  await page.keyboard.press("Escape")
  await expect(ghost).toHaveCount(0)
  await expect(starter).not.toHaveAttribute("data-drop-target", "true")
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await calls(page, "save_snippets")).toHaveLength(0)
  // Escape cancelled the drag, not the view: the pane is as it was
  await expect(page.getByText("Select a prompt to edit it")).toBeVisible()
  // Alt+Tab while a row is lifted: no release ever comes, and the one that
  // came after the window was back used to drop the row wherever the
  // pointer had last been
  await lift()
  await page.evaluate(() => window.dispatchEvent(new Event("blur")))
  await expect(ghost).toHaveCount(0)
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await calls(page, "save_snippets")).toHaveLength(0)
  await expect(row).toHaveAttribute("aria-level", "3")
})

test("Ctrl+N starts a draft where the pane is looking", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  await expect(page.getByRole("region", { name: "Mock Groups", exact: true })).toBeVisible()
  await page.keyboard.press("Control+n")
  await expect.poll(() => calls(page, "add_snippet")).toHaveLength(1)
  expect((await calls(page, "add_snippet"))[0].args).toMatchObject({ snippet: { pack: "Mock Groups", group: "" } })
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("New prompt")
  // Not while typing: the title field keeps its Ctrl+N
  await page.keyboard.press("Control+n")
  await page.waitForTimeout(100)
  expect(await calls(page, "add_snippet")).toHaveLength(1)
})

test("a typed tag that normalises says what landed", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  // A datalist makes the box a combobox to assistive tech
  const box = page.getByRole("combobox", { name: "Add a tag" })
  await box.fill("Review, PLAN")
  await box.press("Enter")
  await expect(page.getByText("Added #review, #plan")).toBeVisible()
  await expect(page.getByRole("button", { name: "Remove #review" })).toBeVisible()
  // A tag typed as it is stored says nothing
  await box.fill("debug")
  await box.press("Enter")
  await expect(page.getByRole("button", { name: "Remove #debug" })).toBeVisible()
  await expect(page.getByText("Added #debug")).toHaveCount(0)
})

test("an overview card is named by its title, not read out with the clipboard", async ({ page }) => {
  await setClipboard(page, "TypeError: cannot read properties of undefined")
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  // Named by its title and its pin, nothing more
  const card = page.getByRole("region", { name: "Mock Groups", exact: true }).getByRole("button", { name: "Explain this error, pinned", exact: true })
  await expect(card).toBeVisible()
  await expect(card).toContainText("TypeError")
  const asks = page.getByRole("button", { name: "Bisect a regression", exact: true })
  await expect(asks).toHaveAccessibleDescription(/Asks for 2 values/)
})

test("an overview card's copy button copies the prompt as the popup would, without opening it", async ({ page }) => {
  await setClipboard(page, "TypeError: x is undefined")
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups", exact: true })
  const clipboardNow = () => page.evaluate(() => (window as unknown as { __mock: { clipboard: string } }).__mock.clipboard)
  // The clipboard goes into {clipboard}; the editor does not open
  await overview.getByRole("button", { name: "Copy Explain this error", exact: true }).click()
  expect(await clipboardNow()).toBe("Explain this error:\n\nTypeError: x is undefined")
  await expect(page.getByText('Copied "Explain this error"')).toBeVisible()
  await expect(overview).toBeVisible()
  // Fill-in fields stay as typed, and the toast says so
  await overview.getByRole("button", { name: "Copy Bisect a regression", exact: true }).click()
  expect(await clipboardNow()).toBe("Help me bisect: it broke between {good} and {bad}.")
  await expect(page.getByText('Copied "Bisect a regression"; fill in 2 fields where you paste it')).toBeVisible()
  // Ctrl+C on a focused card does the same
  await overview.getByRole("button", { name: "Loose prompt", exact: true }).focus()
  await page.keyboard.press("Control+c")
  expect(await clipboardNow()).toBe("A prompt in no group.")
})

test("the editor's copy button copies what is in the fields now, as a card would", async ({ page }) => {
  await setClipboard(page, "TypeError: x is undefined")
  await promptRow(page, "Loose prompt").click()
  const body = page.getByRole("textbox", { name: "Prompt text", exact: true })
  await body.fill("Fix this: {clipboard}")
  await page.getByRole("button", { name: "Copy prompt", exact: true }).click()
  expect(await page.evaluate(() => (window as unknown as { __mock: { clipboard: string } }).__mock.clipboard)).toBe("Fix this: TypeError: x is undefined")
  await expect(page.getByText('Copied "Loose prompt"')).toBeVisible()
})

test("Auto paste is a switch under the prompt, saved at once and kept out of exports", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  const box = page.getByRole("switch", { name: "Auto paste" })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked()
  await expect.poll(async () => (await library(page)).find((s) => s.title === "Loose prompt")?.autoEnter).toBe(true)
  // Personal state: the pack's export carries no trace of it
  const exported = await page.evaluate(() => {
    const core = (window as unknown as { PromptlineCore: { packToJson(n: string, p: unknown[]): unknown } }).PromptlineCore
    const lib = (window as unknown as { __mock: { library: { snippets: { title: string }[] } } }).__mock.library
    return JSON.stringify(core.packToJson("Mock Groups", lib.snippets.filter((s) => s.title === "Loose prompt")))
  })
  expect(exported).not.toContain("autoEnter")
  await box.click()
  await expect.poll(async () => (await library(page)).find((s) => s.title === "Loose prompt")?.autoEnter).toBeFalsy()
})

test("in One list the pane shows every prompt, each card saying where it lives", async ({ page }) => {
  const total = (await library(page)).length
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  await page.getByRole("button", { name: /^Display options/ }).click()
  await page.getByText("One list", { exact: true }).click()
  // The pack's overview becomes the library's: every prompt, not that pack's four
  const all = page.getByRole("region", { name: "All prompts", exact: true })
  await expect(all).toBeVisible()
  await expect(all.getByRole("button", { name: /^Copy / })).toHaveCount(total)
  await expect(all.getByRole("button", { name: "Bisect a regression", exact: true })).toContainText("Mock Groups › Debugging")
  // It follows the filter like a pack's overview
  await filter(page).fill("bisect")
  await expect(all.getByText(`1 of ${total} match the filter`)).toBeVisible()
  await filter(page).fill("")
  // A card opens the prompt; Escape comes back to the list's overview
  await all.getByRole("button", { name: "Loose prompt", exact: true }).click()
  await expect(all).toBeHidden()
  await page.locator("body").press("Escape")
  await expect(all).toBeVisible()
  // Back in Packs there is no pack it belongs to: the pane goes back to the editor
  await page.getByRole("button", { name: /^Display options/ }).click()
  await page.getByText("Packs", { exact: true }).click()
  await expect(all).toBeHidden()
})

test("the filter's placeholder keeps to 'Filter' in a narrow sidebar", async ({ page }) => {
  await expect(filter(page)).toHaveAttribute("placeholder", "Filter #tag @pack >group")
  await page.setViewportSize({ width: 560, height: 400 })
  await expect(filter(page)).toHaveAttribute("placeholder", "Filter")
})

test("the overview follows the filter: only the hits, and how many of the pack they are", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups", exact: true })
  await expect(overview.getByRole("button", { name: /^Loose prompt/ })).toBeVisible()
  await filter(page).fill("bisect")
  await expect(overview.getByText("1 of 4 match the filter")).toBeVisible()
  await expect(overview.getByRole("button", { name: /^Bisect a regression/ })).toBeVisible()
  await expect(overview.getByRole("button", { name: /^Loose prompt/ })).toHaveCount(0)
  // A group with no hits is left out, its heading included
  await expect(overview.getByRole("region", { name: "Review" })).toHaveCount(0)
  await filter(page).fill("nothing-like-this")
  await expect(overview.getByText("None of the 4 prompts here match the filter")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(overview.getByRole("button", { name: /^Loose prompt/ })).toBeVisible()
})

test("the overview's title is set at the heading size, and one New prompt is offered per overview", async ({ page }) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click()
  const overview = page.getByRole("region", { name: "Mock Groups", exact: true })
  const title = overview.getByRole("button", { name: /^Mock Groups/ }).first()
  await expect(title).toHaveCSS("font-size", "18px")
  await expect(title).toHaveCSS("font-weight", "600")
  await expect(overview.getByRole("button", { name: /^New prompt in/ })).toHaveCount(1)
  // The group's own overview offers its own
  await overview.getByRole("button", { name: /^Debugging/ }).click()
  await expect(page.getByRole("button", { name: "New prompt in Mock Groups › Debugging" })).toBeVisible()
})

test("the editor's ⋯ is the prompt's row menu", async ({ page }) => {
  await promptRow(page, "Loose prompt").click()
  await page.getByRole("button", { name: "Prompt actions" }).click()
  const menu = page.getByRole("menu").first()
  for (const name of ["Pin", "Add tag…", "Export selection", "Delete…"]) {
    await expect(menu.getByRole("menuitem", { name })).toBeVisible()
  }
  await expect(menu.getByRole("menuitem", { name: "Mock Groups" })).toBeVisible() // Move to
  await expect(menu.getByRole("menuitem", { name: "Move up" })).toHaveCount(0)
})

test("focus returns to the row that opened a menu, even after another menu was used before", async ({ page }) => {
  // A Display menu opened and closed earlier must not become the opener
  await page.getByRole("button", { name: /^Display options/ }).click()
  await page.keyboard.press("Escape")
  const pack = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })
  await pack.focus()
  await page.keyboard.press("Shift+F10")
  await page.getByRole("menuitem", { name: "Delete pack…" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
  await expect(pack).toBeFocused()
})

test("a pack takes a colour from its menu: the backend is asked by intent, the header shows the swatch and names the colour, and None takes it back", async ({ page }) => {
  const header = tree(page).getByRole("treeitem", { name: /^Mock Groups, / })
  await expect(header.locator("[data-swatch]")).toHaveCount(0)
  await header.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Colour" }).hover()
  await expect(page.getByRole("menuitemradio", { name: "None" })).toHaveAttribute("aria-checked", "true")
  await page.getByRole("menuitemradio", { name: "Red" }).click()
  expect((await calls(page, "set_pack_color")).map((c) => c.args)).toEqual([{ name: "Mock Groups", color: "red" }])
  // The registry the backend answers with is what the header draws: the
  // dot, filled from the theme's token, and the colour's name after the
  // count for a screen reader
  const coloured = tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts, red" })
  await expect(coloured).toBeVisible()
  const swatch = coloured.locator("[data-swatch]")
  await expect(swatch).toBeVisible()
  const fill = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(fill).not.toBe("rgba(0, 0, 0, 0)")
  // Every other pack is as it was
  await expect(tree(page).locator("[data-swatch]")).toHaveCount(1)
  await coloured.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Colour" }).hover()
  await expect(page.getByRole("menuitemradio", { name: "Red" })).toHaveAttribute("aria-checked", "true")
  await page.getByRole("menuitemradio", { name: "None" }).click()
  expect((await calls(page, "set_pack_color")).map((c) => c.args)).toEqual([
    { name: "Mock Groups", color: "red" },
    { name: "Mock Groups", color: null },
  ])
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })).toBeVisible()
  await expect(tree(page).locator("[data-swatch]")).toHaveCount(0)
})

test("Settings' Start with Windows sets the entry, and a refusal puts the box back", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const box = page.getByRole("checkbox", { name: "Start with Windows" })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked()
  expect((await calls(page, "set_autostart")).map((c) => c.args)).toEqual([{ enabled: true }])
  await failCommand(page, "set_autostart")
  await box.click()
  await expect(page.getByText("mock: set_autostart refused")).toBeVisible()
  await expect(box).toBeChecked()
})

test("the first-run banner names the hotkey until the popup is first seen, then fades", async ({ page }) => {
  await open(page, "manager", "first-off")
  const hint = page.getByText("in any app to open your prompts")
  await expect(hint).toContainText("CtrlAltV")
  await emit(page, "first-popup")
  await expect(hint).toBeHidden()
  const done = page.getByText("That's it")
  await expect(done).toBeVisible()
  await expect(done).toBeHidden({ timeout: 8000 })
})

test("the first-run banner's × closes it", async ({ page }) => {
  await open(page, "manager", "first")
  await page.getByRole("button", { name: "Dismiss" }).click()
  await expect(page.getByText("in any app to open your prompts")).toBeHidden()
})

const startupLine = (page: P) => page.getByText("Promptline starts with Windows")
const dont = (page: P) => page.getByRole("button", { name: "Don't start with Windows" })

test("a fresh install's banner says it starts with Windows, and Don't turns that off", async ({ page }) => {
  await open(page, "manager", "first")
  await expect(startupLine(page)).toBeVisible()
  await dont(page).click()
  await expect(page.getByText("It won't start with Windows. Change that under Settings → General.")).toBeVisible()
  await expect(startupLine(page)).toBeHidden()
  expect((await calls(page, "set_autostart")).map((c) => c.args)).toEqual([{ enabled: false }])
})

test("the banner claims nothing when Start with Windows is off", async ({ page }) => {
  await open(page, "manager", "first-off")
  await expect(page.getByText("in any app to open your prompts")).toBeVisible()
  await expect(startupLine(page)).toBeHidden()
})

test("the startup line outlasts the success line's fade until it's answered", async ({ page }) => {
  await open(page, "manager", "first")
  await page.clock.install()
  await emit(page, "first-popup")
  await expect(page.getByText("That's it")).toBeVisible()
  await page.clock.fastForward(7000)
  await expect(startupLine(page)).toBeVisible()
  await dont(page).click()
  await expect(page.getByText("It won't start with Windows")).toBeVisible()
  await page.clock.fastForward(7000)
  await expect(page.getByText("It won't start with Windows")).toBeHidden()
})

test("a refused Don't says so and leaves the startup line up", async ({ page }) => {
  await open(page, "manager", "first")
  await failCommand(page, "set_autostart")
  await dont(page).click()
  await expect(page.getByText("Couldn't turn off Start with Windows: mock: set_autostart refused")).toBeVisible()
  await expect(startupLine(page)).toBeVisible()
})

test("the banner and Settings show one answer for Start with Windows", async ({ page }) => {
  await open(page, "manager", "first")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const box = page.getByRole("checkbox", { name: "Start with Windows" })
  await expect(box).toBeChecked()
  await dont(page).click()
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(page.getByText("It won't start with Windows")).toBeHidden()
})

test("unticking Start with Windows in Settings takes the banner's claim down", async ({ page }) => {
  await open(page, "manager", "first")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("checkbox", { name: "Start with Windows" }).click()
  await expect(startupLine(page)).toBeHidden()
})

test("a library whose popup has been seen shows no first-run banner", async ({ page }) => {
  await expect(tree(page)).toBeVisible()
  await expect(page.getByText("in any app to open your prompts")).toBeHidden()
})

// ---- linked pack files (BEHAVIOR.md "Linked pack files") -------------------

const TEAM_FILE = "C:\\repo\\.promptline\\team.json"
// The manager coming forward, which is when Rust's file is read again
const comeForward = (page: P) => page.evaluate(() => window.dispatchEvent(new Event("focus")))
const linkMockGroups = async (page: P) => {
  await tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Link a file…" }).click()
}

test("a pack linked to a project file reviews the file's prompts into that pack", async ({ page }) => {
  await linkMockGroups(page)
  expect((await calls(page, "link_pack_file"))[0].args).toEqual({ name: "Mock Groups" })
  // The review opens in Settings → Packs, aimed at the pack, whatever the file calls itself
  await expect(page.getByText("2 prompts", { exact: true })).toBeVisible()
  await expect(page.getByRole("textbox", { name: "as pack:" })).toHaveCount(0)
  await expect(page.getByText(`Follows ${TEAM_FILE}`)).toBeVisible()
  await page.getByRole("button", { name: "Add 2 prompts" }).click()
  await expect.poll(async () => (await library(page)).filter((s) => s.pack === "Mock Groups").length).toBe(6)
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 6 prompts, linked file: up to date" })).toBeVisible()
  // The app read the file and never wrote it
  expect(await calls(page, "export_pack_file")).toEqual([])
})

test("an empty pack offers to link a file, and Browse keeps the name being typed", async ({ page }) => {
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  await page.getByRole("textbox", { name: "Rename New pack" }).fill("Team")
  await page.getByRole("region", { name: "Link to a file" }).getByRole("button", { name: "Browse…" }).click()
  await expect.poll(async () => (await calls(page, "link_pack_file")).map((c) => c.args)).toEqual([{ name: "Team" }])
  // Left for later, the pack's own pane says what it follows and opens the review
  await page.getByRole("button", { name: "Cancel" }).click()
  await tree(page).getByRole("treeitem", { name: /^Team, 0 prompts/ }).click()
  const link = page.getByRole("region", { name: "Linked file" })
  await expect(link.getByText(TEAM_FILE)).toBeVisible()
  await link.getByRole("button", { name: "Review…" }).click()
  await page.getByRole("button", { name: "Add 2 prompts" }).click()
  await expect.poll(async () => (await library(page)).filter((s) => s.pack === "Team").length).toBe(2)
  // A pack with prompts is its prompts; the link is on its menu
  await tree(page).getByRole("treeitem", { name: /^Team, 2 prompts/ }).click()
  await expect(page.getByRole("region", { name: "Team" })).toBeVisible()
  await expect(page.getByRole("region", { name: /^Link(ed| to a) file$/ })).toHaveCount(0)
})

test("a linked file that changes on disk marks its pack, and its menu opens the review", async ({ page }) => {
  await linkMockGroups(page)
  await page.getByRole("button", { name: "Add 2 prompts" }).click()
  await expect(tree(page).getByRole("treeitem", { name: /linked file: up to date$/ })).toBeVisible()
  // A teammate's prompt arrives with a git pull, in another window
  const file = JSON.parse(await readFile(page, TEAM_FILE)) as { name: string; prompts: object[] }
  file.prompts.push({ title: "Triage this bug", tags: [], text: "Find the cause before the fix." })
  await writeFile(page, TEAM_FILE, JSON.stringify(file))
  await comeForward(page)
  const header = tree(page).getByRole("treeitem", { name: "Mock Groups, 6 prompts, linked file: 1 new or changed prompt to review" })
  await expect(header).toBeVisible()
  await header.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Review linked file (1)…" }).click()
  await expect(page.getByText("3 prompts (2 already in this pack)")).toBeVisible()
  // What the pack has can't be added again, one by one or with All
  const heldRow = page.getByRole("checkbox", { name: /in this pack$/ }).first()
  await expect(heldRow).toBeDisabled()
  await heldRow.click({ force: true })
  await page.getByRole("button", { name: "All", exact: true }).click()
  await page.getByRole("button", { name: "Add 1 prompt" }).click()
  await expect.poll(async () => (await library(page)).find((s) => s.title === "Triage this bug")?.pack).toBe("Mock Groups")
  await expect(tree(page).getByRole("treeitem", { name: /^Mock Groups, 7 prompts, linked file: up to date$/ })).toBeVisible()
  // Reviewed again with nothing new, there is nothing to tick
  await tree(page).getByRole("treeitem", { name: /^Mock Groups, 7 prompts/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Review linked file…" }).click()
  await expect(page.getByText("Nothing to add: this pack already has all 3 of the file's prompts")).toBeVisible()
  await expect(page.getByRole("button", { name: /^Add \d/ })).toHaveCount(0)
  expect((await library(page)).filter((s) => s.pack === "Mock Groups")).toHaveLength(7)
})

test("a prompt edited in the linked file updates the pack's own, and Undo puts it back", async ({ page }) => {
  await linkMockGroups(page)
  await page.getByRole("button", { name: "Add 2 prompts" }).click()
  await expect(tree(page).getByRole("treeitem", { name: /linked file: up to date$/ })).toBeVisible()
  const mine = async () => (await library(page)).filter((s) => s.title === "Our review checklist").map((s) => [s.id, s.text])
  const before = await mine()
  const file = JSON.parse(await readFile(page, TEAM_FILE)) as { prompts: { title: string; text: string }[] }
  file.prompts[0].text = "Review this diff, tests first."
  await writeFile(page, TEAM_FILE, JSON.stringify(file))
  await comeForward(page)
  await page.getByRole("button", { name: "Review…" }).click()
  const review = page.getByRole("region", { name: "Review for Mock Groups" })
  await expect(review).toBeFocused()
  await expect(review.getByText("2 prompts (1 changed, 1 already in this pack)")).toBeVisible()
  // Keeping both is a choice on the row
  const how = review.getByRole("group", { name: "How to bring in Our review checklist" })
  await how.getByRole("button", { name: "Add as new" }).click()
  await expect(review.getByRole("button", { name: "Add 1 prompt" })).toBeVisible()
  await how.getByRole("button", { name: "Update" }).click()
  await review.getByRole("button", { name: "Update 1 prompt" }).click()
  await expect.poll(mine).toEqual([[before[0][0], "Review this diff, tests first."]])
  await expect(page.getByRole("button", { name: "Review…" })).toBeFocused()
  await page.getByRole("button", { name: "Undo" }).click()
  await expect.poll(mine).toEqual(before)
})

test("a locked pack says so instead of opening its linked file's review", async ({ page }) => {
  await linkMockGroups(page)
  await page.getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("button", { name: "Review…" })).toBeFocused()
  await tree(page).getByRole("treeitem", { name: /^Mock Groups, 4 prompts/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: /^Lock/ }).click()
  await expect(page.getByText(/^The pack is locked\. Unlock it/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Review…" })).toBeDisabled()
  await tree(page).getByRole("treeitem", { name: /^Mock Groups, 4 prompts/ }).click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: /^Review linked file/ })).toBeDisabled()
})

test("an empty pack's actions reached by Tab take the name being typed", async ({ page }) => {
  await page.getByRole("complementary", { name: "Prompts" }).getByRole("button", { name: "New" }).click()
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click()
  await page.getByRole("textbox", { name: "Rename New pack" }).fill("Team")
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: /^New prompt in/ })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Browse…" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect.poll(async () => (await calls(page, "link_pack_file")).map((c) => c.args)).toEqual([{ name: "Team" }])
})

test("a linked file that goes missing or stops being a pack is said, and the library is left alone", async ({ page }) => {
  await linkMockGroups(page)
  await page.getByRole("button", { name: "Cancel" }).click()
  const before = await library(page)
  await deleteFile(page, TEAM_FILE)
  await comeForward(page)
  await expect(tree(page).getByRole("treeitem", { name: /^Mock Groups, 4 prompts, linked file: can't open it: / })).toBeVisible()
  // A merge that left conflict markers
  await writeFile(page, TEAM_FILE, '<<<<<<< HEAD\n{"name":"Team","prompts":[]}\n=======\n')
  await comeForward(page)
  await expect(tree(page).getByRole("treeitem", { name: /^Mock Groups, 4 prompts, linked file: can't read it: not JSON/ })).toBeVisible()
  await expect(page.getByRole("button", { name: "Review…" })).toBeDisabled()
  expect(await library(page)).toEqual(before)
  // Unlinking leaves the file as it is and the pack unmarked
  await tree(page).getByRole("treeitem", { name: /^Mock Groups, 4 prompts, linked/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Unlink file" }).click()
  expect((await calls(page, "unlink_pack_file"))[0].args).toEqual({ name: "Mock Groups" })
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })).toBeVisible()
  expect(await readFile(page, TEAM_FILE)).toContain("<<<<<<< HEAD")
})

test("a link to a file Promptline writes is refused and said; a cancelled picker does nothing", async ({ page }) => {
  await setPick(page, null)
  await linkMockGroups(page)
  await expect.poll(() => calls(page, "link_pack_file")).toHaveLength(1)
  await expect(page.getByRole("heading", { name: "Settings" })).toHaveCount(0)
  await setPick(page, "C:\\mock\\packs\\everyday.json")
  await linkMockGroups(page)
  await expect(page.getByText(/^Couldn't link the file: That file is one Promptline writes/)).toBeVisible()
  await expect(tree(page).getByRole("treeitem", { name: "Mock Groups, 4 prompts" })).toBeVisible()
})
