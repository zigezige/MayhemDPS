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

import { AwardCards } from './SummaryDashboard';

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
    <div className="rounded-xl border border-[#c8aa6e]/50 bg-[#0a1728] p-4">
      <div className="text-sm text-cyan-200">{title}</div>
      {match ? (
        <>
          <div className="my-3"><ChampionBadge championId={match.championId} champions={champions} /></div>
          <div className="text-2xl text-[#e2c78b]">{formatInteger(match[damageKey] ?? 0)}</div>
          <div className="mt-2 text-sm text-slate-300">{match.win ? '胜利' : '失败'} · {formatBeijingDate(match.startTimeMs)} · {match.kills}/{match.deaths}/{match.assists} · {formatDuration(match.durationSec)}</div>
        </>
      ) : <div className="mt-3 text-slate-400">暂无数据</div>}
    </div>
  );
}

export function SharePoster({ posterId = 'share-poster', fiveStackOnly, awards, profile, year, summary, champions }: SharePosterProps) {
  return (
    <article id={posterId} className="panel space-y-6 bg-[radial-gradient(ellipse_at_top,#17314a,#060b16_65%)] p-9" style={{ position: 'fixed', left: '-10000px', top: 0, width: 720 }}>
      <header className="border-b border-[#c8aa6e]/40 pb-5">
        <div className="text-sm tracking-[0.25em] text-cyan-300">{fiveStackOnly ? 'MAYHEM · 5-STACK YEAR IN REVIEW' : 'MAYHEM · YEAR IN REVIEW'}</div>
        <h1 className="mt-2 text-3xl text-[#e2c78b]">{year} 海克斯大乱斗年终总结{fiveStackOnly && ' · 好友五排'}</h1>
        <div className="mt-3 text-base">{profile.riotId} · {getAreaName(profile.areaId)}</div>
        <div className="muted mt-2 text-sm">覆盖 {summary.earliestMatchMs ? formatBeijingDate(summary.earliestMatchMs) : '—'} ~ {summary.latestMatchMs ? formatBeijingDate(summary.latestMatchMs) : '—'} · 有效 {summary.validMatchesCount} 场 · 已排除 {summary.excludedMatchesCount} 场</div>
      </header>

      <section className="grid grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#c8aa6e]/50 p-5">
          <div className="muted text-sm">场均对英雄总伤害</div>
          <div className="mt-2 text-3xl text-[#e2c78b]">{formatInteger(summary.avgDamageToChampions)}</div>
          <div className="text-cyan-300">{formatWan(summary.avgDamageToChampions)}</div>
        </div>
        <div className="rounded-xl border border-cyan-700/50 p-5">
          <div className="muted text-sm">场均承受总伤害</div>
          <div className="mt-2 text-3xl text-[#e2c78b]">{formatInteger(summary.avgDamageTaken)}</div>
          <div className="text-cyan-300">{formatWan(summary.avgDamageTaken)}</div>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-4 text-sm">
        <div>胜率 <strong className="text-[#e2c78b]">{formatPercent(summary.winRate)}</strong></div>
        <div>{summary.wins} 胜 / {summary.losses} 负</div>
        <div>累计对英雄伤害 {formatWan(summary.totalDamageToChampions)}</div>
        <div>累计承伤 {formatWan(summary.totalDamageTaken)}</div>
      </section>

      <section className="grid grid-cols-2 gap-4">
        <Highlight match={summary.peakDamageMatch} title="单场最高对英雄伤害" champions={champions} damageKey="damageToChampions" />
        <Highlight match={summary.peakTakenMatch} title="单场最高承受伤害" champions={champions} damageKey="damageTaken" />
      </section>

      {fiveStackOnly && awards && (awards.mvp || awards.lvp) && (
        <section>
          <h2 className="mb-3 text-lg text-[#e2c78b]">好友五排 · 最强大腿 &amp; 最坑队友</h2>
          <AwardCards awards={awards} champions={champions} />
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg text-[#e2c78b]">最常用英雄 Top 5</h2>
        <div className="space-y-2">
          {summary.topChampionsByCount.map((hero) => (
            <div key={hero.championId} className="flex items-center justify-between gap-3 rounded-lg border border-[#263b50] p-3 text-sm">
              <ChampionBadge championId={hero.championId} champions={champions} compact />
              <span>{hero.count} 场</span>
              <span>伤害 {formatWan(hero.avgDamageToChampions)}</span>
              <span>承伤 {formatWan(hero.avgDamageTaken)}</span>
            </div>
          ))}
        </div>
      </section>
    </article>
  );
}
