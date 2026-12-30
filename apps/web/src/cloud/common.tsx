import { createContext, useContext, type ReactNode } from 'react';
import {
  formatBeijingDateTime,
  formatBeijingDate,
  formatInteger,
  getBeijingYear,
  type TeamMember,
  type SyncCursor,
  type CoverageStatus,
  type SyncPlanResponse,
} from '@mayhemdps/shared';
import type { TeamApi } from '../services/team-api';
import type { ChampionInfo } from '../services/champions';
export const currentYear = getBeijingYear(Date.now());
export const years = Array.from({ length: currentYear - 1999 }, (_, i) => currentYear - i);
export const CloudContext = createContext<{
  api: TeamApi;
  year: number;
  members: SyncPlanResponse['members'];
  champions: Record<number, ChampionInfo>;
} | null>(null);
export const useTeam = () => useContext(CloudContext)!;
export function Load({
  query,
}: {
  query: { error: Error | null; isPending: boolean; refetch: () => unknown };
}) {
  if (query.error)
    return (
      <p className="problem" role="alert">
        {query.error.message}{' '}
        <button className="cloud-link" onClick={() => query.refetch()}>
          重试
        </button>
      </p>
    );
  return query.isPending ? (
    <p role="status" className="muted py-5">
      正在读取车队数据…
    </p>
  ) : null;
}
export function Grid({ headers, children, className = '' }: { headers: string[]; children: ReactNode; className?: string }) {
  return (
    <div className={'panel grid-wrap ' + className}>
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export const number = (n?: number | null) => (n == null ? '—' : formatInteger(Math.round(n)));
export const percent = (n: number) => (n * 100).toFixed(1) + '%';
export const date = (s: string | null) => (s ? formatBeijingDateTime(Date.parse(s)) : '—');
export const range = (c: SyncCursor) =>
  [c.earliestMatchMs, c.latestMatchMs].map((t) => (t ? formatBeijingDate(t) : '—')).join(' 至 ');
export function memberName(m: Pick<TeamMember, 'riotId' | 'displayName' | 'status'>) {
  return (
    (m.displayName ? m.displayName + ' · ' : '') + m.riotId + (m.status === 'revoked' ? '（已停用）' : '')
  );
}
export function Coverage({ status }: { status: CoverageStatus }) {
  const labels = {
    complete: '完整',
    incomplete_limit: '触及 40 页上限',
    co_play_only: '仅共同对局',
    never: '未同步',
    failed: '最近失败',
  };
  return <span className={'coverage ' + status}>{labels[status]}</span>;
}
export function Attempt({ cursor: c }: { cursor: SyncCursor }) {
  const label = c.lastAttemptStatus
    ? { success: '成功', failed: '失败', partial: '部分完成' }[c.lastAttemptStatus]
    : '未尝试';
  return (
    <span className={c.lastAttemptStatus && c.lastAttemptStatus !== 'success' ? 'text-warn' : ''}>
      {label} {[c.lastErrorCode, c.lastErrorMessage].filter(Boolean).join(' · ')}
    </span>
  );
}
