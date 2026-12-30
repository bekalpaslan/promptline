// The Herdr panel (integrations/herdr/): a folder people copy into another
// app, so it carries its own core and reads Promptline's files from outside.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const MOD = path.join(ROOT, 'integrations', 'herdr', 'mods', 'promptline');
const lib = () => import(pathToFileURL(path.join(MOD, 'library.js')).href);

test("the panel's core is ui/core.js as it stands", () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'herdr-mod.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('every core function the panel calls exists', () => {
  const core = require('../ui/core.js');
  const main = fs.readFileSync(path.join(MOD, 'main.js'), 'utf8');
  const called = new Set([...main.matchAll(/\bcore\.(\w+)\b(?!["'])/g)].map((m) => m[1]).filter((n) => n !== 'js'));
  assert.ok(called.size > 5);
  for (const name of called) assert.equal(typeof core[name], 'function', `core.${name}`);
});

test("the panel's names for the data folder and the default pack are the app's", () => {
  const main = fs.readFileSync(path.join(MOD, 'main.js'), 'utf8');
  const { identifier } = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const pack = /DEFAULT_PACK = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'src', 'lib', 'library.ts'), 'utf8'))[1];
  assert.ok(main.includes(`FOLDER = "${identifier}"`));
  assert.ok(main.includes(`DEFAULT_PACK = "${pack}"`));
});

test('every key the panel ships runs a command it has, and the README names it', () => {
  const dir = path.join(ROOT, 'integrations', 'herdr');
  const keys = JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'));
  const mod = JSON.parse(fs.readFileSync(path.join(MOD, 'mod.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8').toLowerCase();
  const commands = mod.palette.map((p) => p.command);
  for (const [key, command] of Object.entries(keys.global)) {
    assert.ok(commands.includes(command), command);
    assert.ok(readme.includes(key.replaceAll('-', '+')), key);
  }
});

test('the panel never writes a file', () => {
  for (const file of ['main.js', 'library.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(MOD, file), 'utf8'), /writeTextFile|fs\/promises|fetch\(/, file);
  }
});

test('a library the panel knows is read, with or without a byte order mark', async () => {
  const { parseLibrary } = await lib();
  const text = JSON.stringify([{ id: 'a', title: 'Go ahead', text: 'Go ahead.' }]);
  assert.equal(parseLibrary(text)[0].title, 'Go ahead');
  assert.equal(parseLibrary(`\uFEFF${text}`).length, 1);
  assert.deepEqual(parseLibrary('[]'), []);
});

test('a library in another shape is refused with words, not half shown', async () => {
  const { parseLibrary } = await lib();
  assert.throws(() => parseLibrary('{"version":2,"snippets":[]}'), /format this panel doesn't know/);
  assert.throws(() => parseLibrary('[{"id":"a","name":"Go ahead"}]'), /format this panel doesn't know/);
  assert.throws(() => parseLibrary('[{"id":'), /can't be read/);
});

test('an unreadable config costs the pack order, not the panel', async () => {
  const { packNames } = await lib();
  assert.deepEqual(packNames('{"packs":[{"name":"B"},{"name":"A"}]}'), ['B', 'A']);
  assert.deepEqual(packNames('{}'), []);
  assert.deepEqual(packNames('{"packs":'), []);
});

test("Enter's line break is taken back out, a typed or pasted one is not", async () => {
  const { withoutEnter } = await lib();
  assert.equal(withoutEnter('goal', 'goal\n'), 'goal');
  assert.equal(withoutEnter('go😀al', 'go😀\nal'), 'go😀al');
  assert.equal(withoutEnter('a\n', 'a\n\n'), 'a\n');
  assert.equal(withoutEnter('', '\n'), '');
  assert.equal(withoutEnter('goa', 'goal'), null);
  assert.equal(withoutEnter('goal', 'goal'), null);
  assert.equal(withoutEnter('', 'a\nb'), null);
});

test('the panel finds its own block and what it sits in', async () => {
  const { findBlock } = await lib();
  const block = { id: 'b1', type: 'block', content: { mod: 'promptline' } };
  assert.equal(findBlock({ type: 'row', children: [{ type: 'block' }, block] }, 'promptline').parent, 'row');
  assert.equal(findBlock({ type: 'row', children: [{ type: 'stack', children: [block] }] }, 'promptline').parent, 'stack');
  assert.equal(findBlock({ type: 'row', children: [] }, 'promptline'), null);
});

test("the hover card keeps a prompt's lines and indent, and marks its fields", async () => {
  const { cardLines } = await lib();
  const core = require('../ui/core.js');
  const { lines, cut } = cardLines(core.tokenize('Fix {goal} now:\n\n  {clipboard}'), 12, 700);
  assert.equal(cut, false);
  assert.deepEqual(lines, [
    [{ type: 'text', text: 'Fix ' }, { type: 'field', text: '{goal}' }, { type: 'text', text: ' ' }, { type: 'text', text: 'now:' }],
    [],
    [{ type: 'text', text: '  ' }, { type: 'builtin', text: '{clipboard}' }],
  ]);
});

test('the hover card cuts a long prompt by lines and by characters, and says so', async () => {
  const { cardLines } = await lib();
  const text = (value) => [{ type: 'text', value }];
  assert.deepEqual(cardLines(text('a\nb\nc'), 2, 700), { lines: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]], cut: true });
  assert.equal(cardLines(text('a\nb'), 2, 700).cut, false);
  assert.deepEqual(cardLines(text('one two three'), 12, 10), { lines: [[{ type: 'text', text: 'one ' }, { type: 'text', text: 'two ' }]], cut: true });
  assert.deepEqual(cardLines(text('x'.repeat(50)), 12, 10), { lines: [[{ type: 'text', text: 'x'.repeat(10) }]], cut: true });
});
