#!/usr/bin/env node
// The audit's areas: which tracked file each auditor reads, and which files
// no auditor reads and why. The mapping lives here, not in SKILL.md, so it
// can be checked: a tracked file that is in no area and not excluded fails
// the run (exit 1), which is how a new file or folder gets noticed.
//
//   node areas.mjs                  every area, its files and line counts
//   node areas.mjs --since v0.2.33  only files changed since that ref, with +/- lines
//   node areas.mjs --area popup     one area's files, one per line (for a brief)
//   node areas.mjs --json           the same data as JSON (combines with the above)
//
// Run from anywhere inside the checkout; paths are repo-relative.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// First match wins, so a specific pattern goes before the catch-all that
// would also take it (UpdateOffer.tsx before src/manager/**).
export const AREAS = [
  {
    id: "updater",
    title: "The updater: the one network call, its feed and its signature",
    files: [
      "src-tauri/src/update.rs",
      "src/lib/update.ts",
      "src/manager/UpdateOffer.tsx",
      "scripts/latest-json.mjs",
      "scripts/update-trial.mjs",
      "site/latest.json",
      "tests/latest-json.test.js",
      ".claude/skills/release/scripts/verify-updater-sig.cjs",
    ],
  },
  {
    id: "rust-store",
    title: "Rust storage: files, atomic writes, packs, migrations, the commands",
    files: [
      "src-tauri/src/store.rs",
      "src-tauri/src/packs.rs",
      "src-tauri/src/migrations.rs",
      "src-tauri/src/commands.rs",
      "packs/*.json",
    ],
  },
  {
    id: "rust-shell",
    title: "Rust shell: run(), tray, hotkey, popup window, paste pipeline, Win32",
    files: [
      "src-tauri/src/lib.rs",
      "src-tauri/src/main.rs",
      "src-tauri/src/paste.rs",
      "src-tauri/src/platform.rs",
      "src-tauri/build.rs",
      "src-tauri/Cargo.toml",
      "src-tauri/tauri.conf.json",
      "src-tauri/tauri.unsigned.conf.json",
      "src-tauri/capabilities/**",
    ],
  },
  {
    id: "manager-panes",
    title: "Manager panes: editor, library view, settings, generate, import",
    files: [
      "src/manager/Editor.tsx",
      "src/manager/Overview.tsx",
      "src/manager/Settings.tsx",
      "src/manager/settings-bits.tsx",
      "src/manager/GenerateDialog.tsx",
      "src/manager/generate-instructions.ts",
      "src/manager/ImportCuration.tsx",
      "src/manager/ParamsPanel.tsx",
      "src/manager/PacksCard.tsx",
      "src/manager/HotkeyRecorder.tsx",
      "src/manager/export.ts",
    ],
  },
  {
    id: "manager-tree",
    title: "Manager shell: App, state and persist, sidebar tree, menus, undo",
    files: ["src/manager/**", "index.html"],
  },
  {
    id: "popup",
    title: "Popup: list, search, keyboard, fill-in form, pick and paste requests",
    files: ["src/popup/**", "popup.html"],
  },
  {
    id: "shared-ui",
    title: "Shared front end: ui/core.js, src/lib, components, styles, tokens",
    files: [
      "ui/**",
      "integrations/**",
      "src/lib/**",
      "src/components/**",
      "src/*",
      "design/**",
      "scripts/tokens.mjs",
      "scripts/design-*.mjs",
      "vite.config.ts",
      "components.json",
      "tsconfig*.json",
    ],
  },
  {
    id: "site",
    title: "Website: pages, privacy promise, generated pack pages, asset script",
    files: ["site/**", "scripts/site-*.mjs"],
  },
  {
    id: "tooling",
    title: "Tests, CI, hooks and scripts: can each check fail when it should?",
    files: [
      "tests/**",
      "e2e/**",
      ".github/**",
      ".claude/hooks/**",
      ".claude/settings.json",
      ".claude/skills/*/scripts/**",
      ".claude/skills/*/assets/**",
      "scripts/**",
      "playwright*.ts",
      "eslint.config.mjs",
      "package.json",
      ".nvmrc",
      ".gitignore",
      ".mailmap",
    ],
  },
];

// Checked before the areas. Each says where its files are looked at instead.
export const EXCLUDED = [
  { files: ["**/*.md"], why: "prose: /doc-audit checks it against the code" },
  { files: ["docs/**"], why: "trackers, the map and media: /doc-audit and /refresh-map" },
  { files: ["package-lock.json", "src-tauri/Cargo.lock"], why: "lock files: /dependabot" },
  { files: ["src-tauri/icons/**"], why: "binary icons" },
  { files: ["LICENSE"], why: "licence text" },
];

const globToRegex = (glob) =>
  new RegExp(
    "^" +
      glob
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*\/?/g, "\u0000")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]")
        .replace(/\u0000/g, ".*") +
      "$",
  );

const compile = (list) => list.map((e) => ({ ...e, re: e.files.map(globToRegex) }));

export function classify(paths) {
  const areas = compile(AREAS);
  const excluded = compile(EXCLUDED);
  const byArea = Object.fromEntries(AREAS.map((a) => [a.id, []]));
  const skipped = [];
  const unassigned = [];
  for (const p of paths) {
    const ex = excluded.find((e) => e.re.some((r) => r.test(p)));
    if (ex) {
      skipped.push({ path: p, why: ex.why });
      continue;
    }
    const area = areas.find((a) => a.re.some((r) => r.test(p)));
    if (area) byArea[area.id].push(p);
    else unassigned.push(p);
  }
  return { byArea, skipped, unassigned };
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

function lines(root, p) {
  try {
    const text = readFileSync(join(root, p), "utf8");
    if (text.includes("\u0000")) return 0; // binary
    return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

function main(argv) {
  const opt = { json: false, since: null, area: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") opt.json = true;
    else if (argv[i] === "--since") opt.since = argv[++i];
    else if (argv[i] === "--area") opt.area = argv[++i];
    else {
      console.error(`unknown argument: ${argv[i]}`);
      return 2;
    }
  }
  const root = git(["rev-parse", "--show-toplevel"], process.cwd()).trim();
  const head = git(["rev-parse", "--short", "HEAD"], root).trim();
  const tracked = git(["ls-files", "-z"], root).split("\u0000").filter(Boolean);
  const { byArea, skipped, unassigned } = classify(tracked);

  let changed = null;
  if (opt.since) {
    changed = new Map();
    let numstat;
    try {
      numstat = git(["diff", "--numstat", "-z", "--no-renames", `${opt.since}..HEAD`], root);
    } catch {
      // Exit 1 means unmapped files to the skill, so a bad ref must not use it.
      console.error(`cannot diff against "${opt.since}": not a tag, branch or commit here`);
      return 2;
    }
    // -z numstat: "added\tremoved\tpath\0" per file
    for (const rec of numstat.split("\u0000").filter(Boolean)) {
      const [a, r, p] = rec.split("\t");
      if (p) changed.set(p, { added: Number(a) || 0, removed: Number(r) || 0 });
    }
  }

  const areas = AREAS.filter((a) => !opt.area || a.id === opt.area).map((a) => {
    let files = byArea[a.id];
    if (changed) files = files.filter((p) => changed.has(p));
    const rows = files.map((p) => ({ path: p, lines: lines(root, p), ...(changed ? changed.get(p) : {}) }));
    return {
      id: a.id,
      title: a.title,
      files: rows,
      lines: rows.reduce((n, r) => n + r.lines, 0),
      ...(changed ? { added: rows.reduce((n, r) => n + r.added, 0), removed: rows.reduce((n, r) => n + r.removed, 0) } : {}),
    };
  });

  if (opt.area && areas.length === 0) {
    console.error(`no area "${opt.area}"; areas: ${AREAS.map((a) => a.id).join(", ")}`);
    return 2;
  }

  if (opt.json) {
    console.log(JSON.stringify({ head, since: opt.since, areas, unassigned, excluded: skipped }, null, 2));
  } else if (opt.area) {
    for (const r of areas[0].files) console.log(r.path);
  } else {
    console.log(`Audit areas at ${head}${opt.since ? `, files changed since ${opt.since}` : ""}\n`);
    for (const a of areas) {
      const delta = changed ? `  +${a.added} -${a.removed}` : "";
      console.log(`${a.id.padEnd(14)} ${String(a.files.length).padStart(3)} files ${String(a.lines).padStart(6)} lines${delta}  ${a.title}`);
      for (const r of a.files) {
        const d = changed ? `  +${r.added} -${r.removed}` : "";
        console.log(`    ${r.path} (${r.lines})${d}`);
      }
    }
    const total = areas.reduce((n, a) => n + a.lines, 0);
    console.log(`\n${areas.reduce((n, a) => n + a.files.length, 0)} files, ${total} lines in areas; ${skipped.length} tracked files excluded (see EXCLUDED).`);
  }

  if (unassigned.length) {
    console.error(`\n${unassigned.length} tracked file(s) in no area and not excluded; add each to AREAS or EXCLUDED in this script:`);
    for (const p of unassigned) console.error(`    ${p}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
