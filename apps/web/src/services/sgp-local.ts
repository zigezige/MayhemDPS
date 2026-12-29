import type { ExportBundle, SgpSyncProgress } from '@mayhemdps/shared';

export interface SyncRequest {
  year: number;
  riotId?: string;
  server?: string;
  queueId?: number;
  lockfile?: string;
}

interface LocalStatus {
  available: boolean;
  running: boolean;
  activeJobId?: string | null;
}

interface Job {
  jobId: string;
  state: 'running' | 'completed' | 'cancelled' | 'error';
  progress: SgpSyncProgress | null;
  result?: ExportBundle;
  error?: string;
}

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/sgp/${path}`, {
    signal,
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('本地 SGP 服务不可用。');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '本地 SGP 请求失败。');
  return data;
}

export async function checkSgpLocalStatus(): Promise<LocalStatus> {
  try {
    return await request<LocalStatus>('status');
  } catch {
    return { available: false, running: false };
  }
}

export const startSgpSync = (options: SyncRequest) => request<{ jobId: string }>('sync', options);
export const getSgpJob = (id: string, signal: AbortSignal) => request<Job>(`sync/${encodeURIComponent(id)}`, undefined, signal);
export const cancelSgpSync = () => request<{ ok: boolean }>('cancel', {});
