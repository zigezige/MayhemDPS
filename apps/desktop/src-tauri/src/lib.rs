mod commands;
mod lcu;
mod sgp;
mod storage;
mod sync_engine;
mod tray;
mod watcher;
use commands::*;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SyncState::default())
        .manage(watcher::Settings::default())
        .setup(tray::setup)
        .on_window_event(tray::window_event)
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("local-navigation")
                .on_navigation(|window, url| {
                    window.label() == "main"
                        && (matches!(
                            (url.scheme(), url.host_str(), url.port()),
                            ("https" | "http", Some("tauri.localhost"), None)
                                | ("tauri", Some("localhost"), None)
                        ) || (cfg!(debug_assertions)
                            && url.origin().ascii_serialization() == "http://127.0.0.1:5173"))
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            tray::set_desktop_preferences,
            get_desktop_config,
            save_desktop_credentials,
            clear_desktop_credentials,
            set_lockfile_path,
            pick_lockfile,
            check_lcu_status,
            start_team_sync,
            cancel_team_sync,
            check_desktop_update,
            install_desktop_update
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 MayhemDPS");
}
