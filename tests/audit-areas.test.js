const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '.claude', 'skills', 'audit', 'scripts', 'areas.mjs');
const load = () => import(pathToFileURL(SCRIPT).href);

// The audit skill promises that every file in scope is read by the auditor
// who owns it, so the map must put each file in exactly one place and must
// say so when a file lands nowhere.

test('a file a specific area names goes there, not to the catch-all after it', async () => {
  const { classify } = await load();
  const { byArea } = classify(['src/manager/UpdateOffer.tsx', 'src/manager/Editor.tsx', 'src/manager/Sidebar.tsx']);
  assert.deepEqual(byArea.updater, ['src/manager/UpdateOffer.tsx']);
  assert.deepEqual(byArea['manager-panes'], ['src/manager/Editor.tsx']);
  assert.deepEqual(byArea['manager-tree'], ['src/manager/Sidebar.tsx']);
});

test('an excluded file is excluded even inside an area, and says why', async () => {
  const { classify } = await load();
  const { byArea, skipped } = classify(['src/popup/NOTES.md', 'src-tauri/Cargo.lock']);
  assert.deepEqual(byArea.popup, []);
  assert.deepEqual(skipped.map((s) => s.path), ['src/popup/NOTES.md', 'src-tauri/Cargo.lock']);
  for (const s of skipped) assert.ok(s.why.length > 0);
});

test('a single star stays in its folder: src/* takes src/main.tsx, not a new subfolder', async () => {
  const { classify } = await load();
  const { byArea, unassigned } = classify(['src/main.tsx', 'src/newfolder/thing.tsx']);
  assert.deepEqual(byArea['shared-ui'], ['src/main.tsx']);
  assert.deepEqual(unassigned, ['src/newfolder/thing.tsx']);
});

test('a file in no area and not excluded is reported as unassigned, never dropped', async () => {
  const { classify } = await load();
  const { byArea, skipped, unassigned } = classify(['vitest.config.ts']);
  assert.deepEqual(unassigned, ['vitest.config.ts']);
  assert.equal(skipped.length, 0);
  assert.equal(Object.values(byArea).flat().length, 0);
});

test('--area prints one area\'s files, and an unknown area exits 2 naming the real ones', () => {
  const ok = spawnSync(process.execPath, [SCRIPT, '--area', 'updater'], { encoding: 'utf8' });
  assert.match(ok.stdout, /^src-tauri\/src\/update\.rs$/m);
  const bad = spawnSync(process.execPath, [SCRIPT, '--area', 'nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /areas: updater, rust-store/);
});
