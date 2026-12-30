use crate::{commands, lcu::Lcu, storage};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::{
    net::TcpStream,
    sync::Notify,
    time::{sleep, timeout},
};
use tokio_tungstenite::{
    client_async_tls_with_config,
    tungstenite::{client::IntoClientRequest, Message},
    Connector, MaybeTlsStream, WebSocketStream,
};

const TOPIC: &str = "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase";
const BUFFER: Duration = Duration::from_secs(15);
const COOLDOWN: Duration = Duration::from_secs(180);
type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

#[derive(Default)]
pub struct Settings(Notify);
pub fn changed(app: &AppHandle) {
    app.state::<Settings>().0.notify_one();
}

#[derive(Default)]
struct Phases {
    previous: Option<String>,
    last: Option<Instant>,
    due: Option<Instant>,
}
impl Phases {
    fn observe(&mut self, phase: &str, now: Instant) {
        let prev = self.previous.as_deref();
        let lobby = matches!(phase, "Lobby" | "None");
        let trigger = (phase == "EndOfGame" && prev != Some(phase))
            || (lobby
                && matches!(
                    prev,
                    None | Some("InProgress" | "WaitingForStats" | "PreEndOfGame")
                ));
        if matches!(phase, "InProgress" | "GameStart" | "ChampSelect") {
            self.due = None;
        }
        if trigger
            && self.due.is_none()
            && self.last.is_none_or(|t| now.duration_since(t) >= COOLDOWN)
        {
            self.due = Some(now + BUFFER);
        }
        self.previous = Some(phase.to_owned());
    }
    fn take_due(&mut self, now: Instant) -> bool {
        if self.due.is_some_and(|t| now >= t) {
            self.due = None;
            self.last = Some(now);
            return true;
        }
        false
    }
}

async fn subscribe(lcu: &Lcu) -> Option<Socket> {
    let (port, token) = lcu.socket_auth();
    // Direct TCP plus a single handshake: no proxies or redirects with local credentials.
    let stream = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
        .await
        .ok()?;
    let mut req = format!("wss://127.0.0.1:{port}/")
        .into_client_request()
        .ok()?;
    let basic = STANDARD.encode(format!("riot:{token}"));
    req.headers_mut()
        .insert("Authorization", format!("Basic {basic}").parse().ok()?);
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .ok()?;
    let (mut socket, _) =
        client_async_tls_with_config(req, stream, None, Some(Connector::NativeTls(tls)))
            .await
            .ok()?;
    socket
        .send(Message::text(serde_json::json!([5, TOPIC]).to_string()))
        .await
        .ok()?;
    Some(socket)
}
async fn next(socket: &mut Socket) -> Option<String> {
    loop {
        match socket.next().await?.ok()? {
            Message::Close(_) => return None,
            Message::Text(s) => {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else {
                    continue;
                };
                if v[0] == 8 && v[1] == TOPIC {
                    if let Some(phase) = v[2]["data"].as_str() {
                        return Some(phase.to_owned());
                    }
                }
            }
            _ => {}
        }
    }
}

async fn connected(app: &AppHandle, lcu: Lcu, phases: &mut Phases) {
    let mut socket = timeout(Duration::from_secs(4), subscribe(&lcu))
        .await
        .ok()
        .flatten();
    let mut retry = Instant::now() + Duration::from_secs(60);
    let Some(initial) = lcu.phase().await else {
        return;
    };
    phases.observe(&initial, Instant::now());
    loop {
        let delay = phases
            .due
            .map(|t| t.saturating_duration_since(Instant::now()));
        let poll = if socket.is_some() { 60 } else { 15 };
        let phase = tokio::select! {
            _=sleep(delay.unwrap_or_default()),if delay.is_some()=>{
                if phases.take_due(Instant::now()){
                    tauri::async_runtime::spawn(commands::background(app.clone()));
                }
                continue
            }
            value=async{next(socket.as_mut().unwrap()).await},if socket.is_some()=>{
                if value.is_none(){
                    socket=None;
                    retry=Instant::now()+Duration::from_secs(60);
                    lcu.phase().await
                }else{value}
            }
            _=sleep(Duration::from_secs(poll))=>{
                if socket.is_none() && Instant::now()>=retry{
                    socket=timeout(Duration::from_secs(4),subscribe(&lcu)).await.ok().flatten();
                    retry=Instant::now()+Duration::from_secs(60);
                }
                lcu.phase().await
            }
        };
        let Some(phase) = phase else { return };
        phases.observe(&phase, Instant::now());
    }
}

pub async fn run(app: AppHandle) {
    let settings = app.state::<Settings>();
    let mut phases = Phases::default();
    loop {
        let enabled = storage::load(&app)
            .ok()
            .filter(|c| c.config.auto_sync_enabled && c.token.is_some());
        let Some(config) = enabled else {
            phases.previous = None;
            phases.due = None;
            settings.0.notified().await;
            continue;
        };
        let path = config.config.lockfile_path;
        tokio::select! {
            biased;
            _=settings.0.notified()=>continue,
            _=async {
                if let Ok(lcu)=Lcu::connect(path.as_deref()).await {
                    connected(&app,lcu,&mut phases).await;
                }
                phases.previous=None;
                phases.due=None;
                sleep(Duration::from_secs(30)).await;
            }=>{}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_buffer_and_cooldown() {
        let mut p = Phases::default();
        let t = Instant::now();
        p.observe("Lobby", t);
        assert!(!p.take_due(t + Duration::from_secs(14)));
        assert!(p.take_due(t + BUFFER));
        p.observe("None", t + BUFFER);
        p.observe("EndOfGame", t + BUFFER + Duration::from_secs(179));
        assert!(p.due.is_none());
        p.observe("Lobby", t + BUFFER + COOLDOWN);
        p.observe("EndOfGame", t + BUFFER + COOLDOWN);
        assert!(p.take_due(t + BUFFER + COOLDOWN + BUFFER));
    }
    #[test]
    fn end_transitions() {
        let t = Instant::now();
        for prev in ["InProgress", "WaitingForStats", "PreEndOfGame"] {
            for next in ["Lobby", "None", "EndOfGame"] {
                let mut p = Phases::default();
                p.observe(prev, t);
                assert!(p.due.is_none());
                p.observe(next, t);
                p.observe(next, t);
                assert!(p.take_due(t + BUFFER));
                assert!(!p.take_due(t + BUFFER));
            }
        }
    }
    #[test]
    fn no_upload_during_play() {
        let mut p = Phases::default();
        let t = Instant::now();
        p.observe("None", t);
        p.observe("InProgress", t);
        assert!(!p.take_due(t + BUFFER));
    }
}
