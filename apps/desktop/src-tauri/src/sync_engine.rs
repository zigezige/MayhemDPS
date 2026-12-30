use crate::{
    lcu::Lcu,
    sgp::{self, Failure, MAX_PAGES, PAGE_SIZE, QUEUE},
    storage::DesktopConfig,
};
use reqwest::{redirect::Policy, Client};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashSet, time::Duration};
use tauri::{AppHandle, Emitter};
use tokio::time::sleep;
use tokio_util::sync::CancellationToken;

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Incremental,
    FullRescan,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    year: i32,
    mode: Mode,
    #[serde(default)]
    force: bool,
    queue_id: u32,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Team {
    default_area_id: u32,
}
#[derive(Deserialize)]
struct Plan {
    team: Team,
    members: Vec<Member>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Member {
    id: u64,
    puuid: Option<String>,
    riot_id: String,
    stop_before_ms: i64,
    cursor: Cursor,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cursor {
    coverage_status: String,
    latest_match_ms: Option<i64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    run_id: String,
}
#[derive(Deserialize, Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Counts {
    inserted_matches: usize,
    inserted_participants: usize,
    upgraded_participants: usize,
    duplicate_participants: usize,
}
impl Counts {
    fn add(&mut self, n: &Self) {
        self.inserted_matches += n.inserted_matches;
        self.inserted_participants += n.inserted_participants;
        self.upgraded_participants += n.upgraded_participants;
        self.duplicate_participants += n.duplicate_participants;
    }
}
#[derive(Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    member_id: u64,
    riot_id: String,
    status: &'static str,
    page: usize,
    fetched_raw_count: usize,
    matched_in_year_count: usize,
    total_batches: usize,
    earliest_match_ms: Option<i64>,
    latest_match_ms: Option<i64>,
    reached_year_start: bool,
    reached_history_limit: bool,
    error_code: Option<&'static str>,
    error_message: Option<&'static str>,
    #[serde(flatten)]
    counts: Counts,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Conflict {
    riot_id: String,
    lease_expires_at: String,
}
#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub background: bool,
    request: Option<Request>,
    phase: &'static str,
    message: String,
    conflict: Option<Conflict>,
    revoked: bool,
    members: Vec<Progress>,
    totals: Counts,
}
impl Request {
    pub fn current() -> Self {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        Self {
            year: sgp::get_beijing_year(now.as_millis() as i64).unwrap_or_default(),
            mode: Mode::Incremental,
            force: false,
            queue_id: QUEUE,
        }
    }
}
impl Event {
    pub fn emit(&mut self, app: &AppHandle, phase: &'static str, message: impl Into<String>) {
        self.phase = phase;
        self.message = message.into();
        self.totals = Counts::default();
        for p in &self.members {
            self.totals.add(&p.counts)
        }
        let _ = app.emit_to("main", "team-sync", &*self);
    }
}
enum Error {
    Member(Failure),
    Fatal(&'static str),
    Conflict(Conflict),
    Revoked,
    Cancelled,
}
impl From<Failure> for Error {
    fn from(e: Failure) -> Self {
        Self::Member(e)
    }
}
type Result<T> = std::result::Result<T, Error>;
const NETWORK: Failure = ("API_NETWORK", "车队服务连接失败，请检查网络。");
const RESPONSE: Failure = ("API_RESPONSE", "车队服务返回的数据不完整。");
struct Api {
    client: Client,
    base: String,
    key: String,
}
impl Api {
    async fn send<T: DeserializeOwned>(&self, path: &str, body: Option<Value>) -> Result<T> {
        let url = format!("{}/api/sync/{}", self.base, path);
        let request = match body {
            None => self.client.get(url),
            Some(b) => self.client.post(url).json(&b),
        };
        let res = request
            .bearer_auth(&self.key)
            .send()
            .await
            .map_err(|_| NETWORK)?;
        if res.status().as_u16() == 401 {
            return Err(Error::Revoked);
        }
        if !res.status().is_success() {
            let data: Value = res.json().await.unwrap_or_default();
            return Err(match data["error"]["code"].as_str() {
                Some("SYNC_ALREADY_RUNNING") => Error::Conflict(
                    serde_json::from_value(data["error"]["details"].clone())
                        .map_err(|_| RESPONSE)?,
                ),
                Some("LEASE_EXPIRED") => Error::Fatal("同步租约已过期，请重新开始。"),
                Some("INCOMPLETE_BATCHES") => {
                    Error::Member(("INCOMPLETE_BATCHES", "上传批次不完整，未更新同步进度。"))
                }
                Some("CONFLICT") => {
                    Error::Member(("CONFLICT", "成员绑定或战绩存在冲突，请联系管理员。"))
                }
                _ => Error::Member(("API_REJECTED", "车队服务拒绝了请求，请检查成员和战绩数据。")),
            });
        }
        res.json().await.map_err(|_| Error::Member(RESPONSE))
    }
    async fn post(&self, path: &str, b: Value) -> Result<Value> {
        self.send(path, Some(b)).await
    }
}
fn stop_before(year_start: i64, mode: Mode, m: &Member) -> i64 {
    if mode == Mode::FullRescan || m.cursor.coverage_status != "complete" {
        return year_start;
    }
    match m.cursor.latest_match_ms {
        Some(latest) => m
            .stop_before_ms
            .min(latest.saturating_sub(86_400_000))
            .max(year_start),
        None => year_start,
    }
}
fn stop_page(p: &mut Progress, len: usize, earliest: i64, start: i64, stop: i64) -> bool {
    p.reached_year_start = earliest < start;
    if earliest < stop || len < PAGE_SIZE {
        return true;
    }
    p.reached_history_limit = p.page >= MAX_PAGES;
    p.reached_history_limit
}
struct Round<'a> {
    app: &'a AppHandle,
    api: &'a Api,
    run: String,
    request: &'a Request,
    lcu: Lcu,
}
impl Round<'_> {
    async fn upload(&self, p: &mut Progress, batch: &[Value]) -> Result<()> {
        let counts: Counts = self
            .api
            .send(
                &format!("{}/matches", self.run),
                Some(json!({
                "targetMemberId":p.member_id,"batchIndex":p.total_batches,"matches":batch
                })),
            )
            .await?;
        p.total_batches += 1;
        p.counts.add(&counts);
        Ok(())
    }
    async fn scan(&mut self, m: &Member, i: usize, state: &mut Event) -> Result<()> {
        let id = match m.puuid.as_deref().filter(|v| !v.trim().is_empty()) {
            Some(s) => s.to_ascii_lowercase(),
            None => {
                let (puuid, alias) = self
                    .lcu
                    .resolve(&m.riot_id)
                    .await
                    .ok_or(("PLAYER_NOT_FOUND", "无法解析昵称，请检查 Riot ID 和标签。"))?;
                self.api
                    .post(
                        &format!("{}/members/{}/resolve", self.run, m.id),
                        json!({"puuid":puuid,"riotId":alias}),
                    )
                    .await?;
                puuid
            }
        };
        let year = self.request.year;
        let (start, _) = sgp::year_range(year);
        let stop = stop_before(start, self.request.mode, m);
        let mut seen = HashSet::new();
        let mut batch = Vec::with_capacity(50);
        for page in 0..MAX_PAGES {
            if page > 0 || i > 0 {
                sleep(Duration::from_millis(300)).await
            }
            state.members[i].page = page + 1;
            state.emit(
                self.app,
                "progress",
                format!("正在读取 {} 第 {} 页", m.riot_id, page + 1),
            );
            let rows = sgp::page(&self.api.client, &mut self.lcu, &id, page).await?;
            let p = &mut state.members[i];
            p.fetched_raw_count += rows.len();
            let mut earliest = i64::MAX;
            for row in &rows {
                let (stamp, game) = sgp::parse_game(row, &id, self.lcu.server.area, year)?;
                earliest = earliest.min(stamp);
                if let Some(g) = game {
                    if !seen.insert(g["gameId"].as_str().unwrap_or_default().to_owned()) {
                        continue;
                    }
                    p.matched_in_year_count += 1;
                    p.earliest_match_ms = Some(p.earliest_match_ms.unwrap_or(stamp).min(stamp));
                    p.latest_match_ms = Some(p.latest_match_ms.unwrap_or(stamp).max(stamp));
                    batch.push(g);
                    if batch.len() == 50 {
                        self.upload(p, &batch).await?;
                        batch.clear()
                    }
                }
            }
            if stop_page(p, rows.len(), earliest, start, stop) {
                break;
            }
        }
        if !batch.is_empty() {
            self.upload(&mut state.members[i], &batch).await?
        }
        Ok(())
    }
    async fn complete(&self, p: &Progress) -> Result<()> {
        self.api.post(&format!("{}/members/{}/complete",self.run,p.member_id),json!({
 "status":p.status,"totalBatches":p.total_batches,"fetchedRawCount":p.fetched_raw_count,
 "matchedInYearCount":p.matched_in_year_count,"earliestMatchMs":p.earliest_match_ms,"latestMatchMs":p.latest_match_ms,
 "reachedYearStart":p.reached_year_start,"reachedHistoryLimit":p.reached_history_limit,
 "errorCode":p.error_code,"errorMessage":p.error_message
 })).await?;
        Ok(())
    }
    async fn process(&mut self, members: &[Member], state: &mut Event) -> Result<()> {
        for (i, m) in members.iter().enumerate() {
            state.members[i].status = "running";
            state.emit(self.app, "progress", format!("正在同步 {}", m.riot_id));
            let result = match self.scan(m, i, state).await {
                Ok(()) => {
                    state.members[i].status = "success";
                    self.complete(&state.members[i]).await
                }
                Err(e) => Err(e),
            };
            match result {
                Err(Error::Member((code, message))) => {
                    let p = &mut state.members[i];
                    p.status = "failed";
                    p.error_code = Some(code);
                    p.error_message = Some(message);
                    // A lost response may leave a batch or completion already committed. Never invent a watermark.
                    match self.complete(p).await {
                        Err(Error::Member(_)) => {
                            p.error_message =
                                Some("成员同步失败，未能确认服务端状态，请刷新后重试。")
                        }
                        other => other?,
                    }
                }
                other => other?,
            }
            state.emit(
                self.app,
                "progress",
                format!("已处理 {} / {} 位成员", i + 1, members.len()),
            );
        }
        Ok(())
    }
}
async fn heartbeat(api: &Api, run: &str) -> Result<()> {
    let period = Duration::from_secs(30);
    let mut timer = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        timer.tick().await;
        match api.post(&format!("{run}/heartbeat"), json!({})).await {
            Err(Error::Member(_)) => continue,
            Err(e) => return Err(e),
            Ok(_) => (),
        }
    }
}
async fn execute(
    app: &AppHandle,
    config: DesktopConfig,
    request: Request,
    cancel: &CancellationToken,
    state: &mut Event,
) -> Result<()> {
    if request.queue_id != QUEUE || !(2000..=9999).contains(&request.year) {
        return Err(Error::Fatal("年份或队列无效。"));
    }
    let api = Api {
        base: config.config.server_url,
        key: config.token.ok_or(Error::Revoked)?,
        client: Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| NETWORK)?,
    };
    state.emit(app, "checking", "正在检查本机客户端与车队大区…");
    let (lcu, plan) = tokio::select! {
        _ = cancel.cancelled() => return Err(Error::Cancelled),
        result = async {
            let lcu = Lcu::connect(config.config.lockfile_path.as_deref()).await.map_err(Error::Fatal)?;
            let plan: Plan = api.send(&format!("plan?year={}&queueId={QUEUE}",request.year),None).await?;
            Ok::<_,Error>((lcu,plan))
        } => result?
    };
    if lcu.server.area != plan.team.default_area_id {
        return Err(Error::Fatal(
            "当前客户端所在大区与车队大区不一致，请切换账号后重试。",
        ));
    }
    if cancel.is_cancelled() {
        return Err(Error::Cancelled);
    }
    // Await creation even on cancellation so that we can explicitly release the lease.
    let run: Run = api.send("runs", Some(json!(request))).await?;
    let path = format!("runs/{}", run.run_id);
    state.members = plan
        .members
        .iter()
        .map(|m| Progress {
            member_id: m.id,
            riot_id: m.riot_id.clone(),
            status: "pending",
            ..Default::default()
        })
        .collect();
    let mut round = Round {
        app,
        api: &api,
        run: path.clone(),
        request: &request,
        lcu,
    };
    // Scoped Tokio tasks: dropping the losing futures stops heartbeat, HTTP and retry timers together.
    let outcome = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(Error::Cancelled),
        r = heartbeat(&api, &path) => r,
        r = round.process(&plan.members, state) => r,
    };
    let status = match &outcome {
        Err(Error::Revoked) => return Err(Error::Revoked),
        Err(Error::Cancelled) => "cancelled",
        Err(_) => "failed",
        Ok(()) if state.members.iter().any(|p| p.status == "failed") => "partial_failed",
        Ok(()) => "completed",
    };
    let finish = api
        .post(&format!("{path}/finish"), json!({"status":status}))
        .await;
    if matches!(finish, Err(Error::Revoked)) {
        return Err(Error::Revoked);
    }
    outcome?;
    finish?;
    Ok(())
}
pub async fn run(
    app: &AppHandle,
    config: DesktopConfig,
    request: Request,
    cancel: CancellationToken,
    background: bool,
) -> Event {
    let mut event = Event {
        background,
        request: Some(request.clone()),
        ..Default::default()
    };
    let result = execute(app, config, request, &cancel, &mut event).await;
    if result.is_err() {
        for p in &mut event.members {
            if p.status == "running" || p.status == "pending" {
                p.status = "cancelled"
            }
        }
    }
    let (phase, message) = match result {
        Ok(()) => {
            let successes = event
                .members
                .iter()
                .filter(|p| p.status == "success")
                .count();
            (
                "completed",
                format!(
                    "同步结束，成功 {} 人，失败 {} 人。",
                    successes,
                    event.members.len() - successes
                ),
            )
        }
        Err(Error::Cancelled) => ("cancelled", "同步已取消。".into()),
        Err(Error::Conflict(c)) if background => (
            "skipped",
            format!("{} 正在同步，已跳过本次后台同步。", c.riot_id),
        ),
        Err(Error::Fatal(m)) if background && event.members.is_empty() => {
            ("skipped", format!("后台同步已跳过。{m}"))
        }
        Err(Error::Conflict(c)) => {
            event.conflict = Some(c);
            ("conflict", "已有成员正在同步。".into())
        }
        Err(Error::Revoked) => {
            event.revoked = true;
            ("revoked", "个人密钥已失效，请重新登录。".into())
        }
        Err(Error::Fatal(m) | Error::Member((_, m))) => ("failed", m.into()),
    };
    event.emit(app, phase, message);
    event
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn http_contract() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let api = Api {
            client: Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
            base: format!("http://{}", listener.local_addr().unwrap()),
            key: "test-only".into(),
        };
        let server = std::thread::spawn(move || {
            for (status, body) in [
                (
                    409,
                    json!({"error":{"code":"SYNC_ALREADY_RUNNING","details":{
                      "riotId":"队长#1","leaseExpiresAt":"2026-12-30T01:02:03Z","uploaderMemberId":1
                    }}}),
                ),
                (
                    200,
                    json!({"batchIndex":0,"matchCount":2,"insertedMatches":1,"insertedParticipants":5,
                  "upgradedParticipants":1,"duplicateParticipants":4}),
                ),
                (401, json!({"error":{"code":"TOKEN_REVOKED"}})),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut received = Vec::new();
                let mut chunk = [0; 1024];
                while !received.ends_with(b"\r\n\r\n{}") {
                    let len = socket.read(&mut chunk).unwrap();
                    assert!(len > 0 && received.len() < 4096);
                    received.extend_from_slice(&chunk[..len]);
                }
                let request = String::from_utf8(received).unwrap();
                assert!(request.starts_with("POST /api/sync/runs"));
                assert!(request
                    .to_lowercase()
                    .contains("authorization: bearer test-only"));
                let data = body.to_string();
                write!(socket,"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{data}",data.len()).unwrap();
            }
        });
        assert!(
            matches!(api.post("runs",json!({})).await,Err(Error::Conflict(c)) if c.riot_id=="队长#1" && c.lease_expires_at.ends_with('Z'))
        );
        let counts = api
            .send::<Counts>("runs/test/matches", Some(json!({})))
            .await
            .ok()
            .unwrap();
        let mut total = Counts::default();
        total.add(&counts);
        total.add(&counts);
        assert_eq!(
            (
                total.inserted_matches,
                total.inserted_participants,
                total.upgraded_participants,
                total.duplicate_participants
            ),
            (2, 10, 2, 8)
        );
        assert!(matches!(
            api.post("runs/test/heartbeat", json!({})).await,
            Err(Error::Revoked)
        ));
        server.join().unwrap();
    }
    #[test]
    fn overlap() {
        let mut m = Member {
            id: 1,
            riot_id: String::new(),
            puuid: None,
            stop_before_ms: 500_000_000,
            cursor: Cursor {
                coverage_status: "complete".into(),
                latest_match_ms: Some(500_000_000),
            },
        };
        assert_eq!(stop_before(1, Mode::Incremental, &m), 413_600_000);
        assert_eq!(stop_before(450_000_000, Mode::Incremental, &m), 450_000_000);
        assert_eq!(stop_before(1, Mode::FullRescan, &m), 1);
        m.cursor.coverage_status = "failed".into();
        assert_eq!(stop_before(1, Mode::Incremental, &m), 1);
    }
    #[test]
    fn limit() {
        let mut p = Progress {
            page: 39,
            ..Default::default()
        };
        assert!(!stop_page(&mut p, 100, 500, 100, 200));
        p.page = 40;
        assert!(stop_page(&mut p, 100, 500, 100, 200));
        assert!(p.reached_history_limit);
        for (len, first) in [(99, 500), (100, 199), (100, 99)] {
            let mut p = Progress {
                page: 40,
                ..Default::default()
            };
            assert!(stop_page(&mut p, len, first, 100, 200));
            assert!(!p.reached_history_limit);
            assert_eq!(p.reached_year_start, first < 100);
        }
    }
}
