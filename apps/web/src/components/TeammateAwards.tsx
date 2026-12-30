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
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-sub">
        <Icon size={14} aria-hidden="true" />
        {taken ? '场均承伤' : '场均对英雄伤害'}
      </dt>
      <dd className="mt-1 text-2xl font-bold text-ink">
        {average == null ? <span className="text-sm font-normal text-sub">暂无数据</span> : formatInteger(average)}
      </dd>
      <dd className={`bar my-2 ${taken ? 'taken' : ''}`} aria-hidden="true">
        <i style={{ width: maximum && average != null ? `${average / maximum * 100}%` : 0 }} />
      </dd>
      <dd className="text-xs text-sub">
        累计 <span className="text-ink">{average == null ? '—' : formatWan(total)}</span>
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
    <div className="grid gap-2 md:grid-cols-2">
      {(['mvp', 'lvp'] as const).map((key) => {
        const award = awards[key];
        if (!award) return null;
        const best = key === 'mvp';
        const Icon = best ? Crown : TrendingDown;
        const tag = award.riotId.lastIndexOf('#');
        const game = award.highlightMatch;
        return (
          <article key={key} aria-label={best ? '最强大腿' : '最坑队友'}
            className={`flex min-w-0 flex-col rounded border-l-[6px] ${best ? 'border-win bg-win-bg' : 'border-loss bg-loss-bg'}`}>
            <header className="flex-1 p-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 className={`flex items-center gap-1.5 font-bold ${best ? 'text-win-ink' : 'text-loss-ink'}`}>
                  <Icon size={16} aria-hidden="true" />{best ? '最强大腿' : '最坑队友'}
                </h3>
                <span className="text-xs text-sub">同场 {award.games} 局，胜率 {formatPercent(award.wins / award.games)}</span>
              </div>
              <p className="mt-2 text-xl font-bold break-all text-ink">
                {tag < 0 ? award.riotId : <>
                  {award.riotId.slice(0, tag)}
                  <span className="ml-1 text-sm font-normal text-faint">{award.riotId.slice(tag)}</span>
                </>}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-6">
                <DamageStat average={award.avgDamageToChampions} total={award.totalDamageToChampions} maximum={maximum} />
                <DamageStat taken average={award.avgDamageTaken} total={award.totalDamageTaken} maximum={maximum} />
              </dl>
            </header>

            <section className="border-t border-black/25 bg-black/15 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <h4 className="font-bold">{best ? '最强一局' : '最坑一局'}
                  <span className="ml-2 text-xs font-normal text-sub">{best ? '单场伤害最高' : '单场伤害最低'}</span>
                </h4>
                {game && <span className="text-xs text-sub">{formatBeijingDate(game.startTimeMs)}　{formatDuration(game.durationSec)}</span>}
              </div>
              {game ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <ChampionBadge championId={game.championId} champions={champions} compact />
                    <span className={`tag ${game.win ? 'blue' : 'red'}`}>{game.win ? '胜' : '负'}</span>
                  </div>
                  <dl className="grid grid-cols-3 gap-4 text-right">
                    <div>
                      <dt className="text-xs text-sub">KDA</dt>
                      <dd>{game.kills}/{game.deaths}/{game.assists}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-sub">对英雄伤害</dt>
                      <dd className="font-bold">{formatInteger(game.damageToChampions!)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-sub">承伤</dt>
                      <dd className="font-bold">{game.damageTaken == null ? '—' : formatInteger(game.damageTaken)}</dd>
                    </div>
                  </dl>
                </div>
              ) : <p className="mt-2 text-sub">缺少单场伤害数据</p>}
            </section>
          </article>
        );
      })}
    </div>
  );
}
