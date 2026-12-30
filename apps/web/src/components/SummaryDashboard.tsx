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
import { winRateClass } from './kda';
import { TeammateAwards } from './TeammateAwards';

interface SummaryDashboardProps {
  fiveStackOnly: boolean;
  awards: FiveStackAwards | null;
  summary: YearlySummary;
  year: number;
  checkpoint?: SyncCheckpoint;
  champions: Record<number, ChampionInfo>;
}

/** 胜蓝负红的胜率环。 */
export function WinRateRing({ wins, losses, size = 88 }: { wins: number; losses: number; size?: number }) {
  const total = wins + losses;
  const stroke = Math.round(size * 0.14);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const winLength = total ? (wins / total) * circumference : 0;
  return (
    <div className="ring-chart" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke}
          stroke={total ? 'var(--color-loss)' : 'var(--color-line)'} />
        {total > 0 && (
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke}
            stroke="var(--color-win)" strokeDasharray={`${winLength} ${circumference}`} />
        )}
      </svg>
      <strong>{total ? formatPercent(wins / total) : '—'}</strong>
    </div>
  );
}

function Peak({ match, label, damageKey, champions }: {
  match: MayhemMatch | null;
  label: string;
  damageKey: 'damageToChampions' | 'damageTaken';
  champions: Record<number, ChampionInfo>;
}) {
  return (
    <article className="peak">
      <div className="stat-label">{label}</div>
      {match ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <ChampionBadge championId={match.championId} champions={champions} compact />
            <span className={`tag ${match.win ? 'blue' : 'red'}`}>{match.win ? '胜利' : '失败'}</span>
          </div>
          <strong className="stat-value">{formatInteger(match[damageKey] ?? 0)}</strong>
          <div className="flex flex-wrap gap-x-3 text-xs text-sub">
            <span>{formatBeijingDate(match.startTimeMs)}</span>
            <span>{match.kills} / {match.deaths} / {match.assists}</span>
            <span>{formatDuration(match.durationSec)}</span>
          </div>
        </>
      ) : <div className="py-4 text-faint">暂无数据</div>}
    </article>
  );
}

/** 海报里用的紧凑版五排奖项卡。 */
export function AwardCards({ awards, champions }: {
  awards: FiveStackAwards;
  champions: Record<number, ChampionInfo>;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {(['mvp', 'lvp'] as const).map((key) => {
        const award = awards[key];
        if (!award) return null;
        const best = key === 'mvp';
        const game = award.highlightMatch;
        return (
          <article key={key} className={`min-w-0 space-y-2 rounded border-l-4 p-3 text-xs ${best ? 'border-win bg-win-bg' : 'border-loss bg-loss-bg'}`}>
            <div className="flex items-center justify-between">
              <h3 className={`text-sm font-bold ${best ? 'text-win-ink' : 'text-loss-ink'}`}>{best ? '最强大腿' : '最坑队友'}</h3>
              <span className="text-sub">同场 {award.games} 局</span>
            </div>
            <div className="text-sm font-bold break-all text-ink">{award.riotId}</div>
            <div className="grid grid-cols-2 gap-2 text-sub">
              <div>累计总伤害<div className="text-ink">{formatInteger(award.totalDamageToChampions)}</div></div>
              <div>累计总承伤<div className="text-ink">{formatInteger(award.totalDamageTaken)}</div></div>
            </div>
            <div className="border-t border-black/20 pt-2 text-sub">
              {best ? '最强一局（单场伤害最高）' : '最坑一局（单场伤害最低）'}
            </div>
            {game ? <>
              <div className="flex items-center justify-between gap-2">
                <ChampionBadge championId={game.championId} champions={champions} compact />
                <span className={`tag ${game.win ? 'blue' : 'red'}`}>{game.win ? '胜' : '负'}</span>
              </div>
              <div className="text-sub">{formatBeijingDate(game.startTimeMs)}　{formatDuration(game.durationSec)}　{game.kills}/{game.deaths}/{game.assists}</div>
              <div>伤害 {formatInteger(game.damageToChampions!)}　承伤 {game.damageTaken === null ? '—' : formatInteger(game.damageTaken)}</div>
            </> : <p className="text-sub">缺少单场伤害数据</p>}
          </article>
        );
      })}
    </div>
  );
}

/** 左栏英雄榜：OP.GG 英雄战绩列表的写法。 */
export function ChampionRanking({ summary, champions }: {
  summary: YearlySummary;
  champions: Record<number, ChampionInfo>;
}) {
  const [ranking, setRanking] = useState<'count' | 'damage'>('count');
  const top = ranking === 'count' ? summary.topChampionsByCount : summary.topChampionsByAvgDamage;
  return (
    <section className="panel" aria-labelledby="champion-ranking">
      <div className="box-head">
        <h2 id="champion-ranking">英雄 Top 5</h2>
        <div className="seg" role="group" aria-label="排行口径">
          <button aria-pressed={ranking === 'count'} onClick={() => setRanking('count')}>场次</button>
          <button aria-pressed={ranking === 'damage'} onClick={() => setRanking('damage')}>场均输出</button>
        </div>
      </div>
      <ol>
        {top.map((hero) => (
          <li key={hero.championId} className="champ-row">
            <ChampionBadge championId={hero.championId} champions={champions} compact iconOnly />
            <div className="min-w-0">
              <div className="truncate font-bold">{champions[hero.championId]?.name ?? `英雄 ${hero.championId}`}</div>
              <div className="text-xs text-sub">场均伤害 {formatInteger(hero.avgDamageToChampions)}　承伤 {formatInteger(hero.avgDamageTaken)}</div>
            </div>
            <div>
              <div className={winRateClass(hero.winRate)}>{formatPercent(hero.winRate)}</div>
              <div className="text-xs text-sub">{hero.count} 场</div>
            </div>
          </li>
        ))}
      </ol>
      {top.length === 0 && <p className="box-body text-sub">暂无可统计英雄。</p>}
    </section>
  );
}

export function SummaryDashboard({ fiveStackOnly, awards, summary, year, checkpoint, champions }: SummaryDashboardProps) {
  const range = `${summary.earliestMatchMs ? formatBeijingDate(summary.earliestMatchMs) : '—'} 至 ${summary.latestMatchMs ? formatBeijingDate(summary.latestMatchMs) : '—'}`;
  const played = summary.wins + summary.losses;

  return (
    <>
      <section className="panel" aria-labelledby="year-summary">
        <div className="box-head">
          <h2 id="year-summary">{year} 年度概览</h2>
          {fiveStackOnly && <span className="tag gold">好友五排视角</span>}
          <span className="text-xs text-sub">{range}</span>
        </div>
        {checkpoint?.reachedHistoryLimit && !checkpoint.reachedYearStart && (
          <p className="notice mx-3 mt-3 text-xs">已触及历史深度上限，后续同步可继续累积。</p>
        )}
        <div className="summary-grid">
          <div className="ring">
            <span>{played} 场 <span className="text-win-ink">{summary.wins} 胜</span> <span className="text-loss-ink">{summary.losses} 负</span></span>
            <WinRateRing wins={summary.wins} losses={summary.losses} />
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
          <dl className="count-list">
            <dt>已同步</dt><dd>{summary.totalMatchesInYear} 场</dd>
            <dt>计入统计</dt><dd>{summary.validMatchesCount} 场</dd>
            <dt>已排除</dt><dd>{summary.excludedMatchesCount} 场</dd>
            <dt>缺失详情</dt><dd>{summary.missingDetailCount} 场</dd>
          </dl>
        </div>
      </section>

      {fiveStackOnly && !summary.validMatchesCount && (
        <p className="panel box-body text-sub">暂无有效五排。请添加至少 4 位同队好友，并勾选对局。</p>
      )}
      {fiveStackOnly && awards && (awards.mvp || awards.lvp) && <TeammateAwards awards={awards} champions={champions} />}

      <section className="panel" aria-labelledby="peak-records">
        <div className="box-head"><h2 id="peak-records">单场纪录</h2></div>
        <div className="peak-grid">
          <Peak match={summary.peakDamageMatch} label="最高对英雄伤害" damageKey="damageToChampions" champions={champions} />
          <Peak match={summary.peakTakenMatch} label="最高承受伤害" damageKey="damageTaken" champions={champions} />
        </div>
      </section>
    </>
  );
}
