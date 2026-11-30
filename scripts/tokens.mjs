// Design tokens → src/index.css.
//
// design/tokens.json is the source of truth for every colour, shadow, base
// radius and font stack the app paints with. It is written in the Design
// System artifact's format, so the same file can be published there
// unchanged. This script renders it into the two generated regions of
// src/index.css (the `:root` light block and the `.dark` block), between
// `/* @tokens <theme> … */` and `/* @tokens end */` markers; everything
// outside the markers is hand-written and left alone.
//
// A second theme (BEHAVIOR.md → Theming) is a sibling file in the same
// format, design/<id>.tokens.json, rendered the same way into the regions
// marked `@tokens <id> light` and `@tokens <id> dark`, which sit under
// `:root[data-theme="<id>"]` in index.css. PALETTES lists them; the first
// is the default theme and the only one that emits the font stack.
//
// The design-system artifact holds the same file at project/tokens.json.
// Repo -> page: publish design/tokens.json there. Page -> repo: no script can
// reach the artifact (it needs a Claude session), so ask Claude to pull it
// into design/tokens.json and run this. The page normalises the file (weight
// strings, extra style fields, key order); values are what matter.
//
//   node scripts/tokens.mjs          write src/index.css
//   node scripts/tokens.mjs --check  exit 1 if src/index.css is out of date
//   node scripts/tokens.mjs --shim design/dist/shim.css   the bundle's variable shim
//
// It also refuses to write when a text/ground pair listed in CONTRAST falls
// under its WCAG floor in either theme: a bad value would otherwise ship
// silently, since nothing else in the build looks at colours.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const TOKENS_PATH = path.join(root, "design", "tokens.json")
export const CSS_PATH = path.join(root, "src", "index.css")

/** The themes the app ships, in Settings order. `prefix` is what the
 *  index.css markers carry before the light/dark id ("" for the default). */
export const PALETTES = [
  { id: "instrument", file: TOKENS_PATH, prefix: "" },
  { id: "indigo", file: path.join(root, "design", "indigo.tokens.json"), prefix: "indigo " },
  { id: "clay", file: path.join(root, "design", "clay.tokens.json"), prefix: "clay " },
  { id: "graphite", file: path.join(root, "design", "graphite.tokens.json"), prefix: "graphite " },
  { id: "plum", file: path.join(root, "design", "plum.tokens.json"), prefix: "plum " },
]

/** Artifact token name → the CSS custom properties it feeds (shadcn's names
 *  plus the app's own). A token absent here is documentation only. */
export const MAP = {
  "surface-0": ["background"],
  "surface-raised": ["card", "popover"],
  "surface-sunk": ["sidebar", "segment-track"],
  control: ["secondary", "muted"],
  "segment-active": ["segment-active"],
  hover: ["hover"],
  band: ["band"],
  // the expandable panel (components/panel.tsx): head, body and edge
  "panel-head": ["panel-head"],
  "panel-body": ["panel-body"],
  "panel-edge": ["panel-edge"],
  selection: ["accent"],
  ink: ["foreground", "card-foreground", "popover-foreground", "secondary-foreground", "accent-foreground"],
  "ink-2": ["muted-foreground"],
  line: ["border"],
  "line-strong": ["input"],
  accent: ["link"],
  focus: ["ring", "focus"],
  "btn-primary": ["primary"],
  "on-btn-primary": ["primary-foreground"],
  danger: ["destructive"],
  warn: ["warn"],
  heading: ["heading"],
  "heading-strong": ["heading-strong"],
  success: ["success"],
  "param-builtin": ["param-builtin"],
  "param-builtin-soft": ["param-builtin-bg"],
  "param-field": ["param-field"],
  "param-field-soft": ["param-field-bg"],
  "param-config": ["param-config"],
  "param-config-soft": ["param-config-bg"],
  "code-ground": ["code-ground"],
  "shadow-segment": ["shadow-segment"],
  "shadow-card": ["shadow-card"],
  "shadow-menu": ["shadow-pop"],
  "shadow-pop": ["shadow-shell"],
  // mix: percentages a chip mixes its tag hue at (see index.css tag-tint)
  "chip-tint": ["chip-tint"],
  "chip-edge": ["chip-edge"],
  // radius: strings, one value for both light and dark
  "radius-2": ["radius"],
  "radius-search": ["search-radius"],
}

/** Text on ground, with the WCAG floor each pair must clear in every theme.
 *  4.5 is body text; 3 is large text, icons and rings. */
export const CONTRAST = [
  ["ink", "surface-0", 4.5], ["ink", "surface-sunk", 4.5], ["ink", "surface-raised", 4.5], ["ink", "selection", 4.5], ["ink", "hover", 4.5], ["ink", "band", 4.5], ["ink-2", "band", 4.5],
  ["ink-2", "surface-0", 4.5], ["ink-2", "surface-sunk", 4.5], ["ink-2", "surface-raised", 4.5], ["ink-2", "selection", 4.5],
  ["ink-3", "surface-0", 4.5], ["ink-3", "surface-sunk", 4.5],
  ["ink-2", "code-ground", 4.5],
  ["on-btn-primary", "btn-primary", 4.5],
  ["danger", "surface-0", 4.5], ["danger", "danger-soft", 4.5], ["on-danger", "danger", 4.5],
  ["warn", "surface-0", 4.5], ["warn", "surface-sunk", 4.5],
  ["success", "surface-0", 4.5],
  ["heading", "surface-raised", 4.5], ["heading-strong", "surface-sunk", 4.5],
  ["accent", "surface-0", 4.5],
  ["focus", "surface-0", 3], ["focus", "surface-sunk", 3], ["focus", "surface-raised", 3],
  ["param-builtin", "param-builtin-soft", 4.5], ["param-field", "param-field-soft", 4.5], ["param-config", "param-config-soft", 4.5],
]

const themeValue = (token, theme, first) =>
  typeof token.value === "string" ? token.value : (token.value[theme] ?? token.value[first])

function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return null
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a, b) {
  const x = luminance(a), y = luminance(b)
  if (x === null || y === null) return null
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Every CONTRAST pair that misses its floor, per theme. Empty = good. */
export function contrastFailures(tokens) {
  const first = tokens.color.themes[0].id
  const byName = Object.fromEntries(tokens.color.tokens.map((t) => [t.name, t]))
  const out = []
  for (const { id } of tokens.color.themes) {
    for (const [fg, bg, floor] of CONTRAST) {
      if (!byName[fg] || !byName[bg]) { out.push(`${id}: ${fg} on ${bg}: token missing`); continue }
      const ratio = contrast(themeValue(byName[fg], id, first), themeValue(byName[bg], id, first))
      if (ratio === null) out.push(`${id}: ${fg} on ${bg}: not a 6-digit hex, cannot check`)
      else if (ratio < floor) out.push(`${id}: ${fg} on ${bg}: ${ratio.toFixed(2)} < ${floor}`)
    }
  }
  return out
}

/** Every token the renderer reads: colours and shadows carry a value per
 *  theme; mix percentages too; radii are one string for both. */
export function allTokens(tokens) {
  return [...tokens.color.tokens, ...(tokens.shadow?.tokens ?? []), ...(tokens.mix?.tokens ?? []), ...tokens.radius.tokens]
}

/** The generated lines for one theme (no markers, no indentation). The font
 *  stack goes out only for the default theme's first region (`font`); the
 *  radii, being one value per theme file, only in its first region. */
export function render(tokens, theme, { font = true } = {}) {
  const first = tokens.color.themes[0].id
  const lines = []
  if (theme === first && font) lines.push(`--app-font: ${tokens.type.families.sans};`)
  for (const t of allTokens(tokens)) {
    if (typeof t.value === "string" && theme !== first) continue
    for (const v of MAP[t.name] ?? []) lines.push(`--${v}: ${themeValue(t, theme, first)};`)
  }
  return lines
}

const marker = (id) => `/* @tokens ${id}: generated from design/tokens.json by \`npm run tokens\`; edit the JSON, not these lines */`
const END = "/* @tokens end */"

/** css with each theme's region replaced; keeps the file's line endings and
 *  indentation. `prefix` goes before the theme id in the marker (PALETTES). */
export function apply(css, tokens, { prefix = "", font = true } = {}) {
  const eol = css.includes("\r\n") ? "\r\n" : "\n"
  let out = css
  for (const { id } of tokens.color.themes) {
    const start = out.indexOf(marker(prefix + id))
    if (start < 0) throw new Error(`src/index.css has no "@tokens ${prefix + id}" marker`)
    const end = out.indexOf(END, start)
    if (end < 0) throw new Error(`src/index.css: "@tokens ${prefix + id}" region has no end marker`)
    const indent = /(^|\n)([ \t]*)$/.exec(out.slice(0, start))?.[2] ?? "    "
    const body = render(tokens, id, { font }).map((l) => indent + l).join(eol)
    out = out.slice(0, start) + marker(prefix + id) + eol + body + eol + indent + END + out.slice(end + END.length)
  }
  return out
}

/** css with every theme in PALETTES applied. */
export function applyAll(css, palettes = PALETTES) {
  let out = css
  palettes.forEach((p, i) => {
    out = apply(out, readTokens(p.file), { prefix: p.prefix, font: i === 0 })
  })
  return out
}

/** The shim the design bundle appends after index.css: every CSS variable the
 *  app reads, pointed at the artifact's token of the same meaning, so previews
 *  in the Design System artifact follow tokens.css live. Fonts are literal
 *  (the artifact's --font-sans would loop back through --app-font). */
export function renderShim(tokens) {
  const names = new Set(allTokens(tokens).map((t) => t.name))
  const lines = [`--app-font: ${tokens.type.families.sans};`]
  for (const [name, vars] of Object.entries(MAP)) {
    for (const v of vars) {
      // The app's name is a token's name, so the artifact's tokens.css
      // already declares it in the same scope. The same token: `--band:
      // var(--band)` points a variable at itself and the browser drops it
      // (the headers lost their band, 2026-10-10). Another token: `--accent:
      // var(--selection)` would turn the artifact's accent hue into the
      // app's selection for everything that reads it. Either way the line
      // stays out, and the app reads the token of that name.
      if (names.has(v)) continue
      lines.push(`--${v}: var(--${name});`)
    }
  }
  const head = "/* generated by scripts/tokens.mjs renderShim: shadcn variables -> artifact tokens */"
  return [head, ":root, .dark {", ...lines.map((l) => "  " + l), "}", ""].join("\n")
}

export function readTokens(file = TOKENS_PATH) {
  return JSON.parse(fs.readFileSync(file, "utf8"))
}

function main(argv) {
  const check = argv.includes("--check")
  const shimAt = argv.indexOf("--shim")
  if (shimAt >= 0) {
    const out = argv[shimAt + 1]
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, renderShim(readTokens()))
    console.log("wrote " + path.relative(root, out))
    return 0
  }
  for (const p of PALETTES) {
    const failures = contrastFailures(readTokens(p.file))
    if (failures.length) {
      console.error(`${path.relative(root, p.file)}: contrast below floor\n  ` + failures.join("\n  "))
      return 1
    }
  }
  const css = fs.readFileSync(CSS_PATH, "utf8")
  const next = applyAll(css)
  if (next === css) { console.log("src/index.css is up to date"); return 0 }
  if (check) { console.error("src/index.css is out of date: run `npm run tokens`"); return 1 }
  fs.writeFileSync(CSS_PATH, next)
  console.log("wrote src/index.css")
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)))
}
