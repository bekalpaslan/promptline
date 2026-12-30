// Move packages in package-lock.json and touch nothing else. `npm update` on
// Windows also strips the Linux binaries' `libc` fields and drops
// `@emnapi/*` entries, so a security fix came with a diff nobody could read.
//
//   node .claude/skills/dependabot/scripts/patch-lock.cjs semver@6.3.2 minimatch@11.0.25          dry run
//   node .claude/skills/dependabot/scripts/patch-lock.cjs semver@6.3.2 minimatch@11.0.25 --write
//
// Reads the package-lock.json in the current folder. Every entry of the
// package on the same major and below the version moves. When the new version
// asks for more than the lock has of a dependency, that one moves too, to the
// lowest version that will do; a dependency nothing asks for any more goes. A
// dependency the lock doesn't have at all stops the script: placing it is
// npm's job. Afterwards: `npm ci`, `npm audit`.
const { execSync } = require("child_process")
const fs = require("fs")
const path = require("path")

const args = process.argv.slice(2)
const write = args.includes("--write")
const wants = args.filter((a) => !a.startsWith("--"))
if (!wants.length || args.includes("--help")) {
  console.log("usage: patch-lock.cjs <name>@<version>... [--write]   (dry run without --write)")
  process.exit(args.includes("--help") ? 0 : 2)
}
const stop = (m) => { console.error(m); process.exit(1) }

const file = path.resolve("package-lock.json")
const semver = require("semver")
const raw = fs.readFileSync(file, "utf8")
const lock = JSON.parse(raw)
const entries = lock.packages

// The lowest published version a spec matches, with what the lock records
function view(spec) {
  // npm is a .cmd on Windows and needs a shell, so the spec is checked first
  if (!/^@?[\w./-]+@[\w.^~<>=| *-]+$/.test(spec)) stop(`not a package spec: ${spec}`)
  const fields = ["version", "dependencies", "engines", "license", "dist.integrity", "dist.tarball"]
  const out = JSON.parse(execSync(`npm view "${spec}" ${fields.join(" ")} --json`, { encoding: "utf8" }))
  return [].concat(out).sort((a, b) => semver.compare(a.version, b.version))[0]
}
const nameOf = (key) => key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length)
// Node's own lookup: the nearest node_modules on the way up to the root
function find(from, dep) {
  for (let at = from; ;) {
    const key = `${at ? `${at}/` : ""}node_modules/${dep}`
    if (entries[key]) return key
    if (!at) return null
    at = at.slice(0, Math.max(0, at.lastIndexOf("/node_modules/")))
  }
}
const asked = (dep) =>
  Object.values(entries).some((e) => ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].some((k) => e[k]?.[dep]))

function move(key, v) {
  const e = entries[key]
  console.log(`${key}  ${e.version} -> ${v.version}`)
  if (e.license !== v.license) console.log(`  look: the license was ${e.license}, is ${v.license}`)
  const before = Object.keys(e.dependencies || {})
  const after = v.dependencies || {}
  Object.assign(e, { version: v.version, resolved: v["dist.tarball"], integrity: v["dist.integrity"] })
  if (e.license) e.license = v.license
  if (e.engines && v.engines) e.engines = v.engines
  const names = Object.keys(after).sort()
  if (names.length) e.dependencies = Object.fromEntries(names.map((d) => [d, after[d]]))
  else delete e.dependencies
  for (const d of names) {
    const at = find(key, d)
    if (!at) stop(`  ${d}@${after[d]} is not in the lock: let npm place it`)
    if (!semver.satisfies(entries[at].version, after[d])) move(at, view(`${d}@${after[d]}`))
  }
  before.filter((d) => !after[d]).forEach(drop)
}
function drop(dep) {
  if (asked(dep)) return
  for (const key of Object.keys(entries).filter((k) => k && nameOf(k) === dep)) {
    console.log(`${key}  ${entries[key].version} removed: nothing asks for it`)
    const deps = Object.keys(entries[key].dependencies || {})
    delete entries[key]
    deps.forEach(drop)
  }
}

for (const want of wants) {
  const i = want.lastIndexOf("@")
  const name = want.slice(0, i)
  const version = want.slice(i + 1)
  if (i < 1 || !semver.valid(version)) stop(`give an exact version: ${want}`)
  const behind = (e) => semver.major(e.version) === semver.major(version) && semver.lt(e.version, version)
  const keys = Object.keys(entries).filter((k) => k && nameOf(k) === name && behind(entries[k]))
  if (!keys.length) { console.log(`${want}: the lock has nothing on that major below it`); continue }
  const v = view(want)
  for (const k of keys) move(k, v)
}
if (write) {
  const s = JSON.stringify(lock, null, 2) + "\n"
  fs.writeFileSync(file, raw.includes("\r\n") ? s.replace(/\n/g, "\r\n") : s)
  console.log("written; now npm ci and npm audit")
} else console.log("dry run; --write applies it")
