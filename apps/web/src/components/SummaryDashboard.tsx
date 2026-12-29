import { useState } from 'react';
import {
  formatBeijingDate,
  formatDuration,
  formatInteger,
  formatPercent,
  formatWan,
  type FiveStackAwards,
  type MayhemMatch,
  type SyncCheckpoint,
  type YearlySummary,
} from '@mayhemdps/shared';
import type { ChampionInfo } from '../services/champions';
import { ChampionBadge } from './ChampionBadge';

interface SummaryDashboardProps {
  fiveStackOnly: boolean;
  awards: FiveStackAwards | null;
  summary: YearlySummary;
  year: number;
  checkpoint?: SyncCheckpoint;
  champions: Record<number, ChampionInfo>;
}

function PeakCard({ match, label, damageKey, champions }: {
  match: MayhemMatch | null;
  label: string;
  damageKey: 'damageToChampions' | 'damageTaken';
  champions: Record<number, ChampionInfo>;
}) {
  return (
    <article className="panel min-w-[250px] flex-1 p-5">
      <div className="muted">{label}</div>
      {match ? (
        <>
          <div className="my-3 flex items-center justify-between gap-3">
            <ChampionBadge championId={match.championId} champions={champions} />
            <span className={`rounded-full px-2 py-1 text-sm ${match.win ? 'bg-teal-900/50 text-teal-200' : 'bg-rose-950/50 text-rose-200'}`}>
              {match.win ? '胜利' : '失败'}
            </span>
          </div>
          <strong className="text-3xl text-[#e2c78b]">{formatInteger(match[damageKey] ?? 0)}</strong>
          <div className="muted mt-2 text-sm">{formatBeijingDate(match.startTimeMs)} · {match.kills}/{match.deaths}/{match.assists} · {formatDuration(match.durationSec)}</div>
        </>
      ) : <div className="mt-4 text-2xl text-slate-500">暂无数据</div>}
    </article>
  );
}

export function AwardCards({ awards, champions, compact = false }: {
  awards: FiveStackAwards;
  champions: Record<number, ChampionInfo>;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'grid grid-cols-2 gap-4' : 'grid gap-4 md:grid-cols-2'}>
      {(['mvp', 'lvp'] as const).map((key) => {
        const award = awards[key];
        if (!award) return null;
        const best = key === 'mvp';
        const game = award.highlightMatch;
        return (
          <article key={key} className="panel min-w-0 space-y-2 p-4 text-sm">
            <div className="flex items-center justify-between">
              <h3 className={best ? 'text-teal-200' : 'text-rose-200'}>{best ? '最强大腿' : '最坑队友'}</h3>
              <span>同场 {award.games} 局</span>
            </div>
            <div className="text-base break-all text-[#e2c78b]">{award.riotId}</div>
            <div className="grid grid-cols-2 gap-2">
              <div>累计总伤害<div className="text-[#e2c78b]">{formatInteger(award.totalDamageToChampions)}</div></div>
              <div>累计总承伤<div className="text-[#e2c78b]">{formatInteger(award.totalDamageTaken)}</div></div>
            </div>
            {!compact && <div>场均伤害 + 承伤 {formatInteger(award.avgCombinedContribution)}</div>}
            <div className="border-t border-[#254058] pt-3 text-cyan-200">
              {best ? '最强一局（单场伤害最高）' : '最坑一局（单场伤害最低）'}
            </div>
            {game ? <>
              <div className="flex items-center justify-between gap-2">
                <ChampionBadge championId={game.championId} champions={champions} compact={compact} />
                <span className={game.win ? 'rounded bg-teal-900/50 px-2 text-teal-200' : 'rounded bg-rose-950/50 px-2 text-rose-200'}>{game.win ? '胜' : '负'}</span>
              </div>
              <div>{formatBeijingDate(game.startTimeMs)} · {formatDuration(game.durationSec)} · {game.kills}/{game.deaths}/{game.assists}</div>
              <div>伤害 {formatInteger(game.damageToChampions!)} · 承伤 {game.damageTaken === null ? '—' : formatInteger(game.damageTaken)}</div>
            </> : <p className="muted">缺少单场伤害数据</p>}
          </article>
        );
      })}
    </div>
  );
}

export function SummaryDashboard({ fiveStackOnly, awards, summary, year, checkpoint, champions }: SummaryDashboardProps) {
  const [ranking, setRanking] = useState<'count' | 'damage'>('count');
  const top = ranking === 'count' ? summary.topChampionsByCount : summary.topChampionsByAvgDamage;

  return (
    <section className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-x-5 gap-y-2 p-3 text-sm">
        {fiveStackOnly && <span className="rounded-full bg-teal-900/50 px-3 py-1 text-teal-200">好友五排视角</span>}
        <span>覆盖范围 {summary.earliestMatchMs ? formatBeijingDate(summary.earliestMatchMs) : '—'} ~ {summary.latestMatchMs ? formatBeijingDate(summary.latestMatchMs) : '—'}</span>
        <span>已同步 {summary.totalMatchesInYear} 场</span>
        <span>有效 {summary.validMatchesCount} 场</span>
        <span>已排除 {summary.excludedMatchesCount} 场</span>
        {checkpoint?.reachedHistoryLimit && !checkpoint.reachedYearStart && (
          <span className="rounded bg-amber-950/60 px-2 py-1 text-amber-200">已触及历史深度上限，后续同步可继续累积</span>
        )}
      </div>

      {fiveStackOnly && !summary.validMatchesCount && (
        <p className="panel p-5 text-sm">暂无有效五排。请添加至少 4 位同队好友，并勾选对局。</p>
      )}
      {fiveStackOnly && awards && (awards.mvp || awards.lvp) && <AwardCards awards={awards} champions={champions} />}

      <div className="grid gap-4 md:grid-cols-2">
        {[
          ['场均对英雄总伤害', summary.avgDamageToChampions],
          ['场均承受总伤害', summary.avgDamageTaken],
        ].map(([label, value]) => (
          <article key={String(label)} className="panel bg-gradient-to-br from-[#10243b] to-[#08111e] p-6">
            <div className="muted">{label}</div>
            <div className="mt-2 text-4xl font-semibold text-[#e2c78b]">{formatInteger(Number(value))}</div>
            <div className="mt-1 text-sm text-cyan-300">{formatWan(Number(value))}</div>
          </article>
        ))}
      </div>

      <div className="panel flex flex-wrap gap-x-6 gap-y-2 p-4 text-sm">
        <span>有效场次 {summary.validMatchesCount}（已排除 {summary.excludedMatchesCount} 场）</span>
        <span>胜率 {formatPercent(summary.winRate)}（{summary.wins} 胜 / {summary.losses} 负）</span>
        <span>累计对英雄伤害 {formatWan(summary.totalDamageToChampions)}</span>
        <span>累计承伤 {formatWan(summary.totalDamageTaken)}</span>
      </div>

      <div className="flex flex-wrap gap-4">
        <PeakCard match={summary.peakDamageMatch} label="单场最高对英雄伤害" damageKey="damageToChampions" champions={champions} />
        <PeakCard match={summary.peakTakenMatch} label="单场最高承受伤害" damageKey="damageTaken" champions={champions} />
      </div>

      <section className="panel p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg text-[#e2c78b]">Top 5 英雄榜</h2>
          <div className="flex gap-2">
            <button className={ranking === 'count' ? 'primary' : 'secondary'} onClick={() => setRanking('count')}>最常用 Top 5</button>
            <button className={ranking === 'damage' ? 'primary' : 'secondary'} onClick={() => setRanking('damage')}>场均输出最高 Top 5</button>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {top.map((hero) => (
            <article key={hero.championId} className="rounded-lg border border-[#23384c] p-3">
              <ChampionBadge championId={hero.championId} champions={champions} />
              <div className="mt-2 text-sm">{hero.count} 场 · 胜率 {formatPercent(hero.winRate)}</div>
              <div className="muted mt-1 text-sm">场均伤害 {formatInteger(hero.avgDamageToChampions)}（{formatWan(hero.avgDamageToChampions)}）</div>
              <div className="muted text-sm">场均承伤 {formatInteger(hero.avgDamageTaken)}（{formatWan(hero.avgDamageTaken)}）</div>
            </article>
          ))}
          {top.length === 0 && <p className="muted">暂无可统计英雄。</p>}
        </div>
        <p className="muted mt-3 text-sm">统计年份 {year} · 缺失详情 {summary.missingDetailCount} 场</p>
      </section>
    </section>
  );
}
