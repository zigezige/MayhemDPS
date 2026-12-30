import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildFriendMatcher,
  collectFrequentTeammates,
  computeFiveStackAwards,
  computeYearlySummary,
  parseFriendIdsInput,
  type ExportBundle,
  type SgpSyncProgress,
  getBeijingYear,
  type BridgeExtensionMessage,
  type MayhemMatch,
  type PlayerProfile,
  type RawDebugSample,
  type SyncCheckpoint,
} from '@mayhemdps/shared';
import type { ChampionInfo } from './services/champions';
import { getChampions } from './services/champions';
import * as database from './db';
import { HeaderBar } from './components/HeaderBar';
import { MatchTable } from './components/MatchTable';
import { SharePoster } from './components/SharePoster';
import { SquadFilterPanel } from './components/SquadFilterPanel';
import { cancelSgpSync, checkSgpLocalStatus, getSgpJob, startSgpSync, type SyncRequest } from './services/sgp-local';
import { ChampionRanking, SummaryDashboard } from './components/SummaryDashboard';
import { SyncPanel, type ModeRuleForm, type SyncProgress } from './components/SyncPanel';
import { pingExtension, send, subscribeBridge } from './services/bridge';
import { exportElementToPng, exportProfileToJson, parseImportedBundle } from './services/export';

export default function App() {
  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [matches, setMatches] = useState<MayhemMatch[]>([]);
  const [checkpoint, setCheckpoint] = useState<SyncCheckpoint | undefined>();
  const [year, setYear] = useState(new Date().getFullYear());
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [debugSample, setDebugSample] = useState<RawDebugSample | null>(null);
  const [champions, setChampions] = useState<Record<number, ChampionInfo>>({});
  const [busy, setBusy] = useState(false);
  const [fiveStackOnly, setFiveStackOnly] = useState(false);
  const [available, setAvailable] = useState(false);
  const [starting, setStarting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [sgpProgress, setSgpProgress] = useState<SgpSyncProgress | null>(null);
  const [sgpError, setSgpError] = useState('');
  const activeProfileKey = useRef<string | null>(null);

  useEffect(() => {
    setFiveStackOnly(false);
    activeProfileKey.current = profile?.profileKey ?? null;
  }, [profile?.profileKey]);

  useEffect(() => {
    void database.listProfiles().then((storedProfiles) => {
      setProfiles(storedProfiles);
      if (storedProfiles[0]) {
        activeProfileKey.current = storedProfiles[0].profileKey;
        setProfile(storedProfiles[0]);
      }
    });
    void pingExtension().then(setConnected);
    void getChampions().then(setChampions);
    return subscribeBridge((message) => {
      void handleBridgeMessage(message);
    });
  }, []);

  useEffect(() => {
    if (!profile) {
      setMatches([]);
      setCheckpoint(undefined);
      return;
    }
    activeProfileKey.current = profile.profileKey;
    void Promise.all([
      database.getMatchesByProfile(profile.profileKey),
      database.getCheckpoint(profile.profileKey),
    ]).then(([storedMatches, storedCheckpoint]) => {
      if (activeProfileKey.current !== profile.profileKey) return;
      setMatches(storedMatches);
      setCheckpoint(storedCheckpoint);
    });
  }, [profile?.profileKey]);

  const years = useMemo(() => [...new Set([
    year, new Date().getFullYear(),
    ...matches.map((match) => getBeijingYear(match.startTimeMs)),
  ])].sort((left, right) => right - left), [matches, year]);
  const friendIds = useMemo(() => parseFriendIdsInput(profile?.friendIds?.join('\n') ?? '', profile?.riotId).valid, [profile]);
  const friendMatcher = useMemo(() => profile ? buildFriendMatcher(matches, friendIds, profile) : null,
    [matches, friendIds, profile]);
  const frequentTeammates = useMemo(() => profile ? collectFrequentTeammates(matches, profile) : [], [matches, profile]);
  const yearMatches = useMemo(() => matches.filter((match) => match.profileKey === profile?.profileKey
    && getBeijingYear(match.startTimeMs) === year), [matches, profile?.profileKey, year]);
  const squadEvaluations = useMemo(() => new Map(friendMatcher
    ? yearMatches.map((match) => [match.id, friendMatcher.evaluateMatch(match)] as const) : []), [yearMatches, friendMatcher]);
  const missingTeammatesCount = useMemo(() => yearMatches.filter((match) =>
    !squadEvaluations.get(match.id)?.hasTeammateData).length, [yearMatches, squadEvaluations]);
  const fiveStacks = useMemo(() => yearMatches.filter((match) => squadEvaluations.get(match.id)?.isFiveStack),
    [yearMatches, squadEvaluations]);
  const activeMatches = useMemo(() => fiveStackOnly ? fiveStacks : yearMatches, [fiveStackOnly, fiveStacks, yearMatches]);
  const summary = useMemo(() => computeYearlySummary(activeMatches, year), [activeMatches, year]);
  const fiveStackAwards = useMemo(() => fiveStackOnly && profile
    ? computeFiveStackAwards(fiveStacks.map((match) => ({
      ...match, teammates: squadEvaluations.get(match.id)?.matchedTeammates,
    })), profile, friendMatcher?.puuidToLatestRiotId) : null, [fiveStackOnly, profile, fiveStacks, squadEvaluations, friendMatcher]);

  async function handleUpdateFriendIds(ids: string[]) {
    if (!profile) return;
    try {
      const updated = await database.updateProfileFriendIds(profile.profileKey, ids);
      if (!updated) return;
      setProfiles((list) => list.map((item) => item.profileKey === updated.profileKey ? updated : item));
      if (activeProfileKey.current === updated.profileKey) setProfile(updated);
    } catch (error) {
      setStatus(`好友保存失败：${(error as Error).message}`);
    }
  }

  useEffect(() => {
    let disposed = false;
    void checkSgpLocalStatus().then((local) => {
      if (disposed) return;
      setAvailable(local.available);
      if (local.running && local.activeJobId) setJobId(local.activeJobId);
    });
    return () => { disposed = true; };
  }, []);

  async function startLocal(options: SyncRequest) {
    setStarting(true);
    setSgpError('');
    setSgpProgress(null);
    setStatus('');
    try {
      setJobId((await startSgpSync(options)).jobId);
    } catch (error) {
      setSgpError((error as Error).message);
      const local = await checkSgpLocalStatus();
      if (local.running && local.activeJobId) setJobId(local.activeJobId);
    } finally {
      setStarting(false);
    }
  }

  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll(id: string) {
      try {
        const job = await getSgpJob(id, signal);
        if (signal.aborted) return;
        setSgpProgress(job.progress);
        if (job.state === 'running') {
          timer = window.setTimeout(() => void poll(id), 600);
          return;
        }
        if (job.state === 'completed' && job.result) {
          await saveBundle(job.result, true);
          if (job.result.checkpoint) setYear(job.result.checkpoint.targetYear);
        } else {
          setSgpProgress(null);
          if (job.state === 'cancelled') setStatus('已取消 SGP 同步。');
          else setSgpError(job.error ?? '同步失败。');
        }
      } catch (error) {
        if (signal.aborted) return;
        setSgpError((error as Error).message);
      }
      setJobId(null);
    }
    void poll(jobId);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [jobId]);

  async function refreshProfile(profileKey: string): Promise<void> {
    const [storedMatches, storedCheckpoint, storedProfiles] = await Promise.all([
      database.getMatchesByProfile(profileKey),
      database.getCheckpoint(profileKey),
      database.listProfiles(),
    ]);
    setProfiles(storedProfiles);
    if (activeProfileKey.current !== profileKey) return;
    setProfile(storedProfiles.find((item) => item.profileKey === profileKey) ?? null);
    setMatches(storedMatches);
    setCheckpoint(storedCheckpoint);
  }

  async function handleBridgeMessage(message: BridgeExtensionMessage): Promise<void> {
    const payload = message.payload ?? {};
    if (message.type === 'EXTENSION_READY') {
      setConnected(true);
      return;
    }
    if (message.type === 'PROFILE_FOUND' && payload.profile) {
      const foundProfile = payload.profile as PlayerProfile;
      activeProfileKey.current = foundProfile.profileKey;
      await database.upsertProfile(foundProfile);
      await refreshProfile(foundProfile.profileKey);
      return;
    }

    const returnedMatches = Array.isArray(payload.matches) ? payload.matches as MayhemMatch[] : [];
    const ownerKey = typeof payload.profileKey === 'string'
      ? payload.profileKey
      : returnedMatches[0]?.profileKey ?? activeProfileKey.current;
    if (message.type === 'MATCHES' && ownerKey && returnedMatches.length > 0) {
      await database.upsertMatches(ownerKey, returnedMatches);
      if (ownerKey === activeProfileKey.current) {
        setMatches(await database.getMatchesByProfile(ownerKey));
      }
      return;
    }

    if (message.type === 'CHECKPOINT' && payload.checkpoint) {
      const nextCheckpoint = payload.checkpoint as SyncCheckpoint;
      if (nextCheckpoint.profileKey) {
        await database.saveCheckpoint(nextCheckpoint);
        if (nextCheckpoint.profileKey === activeProfileKey.current) setCheckpoint(nextCheckpoint);
      }
      return;
    }
    if (message.type === 'SYNC_PROGRESS') {
      setProgress(payload as unknown as SyncProgress);
      setStatus(String(payload.message ?? ''));
      return;
    }
    if (message.type === 'SYNC_DEBUG_SAMPLE' && payload.sample) {
      setDebugSample(payload.sample as RawDebugSample);
      return;
    }
    if (message.type === 'SYNC_PAUSED') {
      setStatus('同步已暂停，断点已保存。');
      return;
    }
    if (message.type === 'SYNC_COMPLETED') {
      setStatus('同步完成。');
      setErrorCode(null);
      setProgress(null);
      if (ownerKey) await refreshProfile(ownerKey);
      return;
    }
    if (message.type === 'SYNC_ERROR') {
      setErrorCode(String(payload.code ?? 'UNKNOWN_ERROR'));
      setStatus(String(payload.message ?? '同步发生错误。'));
    }
  }

  function startSync(riotId: string, areaId: number, modeRule: ModeRuleForm): void {
    if (!connected) {
      setStatus('未检测到浏览器扩展：请先在扩展管理页加载 apps/extension/dist，并在 http://localhost:5173 刷新页面后重试。');
      return;
    }
    if (!riotId.trim()) {
      setStatus('请填写 Riot ID。');
      return;
    }
    const sameAccount = profile?.riotId === riotId.trim() && profile.areaId === areaId;
    setErrorCode(null);
    setStatus('正在连接 WeGame…');
    send('START_SYNC', {
      riotId,
      areaId,
      targetYear: year,
      ...(sameAccount ? {
        existingGameIds: matches.filter((match) => match.detailLoaded).map((match) => match.gameId),
        existingMatches: matches,
      } : {}),
      modeRule,
    });
  }

  function resumeSync(modeRule: ModeRuleForm): void {
    if (!connected) {
      setStatus('未检测到浏览器扩展：请先在扩展管理页加载 apps/extension/dist，并在 http://localhost:5173 刷新页面后重试。');
      return;
    }
    if (!profile || !checkpoint) {
      setStatus('当前档案没有可继续的同步断点。');
      return;
    }
    setErrorCode(null);
    send('RESUME_SYNC', {
      riotId: profile.riotId,
      areaId: profile.areaId,
      targetYear: checkpoint.targetYear,
      checkpoint,
      existingGameIds: matches.filter((match) => match.detailLoaded).map((match) => match.gameId),
      existingMatches: matches,
      modeRule,
    });
  }

  async function saveBundle(bundle: ExportBundle, localSync: boolean) {
    const storedProfiles = await database.listProfiles();
    const importedRiotId = bundle.profile.riotId.trim().toLowerCase();
    const targetProfile = storedProfiles.find((stored) =>
      stored.profileKey === bundle.profile.profileKey
      || (stored.areaId === bundle.profile.areaId
        && stored.riotId.trim().toLowerCase() === importedRiotId),
    ) ?? bundle.profile;
    const isMerge = targetProfile.profileKey !== bundle.profile.profileKey
      || storedProfiles.some((stored) => stored.profileKey === targetProfile.profileKey);

    const incomingIds = bundle.profile.friendIds;
    const friendIds = Array.isArray(incomingIds) && incomingIds.length
      ? parseFriendIdsInput(incomingIds.join('\n'), targetProfile.riotId).valid : undefined;
    await database.upsertProfile({
      ...(targetProfile.profileKey === bundle.profile.profileKey ? bundle.profile : targetProfile),
      friendIds: friendIds?.length ? friendIds : undefined,
    });
    const remappedMatches = bundle.matches.map((match) => ({
      ...match,
      profileKey: targetProfile.profileKey,
      id: `${targetProfile.profileKey}::${match.gameId}`,
    }));
    await database.upsertMatches(targetProfile.profileKey, remappedMatches);

    const existingCheckpoint = await database.getCheckpoint(targetProfile.profileKey);
    const importedCheckpoint = bundle.checkpoint
      ? { ...bundle.checkpoint, profileKey: targetProfile.profileKey }
      : undefined;
    let mergedCheckpoint = importedCheckpoint ?? existingCheckpoint;
    if (!localSync && existingCheckpoint && importedCheckpoint
      && existingCheckpoint.targetYear === importedCheckpoint.targetYear) {
      const earliestValues = [existingCheckpoint.earliestSeenMs, importedCheckpoint.earliestSeenMs]
        .filter((value): value is number => value !== null);
      const reachedYearStart = existingCheckpoint.reachedYearStart || importedCheckpoint.reachedYearStart;
      mergedCheckpoint = {
        ...existingCheckpoint,
        nextOffset: Math.max(existingCheckpoint.nextOffset, importedCheckpoint.nextOffset),
        earliestSeenMs: earliestValues.length ? Math.min(...earliestValues) : null,
        reachedYearStart,
        reachedHistoryLimit: reachedYearStart
          ? false
          : existingCheckpoint.reachedHistoryLimit || importedCheckpoint.reachedHistoryLimit,
        pendingDetailGameIds: [...new Set([
          ...existingCheckpoint.pendingDetailGameIds,
          ...importedCheckpoint.pendingDetailGameIds,
        ])],
        lastSyncedAtMs: Math.max(existingCheckpoint.lastSyncedAtMs, importedCheckpoint.lastSyncedAtMs),
      };
    }
    if (mergedCheckpoint) await database.saveCheckpoint(mergedCheckpoint);
    activeProfileKey.current = targetProfile.profileKey;
    await refreshProfile(targetProfile.profileKey);
    if (!localSync) setStatus(`${isMerge ? '已合并到已有档案' : '已导入新档案'}「${targetProfile.riotId}」，处理 ${remappedMatches.length} 场对局。`);
  }

  async function importJson(): Promise<void> {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy(true);
      try {
        const bundle = parseImportedBundle(await file.text());
        await saveBundle(bundle, false);
      } catch (error) {
        setStatus(`导入失败：${(error as Error).message}`);
      } finally {
        setBusy(false);
      }
    };
    input.click();
  }

  async function exportJson(): Promise<void> {
    if (!profile) return;
    setBusy(true);
    try {
      exportProfileToJson(profile, matches, checkpoint ?? null);
    } catch (error) {
      setStatus(`JSON 导出失败：${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function exportPng(): Promise<void> {
    const poster = document.querySelector<HTMLElement>('#share-poster');
    if (!poster) return;
    setBusy(true);
    try {
      const safeRiotId = profile?.riotId.replace(/[\\/:*?"<>|]/g, '_') ?? 'profile';
      await exportElementToPng(poster, `MayhemDPS-${safeRiotId}-${year}${fiveStackOnly ? '-5stack' : ''}.png`);
    } catch (error) {
      setStatus(`PNG 导出失败：${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCurrentProfile(): Promise<void> {
    if (!profile || !window.confirm(`确定删除 ${profile.riotId} 及其本地对局记录吗？`)) return;
    await database.deleteProfile(profile.profileKey);
    const remaining = await database.listProfiles();
    activeProfileKey.current = remaining[0]?.profileKey ?? null;
    setProfiles(remaining);
    setProfile(remaining[0] ?? null);
    setMatches([]);
    setCheckpoint(undefined);
  }

  const hasProfile = Boolean(profile && friendMatcher);

  return (
    <main className="op-shell">
      <HeaderBar
        profiles={profiles}
        current={profile}
        onSelect={(profileKey) => {
          activeProfileKey.current = profileKey;
          setProfile(profiles.find((item) => item.profileKey === profileKey) ?? null);
        }}
        onDelete={() => void deleteCurrentProfile()}
        year={year}
        onYear={setYear}
        years={years}
        onImport={() => void importJson()}
        onExport={() => void exportJson()}
        onPng={() => void exportPng()}
        busy={busy}
      />
      <div className="op-layout">
        <aside className="op-side">
          {profile && friendMatcher && <ChampionRanking summary={summary} champions={champions} />}
          {profile && friendMatcher && (
            <SquadFilterPanel key={profile.profileKey} selfRiotId={profile.riotId} friendIds={friendIds}
              linkedAliases={friendMatcher.linkedAliasesByFriendId} frequent={frequentTeammates}
              total={yearMatches.length} fiveStackCount={fiveStacks.length} missingTeammatesCount={missingTeammatesCount}
              fiveStackOnly={fiveStackOnly} onMode={setFiveStackOnly} onUpdate={handleUpdateFriendIds} />
          )}
          <SyncPanel
            year={year}
            available={available}
            starting={starting}
            running={Boolean(jobId)}
            sgpProgress={sgpProgress}
            sgpError={sgpError}
            onSgpStart={startLocal}
            onSgpCancel={() => void cancelSgpSync().catch((error: Error) => setSgpError(error.message))}
            connected={connected}
            profile={profile}
            onStart={startSync}
            onResume={resumeSync}
            onPause={() => send('PAUSE_SYNC')}
            onDetectExtension={() => void pingExtension().then(setConnected)}
            status={status}
            progress={progress}
            errorCode={errorCode}
            debugSample={debugSample}
          />
        </aside>
        <div className="op-main">
          {!hasProfile && (
            <section className="panel px-6 py-12 text-center">
              <h2 className="text-base font-bold">还没有档案</h2>
              <p className="mt-2 text-sub">登录 LOL 客户端后在左侧开始同步，或导入已有的 JSON 档案。</p>
              <button className="primary mt-4" onClick={() => void importJson()} disabled={busy}>导入 JSON</button>
            </section>
          )}
          {profile && friendMatcher && (
            <SummaryDashboard fiveStackOnly={fiveStackOnly} awards={fiveStackAwards} summary={summary} year={year} checkpoint={checkpoint} champions={champions} />
          )}
          {profile && friendMatcher && <MatchTable
            key={`${profile.profileKey}:${year}:${fiveStackOnly}`}
            matches={activeMatches}
            squadEvaluations={squadEvaluations}
            champions={champions}
            onToggle={(match) => {
              void database.setMatchExcluded(profile.profileKey, match.gameId, !match.excluded)
                .then(() => database.getMatchesByProfile(profile.profileKey))
                .then(setMatches);
            }}
            onBulk={(gameIds, excluded) => {
              void database.bulkSetMatchesExcluded(profile.profileKey, gameIds, excluded)
                .then(() => database.getMatchesByProfile(profile.profileKey))
                .then(setMatches);
            }}
            onBulkUpdate={(updates) => {
              void database.bulkUpdateMatchesExcluded(profile.profileKey, updates)
                .then(() => database.getMatchesByProfile(profile.profileKey))
                .then(setMatches);
            }}
          />}
        </div>
      </div>
      {profile && friendMatcher && (
        <SharePoster fiveStackOnly={fiveStackOnly} awards={fiveStackAwards} profile={profile} year={year} summary={summary} champions={champions} />
      )}
    </main>
  );
}
