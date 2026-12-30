import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { computeYearlySummary, type SyncPlanResponse, type MatchSquadEvaluation } from '@mayhemdps/shared';
import { MatchTable } from '../components/MatchTable';
import { SharePoster } from '../components/SharePoster';
import { ChampionRanking, SummaryDashboard } from '../components/SummaryDashboard';
import { exportElementToPng } from '../services/export';
import { toMayhemMatch } from '../services/team-api';
import { Attempt, Coverage, date, Load, range, useTeam } from './common';
type Change = { gameId: string; excluded: boolean };
export function Personal({ member }: { member: SyncPlanResponse['members'][number] }) {
  const { api, year, champions } = useTeam();
  const cache = useQueryClient();
  const c = member.cursor;
  const [png, setPng] = useState('');
  const query = useQuery({
    queryKey: ['matches', member.id, year],
    queryFn: () => api.matches(member.id, year),
  });
  const { matches, ids, squads, summary } = useMemo(() => {
    const ids = new Map<string, number>(),
      squads = new Map<string, MatchSquadEvaluation>();
    const matches = (query.data?.matches ?? []).map((g) => {
      ids.set(g.gameId, g.id);
      const match = toMayhemMatch(g, member.id);
      const allTeammates = match.teammates ?? [];
      const linked = new Set(g.participants.filter((p) => p.memberId).map((p) => p.puuid));
      const matchedTeammates = allTeammates.filter((p) => linked.has(p.puuid));
      squads.set(match.id, {
        allTeammates,
        matchedTeammates,
        matchedKeys: new Set(matchedTeammates.map((p) => p.puuid)),
        isFiveStack: matchedTeammates.length === 4,
        hasTeammateData: true,
      });
      return match;
    });
    return { matches, ids, squads, summary: computeYearlySummary(matches, year) };
  }, [query.data, member.id, year]);
  const save = useMutation({
    mutationFn: async ({ changes, single }: { changes: Change[]; single?: boolean }) => {
      if (single) {
        await api.exclude(ids.get(changes[0].gameId)!, changes[0].excluded);
        return;
      }
      // Inversion may require both batch operations. Always reconcile against the server.
      for (const excluded of [true, false]) {
        const list = changes.filter((x) => x.excluded === excluded).map((x) => ids.get(x.gameId)!);
        if (list.length) await api.batch(list, excluded);
      }
    },
    onSettled: async () => {
      await Promise.all(
        ['matches', 'stats', 'search'].map((key) => cache.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  const common = { year, summary, champions, fiveStackOnly: false, awards: null };
  async function poster() {
    const el = document.querySelector<HTMLElement>('.cloud #cloud-poster');
    if (!el) return;
    setPng('生成中…');
    try {
      await exportElementToPng(el, 'MayhemDPS-' + member.id + '-' + year + '.png');
      setPng('');
    } catch {
      setPng('海报导出失败，请稍后重试');
    }
  }
  return (
    <>
      <div className="panel cover-row">
        <Coverage status={c.coverageStatus} />
        <span>{range(c)}</span>
        <span>最近个人同步 {date(c.lastPersonalSyncAt)}</span>
        <Attempt cursor={c} />
        <button
          className="secondary sm:ml-auto"
          disabled={!matches.length || save.isPending || png === '生成中…'}
          onClick={poster}
        >
          导出 PNG 海报
        </button>
        {png}
      </div>
      <Load query={query} />
      {query.data && (
        <div className="op-layout">
          <aside className="op-side">
            <ChampionRanking summary={summary} champions={champions} />
            <p className="panel box-body text-xs text-sub">
              剔除设定按你的账号云端保存，仅影响你自己的统计视图，不影响他人和原始对局。
            </p>
          </aside>
          <div className="op-main">
          {matches.length ? (
            <SummaryDashboard {...common} />
          ) : (
            <p className="panel box-body">该成员本年度暂无战绩，请在桌面端同步或切换年份。</p>
          )}
          {save.error && (
            <p className="problem" role="alert">
              未能全部保存，已重新请求云端记录。{save.error.message}
            </p>
          )}
          {save.isPending && <p role="status" className="text-xs text-sub">正在保存剔除设定…</p>}
          <fieldset disabled={save.isPending} className="min-w-0 disabled:opacity-60">
            <MatchTable
              matches={matches}
              squadEvaluations={squads}
              champions={champions}
              onToggle={(m) =>
                save.mutate({ single: true, changes: [{ gameId: m.gameId, excluded: !m.excluded }] })
              }
              onBulk={(gameIds, excluded) =>
                save.mutate({ changes: gameIds.map((gameId) => ({ gameId, excluded })) })
              }
              onBulkUpdate={(changes) => save.mutate({ changes })}
            />
          </fieldset>
          </div>
        </div>
      )}
      {query.data && (
          <SharePoster
            {...common}
            posterId="cloud-poster"
            profile={{
              profileKey: 'cloud:' + member.id,
              riotId: member.riotId,
              areaId: member.areaId,
              openid: '',
              updatedAtMs: 0,
            }}
          />
      )}
    </>
  );
}
