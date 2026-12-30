import type { MatchTeammate, MayhemMatch, PlayerProfile } from './types';

type Self = Pick<PlayerProfile, 'riotId' | 'openid'>;

export function formatCleanRiotId(input: string): string {
  const i = input.lastIndexOf('#');
  return i < 0 ? input.trim() : `${input.slice(0, i).trim()}#${input.slice(i + 1).trim()}`;
}

export function normalizeRiotId(input: string): string {
  return formatCleanRiotId(input).toLowerCase();
}

export function isValidRiotId(input: string): boolean {
  const id = formatCleanRiotId(input);
  return id.lastIndexOf('#') > 0 && !id.endsWith('#');
}

export function parseFriendIdsInput(rawText: string, selfRiotId = '') {
  const valid = new Map<string, string>();
  const invalid: string[] = [];
  const ignoredSelf: string[] = [];
  for (const id of rawText.split(/[\r\n,，;；]+/).map(formatCleanRiotId)) {
    if (!id) continue;
    const key = normalizeRiotId(id);
    if (!isValidRiotId(id)) invalid.push(id);
    else if (key === normalizeRiotId(selfRiotId)) ignoredSelf.push(id);
    else if (!valid.has(key)) valid.set(key, id);
  }
  return { valid: [...valid.values()], invalid, ignoredSelf };
}

export interface MatchSquadEvaluation {
  hasTeammateData: boolean;
  isFiveStack: boolean;
  allTeammates: MatchTeammate[];
  matchedTeammates: MatchTeammate[];
  matchedKeys: Set<string>;
}

export interface FrequentTeammate {
  puuid: string;
  latestRiotId: string;
  allRiotIds: string[];
  coPlayCount: number;
}

export type TeammateHighlightMatch = MatchTeammate &
  Pick<MayhemMatch, 'gameId' | 'win' | 'startTimeMs' | 'durationSec'>;

export interface FiveStackTeammateAward {
  puuid: string;
  riotId: string;
  games: number;
  wins: number;
  totalDamageToChampions: number;
  totalDamageTaken: number;
  avgDamageToChampions: number | null;
  avgDamageTaken: number | null;
  avgCombinedContribution: number;
  bestMatch: TeammateHighlightMatch | null;
  worstMatch: TeammateHighlightMatch | null;
  highlightMatch: TeammateHighlightMatch | null;
}

export interface FiveStackAwards {
  mvp: FiveStackTeammateAward | null;
  lvp: FiveStackTeammateAward | null;
}

function teammateKey(tm: MatchTeammate) {
  return tm.puuid?.toLowerCase() || normalizeRiotId(tm.riotId);
}

function isSelf(tm: MatchTeammate, self: Self) {
  return (tm.puuid && tm.puuid.toLowerCase() === self.openid.toLowerCase())
    || normalizeRiotId(tm.riotId) === normalizeRiotId(self.riotId);
}

function teammates(match: MayhemMatch, self: Self) {
  const distinct = new Map<string, MatchTeammate>();
  if (Array.isArray(match.teammates)) {
    for (const tm of match.teammates) {
      const key = teammateKey(tm);
      if (key && !isSelf(tm, self)) distinct.set(key, tm);
    }
  }
  return [...distinct.values()];
}

function chronological(matches: MayhemMatch[]) {
  return [...matches].sort((a, b) => a.startTimeMs - b.startTimeMs);
}

export function buildFriendMatcher(allProfileMatches: MayhemMatch[], friendIds: string[], selfProfile: Self) {
  const puuidToLatestRiotId = new Map<string, string>();
  const normalizedRiotIdToPuuids = new Map<string, Set<string>>();
  const aliases = new Map<string, Set<string>>();
  for (const match of chronological(allProfileMatches)) {
    for (const tm of teammates(match, selfProfile)) {
      if (!tm.puuid) continue;
      const key = teammateKey(tm);
      const id = normalizeRiotId(tm.riotId);
      puuidToLatestRiotId.set(key, tm.riotId);
      if (!normalizedRiotIdToPuuids.has(id)) normalizedRiotIdToPuuids.set(id, new Set());
      normalizedRiotIdToPuuids.get(id)!.add(key);
      if (!aliases.has(key)) aliases.set(key, new Set());
      aliases.get(key)!.add(tm.riotId);
    }
  }
  const ids = parseFriendIdsInput(friendIds.join('\n'), selfProfile.riotId).valid;
  const normalizedFriendIds = new Set(ids.map(normalizeRiotId));
  const matchedPuuids = new Set<string>();
  const linkedAliasesByFriendId = new Map<string, string[]>();
  for (const id of normalizedFriendIds) {
    const linked = new Set<string>();
    for (const key of normalizedRiotIdToPuuids.get(id) ?? []) {
      matchedPuuids.add(key);
      aliases.get(key)?.forEach((alias) => linked.add(alias));
    }
    if (linked.size) linkedAliasesByFriendId.set(id, [...linked]);
  }

  function isFriendTeammate(tm: MatchTeammate): boolean {
    return !isSelf(tm, selfProfile) && (Boolean(tm.puuid && matchedPuuids.has(tm.puuid.toLowerCase()))
      || normalizedFriendIds.has(normalizeRiotId(tm.riotId)));
  }

  function evaluateMatch(match: MayhemMatch): MatchSquadEvaluation {
    const allTeammates = teammates(match, selfProfile);
    const matchedTeammates = allTeammates.filter(isFriendTeammate);
    const matchedKeys = new Set(matchedTeammates.map(teammateKey));
    return { hasTeammateData: Array.isArray(match.teammates), isFiveStack: matchedKeys.size >= 4,
      allTeammates, matchedTeammates, matchedKeys };
  }

  return { evaluateMatch, isFriendTeammate, linkedAliasesByFriendId, matchedPuuids,
    normalizedFriendIds, puuidToLatestRiotId, normalizedRiotIdToPuuids };
}

export function collectFrequentTeammates(allProfileMatches: MayhemMatch[], selfProfile: Self): FrequentTeammate[] {
  const groups = new Map<string, { puuid: string; latestRiotId: string; names: Set<string>; games: Set<string> }>();
  for (const match of chronological(allProfileMatches)) {
    for (const tm of teammates(match, selfProfile)) {
      const key = teammateKey(tm);
      const group = groups.get(key) ?? { puuid: tm.puuid, latestRiotId: tm.riotId,
        names: new Set<string>(), games: new Set<string>() };
      group.names.add(tm.riotId);
      group.latestRiotId = tm.riotId;
      group.games.add(match.gameId);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ puuid, latestRiotId, names, games }) => ({
    puuid, latestRiotId, allRiotIds: [...names], coPlayCount: games.size,
  })).sort((a, b) => b.coPlayCount - a.coPlayCount || a.latestRiotId.localeCompare(b.latestRiotId));
}

// 调用方已按全档案曾用名筛出五排好友，避免在单年数据中丢失改名关联。
export function computeFiveStackAwards(
  validFiveStackMatches: MayhemMatch[],
  selfProfile: Self,
  latestRiotIdByPuuid?: Map<string, string>,
): FiveStackAwards {
  const groups = new Map<string, TeammateHighlightMatch[]>();
  for (const match of chronological(validFiveStackMatches)) {
    if (match.excluded) continue;
    const { gameId, win, startTimeMs, durationSec } = match;
    for (const tm of teammates(match, selfProfile)) {
      const key = teammateKey(tm);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push({ ...tm, gameId, win, startTimeMs, durationSec });
    }
  }
  if (groups.size < 2) return { mvp: null, lvp: null };

  const ranking = [...groups.entries()].map(([key, games]) => {
    const latest = games[games.length - 1];
    const dealt = games.filter((g) => g.damageToChampions !== null);
    const taken = games.filter((g) => g.damageTaken !== null);
    const combined = games.filter((g) => g.damageToChampions !== null || g.damageTaken !== null);
    const totalDamageToChampions = dealt.reduce((sum, g) => sum + (g.damageToChampions ?? 0), 0);
    const totalDamageTaken = taken.reduce((sum, g) => sum + (g.damageTaken ?? 0), 0);
    function highlight(direction: number) {
      return dealt.reduce<TeammateHighlightMatch | null>((pick, game) => {
        if (!pick) return game;
        const diff = (game.damageToChampions! - pick.damageToChampions!)
          || ((game.damageTaken ?? 0) - (pick.damageTaken ?? 0));
        return direction * diff >= 0 ? game : pick;
      }, null);
    }
    return {
      puuid: key, riotId: latestRiotIdByPuuid?.get(key) ?? latest.riotId, games: games.length, wins: games.filter((g) => g.win).length,
      totalDamageToChampions, totalDamageTaken,
      avgDamageToChampions: dealt.length ? totalDamageToChampions / dealt.length : null,
      avgDamageTaken: taken.length ? totalDamageTaken / taken.length : null,
      avgCombinedContribution: (totalDamageToChampions + totalDamageTaken) / (combined.length || 1),
      bestMatch: highlight(1), worstMatch: highlight(-1),
    };
  }).sort((a, b) => b.avgCombinedContribution - a.avgCombinedContribution
    || (b.avgDamageToChampions ?? 0) - (a.avgDamageToChampions ?? 0) || b.games - a.games || a.puuid.localeCompare(b.puuid));
  const first = ranking[0];
  const last = ranking[ranking.length - 1];
  return { mvp: { ...first, highlightMatch: first.bestMatch }, lvp: { ...last, highlightMatch: last.worstMatch } };
}
