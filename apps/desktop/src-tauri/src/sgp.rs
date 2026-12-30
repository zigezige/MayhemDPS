use crate::lcu::Lcu;
use chrono::{DateTime, Datelike, TimeZone, Utc};
use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::time::sleep;

pub const PAGE_SIZE: usize = 100;
pub const MAX_PAGES: usize = 40;
pub const QUEUE: u32 = 2400;
const AGENT: &str = "LeagueOfLegendsClient/14.13.596.7996 (rcp-be-lol-match-history)";
pub struct Server {
    pub id: &'static str,
    pub area: u32,
    pub name: &'static str,
    host: &'static str,
}
const SERVERS: [Server; 8] = [
    Server {
        id: "TENCENT_HN1",
        area: 1,
        name: "艾欧尼亚",
        host: "hn1-k8s-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_HN10",
        area: 14,
        name: "黑色玫瑰",
        host: "hn10-k8s-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_NJ100",
        area: 101,
        name: "联盟一区",
        host: "nj100-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_GZ100",
        area: 102,
        name: "联盟二区",
        host: "gz100-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_CQ100",
        area: 103,
        name: "联盟三区",
        host: "cq100-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_TJ100",
        area: 104,
        name: "联盟四区",
        host: "tj100-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_TJ101",
        area: 105,
        name: "联盟五区",
        host: "tj101-sgp.lol.qq.com",
    },
    Server {
        id: "TENCENT_BGP2",
        area: 31,
        name: "峡谷之巅",
        host: "bgp2-k8s-sgp.lol.qq.com",
    },
];
pub fn resolve_tencent_sgp_server_id(
    issuer: &str,
    platform_id: Option<&str>,
) -> Option<&'static Server> {
    for input in [platform_id.unwrap_or(""), issuer] {
        let upper = input.trim().to_ascii_uppercase();
        if let Some(s) = SERVERS.iter().find(|s| s.id == upper || s.id[8..] == upper) {
            return Some(s);
        }
    }
    let host = Url::parse(issuer)
        .ok()
        .and_then(|u| u.host_str().map(String::from))
        .unwrap_or_else(|| issuer.split(['/', ':']).next().unwrap_or("").to_owned());
    let prefix = host.split_once('-')?.0;
    SERVERS
        .iter()
        .find(|s| s.id[8..].eq_ignore_ascii_case(prefix))
}
const OFFSET: i64 = 8 * 3600000;
pub fn year_range(year: i32) -> (i64, i64) {
    let start = |y| {
        Utc.with_ymd_and_hms(y, 1, 1, 0, 0, 0)
            .unwrap()
            .timestamp_millis()
            - OFFSET
    };
    (start(year), start(year + 1) - 1)
}
pub fn get_beijing_year(ms: i64) -> Option<i32> {
    DateTime::<Utc>::from_timestamp_millis(ms.checked_add(OFFSET)?).map(|dt| dt.year())
}
pub type Failure = (&'static str, &'static str);
const INVALID: Failure = ("INVALID_SGP", "战绩格式异常，本次不更新个人同步水位。");
const NETWORK: Failure = ("SGP_NETWORK", "无法读取战绩，请检查网络后重试。");
pub async fn page(
    client: &Client,
    lcu: &mut Lcu,
    puuid: &str,
    index: usize,
) -> Result<Vec<Value>, Failure> {
    let mut url = Url::parse(&format!(
        "https://{}:21019/match-history-query/v1/products/lol/player",
        lcu.server.host
    ))
    .map_err(|_| INVALID)?;
    url.path_segments_mut()
        .map_err(|_| INVALID)?
        .push(puuid)
        .push("SUMMARY");
    url.query_pairs_mut()
        .append_pair("startIndex", &(index * PAGE_SIZE).to_string())
        .append_pair("count", "100")
        .append_pair("tag", "q_2400");
    let mut refreshed = false;
    let mut delays = [1, 3, 8].into_iter();
    loop {
        let response = client
            .get(url.clone())
            .header("User-Agent", AGENT)
            .bearer_auth(&lcu.access)
            .send()
            .await
            .map_err(|_| NETWORK)?;
        match response.status().as_u16() {
            401 if !refreshed => {
                lcu.refresh().await.map_err(|m| ("LCU_REFRESH", m))?;
                refreshed = true;
            }
            401 => return Err(("SGP_LOGIN", "游戏登录状态已失效，请重新登录大厅。")),
            status @ (429 | 500..=599) => {
                if let Some(s) = delays.next() {
                    sleep(Duration::from_secs(s)).await
                } else {
                    return Err(if status == 429 {
                        ("RATE_LIMITED", "查询频率受限，请稍后重试。")
                    } else {
                        NETWORK
                    });
                }
            }
            200..=299 => {
                let mut v: Value = response.json().await.map_err(|_| INVALID)?;
                if let Value::Array(rows) = v {
                    return Ok(rows);
                }
                for path in [
                    "/games",
                    "/matchHistoryGames",
                    "/matches",
                    "/data/games",
                    "/data/matchHistoryGames",
                    "/data/matches",
                ] {
                    if let Some(Value::Array(rows)) = v.pointer_mut(path) {
                        return Ok(std::mem::take(rows));
                    }
                }
                return Err(INVALID);
            }
            _ => return Err(("SGP_REJECTED", "战绩查询被拒绝，请检查账号与战绩可见性。")),
        }
    }
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("").trim()
}
fn num(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| text(v).parse().ok())
        .or_else(|| v.as_f64().map(|x| x.round() as i64))
}
fn win(v: &Value) -> bool {
    matches!(v.as_bool(), Some(true))
        || num(v) == Some(1)
        || matches!(
            text(v).to_lowercase().as_str(),
            "win" | "victory" | "胜" | "胜利" | "true"
        )
}
fn riot_id(p: &Value) -> String {
    let tag = ["riotIdTagline", "riotIdTagLine", "tagLine"]
        .iter()
        .map(|k| text(&p[*k]))
        .find(|s| !s.is_empty());
    for name in [text(&p["riotIdGameName"]), text(&p["riotIdName"])] {
        if name.contains('#') {
            return name.into();
        }
        if let Some(t) = tag {
            if !name.is_empty() {
                return format!("{name}#{t}");
            }
        }
    }
    let n = text(&p["summonerName"]);
    if n.is_empty() {
        text(&p["puuid"]).into()
    } else {
        n.into()
    }
}
// Page boundaries use every row, even when the queue or year is outside the upload scope.
pub fn parse_game(
    raw: &Value,
    target: &str,
    area: u32,
    year: i32,
) -> Result<(i64, Option<Value>), Failure> {
    let decoded;
    let g = match &raw["json"] {
        Value::String(s) => {
            decoded = serde_json::from_str::<Value>(s).unwrap_or(Value::Null);
            if decoded.is_object() {
                &decoded
            } else {
                raw
            }
        }
        obj @ Value::Object(_) => obj,
        _ => raw,
    };
    let stamp = num(&g["gameStartTimestamp"])
        .filter(|x| *x > 0)
        .or_else(|| num(&g["gameCreation"]))
        .filter(|x| *x > 0)
        .ok_or(INVALID)?;
    let ms = if stamp < 1_000_000_000_000 {
        stamp * 1000
    } else {
        stamp
    };
    let queue = num(&g["queueId"])
        .or_else(|| num(&raw["queueId"]))
        .ok_or(INVALID)?;
    if queue != i64::from(QUEUE) || get_beijing_year(ms) != Some(year) {
        return Ok((ms, None));
    }
    let id = [
        &g["gameId"],
        &g["game_id"],
        &raw["metadata"]["gameId"],
        &raw["metadata"]["game_id"],
        &raw["gameId"],
    ]
    .into_iter()
    .find_map(|v| match v {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        _ => None,
    })
    .ok_or(INVALID)?;
    let length = num(&g["gameDuration"])
        .or_else(|| num(&raw["gameDuration"]))
        .filter(|v| *v >= 0)
        .ok_or(INVALID)?;
    let duration = if length > 100000 {
        length.saturating_add(500) / 1000
    } else {
        length
    };
    let ps = g["participants"].as_array().ok_or(INVALID)?;
    let me = ps
        .iter()
        .find(|p| text(&p["puuid"]).eq_ignore_ascii_case(target))
        .ok_or(INVALID)?;
    let side = num(&me["teamId"]);
    let won = win(&me["win"]);
    let mut players = Vec::new();
    for p in ps {
        let puuid = text(&p["puuid"]).to_ascii_lowercase();
        let same = if let Some(id) = side {
            num(&p["teamId"]) == Some(id)
        } else {
            !p["win"].is_null() && win(&p["win"]) == won
        };
        if !same && !puuid.eq_ignore_ascii_case(target) {
            continue;
        }
        if puuid.is_empty() {
            return Err(INVALID);
        }
        let count = |key: &str| num(&p[key]).map(|n| n.clamp(0, i32::MAX as i64));
        let kda = |key: &str| count(key).unwrap_or(0).min(i16::MAX as i64);
        players.push(json!({
            "puuid":puuid, "riotId":riot_id(p), "teamSideId":side.filter(|id| matches!(id,100|200)), "win":won,
            "championId":count("championId").unwrap_or(0),
            "kills":kda("kills"), "deaths":kda("deaths"), "assists":kda("assists"),
            "damageToChampions":count("totalDamageDealtToChampions"), "damageTaken":count("totalDamageTaken")
        }));
    }
    let label = g["gameMode"].as_str().filter(|s| !s.trim().is_empty());
    Ok((
        ms,
        Some(
            json!({"gameId":id,"areaId":area,"queueId":QUEUE,"gameModeLabel":label,"startTimeMs":ms,"durationSec":duration,"participants":players}),
        ),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn servers() {
        for s in &SERVERS {
            assert_eq!(
                resolve_tencent_sgp_server_id(&format!("https://{}:21019", s.host), None)
                    .unwrap()
                    .area,
                s.area
            );
            assert_eq!(
                resolve_tencent_sgp_server_id("", Some(&s.id.to_lowercase()))
                    .unwrap()
                    .area,
                s.area
            );
        }
        assert_eq!(
            resolve_tencent_sgp_server_id("HN1", Some("hn10"))
                .unwrap()
                .area,
            14
        );
        assert!(resolve_tencent_sgp_server_id("HN100-bad", None).is_none());
    }
    #[test]
    fn boundaries() {
        let (lo, hi) = year_range(2026);
        assert_eq!(lo, 1767196800000);
        assert_eq!(get_beijing_year(lo - 1), Some(2025));
        assert_eq!(get_beijing_year(lo), Some(2026));
        assert_eq!(get_beijing_year(hi), Some(2026));
        assert_eq!(get_beijing_year(hi + 1), Some(2027));
    }
    #[test]
    fn metadata_and_win_fallback() {
        let mut raw = json!({"metadata":{"game_id":"9000"},"queueId":2400,"json":{
            "gameCreation":"1773216000000","gameDuration":45,"gameMode":"KIWI",
            "participants":[{"puuid":"A","win":false},{"puuid":"b","win":0},{"puuid":"c","win":"Win"}]
        }});
        let (stamp, game) = parse_game(&raw, "a", 101, 2026).unwrap();
        let game = game.unwrap();
        assert_eq!(stamp, 1773216000000);
        assert_eq!(game["gameId"], "9000");
        assert_eq!(game["durationSec"], 45);
        assert_eq!(game["participants"].as_array().unwrap().len(), 2);
        assert!(parse_game(&raw, "a", 101, 2025).unwrap().1.is_none());
        raw["queueId"] = json!(450);
        assert!(parse_game(&raw, "a", 101, 2026).unwrap().1.is_none());
    }
    #[test]
    fn upload_bounds() {
        let g = json!({"json":{"gameId":1,"gameStartTimestamp":1773216000,"gameDuration":90,"queueId":2400,
            "participants":[{"puuid":"a","teamId":300,"championId":-1,"kills":-1,"deaths":32768,"assists":999999,
              "totalDamageDealtToChampions":-10,"totalDamageTaken":2147483648_i64}]}});
        let game = parse_game(&g, "a", 1, 2026).unwrap().1.unwrap();
        let p = &game["participants"][0];
        assert!(p["teamSideId"].is_null());
        for k in ["kills", "championId", "damageToChampions"] {
            assert_eq!(p[k], 0);
        }
        for k in ["assists", "deaths"] {
            assert_eq!(p[k], 32767);
        }
        assert_eq!(p["damageTaken"], i32::MAX);
    }
    #[test]
    fn wrapped_summary() {
        let g = json!({"gameId":7200000000_i64,"gameStartTimestamp":1773216000,"gameDuration":918000,"queueId":"2400","participants":[
 {"puuid":"A","teamId":100,"win":"Win","riotIdGameName":"玩家","riotIdTagLine":"123","kills":8},
 {"puuid":"B","teamId":100,"win":1,"totalDamageTaken":456},{"puuid":"E","teamId":200,"win":false}]});
        for wrapper in [g.clone(), json!(g.to_string())] {
            let (ms, game) = parse_game(&json!({"json":wrapper}), "a", 1, 2026).unwrap();
            let value = game.unwrap();
            assert_eq!(ms, 1773216000000);
            assert_eq!(value["durationSec"], 918);
            assert_eq!(value["gameId"], "7200000000");
            assert_eq!(value["participants"].as_array().unwrap().len(), 2);
            assert_eq!(value["participants"][0]["riotId"], "玩家#123");
            assert_eq!(value["participants"][1]["puuid"], "b");
            assert_eq!(value["participants"][1]["damageTaken"], 456);
        }
    }
}
