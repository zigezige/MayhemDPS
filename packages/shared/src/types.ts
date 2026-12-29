export interface AreaInfo {
  areaId: number;
  name: string;
  group: string;
  alias?: string;
}

export interface MatchTeammate {
  puuid: string;
  riotId: string;
  championId: number;
  kills: number;
  deaths: number;
  assists: number;
  damageToChampions: number | null;
  damageTaken: number | null;
}

export interface SgpSyncProgress {
  phase: 'credentials' | 'resolve' | 'fetching' | 'done';
  page: number;
  fetchedCount: number;
  matchedCount: number;
  earliestSeenMs: number | null;
  message: string;
}

export interface PlayerProfile {
  friendIds?: string[];
  profileKey: string;
  riotId: string;
  areaId: number;
  openid: string;
  slolId?: string;
  summonerName?: string;
  updatedAtMs: number;
}

export interface MayhemMatch {
  id: string;
  profileKey: string;
  gameId: string;
  areaId: number;
  startTimeMs: number;
  durationSec: number;
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damageToChampions: number | null;
  damageTaken: number | null;
  detailLoaded: boolean;
  excluded: boolean;
  queueId?: number;
  gameModeLabel?: string;
  teammates?: MatchTeammate[];
  rawSummary?: Record<string, unknown>;
}

export interface SyncCheckpoint {
  profileKey: string;
  targetYear: number;
  nextOffset: number;
  earliestSeenMs: number | null;
  reachedYearStart: boolean;
  reachedHistoryLimit: boolean;
  pendingDetailGameIds: string[];
  lastSyncedAtMs: number;
}

export interface WeGameModeRule {
  queueIds: number[];
  gameTypes: number[];
  keywords: string[];
}

export type SyncErrorCode =
  | 'NOT_LOGGED_IN'
  | 'VERIFY_REQUIRED'
  | 'HISTORY_HIDDEN'
  | 'PLAYER_NOT_FOUND'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

export interface RawDebugSample {
  endpoint: string;
  summary: Record<string, unknown>;
  sample?: unknown;
  atMs: number;
}

export type BridgeClientMessage = {
  namespace: 'mayhemdps-bridge-v1';
  direction: 'to-extension';
  type: 'PING' | 'CHECK_WEGAME_LOGIN' | 'START_SYNC' | 'PAUSE_SYNC' | 'RESUME_SYNC';
  requestId: string;
  payload?: Record<string, unknown>;
};

export type BridgeExtensionMessage = {
  namespace: 'mayhemdps-bridge-v1';
  direction: 'to-page';
  type: string;
  requestId?: string;
  payload?: Record<string, unknown>;
};

export interface ExportBundle {
  version: 1;
  exportedAtMs: number;
  profile: PlayerProfile;
  matches: MayhemMatch[];
  checkpoint: SyncCheckpoint | null;
}
