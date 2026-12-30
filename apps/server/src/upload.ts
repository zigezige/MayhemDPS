import { z } from 'zod';
import { getBeijingYear, TEAM_QUEUE_ID } from '@mayhemdps/shared';
import type { TeamMember, SyncBatchRequest, SyncBatchResponse } from '@mayhemdps/shared';
import { label, puuid, ApiError } from './common.js';
import type { SQL } from './db.js';
export const count = z.int().min(0).max(2147483647);
const kda = count.max(32767);
const participant = z.strictObject({
  puuid,
  riotId: z.string().trim().max(160),
  teamSideId: z.union([z.literal(100), z.literal(200)]).nullish(),
  win: z.boolean(),
  championId: count,
  kills: kda,
  deaths: kda,
  assists: kda,
  damageToChampions: count.nullish(),
  damageTaken: count.nullish(),
});
export const batch = z.strictObject({
  targetMemberId: z.int().positive(),
  batchIndex: count,
  matches: z
    .array(
      z.strictObject({
        gameId: label,
        areaId: count,
        queueId: z.literal(TEAM_QUEUE_ID),
        gameModeLabel: label.nullish(),
        startTimeMs: z.int().positive(),
        durationSec: count,
        participants: z.array(participant).min(1).max(5),
      }),
    )
    .min(1),
});
export async function upload(
  tx: SQL,
  run: string,
  year: number,
  target: TeamMember,
  uploader: number,
  b: SyncBatchRequest,
) {
  const { teamId, areaId } = target;
  const result: SyncBatchResponse = {
    batchIndex: b.batchIndex,
    matchCount: b.matches.length,
    insertedMatches: 0,
    insertedParticipants: 0,
    upgradedParticipants: 0,
    duplicateParticipants: 0,
  };
  // The run transaction holds the team's write lock. Track repeats within this batch too.
  const previous = await tx.query<{ gameId: string; puuid: string | null; sourceType: string }>(
    `SELECT g.game_id,p.puuid,p.source_type FROM matches g
     LEFT JOIN match_participants p ON p.match_id=g.id
     WHERE g.team_id=$1 AND g.area_id=$2 AND g.game_id=ANY($3::text[])`,
    [teamId, areaId, b.matches.map((g) => g.gameId)],
  );
  const known = new Map<string, Map<string, string>>();
  for (const row of previous) {
    if (!known.has(row.gameId)) known.set(row.gameId, new Map());
    if (row.puuid) known.get(row.gameId)!.set(row.puuid, row.sourceType);
  }
  for (const g of b.matches) {
    const ps = g.participants;
    if (
      g.areaId !== areaId ||
      getBeijingYear(g.startTimeMs) !== year ||
      !ps.some((p) => p.puuid === target.puuid) ||
      new Set(ps.map((p) => p.puuid)).size !== ps.length ||
      new Set(ps.map((p) => p.teamSideId).filter(Boolean)).size > 1 ||
      ps.some((p) => p.win !== ps[0].win)
    )
      throw new ApiError(400, 'INVALID_REQUEST', 'Expected target and teammates in the run area and year');
    if (!known.has(g.gameId)) {
      result.insertedMatches++;
      known.set(g.gameId, new Map());
    }
    const sources = known.get(g.gameId)!;
    for (const p of ps) {
      const prior = sources.get(p.puuid);
      const personal = p.puuid === target.puuid;
      if (!prior) result.insertedParticipants++;
      else if (prior === 'co_play' && personal) result.upgradedParticipants++;
      else result.duplicateParticipants++;
      sources.set(p.puuid, personal ? 'personal_history' : (prior ?? 'co_play'));
    }
    const [game] = await tx.query<{ id: number; startTimeMs: number }>(
      `
 INSERT INTO matches(team_id,area_id,game_id,queue_id,game_mode_label,start_time_ms,beijing_year,duration_sec)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT ON CONSTRAINT uq_matches_game DO UPDATE
 SET game_mode_label=coalesce(matches.game_mode_label,excluded.game_mode_label),updated_at=now() RETURNING id,start_time_ms`,
      [teamId, areaId, g.gameId, g.queueId, g.gameModeLabel ?? null, g.startTimeMs, year, g.durationSec],
    );
    if (getBeijingYear(game.startTimeMs) !== year)
      throw new ApiError(409, 'CONFLICT', 'Game already recorded in another year');
    await tx.query(
      `
 INSERT INTO match_participants AS mp(match_id,team_id,area_id,game_id,start_time_ms,beijing_year,first_seen_by_member_id,last_updated_by_member_id,
 puuid,riot_id,team_side_id,win,champion_id,kills,deaths,assists,damage_to_champions,damage_taken,source_type)
 SELECT $1,$2,$3,$4,$5,$6,$7,$7,puuid,"riotId","teamSideId",win,"championId",kills,deaths,assists,"damageToChampions","damageTaken",
 CASE WHEN puuid=$8 THEN 'personal_history' ELSE 'co_play' END
 FROM jsonb_to_recordset($9::jsonb) AS p(puuid text,"riotId" text,"teamSideId" smallint,win boolean,"championId" int,kills smallint,deaths smallint,assists smallint,"damageToChampions" int,"damageTaken" int)
 ON CONFLICT ON CONSTRAINT uq_match_participants DO UPDATE SET
 source_type=CASE WHEN mp.source_type='personal_history' THEN mp.source_type ELSE excluded.source_type END,
 riot_id=coalesce(nullif(excluded.riot_id,''),mp.riot_id),team_side_id=coalesce(excluded.team_side_id,mp.team_side_id),
 damage_to_champions=coalesce(excluded.damage_to_champions,mp.damage_to_champions),damage_taken=coalesce(excluded.damage_taken,mp.damage_taken),
 last_updated_by_member_id=excluded.last_updated_by_member_id,updated_at=now()`,
      [game.id, teamId, areaId, g.gameId, game.startTimeMs, year, uploader, target.puuid, JSON.stringify(ps)],
    );
    await tx.query(
      `UPDATE team_members m SET riot_id=p.riot_id,last_seen_riot_id_ms=p.start_time_ms,updated_at=now()
 FROM match_participants p WHERE p.match_id=$1 AND m.team_id=p.team_id AND m.area_id=p.area_id AND m.puuid=p.puuid
 AND p.riot_id<>'' AND m.last_seen_riot_id_ms<p.start_time_ms`,
      [game.id],
    );
    await tx.query(
      `INSERT INTO sync_cursors(team_id,member_id,area_id,year,coverage_status)
 SELECT m.team_id,m.id,m.area_id,p.beijing_year,'co_play_only' FROM match_participants p
 JOIN team_members m USING(team_id,area_id,puuid) WHERE p.match_id=$1 AND p.source_type='co_play'
 ON CONFLICT DO NOTHING`,
      [game.id],
    );
  }
  await tx.query(
    `INSERT INTO sync_run_batches(run_id,member_id,batch_index,match_count) VALUES($1,$2,$3,$4)
 ON CONFLICT(run_id,member_id,batch_index) DO UPDATE SET match_count=excluded.match_count`,
    [run, target.id, b.batchIndex, b.matches.length],
  );
  return result;
}
