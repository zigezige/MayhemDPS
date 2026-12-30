use crate::{commands, storage, watcher};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

struct Tray {
    auto: CheckMenuItem<tauri::Wry>,
    exiting: AtomicBool,
}
pub fn exiting(app: &AppHandle) -> bool {
    app.state::<Tray>().exiting.load(Ordering::Acquire)
}
pub fn busy(app: &AppHandle, working: bool) {
    if let Some(icon) = app.tray_by_id("team") {
        let _ = icon.set_tooltip(Some(if working {
            "MayhemDPS · 同步中"
        } else {
            "MayhemDPS · 空闲"
        }));
    }
}
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
fn exit(app: &AppHandle) {
    if app.state::<Tray>().exiting.swap(true, Ordering::AcqRel) {
        return;
    }
    let _ = commands::cancel_team_sync(app.state());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Run creation and finish each have a 30 second HTTP timeout.
        let _ = tokio::time::timeout(Duration::from_secs(65), async {
            while commands::running(&app) {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await;
        app.exit(0);
    });
}
pub fn window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if storage::config(window.app_handle()).is_ok_and(|c| c.minimize_to_tray) {
            let _ = window.hide();
        } else {
            exit(window.app_handle());
        }
    }
}
#[tauri::command]
pub fn set_desktop_preferences(
    app: AppHandle,
    auto_sync_enabled: bool,
    minimize_to_tray: bool,
) -> Result<(), String> {
    apply(&app, auto_sync_enabled, Some(minimize_to_tray))
}
fn apply(app: &AppHandle, auto: bool, minimize: Option<bool>) -> Result<(), String> {
    let item = &app.state::<Tray>().auto;
    let config = storage::preferences(app, auto, minimize).inspect_err(|_| {
        if let Ok(c) = storage::config(app) {
            let _ = item.set_checked(c.auto_sync_enabled);
        }
    })?;
    watcher::changed(app);
    let _ = app.emit_to("main", "desktop-preferences", &config);
    item.set_checked(auto)
        .map_err(|_| "托盘菜单更新失败。".to_string())
}
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let open = MenuItem::with_id(app, "open", "打开 MayhemDPS", true, None::<&str>)?;
    let sync = MenuItem::with_id(app, "sync", "立即增量同步车队", true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(
        app,
        "auto",
        "后台自动同步",
        true,
        storage::config(app.handle())
            .unwrap_or_default()
            .auto_sync_enabled,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "退出应用", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &sync, &auto, &quit])?;
    app.manage(Tray {
        auto,
        exiting: AtomicBool::new(false),
    });
    TrayIconBuilder::with_id("team")
        .icon(app.default_window_icon().ok_or("缺少托盘图标")?.clone())
        .tooltip("MayhemDPS · 空闲")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => show(tray.app_handle()),
            _ => {}
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "sync" => {
                tauri::async_runtime::spawn(commands::background(app.clone()));
            }
            "auto" => {
                if let Ok(on) = app.state::<Tray>().auto.is_checked() {
                    let _ = apply(app, on, None);
                }
            }
            "quit" => exit(app),
            _ => {}
        })
        .build(app)?;
    tauri::async_runtime::spawn(watcher::run(app.handle().clone()));
    Ok(())
}
