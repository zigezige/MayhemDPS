import { useEffect, useRef, useState } from 'react';
import { Cloud, HardDrive, KeyRound, LogOut, WandSparkles } from 'lucide-react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthResponse } from '@mayhemdps/shared';
import App from '../App';
import {
  parseInvitation,
  serverOrigin,
  teamApi,
  TeamError,
  type TeamApi,
  type Credentials,
} from '../services/team-api';
import {
  clearDesktopCredentials,
  getDesktopConfig,
  isDesktopRuntime,
  saveDesktopCredentials,
  subscribeSyncEvents,
  type SyncEvent,
} from '../services/desktop-bridge';
import { TeamHome } from './TeamHome';
import { DesktopSync } from './DesktopPanel';

const desktop = isDesktopRuntime();
const modeKey = 'mayhem-workspace';
interface Session {
  identity: AuthResponse;
  api: TeamApi;
  cache: QueryClient;
}
export function Workspace({ invited, takeInvitation }: { invited: boolean; takeInvitation: () => string }) {
  const [cloud, setCloud] = useState(() => invited || localStorage.getItem(modeKey) !== 'local');
  const [session, setSession] = useState<Session | null>(null);
  const [sync, setSync] = useState<SyncEvent | null>(null);
  const [busy, setBusy] = useState(cloud);
  const [error, setError] = useState('');
  const [server, setServer] = useState('');
  const initialized = useRef(false);
  const [mountedLocal, setMountedLocal] = useState(!cloud);
  const generation = useRef(0);
  function switchMode(next: boolean) {
    if (!next) setMountedLocal(true);
    setCloud(next);
    localStorage.setItem(modeKey, next ? 'cloud' : 'local');
  }
  function clear(message = '') {
    generation.current++;
    setSession(null);
    setSync(null);
    setError(message);
  }
  async function connect(input?: string) {
    const version = ++generation.current;
    setBusy(true);
    setError('');
    try {
      let credentials: Credentials | undefined;
      const parsed = input !== undefined ? parseInvitation(input) : undefined;
      if (desktop) {
        if (parsed)
          credentials = { serverUrl: parsed.serverUrl ?? serverOrigin(server), token: parsed.token };
        else {
          const stored = await getDesktopConfig();
          if (stored?.serverUrl) setServer(stored.serverUrl);
          if (!stored?.token) return;
          credentials = { serverUrl: stored.serverUrl, token: stored.token };
        }
      }
      const api = teamApi(credentials, () => {
        if (version !== generation.current) return;
        clear('会话已过期或密钥已停用，请重新登录或联系管理员。');
        if (desktop)
          void clearDesktopCredentials().catch(() =>
            setError('无法清除桌面凭据，请在系统凭据管理器中移除。'),
          );
      });
      const identity = parsed ? await api.exchange(parsed.token) : await api.me();
      if (parsed && credentials) await saveDesktopCredentials(credentials);
      if (version !== generation.current) return;
      setSession({
        api,
        identity,
        cache: new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15000 } } }),
      });
      localStorage.setItem(modeKey, 'cloud');
    } catch (e) {
      if (!input && e instanceof TeamError && e.status === 401 && !desktop) setError('');
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!cloud || initialized.current) return;
    initialized.current = true;
    const token = takeInvitation();
    void connect(token || undefined);
  }, [cloud, takeInvitation]);
  useEffect(() => {
    if (!desktop || !session) return;
    let disposed = false;
    const off = subscribeSyncEvents((event) => {
      if (disposed) return;
      if (event.revoked) {
        clear(event.message);
        void clearDesktopCredentials().catch((e) => setError((e as Error).message));
        return;
      }
      setSync((current) =>
        event.phase === 'skipped' &&
        !event.request &&
        (current?.phase === 'progress' || current?.phase === 'checking')
          ? { ...current, backgroundNotice: event.message }
          : event,
      );
      if (event.phase !== 'checking' && event.phase !== 'progress') void session.cache.invalidateQueries();
    });
    void off.catch(() => setError('无法订阅桌面端同步进度。'));
    return () => {
      disposed = true;
      void off.then((stop) => stop()).catch(() => {});
    };
  }, [session]);
  async function logout() {
    setBusy(true);
    try {
      if (desktop) await clearDesktopCredentials();
      else await session?.api.logout();
      clear();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="workspace-bar">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          {cloud && (
            <strong className="brand">
              <WandSparkles size={21} />
              MayhemDPS
            </strong>
          )}
          <div className="mode-switch" aria-label="工作模式">
            <button aria-pressed={cloud} onClick={() => switchMode(true)}>
              <Cloud size={16} />
              车队云端
            </button>
            <button aria-pressed={!cloud} onClick={() => switchMode(false)}>
              <HardDrive size={16} />
              本地档案
            </button>
          </div>
          {cloud && session && (
            <div className="identity">
              <strong>{session.identity.team.name}</strong>
              <span>{session.identity.member.riotId}</span>
              <button title="退出登录" disabled={busy} onClick={logout}>
                <LogOut size={16} />
                退出登录
              </button>
            </div>
          )}
        </div>
      </header>
      {mountedLocal && (
        <div hidden={cloud}>
          <App />
        </div>
      )}
      {cloud && (
        <main className="cloud mx-auto max-w-7xl px-4 pb-16 sm:px-6">
          {error && (
            <p className="problem" role="alert">
              {error}
            </p>
          )}
          {session ? (
            <QueryClientProvider client={session.cache}>
              <DesktopSync.Provider value={sync}>
                <TeamHome api={session.api} identity={session.identity} />
              </DesktopSync.Provider>
            </QueryClientProvider>
          ) : (
            <form
              className="panel cloud-login"
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.elements.namedItem('key') as HTMLInputElement;
                void connect(input.value);
                input.value = '';
              }}
            >
              <KeyRound className="text-[#0ac8b9]" size={30} />
              <h1>登录车队云端</h1>
              <p className="muted">使用管理员发给你的专属邀请链接或个人密钥，查看车队战绩。</p>
              {desktop && (
                <label>
                  服务器地址
                  <input
                    type="url"
                    placeholder="https://team.example.com 或 http://1.2.3.4"
                    value={server}
                    onChange={(e) => setServer(e.target.value)}
                  />
                </label>
              )}
              <label>
                邀请链接或个人密钥
                <input
                  type="password"
                  name="key"
                  required
                  autoComplete="off"
                  placeholder="粘贴邀请链接或 mdps_ 开头的密钥"
                  onChange={(e) => {
                    if (desktop && e.target.value.includes('#'))
                      try {
                        setServer(parseInvitation(e.target.value).serverUrl ?? server);
                      } catch {
                        /* wait for complete input */
                      }
                  }}
                />
              </label>
              <button className="primary" disabled={busy}>
                {busy ? '正在验证…' : '进入车队'}
              </button>
              <button type="button" className="cloud-link" onClick={() => switchMode(false)}>
                免登录使用本地档案
              </button>
            </form>
          )}
        </main>
      )}
    </>
  );
}
