export const TEAM_QUEUE_ID = 2400;
export const SYNC_LEASE_SECONDS = 180;
export const SYNC_UPLOAD_BYTES = 2 * 1024 * 1024;
export const API_ERROR_CODES = [
  'INVALID_REQUEST',
  'TOKEN_REVOKED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'SYNC_ALREADY_RUNNING',
  'LEASE_EXPIRED',
  'INCOMPLETE_BATCHES',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: unknown };
}
export interface TeamInfo {
  id: number;
  slug: string;
  name: string;
  defaultAreaId: number;
  defaultQueueId: number;
}
export interface TeamMember {
  id: number;
  teamId: number;
  areaId: number;
  puuid: string | null;
  riotId: string;
  displayName: string | null;
  role: 'member' | 'admin';
  status: 'active' | 'revoked';
  syncEnabled: boolean;
  activatedAt: string | null;
  lastSeenRiotIdMs: number;
}
export interface AuthResponse {
  team: TeamInfo;
  member: TeamMember;
  role: TeamMember['role'];
  isAdmin: boolean;
}
export interface MemberInvitation {
  member: TeamMember;
  token: string;
  inviteUrl: string;
}
export type CoverageStatus = 'never' | 'complete' | 'incomplete_limit' | 'co_play_only' | 'failed';
export interface SyncCursor {
  memberId: number;
  year: number;
  queueId: number;
  areaId: number;
  coverageStatus: CoverageStatus;
  earliestMatchMs: number | null;
  latestMatchMs: number | null;
  reachedYearStart: boolean;
  reachedHistoryLimit: boolean;
  lastPersonalSyncAt: string | null;
  lastAttemptAt: string | null;
  lastAttemptStatus: 'success' | 'failed' | 'partial' | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastSyncedByMemberId: number | null;
}
export interface SyncRunRequest {
  year: number;
  queueId?: 2400;
  mode?: 'incremental' | 'full_rescan';
  force?: boolean;
}
export interface ActiveSyncRun {
  runId: string;
  uploaderMemberId: number;
  riotId: string;
  leaseExpiresAt: string;
}
export interface SyncPlanResponse {
  team: TeamInfo;
  year: number;
  queueId: number;
  members: (TeamMember & { cursor: SyncCursor; stopBeforeMs: number })[];
  activeRun: ActiveSyncRun | null;
}
export interface SyncParticipant {
  puuid: string;
  riotId: string;
  teamSideId?: 100 | 200 | null;
  win: boolean;
  championId: number;
  kills: number;
  deaths: number;
  assists: number;
  damageToChampions?: number | null;
  damageTaken?: number | null;
}
export interface SyncMatchUpload {
  gameId: string;
  areaId: number;
  queueId: 2400;
  gameModeLabel?: string | null;
  startTimeMs: number;
  durationSec: number;
  participants: SyncParticipant[];
}
export interface SyncBatchRequest {
  targetMemberId: number;
  batchIndex: number;
  matches: SyncMatchUpload[];
}
export interface SyncBatchResponse {
  batchIndex: number;
  matchCount: number;
  insertedMatches: number;
  insertedParticipants: number;
  upgradedParticipants: number;
  duplicateParticipants: number;
}
export interface SyncCompleteRequest {
  status: 'success' | 'partial' | 'failed';
  totalBatches: number;
  fetchedRawCount?: number;
  matchedInYearCount?: number;
  earliestMatchMs?: number | null;
  latestMatchMs?: number | null;
  reachedYearStart?: boolean;
  reachedHistoryLimit?: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
}
export interface PlayerMatch extends SyncMatchUpload {
  id: number;
  excludedByMe: boolean;
  participants: (SyncParticipant & { memberId: number | null; sourceType: 'personal_history' | 'co_play' })[];
}
export interface MatchTotals {
  games: number;
  wins: number;
  winRate: number;
}
export interface TeamStatsResponse extends MatchTotals {
  matches: PlayerMatch[];
  bySquadSize: (MatchTotals & { squadSize: number })[];
  combinations: (MatchTotals & { memberIds: number[] })[];
}
export interface TeamRankingQuery {
  year: number;
  queueId?: number;
  scope?: 'all' | 'squad';
  squadSize?: string;
  minGames?: number;
  sortBy?: 'contribution' | 'winRate' | 'avgDamage' | 'avgDamageTaken' | 'games';
}
export interface TeamRankingResponse {
  ranking: (MatchTotals & {
    memberId: number;
    riotId: string;
    displayName: TeamMember['displayName'];
    status: TeamMember['status'];
    coverageStatus: CoverageStatus;
    avgDamage: number | null;
    avgDamageTaken: number | null;
    contribution: number | null;
  })[];
}
export interface TeammateSearchResult extends MatchTotals {
  puuid: string;
  aliases: string[];
  matches: PlayerMatch[];
}
