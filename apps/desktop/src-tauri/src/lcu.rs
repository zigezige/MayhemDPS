use crate::sgp::{resolve_tencent_sgp_server_id, Server};
use reqwest::{redirect::Policy, Client};
use serde::Serialize;
use serde_json::Value;
use std::{path::Path, time::Duration};
use tokio::{process::Command, time::timeout};

const DENIED:&str="检测到 LeagueClientUx 正在运行，但无法读取 LCU 端口或令牌。客户端可能以管理员权限运行，请以管理员身份运行本应用，或手动选择 LeagueClient\\lockfile。";
const MISSING: &str = "未检测到运行中的 LeagueClientUx，请先打开 LOL 客户端并登录到大厅。";
const LOGIN: &str = "无法连接当前 LOL 账号，请确认已登录到大厅，或重新选择 lockfile。";

struct Credentials {
    port: u16,
    token: String,
    platform: Option<String>,
}
fn parse_args(line: &str) -> Option<Credentials> {
    let flag = |name: &str| {
        line.split_whitespace()
            .find_map(|part| part.trim_matches('"').strip_prefix(name))
            .filter(|s| !s.is_empty())
    };
    let port = flag("--app-port=")?.parse().ok()?;
    if port == 0 {
        return None;
    }
    Some(Credentials {
        port,
        token: flag("--remoting-auth-token=")?.to_owned(),
        platform: flag("--rso_platform_id=").map(str::to_owned),
    })
}
fn parse_lock(text: &str) -> Option<Credentials> {
    let fields: Vec<_> = text.trim().split(':').collect();
    if fields.len() != 5 || fields[0].is_empty() || fields[3].is_empty() || fields[4] != "https" {
        return None;
    }
    let port = fields[2].parse().ok()?;
    if port == 0 {
        return None;
    }
    Some(Credentials {
        port,
        token: fields[3].to_owned(),
        platform: None,
    })
}
async fn discover(path: Option<&str>) -> Result<Credentials, &'static str> {
    let ps = std::env::var_os("SystemRoot").ok_or(MISSING)?;
    let mut cmd =
        Command::new(Path::new(&ps).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.kill_on_drop(true).args(["-NoProfile","-NonInteractive","-Command",r#"
 if(Get-Process -Name LeagueClientUx -ErrorAction SilentlyContinue){'running'}
 Get-CimInstance Win32_Process -Filter "Name='LeagueClientUx.exe'" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty CommandLine
 "#]);
    let mut found = false;
    if let Ok(Ok(out)) = timeout(Duration::from_secs(8), cmd.output()).await {
        let lines = String::from_utf8_lossy(&out.stdout);
        if let Some(c) = lines.lines().find_map(parse_args) {
            return Ok(c);
        }
        found = lines
            .lines()
            .any(|s| s.trim() == "running" || s.contains("LeagueClientUx.exe"));
    }
    if let Some(p) = path {
        if let Ok(s) = tokio::fs::read_to_string(p).await {
            if let Some(c) = parse_lock(&s) {
                return Ok(c);
            }
            return Err("无法解析所选 lockfile，请确认路径和客户端状态。");
        }
    }
    Err(if found { DENIED } else { MISSING })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LcuStatus {
    connected: bool,
    area_id: Option<u32>,
    server_name: Option<&'static str>,
    riot_id: Option<String>,
    requires_lockfile: bool,
    message: &'static str,
}
pub struct Lcu {
    local: Client,
    credentials: Credentials,
    pub server: &'static Server,
    pub access: String,
    riot_id: String,
}
async fn get(
    local: &Client,
    c: &Credentials,
    endpoint: &str,
    query: &[(&str, &str)],
) -> Result<Value, &'static str> {
    local
        .get(format!("https://127.0.0.1:{}{}", c.port, endpoint))
        .query(query)
        .basic_auth("riot", Some(&c.token))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| LOGIN)?
        .json()
        .await
        .map_err(|_| LOGIN)
}
fn identity(data: &Value) -> Result<(&str, &str), &'static str> {
    let token = data["accessToken"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or(LOGIN)?;
    Ok((token, data["issuer"].as_str().unwrap_or("")))
}
fn name(v: &Value, fallback: &str) -> String {
    let n = v["gameName"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| v["displayName"].as_str())
        .unwrap_or(fallback);
    match v["tagLine"].as_str().filter(|s| !s.is_empty()) {
        Some(tag) => format!("{n}#{tag}"),
        None => n.to_string(),
    }
}
impl Lcu {
    pub fn socket_auth(&self) -> (u16, &str) {
        (self.credentials.port, &self.credentials.token)
    }
    pub async fn phase(&self) -> Option<String> {
        get(
            &self.local,
            &self.credentials,
            "/lol-gameflow/v1/gameflow-phase",
            &[],
        )
        .await
        .ok()?
        .as_str()
        .map(str::to_owned)
    }
    pub async fn connect(path: Option<&str>) -> Result<Self, &'static str> {
        let credentials = discover(path).await?;
        // Private client never accepts a caller-provided origin or follows redirects.
        let local = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .danger_accept_invalid_certs(true)
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| LOGIN)?;
        let (auth, current) = tokio::try_join!(
            get(&local, &credentials, "/entitlements/v1/token", &[]),
            get(
                &local,
                &credentials,
                "/lol-summoner/v1/current-summoner",
                &[]
            )
        )?;
        current["puuid"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or(LOGIN)?;
        let (token, issuer) = identity(&auth)?;
        let server = resolve_tencent_sgp_server_id(issuer, credentials.platform.as_deref())
            .ok_or("无法识别当前账号的国服大区。")?;
        Ok(Self {
            local,
            credentials,
            server,
            access: token.to_string(),
            riot_id: name(&current, "当前账号"),
        })
    }
    pub async fn refresh(&mut self) -> Result<(), &'static str> {
        let data = get(
            &self.local,
            &self.credentials,
            "/entitlements/v1/token",
            &[],
        )
        .await?;
        let (token, issuer) = identity(&data)?;
        if resolve_tencent_sgp_server_id(issuer, self.credentials.platform.as_deref())
            .map(|s| s.area)
            != Some(self.server.area)
        {
            return Err("客户端大区发生变化，请重新同步。");
        }
        self.access = token.to_string();
        Ok(())
    }
    pub async fn resolve(&self, riot_id: &str) -> Option<(String, String)> {
        let (game, tag) = riot_id.rsplit_once('#')?;
        let v = get(
            &self.local,
            &self.credentials,
            "/lol-summoner/v1/alias/lookup",
            &[("gameName", game.trim()), ("tagLine", tag.trim())],
        )
        .await
        .ok()?;
        let data = v.get("data").filter(|d| d.is_object()).unwrap_or(&v);
        let puuid = data["puuid"].as_str()?.trim().to_ascii_lowercase();
        if puuid.is_empty() {
            return None;
        }
        let alias = if data["tagLine"].is_string() {
            name(data, game)
        } else {
            riot_id.to_owned()
        };
        Some((puuid, alias))
    }
}
pub async fn status(path: Option<&str>) -> LcuStatus {
    match Lcu::connect(path).await {
        Ok(c) => LcuStatus {
            connected: true,
            area_id: Some(c.server.area),
            server_name: Some(c.server.name),
            riot_id: Some(c.riot_id),
            requires_lockfile: false,
            message: "已连接",
        },
        Err(message) => LcuStatus {
            connected: false,
            area_id: None,
            server_name: None,
            riot_id: None,
            requires_lockfile: message != MISSING,
            message,
        },
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_formats() {
        let c = parse_args(
            r#"Ux "--app-port=2111" "--remoting-auth-token=demo" "--rso_platform_id=HN1""#,
        )
        .unwrap();
        assert_eq!(c.port, 2111);
        assert_eq!(c.platform.as_deref(), Some("HN1"));
        assert!(parse_lock("LeagueClient:1:123:test:https").is_some());
        assert!(parse_lock("LeagueClient:1:0:test:http").is_none());
    }
}
