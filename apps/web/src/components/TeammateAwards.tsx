import { Crown, Shield, Swords, TrendingDown } from 'lucide-react';
import {
  formatBeijingDate,
  formatDuration,
  formatInteger,
  formatPercent,
  formatWan,
  type FiveStackAwards,
} from '@mayhemdps/shared';
import type { ChampionInfo } from '../services/champions';
import { ChampionBadge } from './ChampionBadge';

interface TeammateAwardsProps {
  awards: FiveStackAwards;
  champions: Record<number, ChampionInfo>;
}

function DamageStat({ taken = false, average, total, maximum }: {
  taken?: boolean;
  average: number | null;
  total: number;
  maximum: number;
}) {
  const Icon = taken ? Shield : Swords;
  const color = taken ? 'text-sky-300' : 'text-[#e2c78b]';
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-slate-300 @sm:text-sm">
        <Icon size={15} aria-hidden="true" className={color} />
        {taken ? '场均承伤' : '场均对英雄伤害'}
      </dt>
      <dd className="mt-1 text-2xl font-semibold text-slate-100 @sm:text-[28px]">
        {average == null ? <span className="text-sm text-slate-400">暂无数据</span> : formatInteger(average)}
      </dd>
      <dd className="my-2 h-1.5 overflow-hidden rounded-full bg-[#23354b]" aria-hidden="true">
        <div className={`h-full rounded-full bg-current ${color}`}
          style={{ width: maximum && average != null ? `${average / maximum * 100}%` : 0 }} />
      </dd>
      <dd className="flex flex-wrap items-baseline gap-x-2 text-xs text-slate-400">
        <span>累计 <span className="text-sm text-slate-200">{average == null ? '—' : formatWan(total)}</span></span>
        {total >= 10000 && <span>（{formatInteger(total)}）</span>}
      </dd>
    </div>
  );
}

export function TeammateAwards({ awards, champions }: TeammateAwardsProps) {
  // 两张卡的四个场均值共用同一刻度。
  const maximum = Math.max(
    awards.mvp?.avgDamageToChampions ?? 0, awards.mvp?.avgDamageTaken ?? 0,
    awards.lvp?.avgDamageToChampions ?? 0, awards.lvp?.avgDamageTaken ?? 0,
  );
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(['mvp', 'lvp'] as const).map((key) => {
        const award = awards[key];
        if (!award) return null;
        const best = key === 'mvp';
        const Icon = best ? Crown : TrendingDown;
        const accent = best ? 'text-teal-300' : 'text-rose-300';
        const tag = award.riotId.lastIndexOf('#');
        const game = award.highlightMatch;
        return (
          <article key={key} aria-label={best ? '最强大腿' : '最坑队友'}
            className={`@container flex min-w-0 flex-col rounded-xl border bg-[#0b1728] text-sm ${best ? 'border-[#265050]' : 'border-[#493342]'}`}>
            <header className="flex-1 p-4 @lg:p-5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 className={`flex items-center gap-2 font-semibold ${accent}`}>
                  <Icon size={17} aria-hidden="true" />{best ? '最强大腿' : '最坑队友'}
                </h3>
                <span className="text-slate-400">同场 {award.games} 局 · 胜率 {formatPercent(award.wins / award.games)}</span>
              </div>
              <p className="mt-2 break-all text-xl font-semibold text-slate-100 @lg:text-2xl">
                {tag < 0 ? award.riotId : <>
                  {award.riotId.slice(0, tag)}
                  <span className="ml-1.5 text-sm font-normal text-slate-400">{award.riotId.slice(tag)}</span>
                </>}
              </p>
              <dl className="mt-5 grid grid-cols-2 gap-x-4 @sm:gap-x-8">
                <DamageStat average={award.avgDamageToChampions} total={award.totalDamageToChampions} maximum={maximum} />
                <DamageStat taken average={award.avgDamageTaken} total={award.totalDamageTaken} maximum={maximum} />
              </dl>
            </header>

            <section className="rounded-b-xl border-t border-[#23354b] bg-[#101f32] p-4 @lg:px-5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <h4 className="font-medium">{best ? '最强一局' : '最坑一局'}
                  <span className="ml-2 text-xs text-slate-400">{best ? '单场伤害最高' : '单场伤害最低'}</span>
                </h4>
                {game && <span className="text-xs text-slate-400">{formatBeijingDate(game.startTimeMs)} · {formatDuration(game.durationSec)}</span>}
              </div>
              {game ? (
                <div className="mt-3 grid items-center gap-y-3 @lg:grid-cols-[minmax(0,1fr)_58%]">
                  <div className="flex min-w-0 items-center gap-2">
                    <ChampionBadge championId={game.championId} champions={champions} />
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${game.win ? 'bg-teal-950 text-teal-200' : 'bg-rose-950 text-rose-200'}`}>
                      {game.win ? '胜' : '负'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-3 gap-1 @lg:text-right">
                    <div>
                      <dt className="text-xs text-slate-400">KDA</dt>
                      <dd className="mt-1">{game.kills}/{game.deaths}/{game.assists}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-400">对英雄伤害</dt>
                      <dd className="mt-1 font-semibold text-[#e2c78b]">{formatInteger(game.damageToChampions!)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-400">承伤</dt>
                      <dd className="mt-1 font-semibold text-sky-300">{game.damageTaken == null ? '—' : formatInteger(game.damageTaken)}</dd>
                    </div>
                  </dl>
                </div>
              ) : <p className="muted mt-3">缺少单场伤害数据</p>}
            </section>
          </article>
        );
      })}
    </div>
  );
}
