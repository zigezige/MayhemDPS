# MayhemDPS 车队战绩同步详细设计文档

> **状态：详细设计规范 v1（核心前提已实测验证，待进入开发与部署）。**
> 本文档基于已验证的国服 SGP 查询能力与确认后的产品决策编写，直接作为后端服务、PostgreSQL 库表、API 契约、React 前端适配、Windows Tauri 2 桌面端及 Ubuntu 运维部署的实施依据。

---

## 1. 目标与核心边界

### 1.1 要解决的问题

车队任意成员在 Windows 电脑上登录英雄联盟客户端后，通过轻量桌面应用点击「同步车队」，自动读取本机客户端临时凭证并向腾讯 SGP 批量拉取车队成员的海克斯大乱斗战绩，汇总上传到自建 Ubuntu 服务器。其他成员无需同时上线，随时可通过 Windows 桌面端或手机/电脑浏览器查看车队战绩、个人统计、共同对局与历史队友记录。

### 1.2 已确认的核心决策与边界

| 维度 | 最终决策 | 说明与扩展预留 |
| --- | --- | --- |
| **实测前提** | **已验证：同大区可代查他人独立战绩** | 车队当前全员在同一大区且均公开战绩；第一版按单大区实现，库表与接口均预留 `area_id` 字段 |
| **车队规模** | 单车队自用优先 | 服务固定亲友车队，不做公网注册与多车队切换平台；所有核心表预留 `team_id` 便于后续扩展 |
| **队列与数据源** | 仅海克斯大乱斗（`queueId = 2400`）；仅接受 SGP 直连同步 | 云端**不开放**旧 JSON 导入，保证数据口径绝对统一；前端保留原有本地单机 IndexedDB 与 JSON 导入导出模式 |
| **客户端形态** | **混合形态**：Windows 轻量桌面端 + Ubuntu 托管网页 | 桌面端采用 **Tauri 2（纯 Rust 同步引擎 + 内置打包 React 前端）**；网页端复用同一套 React 代码供手机和无桌面端电脑查看 |
| **鉴权与加入** | 管理员发放个人专属密钥 / 邀请链接（免账号密码） | 桌面端填入一次密钥、网页点专属链接免密进入；首次激活视为确认加入；前端内嵌仅管理员可见的轻量管理入口 |
| **退出 / 停用规则** | 仅吊销该成员本人的登录与上传密钥 | 历史战绩完整保留，其他车队成员仍可正常查看并继续主动代查更新其全部个人战绩（成员表另预留 `sync_enabled` 可选开关） |
| **同队路人入库** | 同队所有玩家（含非车队路人）均落入表现明细表 | 路人不展示独立车队主页，但支持按昵称/PUUID 反查历史是否匹配过、分析常玩队友，以及未来好友入队时自动关联历史对局 |
| **筛选与剔除原则** | 原始对局全量保存，**绝不做系统默认过滤** | 筛选与手动剔除完全属于个人行为；个人手动剔除标记按「成员 + 对局」持久化在云端，手机与桌面端互通且互不影响他人 |
| **共同对局与排行** | 共同对局按同队车队人数（2/3/4/5 排）自由筛选 | 不默认突出 5 排；车队排行第一版保持简洁，不做复杂口径切换，接口预留后续扩展筛选参数 |
| **部署与分发** | Ubuntu + Docker Compose 一键编排 | 同机托管自动 HTTPS、React 网页、Node API、PostgreSQL、定时 `pg_dump` 备份，以及 Tauri 安装包与自动更新清单 |

---

## 2. 系统架构与仓库规划

### 2.1 总体架构

```text
成员的 Windows 电脑                               Ubuntu 服务器（Docker Compose）
┌────────────────────────────────────┐           ┌──────────────────────────────────────────┐
│ LOL 客户端（已登录大厅）            │           │ Caddy / Nginx（自动 HTTPS）             │
│        ↓ 本机 HTTPS (127.0.0.1)     │           │   ├─ /              React 托管网页       │ ← 手机 / 电脑浏览器
│ ┌────────────────────────────────┐ │           │   ├─ /downloads/*   桌面安装包 & 更新清单 │
│ │ MayhemDPS 桌面端（Tauri 2）    │ │  HTTPS    │   └─ /api/*         反向代理             │
│ │  ├─ 内置 React 前端（apps/web）│ │ ←───────→ │               ↓                          │
│ │  ├─ Rust LCU/SGP 同步引擎      │ │ Bearer /  │      Node.js API（Fastify + TS）         │
│ │  └─ 自动更新器（Tauri Updater）│ │ Cookie    │               ↕                          │
│ └───────────────┬────────────────┘ │           │      PostgreSQL 16（仅内网）             │
└─────────────────┼──────────────────┘           │               ↓                          │
                  ↕                              │      Backup 任务（每日 pg_dump 压缩留存）│
           腾讯 SGP 服务                          └──────────────────────────────────────────┘
```

### 2.2 桌面端与网页端职责分工

两套端**共享 `apps/web` 同一份 React 源码**，启动时通过检测 `window.__TAURI_INTERNALS__` 自动识别运行环境：

| 能力 | Windows Tauri 2 桌面端 | Ubuntu 托管 React 网页 |
| --- | --- | --- |
| 车队云端数据浏览、统计、排行、队友检索 | 支持 | 支持（含移动端适配） |
| 个人云端剔除标记（同步跨端） | 支持 | 支持 |
| 管理员车队成员与密钥管理入口 | 支持（管理员密钥可见） | 支持（管理员密钥可见） |
| 本机 LCU 凭证读取与一键「同步车队」 | **支持（Rust 原生引擎）** | 隐藏（无本机权限） |
| 离线打开本地单机档案（IndexedDB / JSON） | 支持（内置前端离线可启动） | 支持（有网打开后读本机 IndexedDB） |
| 鉴权凭据形式 | `Authorization: Bearer <token>`（本机安全存储） | `HttpOnly` 会话 Cookie（由邀请链接或密钥换取） |

### 2.3 Monorepo 目录扩展规划

延续当前 pnpm workspace 结构（`packages/*`、`apps/*`）：

```text
MayhemDPS/
├─ apps/
│  ├─ web/           # 现有 React 19 + Vite + Tailwind 前端（新增车队云端视图、管理面板与 Tauri 环境桥接）
│  ├─ extension/     # 现有 WeGame 浏览器扩展（保持本地单机用途，不接入云端）
│  ├─ server/        # [新增] Ubuntu Node.js API（Fastify + TypeScript + pg/Drizzle + Zod）
│  └─ desktop/       # [新增] Windows Tauri 2 桌面端（src-tauri Rust 同步引擎 + 打包 apps/web/dist）
├─ packages/
│  ├─ shared/        # 现有共享类型与算法（扩展车队 API DTO、统计口径与错误码定义）
│  └─ sgp-cli/       # 现有本地脚本（作为 Rust 同步引擎的逻辑参考，保留命令行独立使用）
└─ deploy/           # [新增] docker-compose.yml、Caddyfile、backup 脚本与 .env.example
```

---

## 3. 身份认证、权限模型与成员生命周期

### 3.1 角色与密钥模型

系统不引入邮箱/密码注册流程，采用**管理员发放个人专属密钥**模型：

1. **角色**：
   - `admin`：拥有普通成员全部权限，额外可访问车队管理接口（增删/停用成员、签发与吊销密钥）。首个管理员由服务端初始化命令（bootstrap CLI）或环境变量在首次建队时生成。
   - `member`：可查看车队全量数据、维护自己的个人剔除清单、使用桌面端为车队发起同步上传。
2. **个人密钥（Personal Token）**：
   - 明文格式：`mdps_<32字节CSPRNG随机base64url>`。
   - **数据库绝不存明文**：仅存储 `token_hash = SHA-256(plain_token)` 与用于展示辨识的 `token_prefix`（前 10 位字符）。明文只在管理员创建或重置时返回一次。
3. **邀请链接（防日志泄露设计）**：
   - 格式：`https://<domain>/invite#<plain_token>`。
   - 密钥放在 URL fragment（`#` 之后），浏览器不会将其发送到服务器 HTTP 请求头或 Caddy/Nginx access log，也不会通过 `Referer` 外泄。
   - 网页前端读取 `location.hash` 中的明文后立刻 `history.replaceState` 清空地址栏，并调用 `POST /api/auth/exchange` 换取服务端签发的 `HttpOnly; Secure; SameSite=Lax` 会话 Cookie（有效期建议 90 天，滑动续期）。
   - 桌面端用户在设置页直接粘贴同一串个人密钥（或整条邀请链接，客户端自动提取 `#` 后部分），校验通过后存入 Windows Credential Manager（Rust `keyring` crate），后续请求携带 `Authorization: Bearer <token>`。
4. **首次激活即确认加入**：
   - 当成员首次成功完成网页会话交换或桌面端校验时，服务端写入 `team_members.activated_at = NOW()`，作为其已确认加入并开始使用系统的记录。

### 3.2 成员停用 / 退出语义

为彻底消除“退出后历史数据和代查怎么处理”的歧义，规则明确如下：

- **执行「停用/退出」（`POST /api/admin/members/:memberId/revoke`）时**：
  1. 将 `team_members.status` 置为 `revoked`。
  2. 立即将该成员名下所有 `member_tokens.revoked_at = NOW()`，同时将所有活跃 `web_sessions.revoked_at = NOW()`（网页端下一次请求立即 `401` 失效，桌面端无法再上传或拉取云端数据）。
  3. **保留该成员全部历史战绩**，且**默认保持 `sync_enabled = true`**：其他正常在队成员依然可以在网页/桌面端查看其战绩，并在发起同步时继续代查更新其个人战绩。
- **可选扩展开关**：`team_members.sync_enabled` 仅作为管理员的细粒度控制位（默认 `true`）；仅当管理员显式在管理页关闭某人的「纳入自动代查」时，同步计划才会跳过单独查询其个人历史。
- **恢复成员**：管理员为该成员重新签发密钥（或恢复状态）后，成员使用新密钥即可重新登录并激活，无需重建档案或迁移战绩。

### 3.3 轻量前端管理入口

当 `GET /api/auth/me` 返回 `role: "admin"` 时，顶栏显示「车队管理」入口，提供最小闭环能力：
- 添加成员（输入 Riot ID，默认绑定当前车队大区；PUUID 可留空，首次同步时自动解析回填）。
- 复制成员一次性邀请链接 / 个人密钥，支持「重置密钥（吊销旧密钥并生成新密钥）」。
- 一键「停用成员（吊销全部登录与上传权限）」或「恢复启用」。
- 查看每位成员的 PUUID 绑定状态、最近登录/上传时间及 `sync_enabled` 状态。

---

## 4. PostgreSQL 数据模型设计

### 4.1 建模原则

1. **双表规范化核心**：
   - `matches`（对局主表）：每场比赛只存 1 行，唯一键 `(team_id, area_id, game_id)`，统计车队总场次时天然去重。
   - `match_participants`（玩家表现明细表）：每场比赛同队 5 位玩家各存 1 行（包括车队成员与非车队同队路人），唯一键 `(team_id, area_id, game_id, puuid)`。
   - **动态关联成员身份**：不在 `match_participants` 里写死 `is_team_member`，查询时通过 `(team_id, area_id, puuid)` 关联 `team_members`。这样当某位曾经一起玩过的路人好友日后加入车队时，其历史上所有共同对局自动归属到车队统计中，无需回刷旧表。
2. **数据保真与来源升级**：
   - 服务端全量保存所有 SGP 拉取到的原始海克斯对局，不做任何默认过滤（包括不足 5 分钟的重开局）。
   - `match_participants.source_type` 分为 `personal_history`（拉取该玩家本人历史写入）和 `co_play`（从其他车队成员的对局中顺带写入）。重复入库时遵循**单调升级规则**：`personal_history` 可覆盖 `co_play`，`co_play` 绝不降级已有的 `personal_history`。
3. **改名兼容与防倒挂**：
   - 一切玩家归属与去重以 **`puuid`**（小写归一化）为唯一标识。
   - 每次写入时，只有当新对局的 `start_time_ms` 晚于 `team_members.last_seen_riot_id_ms` 时，才自动刷新成员的最新展示 `riot_id`，避免回补旧年份数据时把新昵称覆写成旧昵称。
4. **个人剔除独立存储**：
   - 通过 `member_match_exclusions` 表按 `(team_id, member_id, match_id)` 存储个人手动剔除标记，确保 A 剔除某局只影响 A 自己的视图，绝不影响 B 或车队其他成员的统计。

### 4.2 核心表结构（PostgreSQL 16 DDL）

```sql
-- 1. 车队表（V1 默认单条记录，预留多车队扩展）
CREATE TABLE teams (
  id                BIGSERIAL PRIMARY KEY,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  default_area_id   INTEGER NOT NULL,        -- 如 1 (艾欧尼亚), 101 (联盟一区)
  default_queue_id  INTEGER NOT NULL DEFAULT 2400,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 车队成员表
CREATE TABLE team_members (
  id                    BIGSERIAL PRIMARY KEY,
  team_id               BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  area_id               INTEGER NOT NULL,
  puuid                 TEXT,                -- 首次由 LCU 解析后回填，统一存小写
  riot_id               TEXT NOT NULL,       -- 最新已知 昵称#标签
  display_name          TEXT,                -- 可选车队内备注名
  role                  TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  sync_enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  activated_at          TIMESTAMPTZ,
  last_seen_riot_id_ms  BIGINT NOT NULL DEFAULT 0,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_team_members_puuid
  ON team_members (team_id, area_id, LOWER(puuid))
  WHERE puuid IS NOT NULL;

CREATE UNIQUE INDEX uq_team_members_riot_id
  ON team_members (team_id, area_id, LOWER(riot_id));

-- 3. 个人专属密钥表（仅存哈希）
CREATE TABLE member_tokens (
  id            BIGSERIAL PRIMARY KEY,
  team_id       BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_id     BIGINT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL UNIQUE,        -- SHA-256 hex
  token_prefix  TEXT NOT NULL,               -- 前缀用于管理员辨识
  label         TEXT NOT NULL DEFAULT 'default',
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_member_tokens_member ON member_tokens (member_id) WHERE revoked_at IS NULL;

-- 4. 网页会话表（与密钥强绑定，吊销成员时可立刻踢下线）
CREATE TABLE web_sessions (
  id            BIGSERIAL PRIMARY KEY,
  team_id       BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_id     BIGINT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  token_id      BIGINT NOT NULL REFERENCES member_tokens(id) ON DELETE CASCADE,
  session_hash  TEXT NOT NULL UNIQUE,        -- SHA-256 hex
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_web_sessions_active ON web_sessions (member_id) WHERE revoked_at IS NULL;

-- 5. 对局主表（全局一场比赛唯一一行）
CREATE TABLE matches (
  id               BIGSERIAL PRIMARY KEY,
  team_id          BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  area_id          INTEGER NOT NULL,
  game_id          TEXT NOT NULL,
  queue_id         INTEGER NOT NULL,
  game_mode_label  TEXT,
  start_time_ms    BIGINT NOT NULL,          -- 毫秒时间戳（按北京时间分年）
  beijing_year     SMALLINT NOT NULL,        -- 写入时由 start_time_ms 计算，便于索引过滤
  duration_sec     INTEGER NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_matches_game UNIQUE (team_id, area_id, game_id)
);

CREATE INDEX idx_matches_team_year_time
  ON matches (team_id, area_id, queue_id, beijing_year, start_time_ms DESC);

-- 6. 玩家表现明细表（含车队成员 + 同队路人）
CREATE TABLE match_participants (
  id                        BIGSERIAL PRIMARY KEY,
  match_id                  BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id                   BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  area_id                   INTEGER NOT NULL,
  game_id                   TEXT NOT NULL,
  puuid                     TEXT NOT NULL,   -- 统一存小写
  riot_id                   TEXT NOT NULL,   -- 该局当时的 昵称#标签
  team_side_id              SMALLINT,        -- 100 / 200（用于严格区分同队）
  win                       BOOLEAN NOT NULL,
  champion_id               INTEGER NOT NULL,
  kills                     SMALLINT NOT NULL,
  deaths                    SMALLINT NOT NULL,
  assists                   SMALLINT NOT NULL,
  damage_to_champions       INTEGER,
  damage_taken              INTEGER,
  start_time_ms             BIGINT NOT NULL, -- 冗余对局开始时间，加速按人分页与检索
  beijing_year              SMALLINT NOT NULL,
  source_type               TEXT NOT NULL CHECK (source_type IN ('personal_history', 'co_play')),
  first_seen_by_member_id   BIGINT REFERENCES team_members(id),
  last_updated_by_member_id BIGINT REFERENCES team_members(id),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_match_participants UNIQUE (team_id, area_id, game_id, puuid)
);

CREATE INDEX idx_mp_player_year_time
  ON match_participants (team_id, area_id, puuid, beijing_year, start_time_ms DESC);

CREATE INDEX idx_mp_match_id
  ON match_participants (match_id);

-- 支撑按路人/队友昵称检索是否匹配过（启用 pg_trgm 扩展后支持任意子串模糊搜索）
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_mp_riot_id_trgm
  ON match_participants USING GIN (LOWER(riot_id) gin_trgm_ops);

-- 7. 个人手动剔除对局表（纯个人视角，互不影响）
CREATE TABLE member_match_exclusions (
  team_id     BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_id   BIGINT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  match_id    BIGINT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, member_id, match_id)
);

-- 8. 成员同步进度与覆盖状态表
CREATE TABLE sync_cursors (
  team_id                   BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_id                 BIGINT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  area_id                   INTEGER NOT NULL,
  year                      SMALLINT NOT NULL,
  queue_id                  INTEGER NOT NULL DEFAULT 2400,
  coverage_status           TEXT NOT NULL DEFAULT 'never'
                            CHECK (coverage_status IN ('never', 'complete', 'incomplete_limit', 'co_play_only', 'failed')),
  earliest_match_ms         BIGINT,
  latest_match_ms           BIGINT,
  reached_year_start        BOOLEAN NOT NULL DEFAULT FALSE,
  reached_history_limit     BOOLEAN NOT NULL DEFAULT FALSE,
  last_personal_sync_at     TIMESTAMPTZ,     -- 仅本人历史完整同步成功时推进
  last_attempt_at           TIMESTAMPTZ,
  last_attempt_status       TEXT,            -- success | failed | partial
  last_error_code           TEXT,
  last_error_message        TEXT,
  last_synced_by_member_id  BIGINT REFERENCES team_members(id),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, member_id, area_id, year, queue_id)
);

-- 9. 同步任务与轻量并发租约表
CREATE TABLE sync_runs (
  id                  UUID PRIMARY KEY,
  team_id             BIGINT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  uploader_member_id  BIGINT NOT NULL REFERENCES team_members(id),
  area_id             INTEGER NOT NULL,
  year                SMALLINT NOT NULL,
  queue_id            INTEGER NOT NULL DEFAULT 2400,
  mode                TEXT NOT NULL CHECK (mode IN ('incremental', 'full_rescan')),
  status              TEXT NOT NULL CHECK (status IN ('running', 'completed', 'partial_failed', 'failed', 'cancelled', 'expired')),
  lease_expires_at    TIMESTAMPTZ NOT NULL,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at         TIMESTAMPTZ,
  summary_json        JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_sync_runs_active
  ON sync_runs (team_id, area_id, year, queue_id, lease_expires_at)
  WHERE status = 'running';

-- 10. 批次去重与完整性校验表（支撑 complete 校验，防止漏批推进水位）
CREATE TABLE sync_run_batches (
  run_id       UUID NOT NULL REFERENCES sync_runs(id) ON DELETE CASCADE,
  member_id    BIGINT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  batch_index  INTEGER NOT NULL,
  match_count  INTEGER NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (run_id, member_id, batch_index)
);
```

### 4.3 写入合并规则（幂等性保证）

1. **`matches` 写入**：按 `(team_id, area_id, game_id)` 执行 `INSERT ... ON CONFLICT DO UPDATE`，仅在已有字段为空时补全 `game_mode_label`，核心时间与时长保持幂等。
2. **`match_participants` 写入**：按 `(team_id, area_id, game_id, puuid)` 执行 `INSERT ... ON CONFLICT DO UPDATE`：
   - `source_type`：若原值已是 `personal_history`，保持 `personal_history`；否则取新值。
   - `damage_to_champions` / `damage_taken` / `team_side_id`：用 `COALESCE(EXCLUDED.col, match_participants.col)` 保留非空值。
   - `riot_id`：当场昵称以 SGP 返回为准，空值不覆盖非空值。
3. **共同对局不推进个人水位**：若本次同步目标为成员 A，在对局中发现了车队成员 C，则只写入 C 的 `match_participants`（`source_type = 'co_play'`）；若 C 的 `sync_cursors` 不存在，可初始化为 `coverage_status = 'co_play_only'` 且 `last_personal_sync_at = NULL`，绝不冒充已同步 C 的个人历史。

---

## 5. 后端 API 契约设计

### 5.1 通用约定

- **技术栈**：Node.js 22 + TypeScript + Fastify + `pg`（或 Drizzle ORM）+ Zod 入参校验。
- **鉴权**：除 `POST /api/auth/exchange` 和 `GET /api/health` 外，全部接口要求有效 `Authorization: Bearer <token>` 或有效 `mdps_session` Cookie；每次请求校验成员 `status = 'active'` 且令牌/会话未吊销。
- **统一错误体**：
  ```json
  {
    "error": {
      "code": "TOKEN_REVOKED",
      "message": "你的访问密钥已被停用，请联系车队管理员。",
      "details": {}
    }
  }
  ```
- **请求限制**：单次上传请求体上限 `2 MiB`；登录交换接口加基础 IP 频率限制（防暴力猜解）。

### 5.2 接口总览

#### A. 认证与会话

| 方法与路径 | 调用方 | 权限 | 用途 |
| --- | --- | --- | --- |
| `POST /api/auth/exchange` | 网页、桌面端 | 公开 | 校验明文个人密钥；网页端下发 `HttpOnly` Cookie，桌面端返回成员身份；首次校验自动记录 `activated_at` |
| `POST /api/auth/logout` | 网页 | 已登录 | 吊销当前浏览器会话 Cookie |
| `GET /api/auth/me` | 网页、桌面端 | 已登录 | 返回当前车队信息、登录成员资料、角色与管理员标识 |

#### B. 车队管理（管理员专属）

| 方法与路径 | 调用方 | 权限 | 用途 |
| --- | --- | --- | --- |
| `GET /api/admin/members` | 网页、桌面端 | `admin` | 获取完整成员列表（含 PUUID、状态、`sync_enabled`、密钥前缀、最近活跃时间） |
| `POST /api/admin/members` | 网页、桌面端 | `admin` | 录入新成员（`riotId`、可选 `displayName`），同时生成首个个人密钥并返回一次性邀请链接与明文密钥 |
| `PATCH /api/admin/members/:memberId` | 网页、桌面端 | `admin` | 修改备注名、手动校正 `riotId`、切换 `sync_enabled` 或恢复 `status = 'active'` |
| `POST /api/admin/members/:memberId/tokens` | 网页、桌面端 | `admin` | 为成员签发新密钥（默认可选 `revokeExisting: true` 吊销旧密钥与旧会话），一次性返回明文密钥与邀请链接 |
| `POST /api/admin/members/:memberId/revoke` | 网页、桌面端 | `admin` | 停用成员：将状态置为 `revoked`，立即吊销该成员全部密钥与网页会话，保留数据且不关闭他人查看与代查 |

#### C. 同步协议（桌面端调用）

| 方法与路径 | 调用方 | 权限 | 用途 |
| --- | --- | --- | --- |
| `GET /api/sync/plan?year=2026&queueId=2400` | 桌面端 | 已登录 | 拉取需同步的成员列表（`sync_enabled = true`）、已知 `puuid`/`riotId`、各人 `sync_cursors` 及当前是否有活跃 `sync_run` |
| `POST /api/sync/runs` | 桌面端 | 已登录 | 申请创建本轮同步任务与租约；若存在未过期运行中任务且未传 `force: true`，返回 `409 SYNC_ALREADY_RUNNING` 及当前操作者信息 |
| `POST /api/sync/runs/:runId/heartbeat` | 桌面端 | 任务创建者 | 每 30 秒续租（延长 `lease_expires_at` 3 分钟） |
| `POST /api/sync/runs/:runId/members/:memberId/resolve` | 桌面端 | 任务创建者 | 回填首次通过 LCU 解析到的 `puuid`，或同步最新 `riotId` |
| `POST /api/sync/runs/:runId/matches` | 桌面端 | 任务创建者 | 分批幂等上传战绩（建议每批 50~100 场）；同时记录 `sync_run_batches` |
| `POST /api/sync/runs/:runId/members/:memberId/complete` | 桌面端 | 任务创建者 | 按成员提交本轮扫描结论；服务端核对 `totalBatches` 与 `sync_run_batches` 完整一致后推进 `sync_cursors` |
| `POST /api/sync/runs/:runId/finish` | 桌面端 | 任务创建者 | 汇总并关闭本轮 `sync_run`，释放租约 |

#### D. 战绩查询、队友检索与个人筛选（网页与桌面端共用）

| 方法与路径 | 调用方 | 权限 | 用途 |
| --- | --- | --- | --- |
| `GET /api/team/members` | 网页、桌面端 | 已登录 | 获取车队成员列表（含已停用但保留战绩的成员标记）与基础展示资料 |
| `GET /api/sync/status?year=2026&queueId=2400` | 网页、桌面端 | 已登录 | 获取每位成员的覆盖状态、最早/最晚对局时间、最近个人同步时间与最近错误原因 |
| `GET /api/players/:memberId/matches?year=2026` | 网页、桌面端 | 已登录 | 获取指定成员该年的全量对局、每局同队参与者明细，以及当前登录者的个人剔除标记（`excludedByMe`） |
| `PUT /api/me/exclusions/:matchId` | 网页、桌面端 | 已登录 | 将指定对局加入当前登录者的个人剔除清单 |
| `DELETE /api/me/exclusions/:matchId` | 网页、桌面端 | 已登录 | 从当前登录者的个人剔除清单中恢复指定对局 |
| `POST /api/me/exclusions/batch` | 网页、桌面端 | 已登录 | 批量更新个人剔除清单（用于前端按个人习惯勾选短局等批量操作） |
| `GET /api/team/stats?year=2026&squadSize=2,3,4,5` | 网页、桌面端 | 已登录 | 车队共同对局聚合统计：按 `matches` 去重统计车队总场次、胜率、按车队同队人数分桶统计及队友组合数据；**不默认过滤任何对局，不默认偏置 5 排** |
| `GET /api/team/ranking?year=2026` | 网页、桌面端 | 已登录 | 车队简洁年度排行（场次、胜率、场均对英雄伤害、场均承伤、综合贡献，附带每人覆盖状态）；接口预留可选筛选参数供后续扩展 |
| `GET /api/teammates/search?q=<昵称或PUUID>&year=` | 网页、桌面端 | 已登录 | **历史队友/路人检索**：在 `match_participants` 中检索与车队任意成员同队过的玩家（含路人），返回曾用名列表、同队总场次、胜率与具体共同对局 |
| `GET /api/health` | 运维探针 | 公开 | 检查 API 进程与 PostgreSQL 连通性 |

### 5.3 关键请求体示例

**`POST /api/sync/runs/:runId/matches` 请求体**：

```json
{
  "targetMemberId": 12,
  "batchIndex": 0,
  "matches": [
    {
      "gameId": "7428193012",
      "areaId": 1,
      "queueId": 2400,
      "gameModeLabel": "KIWI",
      "startTimeMs": 1773216000000,
      "durationSec": 918,
      "participants": [
        {
          "puuid": "8c1f2a...",
          "riotId": "队员A#1234",
          "teamSideId": 100,
          "win": true,
          "championId": 81,
          "kills": 14,
          "deaths": 5,
          "assists": 19,
          "damageToChampions": 48210,
          "damageTaken": 21340
        },
        {
          "puuid": "9a7d0b...",
          "riotId": "某路人#8888",
          "teamSideId": 100,
          "win": true,
          "championId": 53,
          "kills": 3,
          "deaths": 7,
          "assists": 28,
          "damageToChampions": 16400,
          "damageTaken": 39120
        }
      ]
    }
  ]
}
```

> 说明：上传时**只包含目标玩家所在的同一阵营（5 名同队玩家）**，`targetMemberId` 对应 `puuid` 的行按 `personal_history` 入库，其余同队玩家（无论车队成员还是路人）按 `co_play` 幂等入库；服务端严格校验 `queueId === 2400` 且 `areaId === team.default_area_id`（V1 单大区约束）。

**`POST /api/sync/runs/:runId/members/:memberId/complete` 请求体**：

```json
{
  "status": "success",
  "totalBatches": 3,
  "fetchedRawCount": 240,
  "matchedInYearCount": 215,
  "earliestMatchMs": 1767229200000,
  "latestMatchMs": 1773216000000,
  "reachedYearStart": true,
  "reachedHistoryLimit": false,
  "errorCode": null,
  "errorMessage": null
}
```

服务端检查 `COUNT(*) FROM sync_run_batches WHERE run_id = $1 AND member_id = $2` 是否等于 `totalBatches` 且索引连续 `0 .. totalBatches - 1`；若不一致，返回 `409 INCOMPLETE_BATCHES`，拒绝推进 `sync_cursors`。

---

## 6. 同步协议与状态机

### 6.1 单轮同步状态机

```mermaid
flowchart TD
  A["Idle (等待点击同步)"] --> B["CheckingLcu (读取本机 LCU 与 SGP Token)"]
  B -->|失败: 未启动或权限不足| Z1["Failed (提示打开客户端或指定 lockfile)"]
  B -->|成功| C["FetchingPlan (GET /api/sync/plan)"]
  C --> D{"检查活跃租约"}
  D -->|有人正在同步且未强制| E["ConflictPrompt (提示等待或强制继续)"]
  E -->|取消| A
  E -->|强制继续| F["CreateRun (POST /api/sync/runs)"]
  D -->|无冲突| F
  F --> G["StartHeartbeat (后台每 30 秒续租)"]
  G --> H["NextMember (遍历 sync_enabled 成员)"]
  H --> I{"成员已有 PUUID?"}
  I -->|否| J["ResolvePuuid (LCU alias lookup + 回填服务端)"]
  J -->|解析失败| M["CompleteMemberFailed (记录错误, 不推进水位)"]
  I -->|是| K["FetchSgpPages (分页拉取 2400 队列)"]
  J -->|成功| K
  K --> L["UploadBatches (每 50~100 场幂等上传)"]
  L -->|中途取消或网络中断| M
  L -->|全部批次上传完成| N["CompleteMemberSuccess (校验批次完整并推进水位)"]
  M --> O{"还有下一位成员?"}
  N --> O
  O -->|是| H
  O -->|否| P["FinishRun (POST /api/sync/runs/:runId/finish)"]
  P --> Q["Done / PartialFailed (逐人展示结果明细)"]
```

### 6.2 增量窗口、全量回补与分页截断规则

1. **首次同步 / 手动重扫（`full_rescan`）**：
   - 计算目标年份的北京时间起止 `[yearStart, yearEnd]`。
   - 从 `startIndex = 0` 开始，每页 `count = 100`，最多请求 `MAX_PAGES = 40` 页，队列过滤 `tag = q_2400`。
   - 终止条件（满足任一即停）：
     - 当前页返回 `0` 条，或返回条数 `< 100`（已到达历史尽头）；
     - 当前页最早对局时间 `< yearStart`（标记 `reachedYearStart = true`）；
     - 已达第 40 页上限且仍未早于 `yearStart`（标记 `reachedHistoryLimit = true`，服务端将该成员状态置为 `incomplete_limit`，界面明确提示“触及 40 页上限，早期对局可能不完整”）。
2. **日常增量同步（`incremental`）**：
   - 若该成员已有 `sync_cursors.latest_match_ms` 且上次 `coverage_status = 'complete'`：
     - 止水线 `stopBeforeMs = Math.max(yearStart, latest_match_ms - 24 * 60 * 60 * 1000)`（向前重查 24 小时，补收延迟出现的对局）。
     - 只要某页最早对局时间 `< stopBeforeMs`，即可提前停止翻页，不再拉取更旧页面。
   - 若该成员从未完成过个人历史同步（`never` / `co_play_only` / `failed`）或之前是 `incomplete_limit`，本轮自动走全量扫描逻辑。
3. **当前登录账号核对（V1 单大区保护）**：
   - 桌面端读取 LCU 返回的 `issuer` / `platformId`，映射出当前客户端大区 `areaId`。
   - 若当前客户端大区与服务器返回的车队 `default_area_id` 不一致，**在发起 SGP 查询前直接阻断并提示**“当前客户端所在大区与车队大区不一致，请切换账号后重试”，避免查错区或产生无效失败。

### 6.3 异常与容错矩阵

| 异常场景 | 处理策略 | 对进度与他人的影响 |
| --- | --- | --- |
| LOL 未启动 | 停止在 `CheckingLcu`，提示登录游戏大厅 | 无影响 |
| LOL 以管理员权限运行导致无法读进程命令行 | 优先尝试已记忆的 `lockfile` 路径；仍失败则提示手动选择 `LeagueClient\lockfile` 或以管理员身份启动助手 | 无影响 |
| SGP 返回 `401`（临时令牌过期） | 自动重新请求本机 LCU `/entitlements/v1/token` 刷新令牌并重试一次 | 无缝继续 |
| SGP 返回 `429`（限流）或 `5xx` | 页间默认间隔 `300ms`；遇限流按 `1s -> 3s -> 8s` 指数退避重试最多 3 次；仍失败则将当前成员标为 `RATE_LIMITED` | 已写入批次保留；当前成员不推进水位 |
| 某成员解析不到 PUUID 或单人查失败 | 提交该成员 `status = 'failed'` 与具体错误码，**继续同步其余成员** | 不阻断整队同步 |
| 上传中途断网或用户手动取消 | 立即中止后续分页，调用 `finish(cancelled)`（断网则等 3 分钟租约自然过期） | 未完成 `complete` 的成员保持原水位，下次重跑全量幂等 |
| 两名成员同时点击「同步车队」 | 第二个客户端收到 `409 SYNC_ALREADY_RUNNING`，提示谁正在同步；默认建议等待，也支持强制继续 | 数据库唯一约束确保不产生脏数据或重复行 |
| 个人密钥已被管理员吊销（`401 TOKEN_REVOKED`） | 立即终止同步，清空本地登录态并提示联系管理员 | 无数据写入 |

---

## 7. Windows Tauri 2 轻量桌面端设计

### 7.1 为什么采用纯 Rust + 内置前端

- **极轻交付**：复用了 Windows 10/11 系统自带 WebView2，不捆绑 Node.js 与 Chromium，安装包控制在 **5–10 MB** 左右，普通队友双击即装即用。
- **离线与安全边界清晰**：将 `apps/web` 的静态产物直接内置打包进桌面端，断网也可启动并查看本地单机档案；本机 LCU/SGP 能力仅暴露给内置可信页面，不存在远程网页越权调用本机命令的风险。
- **迁移成本可控**：现有 `packages/sgp-cli/src/sync.ts` 与 `packages/shared/src/sgp.ts` 合计仅约 500 行，用 Rust 重写逻辑清晰且可复用强类型解析，同时为后续系统托盘和 LCU WebSocket 自动触发打下原生基础。

### 7.2 Rust 核心模块拆解（`apps/desktop/src-tauri/src/`）

| 模块 | 职责 | 对应现有 TS 参考 |
| --- | --- | --- |
| `lcu.rs` | 优先通过 WMI/CIM 读取 `LeagueClientUx.exe` 启动参数，失败回退读取 `lockfile`；向 `https://127.0.0.1:<port>` 发起本机请求（仅对 loopback 放行自签证书）获取 `entitlements`、`current-summoner` 与 `alias/lookup` | [sync.ts](../packages/sgp-cli/src/sync.ts) |
| `sgp.rs` | 维护国服 8 大区 SGP 节点映射表（与 `TENCENT_SGP_SERVERS` 一致），执行分页请求并解析 `gameId`、开局时间、时长、队列及同队 5 人明细 | [sgp.ts](../packages/shared/src/sgp.ts) |
| `sync_engine.rs` | 串联 `plan -> run -> heartbeat -> resolve -> fetch -> batch upload -> complete -> finish` 全状态机；支持取消令牌（`CancellationToken`）、429 退避，并通过 Tauri Event 实时向 React 推送进度 | 新增 |
| `storage.rs` | 服务器地址、自定义 `lockfile` 路径写入应用配置目录；个人密钥优先存入 Windows Credential Manager（`keyring`），避免明文落盘 | 新增 |
| `commands.rs` | 向内置前端暴露最小 Tauri Command 集合：`get_desktop_config`、`save_credentials`、`check_lcu_status`、`start_team_sync`、`cancel_team_sync`、`pick_lockfile` | 新增 |

### 7.3 前端双模式与交互要点（`apps/web`）

1. **数据源切换**：顶栏支持切换「车队云端」与「本地单机档案」（保留现有 IndexedDB / JSON 导入导出，且未经手动操作绝不互混）。
2. **首次配置引导**：桌面端首次打开只需粘贴管理员给的个人邀请链接（自动解析服务器地址与密钥），校验通过后即进入车队首页。
3. **车队同步抽屉 / 面板（仅桌面端显示）**：
   - 显示本机 LOL 客户端在线状态与大区检测结果。
   - 一键「增量同步车队」与折叠选项「按年份全量重扫」。
   - 实时逐人展示进度（排队中 / 解析中 / 翻页上传中 / 完成 + 新增场次 / 失败原因）。
4. **车队统计与筛选体验**：
   - 个人战绩页：展示全量对局，支持个人勾选剔除/恢复（即时调用 `/api/me/exclusions/*` 云端持久化），界面清晰标注“已按个人设定隐藏 X 局”，随时可切换显示全部原始对局。
   - 车队共同对局页：提供同队车队人数多选筛选（2 排 / 3 排 / 4 排 / 5 排，平权展示，不默认偏置 5 排），按对局去重展示车队总场次与胜率。
   - 历史队友检索页：输入任意昵称关键字或 PUUID，检索所有同队过的队友与路人，展示曾用名、同队场次、胜率及对应对局列表。
   - 车队排行页：第一版呈现简洁年度榜单并标明每位成员的数据覆盖状态（完整 / 触及 40 页上限 / 仅共同对局）。

---

## 8. 安全与隐私边界

| 分类 | 具体项 | 约束 |
| --- | --- | --- |
| **严禁离开本机** | 游戏账号密码、LCU `lockfile` / `remoting-auth-token`、SGP `accessToken`、客户端 Cookie、SGP 原始全量接口响应 | 仅驻留内存用于本机向 SGP 请求，严禁写入日志或上传服务器 |
| **上传最小集** | 玩家 `puuid`、`riotId`、对局元数据、同队 5 人的英雄/胜负/KDA/伤害/承伤 | 不包含聊天记录、好友列表、符文细节以外的冗余敏感字段 |
| **传输安全** | 全部 API 与网页通信 | 强制 HTTPS（TLS 1.2+）；Rust 客户端对 Ubuntu 服务器严格开启证书校验（仅本机 `127.0.0.1` LCU 允许自签证书） |
| **凭据安全** | 个人密钥与网页会话 | 服务端数据库只存 SHA-256 哈希；邀请链接用 `#fragment` 传递防服务端日志记录；API 日志统一脱敏 `Authorization` 与 `Cookie` 头 |
| **数据边界** | 本地旧 JSON 与云端数据 | 云端不开放 JSON 导入接口，防止伪造或不一致的外部数据污染车队数据库 |

---

## 9. Ubuntu 部署与运维方案

### 9.1 Docker Compose 服务拓扑

在 Ubuntu 服务器（1 核 2G 以上即可轻松运行）通过 `deploy/docker-compose.yml` 一键编排：

1. **`caddy`（推荐，或既有 Nginx）**：
   - 自动申请并续期 Let's Encrypt HTTPS 证书。
   - `/`：静态托管 `apps/web/dist`（React 网页版）。
   - `/api/*`：反向代理至 `api:3000`。
   - `/downloads/*`：静态托管 Windows Tauri 安装包（`.msi` / `.exe`）与自动更新清单 `latest.json`（配置合理缓存头：`latest.json` 禁用缓存，安装包开启长缓存）。
2. **`api`（`node:22-alpine`）**：
   - 运行 `@mayhemdps/server`，通过 `.env` 注入 `DATABASE_URL`、`TEAM_DEFAULT_AREA_ID`、`PUBLIC_BASE_URL` 等配置。
   - 容器启动前执行幂等 SQL migration；暴露 `/api/health` 给 Docker healthcheck。
3. **`postgres`（`postgres:16-alpine`）**：
   - 仅加入 Docker 内部网络，**不向宿主机公网暴露 `5432` 端口**。
   - 数据目录挂载宿主机持久化路径（如 `/srv/mayhemdps/pgdata`）。
4. **`backup`（定时备份容器或宿主机 cron）**：
   - 每日凌晨 04:00（北京时间）执行 `pg_dump -Fc` 生成压缩备份文件到 `/srv/mayhemdps/backups/mayhemdps-YYYYMMDD.dump`。
   - 自动清理超过 30 天的旧备份（建议额外通过 `rclone` 或对象存储做异地副本）。

### 9.2 常用运维命令规范

- **首次初始化车队与首个管理员**：
  ```bash
  docker compose exec api node dist/cli/bootstrap.js \
    --team-name "海克斯车队" \
    --area-id 1 \
    --admin-riot-id "管理员昵称#标签"
  ```
  命令仅在首次执行时打印管理员一次性邀请链接与密钥。
- **备份恢复演练**：
  ```bash
  docker compose exec -T postgres pg_restore -U mayhemdps -d mayhemdps --clean --if-exists \
    < /srv/mayhemdps/backups/mayhemdps-20261229.dump
  ```

### 9.3 桌面端打包与自托管自动更新流程

1. 本地或 CI 使用 Tauri Updater 私钥签名构建 Windows 安装包，产出 `.msi`/`.nsis.exe`、`.sig` 签名文件及 `latest.json`（`url` 指向 `https://<你的域名>/downloads/<安装包文件名>`）。
2. 将更新产物同步至 Ubuntu 服务器的 `/srv/mayhemdps/downloads/` 目录。
3. 成员打开 Windows 桌面端时，Tauri 自动请求 `https://<你的域名>/downloads/latest.json`，内置公钥校验签名通过后提示一键升级。

---

## 10. 分阶段实施顺序与验收标准

| 阶段 | 核心交付物 | 关键验收标准 |
| --- | --- | --- |
| **Phase 1：后端与数据库基础** | `apps/server`、PostgreSQL 迁移脚本、认证/邀请流、管理员接口、同步上传与查询接口、`deploy/` Compose 编排 | 1. 管理员命令行建队并签发密钥，可用邀请链接换取 Cookie；<br>2. 停用成员后其原有 Cookie/Token 立即 `401`，但其他成员仍可查到其战绩；<br>3. 两位上传者重复提交同一场对局，数据库 `matches` 仅 1 行、`match_participants` 无重复，且 `co_play` 不会覆盖 `personal_history`；<br>4. 漏传批次时 `complete` 返回 `409` 且不推进水位 |
| **Phase 2：网页端云端接入** | `apps/web` 云端模式、个人剔除持久化、共同对局人数筛选、简洁车队排行、历史队友/路人检索、轻量管理员面板 | 1. 手机浏览器点邀请链接免密查看车队数据，地址栏不残留密钥；<br>2. 个人剔除某局在手机和电脑保持同步，不影响其他成员视图；<br>3. 搜索某位非车队路人昵称可准确查出历史同队对局；<br>4. 本地单机模式与 JSON 导入导出功能保持完好且不误传云端 |
| **Phase 3：Tauri 2 Windows 桌面端** | `apps/desktop`（纯 Rust LCU/SGP 引擎 + 内置 `apps/web`）、一键同步车队界面、自托管自动更新链路 | 1. 未安装 Node/Git 的普通 Windows 电脑双击安装即可用（体积 ~10MB 内）；<br>2. 仅一人登录 LOL 大厅点击「同步车队」，可成功同步同区全队成员的独立对局并展示逐人结果；<br>3. 断网重启后已入库数据不丢、增量同步仅拉取最近变更；<br>4. 上传新版本到 Ubuntu `/downloads/` 后客户端可正常检测并完成签名更新 |
| **Phase 4：自动化与体验增强** | 系统托盘常驻、LCU WebSocket 监听（登录大厅/对局结束自动触发增量同步）、车队排行扩展筛选条件 | 对局结束回到大厅后自动静默完成增量上传，手机端刷新可见最新战绩 |

---

### 现有代码入口参考

- [项目与本地脚本说明](../README.md)
- [命令行参数与 JSON 导出](../packages/sgp-cli/src/index.ts)
- [LCU 凭证读取、玩家解析与 SGP 分页](../packages/sgp-cli/src/sync.ts)
- [国服 SGP 节点表与对局/队友解析](../packages/shared/src/sgp.ts)
- [共享数据结构定义](../packages/shared/src/types.ts)
- [车队五排匹配与常玩队友算法](../packages/shared/src/squad.ts)
- [浏览器本地 IndexedDB 存储](../apps/web/src/db/index.ts)
