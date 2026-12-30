/// <reference types="vite/client" />
import type {
  ApiErrorBody,
  AuthResponse,
  MayhemMatch,
  MemberInvitation,
  PlayerMatch,
  SyncPlanResponse,
  TeamMember,
  TeamRankingQuery,
  TeamRankingResponse,
  TeamStatsResponse,
  TeammateSearchResult,
} from '@mayhemdps/shared';

export type AdminMember = TeamMember & {
  tokenPrefixes: string[];
  lastActiveAt: string | null;
  lastUploadAt: string | null;
};
export type MemberInput = Pick<TeamMember, 'riotId' | 'displayName' | 'syncEnabled'>;
export type Credentials = { serverUrl: string; token: string };

function isAllowedHttpIpv4(hostname: string) {
  const parts = hostname.split('.');
  return (
    parts.length === 4 &&
    parts[0] !== '0' &&
    parts[0] !== '127' &&
    parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)
  );
}

export function serverOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('请输入完整的服务器地址');
  }
  const loopback =
    import.meta.env?.DEV && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  const ipv4Http = url.protocol === 'http:' && isAllowedHttpIpv4(url.hostname);
  if ((!loopback && !ipv4Http && url.protocol !== 'https:') || url.username || url.password)
    throw new Error('服务器地址必须使用 HTTPS（或纯 IPv4 HTTP）且不能包含账号密码');
  return url.origin;
}
export function parseInvitation(value: string): { serverUrl?: string; token: string } {
  const text = value.trim(),
    index = text.indexOf('#');
  const token = text.slice(index + 1).trim();
  if (!/^mdps_[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error('个人密钥格式不正确，请完整复制密钥或邀请链接');
  if (index <= 0) return { token };
  const prefix = text.slice(0, index);
  // Web invitations use the same-origin API. Desktop validates the origin again before sending.
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(prefix))
    return { token, serverUrl: new URL(prefix).origin };
  return { token, serverUrl: serverOrigin(prefix) };
}
export function toMayhemMatch(match: PlayerMatch, memberId: number): MayhemMatch {
  const self = match.participants.find((p) => p.memberId === memberId);
  if (!self) throw new Error('对局缺少所选成员的记录');
  const profileKey = 'cloud:' + memberId;
  const stats = (p: typeof self) => ({
    championId: p.championId,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    damageToChampions: p.damageToChampions ?? null,
    damageTaken: p.damageTaken ?? null,
  });
  return {
    id: String(match.id),
    profileKey,
    gameId: match.gameId,
    areaId: match.areaId,
    startTimeMs: match.startTimeMs,
    durationSec: match.durationSec,
    queueId: match.queueId,
    gameModeLabel: match.gameModeLabel ?? undefined,
    win: self.win,
    ...stats(self),
    detailLoaded: true,
    excluded: match.excludedByMe,
    teammates: match.participants
      .filter((p) => p !== self && (!self.teamSideId || !p.teamSideId || self.teamSideId === p.teamSideId))
      .map((p) => ({ puuid: p.puuid, riotId: p.riotId, ...stats(p) })),
  };
}
export class TeamError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function teamApi(desktop?: Credentials, revoked?: () => void, send: typeof fetch = fetch) {
  const base = desktop ? serverOrigin(desktop.serverUrl) : '';
  async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (desktop) headers.Authorization = 'Bearer ' + desktop.token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await send(base + '/api/' + path, {
        method,
        headers,
        credentials: desktop ? 'omit' : 'include',
        redirect: 'error',
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('无法连接车队服务器，请检查网络和服务器地址');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const code = (data as ApiErrorBody | null)?.error?.code ?? 'UNKNOWN';
      if (res.status === 401 && path !== 'auth/exchange') revoked?.();
      const messages: Record<number, string> = {
        400: '请检查填写的内容',
        401: '会话已过期或密钥已停用，请重新登录或联系管理员',
        403: '没有操作权限',
        404: '未找到记录或车队服务未启用',
        409: '记录冲突，请检查 Riot ID 是否重复',
        429: '请求过于频繁，请稍后再试',
      };
      throw new TeamError(res.status, code, messages[res.status] ?? '车队服务暂时不可用，请稍后重试');
    }
    if (!data) throw new Error('无法识别车队服务器的响应');
    return data as T;
  }
  const admin = 'admin/members';
  return {
    exchange: (token: string) =>
      request<AuthResponse>('auth/exchange', 'POST', { token, client: desktop ? 'desktop' : 'web' }),
    me: () => request<AuthResponse>('auth/me'),
    logout: () => request<{ ok: boolean }>('auth/logout', 'POST'),
    members: () => request<{ members: TeamMember[] }>('team/members'),
    status: (year: number) => request<SyncPlanResponse>('sync/status?queueId=2400&year=' + year),
    matches: (id: number, year: number) =>
      request<{ matches: PlayerMatch[] }>('players/' + id + '/matches?year=' + year),
    exclude: (id: number, excluded: boolean) =>
      request<{ ok: boolean }>('me/exclusions/' + id, excluded ? 'PUT' : 'DELETE'),
    batch: (matchIds: number[], excluded: boolean) =>
      request<{ ok: boolean }>('me/exclusions/batch', 'POST', { matchIds, excluded }),
    stats: (year: number, sizes: number[]) =>
      request<TeamStatsResponse>('team/stats?year=' + year + '&squadSize=' + sizes.join(',')),
    ranking: (year: number, filters: Omit<TeamRankingQuery, 'year'> = {}) => {
      const params = new URLSearchParams({ year: String(year) });
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined) params.set(key, String(value));
      }
      return request<TeamRankingResponse>('team/ranking?' + params);
    },
    search: (q: string, year?: number) =>
      request<{ results: TeammateSearchResult[] }>(
        'teammates/search?q=' + encodeURIComponent(q) + (year ? '&year=' + year : ''),
      ),
    admins: () => request<{ members: AdminMember[] }>(admin),
    add: (input: MemberInput) => request<MemberInvitation>(admin, 'POST', input),
    edit: (id: number, input: Partial<MemberInput> & { status?: 'active' }) =>
      request<{ member: TeamMember }>(admin + '/' + id, 'PATCH', input),
    tokens: (id: number, revokeExisting = true) =>
      request<MemberInvitation>(admin + '/' + id + '/tokens', 'POST', { revokeExisting }),
    revoke: (id: number) => request<{ member: TeamMember }>(admin + '/' + id + '/revoke', 'POST'),
  };
}
export type TeamApi = ReturnType<typeof teamApi>;
