// UI preferences — persisted in config.json by the manager (save_prefs) and
// mirrored to localStorage so the popup can apply them without a round-trip.
// The mode is "system", "light" or "dark" (C.resolveTheme; legacy
// "sand"/"sundown" were both dark and stay dark); config.json and
// localStorage still call it `theme`, from before there was a second axis.
// The palette, "instrument", "indigo", "clay", "graphite" or "plum" (C.resolvePalette), is what Settings
// calls Theme.
import { C } from "./core"
// The two themes, in Settings order. Each has a light and a dark side;
// index.css keys the second on `data-theme` (BEHAVIOR.md → Theming).
export const PALETTES = [
  { id: "instrument", label: "Instrument (default)" },
  { id: "indigo", label: "Indigo" },
  { id: "clay", label: "Clay" },
  { id: "graphite", label: "Graphite" },
  { id: "plum", label: "Plum" },
] as const
// UI font choices: the platform UI face is the default (a tool, not a
// website); Outfit, Inter and the seven the user picked on 2026-11-30 ship
// with the app (`@fontsource-variable`, imported in index.css), the rest
// are stock Windows fonts. Applied via --app-font, which --font-sans (and
// every font-sans/font-heading utility) resolves to at runtime.
export const FONTS = [
  { id: "system", label: "System — Segoe UI (default)", stack: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif" },
  { id: "outfit", label: "Outfit", stack: "'Outfit Variable', sans-serif" },
  { id: "inter", label: "Inter", stack: "'Inter Variable', sans-serif" },
  { id: "dm-sans", label: "DM Sans", stack: "'DM Sans Variable', sans-serif" },
  { id: "noto-sans", label: "Noto Sans", stack: "'Noto Sans Variable', sans-serif" },
  { id: "onest", label: "Onest", stack: "'Onest Variable', sans-serif" },
  { id: "red-hat-text", label: "Red Hat Text", stack: "'Red Hat Text Variable', sans-serif" },
  { id: "sora", label: "Sora", stack: "'Sora Variable', sans-serif" },
  { id: "urbanist", label: "Urbanist", stack: "'Urbanist Variable', sans-serif" },
  { id: "work-sans", label: "Work Sans", stack: "'Work Sans Variable', sans-serif" },
  { id: "serif", label: "Serif — Georgia", stack: "Georgia, 'Times New Roman', serif" },
  { id: "mono", label: "Monospace — Cascadia", stack: "'Cascadia Mono', Consolas, monospace" },
] as const

export function fontStack(id: string): string {
  return FONTS.find((f) => f.id === id)?.stack ?? FONTS[0].stack
}

// Code font choices: what --font-mono (kbd keys, placeholder tokens, the
// clipboard strip, previews) resolves to, through --app-mono. The default
// is the stack the app always had: Cascadia where Windows Terminal put it,
// then Consolas; the other two ship with the app.
export const CODE_FONTS = [
  { id: "cascadia", label: "Cascadia (default)", stack: "'Cascadia Code', 'JetBrains Mono', Consolas, ui-monospace, monospace" },
  { id: "jetbrains-mono", label: "JetBrains Mono", stack: "'JetBrains Mono Variable', Consolas, monospace" },
  { id: "source-code-pro", label: "Source Code Pro", stack: "'Source Code Pro Variable', Consolas, monospace" },
] as const

export function codeFontStack(id: string): string {
  return CODE_FONTS.find((f) => f.id === id)?.stack ?? CODE_FONTS[0].stack
}

// "system" follows the OS: apply now, and again whenever Windows switches
// (one listener per window, attached on first use)
const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)")
let watchingSystem = false

export function applyPrefs() {
  const theme = localStorage.getItem("theme")
  document.documentElement.classList.toggle("dark", C.resolveTheme(theme, systemDark().matches) === "dark")
  document.documentElement.dataset.theme = C.resolvePalette(localStorage.getItem("palette"))
  if (!watchingSystem) {
    watchingSystem = true
    systemDark().addEventListener("change", (e) => {
      if (localStorage.getItem("theme") === "system") document.documentElement.classList.toggle("dark", e.matches)
    })
  }
  const scale = parseInt(localStorage.getItem("scale") ?? "", 10) || 100
  document.documentElement.style.fontSize = `${(16 * scale) / 100}px`
  const font = localStorage.getItem("font") || "system"
  document.documentElement.style.setProperty("--app-font", fontStack(font))
  document.documentElement.style.setProperty("--app-mono", codeFontStack(localStorage.getItem("codeFont") || "cascadia"))
}

export function isCompact(): boolean {
  return (localStorage.getItem("density") || "comfortable") === "compact"
}
