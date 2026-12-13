// The manager's side of update.rs: Rust makes the one request (it checks
// https://promptline.cc/latest.json once at startup, then daily), never
// the webview, so the CSP's connect-src stays the IPC only.
// See `UpdateInfo` / `UpdateState` in update.rs for the Rust shapes these
// mirror, and `update-available` / `update-offer` for the events it emits.
import { invoke } from "@tauri-apps/api/core"

export interface UpdateInfo {
  version: string
  notes: string
}

/** What Settings' About card and the offer dialog need; see `UpdateState` in update.rs */
export interface UpdateState {
  autoCheck: boolean
  available: UpdateInfo | null
}

/**
 * A check (automatic or by hand) found a newer version (`UpdateInfo`), or
 * found nothing newer while one was on offer (`null`: the feed went back a
 * release, so Rust has cleared its slot and the tray item, and the offer is
 * withdrawn). Rust sends nothing when a check finds nothing and nothing was
 * on offer.
 */
export const UPDATE_AVAILABLE = "update-available"
/** The toast or the tray item was clicked: open the manager's offer */
export const UPDATE_OFFER = "update-offer"

export const getUpdateState = () => invoke<UpdateState>("get_update_state")
export const setUpdateCheck = (enabled: boolean) => invoke<void>("set_update_check", { enabled })
export const checkForUpdates = () => invoke<UpdateInfo | null>("check_for_updates")
export const installUpdate = () => invoke<void>("install_update")
export const dismissUpdate = (version: string) => invoke<void>("dismiss_update", { version })
