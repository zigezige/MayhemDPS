import type { Credentials } from './team-api';
import type { ActiveSyncRun, SyncRunRequest, SyncBatchResponse } from '@mayhemdps/shared';
export const isDesktopRuntime = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export interface DesktopConfig {
  serverUrl: string;
  token: string | null;
  lockfilePath: string | null;
  autoSyncEnabled: boolean;
  minimizeToTray: boolean;
}
export interface LcuStatus {
  connected: boolean;
  areaId: number | null;
  serverName: string | null;
  riotId: string | null;
  requiresLockfile: boolean;
  message: string;
}
export type SyncCounts = Omit<SyncBatchResponse, 'matchCount' | 'batchIndex'>;
export interface MemberProgress extends SyncCounts {
  memberId: number;
  riotId: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  page: number;
  fetchedRawCount: number;
  matchedInYearCount: number;
  totalBatches: number;
  errorCode: string | null;
  errorMessage: string | null;
  reachedYearStart: boolean;
  reachedHistoryLimit: boolean;
  earliestMatchMs: number | null;
  latestMatchMs: number | null;
}
export interface SyncEvent {
  background?: boolean;
  backgroundNotice?: string;
  request?: SyncRunRequest;
  message: string;
  phase: 'checking' | 'progress' | 'completed' | 'cancelled' | 'failed' | 'skipped' | 'conflict' | 'revoked';
  conflict: Pick<ActiveSyncRun, 'riotId' | 'leaseExpiresAt'> | null;
  revoked: boolean;
  members: MemberProgress[];
  totals: SyncCounts;
}
export interface DesktopUpdateInfo {
  available: boolean;
  version: string | null;
  notes: string | null;
}
export function forceRetry(event: SyncEvent, request: SyncRunRequest): SyncRunRequest | null {
  return !event.background && event.phase === 'conflict' && event.conflict && !event.revoked
    ? { ...request, force: true }
    : null;
}
async function command<T>(name: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isDesktopRuntime()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(name, args);
  } catch (e) {
    if (e instanceof Error) throw e;
    const message =
      typeof e === 'string' ? e : e && typeof e === 'object' && 'message' in e ? String(e.message) : '';
    throw new Error(message || '桌面端命令不可用，请检查客户端版本与配置');
  }
}
export type Preferences = Pick<DesktopConfig, 'autoSyncEnabled' | 'minimizeToTray'>;
export const setDesktopPreferences = (preferences: Preferences) =>
  command<void>('set_desktop_preferences', { ...preferences });
export async function subscribePreferences(callback: (value: Preferences) => void) {
  if (!isDesktopRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<Preferences>('desktop-preferences', (e) => callback(e.payload));
}
export const getDesktopConfig = () => command<DesktopConfig>('get_desktop_config');
export const saveDesktopCredentials = (credentials: Credentials) =>
  command<void>('save_desktop_credentials', { ...credentials });
export const clearDesktopCredentials = () => command<void>('clear_desktop_credentials');
export const setLockfilePath = (lockfilePath: string | null) =>
  command<void>('set_lockfile_path', { lockfilePath });
export const checkLcuStatus = () => command<LcuStatus>('check_lcu_status');
export const startTeamSync = (request: SyncRunRequest) =>
  command<SyncEvent>('start_team_sync', {
    request: { queueId: 2400, mode: 'incremental', force: false, ...request },
  });
export const cancelTeamSync = () => command<void>('cancel_team_sync');
export const pickLockfile = () => command<string>('pick_lockfile');
export const checkDesktopUpdate = () => command<DesktopUpdateInfo>('check_desktop_update');
export const installDesktopUpdate = (version: string) => command<void>('install_desktop_update', { version });
export async function subscribeSyncEvents(callback: (event: SyncEvent) => void) {
  if (!isDesktopRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<SyncEvent>('team-sync', (e) => callback(e.payload));
}
