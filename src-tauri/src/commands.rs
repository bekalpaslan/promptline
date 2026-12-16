//! The `#[tauri::command]` functions the two webviews invoke, apart from
//! the paste pipeline's (`paste.rs`). Every read-modify-write takes the
//! store lock here, at the entry point; the helpers it calls never do.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::migrations::session_hotkey;
use crate::packs::{
    arrange_packs_in, back_pack_in, export_file_name, is_linked_path, link_pack_in, new_pack_file,
    pack_copy_json, packs_after_sync, relativize_pack_path, remove_pack_in, rename_pack_file,
    rename_pack_in, resolve_pack_path, retire_pack_file, set_pack_color_in, set_pack_locked_in,
    sync_pack_files, unlink_pack_in, validate_pack_name, with_resolved_pack_paths, PackMeta,
};
use crate::store::{
    check_revision, config_frozen, current_revision, data_dir, first_free, library,
    load_config_from_disk, load_snippets_from_disk, merge_add, merge_delete, merge_patch,
    merge_update, notify, packs_dir, save_config, since_epoch, write_atomic, write_snippets,
    Config, Library, Notice, Snippet, SnippetEdit, SnippetPatch, StoreError, CONFIG_FROZEN,
};
use crate::{open_manager, platform, AppState, Opening, MANAGER};

/// Hand the manager everything collected so far; it shows each as a
/// persistent error toast.
#[tauri::command]
pub(crate) fn take_notices(state: State<AppState>) -> Vec<Notice> {
    std::mem::take(&mut *state.notices.lock().unwrap())
}

/// Load, apply `f`, write if it reports a change, sync pack files, tell the
/// other window. The store lock is the caller's.
fn mutate_library(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    f: impl FnOnce(&mut Vec<Snippet>) -> bool,
) -> Result<Library, String> {
    let mut snippets = load_snippets_from_disk(app)?;
    if f(&mut snippets) {
        write_snippets(app, &snippets)?;
        sync_pack_files(app, &snippets);
        notify_other_window(app, window);
    }
    Ok(Library {
        snippets,
        revision: current_revision(app),
    })
}

#[tauri::command]
pub(crate) fn add_snippet(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    snippet: Snippet,
) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    mutate_library(&app, &window, |list| {
        merge_add(list, snippet);
        true
    })
}

#[tauri::command]
pub(crate) fn patch_snippet(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    id: String,
    patch: SnippetPatch,
) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    mutate_library(&app, &window, |list| merge_patch(list, &id, patch))
}

#[tauri::command]
pub(crate) fn update_snippet(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    id: String,
    edit: SnippetEdit,
) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    mutate_library(&app, &window, |list| merge_update(list, &id, edit))
}

#[tauri::command]
pub(crate) fn delete_snippet(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    mutate_library(&app, &window, |list| merge_delete(list, &id))
}

#[tauri::command]
pub(crate) fn get_snippets(app: AppHandle, state: State<AppState>) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    library(&app)
}

// Each window caches the library in memory; when the other one (or Rust
// itself) writes, tell the manager so it re-reads before saving over it.
// The payload is the new revision.
pub(crate) fn notify_manager_snippets_changed(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MANAGER) {
        let _ = w.emit("snippets-changed", current_revision(app));
    }
}

fn notify_other_window(app: &AppHandle, window: &tauri::WebviewWindow) {
    if window.label() != MANAGER {
        notify_manager_snippets_changed(app);
    }
}

/// Replace the whole library — the manager's bulk operations (move, tag,
/// reorder, delete with undo). `base_revision` is the revision the caller
/// loaded; if the file has moved on since, the save is refused as `Stale`
/// and nothing is written, so a stale snapshot can never overwrite an edit
/// it never saw. `None` skips the check; every caller today passes the
/// revision (the startup draft sweep included), the option stays for a
/// migration that has no revision to be based on.
#[tauri::command]
pub(crate) fn save_snippets(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    snippets: Vec<Snippet>,
    base_revision: Option<u64>,
) -> Result<u64, StoreError> {
    let _guard = state.store.lock().unwrap();
    check_revision(base_revision, current_revision(&app))?;
    write_snippets(&app, &snippets)?;
    sync_pack_files(&app, &snippets);
    notify_other_window(&app, &window);
    Ok(current_revision(&app))
}

/// The config with every pack path resolved: the frontend displays it,
/// reads the file and shows it in its folder, and never sees the relative
/// on-disk form.
#[tauri::command]
pub(crate) fn get_config(app: AppHandle, state: State<AppState>) -> Result<Config, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    // On a launch whose pin failed the file has no hotkey and the serde
    // default would be shown; say the one that is actually bound
    if config_frozen(&app) {
        config.hotkey = session_hotkey(&app);
    }
    Ok(with_resolved_pack_paths(config, &packs_dir(&app)))
}

/// Parse a hotkey, refusing one without a modifier: the parser accepts a
/// bare "a", and a hand-edited config would then capture that letter
/// system-wide. The recorder in Settings never emits one, so this guards
/// the file, not the UI.
fn parse_hotkey(text: &str) -> Result<Shortcut, String> {
    let shortcut: Shortcut = text
        .parse()
        .map_err(|e| format!("Invalid hotkey \"{text}\": {e}"))?;
    if shortcut.mods.is_empty() {
        return Err(format!(
            "Invalid hotkey \"{text}\": it needs a modifier (Ctrl, Alt, Shift or Win)"
        ));
    }
    Ok(shortcut)
}

/// The shortcut a config string stands for; unparseable or modifier-less
/// config falls back to the default rather than leaving the app without a
/// hotkey, or with a single letter as one.
pub(crate) fn resolve_hotkey(configured: &str) -> Shortcut {
    parse_hotkey(configured).unwrap_or_else(|_| Config::default().hotkey.parse().unwrap())
}

/// "Ctrl+Alt+V" for the config's "ctrl+alt+v": each part capitalised, the
/// way `fmtHotkey` in `ui/core.js` shows it.
pub(crate) fn hotkey_label(hotkey: &str) -> String {
    hotkey
        .split('+')
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().chain(chars).collect(),
                None => String::new(),
            }
        })
        .collect::<Vec<String>>()
        .join("+")
}

/// The notice for a hotkey that is also how one of the user's keyboard
/// layouts types a character (`platform::altgr_char_for`): on a Czech,
/// Slovak, Hungarian, Croatian or Slovenian layout, AltGr+V is `@`, and a
/// Ctrl+Alt+V registration fires on it and swallows the character.
pub(crate) fn hotkey_layout_notice(hotkey: &str, character: &str, layout: &str) -> String {
    format!(
        "On your {layout} keyboard layout, {} is how you type {character}, and Promptline takes it while it runs. Choose another combination under Settings → Global hotkey.",
        hotkey_label(hotkey)
    )
}

/// Raise that notice if `hotkey`, just registered, types a character on
/// one of the user's layouts. The manager shows it until dismissed and
/// remembers the dismissal, so a launch with the same hotkey is quiet.
pub(crate) fn warn_hotkey_layout(app: &AppHandle, hotkey: &str) {
    if let Some((character, layout)) = platform::altgr_char_for(hotkey) {
        notify(
            app,
            "hotkey-layout",
            hotkey_layout_notice(hotkey, &character, &layout),
        );
    }
}

/// Change the global hotkey. The new combination is registered *before* the
/// old one is released: if the OS refuses it (another program owns it), the
/// old hotkey keeps working and the config is untouched, so the UI keeps
/// showing what is actually bound.
#[tauri::command]
pub(crate) fn set_hotkey(
    app: AppHandle,
    state: State<AppState>,
    hotkey: String,
) -> Result<(), String> {
    let shortcut = parse_hotkey(&hotkey)?;
    let _guard = state.store.lock().unwrap();
    // Before anything is registered: a refused save after the swap would
    // leave the new combination bound and the old one released
    if config_frozen(&app) {
        return Err(CONFIG_FROZEN.into());
    }
    let mut config = load_config_from_disk(&app)?;
    let old = resolve_hotkey(&config.hotkey);
    let gs = app.global_shortcut();
    if shortcut != old {
        gs.register(shortcut).map_err(|e| e.to_string())?;
        // Best effort: the old one may never have been registered (refused at
        // startup), in which case there is nothing to release
        let _ = gs.unregister(old);
    } else if !gs.is_registered(shortcut) {
        // Same combination as configured but not bound (refused at startup):
        // this is a retry
        gs.register(shortcut).map_err(|e| e.to_string())?;
    }
    config.hotkey = hotkey;
    save_config(&app, &config)?;
    warn_hotkey_layout(&app, &config.hotkey);
    Ok(())
}

#[tauri::command]
pub(crate) fn set_pack_locked(
    app: AppHandle,
    state: State<AppState>,
    name: String,
    locked: bool,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    set_pack_locked_in(&mut config, &name, locked);
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// Give a pack its colour, or take it away (`None`). The colour is one of
/// the frontend's named ones by id (`PACK_COLORS` in ui/core.js); Rust
/// stores the id and never draws it, so an id a build doesn't know is
/// simply not shown. Personal state like the lock: never in a pack file.
#[tauri::command]
pub(crate) fn set_pack_color(
    app: AppHandle,
    state: State<AppState>,
    name: String,
    color: Option<String>,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    set_pack_color_in(&mut config, &name, color);
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// The user's order of the packs, as the manager's sidebar drew it after a
/// drag. An order, not a registry: locks and files stay as they are on
/// disk (`arrange_packs_in`). The popup reads it on its next show.
#[tauri::command]
pub(crate) fn arrange_packs(
    app: AppHandle,
    state: State<AppState>,
    names: Vec<String>,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    arrange_packs_in(&mut config, &names);
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// Delete a pack: its file goes to packs/deleted/ (never unlinked, see
/// `retire_pack_file`) and its metadata is dropped. The manager deletes
/// the pack's prompts first and calls this second: `ensure_packs_backed`
/// runs inside every save, and while a prompt still names the pack it
/// would put the metadata straight back.
#[tauri::command]
pub(crate) fn delete_pack(
    app: AppHandle,
    state: State<AppState>,
    name: String,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    if let Some(path) = remove_pack_in(&mut config, &name) {
        if !path.is_empty() {
            retire_pack_file(&app, &resolve_pack_path(&packs_dir(&app), &path));
        }
    }
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// A new pack: metadata and a file of its own. A name that reads as an
/// existing pack's is refused. The pack exists even when its file can't be
/// written (a pack is just a name): that is a notice, and the next sync
/// tries the file again.
#[tauri::command]
pub(crate) fn add_pack(
    app: AppHandle,
    state: State<AppState>,
    name: String,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    let snippets = load_snippets_from_disk(&app)?;
    validate_pack_name(&config, &snippets, &name, None)?;
    let dir = packs_dir(&app);
    let path = match new_pack_file(&app, &name) {
        Ok(path) => relativize_pack_path(&dir, &path),
        Err(e) => {
            notify(
                &app,
                "pack-file-failed",
                format!("Pack \"{name}\" created, but its file couldn't be written ({e}). It will be tried again on the next save."),
            );
            String::new()
        }
    };
    config.packs.push(PackMeta {
        name,
        locked: false,
        color: None,
        link: None,
        path,
    });
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// Give a pack without a file one ("Create pack file…"): the file is made,
/// recorded on the pack's metadata, and filled from the library by the
/// sync that follows. A pack that already has a file keeps it.
#[tauri::command]
pub(crate) fn add_pack_file(
    app: AppHandle,
    state: State<AppState>,
    name: String,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    let backed = config
        .packs
        .iter()
        .any(|p| p.name == name && !p.path.is_empty());
    if !backed {
        let dir = packs_dir(&app);
        let path = new_pack_file(&app, &name)?;
        back_pack_in(&mut config, &name, relativize_pack_path(&dir, &path));
        save_config(&app, &config)?;
    }
    packs_after_sync(&app)
}

#[tauri::command]
pub(crate) fn rename_pack(
    app: AppHandle,
    state: State<AppState>,
    window: tauri::WebviewWindow,
    from: String,
    to: String,
) -> Result<Library, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    let before = config.clone();
    let mut snippets = load_snippets_from_disk(&app)?;
    rename_pack_in(&mut config, &mut snippets, &from, &to)?;
    // The file follows the name when the app named it (see the function);
    // a registry that then fails to save puts the file back, or it would
    // point at a file that is gone
    let moved = rename_pack_file(&packs_dir(&app), &mut config, &from, &to);
    if let Err(e) = save_config(&app, &config) {
        if let Some((src, dst)) = moved {
            let _ = fs::rename(dst, src);
        }
        return Err(e);
    }
    // The second half failing must not leave the first: a registry under
    // the new name while every prompt still says the old one reads as two
    // packs, and the retry is refused because the new name is taken
    if let Err(e) = write_snippets(&app, &snippets) {
        if let Err(undo) = save_config(&app, &before) {
            log::warn!("rename_pack: couldn't put the registry back: {undo}");
        } else if let Some((src, dst)) = moved {
            let _ = fs::rename(dst, src);
        }
        return Err(e);
    }
    sync_pack_files(&app, &snippets);
    notify_other_window(&app, &window);
    Ok(Library {
        snippets,
        revision: current_revision(&app),
    })
}

/// Create a scratch file under packs/generated/ for an agent to write into:
/// empty without a name, for several packs at once (a JSON array), and a
/// copy of the named pack with one (an empty pack document for a new name).
/// An agent is never handed a live pack's file, which the next save would
/// overwrite. It backs no pack of its own — the packs inside get their own
/// files on import — so it lives outside the top-level packs/ that pack
/// metadata points into.
#[tauri::command]
pub(crate) fn create_generated_file(
    app: AppHandle,
    state: State<AppState>,
    name: Option<String>,
) -> Result<String, String> {
    let body = match name {
        Some(name) => {
            let _guard = state.store.lock().unwrap();
            let snippets = load_snippets_from_disk(&app)?;
            pack_copy_json(&name, &snippets).map_err(|e| e.to_string())?
        }
        None => "[]".to_string(),
    };
    let dir = packs_dir(&app).join("generated");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = since_epoch().as_secs();
    let path = first_free(
        |i| match i {
            1 => dir.join(format!("generated-{stamp}.json")),
            i => dir.join(format!("generated-{stamp}-{i}.json")),
        },
        |p| p.exists(),
    );
    write_atomic(&path, body.as_bytes()).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// `path`, canonicalised, when it is an existing file under `base`; an error
/// naming the reason otherwise. Canonicalising first is what makes `..` and
/// a junction unable to escape. Windows' canonical form carries a `\\?\`
/// prefix that explorer.exe does not take, so it is stripped again.
fn path_within(base: &Path, path: &str) -> Result<PathBuf, String> {
    let full = fs::canonicalize(path).map_err(|e| format!("{path}: {e}"))?;
    let base = fs::canonicalize(base).map_err(|e| format!("{}: {e}", base.display()))?;
    if !full.starts_with(&base) {
        return Err(format!("{path} is outside the Promptline data folder"));
    }
    let text = full.to_string_lossy();
    Ok(PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text)))
}

/// A path the frontend hands back, admitted only when it is under the data
/// folder or is exactly a file some pack follows (`PackMeta.link`): every
/// path it can know comes from there (`get_config`,
/// `create_generated_file`, `link_pack_file`), and a webview that had
/// been compromised must not be able to read or reveal anything else. A
/// linked file is matched as the string Rust handed out, not by prefix, so
/// a link admits that one file and nothing beside it.
fn data_file(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    match path_within(&data_dir(app), path) {
        Ok(p) => Ok(p),
        Err(e) => match load_config_from_disk(app) {
            Ok(config) if is_linked_path(&config, path) => Ok(PathBuf::from(path)),
            _ => Err(e),
        },
    }
}

#[tauri::command]
pub(crate) fn read_pack_file(app: AppHandle, path: String) -> Result<String, String> {
    let path = data_file(&app, &path)?;
    fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
pub(crate) fn show_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    let path = data_file(&app, &path)?;
    open_in_explorer(&["/select,", &path.to_string_lossy()])
}

/// `path` canonicalised, without the `\\?\` prefix Windows puts on it.
fn canonical(path: &Path) -> Result<PathBuf, String> {
    let full = fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let text = full.to_string_lossy();
    Ok(PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text)))
}

/// Link a pack to a file the user picks ("Link a file…"), typically
/// `<repo>\.promptline\<pack>.json`, so the pack follows a file kept in
/// git. The path comes from Rust's dialog, never from the webview; the
/// app never writes the file. Answers the registry as `get_config` gives
/// it, or None when the user cancels. The manager reads the file next and
/// opens the import checklist on what it holds.
#[tauri::command]
pub(crate) async fn link_pack_file(
    app: AppHandle,
    name: String,
) -> Result<Option<Vec<PackMeta>>, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title(format!("Link \"{name}\" to a pack file"))
        .add_filter("JSON pack", &["json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = canonical(file.path())?;
    let data = canonical(&data_dir(&app))?;
    let state = app.state::<AppState>();
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    link_pack_in(&mut config, &data, &name, &path)?;
    save_config(&app, &config)?;
    packs_after_sync(&app).map(Some)
}

/// Stop a pack following its linked file; the file is left as it is.
#[tauri::command]
pub(crate) fn unlink_pack_file(
    app: AppHandle,
    state: State<AppState>,
    name: String,
) -> Result<Vec<PackMeta>, String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    unlink_pack_in(&mut config, &name);
    save_config(&app, &config)?;
    packs_after_sync(&app)
}

/// Open the data folder itself in Explorer (Settings → "Open folder"): the
/// library, the packs and the log file are all there to back up or
/// attach. No path comes from the frontend.
#[tauri::command]
pub(crate) fn open_data_dir(app: AppHandle) -> Result<(), String> {
    open_in_explorer(&[&data_dir(&app).to_string_lossy()])
}

fn open_in_explorer(args: &[&str]) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .args(args)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = args;
    Ok(())
}

/// The links the app opens, which is every link `open_url` will open: the
/// "Buy me a coffee" and "Report a bug" buttons in Settings → About (the
/// second is GitHub's new-issue form with the bug template). A new button
/// adds its address here; the webview cannot name one of its own.
const OPENABLE_URLS: &[&str] = &[
    "https://buymeacoffee.com/alpaslanbek",
    "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md",
];

/// The listed address `url` stands for, or None. The scheme is compared
/// without regard to case (a URL's scheme is case-insensitive), the rest
/// exactly, so nothing is opened that isn't on the list.
fn openable_url(url: &str) -> Option<&'static str> {
    const HTTPS: &str = "https://";
    let rest = url
        .get(..HTTPS.len())
        .filter(|scheme| scheme.eq_ignore_ascii_case(HTTPS))
        .map(|_| &url[HTTPS.len()..])?;
    OPENABLE_URLS
        .iter()
        .copied()
        .find(|listed| listed[HTTPS.len()..] == *rest)
}

/// Open one of the app's own links in the user's default browser. Only the
/// addresses in `OPENABLE_URLS` are opened, so a URL can never turn into a
/// command, a local executable or a page the app never meant to show, and
/// the listed string, not the caller's, is handed to the shell as one
/// string rather than to an `explorer` command line that would parse it
/// itself.
#[tauri::command]
pub(crate) fn open_url(url: String) -> Result<(), String> {
    let Some(listed) = openable_url(&url) else {
        return Err("That link isn't one Promptline opens".into());
    };
    #[cfg(windows)]
    platform::open_url(listed)?;
    #[cfg(not(windows))]
    let _ = listed;
    Ok(())
}

/// The manager's appearance preferences, sent whole on every change. One
/// object rather than an argument each since the code font made six.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UiPrefs {
    theme: String,
    palette: String,
    density: String,
    scale: String,
    font: String,
    code_font: String,
}

#[tauri::command]
pub(crate) fn save_prefs(
    app: AppHandle,
    state: State<AppState>,
    prefs: UiPrefs,
) -> Result<(), String> {
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    config.theme = prefs.theme;
    config.palette = prefs.palette;
    config.density = prefs.density;
    config.scale = prefs.scale;
    config.font = prefs.font;
    config.code_font = prefs.code_font;
    save_config(&app, &config)
}

/// Pick a JSON pack file and return its contents (None if the user cancels).
/// A byte-exact import path — clipboard transport corrupts when text is
/// copied out of terminals.
#[tauri::command]
pub(crate) async fn import_pack_file() -> Result<Option<String>, String> {
    match rfd::AsyncFileDialog::new()
        .add_filter("JSON pack", &["json"])
        .pick_file()
        .await
    {
        Some(f) => fs::read_to_string(f.path())
            .map(Some)
            .map_err(|e| e.to_string()),
        None => Ok(None),
    }
}

/// Save an export to a file the user picks: `text` is a pack, or the
/// library as an array of packs, in the format Import reads, and `name`
/// only suggests the file name. The path comes from the dialog, never from
/// the webview. None when the user cancels.
#[tauri::command]
pub(crate) async fn export_pack_file(name: String, text: String) -> Result<Option<String>, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .add_filter("JSON pack", &["json"])
        .set_file_name(export_file_name(&name))
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path();
    write_atomic(path, text.as_bytes()).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

/// Open the manager focused on a specific prompt (from the popup's action panel).
#[tauri::command]
pub(crate) fn edit_in_manager(app: AppHandle, id: String) {
    if let Some(w) = app.get_webview_window("popup") {
        let _ = w.hide();
    }
    open_manager(&app, Opening::Edit(id));
}

#[tauri::command]
pub(crate) fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or_else(|e| {
        log::warn!("couldn't read the autostart entry: {e}");
        false
    })
}

#[tauri::command]
pub(crate) fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let autolaunch = app.autolaunch();
    let result = if enabled {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    result.map_err(|e| {
        log::warn!("couldn't set autostart to {enabled}: {e}");
        e.to_string()
    })
}

/// The clipboard as `{clipboard}` will see it: while it still holds the
/// prompt the last paste left there, what that paste replaced
/// (`paste::effective_clipboard`), so the popup's strip and the manager's
/// Copy show and use what the paste would.
#[tauri::command]
pub(crate) fn get_clipboard_text(state: State<AppState>) -> String {
    crate::paste::effective_clipboard(&state)
        .0
        .unwrap_or_default()
}

/// The manager's clipboard writes. Its Copy expands `{clipboard}` in the
/// webview, so a private clipboard can arrive here inside the text; it is
/// written with the same marks then (`marks_carried_into`), and plainly
/// otherwise.
#[tauri::command]
pub(crate) fn set_clipboard_text(state: State<AppState>, text: String) -> Result<(), String> {
    let mut c = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    let marks = crate::paste::marks_carried_into(&state, &text);
    crate::paste::set_text_marked(&mut c, text, marks).map_err(|e| e.to_string())
}

/// The manager's answer to `quit-requested`: its pending autosave is on
/// disk. Tray Quit exits here; when Windows is ending the session it only
/// says so, and Windows ends the process.
#[tauri::command]
pub(crate) fn quit_now(app: AppHandle) {
    let state = app.state::<AppState>();
    if state.session_ending.load(Ordering::SeqCst) {
        state.flushed.store(true, Ordering::SeqCst);
    } else {
        app.exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    #[test]
    fn the_hotkey_label_reads_like_the_settings_field() {
        assert_eq!(hotkey_label("ctrl+alt+v"), "Ctrl+Alt+V");
        assert_eq!(hotkey_label("ctrl+shift+f12"), "Ctrl+Shift+F12");
        assert_eq!(hotkey_label(""), "");
    }

    #[test]
    fn the_layout_notice_names_the_layout_the_hotkey_and_the_character() {
        let text = hotkey_layout_notice("ctrl+alt+v", "@", "Czech");
        assert_eq!(
            text,
            "On your Czech keyboard layout, Ctrl+Alt+V is how you type @, and Promptline takes it while it runs. Choose another combination under Settings → Global hotkey."
        );
        let text = hotkey_layout_notice("ctrl+alt+e", "€", "Hungarian");
        assert!(
            text.starts_with("On your Hungarian keyboard layout, Ctrl+Alt+E is how you type €,")
        );
    }

    #[test]
    fn only_files_under_the_data_folder_are_admitted() {
        let root = temp_dir("within");
        let data = root.join("data");
        fs::create_dir_all(data.join("packs")).unwrap();
        fs::write(data.join("packs").join("work.json"), "{}").unwrap();
        fs::write(root.join("outside.json"), "{}").unwrap();
        let inside = data.join("packs").join("work.json");
        // A file under the folder comes back as a plain path explorer takes
        let admitted = path_within(&data, &inside.to_string_lossy()).unwrap();
        assert!(
            !admitted.to_string_lossy().starts_with(r"\\?\"),
            "{}",
            admitted.display()
        );
        assert_eq!(fs::read_to_string(&admitted).unwrap(), "{}");
        // A sibling of the folder, and a traversal out of it, are refused
        let outside = root.join("outside.json");
        assert!(path_within(&data, &outside.to_string_lossy())
            .unwrap_err()
            .contains("outside"));
        let traversal = data
            .join("packs")
            .join("..")
            .join("..")
            .join("outside.json");
        assert!(path_within(&data, &traversal.to_string_lossy())
            .unwrap_err()
            .contains("outside"));
        // A file that isn't there is an error naming it, not a false refusal
        let missing = data.join("packs").join("missing.json");
        assert!(path_within(&data, &missing.to_string_lossy())
            .unwrap_err()
            .contains("missing.json"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn wr04_open_url_admits_only_the_links_the_app_opens() {
        let coffee = "https://buymeacoffee.com/alpaslanbek";
        assert_eq!(openable_url(coffee), Some(coffee));
        // The scheme's case is not part of the address
        assert_eq!(
            openable_url("HTTPS://buymeacoffee.com/alpaslanbek"),
            Some(coffee)
        );
        // Everything else is refused: other https pages, other paths and
        // hosts that merely start with the listed one, other schemes
        for refused in [
            "https://example.com",
            "https://buymeacoffee.com/someone-else",
            "https://buymeacoffee.com/alpaslanbek/extra",
            "https://buymeacoffee.com/alpaslanbek@evil.example",
            "https://buymeacoffee.com.evil.example/alpaslanbek",
            "http://buymeacoffee.com/alpaslanbek",
            "file:///C:/Windows/System32/calc.exe",
            "ms-msdt:/id",
            "calc.exe",
            "",
            "https:/",
            "éééé://buymeacoffee.com/alpaslanbek",
            // A multi-byte character across the scheme's length is no panic
            "abcdefgé",
        ] {
            assert_eq!(openable_url(refused), None, "{refused}");
        }
        assert!(open_url("https://example.com".into()).is_err());
    }

    #[test]
    fn wr04_open_url_admits_the_bug_form_and_no_lookalike() {
        let bug = "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md";
        assert_eq!(openable_url(bug), Some(bug));
        assert_eq!(
            openable_url(
                "HTTPS://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md"
            ),
            Some(bug)
        );
        // Only the scheme's case is forgiven: another repository or owner,
        // another template, an extra or a missing query, a trailing path or
        // fragment, plain http, or a host hidden behind userinfo is refused
        for refused in [
            "https://github.com/bekalpaslan/other/issues/new?template=bug_report.md",
            "https://github.com/someone-else/promptline/issues/new?template=bug_report.md",
            "https://github.com/bekalpaslan/promptline/issues/new?template=feature_request.md",
            "https://github.com/bekalpaslan/promptline/issues/new",
            "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md&title=x",
            "https://github.com/bekalpaslan/promptline/issues/new?title=x&template=bug_report.md",
            "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md/extra",
            "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md#x",
            "https://github.com/bekalpaslan/promptline/issues/new/?template=bug_report.md",
            "https://github.com/bekalpaslan/promptline/issues",
            "https://github.com/BEKALPASLAN/promptline/issues/new?template=bug_report.md",
            "https://GITHUB.COM/bekalpaslan/promptline/issues/new?template=bug_report.md",
            "http://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md",
            "https://github.com@evil.example/bekalpaslan/promptline/issues/new?template=bug_report.md",
            "https://github.com.evil.example/bekalpaslan/promptline/issues/new?template=bug_report.md",
            "https://evil.example/github.com/bekalpaslan/promptline/issues/new?template=bug_report.md",
            " https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md",
            "https://github.com/bekalpaslan/promptline/issues/new?template=bug_report.md ",
        ] {
            assert_eq!(openable_url(refused), None, "{refused}");
        }
    }

    #[test]
    fn hotkey_config_falls_back_to_the_default_when_unparseable() {
        let default: Shortcut = Config::default().hotkey.parse().unwrap();
        assert_eq!(resolve_hotkey("not a hotkey"), default);
        assert_eq!(resolve_hotkey(""), default);
        assert_eq!(
            resolve_hotkey("ctrl+shift+v"),
            "ctrl+shift+v".parse::<Shortcut>().unwrap()
        );
        assert_ne!(resolve_hotkey("ctrl+shift+v"), default);
    }

    #[test]
    fn a_hotkey_without_a_modifier_is_refused_everywhere() {
        // The parser itself takes a bare letter; a hand-edited config with
        // one would capture it system-wide
        assert!("a".parse::<Shortcut>().is_ok());
        let err = parse_hotkey("a").unwrap_err();
        assert!(err.contains("modifier"), "{err}");
        assert!(parse_hotkey("f5").is_err());
        assert!(parse_hotkey("").is_err());
        assert!(parse_hotkey("ctrl+shift+v").is_ok());
        assert!(parse_hotkey("alt+f5").is_ok());
        // From the config it falls back to the default; from Settings it is
        // an error the user sees
        let default: Shortcut = Config::default().hotkey.parse().unwrap();
        assert_eq!(resolve_hotkey("a"), default);
        assert_eq!(resolve_hotkey("f5"), default);
    }

    #[test]
    fn every_key_the_recorder_can_emit_parses_as_a_hotkey() {
        // The vocabulary of hotkeyKeyName in ui/core.js, kept in step by
        // hand: the recorder refuses anything outside it, so Apply can never
        // be refused for a key the recorder handed over
        let mut keys: Vec<String> = ('a'..='z').map(String::from).collect();
        keys.extend(('0'..='9').map(String::from));
        keys.extend((1..=12).map(|n| format!("f{n}")));
        keys.extend(",.;/-='`[]\\".chars().map(String::from));
        keys.extend(
            [
                "space",
                "enter",
                "backspace",
                "delete",
                "insert",
                "home",
                "end",
                "pageup",
                "pagedown",
                "arrowup",
                "arrowdown",
                "arrowleft",
                "arrowright",
            ]
            .map(String::from),
        );
        assert_eq!(keys.len(), 26 + 10 + 12 + 11 + 13);
        for key in &keys {
            for mods in ["ctrl", "alt", "shift", "super", "ctrl+alt+shift+super"] {
                let combo = format!("{mods}+{key}");
                assert!(parse_hotkey(&combo).is_ok(), "{combo}");
            }
        }
        // What the recorder refuses (Shift+1 arrives as "!", a dead key as
        // "Dead") would have been refused here
        for combo in ["ctrl+!", "ctrl+<", "ctrl+dead", "ctrl+ü", "ctrl+tab+"] {
            assert!(parse_hotkey(combo).is_err(), "{combo}");
        }
    }
}
