const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SITE = path.join(__dirname, '..', 'site', 'index.html');
const read = () => fs.readFileSync(SITE, 'utf8').replace(/\r\n/g, '\n');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m),
  );
}

// What a sighted visitor reads: no <head>, scripts, styles, icons, comments or attributes (alt and aria-label included)
function visibleText(html) {
  return decode(
    html
      .replace(/<head[\s\S]*?<\/head>/i, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
}

const count = (text, phrase) => text.toLowerCase().split(phrase.toLowerCase()).length - 1;

// The markup from `open` to the first </section> after it. If `open` isn't
// itself the start of a <section> tag, widen to the enclosing <section>.
function section(html, open) {
  const i = html.indexOf(open);
  assert.ok(i >= 0, `missing ${open}`);
  const start = html.slice(i, i + 8) === '<section' ? i : html.lastIndexOf('<section', i);
  assert.ok(start >= 0, `no enclosing <section> for ${open}`);
  return html.slice(start, html.indexOf('</section>', start) + '</section>'.length);
}

test('visibleText drops head, script, style, svg, comments and attributes, and decodes entities', () => {
  const html = '<head><title>prompt manager</title></head><body><img alt="prompt manager"><p>A prompt&nbsp;manager</p><script>"prompt manager"</script></body>';
  assert.equal(count(visibleText(html), 'prompt manager'), 1);
});

// 2026-12-07: the pitch moved from pasting a stack trace to the replies sent
// an agent all day, approvals first ("Go ahead").
test('the hero h1 reads "Stop retyping the same prompts. Click and paste instead."', () => {
  const hero = section(read(), '<section class="wrap hero">');
  const h1 = /<h1>([\s\S]*?)<\/h1>/.exec(hero);
  assert.ok(h1, 'missing hero <h1>');
  assert.equal(visibleText(h1[1]), 'Stop retyping the same prompts. Click and paste instead.');
});

test('the hero has a three-item <ul class="pitch"> in pitch order before the .cta', () => {
  const html = read();
  const hero = section(html, '<section class="wrap hero">');
  const pitchMatch = /<ul class="pitch">([\s\S]*?)<\/ul>/.exec(hero);
  assert.ok(pitchMatch, 'missing <ul class="pitch">');
  const items = [...pitchMatch[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => visibleText(m[1]));
  assert.equal(items.length, 3);
  assert.ok(items[0].includes('Go ahead'), 'li 1 should name the Go ahead prompt');
  assert.ok(items[0].includes('Ctrl Alt V'), 'li 1 should name the hotkey Ctrl Alt V');
  assert.match(items[1], /JSON/);
  assert.match(items[1], /Claude Code/);
  assert.ok(items[2].startsWith('No telemetry'), 'li 3 should start with "No telemetry"');
  assert.ok(items[2].includes('at startup and once a day'), 'li 3 should say when the update check runs');
  assert.ok(items[2].includes('off in a click'), 'li 3 should say the check is off in a click');
  assert.ok(hero.indexOf('<h1') < hero.indexOf('<ul class="pitch">'), 'h1 must come before the pitch');
  assert.ok(hero.indexOf('<ul class="pitch">') < hero.indexOf('class="cta"'), 'the pitch must come before Download');
});

test('the trust strip agrees with the hero privacy line', () => {
  const trust = section(read(), '<section class="wrap trust">');
  const text = visibleText(trust);
  assert.match(text, /at startup and once a day/i);
  assert.ok(text.includes('off in a click'));
});

test('"people who talk to AI all day" appears nowhere in site/index.html', () => {
  assert.equal(count(read(), 'people who talk to AI all day'), 0);
});

// 2026-12-06: the title leads with what people search for, "prompt
// manager", instead of "your prompt vocabulary", which nobody types; the
// vocabulary idea keeps its post. Google shows about 60 characters.
test('the <title> names a prompt manager for Windows, one hotkey away, in 60 characters', () => {
  const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(read());
  assert.ok(titleMatch);
  assert.equal(titleMatch[1], 'Promptline — prompt manager for Windows, one hotkey away');
  assert.ok(titleMatch[1].length <= 60);
});

test('the og and twitter titles match the <title>', () => {
  const html = read();
  const title = /<title>([\s\S]*?)<\/title>/.exec(html)[1];
  assert.ok(html.includes(`<meta property="og:title" content="${title}">`));
  assert.ok(html.includes(`<meta name="twitter:title" content="${title}">`));
});

// Espanso has a clipboard variable (espanso.org/docs/matches/extensions), so
// the answer never says text expanders can't take the clipboard
test('the Espanso answer grants the clipboard and names the popup, the same on the site and in the README', () => {
  const why = section(read(), 'id="why-not"');
  const divMatch = /<div><h3>[^<]*Espanso[^<]*<\/h3>([\s\S]*?)<\/div>/.exec(why);
  assert.ok(divMatch, 'missing the Espanso answer');
  const text = visibleText(divMatch[1]);
  assert.ok(!/know nothing about your clipboard/.test(text));
  assert.match(text, /put your clipboard inside a snippet/);
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  const answer = /\*\*Why not Espanso or AutoHotkey\?\*\* ([\s\S]*?)\n\n/.exec(readme);
  assert.ok(answer, 'missing the README answer');
  assert.equal(answer[1].replace(/\s+/g, ' ').trim(), text);
});

// ---- SITE-02: Why not... ---------------------------------------------------

test('the Why not... section has six always-open Q&As, no <details>, no <table>', () => {
  const html = read();
  const why = section(html, 'id="why-not"');
  assert.equal((why.match(/<h3>/g) || []).length, 6);
  assert.equal((why.match(/<details/gi) || []).length, 0);
  assert.equal((why.match(/<table/gi) || []).length, 0);
  const h2 = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(why);
  assert.ok(h2, 'missing <h2>');
  assert.equal(visibleText(h2[1]), 'Why not…');
});

test('the Why not... section names all six tools it answers for', () => {
  const html = read();
  const text = visibleText(section(html, 'id="why-not"'));
  for (const name of ['Espanso', 'AutoHotkey', 'Raycast', 'slash commands', 'Cursor rules', 'Ditto', 'clipboard history', 'PowerToys', 'Advanced Paste', 'Windows Terminal', 'Notion']) {
    assert.ok(text.includes(name), `Why not... is missing "${name}"`);
  }
});

test('the Advanced Paste answer follows the clipboard-manager one, and Windows Terminal is a clause, not a question', () => {
  const html = read();
  const why = section(html, 'id="why-not"');
  const questions = [...why.matchAll(/<h3>([\s\S]*?)<\/h3>/g)].map((m) => visibleText(m[1]));
  const clipboard = questions.findIndex((q) => q.includes('clipboard manager'));
  const powertoys = questions.findIndex((q) => q.includes('PowerToys Advanced Paste'));
  assert.ok(clipboard >= 0 && powertoys === clipboard + 1, `questions: ${questions.join(' | ')}`);
  assert.equal(questions.some((q) => q.includes('Windows Terminal')), false);
});

// Fresh-eyes 2026-11-02, P2: Raycast has been on Windows since 2025-11-27, so
// the answer names where the library lives and says nothing Raycast can
// outdate by shipping
test('the Raycast answer names where the library lives, the same on the site and in the README', () => {
  const html = read();
  const why = section(html, 'id="why-not"');
  const divMatch = /<div><h3>[^<]*Raycast[^<]*<\/h3>([\s\S]*?)<\/div>/.exec(why);
  assert.ok(divMatch, 'missing the Raycast answer');
  const text = visibleText(divMatch[1]).replace(/\s+/g, ' ').trim();
  assert.ok(!text.includes('macOS only'));
  assert.ok(!text.includes('on the way'));
  assert.ok(!text.includes('same on both platforms'));
  assert.match(text, /on Windows too/);
  assert.match(text, /plain JSON file/);

  const readme = fs.readFileSync(require('node:path').join(__dirname, '..', 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  const answer = /\*\*Why not Raycast snippets\?\*\* ([\s\S]*?)\n\n/.exec(readme);
  assert.ok(answer, 'missing the README answer');
  assert.equal(answer[1].replace(/\s+/g, ' ').trim(), text);
});

test('in the source, #tour comes before #why-not, which comes before #features', () => {
  const html = read();
  const tour = html.indexOf('id="tour"');
  const why = html.indexOf('id="why-not"');
  const features = html.indexOf('id="features"');
  assert.ok(tour >= 0 && why >= 0 && features >= 0);
  assert.ok(tour < why && why < features);
});

test('the header nav lists How it works, Tour, Why not..., Features, then GitHub', () => {
  const html = read();
  const navMatch = /<nav aria-label="Site">([\s\S]*?)<\/nav>/.exec(html);
  assert.ok(navMatch, 'missing <nav aria-label="Site">');
  const hrefs = [...navMatch[1].matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ['#how', '#tour', '#why-not', '#features', 'https://github.com/bekalpaslan/promptline']);
});

// ---- SITE-03: search phrases -----------------------------------------------

const PHRASES = ['prompt manager', 'prompt library hotkey', 'snippet manager for ChatGPT', 'prompt templates Claude Code'];

for (const phrase of PHRASES) {
  test(`search phrase "${phrase}" appears once in the visible text (SITE-03)`, () => {
    const text = visibleText(read());
    const n = count(text, phrase);
    assert.equal(n, 1, `"${phrase}" appears ${n} times; SITE-03 wants exactly one`);
  });
}
