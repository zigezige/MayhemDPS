import type { MayhemMatch, PlayerProfile, WeGameModeRule } from './types';

type RecordValue = Record<string, unknown>;

function asRecord(value: unknown): RecordValue {
  return value !== null && typeof value === 'object' ? value as RecordValue : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function unwrap(raw: unknown): RecordValue {
  const outer = asRecord(raw);
  const businessKeys = [
    'players',
    'player_list',
    'battles',
    'battle_list',
    'list',
    'games',
    'battle_detail',
    'player_details',
  ];
  if (businessKeys.some((key) => Object.prototype.hasOwnProperty.call(outer, key))) return outer;

  const data = asRecord(outer.data);
  if (Object.keys(data).length > 0) return data;
  return outer;
}

function firstNumber(...values: unknown[]): number {
  for (const value of values) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value)) return String(value);
  }
  return '';
}

function parseWin(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value === 2) return false;
  const normalized = String(value ?? '').trim().toLowerCase();
  if (['1', 'win', 'victory', '胜', '胜利'].includes(normalized)) return true;
  if (['0', '2', 'fail', 'lose', 'loss', '失败', '负'].includes(normalized)) return false;
  return false;
}

function readDamage(source: RecordValue, kind: 'champions' | 'taken'): number | null {
  const stats = asRecord(source.stats);
  const keys = kind === 'champions'
    ? ['totalDamageDealtToChampions', 'totalDamageToChampions', 'total_damage_dealt_to_champions', 'total_damage_to_champions', 'damage_to_champions', 'damageToChampions']
    : ['totalDamageTaken', 'total_damage_taken', 'damage_taken', 'damageTaken'];
  for (const record of [source, stats]) {
    for (const key of keys) {
      const value = record[key];
      if (value === null || value === undefined || value === '' || typeof value === 'boolean') continue;
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export function readWeGameTimestamp(value: unknown): number {
  if (typeof value === 'string' && value.length > 0 && !/^\d+$/.test(value)) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = firstNumber(value);
  return parsed > 0 && parsed < 1e12 ? parsed * 1000 : parsed;
}

export function parseSearchPlayerResponse(
  raw: unknown,
  areaId: number,
  fallbackRiotId: string,
): PlayerProfile | null {
  const data = unwrap(raw);
  const candidates = extractSearchPlayers(raw);
  const player = candidates.find((candidate) => candidate.area === areaId);
  if (!player) return null;

  const openid = player.openid;
  if (!openid) return null;
  const rawPlayer = asArray(data.players ?? data.player_list).map(asRecord)
    .find((candidate) => firstString(candidate.openid) === openid);
  const slolId = rawPlayer ? firstString(rawPlayer.slol_id, rawPlayer.slolId) : '';
  const summonerName = player.name ?? '';
  return {
    profileKey: `${areaId}:${openid}`,
    riotId: firstString(player.name, fallbackRiotId),
    areaId,
    openid,
    ...(slolId ? { slolId } : {}),
    ...(summonerName ? { summonerName } : {}),
    updatedAtMs: Date.now(),
  };
}

export interface SearchPlayerEntry {
  openid: string;
  area: number;
  level?: number;
  iconId?: number;
  name?: string;
}

export function extractSearchPlayers(raw: unknown): SearchPlayerEntry[] {
  const data = unwrap(raw);
  const players = asArray(data.players ?? data.player_list ?? data.data);
  return players.map(asRecord).flatMap((player) => {
    const openid = firstString(player.openid, player.open_id, player.qquin);
    const area = firstNumber(player.area, player.area_id, player.areaId);
    if (!openid || area <= 0) return [];
    const level = firstNumber(player.level);
    const iconId = firstNumber(player.icon_id, player.iconId);
    const name = firstString(player.name, player.nickname, player.summoner_name);
    return [{
      openid,
      area,
      ...(level > 0 ? { level } : {}),
      ...(iconId > 0 ? { iconId } : {}),
      ...(name ? { name } : {}),
    }];
  });
}

export function isMayhemBattle(item: unknown, rule: WeGameModeRule): boolean {
  const battle = asRecord(item);
  const queueId = firstNumber(battle.game_queue_id, battle.queue_id, battle.queueId);
  if (queueId > 0 && rule.queueIds.includes(queueId)) return true;

  const gameType = firstNumber(battle.game_type, battle.gameType);
  if (gameType > 0 && rule.gameTypes.includes(gameType)) return true;

  const modeText = [battle.game_mode, battle.gameMode, battle.mode_name, battle.game_type_name, battle.queue_name]
    .map(String)
    .join(' ')
    .toLowerCase();
  if (rule.keywords.some((keyword) => modeText.includes(keyword.toLowerCase()))) return true;

  return [
    'augments',
    'playerAugments',
    'player_augments',
    'hex_augments',
    'hextech_augments',
  ].some((key) => Array.isArray(battle[key]) && battle[key].length > 0)
    || [1, 2, 3, 4, 5, 6].some((index) => firstNumber(battle[`playerAugment${index}`]) > 0);
}

export function parseBattleListResponse(
  raw: unknown,
  profileKey: string,
  areaId: number,
  rule: WeGameModeRule,
): MayhemMatch[] {
  const data = unwrap(raw);
  const outer = asRecord(raw);
  const battles = asArray(outer.battles ?? data.battles ?? data.battle_list ?? data.list ?? data.games);
  const matches: MayhemMatch[] = [];

  for (const value of battles) {
    const battle = asRecord(value);
    if (!isMayhemBattle(battle, rule)) continue;
    const gameId = firstString(battle.game_id, battle.gameId, battle.battle_id, battle.id);
    if (!gameId) continue;
    const damageToChampions = readDamage(battle, 'champions');
    const damageTaken = readDamage(battle, 'taken');
    matches.push({
      id: `${profileKey}::${gameId}`,
      profileKey,
      gameId,
      areaId,
      startTimeMs: readWeGameTimestamp(battle.game_start_time ?? battle.start_time ?? battle.startTime ?? battle.game_start_timestamp),
      durationSec: firstNumber(battle.game_time_played, battle.duration, battle.duration_sec, battle.game_length),
      championId: firstNumber(battle.champion_id, battle.championId),
      win: parseWin(battle.win ?? battle.is_win ?? battle.result),
      kills: firstNumber(battle.kills, battle.kill),
      deaths: firstNumber(battle.deaths, battle.death),
      assists: firstNumber(battle.assists, battle.assist),
      damageToChampions,
      damageTaken,
      detailLoaded: damageToChampions !== null && damageTaken !== null,
      excluded: false,
      ...(firstNumber(battle.game_queue_id, battle.queue_id, battle.queueId) ? { queueId: firstNumber(battle.game_queue_id, battle.queue_id, battle.queueId) } : {}),
      ...(firstString(battle.game_mode, battle.mode_name) ? { gameModeLabel: firstString(battle.game_mode, battle.mode_name) } : {}),
    });
  }
  return matches;
}

export function parseBattleDetailResponse(
  raw: unknown,
  match: MayhemMatch,
  profile: PlayerProfile,
): MayhemMatch {
  const data = unwrap(raw);
  const outer = asRecord(raw);
  const battle = asRecord(outer.battle_detail ?? data.battle_detail ?? data);
  const players = asArray(battle.player_details ?? data.player_details).map(asRecord);
  const player = players.find((entry) =>
    firstString(entry.openid, entry.open_id) === profile.openid
    || Boolean(profile.slolId && firstString(entry.slol_id, entry.slolId) === profile.slolId),
  ) ?? players.find((entry) => firstNumber(entry.champion_id, entry.championId) === match.championId)
    ?? players[0]
    ?? {};

  const damageToChampions = readDamage(player, 'champions');
  const damageTaken = readDamage(player, 'taken');
  const explicitWin = player.win ?? player.is_win;
  const playerTeamId = firstNumber(player.teamId, player.team_id);
  const teams = asArray(battle.team_details ?? data.team_details).map(asRecord);
  const team = teams.find((entry) => firstNumber(entry.teamId, entry.team_id, entry.id) === playerTeamId);
  const win = explicitWin !== undefined
    ? parseWin(explicitWin)
    : team?.win !== undefined ? parseWin(team.win) : match.win;
  return {
    ...match,
    durationSec: firstNumber(battle.game_time_played, player.duration, battle.duration, match.durationSec),
    kills: firstNumber(player.championsKilled, player.kills, match.kills),
    deaths: firstNumber(player.numDeaths, player.deaths, match.deaths),
    assists: firstNumber(player.assists, match.assists),
    win,
    damageToChampions,
    damageTaken,
    detailLoaded: damageToChampions !== null && damageTaken !== null,
  };
}

export function summarizeRawPayload(endpoint: string, raw: unknown): RecordValue {
  const data = asRecord(raw);
  const fields = Object.fromEntries(Object.entries(data).slice(0, 40).map(([key, value]) => {
    if (Array.isArray(value)) {
      return [key, { type: 'array', length: value.length, firstKeys: value[0] ? Object.keys(asRecord(value[0])).slice(0, 30) : [] }];
    }
    if (value && typeof value === 'object') {
      return [key, { type: 'object', keys: Object.keys(asRecord(value)).slice(0, 40) }];
    }
    return [key, value];
  }));
  return { endpoint, keys: Object.keys(data).slice(0, 40), fields };
}
