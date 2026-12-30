// Promptline shared core — pure logic used by BOTH windows (popup.html, index.html)
// and by the node:test suite (tests/core.test.js). No DOM, no Tauri APIs here.
(function (root) {
  'use strict';

  // ---- Placeholder tokens -------------------------------------------------
  // {clipboard} expands in Rust at paste time; {date}/{time} expand in JS;
  // {{name}} is a config parameter (saved value, no prompt);
  // any other valid {name} is a runtime fill-in field.
  // Invalid names (capitals, a leading digit) are flagged, never silently
  // pasted; purely numeric ones ({0}) are text.
  const RESERVED = ['clipboard', 'date', 'time'];
  const TOKEN_RE_SRC = '\\{\\{([a-zA-Z0-9_]+)\\}\\}|\\{([a-zA-Z0-9_]+)\\}';

  // A name is lowercase letters, digits and underscores, never starting with
  // a digit: {goal_2} is a field, while {0} and {1} (format-string slots in
  // pasted code) stay literal text, as do capitals ({Goal}).
  function isValidParam(name) {
    return /^[a-z_][a-z0-9_]*$/.test(name);
  }

  // Tokenize prompt text into parts for preview rendering.
  // Returns [{type:'text',value} | {type:'builtin'|'field'|'config'|'bad', name, raw}]
  // A purely numeric name ({0}, {{1}}) is text, merged into the run around
  // it, so pasted code with format-string slots shows no chips at all; the
  // other invalid names ({Goal}, {1st}) are near-misses worth flagging.
  function tokenize(text) {
    const parts = [];
    const pushText = value => {
      const last = parts[parts.length - 1];
      if (last && last.type === 'text') last.value += value;
      else parts.push({ type: 'text', value });
    };
    const re = new RegExp(TOKEN_RE_SRC, 'g');
    let last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) pushText(text.slice(last, m.index));
      const name = m[1] || m[2];
      const raw = m[0];
      if (/^\d+$/.test(name)) pushText(raw);
      else if (!isValidParam(name)) parts.push({ type: 'bad', name, raw });
      else if (m[1]) parts.push({ type: 'config', name, raw });
      else if (RESERVED.includes(name)) parts.push({ type: 'builtin', name, raw });
      else parts.push({ type: 'field', name, raw });
      last = re.lastIndex;
    }
    if (last < text.length) pushText(text.slice(last));
    return parts;
  }

  // The name for another copy of a field that asks for its own value: the
  // same stem with the next free number, from 2 ({goal} -> {goal_2}, and
  // {goal_2} -> {goal_3} while {goal_2} is taken). The stem is the name less
  // a trailing _<n>, so every copy counts from the same first. Every name in
  // the text (fields and config params) counts as taken.
  function nextCopyName(name, text) {
    const stem = name.replace(/_\d+$/, '') || name;
    const taken = new Set(tokenize(text || '').filter(t => t.type !== 'text').map(t => t.name));
    let n = 2;
    while (taken.has(`${stem}_${n}`)) n++;
    return `${stem}_${n}`;
  }

  // The names worth offering as chips to insert: every name given, less the
  // numbered copies ({goal_2}, {goal_3}) of a name that is also there. The +
  // on the first's chip makes those (nextCopyName), and a copy inserted
  // without its first is a "Goal 2" with no goal. A numbered name whose stem
  // is not around ({step_2} on its own) is a name in its own right and
  // stays. Order is kept; duplicates are dropped.
  function dropNumberedCopies(names) {
    const set = new Set(names);
    return [...set].filter(n => {
      const m = /^(.+)_\d+$/.exec(n);
      return !(m && set.has(m[1]));
    });
  }

  // The names these prompts ask for or save a value under, most used first
  // (by how many prompts hold each, then A-Z), less the numbered copies.
  // `config` says the name is written {{name}} in more of them than {name}.
  function usedPlaceholders(snippets) {
    const use = new Map();
    for (const s of snippets) {
      const fields = customFields(s.text), configs = configNames(s.text);
      for (const name of new Set([...fields, ...configs])) {
        const u = use.get(name) || { prompts: 0, field: 0, config: 0 };
        u.prompts++;
        if (fields.includes(name)) u.field++;
        if (configs.includes(name)) u.config++;
        use.set(name, u);
      }
    }
    return dropNumberedCopies(use.keys())
      .sort((a, b) => use.get(b).prompts - use.get(a).prompts || a.localeCompare(b))
      .map(name => ({ name, config: use.get(name).config > use.get(name).field }));
  }

  // Remove every {name} / {{name}} from the text, tidying only the
  // whitespace the token leaves behind: a token between two spaces leaves
  // one, a token alone on its line takes the line with it. Nothing else in
  // the text is touched — an earlier version collapsed every run of spaces
  // in the whole prompt, which flattened the indentation of any code in it.
  // Names are [a-z0-9_] (isValidParam), so they need no escaping.
  function removeParamToken(text, name) {
    const token = `(?:\\{\\{${name}\\}\\}|\\{${name}\\})`;
    return text
      .replace(new RegExp(`^[^\\S\\n]*${token}[^\\S\\n]*(?:\\n|$)`, 'gm'), '')
      .replace(new RegExp(`[^\\S\\n]+${token}(?=[^\\S\\n]|\\n|$)`, 'g'), '')
      .replace(new RegExp(`${token}[^\\S\\n]?`, 'g'), '')
      .replace(/\n{3,}/g, '\n\n');
  }

  // Put a token into the text over [start, end), kept apart from what it would
  // run into: another token on either side, or, when it goes at the end
  // because nobody chose a place (`appended`), the last word. Elsewhere the
  // caret is taken as meant ("v{version}"). Returns the text and where the
  // caret goes, past the token.
  function insertToken(text, start, end, token, appended) {
    const head = text.slice(0, start);
    const tail = text.slice(end);
    const before = head.endsWith('}') || (appended && /\S$/.test(head)) ? ' ' : '';
    const after = tail.startsWith('{') ? ' ' : '';
    return { text: head + before + token + after + tail, caret: head.length + before.length + token.length };
  }

  // The one replacement that turns `from` into `to`: the span of `from` that
  // differs and what stands there instead. The editor types it into the
  // field, so the browser's own undo has it.
  function textChange(from, to) {
    const max = Math.min(from.length, to.length);
    let start = 0;
    while (start < max && from[start] === to[start]) start++;
    let tail = 0;
    while (tail < max - start && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
    return { start, end: from.length - tail, insert: to.slice(start, to.length - tail) };
  }

  // Runtime fill-in fields (valid, non-reserved, single-brace), in order, unique.
  function customFields(text) {
    const fields = [];
    for (const t of tokenize(text)) {
      if (t.type === 'field' && !fields.includes(t.name)) fields.push(t.name);
    }
    return fields;
  }

  // Config parameter names ({{name}}), unique.
  function configNames(text) {
    const names = [];
    for (const t of tokenize(text)) {
      if (t.type === 'config' && !names.includes(t.name)) names.push(t.name);
    }
    return names;
  }

  // A config param's saved value, '' when unset. An own property only: a
  // param may be named `constructor` or `__proto__`, and a plain lookup
  // would answer those from Object.prototype (a function, an object) for
  // a prompt that never set them.
  function configValue(configValues, name) {
    const v = configValues && Object.prototype.hasOwnProperty.call(configValues, name) ? configValues[name] : '';
    return typeof v === 'string' ? v : '';
  }

  // Expand config params from saved values; UNSET params survive as {{name}}
  // so callers can downgrade them to fill-in fields instead of pasting holes.
  function expandConfig(text, configValues) {
    return text.replace(/\{\{([a-z_][a-z0-9_]*)\}\}/g, (match, name) => configValue(configValues, name) || match);
  }

  // Unset config params become runtime fields for this paste.
  function downgradeUnsetConfig(text) {
    return text.replace(/\{\{([a-z_][a-z0-9_]*)\}\}/g, '{$1}');
  }

  // Fields the popup will actually ask for when this snippet is picked:
  // runtime fields plus any config params without a saved value.
  function requiredInputs(snippet) {
    const base = downgradeUnsetConfig(expandConfig(snippet.text, snippet.configValues));
    return customFields(base);
  }

  // Substitute runtime {field} values. A function replacer, so a value holding
  // `$&`, `$$` or `$'` is inserted literally instead of being read as a
  // replacement pattern. Names without a value are left as they are.
  function fillFields(text, values) {
    const v = values || {};
    return text.replace(/\{([a-z_][a-z0-9_]*)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(v, name) ? v[name] : match);
  }

  // The fill-in form's Enter: the next field after `from` that is still
  // empty, or -1 when Enter should submit. Forward only: a field behind the
  // caret was passed on purpose (a deliberate blank is legitimate), and a
  // search that wrapped would bounce between two blanks and never submit.
  function nextEmptyField(fields, values, from) {
    const v = values || {};
    for (let i = Math.max(0, (from == null ? -1 : from) + 1); i < (fields || []).length; i++) {
      if (!String(v[fields[i]] == null ? '' : v[fields[i]]).trim()) return i;
    }
    return -1;
  }

  function expandBuiltins(text, now) {
    const d = now || new Date();
    return text
      .replaceAll('{date}', d.toLocaleDateString())
      .replaceAll('{time}', d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }

  // ---- Fuzzy matching -----------------------------------------------------
  // The words of a free-text query: whitespace-separated, lowercased. The
  // one definition of a word for every matcher here (fuzzyScore, bodyScore,
  // bodyExcerpt and the manager's matchesQuery), so the popup and the
  // sidebar never disagree on what a multi-word query is.
  function queryWords(text) {
    return (text || '').toLowerCase().split(/\s+/).filter(Boolean);
  }

  // One word against one text, both lowercased. Lower score = better: a
  // whole word scores its position, an abbreviation (a subsequence) 1000
  // plus the letters skipped, so any whole word beats any abbreviation;
  // null when a letter is missing. indices are the matched character
  // positions (for highlighting).
  function fuzzyWord(q, t) {
    const idx = t.indexOf(q);
    if (idx >= 0) {
      return { score: idx, indices: Array.from({ length: q.length }, (_, i) => idx + i) };
    }
    let ti = 0, gaps = 0;
    const indices = [];
    for (const ch of q) {
      const found = t.indexOf(ch, ti);
      if (found < 0) return null;
      indices.push(found);
      gaps += found - ti;
      ti = found + 1;
    }
    return { score: 1000 + gaps, indices };
  }

  // A query against a title or a tag list. One word is fuzzyWord. Several
  // words each match on their own, in any order ("cause root" and "rt frst"
  // find "Root cause first"; before 2026-10-31 the query was one
  // subsequence with its space in it, so a title was found only by letters
  // in its own order and "cause root" fell through to the body, review L5),
  // and the hit scores as its worst word, the rule the body tier has always
  // had (bodyScore), plus OUT_OF_ORDER when the words are not met in the
  // order typed. Titles and tag lists being short, that is one ladder:
  // whole words in order (0..), whole words out of order (500..),
  // abbreviations in order (1000..), abbreviations out of order (1500..),
  // all under the tag tier's 3000. A sum was the other candidate; it lets
  // two whole words late in a long title fall behind one abbreviation, and
  // three abbreviated words climb into the next tier. A query typed whole
  // and found whole scores its position, as every query did before, so
  // one-word queries and phrases rank exactly as they did.
  // Returns {score, indices} or null on no match.
  const OUT_OF_ORDER = 500;
  function fuzzyScore(query, text) {
    const t = (text || '').toLowerCase();
    const words = queryWords(query);
    if (!words.length) return { score: 0, indices: [] };
    if (words.length === 1) return fuzzyWord(words[0], t);
    const phrase = words.join(' ');
    const at = t.indexOf(phrase);
    if (at >= 0) return { score: at, indices: Array.from({ length: phrase.length }, (_, i) => at + i) };
    let worst = 0, last = -1, inOrder = true;
    const hits = new Set();
    for (const w of words) {
      const m = fuzzyWord(w, t);
      if (!m) return null;
      worst = Math.max(worst, m.score);
      if (m.indices[0] < last) inOrder = false;
      last = m.indices[0];
      for (const i of m.indices) hits.add(i);
    }
    return { score: worst + (inOrder ? 0 : OUT_OF_ORDER), indices: [...hits].sort((a, b) => a - b) };
  }

  // Body matching is deliberately stricter than title and tag matching: a
  // short query is a subsequence of almost any paragraph, so subsequence
  // matching over bodies let nearly every prompt through and search stopped
  // narrowing the list. A body qualifies when it contains the query outright
  // (which also covers a word prefix — `plan` in "planning"), or, for a
  // multi-word query, when every word (queryWords) starts a word in it,
  // scoring as the furthest of them. Lower is better, like fuzzyScore; null
  // is no match.
  function bodyScore(query, text) {
    const q = (query || '').toLowerCase(), t = (text || '').toLowerCase();
    if (!q) return { score: 0 };
    const idx = t.indexOf(q);
    if (idx >= 0) return { score: idx };
    const words = queryWords(q);
    if (words.length < 2) return null;
    let worst = 0;
    for (const w of words) {
      const at = wordStartIndex(t, w);
      if (at < 0) return null;
      worst = Math.max(worst, at);
    }
    return { score: worst };
  }

  // What a row shows on its second line when the search found it by its
  // body: the body on one line, starting a few words before the first hit,
  // with the positions to underline. A row found by its body used to show
  // the prompt's opening words like any other, so nothing on screen said
  // why it was in the results. Mirrors bodyScore (the query outright, or
  // every word of it starting a word); null when the body is not what
  // matched. `indices` are UTF-16 offsets into the returned text.
  function bodyExcerpt(query, text, lead) {
    const q = (query || '').trim().toLowerCase();
    const flat = (text || '').replace(/\s+/g, ' ').trim();
    if (!q || !flat) return null;
    const low = flat.toLowerCase();
    const hits = [];
    const at = low.indexOf(q);
    if (at >= 0) hits.push([at, q.length]);
    else {
      const words = queryWords(q);
      if (words.length < 2) return null;
      for (const w of words) {
        const i = wordStartIndex(low, w);
        if (i < 0) return null;
        hits.push([i, w.length]);
      }
    }
    const first = Math.min(...hits.map(h => h[0]));
    let start = Math.max(0, first - (lead == null ? 16 : lead));
    // Begin on a word, not inside one
    if (start > 0) start = flat.lastIndexOf(' ', start) + 1;
    const prefix = start > 0 ? '\u2026' : '';
    const indices = [];
    for (const [i, n] of hits) {
      if (i < start) continue;
      for (let k = 0; k < n; k++) indices.push(prefix.length + i - start + k);
    }
    return { text: prefix + flat.slice(start), indices: indices.sort((a, b) => a - b) };
  }

  // Where `word` starts a word in `text` (already lowercased), or -1
  function wordStartIndex(text, word) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(word, from);
      if (at < 0) return -1;
      if (at === 0 || !/[a-z0-9_]/.test(text[at - 1])) return at;
      from = at + 1;
    }
  }

  // ---- Drafts ---------------------------------------------------------------
  // The manager's "+ New" creates a real prompt so the editor has something
  // to autosave into: the default title, an empty body, never used. It is the
  // manager's to finish (and to sweep at startup — BEHAVIOR.md); the popup
  // has nothing to paste from it, so the ranking leaves it out of the list
  // and of the Ctrl+1..5 slots that follow it.
  const DRAFT_TITLE = 'New prompt';
  function isEmptyDraft(s) {
    return s.title === DRAFT_TITLE && !(s.text || '').trim() && !(s.uses || 0);
  }

  // Titles compare with numeric collation, so "Bulk prompt 2" sorts before
  // "Bulk prompt 10" wherever a tie is broken by title (here, sortPrompts).
  function byTitle(a, b) {
    return a.title.localeCompare(b.title, undefined, { numeric: true });
  }

  // ---- Ranking ---------------------------------------------------------------------
  // The popup's list order, as one pure function. No query text: pinned first
  // in pin order (oldest pin first — a pin is a fixed Ctrl+digit slot, so use
  // counts must never move it), then the rest by most used, then title. With
  // text: title matches rank above tag matches above body matches, each tier
  // by score, ties by uses. Titles and tags match fuzzily (fuzzyScore: each
  // word of the query on its own, a subsequence if need be, all of them in
  // the one field); bodies have to hold the query itself (see bodyScore).
  // A hit never spans fields (a word in the title, another in the body):
  // a row has one place to say why it is listed. The sidebar's
  // matchesQuery, which only narrows, is wider there.
  // Returns [{s, indices}] where indices are title-highlight positions
  // (UTF-16 offsets into the title; null for tag/body matches).
  function rankSnippets(rawQuery, snippets) {
    const q = parseQuery(rawQuery);
    const pool = snippets.filter(s => !isEmptyDraft(s) && matchesFilters(s, q));
    if (!q.text) {
      return pool
        .slice()
        .sort((a, b) =>
          (+!!b.pinned - +!!a.pinned) ||
          (a.pinned
            // Legacy pins carry no pinnedAt (0) and sort by title among themselves
            ? ((a.pinnedAt || 0) - (b.pinnedAt || 0)) || byTitle(a, b)
            : ((b.uses || 0) - (a.uses || 0)) || byTitle(a, b)))
        .map(s => ({ s, indices: null }));
    }
    return pool
      .map(s => {
        const title = fuzzyScore(q.text, s.title);
        if (title) return { s, score: title.score, indices: title.indices };
        const tag = fuzzyScore(q.text, (s.tags || []).join(' '));
        if (tag) return { s, score: 3000 + tag.score, indices: null };
        const body = bodyScore(q.text, s.text);
        if (body) return { s, score: 5000 + body.score, indices: null };
        return null;
      })
      .filter(Boolean)
      .sort((a, b) => (a.score - b.score) || ((b.s.uses || 0) - (a.s.uses || 0)))
      .map(({ s, indices }) => ({ s, indices }));
  }

  // The popup's Ctrl+1..5 slots: the first `max` (5) entries of the ranked
  // list — pins first in pin order, then by use, or the top search results
  // — that are on screen, wherever the pack layout draws them. `visibleIds`
  // is what the list shows; an entry inside a folded pack or group is not
  // in it and takes no slot, so the digits always name rows the user can
  // see. An untouched draft never takes one (rankSnippets leaves it out;
  // this filters again so the rule holds for any ranked input). One
  // mapping feeds both the row badge and the Ctrl+digit handler.
  const MAX_SLOTS = 5;
  function slotEntries(ranked, visibleIds, max) {
    const shown = visibleIds instanceof Set ? visibleIds : new Set(visibleIds);
    return ranked.filter(e => shown.has(e.s.id) && !isEmptyDraft(e.s)).slice(0, max || MAX_SLOTS);
  }

  // Split a title into code-point segments marked hit/miss from UTF-16
  // match indices, so an emoji (two UTF-16 units) before a match doesn't
  // shift every underline after it.
  function highlightSegments(title, indices) {
    const hits = new Set(indices || []);
    const out = [];
    let unit = 0;
    for (const ch of title) {
      const hit = hits.has(unit) || (ch.length === 2 && hits.has(unit + 1));
      const last = out[out.length - 1];
      if (last && last.hit === hit) last.text += ch;
      else out.push({ text: ch, hit });
      unit += ch.length;
    }
    return out;
  }

  // ---- Search query parsing: `#tag`, `@pack` and `>group` filter terms -----
  // Returns {text, tags: [..], packs: [..], groups: [..]}. A filter value
  // with spaces is quoted: `@"my prompts"`; an unclosed quote is plain text.
  function parseQuery(raw) {
    const tags = [], packs = [], groups = [], words = [];
    for (const term of (raw || '').match(/[#@>]"[^"]*"|\S+/g) || []) {
      const prefix = term[0];
      let value = term.slice(1);
      if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).trim();
      if ((prefix === '#' || prefix === '@' || prefix === '>') && !value) continue;
      if (prefix === '#') tags.push(value.toLowerCase());
      else if (prefix === '@') packs.push(value.toLowerCase());
      else if (prefix === '>') groups.push(value.toLowerCase());
      else words.push(term);
    }
    return { text: words.join(' '), tags, packs, groups };
  }

  // The query term that filters on `name`: quoted when the name has spaces
  function filterTerm(prefix, name) {
    return /\s/.test(name) ? `${prefix}"${name}"` : prefix + name;
  }

  function matchesFilters(snippet, filters) {
    for (const tag of filters.tags) {
      if (!(snippet.tags || []).some(t => t.toLowerCase().includes(tag))) return false;
    }
    for (const pack of filters.packs) {
      if (!(snippet.pack || '').toLowerCase().includes(pack)) return false;
    }
    for (const group of filters.groups || []) {
      if (!(snippet.group || '').toLowerCase().includes(group)) return false;
    }
    return true;
  }

  // The manager sidebar's filter: the popup's #tag, @pack and >group terms,
  // then every free-text word somewhere in the prompt (title, tags, pack,
  // group or body), case-insensitive, in any order. It narrows a list the
  // sidebar keeps in its own order, so it matches rather than ranks.
  function matchesQuery(snippet, query) {
    if (!matchesFilters(snippet, query)) return false;
    const words = queryWords(query.text);
    if (!words.length) return true;
    const hay = [snippet.title, (snippet.tags || []).join(' '), snippet.pack, snippet.group, snippet.text]
      .join(' ')
      .toLowerCase();
    return words.every(w => hay.includes(w));
  }

  // ---- Tag colors (categorical palette, normalized for dark surfaces) ------
  const TAG_COLORS = {
    debug: '#e57a76',
    review: '#b07ce8',
    plan: '#5fb2e8',
    refactor: '#6fd0a0',
    test: '#e8b45f',
    guardrails: '#ea8c4b',
    meta: '#7fc6c9',
    general: '#8fa3c8',
  };

  function tagColor(name) {
    const key = (name || '').toLowerCase();
    // Own keys only: a tag named `constructor` is not one of the eight
    if (Object.prototype.hasOwnProperty.call(TAG_COLORS, key)) return TAG_COLORS[key];
    const palette = Object.values(TAG_COLORS);
    let h = 0;
    for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return palette[h % palette.length];
  }

  // ---- Pack colours ---------------------------------------------------------
  // The swatch a pack may carry on its header in both windows (BEHAVIOR.md
  // "Packs and their files"): a fixed set of named colours, each one of the
  // theme's own tokens (design/tokens.json, by the CSS variable it renders
  // to), never a hue of its own, so the dot follows the theme and the mode
  // the way the placeholder chips and the lock do, and clears the same
  // contrast floors. The id is what config.json stores; the label is the
  // menu's word and what a screen reader hears.
  const PACK_COLORS = [
    { id: 'red', label: 'Red', token: 'danger', cssVar: '--destructive' },
    { id: 'orange', label: 'Orange', token: 'warn', cssVar: '--warn' },
    { id: 'amber', label: 'Amber', token: 'param-field', cssVar: '--param-field' },
    { id: 'green', label: 'Green', token: 'success', cssVar: '--success' },
    { id: 'blue', label: 'Blue', token: 'param-builtin', cssVar: '--param-builtin' },
    { id: 'purple', label: 'Purple', token: 'param-config', cssVar: '--param-config' },
  ];

  // The colour behind a stored id: null for none, and for an id this build
  // doesn't know (a hand-edited config, a colour a later build dropped),
  // which then draws nothing rather than a wrong hue
  function packColor(id) {
    return PACK_COLORS.find(c => c.id === id) || null;
  }

  // ---- Prompt packs ---------------------------------------------------------
  // Strip markdown code fences that LLMs wrap around generated JSON, and a
  // UTF-8 byte-order mark (Notepad and older PowerShell write one), which
  // JSON.parse rejects.
  function stripFences(raw) {
    return (raw || '').replace(/^\uFEFF/, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }

  // Accepts: {name, prompts:[...]} | [{name, prompts}, ...] |
  // legacy flat [{title, text, category?|tags?}, ...]. Throws on garbage.
  function parsePacks(raw) {
    return packsFromData(JSON.parse(stripFences(raw)));
  }

  function packsFromData(data) {
    const normPrompt = p => {
      if (!p || typeof p.title !== 'string' || typeof p.text !== 'string') return null;
      let tags = Array.isArray(p.tags) ? p.tags.filter(t => typeof t === 'string') : [];
      if (!tags.length && typeof p.category === 'string' && p.category) tags = [p.category];
      return {
        title: p.title,
        text: p.text,
        tags: tags.map(normalizeTag).filter(Boolean),
        group: typeof p.group === 'string' ? p.group.trim() : '',
      };
    };
    const normPack = obj => ({
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Imported',
      prompts: (Array.isArray(obj.prompts) ? obj.prompts : []).map(normPrompt).filter(Boolean),
    });
    if (Array.isArray(data)) {
      if (data.length && data.every(x => x && Array.isArray(x.prompts))) return data.map(normPack);
      return [{ name: 'Imported', prompts: data.map(normPrompt).filter(Boolean) }];
    }
    if (data && Array.isArray(data.prompts)) return [normPack(data)];
    throw new Error('unrecognized pack format');
  }

  // Parse with a human-usable diagnosis instead of a generic failure.
  // Returns {ok:true, packs} or {ok:false, code, message} where code is one of
  // 'empty' | 'not-json' | 'malformed' | 'wrong-shape'.
  function diagnosePack(raw) {
    const text = stripFences(raw || '');
    if (!text.trim()) {
      return { ok: false, code: 'empty', message: 'nothing to import — the source is empty' };
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      if (!/^[\[{]/.test(text.trim())) {
        return {
          ok: false, code: 'not-json',
          message: `not JSON — the source starts with "${text.trim().slice(0, 24)}…"`,
        };
      }
      const posMatch = /position (\d+)/.exec(e.message);
      return {
        ok: false, code: 'malformed',
        message: 'the JSON is malformed' + (posMatch ? ` near character ${posMatch[1]}` : '') +
          ' — if this text was copied out of a terminal, the copy itself is likely corrupted; use Import from file instead',
      };
    }
    try {
      return { ok: true, packs: packsFromData(data) };
    } catch {
      return {
        ok: false, code: 'wrong-shape',
        message: 'valid JSON but not a prompt pack — expected {name, prompts: [...]} or an array of prompts',
      };
    }
  }

  // Whether the file handed to an agent now holds the agent's pack: a readable
  // pack with prompts that differs from what the file held when it was made.
  // A copy of an existing pack starts with prompts, and those are not the
  // agent's reply.
  function agentFileReady(raw, baseline) {
    if (raw === baseline) return false;
    const diag = diagnosePack(raw);
    return diag.ok && diag.packs.some((p) => p.prompts.length > 0);
  }

  // ---- Where a new prompt goes ---------------------------------------------------
  // The pack that last received a prompt if it still exists and is unlocked,
  // else the default pack if it exists and is unlocked, else the first
  // unlocked pack, else a fresh "Unsorted". An empty library (no packs at
  // all) starts with the default pack. One rule for both windows. A pack
  // that is not in `names` is never returned: it used to be, and Ctrl+N
  // offered a "My prompts" nobody had made and conjured it on save.
  function defaultPackFor(lastPack, names, isLocked, defaultPack) {
    const usable = p => !!p && names.includes(p) && !isLocked(p);
    if (usable(lastPack)) return lastPack;
    if (!names.length) return defaultPack;
    if (usable(defaultPack)) return defaultPack;
    return names.find(p => !isLocked(p)) || 'Unsorted';
  }

  // ---- Pins -----------------------------------------------------------------------
  // Whether pinning `ids` fits under `max`, counting only what would newly
  // be pinned: rows in the selection that are already pinned take no new
  // slot. Returns the numbers the message needs.
  function pinPlan(snippets, ids, max) {
    const sel = ids instanceof Set ? ids : new Set(ids);
    let pinnedOutside = 0, pinnedInside = 0, toPin = 0;
    for (const s of snippets) {
      if (sel.has(s.id)) { if (s.pinned) pinnedInside++; else toPin++; }
      else if (s.pinned) pinnedOutside++;
    }
    const already = pinnedOutside + pinnedInside;
    const room = Math.max(0, max - already);
    return { ok: toPin <= room, already, toPin, room };
  }

  // Pin or unpin one snippet, stamping the pin order. Pins are muscle-memory
  // slots (Ctrl+1..5), so the order they are drawn in must be the order they
  // were pinned in, never anything that changes as prompts are pasted.
  // Re-pinning an already-pinned row keeps its original place.
  function withPin(snippet, pinned, now) {
    if (!pinned) return { ...snippet, pinned: false, pinnedAt: 0 };
    return { ...snippet, pinned: true, pinnedAt: snippet.pinnedAt || now || Date.now() };
  }

  // ---- Pack export --------------------------------------------------------------
  // The shareable form of prompts: title, tags, text, and group only when set.
  // Never uses/pinned/configValues — those are personal state.
  // The one place both windows' exports come from, so none can drift.
  function packToJson(name, prompts) {
    return {
      name,
      prompts: prompts.map(({ title, text, tags, group }) =>
        group ? { title, text, tags: tags || [], group } : { title, text, tags: tags || [] }),
    };
  }

  // ---- Delete with undo ------------------------------------------------------
  // Split `list` into what stays and what goes, remembering where each removed
  // item sat so Undo can put it back in place.
  function removeByIds(list, ids) {
    const gone = ids instanceof Set ? ids : new Set(ids);
    const kept = [], removed = [];
    list.forEach((item, index) => {
      if (gone.has(item.id)) removed.push({ item, index });
      else kept.push(item);
    });
    return { kept, removed };
  }

  // Re-insert removed items at their old positions. Idempotent against a list
  // that already holds some of them (an Undo built from a stale snapshot must
  // never duplicate a prompt), and tolerant of a list that has since shrunk.
  function restoreRemoved(list, removed) {
    const out = [...list];
    const present = new Set(out.map(s => s.id));
    const byIndex = [...removed].sort((a, b) => a.index - b.index);
    for (const { item, index } of byIndex) {
      if (present.has(item.id)) continue;
      out.splice(Math.min(index, out.length), 0, item);
      present.add(item.id);
    }
    return out;
  }

  // ---- Library tree --------------------------------------------------------------
  // The manager's list order. Pins come first under every order but "custom",
  // which is the array order itself (arranged by drag). Never mutates.
  const ORDERS = {
    uses: (a, b) => (b.uses || 0) - (a.uses || 0) || byTitle(a, b),
    title: byTitle,
  };
  function sortPrompts(list, orderBy) {
    if (orderBy === 'custom') return [...list];
    const cmp = ORDERS[orderBy] || ORDERS.uses;
    return [...list].sort((a, b) => (+b.pinned - +a.pinned) || cmp(a, b));
  }

  // The order packs are listed in, in both windows: A–Z until the user
  // arranges them, then `arranged` (the pack registry's order, see
  // `arrange_packs`) with any pack it doesn't hold yet after it, A–Z.
  // Never mutates.
  function orderPacks(names, arranged) {
    const at = new Map((arranged || []).map((n, i) => [n, i]));
    const rank = n => (at.has(n) ? at.get(n) : at.size);
    return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }

  // A drag's result: `order` with `name` moved next to `target` (after it
  // when `after`). An unknown name or target leaves the order as it was.
  function movePack(order, name, target, after) {
    if (name === target || !order.includes(name)) return [...order];
    const rest = order.filter(n => n !== name);
    const at = rest.indexOf(target);
    if (at === -1) return [...order];
    rest.splice(at + (after ? 1 : 0), 0, name);
    return rest;
  }

  // A group moved past the group above (dir -1) or below (1) in its pack.
  // `list` is the library in the order the sidebar draws it (displayOrder);
  // the pack's prompts are laid back into the slots they held there, the
  // ungrouped run first and then each group in the new order, so every
  // other pack and the rows within each group stay as they were. Null when
  // there is no group to pass.
  function moveGroup(list, pack, group, dir, defaultPack) {
    const inPack = s => (s.pack || defaultPack) === pack;
    const node = packTree(list.filter(inPack), [], defaultPack)[0];
    const names = node ? node.groups.map(g => g.name) : [];
    const at = names.indexOf(group);
    const to = at + dir;
    if (at === -1 || to < 0 || to >= names.length) return null;
    [names[at], names[to]] = [names[to], names[at]];
    const items = [...node.ungrouped, ...names.flatMap(n => node.groups.find(g => g.name === n).items)];
    let i = 0;
    return list.map(s => (inPack(s) ? items[i++] : s));
  }

  // Packs, their groups, and the prompts in each: the one shape both manager
  // surfaces draw. Packs come in the order of `packNames` (orderPacks), any
  // other after them by name, and every name in `packNames` is present
  // even when empty (an empty pack is real: it can be seen and deleted). A
  // packless prompt belongs to `defaultPack`. Within a pack the ungrouped run
  // comes first, then groups in order of first appearance, so a custom
  // arrangement holds and any other order carries through from the rows.
  // `count` is every prompt in the pack, grouped or not.
  function packTree(snippets, packNames, defaultPack) {
    const packs = new Map();
    for (const name of packNames || []) packs.set(name, { name, count: 0, ungrouped: [], groups: [] });
    for (const s of snippets) {
      const name = s.pack || defaultPack;
      if (!packs.has(name)) packs.set(name, { name, count: 0, ungrouped: [], groups: [] });
      const pack = packs.get(name);
      pack.count++;
      if (!s.group) { pack.ungrouped.push(s); continue; }
      let g = pack.groups.find(x => x.name === s.group);
      if (!g) { g = { name: s.group, items: [] }; pack.groups.push(g); }
      g.items.push(s);
    }
    return orderPacks([...packs.keys()], packNames).map(n => packs.get(n));
  }

  // Where each group sits within its pack, for a surface that sorts its own
  // rows (the popup ranks by use): the group's first appearance in the
  // library array, keyed by `groupKey`. That is the manager's order under
  // Custom, the order a group move (moveGroup) saves, and an imported
  // pack's file order.
  function groupOrder(snippets, defaultPack) {
    const at = new Map();
    for (const s of snippets) {
      if (!s.group) continue;
      const key = groupKey(s.pack || defaultPack, s.group);
      if (!at.has(key)) at.set(key, at.size);
    }
    return at;
  }

  // ---- The manager's tree, as rows ----------------------------------------------
  // A group is a label scoped to its pack; this is its identity key wherever
  // the manager holds groups in a set (folds, the rename state, row keys).
  function groupKey(pack, group) {
    return `${pack}\u0000${group}`;
  }

  // The library in the order the sidebar draws it: sorted (sortPrompts),
  // and by pack — the ungrouped run, then each group — when the view is
  // grouped. Under "custom" that is the array itself. A drop aimed in this
  // order is spliced into a copy of it, so the switch to "custom" that
  // follows shows what was on screen rather than the array's own order.
  function displayOrder(snippets, orderBy, grouped, packNames, defaultPack) {
    if (orderBy === 'custom') return [...snippets];
    const sorted = sortPrompts(snippets, orderBy);
    if (!grouped) return sorted;
    return packTree(sorted, packNames, defaultPack).flatMap(p => [...p.ungrouped, ...p.groups.flatMap(g => g.items)]);
  }

  // A prompt drag's result: `list` (in display order) with the prompt `id`
  // moved next to `targetId`, after it when `after`, and taking the
  // target's group when `adoptGroup` (the grouped view: dropping among
  // another group's rows moves the prompt into that group). The sidebar
  // draws this while the row is lifted and saves it on release, so what is
  // shown and what is saved come from one rule. Null when either id is
  // missing or they are the same; never mutates.
  function placePrompt(list, id, targetId, after, adoptGroup) {
    const from = list.findIndex(s => s.id === id);
    if (from === -1 || id === targetId) return null;
    const rest = [...list];
    const [item] = rest.splice(from, 1);
    let to = rest.findIndex(s => s.id === targetId);
    if (to === -1) return null;
    const target = rest[to];
    const moved = adoptGroup && target.group !== item.group ? { ...item, group: target.group } : item;
    rest.splice(to + (after ? 1 : 0), 0, moved);
    return rest;
  }

  // The sidebar while a prompt is dragged: the tree without the lifted row,
  // and where that row sat. A group it leaves empty stays, so the row can go
  // back, and `count` stays each pack's own. Null when the prompt isn't in
  // the tree; never mutates.
  function liftPrompt(tree, id) {
    let home = null;
    const without = (items, pack, group) => {
      const index = items.findIndex(s => s.id === id);
      if (index === -1) return items;
      home = { pack, group, index };
      return items.filter(s => s.id !== id);
    };
    const lifted = tree.map(p => ({
      ...p,
      ungrouped: without(p.ungrouped, p.name, ''),
      groups: p.groups.map(g => ({ ...g, items: without(g.items, p.name, g.name) })),
    }));
    return home && { tree: lifted, home };
  }

  // Where a prompt lands among `items` when the list sorts itself: the index
  // the sort gives it. Under "custom" the drop picks the index instead.
  function landingIndex(items, prompt, orderBy) {
    return sortPrompts([...items, prompt], orderBy).findIndex(s => s.id === prompt.id);
  }

  // Every row of the grouped sidebar as drawn, in order: the keyboard's
  // tree (one tabbable row, Up/Down move through these, Right steps to the
  // row after an open pack or group, Left goes to `parent`) and the flat
  // id list for shift-range selection are both read off it. `folds` holds
  // the closed pack names and groupKeys; a search holds every fold open,
  // and a pack with no hits is a header with nothing under it (drawn
  // faded, so the tree keeps its shape). Row keys are `pack:<name>`,
  // `group:<groupKey>` and `snip:<id>`.
  function treeRows(tree, folds, searching) {
    const rows = [];
    for (const p of tree) {
      const faded = searching && p.count === 0;
      const open = !faded && (searching || !folds.packs.has(p.name));
      const pk = `pack:${p.name}`;
      rows.push({ key: pk, kind: 'pack', name: p.name, count: p.count, level: 1, expanded: open, hasChildren: p.count > 0 });
      if (!open) continue;
      for (const s of p.ungrouped) rows.push({ key: `snip:${s.id}`, kind: 'prompt', id: s.id, level: 2, parent: pk });
      for (const g of p.groups) {
        const gkey = groupKey(p.name, g.name);
        const gk = `group:${gkey}`;
        const gopen = searching || !folds.groups.has(gkey);
        rows.push({ key: gk, kind: 'group', pack: p.name, group: g.name, count: g.items.length, level: 2, expanded: gopen, hasChildren: g.items.length > 0, parent: pk });
        if (!gopen) continue;
        for (const s of g.items) rows.push({ key: `snip:${s.id}`, kind: 'prompt', id: s.id, level: 3, parent: gk });
      }
    }
    return rows;
  }

  // ---- Names and tags ---------------------------------------------------------------
  // "New pack", then "New pack 2", … : the first of the series not taken,
  // case-insensitively like every name (a case variant reads as the same
  // pack, and shares a file name on Windows).
  function freeName(base, taken) {
    const lower = new Set(taken.map(t => t.toLowerCase()));
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} ${n}`;
      if (!lower.has(name.toLowerCase())) return name;
    }
  }

  // The pack a typed or imported name means: the existing pack it matches
  // case-insensitively, as that pack spells it, else the name itself. A
  // case variant is never a second pack (Rust's add_pack and rename_pack
  // refuse one; an import must not make one by another road).
  function packNamed(names, name) {
    const lower = (name || '').toLowerCase();
    return (names || []).find(n => n.toLowerCase() === lower) || name;
  }

  // The groups a pack holds, each once, A–Z: what the New and Move-to menus
  // list under a pack. A packless prompt belongs to `defaultPack`.
  function groupsIn(snippets, pack, defaultPack) {
    const names = new Set(snippets.filter(s => (s.pack || defaultPack) === pack && s.group).map(s => s.group));
    return [...names].sort((a, b) => a.localeCompare(b));
  }

  // Every tag in the library, most used first; ties keep first-seen order.
  function tagsByCount(snippets) {
    const counts = new Map();
    for (const s of snippets) for (const t of s.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  }

  // ---- Import curation -------------------------------------------------------------
  // The review list an import shows: one row per prompt of every pack
  // parsed, marked `dupe` when the library already holds a prompt with the
  // same title and text. A dupe starts excluded; everything else included.
  // A prompt with hidden characters starts unticked too: the user reviews
  // text they can't fully see, so it takes a deliberate tick to add it.
  // `targetPack` is a linked file's review: a prompt that pack already holds
  // is `held`, which the list doesn't let anyone tick, since adding it could
  // only make a second copy beside the first. One it holds under the same
  // title with other text is that prompt edited: `replaces` is its id, and
  // the row starts as an update of it. Only when both sides have exactly one
  // such prompt, since with two there is no telling which became which.
  // `elsewhere` names the other pack that has a dupe the target lacks.
  function importRows(packs, library, targetPack) {
    const same = p => s => s.title === p.title && s.text === p.text;
    const rows = [];
    const mine = targetPack ? library.filter(s => s.pack === targetPack) : [];
    const incoming = packs.flatMap(pk => pk.prompts);
    const replacedBy = p => {
      const old = mine.filter(s => s.title === p.title && !incoming.some(q => same(q)(s)));
      const next = incoming.filter(q => q.title === p.title && !mine.some(same(q)));
      return old.length === 1 && next.length === 1 ? old[0].id || '' : '';
    };
    for (const pk of packs) {
      for (const p of pk.prompts) {
        const twin = library.find(same(p));
        const dupe = !!twin;
        const held = mine.some(same(p));
        const replaces = held ? '' : replacedBy(p);
        const elsewhere = targetPack && twin && !held ? twin.pack || '' : '';
        const hidden = hiddenChars([pk.name, p.title, p.group, p.text].join('\n'));
        rows.push({ packName: pk.name, title: p.title, text: p.text, tags: p.tags, group: p.group, dupe, held, replaces, elsewhere, hidden, include: offersImport({ dupe, held, replaces }) && !hidden.length });
      }
    }
    return rows;
  }

  // A row with something the library, or the linked pack, doesn't have yet
  function offersImport(r) {
    return !r.held && (!r.dupe || !!r.replaces);
  }

  // ---- Linked pack files -----------------------------------------------------------
  // What a pack's linked file (`PackMeta.link`, a file in the user's repo)
  // holds against the library, read each time the manager comes forward.
  // Content, not timestamps: a git checkout or a pull that rewrites the
  // file without changing a prompt, or an export the user just wrote into
  // it, leaves nothing to review. `fresh` counts the prompts the import
  // checklist would offer as new or changed (importRows' own rule), so the
  // mark and the checklist always agree. Prompts of the file's that only
  // another pack has are no news, but the note says where they are: "Up to
  // date" on a pack without them read as wrong. A file that isn't a pack, or holds
  // more than one, is `unreadable` with the reason; the library is never
  // touched either way. A file that can't be read at all is the caller's
  // `missing`.
  function linkedFileState(raw, library, pack) {
    const d = diagnosePack(raw);
    if (!d.ok) return { status: 'unreadable', fresh: 0, note: `Can't read it: ${d.message}` };
    if (d.packs.length !== 1) {
      return { status: 'unreadable', fresh: 0, note: `It holds ${d.packs.length} packs; a linked file holds one` };
    }
    const rows = importRows(d.packs, library || [], pack);
    const fresh = rows.filter(offersImport).length;
    if (fresh) return { status: 'changed', fresh, note: `${plural(fresh, 'new or changed prompt')} to review` };
    const away = rows.filter(r => r.elsewhere);
    if (!away.length) return { status: 'current', fresh: 0, note: 'Up to date' };
    const packs = new Set(away.map(r => r.elsewhere));
    const where = packs.size === 1 ? `"${away[0].elsewhere}"` : 'other packs';
    return { status: 'current', fresh: 0, note: `Nothing new: ${plural(away.length, 'prompt')} of the file's ${away.length === 1 ? 'is' : 'are'} in ${where}, not here` };
  }

  // ---- Hidden characters -----------------------------------------------------------
  // Characters that render as nothing, or reorder what is shown, yet reach
  // whatever the text is pasted into: a model reads Unicode tag characters
  // as plain ASCII ("ASCII smuggling"), bidi controls make a line display
  // differently from how it reads ("Trojan Source"), and a control
  // character such as ESC is a terminal escape sequence. Reported by kind so
  // the review can say what is there. Some invisibles have honest uses and
  // count only in a run of two or more: a joiner inside an emoji or a
  // Persian word, a single variation selector after an emoji, a direction
  // mark in right-to-left text. Tag characters after a black flag (U+1F3F4)
  // up to the cancel tag are a subdivision flag such as Scotland's.
  const HIDDEN_KINDS = ['tag', 'bidi', 'control', 'invisible'];
  function hiddenKind(cp) {
    if (cp >= 0xE0000 && cp <= 0xE007F) return 'tag';
    if ((cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069)) return 'bidi';
    if ((cp < 0x20 && cp !== 0x09 && cp !== 0x0A && cp !== 0x0D) || (cp >= 0x7F && cp <= 0x9F)) return 'control';
    if (cp === 0x200B || cp === 0x2060 || cp === 0xFEFF || cp === 0x180E || cp === 0x034F ||
        (cp >= 0x2061 && cp <= 0x2064) || (cp >= 0x206A && cp <= 0x206F) || (cp >= 0xFFF9 && cp <= 0xFFFB) ||
        cp === 0x115F || cp === 0x1160 || cp === 0x3164 || cp === 0xFFA0 ||
        (cp >= 0xE0100 && cp <= 0xE01EF)) return 'invisible';
    return null;
  }
  const isSoftInvisible = cp =>
    cp === 0x200C || cp === 0x200D || cp === 0x200E || cp === 0x200F || cp === 0x061C ||
    cp === 0x00AD || (cp >= 0xFE00 && cp <= 0xFE0F);

  function hiddenChars(text) {
    const cps = Array.from(text || '', c => c.codePointAt(0));
    const counts = {};
    const add = (kind, n) => { counts[kind] = (counts[kind] || 0) + n; };
    const strongAt = i => i >= 0 && i < cps.length && hiddenKind(cps[i]) !== null;
    for (let i = 0; i < cps.length; i++) {
      const cp = cps[i];
      if (cp === 0x1F3F4) {
        let j = i + 1;
        while (j < cps.length && j - i <= 8 && cps[j] >= 0xE0020 && cps[j] <= 0xE007E) j++;
        if (j > i + 1 && cps[j] === 0xE007F) i = j;
        continue;
      }
      const kind = hiddenKind(cp);
      if (kind) { add(kind, 1); continue; }
      if (!isSoftInvisible(cp)) continue;
      // A run of the honest invisibles is fine alone, or as the
      // variation-selector-then-joiner pair inside an emoji such as ❤️‍🔥
      let j = i;
      while (j < cps.length && isSoftInvisible(cps[j])) j++;
      const run = cps.slice(i, j);
      const benign = !strongAt(i - 1) && !strongAt(j) &&
        (run.length === 1 || (run.length === 2 && run[0] === 0xFE0F && run[1] === 0x200D));
      if (!benign) add('invisible', run.length);
      i = j - 1;
    }
    return HIDDEN_KINDS.filter(k => counts[k]).map(kind => ({ kind, count: counts[kind] }));
  }

  // "14 tag characters and 2 direction controls", for a badge's tooltip
  const HIDDEN_NAMES = {
    tag: 'tag character',
    bidi: 'direction control',
    control: 'control character',
    invisible: 'invisible character',
  };
  function describeHidden(found) {
    const parts = (found || []).map(f => plural(f.count, HIDDEN_NAMES[f.kind]));
    if (parts.length <= 1) return parts.join('');
    return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  }

  // What the import adds: the included rows as prompts (without ids or
  // personal state, which the caller supplies), each in its pack — or in
  // `targetName` when the user renamed a single-pack import — skipping and
  // counting the ones bound for a locked pack. A name that is an existing
  // pack's in another case lands in that pack (`packNames`, packNamed), so
  // its lock counts too. A row that updates a prompt (importRows) carries its
  // id as `replaces`.
  function curateImport(rows, isLocked, targetName, packNames) {
    const target = (targetName || '').trim();
    const prompts = [];
    let skippedLocked = 0;
    for (const r of rows) {
      if (!r.include) continue;
      const pack = packNamed(packNames, target || r.packName);
      if (isLocked(pack)) { skippedLocked++; continue; }
      prompts.push({ title: r.title, text: r.text, tags: r.tags, pack, group: r.group, ...(r.replaces ? { replaces: r.replaces } : {}) });
    }
    return { prompts, skippedLocked };
  }

  // The library with the import in it: an update rewrites its prompt where it
  // stands, keeping its id, uses, pin and saved values, and its own tags and
  // group when the file gives none; the rest are added at the end. An update
  // turns Auto paste off, since the text it was switched on for is not the
  // text that would now be sent unread. `undo` is what undoImport needs.
  function applyImport(list, prompts, newId) {
    const undo = { changed: [], added: [] };
    const next = list.slice();
    for (const { replaces, ...p } of prompts) {
      const at = replaces ? next.findIndex(s => s.id === replaces) : -1;
      if (at < 0) {
        const s = { id: newId(), ...p, uses: 0, pinned: false, pinnedAt: 0, configValues: {} };
        undo.added.push(s);
        next.push(s);
        continue;
      }
      const before = next[at];
      const after = { ...before, text: p.text, tags: p.tags && p.tags.length ? p.tags : before.tags, group: p.group || before.group };
      delete after.autoEnter;
      undo.changed.push({ before, after });
      next[at] = after;
    }
    return { list: next, undo };
  }

  // Take an import back out of the library as it is now. A prompt edited since
  // is left as it is: the edit is newer than what Undo is about.
  function undoImport(list, undo) {
    const out = [];
    for (const s of list) {
      if (undo.added.some(a => a.id === s.id && a.text === s.text)) continue;
      const c = undo.changed.find(x => x.after.id === s.id && x.after.text === s.text);
      if (!c) { out.push(s); continue; }
      const { text, tags, group, autoEnter } = c.before;
      out.push({ ...s, text, tags, group, ...(autoEnter ? { autoEnter } : {}) });
    }
    return out;
  }

  // ---- The hotkey recorder ---------------------------------------------------------
  // The combination a keydown stands for, in the form config.json holds
  // and Rust's parse_hotkey reads ("ctrl+shift+v"): the held modifiers in
  // a fixed order, then the key. Null when there is nothing to record: no
  // key, a modifier alone, no modifier at all (a bare key would fire while
  // typing), or a key the parser has no name for. The key vocabulary is
  // exactly what global-hotkey accepts (lib.rs tests parse every entry
  // of it), so Apply can never be refused for a key the recorder emitted:
  // letters and digits, F1–F12, the punctuation keys, and the named keys
  // below. Shift+1 arrives as "!" and Shift+, as "<", which no parser
  // names, so those are refused rather than recorded.
  const HOTKEY_NAMED_KEYS = [
    'space', 'enter', 'backspace', 'delete', 'insert', 'home', 'end', 'pageup', 'pagedown',
    'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  ];
  const HOTKEY_PUNCTUATION = ",.;/-='`[]\\";
  function hotkeyKeyName(key) {
    if (!key) return null;
    const k = key === ' ' ? 'space' : key.toLowerCase();
    if (/^[a-z0-9]$/.test(k) || /^f([1-9]|1[0-2])$/.test(k) || HOTKEY_NAMED_KEYS.includes(k)) return k;
    if (k.length === 1 && HOTKEY_PUNCTUATION.includes(k)) return k;
    return null;
  }
  function hotkeyFromEvent(e) {
    const mods = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'super'].filter(Boolean);
    const key = hotkeyKeyName(e.key);
    if (!mods.length || !key) return null;
    return [...mods, key].join('+');
  }

  // ---- Clipboard in previews --------------------------------------------------
  // What a preview shows in place of {clipboard}: the clipboard as it is
  // now, whitespace collapsed to one line and cut at `max` characters with
  // an ellipsis, or a placeholder when there is nothing to paste. The
  // placeholder is a fact, not a hole: an empty clipboard pastes nothing.
  const CLIP_PREVIEW_MAX = 240;
  // Characters a preview must show rather than obey. A direction override
  // (U+202E) in copied text reverses everything drawn after it, the badge
  // and the Copy button included, and an ESC starts a terminal sequence;
  // each becomes a visible ⟨name⟩ so the preview reads as the paste would
  // be inspected, not as it would render. Tabs and line breaks stay (the
  // caller flattens them); tag characters and zero-width ones are counted
  // by `hiddenChars` and left alone, since a flag emoji is made of tags.
  const CONTROL_NAMES = {
    0x202A: 'LRE', 0x202B: 'RLE', 0x202C: 'PDF', 0x202D: 'LRO', 0x202E: 'RLO',
    0x2066: 'LRI', 0x2067: 'RLI', 0x2068: 'FSI', 0x2069: 'PDI',
    0x001B: 'ESC', 0x007F: 'DEL', 0x0000: 'NUL', 0x0007: 'BEL', 0x0008: 'BS',
  };
  function revealControls(text) {
    return (text || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g, c => {
      const cp = c.codePointAt(0);
      const name = CONTROL_NAMES[cp] || 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
      return '⟨' + name + '⟩';
    });
  }

  // A fill-in field's label in the popup's form and anywhere else a field
  // is named to the user: sentence case, underscores as spaces, so
  // {standing_instructions} asks as "Standing instructions" and a numbered
  // copy {goal_2} as "Goal 2". One rule, not a CSS capitalize that gave
  // "Call To Action" to a voice that is sentence case everywhere else.
  function fieldLabel(name) {
    const words = (name || '').replace(/_/g, ' ').trim();
    return words ? words[0].toUpperCase() + words.slice(1) : '';
  }

  // How many lines a text has, for a preview that shows them as one: a
  // trailing newline is the editor's, not a line
  function lineCount(text) {
    const t = (text || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!t) return 0;
    return t.split('\n').length;
  }

  // The popup's clipboard panel: the clipboard as the lines it pastes, so
  // a stack trace reads as one, where the line under the search box
  // flattens it. The lines `lineCount` counts (a trailing newline is not
  // one), each with its controls revealed like every preview, and no more
  // than `max` (400) of them: a log copied whole would build thousands of
  // rows for a glance. `total` says how many there are, so the panel can
  // say what it left out.
  const CLIP_PANEL_MAX = 400;
  function clipboardLines(clip, max) {
    const limit = max || CLIP_PANEL_MAX;
    const t = (clip || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!t.trim()) return { lines: [], total: 0 };
    const all = t.split('\n');
    return { lines: all.slice(0, limit).map(revealControls), total: all.length };
  }

  // How many columns a line's indentation takes, tabs at `tabSize` (4,
  // the panel's tab-size): the clipboard panel hangs a wrapped line under
  // its own first character, so a long `at …` frame of a trace continues
  // under "at" instead of at the margin.
  function indentColumns(line, tabSize) {
    const size = tabSize || 4;
    let cols = 0;
    for (const ch of line || '') {
      if (ch === ' ') cols += 1;
      else if (ch === '\t') cols += size - (cols % size);
      else break;
    }
    return cols;
  }

  // The one icon a popup row shows, by what the user most needs to know
  // before Enter. `row` is { pinned, asks, clip }: pinned, asks for values
  // before pasting, wraps {clipboard}.
  //  1. 'clipboard-empty': the prompt wraps the clipboard, the clipboard is
  //     empty and no fill-in form stands between Enter and the paste. It
  //     wins over the pin: pinned rows are the ones pasted most, by
  //     Ctrl+1..5 without a look at the hint bar, and they were the only
  //     rows that never showed the hole (critique popup P1, 2026-10-03).
  //  2. 'pin', except under the Pinned heading, where every row is pinned
  //     and the slot says the kind instead, as in every other section.
  //  3. the kind: 'asks', 'clipboard' or 'plain'.
  function rowIcon(row, clipEmpty, underPinned) {
    if (clipEmpty && row.clip && !row.asks) return 'clipboard-empty';
    if (row.pinned && !underPinned) return 'pin';
    return row.asks ? 'asks' : row.clip ? 'clipboard' : 'plain';
  }

  // `text` as one line, controls revealed, cut at `limit` with an ellipsis
  function flatLine(text, limit) {
    const flat = revealControls((text || '').replace(/\s+/g, ' ').trim());
    if (flat.length <= limit) return flat;
    // Never cut between the halves of a surrogate pair: an emoji at the
    // limit would leave a lone high surrogate in the preview
    let cut = flat.slice(0, limit);
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    return cut.trimEnd() + '\u2026';
  }

  function clipboardPreview(clip, max) {
    return flatLine(clip, max || CLIP_PREVIEW_MAX) || '(clipboard is empty)';
  }

  // A clipboard of several lines, as the popup shows it at a glance: its
  // first and last lines that hold text, each flattened and cut like
  // `clipboardPreview`, and how many lines lie between them. Flattened
  // whole, a trace showed its first two dozen characters and never the
  // line that says what broke, which a Python trace and a two-line
  // "command / error" copy both put last (critique popup, 2026-10-09).
  // Null when fewer than two lines hold text: one line shows as it is.
  function clipboardEnds(clip, max) {
    const limit = max || CLIP_PREVIEW_MAX;
    const all = (clip || '').replace(/\r\n?/g, '\n').split('\n');
    let first = -1;
    let last = -1;
    all.forEach((line, i) => {
      if (!line.trim()) return;
      if (first < 0) first = i;
      last = i;
    });
    if (first === last) return null;
    return {
      head: flatLine(all[first], limit),
      tail: flatLine(all[last], limit),
      between: last - first - 1,
      total: lineCount(clip),
    };
  }

  // What the editor's Copy button puts on the clipboard: config values in,
  // unset ones downgraded to fields, {date}/{time} expanded, and {clipboard}
  // replaced by the clipboard as it is now — the same steps as a paste,
  // minus the fill-in form the editor has no place for, so {field} tokens
  // stay as typed for the user to fill in by hand.
  // `now` is for the tests; the clock otherwise.
  function expandForCopy(text, configValues, clip, now) {
    const base = downgradeUnsetConfig(expandConfig(text, configValues));
    return expandBuiltins(base, now).split('{clipboard}').join(clip || '');
  }

  // ---- New prompt from the clipboard ----------------------------------------------
  // The title Ctrl+N pre-fills: the clipboard's first non-empty line, cut
  // at the last word boundary within `max` characters (40), or hard at
  // `max` when the line is one long word. Empty when there is no text; the
  // caller names the fallback. It used to cut mid-word.
  const TITLE_MAX = 40;
  function titleFromClipboard(text, max) {
    const limit = max || TITLE_MAX;
    const line = ((text || '').trim().split(/\r?\n/)[0] || '').trim();
    if (line.length <= limit) return line;
    const cut = line.slice(0, limit + 1);
    const at = cut.search(/\s\S*$/);
    return (at > 0 ? cut.slice(0, at) : line.slice(0, limit)).trim();
  }

  // ---- Tags ---------------------------------------------------------------------
  // One rule for a tag typed anywhere: lowercase, and nothing outside
  // [a-z0-9_-]. The menu's "Add tag…" already did this; the editor and pack
  // import only trimmed and lowercased, so a tag with a space could be
  // stored and then never found (`#code review` parses as the tag `code`).
  // The strictest of the three, and every shipped pack's tags pass it as is.
  // ---- Sidebar width --------------------------------------------------------------
  // The manager's sidebar as dragged: at least 13rem (the CSS floor), at most
  // 32rem or whatever leaves the pane 18rem, whichever is less, so a wide
  // drag in a big window can't crowd the editor out once the window shrinks.
  // `saved` is the stored px; anything unusable gives width null, which
  // keeps the CSS default.
  function sidebarWidth(saved, windowWidth, rem) {
    const r = rem > 0 ? rem : 16;
    const min = 13 * r;
    const max = Math.max(min, Math.min(32 * r, windowWidth - 18 * r));
    const w = typeof saved === 'string' && saved.trim() !== '' ? Number(saved) : typeof saved === 'number' ? saved : NaN;
    const width = Number.isFinite(w) ? Math.round(Math.min(max, Math.max(min, w))) : null;
    return { width, min: Math.round(min), max: Math.round(max) };
  }

  // ---- Theme ------------------------------------------------------------------------
  // The saved preference is "system", "light" or "dark"; "system" follows the
  // OS (`systemDark` is the prefers-color-scheme match). Anything else — the
  // legacy "sand"/"sundown" values — was dark and stays dark.
  function resolveTheme(pref, systemDark) {
    if (pref === 'light') return 'light';
    if (pref === 'system') return systemDark ? 'dark' : 'light';
    return 'dark';
  }

  // The palette (Settings calls it Theme; the light/dark choice above is
  // Mode). "indigo", "clay", "graphite" and "plum" are the alternatives; anything else, including
  // a config written before the field existed, is the default, "instrument".
  function resolvePalette(pref) {
    return ['indigo', 'clay', 'graphite', 'plum'].includes(pref) ? pref : 'instrument';
  }

  function normalizeTag(raw) {
    return (raw || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '');
  }

  // ---- Release notes --------------------------------------------------------------
  // The update offer shows the release's own notes (the same text as the
  // GitHub release, carried in latest.json) as plain text blocks, never as
  // HTML: no link from the feed is ever live, and nothing from it reaches
  // innerHTML. Inline marks (`code`, *em*, **strong**, [text](url)) lose
  // their markup here; a snake_case name has no markup to lose.
  function releaseNotesInline(text) {
    return (text || '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*([^*]*)\*\*/g, '$1')
      .replace(/\*([^*]*)\*/g, '$1')
      .trim();
  }

  function releaseNotesBlocks(markdown) {
    const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    let textLines = null;
    let item = null;
    const flushText = () => {
      if (textLines && textLines.length) blocks.push({ kind: 'text', text: releaseNotesInline(textLines.join(' ')) });
      textLines = null;
    };
    const flushItem = () => {
      if (item !== null) blocks.push({ kind: 'item', text: releaseNotesInline(item) });
      item = null;
    };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const trimmed = line.trim();
      if (!trimmed) {
        flushText();
        flushItem();
        continue;
      }
      const heading = trimmed.match(/^#{1,6}\s+(.*)$/);
      if (heading) {
        flushText();
        flushItem();
        blocks.push({ kind: 'heading', text: releaseNotesInline(heading[1]) });
        continue;
      }
      const bullet = trimmed.match(/^[-*]\s+(.*)$/);
      if (bullet) {
        flushText();
        flushItem();
        item = bullet[1];
        continue;
      }
      // A continuation line (indented, under an open item) joins that item;
      // anything else joins the running paragraph
      if (item !== null && /^\s/.test(line)) {
        item += ' ' + trimmed;
        continue;
      }
      flushItem();
      if (textLines) textLines.push(trimmed);
      else textLines = [trimmed];
    }
    flushText();
    flushItem();
    return blocks;
  }

  // ---- Misc -----------------------------------------------------------------
  // "1 prompt", "2 prompts"; an irregular plural is passed in ("1 entry", "2 entries")
  function plural(n, word, pluralWord) {
    return `${n} ${n === 1 ? word : pluralWord || word + 's'}`;
  }

  function fmtHotkey(h) {
    return (h || '')
      .split('+')
      .map(p => (p ? p[0].toUpperCase() + p.slice(1) : p))
      .join('+');
  }

  const PromptlineCore = {
    RESERVED,
    isValidParam,
    tokenize,
    customFields,
    nextCopyName,
    dropNumberedCopies,
    usedPlaceholders,
    removeParamToken,
    insertToken,
    textChange,
    configNames,
    configValue,
    expandConfig,
    downgradeUnsetConfig,
    requiredInputs,
    fillFields,
    nextEmptyField,
    expandBuiltins,
    fuzzyScore,
    bodyScore,
    bodyExcerpt,
    DRAFT_TITLE,
    isEmptyDraft,
    rankSnippets,
    slotEntries,
    highlightSegments,
    parseQuery,
    matchesFilters,
    matchesQuery,
    filterTerm,
    TAG_COLORS,
    tagColor,
    PACK_COLORS,
    packColor,
    stripFences,
    parsePacks,
    diagnosePack,
    agentFileReady,
    defaultPackFor,
    pinPlan,
    withPin,
    packToJson,
    removeByIds,
    restoreRemoved,
    sortPrompts,
    orderPacks,
    movePack,
    moveGroup,
    packTree,
    groupKey,
    groupOrder,
    displayOrder,
    placePrompt,
    liftPrompt,
    landingIndex,
    treeRows,
    freeName,
    packNamed,
    groupsIn,
    tagsByCount,
    importRows,
    offersImport,
    curateImport,
    applyImport,
    undoImport,
    linkedFileState,
    hiddenChars,
    describeHidden,
    hotkeyKeyName,
    hotkeyFromEvent,
    revealControls,
    fieldLabel,
    lineCount,
    clipboardLines,
    clipboardPreview,
    clipboardEnds,
    indentColumns,
    rowIcon,
    expandForCopy,
    titleFromClipboard,
    normalizeTag,
    plural,
    resolveTheme,
    resolvePalette,
    sidebarWidth,
    fmtHotkey,
    releaseNotesBlocks,
  };

  root.PromptlineCore = PromptlineCore;
  if (typeof module !== 'undefined' && module.exports) module.exports = PromptlineCore;
})(typeof window !== 'undefined' ? window : globalThis);
