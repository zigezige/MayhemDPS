import type { MayhemMatch } from './types';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export function getBeijingYear(timestampMs: number): number {
  return new Date(timestampMs + BEIJING_OFFSET_MS).getUTCFullYear();
}

export function getBeijingYearRange(year: number): [number, number] {
  return [
    Date.UTC(year, 0, 1) - BEIJING_OFFSET_MS,
    Date.UTC(year + 1, 0, 1) - BEIJING_OFFSET_MS - 1,
  ];
}

export function formatBeijingDateTime(timestampMs: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestampMs);
}

export function formatBeijingDate(timestampMs: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(timestampMs);
}

export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}分${remainingSeconds}秒`;
}

export function formatInteger(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatWan(value: number): string {
  return value >= 10000 ? `${(value / 10000).toFixed(2)}万` : formatInteger(value);
}

export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export interface ChampionSummary {
  championId: number;
  count: number;
  winRate: number;
  avgDamageToChampions: number;
  avgDamageTaken: number;
}

export interface YearlySummary {
  totalMatchesInYear: number;
  validMatchesCount: number;
  excludedMatchesCount: number;
  missingDetailCount: number;
  wins: number;
  losses: number;
  winRate: number;
  avgDamageToChampions: number;
  avgDamageTaken: number;
  totalDamageToChampions: number;
  totalDamageTaken: number;
  peakDamageMatch: MayhemMatch | null;
  peakTakenMatch: MayhemMatch | null;
  topChampionsByCount: ChampionSummary[];
  topChampionsByAvgDamage: ChampionSummary[];
  earliestMatchMs: number | null;
  latestMatchMs: number | null;
  shortMatchesCount: number;
}

function sumDamage(matches: MayhemMatch[], key: 'damageToChampions' | 'damageTaken'): number {
  return matches.reduce((total, match) => total + (match[key] ?? 0), 0);
}

function averageDamage(matches: MayhemMatch[], key: 'damageToChampions' | 'damageTaken'): number {
  const withValue = matches.filter((match) => match[key] !== null);
  return withValue.length ? sumDamage(withValue, key) / withValue.length : 0;
}

function buildChampionSummaries(matches: MayhemMatch[]): ChampionSummary[] {
  const groups = new Map<number, MayhemMatch[]>();
  for (const match of matches) {
    const group = groups.get(match.championId) ?? [];
    group.push(match);
    groups.set(match.championId, group);
  }

  return [...groups].map(([championId, group]) => ({
    championId,
    count: group.length,
    winRate: group.filter((match) => match.win).length / group.length,
    avgDamageToChampions: averageDamage(group, 'damageToChampions'),
    avgDamageTaken: averageDamage(group, 'damageTaken'),
  }));
}

export function computeYearlySummary(matches: MayhemMatch[], year: number): YearlySummary {
  const yearMatches = matches.filter((match) => getBeijingYear(match.startTimeMs) === year);
  const validMatches = yearMatches.filter((match) => !match.excluded);
  const damagingMatches = validMatches.filter((match) => match.damageToChampions !== null);
  const damagedMatches = validMatches.filter((match) => match.damageTaken !== null);
  const wins = validMatches.filter((match) => match.win).length;
  const championSummaries = buildChampionSummaries(validMatches);
  const byTime = [...yearMatches].sort((left, right) => left.startTimeMs - right.startTimeMs);

  return {
    totalMatchesInYear: yearMatches.length,
    validMatchesCount: validMatches.length,
    excludedMatchesCount: yearMatches.length - validMatches.length,
    missingDetailCount: validMatches.filter((match) => !match.detailLoaded).length,
    wins,
    losses: validMatches.length - wins,
    winRate: validMatches.length ? wins / validMatches.length : 0,
    avgDamageToChampions: averageDamage(validMatches, 'damageToChampions'),
    avgDamageTaken: averageDamage(validMatches, 'damageTaken'),
    totalDamageToChampions: sumDamage(damagingMatches, 'damageToChampions'),
    totalDamageTaken: sumDamage(damagedMatches, 'damageTaken'),
    peakDamageMatch: damagingMatches.reduce<MayhemMatch | null>((peak, match) =>
      !peak || (match.damageToChampions ?? 0) > (peak.damageToChampions ?? 0) ? match : peak, null),
    peakTakenMatch: damagedMatches.reduce<MayhemMatch | null>((peak, match) =>
      !peak || (match.damageTaken ?? 0) > (peak.damageTaken ?? 0) ? match : peak, null),
    topChampionsByCount: [...championSummaries].sort((left, right) => right.count - left.count).slice(0, 5),
    topChampionsByAvgDamage: championSummaries
      .filter((champion) => champion.avgDamageToChampions > 0)
      .sort((left, right) => right.avgDamageToChampions - left.avgDamageToChampions)
      .slice(0, 5),
    earliestMatchMs: byTime[0]?.startTimeMs ?? null,
    latestMatchMs: byTime.at(-1)?.startTimeMs ?? null,
    shortMatchesCount: yearMatches.filter((match) => match.durationSec < 300).length,
  };
}
