const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Every page under site/ is findable and carries the head its siblings do
// (CLAUDE.md: a new page is a <url> in the sitemap plus canonical, Open
// Graph and Twitter tags, the /site.css link, the <noscript> style and
// inline JSON-LD). Added 2026-12-06 with the search pages: /claude-code/,
// the /vs/ comparisons and the /packs/ pages scripts/site-packs.mjs writes.

const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const ORIGIN = 'https://promptline.cc';
const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function pages(dir = SITE) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === SITE && (entry.name === 'shots' || entry.name === 'clip')) continue;
      found.push(...pages(full));
    } else if (entry.name === 'index.html') {
      found.push(full);
    }
  }
  return found;
}

const urlOf = (file) => {
  const rel = path.relative(SITE, path.dirname(file)).split(path.sep).join('/');
  return `${ORIGIN}/${rel ? `${rel}/` : ''}`;
};

const meta = (html, attr, name) => {
  const m = new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html);
  return m && m[1];
};

test('the sitemap lists every page under site/, and nothing else', () => {
  const sitemap = read(path.join(SITE, 'sitemap.xml'));
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
  const onDisk = pages().map(urlOf).sort();
  assert.deepEqual(listed, onDisk);
});

test('every page carries its canonical, og:url, titles, description, the shared stylesheet, the noscript style and JSON-LD', () => {
  for (const file of pages()) {
    const html = read(file);
    const url = urlOf(file);
    const where = path.relative(SITE, file);
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `${where}: canonical is not ${url}`);
    assert.equal(meta(html, 'property', 'og:url'), url, `${where}: og:url`);
    const title = /<title>([^<]+)<\/title>/.exec(html);
    assert.ok(title, `${where}: no <title>`);
    assert.ok(title[1].length <= 70, `${where}: the <title> is ${title[1].length} characters; Google shows about 60`);
    const description = meta(html, 'name', 'description');
    assert.ok(description && description.length >= 50 && description.length <= 200, `${where}: description missing or out of 50–200 characters`);
    for (const [attr, name] of [['property', 'og:title'], ['property', 'og:description'], ['property', 'og:image'], ['name', 'twitter:card'], ['name', 'twitter:title'], ['name', 'twitter:image']]) {
      assert.ok(meta(html, attr, name), `${where}: no ${name}`);
    }
    assert.ok(html.includes('<link rel="stylesheet" href="/site.css">'), `${where}: no /site.css`);
    assert.ok(html.includes('<noscript>'), `${where}: no <noscript> style`);
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(ld, `${where}: no JSON-LD`);
    assert.doesNotThrow(() => JSON.parse(ld[1]), `${where}: the JSON-LD doesn't parse`);
  }
});

test('every page has one h1', () => {
  for (const file of pages()) {
    const html = read(file);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, path.relative(SITE, file));
  }
});

// ---- the pack pages ----

test('site/packs/ is what scripts/site-packs.mjs writes from packs/', () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'site-packs.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('every pack file in packs/ has a page, and the index links each one', () => {
  const index = read(path.join(SITE, 'packs', 'index.html'));
  for (const name of fs.readdirSync(path.join(ROOT, 'packs')).filter((f) => f.endsWith('.json'))) {
    const slug = name.replace(/\.json$/, '');
    assert.ok(fs.existsSync(path.join(SITE, 'packs', slug, 'index.html')), `packs/${name} has no page; add it to PACKS in scripts/site-packs.mjs`);
    assert.ok(index.includes(`href="/packs/${slug}/"`), `/packs/ does not link ${slug}`);
  }
});

test('a pack page shows every prompt of its pack', () => {
  for (const name of fs.readdirSync(path.join(ROOT, 'packs')).filter((f) => f.endsWith('.json'))) {
    const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', name), 'utf8'));
    const html = read(path.join(SITE, 'packs', name.replace(/\.json$/, ''), 'index.html'));
    const shown = (html.match(/<pre class="prompt-text">/g) || []).length;
    assert.equal(shown, pack.prompts.length, name);
  }
});

// ---- the comparisons ----

test('each comparison says when it was checked and links the docs it was checked against', () => {
  const dir = path.join(SITE, 'vs');
  const slugs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(slugs.length >= 3);
  for (const slug of slugs) {
    const html = read(path.join(dir, slug, 'index.html'));
    const checked = /<p class="checked">Checked against ([\s\S]*?) on \d{1,2} \w+ \d{4}\./.exec(html);
    assert.ok(checked, `${slug}: no "Checked against … on <date>" line`);
    assert.match(checked[1], /href="https:\/\//, `${slug}: the checked line links no documentation`);
    assert.ok(read(path.join(dir, 'index.html')).includes(`href="/vs/${slug}/"`), `/vs/ does not link ${slug}`);
  }
});

test('the home page links the Claude Code page, the comparisons and the two seeded packs', () => {
  const home = read(path.join(SITE, 'index.html'));
  for (const href of ['/claude-code/', '/vs/raycast/', '/vs/espanso/', '/vs/powertoys-advanced-paste/', '/packs/starter/', '/packs/claude-code/']) {
    assert.ok(home.includes(`href="${href}"`), `the home page does not link ${href}`);
  }
});
