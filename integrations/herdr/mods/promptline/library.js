// The mod's own rules that need no window, kept apart so Promptline's test
// suite can run them (tests/herdr-mod.test.js).

const parse = (text) => JSON.parse(text.replace(/^\uFEFF/, ""));

/** Promptline's snippets.json as a list, or a throw that says what is wrong with it. */
export function parseLibrary(text) {
  let list;
  try { list = parse(text); } catch { throw new Error("Promptline's library file can't be read."); }
  const known = Array.isArray(list) && list.every((s) => s && ["id", "title", "text"].every((k) => typeof s[k] === "string"));
  if (!known) throw new Error("This Promptline version keeps its library in a format this panel doesn't know. Look for a newer version of the panel.");
  return list;
}

/** The packs in the user's order. Only an order: with none, packs sort by name. */
export function packNames(text) {
  try { return (parse(text).packs ?? []).map((p) => p.name).filter((n) => typeof n === "string"); } catch { return []; }
}

/**
 * A text area takes Enter as a new line before it reports it as a submit.
 * The text without that line break when it is all that changed, else null.
 */
export function withoutEnter(before, after) {
  let i = 0;
  while (i < before.length && before[i] === after[i]) i++;
  return after === `${before.slice(0, i)}\n${before.slice(i)}` ? before : null;
}

/** The layout node showing `mod`, with the type of the node it sits in. */
export function findBlock(node, mod, parent = null) {
  if (!node) return null;
  if (node.content?.mod === mod) return { node, parent };
  for (const child of node.children ?? []) {
    const hit = findBlock(child, mod, node.type);
    if (hit) return hit;
  }
  return null;
}
