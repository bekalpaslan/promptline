// PostToolUse on Bash: any cargo run rewrites src-tauri/Cargo.toml with LF
// endings, which shows as a modification and blocks `git merge` (CLAUDE.md →
// Housekeeping). After a command that ran cargo, restore the file when its
// only difference from the index is line endings; a real edit (cargo add,
// a version bump) differs in content and is left alone.
const { spawnSync } = require("child_process")

let raw = ""
process.stdin.on("data", (c) => (raw += c))
process.stdin.on("end", () => {
  let input
  try { input = JSON.parse(raw) } catch { process.exit(0) }
  const cmd = String(input?.tool_input?.command || "")
  if (!/\bcargo\b|\bnpm (run )?(test:rust|build)\b|\btauri\b/.test(cmd)) process.exit(0)
  const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
  const file = "src-tauri/Cargo.toml"
  const git = (...args) => spawnSync("git", args, { cwd, encoding: "utf8" })
  const status = git("status", "--porcelain", "--", file)
  if (status.status !== 0 || !status.stdout.trim().startsWith("M")) process.exit(0)
  const same = git("diff", "--quiet", "--ignore-cr-at-eol", "--", file)
  if (same.status !== 0) process.exit(0)
  const back = git("checkout", "--", file)
  if (back.status === 0) {
    process.stdout.write(`Restored ${file}: cargo had changed only its line endings.\n`)
  }
  process.exit(0)
})
