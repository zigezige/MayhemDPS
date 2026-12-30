import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getBeijingYear,
  getBeijingYearRange,
  TEAM_QUEUE_ID,
  SYNC_LEASE_SECONDS,
  SYNC_UPLOAD_BYTES,
  type TeamMember,
  type SyncCursor,
  type ActiveSyncRun,
} from '@mayhemdps/shared';
import { ApiError, id, label, puuid, requireValue } from './common.js';
import { batch, count, upload } from './upload.js';
import type { Database, SQL } from './db.js';

export const period = z.object({
  year: z.coerce
    .number()
    .int()
    .min(2000)
    .max(9999)
    .default(() => getBeijingYear(Date.now())),
  queueId: z.coerce.number().int().min(2400).max(2400).default(TEAM_QUEUE_ID),
});
const lease = `clock_timestamp()+interval '${SYNC_LEASE_SECONDS} seconds'`;
async function active(tx: SQL, team: number, year: number) {
  return (
    (
      await tx.query<ActiveSyncRun>(
        `SELECT r.id run_id,r.uploader_member_id,m.riot_id,r.lease_expires_at FROM sync_runs r JOIN team_members m ON m.id=r.uploader_member_id
 WHERE r.team_id=$1 AND year=$2 AND r.status='running' AND lease_expires_at>clock_timestamp() ORDER BY started_at DESC LIMIT 1`,
        [team, year],
      )
    )[0] ?? null
  );
}
export async function roster(tx: SQL, team: number, year: number) {
  const members = await tx.query<TeamMember>('SELECT * FROM team_members WHERE team_id=$1 ORDER BY id', [
    team,
  ]);
  const cursors = await tx.query<SyncCursor>(
    `SELECT m.id member_id,m.area_id,$2::smallint AS year,2400 queue_id,
 coalesce(c.coverage_status,CASE WHEN h.first_ms IS NOT NULL THEN 'co_play_only' ELSE 'never' END) coverage_status,
 coalesce(c.earliest_match_ms,h.first_ms) earliest_match_ms,coalesce(c.latest_match_ms,h.last_ms) latest_match_ms,
 coalesce(c.reached_year_start,false) reached_year_start,coalesce(c.reached_history_limit,false) reached_history_limit,
 c.last_personal_sync_at,c.last_attempt_at,c.last_attempt_status,c.last_error_code,c.last_error_message,c.last_synced_by_member_id
 FROM team_members m LEFT JOIN sync_cursors c ON c.member_id=m.id AND c.year=$2 AND c.queue_id=2400
 LEFT JOIN LATERAL (SELECT min(start_time_ms) first_ms,max(start_time_ms) last_ms FROM match_participants
 WHERE team_id=m.team_id AND area_id=m.area_id AND puuid=m.puuid AND beijing_year=$2 AND source_type='co_play') h ON true
 WHERE m.team_id=$1`,
    [team, year],
  );
  const [start] = getBeijingYearRange(year);
  return members.map((m) => {
    const cursor = requireValue(cursors.find((c) => c.memberId === m.id));
    return {
      ...m,
      cursor,
      stopBeforeMs:
        cursor.coverageStatus === 'complete'
          ? Math.max(start, (cursor.latestMatchMs ?? 0) - 86400000)
          : start,
    };
  });
}
const complete = z.strictObject({
  status: z.enum(['success', 'failed', 'partial']),
  totalBatches: count,
  fetchedRawCount: count.optional(),
  matchedInYearCount: count.optional(),
  earliestMatchMs: z.int().positive().nullish(),
  latestMatchMs: z.int().positive().nullish(),
  reachedYearStart: z.boolean().default(false),
  reachedHistoryLimit: z.boolean().default(false),
  errorCode: label.nullish(),
  errorMessage: z.string().max(512).nullish(),
});
interface Run {
  mode: 'incremental' | 'full_rescan';
  id: string;
  year: number;
  uploaderMemberId: number;
  valid: boolean;
  summaryJson: Record<string, unknown>;
}
async function finishMember(tx: SQL, r: Run, m: TeamMember, body: unknown) {
  const b = complete.parse(body);
  const [ok] = await tx.query(
    `SELECT count(*) FROM sync_run_batches WHERE run_id=$1 AND member_id=$2
 HAVING count(*)=$3 AND (count(*)=0 OR (min(batch_index)=0 AND max(batch_index)=count(*)-1))`,
    [r.id, m.id, b.totalBatches],
  );
  if (!ok) throw new ApiError(409, 'INCOMPLETE_BATCHES', 'Missing or unexpected batches');
  const success = b.status === 'success';
  if (
    (success && !m.puuid) ||
    [b.earliestMatchMs, b.latestMatchMs].some((t) => t && getBeijingYear(t) !== r.year) ||
    (b.earliestMatchMs ?? 0) > (b.latestMatchMs ?? Infinity)
  )
    throw new ApiError(400, 'INVALID_REQUEST', 'Invalid member or match range');
  const coverage =
    b.reachedHistoryLimit && b.status !== 'failed' ? 'incomplete_limit' : success ? 'complete' : 'failed';
  const [cursor] = await tx.query(
    `INSERT INTO sync_cursors AS c(team_id,member_id,area_id,year,coverage_status,earliest_match_ms,latest_match_ms,reached_year_start,reached_history_limit,
 last_personal_sync_at,last_attempt_at,last_attempt_status,last_error_code,last_error_message,last_synced_by_member_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $10 THEN now() END,now(),$11,$12,$13,CASE WHEN $10 THEN $14::bigint END)
 ON CONFLICT(team_id,member_id,area_id,year,queue_id) DO UPDATE SET
 coverage_status=CASE
   WHEN excluded.last_attempt_status='failed' AND c.coverage_status <> 'never' THEN c.coverage_status
   WHEN $10 AND NOT $15 AND c.reached_history_limit THEN 'incomplete_limit'
   ELSE excluded.coverage_status END,
 earliest_match_ms=least(c.earliest_match_ms,excluded.earliest_match_ms),latest_match_ms=greatest(c.latest_match_ms,excluded.latest_match_ms),
 reached_year_start=c.reached_year_start OR excluded.reached_year_start,
 reached_history_limit=CASE WHEN $10 AND $15 THEN excluded.reached_history_limit
   ELSE c.reached_history_limit OR excluded.reached_history_limit END,
 last_personal_sync_at=coalesce(excluded.last_personal_sync_at,c.last_personal_sync_at),last_attempt_at=now(),last_attempt_status=excluded.last_attempt_status,
 last_error_code=excluded.last_error_code,last_error_message=excluded.last_error_message,last_synced_by_member_id=coalesce(excluded.last_synced_by_member_id,c.last_synced_by_member_id),updated_at=now() RETURNING *`,
    [
      m.teamId,
      m.id,
      m.areaId,
      r.year,
      coverage,
      success ? (b.earliestMatchMs ?? null) : null,
      success ? (b.latestMatchMs ?? null) : null,
      success && b.reachedYearStart,
      b.status !== 'failed' && b.reachedHistoryLimit,
      success,
      b.status,
      b.errorCode ?? null,
      b.errorMessage ?? null,
      r.uploaderMemberId,
      r.mode === 'full_rescan',
    ],
  );
  await tx.query('UPDATE sync_runs SET summary_json=summary_json || $2::jsonb WHERE id=$1', [
    r.id,
    JSON.stringify({ [m.id]: b }),
  ]);
  return { cursor };
}
export function sync(app: FastifyInstance, db: Database) {
  for (const action of ['plan', 'status'])
    app.get('/api/sync/' + action, async (req) => {
      const { team } = req.identity;
      const { year, queueId } = period.parse(req.query);
      const members = await roster(db, team.id, year);
      return {
        team,
        year,
        queueId,
        members: members.filter((m) => action === 'status' || m.syncEnabled),
        activeRun: await active(db, team.id, year),
      };
    });
  const runs = '/api/sync/runs';
  app.post(runs, async (req) =>
    db.transaction(async (tx) => {
      const { team, member } = req.identity;
      const { year, mode, force } = period
        .extend({
          mode: z.enum(['incremental', 'full_rescan']).default('incremental'),
          force: z.boolean().default(false),
        })
        .strict()
        .parse(req.body ?? {});
      await tx.query('SELECT id FROM teams WHERE id=$1 FOR UPDATE', [team.id]);
      await tx.query(
        "UPDATE sync_runs SET status='expired',finished_at=now() WHERE team_id=$1 AND status='running' AND lease_expires_at<=clock_timestamp()",
        [team.id],
      );
      const current = await active(tx, team.id, year);
      if (current && !force) throw new ApiError(409, 'SYNC_ALREADY_RUNNING', 'Sync already running', current);
      return (
        await tx.query(
          `INSERT INTO sync_runs(id,team_id,uploader_member_id,area_id,year,mode,status,lease_expires_at)
 VALUES($1,$2,$3,$4,$5,$6,'running',${lease}) RETURNING id run_id,lease_expires_at`,
          [randomUUID(), team.id, member.id, team.defaultAreaId, year, mode],
        )
      )[0];
    }),
  );
  const path = runs + '/:runId';
  function owned(req: FastifyRequest, fn: (tx: SQL, r: Run) => Promise<unknown>, write = false) {
    const { runId } = z.object({ runId: z.uuid() }).parse(req.params);
    const { team, member } = req.identity;
    return db.transaction(async (tx) => {
      if (write) await tx.query('SELECT id FROM teams WHERE id=$1 FOR UPDATE', [team.id]);
      const r = requireValue(
        (
          await tx.query<Run>(
            "SELECT *,status='running' AND lease_expires_at>clock_timestamp() valid FROM sync_runs WHERE id=$1 AND team_id=$2 FOR UPDATE",
            [runId, team.id],
          )
        )[0],
      );
      if (r.uploaderMemberId !== member.id) throw new ApiError(403, 'FORBIDDEN', 'Run owner only');
      if (!r.valid) throw new ApiError(409, 'LEASE_EXPIRED', 'Run closed or expired');
      return fn(tx, r);
    });
  }
  app.post(path + '/heartbeat', async (req) =>
    owned(
      req,
      async (tx, r) =>
        (
          await tx.query(
            `UPDATE sync_runs SET lease_expires_at=${lease} WHERE id=$1 RETURNING lease_expires_at`,
            [r.id],
          )
        )[0],
    ),
  );
  app.post(path + '/finish', async (req) =>
    owned(req, async (tx, r) => {
      const { status } = z
        .strictObject({ status: z.enum(['completed', 'partial_failed', 'failed', 'cancelled']).optional() })
        .parse(req.body ?? {});
      const partial = Object.values(r.summaryJson).some(
        (v) => (v as { status: string }).status !== 'success',
      );
      return (
        await tx.query(
          'UPDATE sync_runs SET status=$2,finished_at=now(),lease_expires_at=now() WHERE id=$1 RETURNING status,summary_json',
          [r.id, status ?? (partial ? 'partial_failed' : 'completed')],
        )
      )[0];
    }),
  );
  for (const action of ['matches', 'members/:memberId/resolve', 'members/:memberId/complete'])
    app.post(path + '/' + action, { bodyLimit: SYNC_UPLOAD_BYTES }, async (req) =>
      owned(
        req,
        async (tx, r) => {
          const b = action === 'matches' ? batch.parse(req.body) : null;
          const memberId = b?.targetMemberId ?? z.object({ memberId: id }).parse(req.params).memberId;
          const m = requireValue(
            (
              await tx.query<TeamMember>(
                'SELECT * FROM team_members WHERE team_id=$1 AND area_id=$2 AND id=$3 AND sync_enabled FOR UPDATE',
                [req.identity.team.id, req.identity.team.defaultAreaId, memberId],
              )
            )[0],
          );
          if (r.summaryJson[m.id]) throw new ApiError(409, 'CONFLICT', 'Member already completed');
          if (b) return upload(tx, r.id, r.year, m, r.uploaderMemberId, b);
          if (action.endsWith('complete')) return finishMember(tx, r, m, req.body);
          const data = z.strictObject({ puuid, riotId: label.optional() }).parse(req.body);
          if (m.puuid && m.puuid !== data.puuid) throw new ApiError(409, 'CONFLICT', 'Already bound');
          return {
            member: (
              await tx.query(
                'UPDATE team_members SET puuid=$2,riot_id=coalesce($3,riot_id),updated_at=now() WHERE id=$1 RETURNING *',
                [m.id, data.puuid, data.riotId ?? null],
              )
            )[0],
          };
        },
        true,
      ),
    );
}
