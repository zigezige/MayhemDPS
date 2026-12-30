import { createContext, useContext, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FolderOpen, RefreshCw } from 'lucide-react';
import type { SyncRunRequest } from '@mayhemdps/shared';
import {
  checkDesktopUpdate,
  installDesktopUpdate,
  cancelTeamSync,
  checkLcuStatus,
  getDesktopConfig,
  setDesktopPreferences,
  subscribePreferences,
  type Preferences,
  pickLockfile,
  setLockfilePath,
  startTeamSync,
  forceRetry,
  type SyncEvent,
} from '../services/desktop-bridge';
import { date, useTeam } from './common';

export const DesktopSync = createContext<SyncEvent | null>(null);
const states = { pending: '等待', running: '同步中', success: '完成', failed: '失败', cancelled: '已停止' };
export function DesktopPanel() {
  const { year } = useTeam();
  const event = useContext(DesktopSync);
  const [preferences, setPreferences] = useState<Preferences>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    function receive({ autoSyncEnabled, minimizeToTray }: Preferences) {
      if (live) setPreferences({ autoSyncEnabled, minimizeToTray });
    }
    const off = subscribePreferences(receive);
    void off
      .then(async () => {
        const config = await getDesktopConfig();
        if (config) receive(config);
      })
      .catch((e: Error) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
      void off.then((stop) => stop()).catch(() => {});
    };
  }, []);
  async function toggle(key: keyof Preferences) {
    if (!preferences) return;
    setSaving(true);
    await action(async () => {
      const next = { ...preferences, [key]: !preferences[key] };
      await setDesktopPreferences(next);
      setPreferences(next);
    });
    setSaving(false);
  }
  const [full, setFull] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [last, setLast] = useState<SyncRunRequest>();
  const running = pending || event?.phase === 'checking' || event?.phase === 'progress';
  const lcu = useQuery({
    queryKey: ['desktop-client'],
    queryFn: async () => {
      const path = (await getDesktopConfig())?.lockfilePath;
      const status = await checkLcuStatus();
      return { path, status };
    },
    refetchOnWindowFocus: false,
  });
  const update = useQuery({
    queryKey: ['desktop-version'],
    queryFn: checkDesktopUpdate,
    staleTime: 3600000,
    refetchOnWindowFocus: false,
  });
  const status = lcu.data?.status;
  async function action(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function start(request: SyncRunRequest) {
    setLast(request);
    setPending(true);
    await action(() => startTeamSync(request));
    setPending(false);
  }
  const original = event?.request ?? last;
  const retry = event && original ? forceRetry(event, original) : null;
  return (
    <section className="panel mb-5 space-y-4 p-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <strong className="text-lg text-[#e2c78b]">英雄联盟客户端</strong>
        {status?.connected ? (
          <span className="text-teal-200">
            {status.serverName} · {status.riotId}
          </span>
        ) : (
          <span className="text-amber-200">
            {lcu.isFetching ? '正在检查…' : lcu.error?.message || status?.message}
          </span>
        )}
        <button
          className="secondary ml-auto"
          disabled={lcu.isFetching || running}
          onClick={() => void lcu.refetch()}
        >
          <RefreshCw className="mr-1 inline" size={15} />
          重新检查
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="muted break-all">{lcu.data?.path || '自动读取本机客户端，未指定 lockfile'}</span>
        <button
          className="cloud-link"
          disabled={running}
          onClick={() =>
            void action(async () => {
              if (await pickLockfile()) await lcu.refetch();
            })
          }
        >
          <FolderOpen className="mr-1 inline" size={16} />
          选择 lockfile
        </button>
        {lcu.data?.path && (
          <button
            disabled={running}
            onClick={() =>
              void action(async () => {
                await setLockfilePath(null);
                await lcu.refetch();
              })
            }
          >
            忘记路径
          </button>
        )}
      </div>
      <fieldset
        disabled={!preferences || saving}
        className="flex flex-wrap gap-x-6 gap-y-2 border-y border-[#294056] py-3"
      >
        <label>
          <input
            type="checkbox"
            checked={preferences?.autoSyncEnabled ?? false}
            onChange={() => void toggle('autoSyncEnabled')}
          />{' '}
          自动同步 <span className="muted">登录大厅或对局结束后自动增量上传</span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={preferences?.minimizeToTray ?? true}
            onChange={() => void toggle('minimizeToTray')}
          />{' '}
          关闭窗口时最小化到系统托盘
        </label>
      </fieldset>
      <div className="tools">
        <button
          className="primary"
          disabled={running || installing}
          onClick={() =>
            void start({ year, mode: full ? 'full_rescan' : 'incremental', queueId: 2400, force: false })
          }
        >
          {full ? '全量重扫车队' : '增量同步车队'}
        </button>
        <label>
          <input
            type="checkbox"
            checked={full}
            disabled={running}
            onChange={(e) => setFull(e.target.checked)}
          />{' '}
          全量重扫
        </label>
        {running && (
          <button className="secondary" onClick={() => void action(cancelTeamSync)}>
            取消同步
          </button>
        )}
      </div>
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {event && (
        <div aria-live="polite" className="space-y-3">
          <p className="text-teal-200">
            {event.background && '后台同步 · '}
            {original && original.year + ' 年 · '}
            {event.message}
            {event.backgroundNotice && <span className="muted block">{event.backgroundNotice}</span>}
          </p>
          {event.conflict && retry && (
            <div className="flex flex-wrap items-center gap-3 text-amber-200">
              {event.conflict.riotId} 正在同步，租约至 {date(event.conflict.leaseExpiresAt)}
              <button className="secondary" disabled={running} onClick={() => void start(retry)}>
                确认强制并行同步
              </button>
            </div>
          )}
          {event.members.length > 0 && (
            <p>
              本轮新增 {event.totals.insertedMatches} 场 · 新增表现 {event.totals.insertedParticipants} 条 ·
              补全 {event.totals.upgradedParticipants} 条 · 重复 {event.totals.duplicateParticipants} 条
            </p>
          )}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {event.members.map((p) => (
              <article key={p.memberId} className="space-y-2 rounded-lg border border-[#294056] p-3">
                <div className="flex justify-between gap-2">
                  <strong>{p.riotId}</strong>
                  <span className={p.status === 'failed' ? 'text-rose-300' : 'text-teal-200'}>
                    {states[p.status]}
                  </span>
                </div>
                <p>
                  {p.page} 页 · 已读 {p.fetchedRawCount} 条 · 命中 {p.matchedInYearCount} 场
                </p>
                <p>
                  新增 {p.insertedMatches} 场 · 新增表现 {p.insertedParticipants} 条
                </p>
                <p className="muted">
                  补全 {p.upgradedParticipants} 条 · 重复 {p.duplicateParticipants} 条
                </p>
                {p.reachedHistoryLimit && <p className="text-amber-200">已触及 40 页上限</p>}
                {p.errorMessage && <p className="text-rose-300">{p.errorMessage}</p>}
              </article>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-[#294056] pt-4">
        <span>
          {update.isFetching
            ? '正在检查更新…'
            : update.error?.message ||
              (update.data?.available ? '发现新版 ' + update.data.version : '已是最新版本')}
        </span>
        <button
          className="cloud-link"
          disabled={update.isFetching || installing}
          onClick={() => void update.refetch()}
        >
          检查更新
        </button>
        {update.data?.available && update.data.version && (
          <button
            className="secondary"
            disabled={running || installing}
            onClick={async () => {
              setInstalling(true);
              await action(() => installDesktopUpdate(update.data!.version!));
              setInstalling(false);
            }}
          >
            <Download className="mr-1 inline" size={16} />
            {installing ? '下载并验证中…' : '安装更新'}
          </button>
        )}
        {update.data?.notes && <p className="muted w-full whitespace-pre-wrap">{update.data.notes}</p>}
      </div>
    </section>
  );
}
