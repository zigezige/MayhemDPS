import type { MayhemMatch } from './types';

export interface TencentSgpServer {
  url: string;
  areaId: number;
  name: string;
}

export const TENCENT_SGP_SERVERS: Record<string, TencentSgpServer> = {
  TENCENT_HN1: {
    url: 'https://hn1-k8s-sgp.lol.qq.com:21019',
    areaId: 1,
    name: '艾欧尼亚',
  },
  TENCENT_HN10: {
    url: 'https://hn10-k8s-sgp.lol.qq.com:21019',
    areaId: 14,
    name: '黑色玫瑰',
  },
  TENCENT_NJ100: {
    url: 'https://nj100-sgp.lol.qq.com:21019',
    areaId: 101,
    name: '联盟一区',
  },
  TENCENT_GZ100: {
    url: 'https://gz100-sgp.lol.qq.com:21019',
    areaId: 102,
    name: '联盟二区',
  },
  TENCENT_CQ100: {
    url: 'https://cq100-sgp.lol.qq.com:21019',
    areaId: 103,
    name: '联盟三区',
  },
  TENCENT_TJ100: {
    url: 'https://tj100-sgp.lol.qq.com:21019',
    areaId: 104,
    name: '联盟四区',
  },
  TENCENT_TJ101: {
    url: 'https://tj101-sgp.lol.qq.com:21019',
    areaId: 105,
    name: '联盟五区',
  },
  TENCENT_BGP2: {
    url: 'https://bgp2-k8s-sgp.lol.qq.com:21019',
    areaId: 31,
    name: '峡谷之巅',
  },
};

function normalizeServerCandidate(candidate: string): string | null {
  const normalized = candidate.trim().toUpperCase().replace(/^TENCENT_/, '');
  const known = Object.keys(TENCENT_SGP_SERVERS).find((serverId) =>
    serverId.slice('TENCENT_'.length) === normalized,
  );
  return known ?? null;
}

export function resolveTencentSgpServerId(issuer?: string, platformId?: string): string {
  for (const candidate of [platformId, issuer]) {
    if (!candidate) continue;
    const normalized = normalizeServerCandidate(candidate);
    if (normalized) return normalized;
  }

  if (issuer) {
    let hostname = issuer;
    try {
      hostname = new URL(issuer).hostname;
    } catch {
      hostname = issuer.split('/')[0].split(':')[0];
    }
    const orderedServerIds = Object.keys(TENCENT_SGP_SERVERS)
      .sort((left, right) => right.length - left.length);
    for (const serverId of orderedServerIds) {
      const prefix = serverId.slice('TENCENT_'.length).toLowerCase();
      if (hostname.toLowerCase().startsWith(`${prefix}-`)) return serverId;
    }
  }

  throw new Error(`无法从 issuer 或 platformId 识别国服 SGP 服务器：${issuer ?? platformId ?? '未提供'}`);
}

type GameRecord = Record<string, unknown>;

function asRecord(value: unknown): GameRecord {
  return value !== null && typeof value === 'object' ? value as GameRecord : {};
}

function parseGameJson(game: unknown): GameRecord {
  const outer = asRecord(game);
  const wrapped = outer.json;
  if (typeof wrapped === 'string') {
    try {
      return asRecord(JSON.parse(wrapped) as unknown);
    } catch {
      return outer;
    }
  }
  return wrapped && typeof wrapped === 'object' ? asRecord(wrapped) : outer;
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function timestampToMs(value: unknown): number {
  const parsed = firstNumber(value);
  if (parsed === null || parsed <= 0) return 0;
  return parsed < 1e12 ? parsed * 1000 : parsed;
}

function parseWin(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  const normalized = String(value ?? '').trim().toLowerCase();
  return ['1', 'win', 'victory', '胜', '胜利'].includes(normalized);
}

function teammateRiotId(entry: GameRecord): string {
  const tag = String(entry.riotIdTagline ?? entry.riotIdTagLine ?? entry.tagLine ?? '').trim();
  for (const value of [entry.riotIdGameName, entry.riotIdName]) {
    const name = String(value ?? '').trim();
    if (name.includes('#')) return name;
    if (name && tag) return `${name}#${tag}`;
  }
  return String(entry.summonerName ?? '').trim() || String(entry.puuid ?? '');
}

export function parseSgpGameToMayhemMatch(
  game: unknown,
  profileKey: string,
  areaId: number,
  targetPuuid: string,
): MayhemMatch | null {
  const outer = asRecord(game);
  const metadata = asRecord(outer.metadata);
  const json = parseGameJson(game);
  const gameIdValue = json.gameId ?? json.game_id ?? metadata.gameId ?? metadata.game_id ?? outer.gameId;
  if (gameIdValue === null || gameIdValue === undefined || String(gameIdValue).trim() === '') return null;

  const participants = Array.isArray(json.participants) ? json.participants.map(asRecord) : [];
  const participant = participants.find((entry) =>
    String(entry.puuid ?? '').toLowerCase() === targetPuuid.toLowerCase(),
  );
  if (!participant) return null;

  const myTeamId = firstNumber(participant.teamId);
  const myWin = parseWin(participant.win);
  const teammates = participants.filter((entry) =>
    String(entry.puuid ?? '').toLowerCase() !== targetPuuid.toLowerCase()
    && (myTeamId !== null ? firstNumber(entry.teamId) === myTeamId
      : entry.win !== undefined && parseWin(entry.win) === myWin),
  ).map((entry) => ({
    puuid: String(entry.puuid ?? ''),
    riotId: teammateRiotId(entry),
    championId: firstNumber(entry.championId) ?? 0,
    kills: firstNumber(entry.kills) ?? 0,
    deaths: firstNumber(entry.deaths) ?? 0,
    assists: firstNumber(entry.assists) ?? 0,
    damageToChampions: firstNumber(entry.totalDamageDealtToChampions),
    damageTaken: firstNumber(entry.totalDamageTaken),
  }));

  const gameId = String(gameIdValue);
  const startTimeMs = timestampToMs(json.gameStartTimestamp || json.gameCreation);
  const rawDuration = firstNumber(json.gameDuration, outer.gameDuration) ?? 0;
  const durationSec = rawDuration > 100000 ? Math.round(rawDuration / 1000) : rawDuration;
  const queueId = firstNumber(json.queueId, outer.queueId);
  const damageToChampions = firstNumber(participant.totalDamageDealtToChampions);
  const damageTaken = firstNumber(participant.totalDamageTaken);

  return {
    id: `${profileKey}::${gameId}`,
    profileKey,
    gameId,
    areaId,
    startTimeMs,
    durationSec,
    championId: firstNumber(participant.championId) ?? 0,
    win: myWin,
    teammates,
    kills: firstNumber(participant.kills) ?? 0,
    deaths: firstNumber(participant.deaths) ?? 0,
    assists: firstNumber(participant.assists) ?? 0,
    damageToChampions,
    damageTaken,
    detailLoaded: true,
    excluded: false,
    ...(queueId === null ? {} : { queueId }),
    ...(typeof json.gameMode === 'string' ? { gameModeLabel: json.gameMode } : {}),
  };
}
