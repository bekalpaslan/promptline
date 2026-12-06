// Writes the pack pages under site/packs/ from the pack files in packs/:
// one page per pack with every prompt in full, a byte copy of the pack's
// JSON beside it to download, and an index. The pages are committed, so a
// preview and a review see them; `--check` writes nothing and exits 1 when a
// page or copy differs from what this script would write
// (tests/site-packs.test.js runs it, so a pack edit without a rerun fails).
//
// The header, footer and script come from the code signing page, so the
// pack pages can't drift from the site's other document pages; a change
// there is a rerun here.
//
//   node scripts/site-packs.mjs           write site/packs/
//   node scripts/site-packs.mjs --check   compare only

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const OUT = path.join(SITE, 'packs');
const ORIGIN = 'https://promptline.cc';
const core = createRequire(import.meta.url)(path.join(ROOT, 'ui', 'core.js'));

// Every pack file in packs/, in the order the index lists them. `seeded`
// says a fresh install starts with it (store.rs SEED_PACKS); the others are
// for Settings → Backup and import.
export const PACKS = [
  {
    file: 'starter.json',
    slug: 'starter',
    seeded: true,
    title: 'Starter prompt pack for coding agents',
    blurb: 'The short things you say to a coding agent many times a day: find the root cause first, go ahead, plan before you change anything, sum up where we are.',
  },
  {
    file: 'claude-code.json',
    slug: 'claude-code',
    seeded: true,
    audience: 'Claude Code',
    title: 'Claude Code commands pack',
    blurb: "Claude Code's own commands on the hotkey: start it, continue the last chat, open Remote Control, clear, compact, and set up a repo.",
  },
  {
    file: 'everyday.json',
    slug: 'everyday',
    seeded: false,
    title: 'Everyday prompts for coding agents',
    blurb: "Prompts for each stage of a task: when you're stuck, starting, deciding, reviewing and wrapping up. Explain this error, smallest change that works, bugs only, a commit message for this diff.",
  },
  {
    file: 'session-flow.json',
    slug: 'session-flow',
    seeded: false,
    title: 'Session Flow prompts for coding agents',
    blurb: 'Prompts for a whole working session with an agent: a kickoff with your standing instructions, the green light, push back if warranted, verify before done, wrap up.',
  },
];

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The prompt text with its tokens marked the way the home page marks them
function promptHtml(text) {
  return core
    .tokenize(text)
    .map((t) => {
      if (t.type === 'text') return esc(t.value);
      const kind = { builtin: 'tok-builtin', field: 'tok-field', config: 'tok-config' }[t.type];
      return kind ? `<span class="tok ${kind}">${esc(t.raw)}</span>` : esc(t.raw);
    })
    .join('');
}

function shell() {
  const page = fs.readFileSync(path.join(SITE, 'code-signing', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const cut = (from, to) => {
    const i = page.indexOf(from);
    const j = to ? page.indexOf(to, i) : page.length;
    if (i < 0 || j < 0) throw new Error(`site/code-signing/index.html has no ${from}…${to}; update scripts/site-packs.mjs`);
    return page.slice(i, j);
  };
  return {
    noscript: cut('  <noscript>', '  <script type="application/ld+json">'),
    header: cut('<body>\n', '  <main'),
    footer: cut('  <footer>').replace(' aria-current="page"', ''),
  };
}

function head({ title, description, url, crumbs, extraLd = [] }) {
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
      },
      ...extraLd,
    ],
  };
  const d = esc(description);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} — Promptline</title>
  <meta name="description" content="${d}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Promptline">
  <meta property="og:locale" content="en_US">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${d}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${ORIGIN}/og.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="The Promptline popup over its manager window, with the tagline: Your prompts, one hotkey away.">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@promptlinecc">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${d}">
  <meta name="twitter:image" content="${ORIGIN}/og.png">
  <meta name="twitter:image:alt" content="The Promptline popup over its manager window, with the tagline: Your prompts, one hotkey away.">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/site.css">
  <style>
    .tok { padding: 0 4px; border-radius: 3px; font-family: var(--mono); font-size: 0.9em; }
    .tok-builtin { color: var(--param-builtin); background: var(--param-builtin-soft); }
    .tok-field { color: var(--param-field); background: var(--param-field-soft); }
    .tok-config { color: var(--param-config); background: var(--param-config-soft); }
    .doc h3 { font-size: 17px; margin: 26px 0 6px; color: var(--ink); }
    .prompt-text {
      margin: 0 0 6px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 6px;
      background: var(--surface-sunk); color: var(--ink); font: 14px/1.55 var(--mono);
      white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .tags { margin: 0 0 4px; font-size: 13px; color: var(--ink-3); }
    .get { display: flex; flex-wrap: wrap; gap: 10px; margin: 18px 0 8px; }
    .get a, .get button {
      display: inline-flex; align-items: center; height: 40px; padding: 0 16px; border-radius: 6px;
      font: 600 14px var(--sans); cursor: pointer; border: 1px solid var(--line-strong);
      background: var(--control); color: var(--ink);
    }
    .get a:hover, .get button:hover { background: var(--selection); text-decoration: none; }
    .get .primary { background: var(--btn-primary); color: var(--on-btn-primary); border-color: transparent; }
    .get .primary:hover { background: var(--btn-primary); filter: brightness(1.08); }
    .get button[hidden] { display: none; }
    .packs { list-style: none; padding: 0; }
    .packs li { margin: 0 0 18px; }
    .packs a { font-weight: 600; font-size: 17px; }
  </style>
${shell().noscript}  <script type="application/ld+json">
${JSON.stringify(ld, null, 2).replace(/^/gm, '  ')}
  </script>
</head>
`;
}

const install = (p) =>
  p.seeded
    ? `<p class="status"><b>Ships with Promptline.</b> Every new install starts with this pack. Deleted it, or want it on another machine? Import it: <b>Settings → Backup and import → Import…</b>, then <b>From file…</b> with the download below, or <b>From clipboard</b> after Copy. Every prompt is shown in a checklist before anything is added.</p>`
    : `<p class="status"><b>Import it.</b> In Promptline, <b>Settings → Backup and import → Import…</b>, then <b>From file…</b> with the download below, or <b>From clipboard</b> after Copy. Every prompt is shown in a checklist before anything is added.</p>`;

const COPY_SCRIPT = `  <script>
    // Copy puts the pack's JSON on the clipboard for Import → From clipboard;
    // without the Clipboard API the button stays hidden and Download remains
    (() => {
      const button = document.getElementById("copy-pack");
      if (!button || !navigator.clipboard) return;
      button.hidden = false;
      button.addEventListener("click", async () => {
        const res = await fetch(button.dataset.src);
        await navigator.clipboard.writeText(await res.text());
        button.textContent = "Copied";
        setTimeout(() => { button.textContent = "Copy the pack"; }, 2000);
      });
    })();
  </script>
`;

function packPage(p, pack, s) {
  const url = `${ORIGIN}/packs/${p.slug}/`;
  const n = pack.prompts.length;
  // As many prompt titles as fit the 160 characters a search result shows
  const describe = (k) =>
    `${core.plural(n, 'prompt')} for ${p.audience || 'Claude Code, Codex, Cursor and ChatGPT'}: ${pack.prompts.slice(0, k).map((q) => q.title).join(', ')}. Read them here, or import the pack into Promptline.`;
  let k = Math.min(4, n);
  while (k > 1 && describe(k).length > 160) k--;
  const description = describe(k);

  const groups = [];
  for (const q of pack.prompts) {
    const g = q.group || '';
    let entry = groups.find((x) => x.name === g);
    if (!entry) groups.push((entry = { name: g, prompts: [] }));
    entry.prompts.push(q);
  }
  const prompt = (q) =>
    `<h3>${esc(q.title)}</h3>\n` +
    (q.tags?.length ? `<p class="tags">${q.tags.map(esc).join(' · ')}</p>\n` : '') +
    `<pre class="prompt-text">${promptHtml(q.text)}</pre>\n`;
  const body = groups
    .map((g) => `<h2>${g.name ? esc(g.name) : 'The prompts'}</h2>\n` + g.prompts.map(prompt).join('\n'))
    .join('\n');
  // The legend explains only the kinds of token this pack uses, with one of its own as the example
  const tokens = pack.prompts.flatMap((q) => core.tokenize(q.text));
  const first = (type) => tokens.find((t) => t.type === type);
  const legend = [
    first('builtin') && `<span class="tok tok-builtin">${esc(first('builtin').raw)}</span> fills itself in as it pastes${first('builtin').name === 'clipboard' ? ', with what you copied last' : ''}`,
    first('field') && `a word in single braces, such as <span class="tok tok-field">${esc(first('field').raw)}</span>, is a field the popup asks you for first`,
    first('config') && `double braces, such as <span class="tok tok-config">${esc(first('config').raw)}</span>, are remembered once and filled in every time`,
  ].filter(Boolean);

  return (
    head({
      title: p.title,
      description,
      url,
      crumbs: [
        ['Promptline', `${ORIGIN}/`],
        ['Prompt packs', `${ORIGIN}/packs/`],
        [pack.name, url],
      ],
      extraLd: [
        {
          '@type': 'ItemList',
          name: `${pack.name} pack`,
          numberOfItems: n,
          itemListElement: pack.prompts.map((q, i) => ({ '@type': 'ListItem', position: i + 1, name: q.title })),
        },
      ],
    }) +
    s.header +
    `  <main class="wrap doc">
<h1>${esc(p.title)}</h1>
<p class="lead">${esc(p.blurb)}</p>
<p>${core.plural(n, 'prompt')} in the <b>${esc(pack.name)}</b> pack. In <a href="/">Promptline</a> each one is a hotkey away: press <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>V</kbd> in any window, pick it, and it pastes where your cursor was, into Claude Code or Codex in a terminal, Cursor, or ChatGPT in the browser.</p>
${install(p)}
<div class="get">
  <a class="primary" href="/packs/${p.slug}/${p.slug}.json" download>Download ${esc(p.slug)}.json</a>
  <button type="button" id="copy-pack" data-src="/packs/${p.slug}/${p.slug}.json" hidden>Copy the pack</button>
</div>
${legend.length ? `<p>In the prompts below, ${legend.join('; ')}.</p>
` : ''}
${body}
<h2>More packs</h2>
<p>${PACKS.filter((o) => o.slug !== p.slug)
      .map((o) => `<a href="/packs/${o.slug}/">${esc(o.title)}</a>`)
      .join(' · ')}. Or let an agent write one for your project: <a href="/posts/claude-code-writes-your-pack/">Let Claude Code write your team's prompt pack</a>.</p>
<p>Promptline is free and open source, for Windows 10/11. <a href="/#install">Download it</a>.</p>
  </main>

` +
    s.footer.replace('  <script>', COPY_SCRIPT + '  <script>')
  );
}

function indexPage(loaded, s) {
  const url = `${ORIGIN}/packs/`;
  const items = loaded
    .map(
      ({ p, pack }) =>
        `  <li><a href="/packs/${p.slug}/">${esc(p.title)}</a><br>${esc(p.blurb)} ${core.plural(pack.prompts.length, 'prompt')}${p.seeded ? ', and every new install starts with it' : ''}.</li>`,
    )
    .join('\n');
  return (
    head({
      title: 'Prompt packs for Claude Code, Codex and Cursor',
      description:
        'Free prompt packs for coding agents: steering lines, Claude Code commands, everyday prompts and a whole session flow. Read every prompt, then import a pack into Promptline.',
      url,
      crumbs: [
        ['Promptline', `${ORIGIN}/`],
        ['Prompt packs', url],
      ],
    }) +
    s.header +
    `  <main class="wrap doc">
<h1>Prompt packs</h1>
<p class="lead">A pack is a set of prompts that travel together, as one JSON file. These are the ones that come with <a href="/">Promptline</a>, every prompt in full.</p>
<ul class="packs">
${items}
</ul>
<p>Every import is shown prompt by prompt in a checklist before anything is added, so a pack from anywhere gets read before it's used. The format is in <a href="https://github.com/bekalpaslan/promptline/blob/master/packs/TEMPLATE.md" rel="noopener noreferrer">packs/TEMPLATE.md</a>, and an agent can write one for your project: <a href="/posts/claude-code-writes-your-pack/">Let Claude Code write your team's prompt pack</a>.</p>
<p>Promptline is free and open source, for Windows 10/11. <a href="/#install">Download it</a>.</p>
  </main>

` +
    s.footer
  );
}

// Every file this script owns, path → contents, LF endings
export function render() {
  const s = shell();
  const files = new Map();
  const loaded = PACKS.map((p) => {
    const raw = fs.readFileSync(path.join(ROOT, 'packs', p.file));
    return { p, raw, pack: JSON.parse(raw.toString('utf8')) };
  });
  for (const { p, raw, pack } of loaded) {
    files.set(path.join(OUT, p.slug, 'index.html'), packPage(p, pack, s));
    files.set(path.join(OUT, p.slug, `${p.slug}.json`), raw);
  }
  files.set(path.join(OUT, 'index.html'), indexPage(loaded, s));
  return files;
}

function main() {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const [file, contents] of render()) {
    // Line endings differ between checkouts (core.autocrlf), so compare as LF
    const want = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
    const lf = (b) => b.toString('utf8').replace(/\r\n/g, '\n');
    const same = fs.existsSync(file) && lf(fs.readFileSync(file)) === lf(want);
    if (same) continue;
    stale.push(path.relative(ROOT, file));
    if (!check) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, want);
    }
  }
  if (check && stale.length) {
    console.error(`site/packs/ is out of date; run node scripts/site-packs.mjs:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(check ? 'site/packs/ is current' : stale.length ? `wrote ${stale.join(', ')}` : 'site/packs/ was current');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
