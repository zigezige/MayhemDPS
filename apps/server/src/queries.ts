import type { FastifyInstance } from 'fastify';
import type {
  PlayerMatch,
  TeamRankingResponse,
  TeamStatsResponse,
  TeammateSearchResult,
} from '@mayhemdps/shared';
import { z } from 'zod';
import { id, label, requireValue } from './common.js';
import type { Database, SQL } from './db.js';
import { period, roster } from './sync.js';

type Participant = PlayerMatch['participants'][number];
type Row = Participant & Omit<PlayerMatch, 'participants'>;
function totals(players: Participant[]) {
  const games = players.length,
    wins = players.filter((p) => p.win).length;
  return { games, wins, winRate: games ? wins / games : 0 };
}
function average(values: (number | undefined | null)[]) {
  const known = values.filter((v): v is number => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
}
async function games(
  tx: SQL,
  team: number,
  viewer: number,
  year: number | null,
  player?: number,
  hits?: string[],
) {
  const rows = await tx.query<Row>(
    `SELECT g.id,g.game_id,g.area_id,g.queue_id,g.game_mode_label,g.start_time_ms,g.duration_sec,e.match_id IS NOT NULL excluded_by_me,
 p.puuid,p.riot_id,p.team_side_id,p.win,p.champion_id,p.kills,p.deaths,p.assists,p.damage_to_champions,p.damage_taken,p.source_type,m.id member_id
 FROM matches g JOIN match_participants p ON p.match_id=g.id
 LEFT JOIN team_members m ON m.team_id=p.team_id AND m.area_id=p.area_id AND m.puuid=p.puuid
 LEFT JOIN member_match_exclusions e ON e.team_id=g.team_id AND e.member_id=$2 AND e.match_id=g.id
 WHERE g.team_id=$1 AND ($3::smallint IS NULL OR g.beijing_year=$3) AND g.queue_id=2400 AND
 ($5::text[] IS NULL OR EXISTS(SELECT 1 FROM match_participants h WHERE h.match_id=g.id AND h.puuid=ANY($5))) AND
 ($4::bigint IS NULL OR EXISTS(SELECT 1 FROM match_participants a JOIN team_members b USING(team_id,area_id,puuid)
 WHERE a.match_id=g.id AND b.id=$4 AND (a.team_side_id=p.team_side_id OR a.team_side_id IS NULL OR p.team_side_id IS NULL)))
 ORDER BY g.start_time_ms DESC,g.id,p.id`,
    [team, viewer, year, player ?? null, hits ?? null],
  );
  const grouped = new Map<number, PlayerMatch>();
  for (const {
    id,
    gameId,
    areaId,
    queueId,
    gameModeLabel,
    startTimeMs,
    durationSec,
    excludedByMe,
    ...p
  } of rows) {
    if (!grouped.has(id))
      grouped.set(id, {
        id,
        gameId,
        areaId,
        queueId,
        gameModeLabel,
        startTimeMs,
        durationSec,
        excludedByMe,
        participants: [],
      });
    grouped.get(id)!.participants.push(p);
  }
  return [...grouped.values()];
}
function sides(g: PlayerMatch) {
  const fallback = g.participants.find((p) => p.teamSideId)?.teamSideId ?? 0;
  const groups = new Map<number, Participant[]>();
  for (const p of g.participants) {
    const key = p.teamSideId ?? fallback;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  return [...groups.values()].filter((ps) => ps.some((p) => p.memberId));
}
function stats(matches: PlayerMatch[], sizes = [2, 3, 4, 5]): TeamStatsResponse {
  const shared: PlayerMatch[] = [];
  const selected: Participant[] = [];
  const buckets = new Map<number, Participant[]>();
  const combos = new Map<string, Participant[]>();
  for (const g of matches) {
    const side = sides(g)
      .map((ps) => ({ participants: ps, squad: ps.filter((p) => p.memberId) }))
      .filter(({ squad }) => sizes.includes(squad.length))
      .sort((a, b) => b.squad.length - a.squad.length)[0];
    if (!side) continue;
    const { squad, participants } = side;
    shared.push({ ...g, participants });
    selected.push(squad[0]);
    const key = squad
      .map((p) => p.memberId!)
      .sort((a, b) => a - b)
      .join(',');
    if (!buckets.has(squad.length)) buckets.set(squad.length, []);
    buckets.get(squad.length)!.push(squad[0]);
    if (!combos.has(key)) combos.set(key, []);
    combos.get(key)!.push(squad[0]);
  }
  return {
    ...totals(selected),
    matches: shared,
    bySquadSize: [...buckets]
      .sort(([a], [b]) => a - b)
      .map(([squadSize, ps]) => ({ squadSize, ...totals(ps) })),
    combinations: [...combos].map(([key, ps]) => ({ memberIds: key.split(',').map(Number), ...totals(ps) })),
  };
}
export function queries(app: FastifyInstance, db: Database) {
  app.get('/api/players/:memberId/matches', async (req) => {
    const { team, member } = req.identity;
    const { memberId } = z.object({ memberId: id }).parse(req.params);
    requireValue(
      (await db.query('SELECT id FROM team_members WHERE team_id=$1 AND id=$2', [team.id, memberId]))[0],
    );
    return { matches: await games(db, team.id, member.id, period.parse(req.query).year, memberId) };
  });
  const exclusions = '/api/me/exclusions';
  for (const method of ['PUT', 'DELETE', 'POST'] as const)
    app.route({
      method,
      url: exclusions + (method === 'POST' ? '/batch' : '/:matchId'),
      handler: async (req) => {
        const { team, member } = req.identity;
        const { matchIds, excluded } =
          method === 'POST'
            ? z
                .strictObject({ matchIds: z.array(z.int().positive()).min(1), excluded: z.boolean() })
                .parse(req.body)
            : { matchIds: [z.object({ matchId: id }).parse(req.params).matchId], excluded: method === 'PUT' };
        const params = [team.id, member.id, matchIds];
        await db.transaction(async (tx) => {
          const found = await tx.query('SELECT id FROM matches WHERE team_id=$1 AND id=ANY($2::bigint[])', [
            team.id,
            matchIds,
          ]);
          requireValue(found.length === new Set(matchIds).size);
          await tx.query(
            excluded
              ? 'INSERT INTO member_match_exclusions(team_id,member_id,match_id) SELECT team_id,$2,id FROM matches WHERE team_id=$1 AND id=ANY($3::bigint[]) ON CONFLICT DO NOTHING'
              : 'DELETE FROM member_match_exclusions WHERE team_id=$1 AND member_id=$2 AND match_id=ANY($3::bigint[])',
            params,
          );
        });
        return { ok: true };
      },
    });
  const squadPeriod = period.extend({
    squadSize: z
      .string()
      .regex(/^[2-5](,[2-5])*$/)
      .optional(),
  });
  app.get('/api/team/stats', async (req) => {
    const { team, member } = req.identity;
    const { year, squadSize } = squadPeriod.parse(req.query);
    return stats(await games(db, team.id, member.id, year), squadSize?.split(',').map(Number));
  });
  app.get('/api/team/ranking', async (req): Promise<TeamRankingResponse> => {
    const { team, member } = req.identity;
    const { year, scope, squadSize, minGames, sortBy } = squadPeriod
      .extend({
        scope: z.enum(['all', 'squad']).default('all'),
        minGames: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()).default(0),
        sortBy: z
          .enum(['contribution', 'winRate', 'avgDamage', 'avgDamageTaken', 'games'])
          .default('contribution'),
      })
      .parse(req.query);
    const sizes = squadSize?.split(',').map(Number) ?? [2, 3, 4, 5];
    const matches = await games(db, team.id, member.id, year);
    // Count each side independently when team members faced each other.
    const players =
      scope === 'all'
        ? matches.flatMap((g) => g.participants)
        : matches
            .flatMap(sides)
            .filter((side) => sizes.includes(side.filter((p) => p.memberId).length))
            .flat();
    const ranking = (await roster(db, team.id, year)).map((m) => {
      const ps = players.filter((p) => p.memberId === m.id);
      const avgDamage = average(ps.map((p) => p.damageToChampions)),
        avgDamageTaken = average(ps.map((p) => p.damageTaken));
      const contribution = avgDamage == null || avgDamageTaken == null ? null : avgDamage + avgDamageTaken;
      return {
        memberId: m.id,
        riotId: m.riotId,
        displayName: m.displayName,
        status: m.status,
        ...totals(ps),
        avgDamage,
        avgDamageTaken,
        contribution,
        coverageStatus: m.cursor.coverageStatus,
      };
    });
    return {
      ranking: ranking
        .filter((m) => m.games >= minGames)
        .sort((a, b) => (b[sortBy] ?? -1) - (a[sortBy] ?? -1) || b.games - a.games),
    };
  });
  app.get('/api/teammates/search', async (req) => {
    const { team, member } = req.identity;
    const { year = null, q } = period
      .extend({ year: period.shape.year.unwrap().optional(), q: label.toLowerCase() })
      .parse(req.query);
    const hits = await db.query<{ puuid: string }>(
      `SELECT DISTINCT puuid FROM match_participants WHERE team_id=$1 AND ($2::smallint IS NULL OR beijing_year=$2) AND (puuid=$3 OR lower(riot_id) LIKE $4 ESCAPE '!') ORDER BY puuid`,
      [team.id, year, q, '%' + q.replace(/[!%_]/g, '!$&') + '%'],
    );
    const map = new Map(
      hits.map((h) => [
        h.puuid,
        { aliases: new Set<string>(), players: [] as Participant[], matches: [] as PlayerMatch[] },
      ]),
    );
    if (map.size)
      for (const g of await games(db, team.id, member.id, year, undefined, [...map.keys()]))
        for (const ps of sides(g))
          for (const p of ps) {
            const entry = map.get(p.puuid);
            if (!entry || !ps.some((other) => other !== p && other.memberId)) continue;
            if (p.riotId) entry.aliases.add(p.riotId);
            entry.players.push(p);
            entry.matches.push({ ...g, participants: ps });
          }
    const results: TeammateSearchResult[] = [...map]
      .filter(([, v]) => v.players.length)
      .map(([puuid, v]) => ({ puuid, aliases: [...v.aliases], ...totals(v.players), matches: v.matches }));
    return { results: results.sort((a, b) => b.games - a.games || b.winRate - a.winRate) };
  });
}
