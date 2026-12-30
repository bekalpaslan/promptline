// Whether an npm package can reach the app, from `npm explain <name> --json`:
// "yes" unless every chain up to the root goes through shadcn (its CLI tree)
// or ends in a devDependency (eslint, Playwright, the build tools). A
// devDependency can still be bundled if something in src/ imports it, so
// "build-time" is where to start, and equal dist/ file names before and
// after the fix are the proof (SKILL.md, section 3).
module.exports = function ships(explained) {
  if (!explained.length) return "no"
  const chains = []
  const walk = (n, names, edge) => {
    const here = [...names, n.name || "(root)"]
    const deps = n.dependents || []
    // Where packages depend on each other npm cuts the circle by listing one
    // a second time with no dependents: its real chains are already walked
    if (!deps.length && names.includes(n.name)) return
    if (!deps.length) chains.push({ names: here, edge })
    for (const d of deps) walk(d.from, here, d.type)
  }
  for (const e of explained) walk(e, [])
  return chains.length && chains.every((c) => c.names.includes("shadcn") || c.edge === "dev") ? "build-time" : "yes"
}
