// Writes site/latest.json, the tauri-plugin-updater static feed, from a
// release's .sig files.
//
// tauri-plugin-updater 2.12.0's `get_urls` tries `{os}-{arch}-{installer}`
// before falling back to `{os}-{arch}` (confirmed against the resolved crate
// in docs/planning/phases/03-auto-update/03-01-SUMMARY.md, Outcome A), so this
// feed carries one key per Windows installer: an NSIS install updates via
// NSIS, an MSI install via MSI.
//
// The urls name the `-update` copies, not the installers: byte copies of them
// that only this feed links, so their download counts are the updates copies
// accepted (scripts/snapshot.mjs reads them as "kept"). The updater doesn't
// care about the name: it picks the installer type from the bytes, and the
// signature covers the bytes, not the `file:` field in its comment.
//
//   node scripts/latest-json.mjs --notes <notes.md> [--version X.Y.Z]
//                                [--bundle-dir <dir>] [--out <file>]
//                                [--pub-date <RFC 3339 date-time>]
//
// --pub-date defaults to now (the release step passes none); one given must
// be RFC 3339 with an offset, as `toISOString` writes it
// (2026-12-07T01:04:07.911Z).
//
// Never contacts the network; a Releasing step curls the written URLs
// afterward.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { readText } from "./read-text.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

export const REPO = "bekalpaslan/promptline"

/** windows-x86_64-{installer} keys (Outcome A: this crate version supports
 *  installer-specific keys, not only the single windows-x86_64 fallback). */
export const PLATFORM_KEYS = { nsis: "windows-x86_64-nsis", msi: "windows-x86_64-msi" }

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/

// RFC 3339's date-time (section 5.6): a full date and time with an offset.
// The plugin parses `pub_date` with the time crate's Rfc3339 and fails the
// whole feed on a value it can't read, so no copy would see the release.
// Stricter than the plugin in two ways it never needs: the separator must be
// T or t (the plugin takes any one character) and a leap second is refused.
const RFC3339_RE = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-](\d{2}):(\d{2}))$/

/** Whether `value` is an RFC 3339 date-time with an offset that names a day
 *  the calendar has and a time the clock shows. */
function isRfc3339(value) {
  const m = RFC3339_RE.exec(typeof value === "string" ? value : "")
  if (!m) return false
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number)
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  const offsetOk = m[7] === undefined || (Number(m[7]) <= 23 && Number(m[8]) <= 59)
  return days !== undefined && day >= 1 && day <= days && hour <= 23 && minute <= 59 && second <= 59 && offsetOk
}

/** Installer file names for a version, matching CLAUDE.md § Releasing step 3. */
export function assetNames(version) {
  return {
    nsis: `Promptline_${version}_x64-setup.exe`,
    msi: `Promptline_${version}_x64_en-US.msi`,
  }
}

/** The byte copies of those installers the feed names. Each release uploads
 *  them beside the installers (CLAUDE.md § Releasing step 5). */
export function updateNames(version) {
  return {
    nsis: `Promptline_${version}_x64-update.exe`,
    msi: `Promptline_${version}_x64-update.msi`,
  }
}

/** Release notes with the closing `### Install` section (and everything after
 *  it) removed and the remainder trimmed; other `###` sections are kept. The
 *  last one, because the closing comes last: a section above it that shares
 *  the name must not take the rest of the notes with it. */
export function feedNotes(markdown) {
  const at = markdown.lastIndexOf("### Install")
  const cut = at < 0 ? markdown : markdown.slice(0, at)
  return cut.trim()
}

/** The version a .sig file was signed for, or null. A .sig is base64 of
 *  minisign's text; `tauri build` writes `version:X.Y.Z` into its trusted
 *  comment as a tab-separated field, the same reading the updater does. */
export function signedVersion(signature) {
  const text = Buffer.from(signature.trim(), "base64").toString("utf8")
  const comment = /^trusted comment: (.*)$/m.exec(text)
  if (!comment) return null
  const field = comment[1].split("\t").find((f) => f.startsWith("version:"))
  return field ? field.slice("version:".length).trim().replace(/^v/, "") : null
}

/** The static feed object tauri-plugin-updater reads.
 *  signatures: { nsis: string, msi?: string } — file contents, one platform
 *  key per signature given. baseUrl default is the versioned GitHub release
 *  asset URL (never `latest/download`, per the winget decision). Refuses a
 *  signature that doesn't name `version`: `requireSignedVersion` makes every
 *  copy from 0.2.28 fail at Install on one, so it must never reach the feed.
 *  Refuses a pubDate that isn't an RFC 3339 date-time with an offset: every
 *  copy's check would fail to read the feed. */
export function buildFeed({ version, notes, pubDate, signatures, baseUrl }) {
  if (!VERSION_RE.test(version || "")) throw new Error(`latest-json: not a version (X.Y.Z or X.Y.Z-pre): ${version}`)
  if (!isRfc3339(pubDate)) {
    throw new Error(
      `latest-json: the pub date must be an RFC 3339 date-time with an offset, like 2026-12-07T01:04:07.911Z, not ${pubDate}`,
    )
  }
  if (!signatures || !signatures.nsis || !signatures.nsis.trim()) {
    throw new Error("latest-json: signatures.nsis is required and cannot be empty")
  }
  const names = updateNames(version)
  const base = baseUrl ?? `https://github.com/${REPO}/releases/download/v${version}/`
  const platforms = {}
  for (const kind of ["nsis", "msi"]) {
    const sig = signatures[kind]
    if (sig == null) continue
    if (!sig.trim()) throw new Error(`latest-json: signatures.${kind} cannot be empty`)
    const signed = signedVersion(sig)
    if (signed !== version) {
      throw new Error(
        `latest-json: the ${kind} signature names ${signed ? `version ${signed}` : "no version"}, not ${version}. Rebuild, or re-sign with --app-version ${version}`,
      )
    }
    platforms[PLATFORM_KEYS[kind]] = { signature: sig.trim(), url: base + names[kind] }
  }
  return { version, notes, pub_date: pubDate, platforms }
}

function usageError(message) {
  console.error(`latest-json: ${message}`)
  return 1
}

function readSig(bundleDir, dir, name) {
  const file = path.join(bundleDir, dir, `${name}.sig`)
  if (!fs.existsSync(file)) return { missing: file }
  return { content: fs.readFileSync(file, "utf8") }
}

const FLAGS = ["--notes", "--version", "--bundle-dir", "--out", "--pub-date"]

function main(argv) {
  // Each flag takes the word after it. One with nothing after it, or with
  // another flag where its value belongs (`--pub-date --out x`), is refused
  // rather than read as that word
  const flags = {}
  for (const name of FLAGS) {
    const i = argv.indexOf(name)
    if (i < 0) continue
    const value = argv[i + 1]
    if (value === undefined || value.startsWith("--")) return usageError(`${name} needs a value`)
    flags[name] = value
  }
  const notesFile = flags["--notes"]
  if (!notesFile) return usageError("--notes <file> is required")

  let version = flags["--version"]
  if (!version) {
    const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"))
    version = conf.version
  }
  const bundleDir = flags["--bundle-dir"] ?? path.join(root, "src-tauri", "target", "release", "bundle")
  const out = flags["--out"] ?? path.join(root, "site", "latest.json")
  const pubDate = flags["--pub-date"] ?? new Date().toISOString()

  // readText: the same notes file the post step takes, and PowerShell 5.1's
  // `>` writes it as UTF-16
  const notes = feedNotes(readText(notesFile))
  const names = assetNames(version)

  const nsisSig = readSig(bundleDir, "nsis", names.nsis)
  if (nsisSig.missing) {
    return usageError(`missing ${nsisSig.missing} — build with TAURI_SIGNING_PRIVATE_KEY set (CLAUDE.md, Releasing step 3)`)
  }
  const msiSig = readSig(bundleDir, "msi", names.msi)
  if (msiSig.missing) {
    return usageError(`missing ${msiSig.missing} — build with TAURI_SIGNING_PRIVATE_KEY set (CLAUDE.md, Releasing step 3)`)
  }

  let feed
  try {
    feed = buildFeed({
      version,
      notes,
      pubDate,
      signatures: { nsis: nsisSig.content, msi: msiSig.content },
    })
  } catch (e) {
    console.error(e.message)
    return 1
  }

  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(feed, null, 2) + "\n")
  console.log(`wrote ${out} for ${version}: ${Object.keys(feed.platforms).join(", ")}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)))
}
