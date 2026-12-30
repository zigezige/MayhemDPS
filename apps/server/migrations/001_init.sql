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
