// PostToolUse on Edit|Write: when an edit touches a file the two seam tests
// read, run them (under a second) and hand a failure back to Claude.
// tests/mock.test.js: every invoke("…") in src/ is registered in Rust's
// generate_handler! and handled in src/lib/dev-mock.ts, and every registered
// command has a caller. tests/interface.test.js: ui/core.js's exports equal
// PromptlineCore in src/lib/core.ts. CLAUDE.md → Checks.
const { spawnSync } = require("child_process")
const path = require("path")

let raw = ""
process.stdin.on("data", (c) => (raw += c))
process.stdin.on("end", () => {
  let input
  try { input = JSON.parse(raw) } catch { process.exit(0) }
  const file = input?.tool_input?.file_path
  if (!file) process.exit(0)
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
  const rel = path.relative(root, file).split(path.sep).join("/")
  const watched =
    /^src\/.*\.(ts|tsx)$/.test(rel) ||
    rel === "ui/core.js" ||
    rel === "src-tauri/src/lib.rs"
  if (!watched) process.exit(0)
  const r = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=dot", "tests/mock.test.js", "tests/interface.test.js"],
    { cwd: root, encoding: "utf8", timeout: 20000 },
  )
  if (r.status === 0) process.exit(0)
  const out = `${r.stdout || ""}${r.stderr || ""}`.trim().split("\n").slice(-60).join("\n")
  process.stderr.write(
    `Seam tests failed after editing ${rel} (tests/mock.test.js, tests/interface.test.js). ` +
      `A new command needs all three places: invoke in src/, generate_handler! in lib.rs, ` +
      `a handler in src/lib/dev-mock.ts; a new core function needs its PromptlineCore member.\n\n${out}\n`,
  )
  process.exit(2)
})
