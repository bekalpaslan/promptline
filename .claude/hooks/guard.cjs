// PreToolUse on Edit|Write|MultiEdit|Bash: refuse two moves CLAUDE.md warns
// against, with the rule in the refusal.
//   - Editing site/latest.json by hand: the updater feed every installed copy
//     reads; only `node scripts/latest-json.mjs` writes it (Releasing step 6).
//   - `npm update` without --package-lock-only: on Windows its reify can die
//     with EPERM, and its lock rewrite drops the nested @emnapi/* entries and
//     strips the Linux binaries' libc fields (CLAUDE.md → Housekeeping; the
//     dependabot skill, section 3, hand-patches an alert's lock entry).
const path = require("path")

let raw = ""
process.stdin.on("data", (c) => (raw += c))
process.stdin.on("end", () => {
  let input
  try { input = JSON.parse(raw) } catch { process.exit(0) }
  const tool = input?.tool_name
  const ti = input?.tool_input || {}
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()

  if (tool === "Bash") {
    const cmd = String(ti.command || "")
    if (/\bnpm(\.cmd)?\s+(update|up|upgrade)\b/.test(cmd) && !/--package-lock-only\b/.test(cmd)) {
      refuse(
        "`npm update` without --package-lock-only is refused here. On Windows it can die in reify " +
          "with EPERM and its lock rewrite drops @emnapi/* entries and strips libc fields. Use " +
          "`npm update <pkg> --package-lock-only` then `npm ci` (CLAUDE.md → Housekeeping), or for an " +
          "alert hand-patch the lock entry (dependabot skill, section 3).",
      )
    }
    process.exit(0)
  }

  const file = ti.file_path
  if (!file) process.exit(0)
  const rel = path.relative(root, file).split(path.sep).join("/")
  if (rel === "site/latest.json") {
    refuse(
      "site/latest.json is the updater feed every installed copy reads; never edit it by hand. " +
        "`node scripts/latest-json.mjs --notes <notes>` writes it after the release exists " +
        "(CLAUDE.md → Releasing, step 6).",
    )
  }
  process.exit(0)
})

function refuse(reason) {
  process.stderr.write(reason + "\n")
  process.exit(2)
}
