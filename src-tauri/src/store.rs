//! The data files: atomic writes, typed loads with quarantine, the
//! library and the config with their revision, the intent-level merges the
//! snippet commands apply, and the notices Rust raises for the user.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::migrations::apply_snippet_migrations;
use crate::packs::{normalize_pack_paths, PackMeta};
use crate::AppState;

/// The library plus the revision it was read at — what every snippet
/// command returns, so a window's state and the disk never drift apart.
#[derive(Serialize)]
pub(crate) struct Library {
    pub(crate) snippets: Vec<Snippet>,
    pub(crate) revision: u64,
}

/// Why a write was refused, typed so the frontend can tell "someone else
/// wrote first" from "the disk failed".
#[derive(Serialize, Debug)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum StoreError {
    /// The caller's `base_revision` is behind the file; nothing was written
    Stale {
        revision: u64,
    },
    Failed {
        message: String,
    },
}

impl From<String> for StoreError {
    fn from(message: String) -> Self {
        StoreError::Failed { message }
    }
}

/// A problem the user has to know about; `kind` is stable for the frontend.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct Notice {
    pub(crate) kind: String,
    pub(crate) message: String,
}

pub(crate) fn notify(app: &AppHandle, kind: &str, message: String) {
    log::warn!("{kind}: {message}");
    let notice = Notice {
        kind: kind.into(),
        message,
    };
    if let Some(state) = app.try_state::<AppState>() {
        state.notices.lock().unwrap().push(notice.clone());
    }
    let _ = app.emit("notice", notice);
}

// ---- Data files: atomic writes, typed loads, quarantine -------------------

/// Write `bytes` to `path` by way of a sibling temp file and a rename, so a
/// crash or power loss mid-write leaves the previous file intact rather than
/// a truncated one. `rename` replaces the destination on Windows and POSIX.
///
/// The temp file is flushed to disk before the rename: the rename is only
/// as atomic as the bytes behind it, and on NTFS a rename can reach the
/// journal before the data does. The rename itself is retried briefly,
/// because on Windows a sync client, an indexer or a scanner holds a
/// just-changed file for tens of milliseconds and a rename in that window
/// fails with a sharing violation or "access denied"; an autosave that hit
/// it showed "Couldn't save" and threw the keystrokes away. If it still
/// fails, the temp file is removed so nothing is left behind.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = tmp_path(path);
    let result = write_synced(&tmp, bytes).and_then(|()| rename_with_retries(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Five tries, 20 ms then doubling: about 300 ms in all, longer than the
/// holds seen from OneDrive and Defender, short enough that the manager's
/// autosave never feels stuck.
const RENAME_ATTEMPTS: u32 = 5;

fn rename_with_retries(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut delay = Duration::from_millis(20);
    let mut attempt = 1;
    loop {
        match fs::rename(from, to) {
            Err(e) if attempt < RENAME_ATTEMPTS && is_transient_rename_error(&e) => {
                std::thread::sleep(delay);
                delay *= 2;
                attempt += 1;
            }
            other => return other,
        }
    }
}

/// What "another program is holding the file" looks like: PermissionDenied
/// (which is how std maps both), and on Windows the raw codes behind it,
/// ERROR_ACCESS_DENIED (5) and ERROR_SHARING_VIOLATION (32). Anything else
/// (a missing folder, a full disk) will not get better by waiting.
fn is_transient_rename_error(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::PermissionDenied
        || matches!(e.raw_os_error(), Some(5) | Some(32))
}

/// Time since the Unix epoch, for every stamp the app writes (a pin's
/// order in ms, a quarantined or generated file's name in s); zero if the
/// clock is before 1970.
pub(crate) fn since_epoch() -> Duration {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
}

/// The first path of a numbered series that is not `taken`: `name(1)`,
/// which callers give no suffix, then `name(2)`, `name(3)`, … Retired
/// pack files, quarantined files, generated files and pack files are all
/// numbered this way, so a repeat never overwrites an earlier one.
pub(crate) fn first_free(name: impl Fn(u32) -> PathBuf, taken: impl Fn(&Path) -> bool) -> PathBuf {
    let mut i = 1;
    loop {
        let path = name(i);
        if !taken(&path) {
            return path;
        }
        i += 1;
    }
}

fn tmp_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".tmp");
    path.with_file_name(name)
}

/// What a data file held, or why it couldn't be used.
#[derive(Debug)]
enum Loaded<T> {
    Present(T),
    /// No file at all: a first run, never an error.
    Missing,
    /// The file exists but isn't valid JSON of the expected shape. It has been
    /// moved to `moved_to` untouched so nothing can overwrite it; the caller
    /// decides what to start from. `error` is serde's message.
    Quarantined {
        moved_to: PathBuf,
        error: String,
    },
}

/// `text` without a leading UTF-8 byte order mark. Some editors write one
/// on save and serde_json refuses it, so a hand-edited data file would be
/// quarantined as corrupt although every byte after the mark is good.
pub(crate) fn without_bom(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

/// Read and parse a JSON data file. An I/O failure other than "not found"
/// (a lock, a permission problem) is an `Err`: the file may be perfectly good,
/// so the caller must not write anything over it.
fn load_json_file<T: DeserializeOwned>(path: &Path) -> Result<Loaded<T>, String> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Loaded::Missing),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    match serde_json::from_str::<T>(without_bom(&text)) {
        Ok(v) => Ok(Loaded::Present(v)),
        Err(e) => {
            let moved_to = quarantine(path)?;
            Ok(Loaded::Quarantined {
                moved_to,
                error: e.to_string(),
            })
        }
    }
}

/// Move an unreadable file to `<name>.corrupt-<unix seconds>` beside it,
/// never overwriting an earlier quarantine.
fn quarantine(path: &Path) -> Result<PathBuf, String> {
    let stamp = since_epoch().as_secs();
    let base = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let dest = first_free(
        |i| match i {
            1 => path.with_file_name(format!("{base}.corrupt-{stamp}")),
            i => path.with_file_name(format!("{base}.corrupt-{stamp}-{i}")),
        },
        |p| p.exists(),
    );
    fs::rename(path, &dest).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(dest)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Snippet {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
    #[serde(default)]
    pub(crate) pack: String,
    // Optional group within the pack; empty = ungrouped. A label, not an
    // entity: naming a group on a prompt is what creates it.
    #[serde(default)]
    pub(crate) group: String,
    // Saved values for {{config}} parameters; expanded silently at paste time
    #[serde(default, rename = "configValues")]
    pub(crate) config_values: HashMap<String, String>,
    // Legacy v2 field, migrated into `tags` on load
    #[serde(default, skip_serializing)]
    pub(crate) category: String,
    #[serde(default)]
    pub(crate) uses: u64,
    #[serde(default)]
    pub(crate) pinned: bool,
    // When the prompt was pinned (ms since epoch), so pins keep the order they
    // were pinned in — their Ctrl+1..5 slots must not move as uses change.
    // 0 = not pinned, or a pin made before this was recorded.
    #[serde(default, rename = "pinnedAt")]
    pub(crate) pinned_at: u64,
    // Auto enter: press Enter after pasting it, for quick replies to an
    // agent. Personal state like `pinned`: never in a pack file, an export
    // or an import, so a shared pack can't arrive set to run a command.
    // Left out of snippets.json while false.
    #[serde(
        default,
        rename = "autoEnter",
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub(crate) auto_enter: bool,
}

// A fresh install follows Windows; a config written before the theme field
// existed gets the same. "sand" and "sundown" are what older builds wrote
// for their dark themes and still read as dark.
fn default_theme() -> String {
    "system".into()
}

// The palette (Settings calls it Theme; `theme` above is its Mode, named
// before there was a second axis). "instrument" is the look every install
// had until the field existed; "indigo" is the alternative.
fn default_palette() -> String {
    "instrument".into()
}

fn default_density() -> String {
    "comfortable".into()
}

fn default_scale() -> String {
    "100".into()
}

fn default_font() -> String {
    "system".into()
}

fn default_code_font() -> String {
    "cascadia".into()
}

// New installs since 0.2.16's successor; an older install that never
// recorded a hotkey is pinned to ctrl+shift+v by migrations::pin_legacy_hotkey
fn default_hotkey() -> String {
    "ctrl+alt+v".into()
}

// On for every install, including one upgraded from 0.2.16 or earlier:
// unlike the hotkey there is no pin, the release notes say so instead (D-02)
fn default_update_check() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Config {
    // Defaulted like every other field: a hand-edited config.json without it
    // used to fail to parse and be quarantined, taking every pack's lock and
    // file path with it
    #[serde(default = "default_hotkey")]
    pub(crate) hotkey: String,
    // Explicit pack registry: allows empty packs and per-pack lock state.
    // Packs referenced by snippets but absent here are implicit and unlocked.
    #[serde(default)]
    pub(crate) packs: Vec<PackMeta>,
    // Has the user arranged the packs (`arrange_packs`)? Then `packs` is in
    // their order; until then both windows list packs A–Z, whatever order
    // the registry grew in.
    #[serde(default, rename = "packsArranged")]
    pub(crate) packs_arranged: bool,
    // UI preferences live here (not localStorage) so they export and survive
    // webview profile changes; the manager mirrors them for the popup.
    #[serde(default = "default_theme")]
    pub(crate) theme: String,
    #[serde(default = "default_palette")]
    pub(crate) palette: String,
    #[serde(default = "default_density")]
    pub(crate) density: String,
    // UI scale percentage ("90" | "100" | "110" | "125"); rem tokens follow it
    #[serde(default = "default_scale")]
    pub(crate) scale: String,
    // UI font id ("outfit" | "system" | "serif" | "mono"); stacks live in the frontend
    #[serde(default = "default_font")]
    pub(crate) font: String,
    // Code font id ("cascadia" | "jetbrains-mono" | "source-code-pro"): what
    // the monospace text uses; stacks live in the frontend (CODE_FONTS)
    #[serde(default = "default_code_font", rename = "codeFont")]
    pub(crate) code_font: String,
    // First-run flag: has the popup ever been summoned?
    #[serde(default, rename = "popupSeen")]
    pub(crate) popup_seen: bool,
    // Popup window size in logical px, saved when the user resizes; 0 = default
    #[serde(default, rename = "popupWidth")]
    pub(crate) popup_width: f64,
    #[serde(default, rename = "popupHeight")]
    pub(crate) popup_height: f64,
    // The daily update check (Settings → About). On for every install,
    // including one upgraded from 0.2.16 or earlier: unlike the hotkey there
    // is no pin, the release notes say so instead
    #[serde(default = "default_update_check", rename = "updateCheck")]
    pub(crate) update_check: bool,
    // The newest version the user has been told about (its toast shown, or
    // Later pressed, or found by hand): no second toast for it. "" = none
    #[serde(default, rename = "updateNotified")]
    pub(crate) update_notified: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            hotkey: default_hotkey(),
            packs: Vec::new(),
            packs_arranged: false,
            theme: default_theme(),
            palette: default_palette(),
            density: default_density(),
            scale: default_scale(),
            font: default_font(),
            code_font: default_code_font(),
            popup_seen: false,
            popup_width: 0.0,
            popup_height: 0.0,
            update_check: true,
            update_notified: String::new(),
        }
    }
}

pub(crate) fn data_dir(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .expect("no app config dir available");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn snippets_path(app: &AppHandle) -> PathBuf {
    data_dir(app).join("snippets.json")
}

pub(crate) fn config_path(app: &AppHandle) -> PathBuf {
    data_dir(app).join("config.json")
}

pub(crate) fn packs_dir(app: &AppHandle) -> PathBuf {
    let dir = data_dir(app).join("packs");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// The packs a fresh install starts with, compiled in from their files in
/// `packs/` so the seed and the repo files can't drift: a fresh install
/// (`Loaded::Missing`) and the v1 migration both start from these. Each
/// carries the prefix its prompts' ids take. Starter is the everyday
/// steering lines; Claude Code, seeded beside it since 2026-11-30, is the
/// commands, a pack of its own so someone who doesn't use Claude Code can
/// delete it in one go. Everyday and Session Flow stay files in `packs/`
/// for Settings → Import.
const SEED_PACKS: [(&str, &str); 2] = [
    (include_str!("../../packs/starter.json"), "starter-"),
    (include_str!("../../packs/claude-code.json"), "claude-code-"),
];

/// The shape of a pack file as the seed needs it (`packs/TEMPLATE.md`).
#[derive(Deserialize)]
struct SeedPack {
    name: String,
    prompts: Vec<SeedPrompt>,
}

#[derive(Deserialize)]
struct SeedPrompt {
    title: String,
    #[serde(default)]
    tags: Vec<String>,
    text: String,
}

/// A seeded prompt. The id is the pack's prefix and the title lowercased,
/// spaces to dashes (`starter-root-cause-first`), the rule the hand-written
/// seed always used: the v1 migration (`apply_snippet_migrations`)
/// recognises the `starter-` prefix, and a library out there carries these
/// ids, so the rule must not change.
fn seed_snippet(prefix: &str, pack: &str, title: &str, tags: Vec<String>, text: &str) -> Snippet {
    Snippet {
        id: format!("{prefix}{}", title.to_lowercase().replace(' ', "-")),
        title: title.into(),
        text: text.into(),
        tags,
        pack: pack.into(),
        config_values: HashMap::new(),
        category: String::new(),
        group: String::new(),
        uses: 0,
        pinned: false,
        pinned_at: 0,
        auto_enter: false,
    }
}

/// A Starter-shaped prompt for tests: one tag, the seed's id rule.
#[cfg(test)]
pub(crate) fn snip(title: &str, tag: &str, text: &str) -> Snippet {
    seed_snippet("starter-", "Starter", title, vec![tag.to_lowercase()], text)
}

pub(crate) fn default_snippets() -> Vec<Snippet> {
    SEED_PACKS
        .iter()
        .flat_map(|(json, prefix)| {
            let pack: SeedPack =
                serde_json::from_str(json).expect("a seed pack in packs/ is not a valid pack file");
            pack.prompts
                .into_iter()
                .map(|p| {
                    let tags = p.tags.iter().map(|t| t.to_lowercase()).collect();
                    seed_snippet(prefix, &pack.name, &p.title, tags, &p.text)
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

/// The library as on disk. A missing file is a first run and yields the
/// starter pack; a file that won't parse is quarantined, reported, and
/// replaced by an *empty* library — never by the starters, which would look
/// like a reset rather than a loss. An I/O error is an `Err` and writes
/// nothing: the file may still be good.
pub(crate) fn load_snippets_from_disk(app: &AppHandle) -> Result<Vec<Snippet>, String> {
    let (snippets, notice) = snippets_from_loaded(load_json_file(&snippets_path(app))?);
    if let Some(notice) = notice {
        notify(app, &notice.kind, notice.message);
        // Pin the empty state so the next load isn't a "first run"
        write_snippets(app, &snippets)?;
    }
    Ok(snippets)
}

/// The library a load result stands for, and what the user must hear.
/// Missing is a first run: the starters. Quarantined is a loss: an *empty*
/// library plus a notice naming where the file went, because the starters
/// would look like a reset rather than a loss and the first autosave would
/// have buried the only copy. Present gets the migrations.
fn snippets_from_loaded(loaded: Loaded<Vec<Snippet>>) -> (Vec<Snippet>, Option<Notice>) {
    match loaded {
        Loaded::Present(mut snippets) => {
            apply_snippet_migrations(&mut snippets);
            (snippets, None)
        }
        Loaded::Missing => (default_snippets(), None),
        Loaded::Quarantined { moved_to, error } => {
            let notice = Notice {
                kind: "library-recovered".into(),
                message: format!(
                    "Your prompt library couldn't be read ({error}). The file was moved to {} and the library starts empty — copy it back over snippets.json to recover it.",
                    moved_to.display()
                ),
            };
            (Vec::new(), Some(notice))
        }
    }
}

pub(crate) fn write_snippets(app: &AppHandle, snippets: &[Snippet]) -> Result<(), String> {
    if app
        .try_state::<AppState>()
        .is_some_and(|s| s.library_frozen.load(Ordering::Relaxed))
    {
        return Err(LIBRARY_FROZEN.into());
    }
    let json = serde_json::to_string_pretty(snippets).map_err(|e| e.to_string())?;
    write_atomic(&snippets_path(app), json.as_bytes()).map_err(|e| e.to_string())?;
    if let Some(state) = app.try_state::<AppState>() {
        *state.revision.lock().unwrap() += 1;
    }
    Ok(())
}

pub(crate) fn current_revision(app: &AppHandle) -> u64 {
    app.try_state::<AppState>()
        .map(|s| *s.revision.lock().unwrap())
        .unwrap_or(0)
}

pub(crate) fn library(app: &AppHandle) -> Result<Library, String> {
    Ok(Library {
        snippets: load_snippets_from_disk(app)?,
        revision: current_revision(app),
    })
}

// ---- Intent-level edits: read-modify-write on disk, so a window never has
// to send the whole library from a snapshot that may already be stale. Pure
// on the array so they are unit-testable.

/// Fields the manager's editor owns. Everything else on a snippet (`uses`,
/// `pinned`) is written by the popup and must survive an edit.
#[derive(Deserialize, Clone)]
pub(crate) struct SnippetEdit {
    title: String,
    text: String,
    tags: Vec<String>,
    pack: String,
    group: String,
    #[serde(rename = "configValues")]
    config_values: HashMap<String, String>,
}

/// What the popup changes about a snippet: its pin state.
#[derive(Deserialize, Clone, Default)]
pub(crate) struct SnippetPatch {
    pinned: Option<bool>,
}

/// Append, or replace an existing snippet with the same id (a retried add
/// must not duplicate).
pub(crate) fn merge_add(list: &mut Vec<Snippet>, snippet: Snippet) {
    match list.iter_mut().find(|s| s.id == snippet.id) {
        Some(existing) => *existing = snippet,
        None => list.push(snippet),
    }
}

pub(crate) fn merge_patch(list: &mut [Snippet], id: &str, patch: SnippetPatch) -> bool {
    let Some(s) = list.iter_mut().find(|s| s.id == id) else {
        return false;
    };
    if let Some(p) = patch.pinned {
        s.pinned = p;
        // Stamp the pin order once; re-pinning an already-pinned row keeps it
        s.pinned_at = match (p, s.pinned_at) {
            (false, _) => 0,
            (true, 0) => since_epoch().as_millis() as u64,
            (true, at) => at,
        };
    }
    true
}

pub(crate) fn merge_update(list: &mut [Snippet], id: &str, edit: SnippetEdit) -> bool {
    let Some(s) = list.iter_mut().find(|s| s.id == id) else {
        return false;
    };
    s.title = edit.title;
    s.text = edit.text;
    s.tags = edit.tags;
    s.pack = edit.pack;
    s.group = edit.group;
    s.config_values = edit.config_values;
    true
}

pub(crate) fn merge_delete(list: &mut Vec<Snippet>, id: &str) -> bool {
    let before = list.len();
    list.retain(|s| s.id != id);
    list.len() != before
}

/// Same policy as `load_snippets_from_disk`: missing is a first run,
/// unparseable is quarantined and reported (lock flags and pack paths are in
/// the quarantined file), unreadable is an `Err`.
pub(crate) fn load_config_from_disk(app: &AppHandle) -> Result<Config, String> {
    let path = config_path(app);
    match load_json_file::<Config>(&path)? {
        Loaded::Present(mut c) => {
            // A config from before 0.2.9 stores absolute pack paths; bring
            // them to the relative form once, so the next move of the
            // profile needs no rewrite at all
            // (not on a launch that leaves the file alone: the normalised
            // form is used in memory and saved by a later launch)
            if normalize_pack_paths(&mut c, &packs_dir(app)) && !config_frozen(app) {
                save_config(app, &c)?;
            }
            Ok(c)
        }
        Loaded::Missing => Ok(Config::default()),
        Loaded::Quarantined { moved_to, error } => {
            notify(
                app,
                "config-recovered",
                format!(
                    "Your settings couldn't be read ({error}). The file was moved to {} and defaults apply — hotkey, pack locks and pack file paths are in that file.",
                    moved_to.display()
                ),
            );
            let config = Config::default();
            if !config_frozen(app) {
                save_config(app, &config)?;
            }
            Ok(config)
        }
    }
}

/// The stale gate: a save based on `base` may go ahead only if the file
/// is still at that revision. `None` skips the check (startup GC,
/// migrations); the error carries the current revision so the caller can
/// reload to it.
pub(crate) fn check_revision(base: Option<u64>, current: u64) -> Result<(), StoreError> {
    match base {
        Some(base) if base != current => Err(StoreError::Stale { revision: current }),
        _ => Ok(()),
    }
}

/// What a refused save says. Both reach the user as the reason in the
/// toast of whatever they tried.
pub(crate) const CONFIG_FROZEN: &str = "settings can't be saved this launch, because config.json couldn't be prepared at startup. Restart Promptline to try again.";
const LIBRARY_FROZEN: &str = "the library is still in the old data folder, so nothing is saved this launch. Restart Promptline to try the move again, or copy the old folder's contents over by hand.";

/// Whether this launch must leave config.json alone (`AppState::config_frozen`).
/// Callers that save as a side effect (the popup's size, the pack registry)
/// ask first and skip quietly; a save the user asked for goes to
/// `save_config` and gets the refusal.
pub(crate) fn config_frozen(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .is_some_and(|s| s.config_frozen.load(Ordering::Relaxed))
}

pub(crate) fn save_config(app: &AppHandle, config: &Config) -> Result<(), String> {
    if config_frozen(app) {
        return Err(CONFIG_FROZEN.into());
    }
    let json = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    write_atomic(&config_path(app), json.as_bytes()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{sample, temp_dir};

    #[test]
    fn a_library_with_remembered_fill_ins_loads_and_drops_them() {
        // Builds up to 0.2.9 remembered the last value of each fill-in field
        let s: Snippet = serde_json::from_str(
            r#"{"id": "a", "title": "t", "text": "{goal}", "fieldValues": {"goal": "x"}}"#,
        )
        .unwrap();
        assert_eq!(s.text, "{goal}");
        let out = serde_json::to_string(&s).unwrap();
        assert!(!out.contains("fieldValues"), "{out}");
    }

    #[test]
    fn snippet_deserializes_with_all_new_fields_defaulted() {
        let s: Snippet = serde_json::from_str(r#"{"id": "a", "title": "t", "text": "b"}"#).unwrap();
        assert!(s.tags.is_empty());
        assert!(s.pack.is_empty());
        assert!(s.config_values.is_empty());
        assert_eq!(s.uses, 0);
        assert!(!s.pinned);
        assert_eq!(s.pinned_at, 0);
    }

    #[test]
    fn legacy_category_field_is_not_reserialized() {
        let s: Snippet =
            serde_json::from_str(r#"{"id": "a", "title": "t", "text": "b", "category": "Debug"}"#)
                .unwrap();
        let json = serde_json::to_string(&s).unwrap();
        assert!(!json.contains("category"));
    }

    #[test]
    fn config_deserializes_older_versions_with_defaults() {
        let c: Config = serde_json::from_str(r#"{"hotkey": "ctrl+alt+v"}"#).unwrap();
        assert_eq!(c.hotkey, "ctrl+alt+v");
        assert!(c.packs.is_empty());
        assert_eq!(c.theme, "system");
        assert_eq!(c.palette, "instrument");
        assert_eq!(c.density, "comfortable");
        assert_eq!(c.scale, "100");
        assert_eq!(c.font, "system");
        assert!(!c.popup_seen);
        assert_eq!(c.popup_width, 0.0);
        assert_eq!(c.popup_height, 0.0);
        assert!(c.update_check);
        assert_eq!(c.update_notified, "");

        let with_packs: Config = serde_json::from_str(
            r#"{"hotkey": "x", "packs": [{"name": "Starter", "locked": true}, {"name": "Open"}]}"#,
        )
        .unwrap();
        assert!(with_packs.packs[0].locked);
        assert!(!with_packs.packs[1].locked);

        let sized: Config =
            serde_json::from_str(r#"{"hotkey": "x", "popupWidth": 480.0, "popupHeight": 620.5}"#)
                .unwrap();
        assert_eq!(sized.popup_width, 480.0);
        assert_eq!(sized.popup_height, 620.5);
    }

    #[test]
    fn pack_meta_path_defaults_for_older_configs() {
        let c: Config =
            serde_json::from_str(r#"{"hotkey": "x", "packs": [{"name": "Old", "locked": true}]}"#)
                .unwrap();
        assert_eq!(c.packs[0].path, "");
        assert!(c.packs[0].locked);
    }

    #[test]
    fn write_atomic_replaces_the_file_and_leaves_no_temp_behind() {
        let dir = temp_dir("atomic");
        let path = dir.join("snippets.json");
        write_atomic(&path, b"[1]").unwrap();
        write_atomic(&path, b"[1,2]").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "[1,2]");
        assert!(!tmp_path(&path).exists());
        let names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 1);
    }

    #[test]
    fn only_a_held_file_is_worth_retrying_the_rename_for() {
        use std::io::{Error, ErrorKind};
        assert!(is_transient_rename_error(&Error::from(
            ErrorKind::PermissionDenied
        )));
        // ERROR_ACCESS_DENIED and ERROR_SHARING_VIOLATION, what Windows
        // answers while a sync client or a scanner holds the destination
        assert!(is_transient_rename_error(&Error::from_raw_os_error(5)));
        assert!(is_transient_rename_error(&Error::from_raw_os_error(32)));
        // A missing folder or a full disk will not get better by waiting
        assert!(!is_transient_rename_error(&Error::from(
            ErrorKind::NotFound
        )));
        assert!(!is_transient_rename_error(&Error::from_raw_os_error(2)));
    }

    #[test]
    fn a_write_that_cannot_land_leaves_no_temp_file_behind() {
        let dir = temp_dir("atomicfail");
        // A directory where the file should go: the rename can never succeed
        let path = dir.join("snippets.json");
        fs::create_dir_all(&path).unwrap();
        assert!(write_atomic(&path, b"[1]").is_err());
        assert!(!tmp_path(&path).exists(), "the temp file is cleaned up");
        assert!(path.is_dir(), "the obstacle is untouched");
    }

    #[cfg(windows)]
    #[test]
    fn a_write_outlasts_a_program_briefly_holding_the_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = temp_dir("atomicheld");
        let path = dir.join("snippets.json");
        write_atomic(&path, b"[1]").unwrap();
        // Something else (a sync client, a scanner) opens the file with no
        // sharing for 60 ms: a rename over it is a sharing violation
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        let holder = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(60));
            drop(held);
        });
        write_atomic(&path, b"[1,2]").unwrap();
        holder.join().unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "[1,2]");
        assert!(!tmp_path(&path).exists());
    }

    #[test]
    fn load_json_file_missing_is_not_an_error() {
        let dir = temp_dir("missing");
        let loaded: Loaded<Vec<Snippet>> = load_json_file(&dir.join("snippets.json")).unwrap();
        assert!(matches!(loaded, Loaded::Missing));
    }

    #[test]
    fn load_json_file_parses_a_good_file() {
        let dir = temp_dir("good");
        let path = dir.join("snippets.json");
        fs::write(&path, r#"[{"id": "a", "title": "t", "text": "b"}]"#).unwrap();
        match load_json_file::<Vec<Snippet>>(&path).unwrap() {
            Loaded::Present(v) => assert_eq!(v[0].id, "a"),
            other => panic!("expected Present, got {other:?}"),
        }
    }

    #[test]
    fn a_file_saved_with_a_byte_order_mark_loads_and_is_not_quarantined() {
        let dir = temp_dir("bom");
        let path = dir.join("snippets.json");
        fs::write(
            &path,
            "\u{feff}[{\"id\": \"a\", \"title\": \"t\", \"text\": \"b\"}]",
        )
        .unwrap();
        match load_json_file::<Vec<Snippet>>(&path).unwrap() {
            Loaded::Present(v) => assert_eq!(v[0].id, "a"),
            other => panic!("expected Present, got {other:?}"),
        }
        assert!(path.exists(), "the file stays where it was");
    }

    #[test]
    fn unreadable_file_is_quarantined_intact_and_never_overwritten() {
        let dir = temp_dir("corrupt");
        let path = dir.join("snippets.json");
        // A write that died halfway through
        let truncated = r#"[{"id": "a", "title": "t", "te"#;
        fs::write(&path, truncated).unwrap();
        let moved_to = match load_json_file::<Vec<Snippet>>(&path).unwrap() {
            Loaded::Quarantined { moved_to, error } => {
                assert!(!error.is_empty());
                moved_to
            }
            other => panic!("expected Quarantined, got {other:?}"),
        };
        // The bytes survive under the quarantine name, and the original path
        // is free, so whatever gets written next cannot destroy them
        assert!(!path.exists());
        assert!(moved_to
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("snippets.json.corrupt-"));
        assert_eq!(fs::read_to_string(&moved_to).unwrap(), truncated);
        write_atomic(&path, b"[]").unwrap();
        assert_eq!(fs::read_to_string(&moved_to).unwrap(), truncated);
        // A second corruption in the same second gets its own file
        fs::write(&path, "{").unwrap();
        let again = match load_json_file::<Vec<Snippet>>(&path).unwrap() {
            Loaded::Quarantined { moved_to, .. } => moved_to,
            other => panic!("expected Quarantined, got {other:?}"),
        };
        assert_ne!(again, moved_to);
        assert_eq!(fs::read_to_string(&moved_to).unwrap(), truncated);
    }

    #[test]
    fn merge_update_keeps_what_the_popup_owns() {
        let mut list = vec![sample("a"), sample("b")];
        let edit = SnippetEdit {
            title: "New title".into(),
            text: "new {goal}".into(),
            tags: vec!["x".into()],
            pack: "P".into(),
            group: "G".into(),
            config_values: HashMap::from([("cfg".into(), "w".into())]),
        };
        assert!(merge_update(&mut list, "a", edit.clone()));
        assert!(!merge_update(&mut list, "missing", edit));
        let a = &list[0];
        assert_eq!(a.title, "New title");
        assert_eq!(a.pack, "P");
        assert_eq!(a.group, "G");
        assert_eq!(a.config_values["cfg"], "w");
        // Popup-owned state survives a manager edit
        assert_eq!(a.uses, 7);
        assert!(a.pinned);
        assert_eq!(list[1].title, sample("b").title);
    }

    #[test]
    fn auto_enter_is_read_when_missing_and_written_only_when_on() {
        let old: Snippet = serde_json::from_str(r#"{"id":"a","title":"T","text":"x"}"#).unwrap();
        assert!(!old.auto_enter);
        let mut s = sample("a");
        assert!(!serde_json::to_string(&s).unwrap().contains("autoEnter"));
        s.auto_enter = true;
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"autoEnter\":true"));
        let back: Snippet = serde_json::from_str(&json).unwrap();
        assert!(back.auto_enter);
    }

    #[test]
    fn merge_patch_changes_only_what_is_given() {
        let mut list = vec![sample("a")];
        assert!(merge_patch(
            &mut list,
            "a",
            SnippetPatch {
                pinned: Some(false)
            }
        ));
        assert!(!list[0].pinned);
        assert!(merge_patch(&mut list, "a", SnippetPatch { pinned: None }));
        assert!(!list[0].pinned);
        assert_eq!(list[0].uses, 7);
        assert!(!merge_patch(&mut list, "missing", SnippetPatch::default()));
    }

    #[test]
    fn a_pin_is_stamped_once_and_cleared_on_unpin() {
        let mut list = vec![sample("a")];
        list[0].pinned = false;
        list[0].pinned_at = 0;
        assert!(merge_patch(
            &mut list,
            "a",
            SnippetPatch { pinned: Some(true) }
        ));
        let stamped = list[0].pinned_at;
        assert!(stamped > 0);
        // Re-pinning an already-pinned prompt keeps its place in the pin order
        assert!(merge_patch(
            &mut list,
            "a",
            SnippetPatch { pinned: Some(true) }
        ));
        assert_eq!(list[0].pinned_at, stamped);
        // Unpinning forgets the order; the next pin goes to the end
        assert!(merge_patch(
            &mut list,
            "a",
            SnippetPatch {
                pinned: Some(false)
            }
        ));
        assert_eq!(list[0].pinned_at, 0);
        // A patch that says nothing about pinning leaves the stamp alone
        assert!(merge_patch(
            &mut list,
            "a",
            SnippetPatch { pinned: Some(true) }
        ));
        let again = list[0].pinned_at;
        assert!(merge_patch(&mut list, "a", SnippetPatch { pinned: None }));
        assert_eq!(list[0].pinned_at, again);
    }

    #[test]
    fn merge_add_replaces_a_duplicate_id_and_merge_delete_reports_change() {
        let mut list = vec![sample("a")];
        let mut again = sample("a");
        again.title = "retried".into();
        merge_add(&mut list, again);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "retried");
        merge_add(&mut list, sample("b"));
        assert_eq!(list.len(), 2);
        assert!(merge_delete(&mut list, "a"));
        assert!(!merge_delete(&mut list, "a"));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "b");
    }

    #[test]
    fn a_save_from_a_stale_revision_is_refused_with_the_current_one() {
        assert!(
            check_revision(None, 7).is_ok(),
            "no base: startup GC and migrations skip the check"
        );
        assert!(check_revision(Some(7), 7).is_ok());
        match check_revision(Some(6), 7) {
            Err(StoreError::Stale { revision }) => assert_eq!(revision, 7),
            other => panic!("expected Stale, got {other:?}"),
        }
        assert!(matches!(
            check_revision(Some(8), 7),
            Err(StoreError::Stale { revision: 7 })
        ));
    }

    #[test]
    fn a_quarantined_library_starts_empty_with_a_notice_and_a_missing_one_with_starters() {
        let (starters, notice) = snippets_from_loaded(Loaded::Missing);
        assert_eq!(starters.len(), default_snippets().len());
        assert!(notice.is_none());

        let moved_to = PathBuf::from("snippets.json.corrupt-1700000000");
        let (empty, notice) = snippets_from_loaded(Loaded::Quarantined {
            moved_to,
            error: "EOF while parsing".into(),
        });
        assert!(
            empty.is_empty(),
            "never the starters: that would look like a reset, not a loss"
        );
        let notice = notice.unwrap();
        assert_eq!(notice.kind, "library-recovered");
        assert!(notice.message.contains("snippets.json.corrupt-1700000000"));
        assert!(notice.message.contains("EOF while parsing"));

        // Present: the migrations run (v2 category becomes a tag, packs default)
        let v2: Vec<Snippet> = serde_json::from_str(
            r#"[{"id": "abc", "title": "t", "text": "x", "category": "Debug"}]"#,
        )
        .unwrap();
        let (present, notice) = snippets_from_loaded(Loaded::Present(v2));
        assert!(notice.is_none());
        assert_eq!(present[0].tags, vec!["debug"]);
        assert_eq!(present[0].pack, "My prompts");
    }

    #[test]
    fn an_older_config_gets_the_update_check_on() {
        // A config from 0.2.16 or earlier has neither field: it reads as on,
        // with nothing dismissed (D-01, D-02) — no pin like the hotkey's
        let c: Config = serde_json::from_str("{}").unwrap();
        assert!(c.update_check);
        assert_eq!(c.update_notified, "");
        assert!(Config::default().update_check);

        // Both fields round-trip
        let c: Config =
            serde_json::from_str(r#"{"updateCheck": false, "updateNotified": "0.2.18"}"#).unwrap();
        assert!(!c.update_check);
        assert_eq!(c.update_notified, "0.2.18");
        let json = serde_json::to_string(&c).unwrap();
        assert!(json.contains(r#""updateCheck":false"#), "{json}");
        assert!(json.contains(r#""updateNotified":"0.2.18""#), "{json}");
    }

    #[test]
    fn config_without_a_hotkey_parses_with_the_new_install_default() {
        // A hand-edited or partially written config.json must not be
        // quarantined over a missing field: the packs and their paths live
        // in the same file
        let config: Config =
            serde_json::from_str(r#"{"packs": [{"name": "Work", "locked": true}]}"#).unwrap();
        assert_eq!(config.hotkey, Config::default().hotkey);
        assert_eq!(config.packs.len(), 1);
        // An install that predates the new default never reaches this:
        // migrations::pin_legacy_hotkey writes ctrl+shift+v into its
        // config.json first
        let empty: Config = serde_json::from_str("{}").unwrap();
        assert_eq!(empty.hotkey, "ctrl+alt+v");
    }

    #[test]
    fn store_error_serializes_with_a_kind_tag() {
        let json = serde_json::to_string(&StoreError::Stale { revision: 4 }).unwrap();
        assert_eq!(json, r#"{"kind":"stale","revision":4}"#);
    }

    #[test]
    fn the_seed_is_starter_then_claude_code_with_one_id_per_title() {
        let snippets = default_snippets();
        let in_pack = |name: &str| snippets.iter().filter(|s| s.pack == name).count();
        assert_eq!(in_pack("Starter"), 14);
        assert_eq!(in_pack("Claude Code"), 6);
        assert_eq!(snippets.len(), 20);
        let mut ids: Vec<_> = snippets.iter().map(|s| s.id.clone()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), snippets.len());
        assert!(snippets
            .iter()
            .all(|s| !s.tags.is_empty() && !s.text.is_empty()));
        assert!(snippets
            .iter()
            .all(|s| s.group.is_empty() && s.category.is_empty()));
        // Each pack's prompts take its prefix: `starter-` is the rule
        // libraries out there carry and `apply_snippet_migrations` keys on.
        // Starter was cut from sixteen task templates to everyday steering
        // lines on 2026-11-30; installed libraries keep what they were seeded
        // with.
        assert!(snippets
            .iter()
            .all(|s| s.id.starts_with(if s.pack == "Starter" {
                "starter-"
            } else {
                "claude-code-"
            })));
        for id in [
            "starter-root-cause-first",
            "starter-go-ahead",
            "starter-i-didn't-understand",
            "starter-let's-work-on-these-goals",
            "starter-sum-up-for-later",
            "claude-code-start-claude",
            "claude-code-clear",
            "claude-code-remote-control",
        ] {
            assert!(ids.contains(&id.to_string()), "seed lost {id}");
        }
    }
}
