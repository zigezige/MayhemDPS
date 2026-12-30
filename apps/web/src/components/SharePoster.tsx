import {
  formatBeijingDate,
  formatDuration,
  formatInteger,
  formatPercent,
  formatWan,
  getAreaName,
  type FiveStackAwards,
  type MayhemMatch,
  type PlayerProfile,
  type YearlySummary,
} from '@mayhemdps/shared';
import type { ChampionInfo } from '../services/champions';
import { ChampionBadge } from './ChampionBadge';
import { AwardCards, WinRateRing } from './SummaryDashboard';
import { winRateClass } from './kda';

interface SharePosterProps {
  posterId?: string;
  fiveStackOnly: boolean;
  awards: FiveStackAwards | null;
  profile: PlayerProfile;
  year: number;
  summary: YearlySummary;
  champions: Record<number, ChampionInfo>;
}

function Highlight({ match, title, champions, damageKey }: {
  match: MayhemMatch | null;
  title: string;
  champions: Record<number, ChampionInfo>;
  damageKey: 'damageToChampions' | 'damageTaken';
}) {
  return (
    <div className={`rounded border-l-[6px] p-4 ${match ? (match.win ? 'border-win bg-win-bg' : 'border-loss bg-loss-bg') : 'border-line bg-well'}`}>
      <div className="text-xs text-sub">{title}</div>
      {match ? (
        <>
          <div className="my-2"><ChampionBadge championId={match.championId} champions={champions} compact /></div>
          <div className="text-2xl font-bold text-ink">{formatInteger(match[damageKey] ?? 0)}</div>
          <div className="mt-1 text-xs text-sub">
            {match.win ? '胜利' : '失败'}　{formatBeijingDate(match.startTimeMs)}　{match.kills}/{match.deaths}/{match.assists}　{formatDuration(match.durationSec)}
          </div>
        </>
      ) : <div className="mt-2 text-faint">暂无数据</div>}
    </div>
  );
}

export function SharePoster({ posterId = 'share-poster', fiveStackOnly, awards, profile, year, summary, champions }: SharePosterProps) {
  const tag = profile.riotId.lastIndexOf('#');
  return (
    <article id={posterId} className="space-y-2 bg-page p-6 text-[13px] text-ink"
      style={{ position: 'fixed', left: '-10000px', top: 0, width: 720 }}>
      <header className="flex items-center gap-4 rounded bg-box p-5">
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-well text-2xl font-bold text-sub">
          {profile.riotId.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-sub">{year} 海克斯大乱斗年终总结{fiveStackOnly && '（好友五排）'}</div>
          <h1 className="mt-1 text-2xl font-bold break-all">
            {tag < 0 ? profile.riotId : <>{profile.riotId.slice(0, tag)}<span className="ml-1 font-normal text-faint">{profile.riotId.slice(tag)}</span></>}
          </h1>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-sub">
            <span className="tag">{getAreaName(profile.areaId)}</span>
            <span>{summary.earliestMatchMs ? formatBeijingDate(summary.earliestMatchMs) : '—'} 至 {summary.latestMatchMs ? formatBeijingDate(summary.latestMatchMs) : '—'}</span>
            <span>计入 {summary.validMatchesCount} 场，排除 {summary.excludedMatchesCount} 场</span>
          </div>
        </div>
      </header>

      <section className="grid grid-cols-[auto_1fr_1fr] items-center gap-8 rounded bg-box px-6 py-5">
        <div className="grid justify-items-center gap-1 text-xs text-sub">
          <WinRateRing wins={summary.wins} losses={summary.losses} />
          <span><span className="text-win-ink">{summary.wins} 胜</span>　<span className="text-loss-ink">{summary.losses} 负</span></span>
        </div>
        <div>
          <div className="stat-label">场均对英雄伤害</div>
          <div className="stat-value">{formatInteger(summary.avgDamageToChampions)}</div>
          <div className="stat-foot">累计 {formatWan(summary.totalDamageToChampions)}</div>
        </div>
        <div>
          <div className="stat-label">场均承受伤害</div>
          <div className="stat-value">{formatInteger(summary.avgDamageTaken)}</div>
          <div className="stat-foot">累计 {formatWan(summary.totalDamageTaken)}</div>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2">
        <Highlight match={summary.peakDamageMatch} title="单场最高对英雄伤害" champions={champions} damageKey="damageToChampions" />
        <Highlight match={summary.peakTakenMatch} title="单场最高承受伤害" champions={champions} damageKey="damageTaken" />
      </section>

      {fiveStackOnly && awards && (awards.mvp || awards.lvp) && (
        <section className="rounded bg-box p-4">
          <h2 className="mb-3 text-sm font-bold">好友五排的最强大腿与最坑队友</h2>
          <AwardCards awards={awards} champions={champions} />
        </section>
      )}

      <section className="rounded bg-box">
        <h2 className="border-b border-page px-4 py-3 text-sm font-bold">最常用英雄 Top 5</h2>
        {summary.topChampionsByCount.map((hero) => (
          <div key={hero.championId} className="grid grid-cols-[minmax(0,1fr)_70px_70px_110px_110px] items-center gap-3 border-t border-page px-4 py-2 text-xs first-of-type:border-t-0">
            <ChampionBadge championId={hero.championId} champions={champions} compact />
            <span className="text-right">{hero.count} 场</span>
            <span className={`text-right ${winRateClass(hero.winRate)}`}>{formatPercent(hero.winRate)}</span>
            <span className="text-right text-sub">伤害 {formatWan(hero.avgDamageToChampions)}</span>
            <span className="text-right text-sub">承伤 {formatWan(hero.avgDamageTaken)}</span>
          </div>
        ))}
      </section>
    </article>
  );
}
