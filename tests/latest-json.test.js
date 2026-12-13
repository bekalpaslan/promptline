const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const load = () => import('../scripts/latest-json.mjs');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'latest-json.mjs');

// A .sig as `tauri build` writes it: base64 of minisign's four lines
const sig = (version, label = 'key', comment = `timestamp:1\tfile:app.exe\tversion:${version}`) =>
  Buffer.from(`untrusted comment: signature from tauri secret key\n${label}\ntrusted comment: ${comment}\nglobal\n`).toString('base64');

// A pub date as the CLI writes it, `new Date().toISOString()`
const DATE = '2026-10-01T12:00:00.000Z';

// ---- buildFeed --------------------------------------------------------

test('buildFeed with both signatures uses the installer-specific keys and versioned urls', async () => {
  const { buildFeed } = await load();
  const feed = buildFeed({
    version: '0.2.17',
    notes: 'Notes.',
    pubDate: '2026-10-01T12:00:00.000Z',
    signatures: { nsis: `${sig('0.2.17', 'nsis')}\n`, msi: `${sig('0.2.17', 'msi')}\n` },
  });
  assert.deepEqual(feed, {
    version: '0.2.17',
    notes: 'Notes.',
    pub_date: '2026-10-01T12:00:00.000Z',
    platforms: {
      'windows-x86_64-nsis': {
        signature: sig('0.2.17', 'nsis'),
        url: 'https://github.com/bekalpaslan/promptline/releases/download/v0.2.17/Promptline_0.2.17_x64-update.exe',
      },
      'windows-x86_64-msi': {
        signature: sig('0.2.17', 'msi'),
        url: 'https://github.com/bekalpaslan/promptline/releases/download/v0.2.17/Promptline_0.2.17_x64-update.msi',
      },
    },
  });
});

test('buildFeed urls are versioned, never latest/download', async () => {
  const { buildFeed } = await load();
  const feed = buildFeed({
    version: '0.2.17',
    notes: '',
    pubDate: '2026-10-01T12:00:00.000Z',
    signatures: { nsis: sig('0.2.17') },
  });
  for (const p of Object.values(feed.platforms)) {
    assert.ok(!p.url.includes('latest/download'), p.url);
    assert.ok(p.url.includes('/releases/download/v0.2.17/'), p.url);
  }
});

test('buildFeed with only nsis omits the msi key', async () => {
  const { buildFeed } = await load();
  const feed = buildFeed({
    version: '0.2.17',
    notes: '',
    pubDate: '2026-10-01T12:00:00.000Z',
    signatures: { nsis: sig('0.2.17') },
  });
  assert.deepEqual(Object.keys(feed.platforms), ['windows-x86_64-nsis']);
});

test('buildFeed throws when signatures.nsis is missing or empty', async () => {
  const { buildFeed } = await load();
  assert.throws(() => buildFeed({ version: '0.2.17', notes: '', pubDate: DATE, signatures: {} }));
  assert.throws(() => buildFeed({ version: '0.2.17', notes: '', pubDate: DATE, signatures: { nsis: '   ' } }));
});

test('buildFeed throws when the version is not X.Y.Z or X.Y.Z-pre', async () => {
  const { buildFeed } = await load();
  assert.throws(() => buildFeed({ version: 'v0.2.17', notes: '', pubDate: DATE, signatures: { nsis: sig('v0.2.17') } }));
  assert.throws(() => buildFeed({ version: '0.2', notes: '', pubDate: DATE, signatures: { nsis: sig('0.2') } }));
  // a pre-release suffix is allowed
  const { buildFeed: bf } = await load();
  assert.doesNotThrow(() => bf({ version: '0.3.0-pre.1', notes: '', pubDate: DATE, signatures: { nsis: sig('0.3.0-pre.1') } }));
});

test('buildFeed echoes version and pub_date verbatim', async () => {
  const { buildFeed } = await load();
  const feed = buildFeed({ version: '1.2.3', notes: 'n', pubDate: '2026-01-01T00:00:00.000Z', signatures: { nsis: sig('1.2.3') } });
  assert.equal(feed.version, '1.2.3');
  assert.equal(feed.pub_date, '2026-01-01T00:00:00.000Z');
});

test('buildFeed baseUrl override is used verbatim, with only the given keys', async () => {
  const { buildFeed } = await load();
  const feed = buildFeed({
    version: '9.9.9',
    notes: '',
    pubDate: DATE,
    signatures: { nsis: sig('9.9.9') },
    baseUrl: 'http://127.0.0.1:8765/',
  });
  assert.deepEqual(Object.keys(feed.platforms), ['windows-x86_64-nsis']);
  assert.equal(feed.platforms['windows-x86_64-nsis'].url, 'http://127.0.0.1:8765/Promptline_9.9.9_x64-update.exe');
});

// ---- the pub date (audit A1, A1-L7) --------------------------------------

test("buildFeed refuses a pub date that isn't an RFC 3339 date-time with an offset (A1-L7)", async () => {
  const { buildFeed } = await load();
  const input = { version: '1.2.3', notes: '', signatures: { nsis: sig('1.2.3') } };
  for (const pubDate of [
    undefined,
    'x',
    '2026-12-07', // a date alone: the audit's failure, which every copy's check fails to read
    '2026-12-07T01:04:07', // no offset
    'Mon, 07 Dec 2026 01:04:07 GMT', // toUTCString, not toISOString
    '2026-02-29T00:00:00Z', // no such day in 2026
    '2026-12-07T24:00:00Z',
    '2026-12-07T01:04:07+24:00', // an offset hour the plugin refuses
  ]) {
    assert.throws(() => buildFeed({ ...input, pubDate }), /RFC 3339/, String(pubDate));
  }
  for (const pubDate of ['2026-12-07T01:04:07.911Z', '2026-12-07T02:04:07+01:00', '2026-12-06T20:04:07-05:00', '2024-02-29T00:00:00Z']) {
    assert.doesNotThrow(() => buildFeed({ ...input, pubDate }), pubDate);
  }
});

// ---- the signed version (fresh-eyes 2026-11-02, P1d) --------------------

test('signedVersion reads the version out of the trusted comment', async () => {
  const { signedVersion } = await load();
  assert.equal(signedVersion(sig('1.2.3')), '1.2.3');
  assert.equal(signedVersion(`${sig('1.2.3')}\n`), '1.2.3');
  assert.equal(signedVersion(sig('', 'key', 'timestamp:1\tfile:app.exe')), null);
  // A file named like the field is not the field
  assert.equal(signedVersion(sig('', 'key', 'timestamp:1\tfile:app-version:2.exe')), null);
  assert.equal(signedVersion('not a signature'), null);
});

test('buildFeed refuses a signature that names no version, as 0.2.17 to 0.2.25 did', async () => {
  const { buildFeed } = await load();
  const legacy = sig('', 'key', 'timestamp:1\tfile:app.exe');
  const input = { version: '1.2.3', notes: '', pubDate: DATE };
  assert.throws(() => buildFeed({ ...input, signatures: { nsis: legacy } }), /nsis signature names no version/);
  assert.throws(() => buildFeed({ ...input, signatures: { nsis: sig('1.2.3'), msi: legacy } }), /msi signature names no version/);
});

test('buildFeed refuses a signature made for another version', async () => {
  const { buildFeed } = await load();
  assert.throws(
    () => buildFeed({ version: '1.2.3', notes: '', pubDate: DATE, signatures: { nsis: sig('1.2.2') } }),
    /names version 1\.2\.2, not 1\.2\.3/,
  );
});

// ---- the -update copies (fresh-eyes 2026-11-02, P1a) --------------------

test('updateNames names copies snapshot.mjs counts as kept, and the feed links only those', async () => {
  const { assetNames, buildFeed, updateNames } = await load();
  const { classifyAsset } = await import('../scripts/snapshot.mjs');
  const names = updateNames('0.2.28');
  assert.deepEqual(names, {
    nsis: 'Promptline_0.2.28_x64-update.exe',
    msi: 'Promptline_0.2.28_x64-update.msi',
  });
  assert.equal(classifyAsset(names.nsis), 'kept');
  assert.equal(classifyAsset(names.msi), 'kept');

  const feed = buildFeed({
    version: '0.2.28',
    notes: '',
    pubDate: DATE,
    signatures: { nsis: sig('0.2.28', 'nsis'), msi: sig('0.2.28', 'msi') },
  });
  const urls = JSON.stringify(feed.platforms);
  for (const installer of Object.values(assetNames('0.2.28'))) {
    assert.ok(!urls.includes(installer), `the feed must not link ${installer}: a package manager fetches it too`);
  }
});

// ---- the published feed (audit A1, A1-L6) --------------------------------

// site/latest.json must be the feed buildFeed writes for its own version: one
// key per installer (an install whose key is missing gets TargetsNotFound from
// every check, up to date or not), each url the versioned -update copy, each
// signature naming the version, and a pub date the plugin can read. The
// release step writes it; this catches a hand edit, which the guard hook stops
// only in a Claude session.
async function assertPublishedFeed(feed) {
  const { buildFeed, PLATFORM_KEYS } = await load();
  const platforms = feed.platforms ?? {};
  assert.deepEqual(Object.keys(platforms).sort(), Object.values(PLATFORM_KEYS).sort(), 'one platform key per installer');
  const signatures = { nsis: platforms[PLATFORM_KEYS.nsis].signature, msi: platforms[PLATFORM_KEYS.msi].signature };
  // buildFeed refuses a pub date the plugin can't read and a signature for
  // another version; the comparison catches every url it wouldn't write
  assert.deepEqual(feed, buildFeed({ version: feed.version, notes: feed.notes, pubDate: feed.pub_date, signatures }));
}

test('the published feed is the one buildFeed writes for its version: both installer keys, the versioned -update urls, an RFC 3339 pub date (A1-L6)', async () => {
  await assertPublishedFeed(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'site', 'latest.json'), 'utf8')));
});

test("the published-feed check fails on no platforms, a missing installer key, a url that isn't the versioned -update copy, or a bad pub date (A1-L6)", async () => {
  const { assetNames, buildFeed, PLATFORM_KEYS, REPO, updateNames } = await load();
  const good = buildFeed({
    version: '0.2.33',
    notes: 'Notes.',
    pubDate: DATE,
    signatures: { nsis: sig('0.2.33', 'nsis'), msi: sig('0.2.33', 'msi') },
  });
  await assertPublishedFeed(good);

  const { nsis, msi } = PLATFORM_KEYS;
  const releases = `https://github.com/${REPO}/releases`;
  const breaks = {
    'no platforms': (f) => { f.platforms = {}; },
    'no msi key': (f) => { delete f.platforms[msi]; },
    'no nsis key': (f) => { delete f.platforms[nsis]; },
    'a latest/download url': (f) => { f.platforms[nsis].url = `${releases}/latest/download/${updateNames('0.2.33').nsis}`; },
    'the installer, not its -update copy': (f) => { f.platforms[nsis].url = `${releases}/download/v0.2.33/${assetNames('0.2.33').nsis}`; },
    "another version's copy": (f) => { f.platforms[msi].url = `${releases}/download/v0.2.32/${updateNames('0.2.32').msi}`; },
    'a date alone': (f) => { f.pub_date = '2026-12-07'; },
  };
  for (const [name, breakIt] of Object.entries(breaks)) {
    const feed = structuredClone(good);
    breakIt(feed);
    // the check's own failure, not a crash inside it
    await assert.rejects(assertPublishedFeed(feed), (e) => e instanceof assert.AssertionError || /^latest-json:/.test(e.message), name);
  }
});

// ---- feedNotes ----------------------------------------------------------

test('feedNotes drops ### Install and everything after it', async () => {
  const { feedNotes } = await load();
  const md = 'Lead sentence.\n\n### Changes\n- a thing\n\n### Install\n\n`setup.exe`. SmartScreen warns.\n';
  const notes = feedNotes(md);
  assert.ok(notes.includes('Lead sentence.'));
  assert.ok(notes.includes('### Changes'));
  assert.ok(!notes.includes('### Install'));
  assert.ok(!notes.includes('SmartScreen'));
  assert.equal(notes, notes.trim());
});

test('feedNotes cuts at the closing ### Install, not at an earlier section of that name', async () => {
  const { feedNotes } = await load();
  const md = 'Lead.\n\n### Install\n- on winget\n\n### Updates\n- a thing\n\n### Install\n\n`setup.exe`.\n';
  assert.equal(feedNotes(md), 'Lead.\n\n### Install\n- on winget\n\n### Updates\n- a thing');
});

// ---- assetNames -----------------------------------------------------------

test('assetNames names the nsis and msi installers for a version', async () => {
  const { assetNames } = await load();
  assert.deepEqual(assetNames('0.2.17'), {
    nsis: 'Promptline_0.2.17_x64-setup.exe',
    msi: 'Promptline_0.2.17_x64_en-US.msi',
  });
});

// ---- CLI --------------------------------------------------------------

function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latest-json-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('CLI writes the expected feed from a temp bundle dir', () => {
  withTmp((dir) => {
    fs.mkdirSync(path.join(dir, 'nsis'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'msi'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nsis', 'Promptline_9.9.9_x64-setup.exe.sig'), `${sig('9.9.9', 'nsis')}\n`);
    fs.writeFileSync(path.join(dir, 'msi', 'Promptline_9.9.9_x64_en-US.msi.sig'), `${sig('9.9.9', 'msi')}\n`);
    fs.writeFileSync(path.join(dir, 'notes.md'), 'Lead.\n\n### Install\nignored\n');
    const out = path.join(dir, 'latest.json');

    const result = spawnSync(process.execPath, [
      SCRIPT,
      '--version', '9.9.9',
      '--notes', path.join(dir, 'notes.md'),
      '--bundle-dir', dir,
      '--out', out,
      '--pub-date', '2026-10-01T12:00:00.000Z',
    ]);

    assert.equal(result.status, 0, result.stderr.toString());
    const written = fs.readFileSync(out, 'utf8');
    assert.ok(written.endsWith('\n'));
    const feed = JSON.parse(written);
    assert.equal(feed.version, '9.9.9');
    assert.equal(feed.notes, 'Lead.');
    assert.deepEqual(Object.keys(feed.platforms), ['windows-x86_64-nsis', 'windows-x86_64-msi']);
    assert.equal(feed.platforms['windows-x86_64-nsis'].signature, sig('9.9.9', 'nsis'));
  });
});

test('CLI reads notes written by PowerShell 5.1 redirection (UTF-16 LE with BOM)', () => {
  withTmp((dir) => {
    fs.mkdirSync(path.join(dir, 'nsis'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'msi'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nsis', 'Promptline_9.9.9_x64-setup.exe.sig'), `${sig('9.9.9', 'nsis')}\n`);
    fs.writeFileSync(path.join(dir, 'msi', 'Promptline_9.9.9_x64_en-US.msi.sig'), `${sig('9.9.9', 'msi')}\n`);
    fs.writeFileSync(
      path.join(dir, 'notes.md'),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Lead.\r\n\r\n### Changes\r\n- a\r\n\r\n### Install\r\nignored\r\n', 'utf16le')]),
    );
    const out = path.join(dir, 'latest.json');
    const result = spawnSync(process.execPath, [SCRIPT, '--version', '9.9.9', '--notes', path.join(dir, 'notes.md'), '--bundle-dir', dir, '--out', out]);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).notes, 'Lead.\n\n### Changes\n- a');
  });
});

test('CLI exits non-zero and writes nothing when a .sig names no version', () => {
  withTmp((dir) => {
    fs.mkdirSync(path.join(dir, 'nsis'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'msi'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nsis', 'Promptline_9.9.9_x64-setup.exe.sig'), `${sig('9.9.9')}\n`);
    fs.writeFileSync(path.join(dir, 'msi', 'Promptline_9.9.9_x64_en-US.msi.sig'), `${sig('', 'key', 'timestamp:1\tfile:app.msi')}\n`);
    fs.writeFileSync(path.join(dir, 'notes.md'), 'Lead.\n');
    const out = path.join(dir, 'latest.json');

    const result = spawnSync(process.execPath, [SCRIPT, '--version', '9.9.9', '--notes', path.join(dir, 'notes.md'), '--bundle-dir', dir, '--out', out]);

    assert.equal(result.status, 1);
    assert.ok(result.stderr.toString().includes('--app-version 9.9.9'));
    assert.ok(!fs.existsSync(out));
  });
});

test('CLI exits non-zero and names the missing file when the msi .sig is absent', () => {
  withTmp((dir) => {
    fs.mkdirSync(path.join(dir, 'nsis'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'nsis', 'Promptline_9.9.9_x64-setup.exe.sig'), `${sig('9.9.9', 'nsis')}\n`);
    fs.writeFileSync(path.join(dir, 'notes.md'), 'Lead.\n');
    const out = path.join(dir, 'latest.json');

    const result = spawnSync(process.execPath, [
      SCRIPT,
      '--version', '9.9.9',
      '--notes', path.join(dir, 'notes.md'),
      '--bundle-dir', dir,
      '--out', out,
    ]);

    assert.notEqual(result.status, 0);
    const stderr = result.stderr.toString();
    assert.ok(stderr.includes('missing'));
    assert.ok(stderr.includes('x64_en-US.msi.sig'));
    assert.ok(!fs.existsSync(out));
  });
});

// A bundle dir with both 9.9.9 signatures and a notes file; returns the notes path
function writeBundle(dir) {
  fs.mkdirSync(path.join(dir, 'nsis'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'msi'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'nsis', 'Promptline_9.9.9_x64-setup.exe.sig'), `${sig('9.9.9', 'nsis')}\n`);
  fs.writeFileSync(path.join(dir, 'msi', 'Promptline_9.9.9_x64_en-US.msi.sig'), `${sig('9.9.9', 'msi')}\n`);
  fs.writeFileSync(path.join(dir, 'notes.md'), 'Lead.\n');
  return path.join(dir, 'notes.md');
}

test("CLI exits non-zero and writes nothing when the pub date isn't RFC 3339 (A1-L7)", () => {
  withTmp((dir) => {
    const notes = writeBundle(dir);
    const out = path.join(dir, 'latest.json');
    const result = spawnSync(process.execPath, [
      SCRIPT, '--version', '9.9.9', '--notes', notes, '--bundle-dir', dir, '--out', out, '--pub-date', '2026-12-07',
    ]);
    assert.equal(result.status, 1);
    assert.match(result.stderr.toString(), /RFC 3339/);
    assert.ok(!fs.existsSync(out));
  });
});

test('CLI refuses a flag with no value, or with another flag where its value belongs (A1-L7)', () => {
  withTmp((dir) => {
    const notes = writeBundle(dir);
    const out = path.join(dir, 'latest.json');
    for (const args of [
      // read "--out" as the date before, and wrote it into the feed
      ['--version', '9.9.9', '--notes', notes, '--bundle-dir', dir, '--pub-date', '--out', out],
      ['--notes', notes, '--bundle-dir', dir, '--out', out, '--version'],
    ]) {
      const result = spawnSync(process.execPath, [SCRIPT, ...args]);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr.toString(), /needs a value/);
      assert.ok(!fs.existsSync(out));
    }
  });
});
