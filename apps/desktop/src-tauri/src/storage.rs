use keyring::{Entry, Error};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

const STORE: &str = "Windows 凭据管理器不可用，请检查当前 Windows 账号。";
const CONFIG: &str = "无法读写桌面端配置。";
#[derive(Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub server_url: String,
    pub lockfile_path: Option<String>,
    pub auto_sync_enabled: bool,
    pub minimize_to_tray: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            lockfile_path: None,
            auto_sync_enabled: false,
            minimize_to_tray: true,
        }
    }
}
static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub fn preferences(app: &AppHandle, auto: bool, minimize: Option<bool>) -> Result<Config, String> {
    let _lock = WRITE.lock().map_err(|_| CONFIG)?;
    let mut c = config(app)?;
    c.auto_sync_enabled = auto;
    if let Some(value) = minimize {
        c.minimize_to_tray = value;
    }
    save(app, &c)?;
    Ok(c)
}
#[derive(Serialize)]
pub struct DesktopConfig {
    #[serde(flatten)]
    pub config: Config,
    pub token: Option<String>,
}
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|_| CONFIG)?;
    fs::create_dir_all(&dir).map_err(|_| CONFIG)?;
    Ok(dir.join("config.json"))
}
pub fn config(app: &AppHandle) -> Result<Config, String> {
    match fs::read(file(app)?) {
        Ok(data) => serde_json::from_slice(&data).map_err(|_| CONFIG.into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(_) => Err(CONFIG.into()),
    }
}
fn save(app: &AppHandle, c: &Config) -> Result<(), String> {
    let path = file(app)?;
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(c).map_err(|_| CONFIG)?).map_err(|_| CONFIG)?;
    fs::rename(tmp, path).map_err(|_| CONFIG.into())
}
pub fn origin(input: &str) -> Result<String, String> {
    let url = Url::parse(input).map_err(|_| "无效的服务器地址")?;
    let dev = cfg!(debug_assertions)
        && url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    let ipv4_http = url.scheme() == "http"
        && url
            .host_str()
            .and_then(|h| h.parse::<std::net::Ipv4Addr>().ok())
            .is_some_and(|ip| ip.octets()[0] != 0 && !ip.is_loopback());
    if (!dev && !ipv4_http && url.scheme() != "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("服务器地址必须使用 HTTPS（或纯 IPv4 HTTP）且不能包含账号密码。".into());
    }
    Ok(url.origin().ascii_serialization())
}
fn entry() -> Result<Entry, String> {
    Entry::new("com.mayhemdps.desktop", "team").map_err(|_| STORE.into())
}
pub fn load(app: &AppHandle) -> Result<DesktopConfig, String> {
    let mut config = config(app)?;
    if config.server_url.is_empty() {
        return Ok(DesktopConfig {
            config,
            token: None,
        });
    }
    config.server_url = origin(&config.server_url)?;
    // Bind the credential to the trusted origin, even if config.json is edited externally.
    let token = match entry()?.get_password() {
        Ok(pair) => pair
            .split_once('\n')
            .filter(|(url, _)| *url == config.server_url)
            .map(|(_, t)| t.to_owned()),
        Err(Error::NoEntry) => None,
        Err(_) => return Err(STORE.into()),
    };
    Ok(DesktopConfig { config, token })
}
pub fn credentials(app: &AppHandle, url: &str, token: &str) -> Result<(), String> {
    let _lock = WRITE.lock().map_err(|_| CONFIG)?;
    let mut c = config(app)?;
    c.server_url = origin(url)?;
    if !token.starts_with("mdps_")
        || token.len() != 48
        || !token
            .bytes()
            .all(|x| x.is_ascii_alphanumeric() || x == b'-' || x == b'_')
    {
        return Err("个人密钥格式不正确。".into());
    }
    save(app, &c)?;
    entry()?
        .set_password(&format!("{}\n{}", c.server_url, token))
        .map_err(|_| STORE.into())
}
pub fn clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(_) => Err(STORE.into()),
    }
}
pub fn lockfile(app: &AppHandle, path: Option<String>) -> Result<(), String> {
    if let Some(p) = &path {
        let file = Path::new(p);
        if !file.is_absolute()
            || !file
                .file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case("lockfile"))
            || p.starts_with(r"\\")
            || p.starts_with("//")
            || !file.is_file()
        {
            return Err("请选择本机 LeagueClient 目录中的 lockfile 文件。".into());
        }
    }
    let _lock = WRITE.lock().map_err(|_| CONFIG)?;
    let mut c = config(app)?;
    c.lockfile_path = path;
    save(app, &c)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins() {
        let legacy: Config = serde_json::from_str("{}").unwrap();
        assert!(legacy.minimize_to_tray && !legacy.auto_sync_enabled);
        assert!(origin("http://team.example").is_err());
        assert!(origin("https://user@team.example").is_err());
        assert_eq!(
            origin("https://team.example/invite").unwrap(),
            "https://team.example"
        );
        assert_eq!(
            origin("http://127.0.0.1:3000").is_ok(),
            cfg!(debug_assertions)
        );
        assert!(!serde_json::to_string(&Config::default())
            .unwrap()
            .contains("token"));
    }
}
