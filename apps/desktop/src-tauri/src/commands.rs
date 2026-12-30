use crate::{
    lcu, storage,
    sync_engine::{self, Event, Request},
};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub struct SyncState(Mutex<Option<CancellationToken>>);

struct SyncGuard<'a> {
    state: &'a SyncState,
    cancel: CancellationToken,
}
impl SyncState {
    fn acquire(&self) -> Result<SyncGuard<'_>, String> {
        let mut current = self.0.lock().map_err(|_| "同步状态异常")?;
        if current.is_some() {
            return Err("本机已有同步任务正在执行。".into());
        }
        let cancel = CancellationToken::new();
        *current = Some(cancel.clone());
        Ok(SyncGuard {
            state: self,
            cancel,
        })
    }
}
impl Drop for SyncGuard<'_> {
    fn drop(&mut self) {
        self.state
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
    }
}
struct BusyIcon<'a>(&'a AppHandle);
impl Drop for BusyIcon<'_> {
    fn drop(&mut self) {
        crate::tray::busy(self.0, false);
    }
}

#[cfg(test)]
#[tokio::test]
async fn dropped_task_releases_sync_lease() {
    let state = std::sync::Arc::new(SyncState::default());
    let worker = state.clone();
    let (send, ready) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        let _guard = worker.acquire().unwrap();
        send.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    ready.await.unwrap();
    assert!(state.acquire().is_err());
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert!(state.acquire().is_ok());
}

#[tauri::command]
pub fn get_desktop_config(app: AppHandle) -> Result<storage::DesktopConfig, String> {
    storage::load(&app)
}
#[tauri::command]
pub fn save_desktop_credentials(
    app: AppHandle,
    server_url: String,
    token: String,
) -> Result<(), String> {
    storage::credentials(&app, &server_url, &token)?;
    crate::watcher::changed(&app);
    Ok(())
}
#[tauri::command]
pub fn clear_desktop_credentials(
    app: AppHandle,
    state: State<'_, SyncState>,
) -> Result<(), String> {
    cancel_team_sync(state)?;
    storage::clear()?;
    crate::watcher::changed(&app);
    Ok(())
}
#[tauri::command]
pub fn set_lockfile_path(app: AppHandle, lockfile_path: Option<String>) -> Result<(), String> {
    storage::lockfile(&app, lockfile_path)?;
    crate::watcher::changed(&app);
    Ok(())
}
#[tauri::command]
pub async fn pick_lockfile(app: AppHandle) -> Result<Option<String>, String> {
    let (send, recv) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("请选择 LeagueClient 目录中的 lockfile")
        .pick_file(move |file| {
            let _ = send.send(file);
        });
    let selected = recv.await.map_err(|_| "文件选择器已关闭。")?;
    if let Some(file) = selected {
        let path = file
            .into_path()
            .map_err(|_| "请选择本机文件。")?
            .to_string_lossy()
            .into_owned();
        set_lockfile_path(app, Some(path.clone()))?;
        return Ok(Some(path));
    }
    Ok(None)
}
#[tauri::command]
pub async fn check_lcu_status(app: AppHandle) -> Result<lcu::LcuStatus, String> {
    let config = storage::config(&app)?;
    Ok(lcu::status(config.lockfile_path.as_deref()).await)
}
#[tauri::command]
pub async fn start_team_sync(
    app: AppHandle,
    state: State<'_, SyncState>,
    request: Request,
) -> Result<Event, String> {
    launch(&app, &state, request, false).await
}
pub async fn background(app: AppHandle) {
    if let Err(msg) = launch(&app, &app.state::<SyncState>(), Request::current(), true).await {
        let mut e = Event::default();
        e.background = true;
        e.emit(&app, "skipped", msg);
    }
}
pub fn running(app: &AppHandle) -> bool {
    app.state::<SyncState>().0.lock().is_ok_and(|v| v.is_some())
}
async fn launch(
    app: &AppHandle,
    state: &SyncState,
    request: Request,
    background: bool,
) -> Result<Event, String> {
    let guard = state.acquire()?;
    if crate::tray::exiting(app) {
        return Err("应用正在退出。".into());
    }
    let config = storage::load(app)?;
    if config.token.is_none() {
        return Err("请先登录车队。".into());
    }
    let _icon = BusyIcon(app);
    crate::tray::busy(app, true);
    Ok(sync_engine::run(app, config, request, guard.cancel.clone(), background).await)
}
#[tauri::command]
pub fn cancel_team_sync(state: State<'_, SyncState>) -> Result<(), String> {
    if let Some(cancel) = state.0.lock().map_err(|_| "同步状态异常")?.as_ref() {
        cancel.cancel()
    }
    Ok(())
}
#[derive(Serialize)]
pub struct UpdateInfo {
    available: bool,
    version: Option<String>,
    notes: Option<String>,
}
async fn update(app: &AppHandle) -> Result<Option<Update>, String> {
    if app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u["pubkey"].as_str())
        == Some("REPLACE_WITH_TAURI_PUBLIC_KEY")
    {
        return Err("当前构建尚未配置更新地址和签名公钥。".into());
    }
    let updater = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|_| "更新配置无效。")?;
    let pending = updater
        .check()
        .await
        .map_err(|_| "无法检查版本，请确认更新清单可访问。")?;
    if pending
        .as_ref()
        .is_some_and(|u| u.download_url.scheme() != "https")
    {
        return Err("更新包必须使用 HTTPS。".into());
    }
    Ok(pending)
}
#[tauri::command]
pub async fn check_desktop_update(app: AppHandle) -> Result<UpdateInfo, String> {
    Ok(match update(&app).await? {
        Some(u) => UpdateInfo {
            available: true,
            version: Some(u.version),
            notes: u.body,
        },
        None => UpdateInfo {
            available: false,
            version: None,
            notes: None,
        },
    })
}
#[tauri::command]
pub async fn install_desktop_update(
    app: AppHandle,
    version: String,
    state: State<'_, SyncState>,
) -> Result<(), String> {
    if state.0.lock().map_err(|_| "同步状态异常")?.is_some() {
        return Err("请在同步结束后安装更新。".into());
    }
    let u = update(&app)
        .await?
        .filter(|u| u.version == version)
        .ok_or("版本已变化，请重新检查更新。")?;
    u.download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| "下载、验签或安装失败，请检查更新文件。".into())
}
