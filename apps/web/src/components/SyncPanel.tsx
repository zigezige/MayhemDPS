import { useEffect, useState } from 'react';
import type { SyncRequest } from '../services/sgp-local';
import { AREAS, formatBeijingDate, TENCENT_SGP_SERVERS, type SgpSyncProgress } from '@mayhemdps/shared';
import type { PlayerProfile, RawDebugSample } from '@mayhemdps/shared';

export interface SyncProgress {
  phase: string;
  offset: number;
  mayhemFoundCount: number;
  detailsCompleted: number;
  detailsTotal: number;
  earliestSeenMs: number | null;
  message: string;
}

export interface ModeRuleForm {
  queueIds: number[];
  gameTypes: number[];
  keywords: string[];
}

interface SyncPanelProps {
  year: number;
  available: boolean;
  starting: boolean;
  running: boolean;
  sgpProgress: SgpSyncProgress | null;
  sgpError: string;
  onSgpStart: (options: SyncRequest) => void;
  onSgpCancel: () => void;
  connected: boolean;
  profile: PlayerProfile | null;
  onStart: (riotId: string, areaId: number, rule: ModeRuleForm) => void;
  onResume: (rule: ModeRuleForm) => void;
  onPause: () => void;
  onDetectExtension: () => void;
  status: string;
  progress: SyncProgress | null;
  errorCode: string | null;
  debugSample: RawDebugSample | null;
}

const defaults: ModeRuleForm = { queueIds: [2400], gameTypes: [], keywords: ['海克斯', 'mayhem', 'kiwi'] };

function readRule(): ModeRuleForm {
  try {
    const raw = localStorage.getItem('mayhemdps-mode-rule');
    if (!raw) return defaults;
    const value = JSON.parse(raw) as ModeRuleForm;
    return {
      queueIds: Array.isArray(value.queueIds) ? value.queueIds : defaults.queueIds,
      gameTypes: Array.isArray(value.gameTypes) ? value.gameTypes : defaults.gameTypes,
      keywords: Array.isArray(value.keywords) ? value.keywords : defaults.keywords,
    };
  } catch {
    return defaults;
  }
}

function parseNumbers(value: string): number[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map(Number)
    .filter((number) => Number.isFinite(number) && number > 0);
}

function openWeGame() {
  window.open('https://www.wegame.com.cn', '_blank', 'noopener');
}

export function SyncPanel(props: SyncPanelProps) {
  const [legacy, setLegacy] = useState(false);
  const [mainId, setMainId] = useState('');
  const [syncYear, setSyncYear] = useState(String(props.year));
  const [server, setServer] = useState('');
  const [queue, setQueue] = useState('2400');
  const [lockfile, setLockfile] = useState('');
  const sgp = props.sgpProgress;
  useEffect(() => setSyncYear(String(props.year)), [props.year]);

  const [riotId, setRiotId] = useState(props.profile?.riotId ?? '');
  const [areaId, setAreaId] = useState(props.profile?.areaId ?? 1);
  const [rule, setRule] = useState(readRule);
  const [queueIdsText, setQueueIdsText] = useState(() => rule.queueIds.join(', '));
  const [gameTypesText, setGameTypesText] = useState(() => rule.gameTypes.join(', '));
  const [keywordsText, setKeywordsText] = useState(() => rule.keywords.join(', '));

  useEffect(() => {
    setRiotId(props.profile?.riotId ?? '');
    setAreaId(props.profile?.areaId ?? 1);
  }, [props.profile?.profileKey]);

  useEffect(() => {
    localStorage.setItem('mayhemdps-mode-rule', JSON.stringify(rule));
  }, [rule]);

  useEffect(() => {
    setQueueIdsText(rule.queueIds.join(', '));
    setGameTypesText(rule.gameTypes.join(', '));
    setKeywordsText(rule.keywords.join(', '));
  }, [props.profile?.profileKey]);

  const progressPercent = props.progress?.phase === 'details'
    ? props.progress.detailsTotal > 0 ? Math.round((props.progress.detailsCompleted / props.progress.detailsTotal) * 100) : 0
    : props.progress ? Math.min(95, Math.round(props.progress.offset / (props.progress.offset + 20) * 100)) : 0;

  return (
    <section className="panel" aria-labelledby="sync-title">
      <div className="box-head">
        <h2 id="sync-title">同步战绩</h2>
        <div className="seg" role="group" aria-label="同步方式">
          <button aria-pressed={!legacy} onClick={() => setLegacy(false)}>SGP 本地</button>
          <button aria-pressed={legacy} onClick={() => setLegacy(true)}>WeGame 扩展</button>
        </div>
      </div>
      <div className="box-body grid gap-3">
        {!legacy ? <>
          <span className={`tag justify-self-start ${props.available ? 'blue' : ''}`}>
            {props.available ? '本地 SGP 已就绪' : '需在本地 dev 环境运行'}
          </span>
          <form className="grid gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (!props.available || props.running || props.starting) return;
            props.onSgpStart({ year: Number(syncYear), riotId: mainId, server, queueId: queue.trim() ? Number(queue) : 2400, lockfile });
          }}>
            <input className="w-full" aria-label="主 Riot ID" placeholder="主 Riot ID，留空则同步当前客户端账号"
              value={mainId} onChange={(e) => setMainId(e.target.value)} />
            <div className="flex gap-2">
              <input className="w-20 shrink-0" aria-label="同步年份" type="number" required min={2009} max={9999}
                value={syncYear} onChange={(e) => setSyncYear(e.target.value)} />
              <button className="primary flex-1" disabled={!props.available || props.running || props.starting}>开始同步</button>
              <button className="secondary" type="button" disabled={!props.running} onClick={props.onSgpCancel}>取消</button>
            </div>
            <details>
              <summary className="text-xs text-sub">高级选项：服务器、队列、lockfile</summary>
              <div className="mt-2 grid gap-2 text-xs text-sub">
                <label className="grid gap-1">服务器
                  <select value={server} onChange={(e) => setServer(e.target.value)}>
                    <option value="">自动识别</option>
                    {Object.entries(TENCENT_SGP_SERVERS).map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
                  </select>
                </label>
                <label className="grid gap-1">队列编号<input type="number" min={1} value={queue} onChange={(e) => setQueue(e.target.value)} /></label>
                <label className="grid gap-1">lockfile 路径<input value={lockfile} onChange={(e) => setLockfile(e.target.value)} /></label>
              </div>
            </details>
          </form>
          {!props.available && <p className="notice text-xs">在本机运行 <code>pnpm sync:sgp</code>，再点击「导入 JSON」。</p>}
          {sgp && <div className="grid gap-1 text-xs" role="status">
            <div>{sgp.message}</div>
            <progress className="h-1.5 w-full" max={100} value={sgp.phase === 'done' ? 100 : sgp.page ? Math.min(99, sgp.page / 40 * 100) : undefined} />
            <div className="text-sub">已读取 {sgp.fetchedCount} 条，命中海克斯 {sgp.matchedCount} 场，最早到 {sgp.earliestSeenMs ? formatBeijingDate(sgp.earliestSeenMs) : '—'}</div>
          </div>}
          {props.sgpError && <p role="alert" className="notice bad text-xs">{props.sgpError}</p>}
        </> : <>
          <span className={`tag justify-self-start ${props.connected ? 'blue' : ''}`}>
            扩展{props.connected ? '已连接' : '未检测到'}
          </span>
          <input className="w-full" value={riotId} onChange={(event) => setRiotId(event.target.value)} placeholder="Riot ID（昵称#标签）" aria-label="Riot ID" />
          <select className="w-full" value={areaId} onChange={(event) => setAreaId(Number(event.target.value))} aria-label="国服大区">
            {AREAS.map((area) => <option key={area.areaId} value={area.areaId}>{area.name}</option>)}
          </select>
          <div className="flex flex-wrap gap-2">
            <button className="primary flex-1" onClick={() => props.onStart(riotId, areaId, rule)}>开始同步</button>
            <button className="secondary" onClick={() => props.onResume(rule)}>继续断点</button>
            <button className="secondary" onClick={props.onPause}>暂停</button>
          </div>

          {!props.connected && (
            <details open className="notice text-xs">
              <summary>安装浏览器扩展</summary>
              <ol className="mt-2 ml-4 list-decimal space-y-1 text-ink">
                <li>运行 <code>pnpm build:extension</code>。</li>
                <li>打开 <code>chrome://extensions</code> 或 <code>edge://extensions</code>。</li>
                <li>开启开发者模式，点击“加载已解压的扩展程序”。</li>
                <li>选择项目中的 <code>apps/extension/dist</code> 文件夹。</li>
              </ol>
              <button className="secondary mt-3" onClick={props.onDetectExtension}>重新检测扩展</button>
            </details>
          )}

          {props.progress && (
            <div className="grid gap-1 rounded bg-well p-2 text-xs">
              <span>{props.progress.message}</span>
              <span className="text-faint">阶段 {props.progress.phase}，offset {props.progress.offset}</span>
              <progress className="h-1.5 w-full" max={100} value={progressPercent} />
              <span className="text-sub">
                已发现 {props.progress.mayhemFoundCount} 场，已补详情 {props.progress.detailsCompleted}/{props.progress.detailsTotal}，
                最早到 {props.progress.earliestSeenMs ? formatBeijingDate(props.progress.earliestSeenMs) : '—'}
              </span>
            </div>
          )}

          {props.errorCode === 'NOT_LOGGED_IN' && (
            <div className="notice grid gap-2 text-xs">
              WeGame 未登录或登录状态已失效。
              <button className="secondary justify-self-start" onClick={openWeGame}>打开 WeGame 登录</button>
            </div>
          )}
          {props.errorCode === 'VERIFY_REQUIRED' && (
            <div className="notice grid gap-2 text-xs">
              已暂停同步并保存断点。请在官方 WeGame 页面完成验证后继续。
              <button className="secondary justify-self-start" onClick={openWeGame}>前往 WeGame 验证</button>
            </div>
          )}
          {props.errorCode === 'HISTORY_HIDDEN' && (
            <div className="notice bad text-xs">目标账号已隐藏战绩，无法公开查询。</div>
          )}

          <details>
            <summary className="text-xs text-sub">接口字段校准与调试</summary>
            <div className="mt-2 grid gap-2 text-xs text-sub">
              <label className="grid gap-1">queueIds（逗号分隔）
                <input value={queueIdsText} onChange={(event) => {
                  setQueueIdsText(event.target.value);
                  setRule((current) => ({ ...current, queueIds: parseNumbers(event.target.value) }));
                }} />
              </label>
              <label className="grid gap-1">gameTypes（逗号分隔）
                <input value={gameTypesText} onChange={(event) => {
                  setGameTypesText(event.target.value);
                  setRule((current) => ({ ...current, gameTypes: parseNumbers(event.target.value) }));
                }} />
              </label>
              <label className="grid gap-1">keywords（逗号分隔）
                <input value={keywordsText} onChange={(event) => {
                  setKeywordsText(event.target.value);
                  setRule((current) => ({
                    ...current,
                    keywords: event.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                  }));
                }} />
              </label>
            </div>
            <pre className="mt-2 max-h-64 overflow-auto rounded bg-page p-2 text-[11px] text-sub">
              {props.debugSample ? JSON.stringify(props.debugSample, null, 2) : '等待扩展返回接口字段摘要。'}
            </pre>
          </details>
        </>}
        {props.status && <p className="text-xs text-sub">{props.status}</p>}
      </div>
    </section>
  );
}
