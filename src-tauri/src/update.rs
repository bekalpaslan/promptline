//! The update check: `Config`'s switch, and the five commands the manager
//! calls to read its state, check by hand, install, or dismiss an offer.
//! Rust fetches one fixed URL (`plugins.updater.endpoints` in
//! `tauri.conf.json`) through `tauri-plugin-updater`, which also verifies
//! the signature before anything installs. Every build carries it: the
//! store build that compiled it out went with the Store listing
//! (2026-10-29).

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::store::{data_dir, load_config_from_disk, save_config, write_atomic};
use crate::AppState;

/// The AUMID and the bundle identifier (`tauri.conf.json`'s `identifier`):
/// the toast is shown under this id, and the Start Menu shortcut the
/// installer made carries the same one, so the process, its windows and
/// its toasts are one app to Windows.
pub(crate) const APP_ID: &str = "io.github.bekalpaslan.promptline";

/// What the manager shows in the offer: the version found and its release
/// notes (the same ones on the GitHub release).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct UpdateInfo {
    pub(crate) version: String,
    pub(crate) notes: String,
}

/// What Settings' About card and the offer dialog need: whether the daily
/// check is on, and what it last found.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateState {
    pub(crate) auto_check: bool,
    pub(crate) available: Option<UpdateInfo>,
}

#[tauri::command]
pub(crate) fn get_update_state(app: AppHandle) -> Result<UpdateState, String> {
    let state = app.state::<AppState>();
    let _guard = state.store.lock().unwrap();
    let config = load_config_from_disk(&app)?;
    Ok(UpdateState {
        auto_check: config.update_check,
        available: pending_info(&app),
    })
}

#[tauri::command]
pub(crate) fn set_update_check(app: AppHandle, enabled: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    config.update_check = enabled;
    save_config(&app, &config)
}

/// Later (D-07): silence the toast for this version only. The tray item and
/// the About card keep offering it; a newer version notifies again.
#[tauri::command]
pub(crate) fn dismiss_update(app: AppHandle, version: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _guard = state.store.lock().unwrap();
    let mut config = load_config_from_disk(&app)?;
    config.update_notified = version;
    save_config(&app, &config)
}

#[tauri::command]
pub(crate) async fn check_for_updates(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    check_by_hand(&app).await
}

#[tauri::command]
pub(crate) async fn install_update(app: AppHandle) -> Result<(), String> {
    install(&app).await
}

/// The update the plugin found, held so `install` doesn't have to check
/// again: a second network round trip right before installing would
/// only add a place for the check to disagree with itself.
#[derive(Default)]
pub(crate) struct UpdateSlot {
    pending: Mutex<Option<tauri_plugin_updater::Update>>,
    /// Set by `step_aside` just before the installer launches, so a launch
    /// that fails knows there is a tray icon and a manager to bring back
    stepped_aside: AtomicBool,
}

/// Return what `install` took when the install failed. A check that ran
/// meanwhile may have stored a newer find; that one stays.
fn put_back<T>(slot: &Mutex<Option<T>>, value: T) {
    let mut pending = slot.lock().unwrap();
    if pending.is_none() {
        *pending = Some(value);
    }
}

/// Empty the slot, answering whether it held an offer to take back.
fn withdraw<T>(slot: &Mutex<Option<T>>) -> bool {
    slot.lock().unwrap().take().is_some()
}

pub(crate) fn pending_info(app: &AppHandle) -> Option<UpdateInfo> {
    let slot = app.try_state::<UpdateSlot>()?;
    let pending = slot.pending.lock().unwrap();
    pending.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone().unwrap_or_default(),
    })
}

/// A version notifies once: `found` is announced only when it differs
/// from the last one the user was told about (shown, dismissed, or
/// found by hand). A newer version after that one notifies again.
pub(crate) fn should_notify(found: &str, notified: &str) -> bool {
    found != notified
}

/// Due for a check: never checked before, or at least a day of
/// wall-clock time has passed since `last`. A clock moved backwards
/// makes `duration_since` fail, which is also treated as due — waiting
/// out a full day again over a clock change would be the wrong kind of
/// patient.
pub(crate) fn due(last: Option<SystemTime>, now: SystemTime) -> bool {
    const DAY: std::time::Duration = std::time::Duration::from_secs(24 * 3600);
    match last {
        None => true,
        Some(t) => match now.duration_since(t) {
            Ok(elapsed) => elapsed >= DAY,
            Err(_) => true,
        },
    }
}

pub(crate) async fn check(app: &AppHandle) -> Result<Option<UpdateInfo>, String> {
    let handle = app.clone();
    let update = app
        .updater_builder()
        .on_before_exit(move || step_aside(&handle))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let Some(update) = update else {
        withdraw_offer(app);
        return Ok(None);
    };
    let info = UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
    };
    if let Some(slot) = app.try_state::<UpdateSlot>() {
        *slot.pending.lock().unwrap() = Some(update);
    }
    let _ = app.emit("update-available", &info);
    Ok(Some(info))
}

/// A check that finds nothing newer while an offer stands: the feed was
/// rolled back past the release offered, so the offer goes too, from the
/// slot, the tray and the manager (`update-available` with `null`). It used
/// to stay until a restart, so About and the tray kept offering a withdrawn
/// release that "Check for updates" said wasn't there (audit A1, L4). With
/// no offer standing, nothing is emitted.
fn withdraw_offer(app: &AppHandle) {
    let Some(slot) = app.try_state::<UpdateSlot>() else {
        return;
    };
    if withdraw(&slot.pending) {
        crate::set_tray_update(app, None);
        let _ = app.emit("update-available", None::<UpdateInfo>);
    }
}

/// The manual button (Settings' About card): unlike the automatic loop
/// it marks the version notified regardless, since the user has now
/// seen it here.
pub(crate) async fn check_by_hand(app: &AppHandle) -> Result<Option<UpdateInfo>, String> {
    let result = check(app).await;
    if let Err(e) = &result {
        log::warn!("update check failed: {e}");
    }
    if let Ok(Some(info)) = &result {
        crate::set_tray_update(app, Some(&info.version));
        let state = app.state::<AppState>();
        let _guard = state.store.lock().unwrap();
        if let Ok(mut config) = load_config_from_disk(app) {
            config.update_notified = info.version.clone();
            let _ = save_config(app, &config);
        }
    }
    result
}

pub(crate) async fn install(app: &AppHandle) -> Result<(), String> {
    let update = app
        .try_state::<UpdateSlot>()
        .and_then(|slot| slot.pending.lock().unwrap().take())
        .ok_or_else(|| "No update is waiting".to_string())?;
    let dir = data_dir(app);
    if let Err(e) = mark_reopen(&dir, &update.version) {
        log::warn!("couldn't note that the manager should reopen after the update: {e}");
    }
    if let Err(e) = update.download_and_install(|_, _| {}, || {}).await {
        clear_reopen(&dir);
        // The dialog offers Install again and About still names the
        // version: both need the update back in the slot, or the second
        // click answers "No update is waiting" until the next check
        if let Some(slot) = app.try_state::<UpdateSlot>() {
            put_back(&slot.pending, update);
            // Windows refused to launch the installer: what `step_aside`
            // hid comes back, so the tray works and the manager's error
            // toast is seen. A failed download or signature check never
            // got that far, and leaves both where the user had them
            if slot.stepped_aside.swap(false, Ordering::SeqCst) {
                crate::set_tray_visible(app, true);
                crate::show_main(app);
            }
        }
        return Err(e.to_string());
    }
    // On Windows the plugin exits the process before this returns; the
    // installer's passive mode relaunches Promptline itself (D-08). This
    // covers the platforms where it doesn't.
    app.restart()
}

/// In the data folder while an install begun from the manager is under
/// way: the version it installs.
const REOPEN_FILE: &str = "reopen-after-update";

/// The plugin hands the installer the running copy's arguments, and the
/// installer relaunches Promptline with them (NSIS `/ARGS`, the MSI's
/// `LAUNCHAPPARGS`), so a copy started with Windows came back with
/// `--hidden`, in the tray only, though the install was begun from the
/// manager (audit A1, L1). The plugin keeps those arguments to itself, so
/// the copy being replaced leaves this mark instead, and the relaunched one
/// reads it in `setup` (`reopen_after_update`).
fn mark_reopen(dir: &Path, version: &str) -> std::io::Result<()> {
    write_atomic(&dir.join(REOPEN_FILE), version.as_bytes())
}

fn clear_reopen(dir: &Path) {
    match fs::remove_file(dir.join(REOPEN_FILE)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            log::warn!("couldn't remove the reopen-after-update mark: {e}");
        }
        _ => {}
    }
}

/// Reads and removes the mark, answering whether it names `running`: only
/// the version the install put in place opens the manager. A mark left by
/// an install that never finished (the installer cancelled or refused, the
/// app quit mid-download) names a version that isn't running, and goes
/// without opening anything, so a later login launch still stays in the
/// tray.
fn take_reopen(dir: &Path, running: &str) -> bool {
    let Ok(text) = fs::read_to_string(dir.join(REOPEN_FILE)) else {
        return false;
    };
    clear_reopen(dir);
    text.trim() == running
}

/// Whether this start is the relaunch that ends an install begun from the
/// manager, and should open it whatever its arguments say. Called once,
/// early in `setup`; it consumes the mark either way.
pub(crate) fn reopen_after_update(app: &AppHandle) -> bool {
    take_reopen(&data_dir(app), &app.package_info().version.to_string())
}

/// The hook the plugin runs after the download is verified and written,
/// just before it launches the installer and, if that works, ends the
/// process. Its own hook (`cleanup_before_exit`) clears Tauri's resource
/// tables, the tray icon's only owner, so the icon was destroyed for good,
/// and Tauri's docs allow no further use of the app after it; when Windows
/// then refused the launch (an AppLocker or WDAC rule on %TEMP%, Defender's
/// attack surface rules on a first-day release, antivirus removing the
/// file) the app ran on with no tray icon and its error in a hidden
/// manager (audit A1, L3). This one hides the tray icon instead, which
/// leaves no ghost icon when the process ends either, and hides the
/// windows as before; `install` brings both back when the launch fails.
/// Nothing else the app needs at exit lives in those tables.
fn step_aside(app: &AppHandle) {
    if let Some(slot) = app.try_state::<UpdateSlot>() {
        slot.stepped_aside.store(true, Ordering::SeqCst);
    }
    crate::set_tray_visible(app, false);
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
}

/// First check about 10 s after startup, so it doesn't compete with
/// everything else `setup` does.
const STARTUP_DELAY: std::time::Duration = std::time::Duration::from_secs(10);
/// The loop wakes hourly rather than sleeping a full day: a monotonic
/// sleep stalls across system sleep, re-reading the config on each wake
/// means the Settings switch takes effect without a restart (D-03), and a
/// check that failed is tried again at the next wake (`wake`).
const WAKE: std::time::Duration = std::time::Duration::from_secs(3600);

/// Registers the plugin, then a startup check followed by an
/// hourly-woken daily one (`due`), each gated on `Config.update_check`
/// read fresh so a switch flipped in Settings takes effect without a
/// restart. Called once from `setup`, after the tray exists.
pub(crate) fn start(app: &AppHandle) {
    if let Err(e) = app.plugin(tauri_plugin_updater::Builder::new().build()) {
        log::warn!("couldn't register the updater plugin: {e}");
        return;
    }
    app.manage(UpdateSlot::default());

    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STARTUP_DELAY);
        let mut last: Option<SystemTime> = None;
        loop {
            last = wake(
                last,
                SystemTime::now(),
                || {
                    load_config_from_disk(&handle)
                        .map(|c| c.update_check)
                        .unwrap_or(true)
                },
                || tauri::async_runtime::block_on(auto_check(&handle)),
            );
            std::thread::sleep(WAKE);
        }
    });
}

/// One wake of the loop: when a check is `due` and the switch is on, run
/// it, and answer when the last one that reached the feed ran. Only a
/// check that got an answer counts: one that failed (the network not up
/// yet at login, a VPN still connecting) or was skipped with the switch
/// off leaves `last` alone, so the next hourly wake tries again rather
/// than a day later. A copy whose sessions are shorter than a day used to
/// depend on the check at login alone (audit A1, M2).
fn wake(
    last: Option<SystemTime>,
    now: SystemTime,
    enabled: impl FnOnce() -> bool,
    check: impl FnOnce() -> bool,
) -> Option<SystemTime> {
    if due(last, now) && enabled() && check() {
        Some(now)
    } else {
        last
    }
}

/// The startup and daily check: a failure stays silent (a warning in
/// promptline.log), a find offers the tray item always and the toast
/// only when `should_notify` says this version hasn't been shown yet.
/// Answers whether the check reached the feed, found something or not.
async fn auto_check(app: &AppHandle) -> bool {
    let found = match check(app).await {
        Err(e) => {
            log::warn!("update check failed: {e}");
            return false;
        }
        Ok(None) => return true,
        Ok(Some(info)) => info,
    };
    crate::set_tray_update(app, Some(&found.version));
    let notify = {
        let state = app.state::<AppState>();
        let _guard = state.store.lock().unwrap();
        let mut config = match load_config_from_disk(app) {
            Ok(c) => c,
            Err(e) => {
                log::warn!("update check: couldn't read the config: {e}");
                return true;
            }
        };
        let notify = should_notify(&found.version, &config.update_notified);
        if notify {
            config.update_notified = found.version.clone();
            if let Err(e) = save_config(app, &config) {
                log::warn!("update check: couldn't save the config: {e}");
            }
        }
        notify
    };
    if notify {
        show_toast(app, &found.version);
    }
    true
}

fn show_toast(app: &AppHandle, version: &str) {
    let handle = app.clone();
    let title = format!("Promptline {version} is available");
    let result = crate::platform::show_toast(
        APP_ID,
        &title,
        "Click to see what's new and install it.",
        Box::new(move || open_offer(&handle)),
    );
    if let Err(e) = result {
        log::warn!("couldn't show the update toast: {e}");
    }
}

/// Opens on a click (the toast or the tray item): shows the manager, then
/// hands it the pending offer. Opening happens only on a click — nothing
/// steals focus (D-05).
pub(crate) fn open_offer(app: &AppHandle) {
    let opening = match pending_info(app) {
        Some(info) => crate::Opening::Offer(info),
        None => crate::Opening::Plain,
    };
    crate::open_manager(app, opening);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a1_l1_the_relaunch_after_an_install_from_the_manager_opens_it_once() {
        let dir = crate::testing::temp_dir("reopen-after-update");
        mark_reopen(&dir, "0.2.34").unwrap();
        // The relaunch carries --hidden, but the mark names its version
        assert!(take_reopen(&dir, "0.2.34"));
        assert!(!dir.join(REOPEN_FILE).exists());
        // Consumed: the next login launch stays in the tray
        assert!(!take_reopen(&dir, "0.2.34"));
    }

    #[test]
    fn a1_l1_a_mark_left_by_an_install_that_never_finished_opens_nothing() {
        let dir = crate::testing::temp_dir("reopen-stale");
        // The installer was cancelled: the old version starts again later
        mark_reopen(&dir, "0.2.34").unwrap();
        assert!(!take_reopen(&dir, "0.2.33"));
        assert!(!dir.join(REOPEN_FILE).exists());
        // A launch that refused to run takes its mark back at once
        mark_reopen(&dir, "0.2.34").unwrap();
        clear_reopen(&dir);
        assert!(!take_reopen(&dir, "0.2.34"));
    }

    #[test]
    fn a_failed_install_puts_the_update_back_unless_a_newer_one_arrived() {
        let slot = Mutex::new(None);
        put_back(&slot, "0.2.31");
        assert_eq!(*slot.lock().unwrap(), Some("0.2.31"));
        // A check during the download found a newer one: it stays
        let slot = Mutex::new(Some("0.2.32"));
        put_back(&slot, "0.2.31");
        assert_eq!(*slot.lock().unwrap(), Some("0.2.32"));
    }

    #[test]
    fn a1_l4_a_check_that_finds_nothing_takes_back_a_standing_offer_once() {
        // The feed was rolled back past the release offered: the offer
        // goes, and says so (the caller rebuilds the tray and emits null)
        let slot = Mutex::new(Some("0.2.34"));
        assert!(withdraw(&slot));
        assert_eq!(*slot.lock().unwrap(), None);
        // Nothing standing: nothing to take back, so nothing is emitted
        assert!(!withdraw(&slot));
    }

    #[test]
    fn a_version_notifies_once_and_a_newer_one_notifies_again() {
        assert!(should_notify("0.2.18", ""));
        assert!(!should_notify("0.2.18", "0.2.18"));
        assert!(should_notify("0.2.19", "0.2.18"));
    }

    #[test]
    fn the_daily_check_is_due_on_first_run_and_after_a_day() {
        let now = SystemTime::now();
        assert!(due(None, now));
        assert!(!due(
            Some(now - std::time::Duration::from_secs(23 * 3600)),
            now
        ));
        assert!(due(
            Some(now - std::time::Duration::from_secs(24 * 3600)),
            now
        ));
        // A clock moved back makes `duration_since` fail; treated as due
        // rather than waiting out a full day again
        assert!(due(Some(now + std::time::Duration::from_secs(3600)), now));
    }

    #[test]
    fn a1_m2_a_check_that_failed_or_was_switched_off_is_tried_again_at_the_next_wake() {
        use std::cell::Cell;
        let hour = std::time::Duration::from_secs(3600);
        let login = SystemTime::now();
        let checks = Cell::new(0);
        let check = |reached: bool| {
            let checks = &checks;
            move || {
                checks.set(checks.get() + 1);
                reached
            }
        };

        // The check at login fails (Wi-Fi or the VPN not up yet): nothing
        // counts, so the wake an hour later checks again
        let last = wake(None, login, || true, check(false));
        assert_eq!(last, None);
        let last = wake(last, login + hour, || true, check(true));
        assert_eq!(last, Some(login + hour));
        assert_eq!(checks.get(), 2);

        // Once one reached the feed, the next waits out the day
        let last = wake(last, login + 2 * hour, || true, check(true));
        assert_eq!(last, Some(login + hour));
        assert_eq!(checks.get(), 2);
        let last = wake(last, login + 25 * hour, || true, check(true));
        assert_eq!(last, Some(login + 25 * hour));
        assert_eq!(checks.get(), 3);

        // Switched off: no check, and nothing counts, so switching it on
        // checks at the next wake rather than up to a day later
        let last = wake(None, login, || false, check(true));
        assert_eq!(last, None);
        assert_eq!(checks.get(), 3);
        let last = wake(last, login + hour, || true, check(true));
        assert_eq!(last, Some(login + hour));
        assert_eq!(checks.get(), 4);
    }

    #[test]
    fn the_app_id_matches_the_bundle_identifier() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"].as_str().unwrap(), super::APP_ID);
    }

    // Fresh-eyes 2026-11-02, P1(d). The feed isn't signed, so without this it
    // could offer an old build, whose signature names no version, under a
    // higher number. Read through the plugin's own Config: a misspelt key
    // would quietly default to off.
    #[test]
    fn an_update_must_be_signed_for_the_version_the_feed_offers() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater: tauri_plugin_updater::Config =
            serde_json::from_value(conf["plugins"]["updater"].clone()).unwrap();
        assert!(updater.require_signed_version);
    }

    /// The minisign public key (id 80073467BF22889) every release since
    /// 0.2.17 carries, as `tauri.conf.json` holds it.
    const RELEASED_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDgwMDczNDY3QkYyMjg4OQpSV1NKS1BKN1JuTUFDTDEydUwxQzBma0pFajVhY3VHS0sxWTFzWUw2NFhCTzFhL0RwVUl0eDU3cQo=";

    // Audit A1, M3. `verify-updater-sig` checks a build against whatever key
    // the config holds now, so a regenerated keypair whose public half is
    // pasted in passes every step of the release, and every installed copy
    // then refuses the update. Read through the plugin's own Config, like
    // the test above, so a misspelt key fails here too.
    #[test]
    fn a1_m3_the_updater_public_key_is_the_one_released_copies_trust() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater: tauri_plugin_updater::Config =
            serde_json::from_value(conf["plugins"]["updater"].clone()).unwrap();
        assert_eq!(
            updater.pubkey, RELEASED_PUBKEY,
            "plugins.updater.pubkey in tauri.conf.json changed. Every installed copy \
             (0.2.17 onward) trusts only the key compiled into it, so a release signed \
             with another key fails at Install on all of them, and no update can reach \
             them to fix it (CLAUDE.md, Signing key custody: the key must never change \
             once a release carries it). Put the released key back and sign with its \
             private half; if that is truly lost, it is the maintainer's decision, not \
             an edit to this test."
        );
    }
}
