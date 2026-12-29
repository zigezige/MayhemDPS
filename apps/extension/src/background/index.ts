import {
  extractSearchPlayers,
  getAreaName,
  getBeijingYearRange,
  parseBattleDetailResponse,
  parseBattleListResponse,
  parseSearchPlayerResponse,
  readWeGameTimestamp,
  summarizeRawPayload,
  type MayhemMatch,
  type PlayerProfile,
  type SyncCheckpoint,
  type WeGameModeRule,
} from '@mayhemdps/shared';
import { callWeGame, WeGameApiError } from './wegame-client';

const namespace = 'mayhemdps-bridge-v1';
const defaultModeRule: WeGameModeRule = {
  queueIds: [2400],
  gameTypes: [],
  keywords: ['海克斯', 'mayhem', 'kiwi'],
};

interface BridgeRequest {
  namespace: string;
  type: string;
  requestId: string;
  payload?: Record<string, unknown>;
}

interface SyncJob {
  controller: AbortController;
  requestId: string;
  profile: PlayerProfile | null;
  targetYear: number;
  checkpoint: SyncCheckpoint | null;
  mayhemFoundCount: number;
  detailsCompleted: number;
  detailsTotal: number;
}

const jobsByTab = new Map<number, SyncJob>();

function postToTab(tabId: number, type: string, payload: Record<string, unknown> = {}, requestId?: string): void {
  void chrome.tabs.sendMessage(tabId, { namespace, type, payload, requestId }).catch(() => undefined);
}

function sendDebug(
  tabId: number,
  job: SyncJob,
  endpoint: string,
  raw: unknown,
  requestPayload?: Record<string, unknown>,
): void {
  const summary = summarizeRawPayload(endpoint, raw);
  if (requestPayload) summary.requestPayload = requestPayload;
  postToTab(tabId, 'SYNC_DEBUG_SAMPLE', {
    sample: {
      endpoint,
      summary,
      sample: raw,
      atMs: Date.now(),
    },
  }, job.requestId);
}

function sendCheckpoint(tabId: number, job: SyncJob): void {
  if (!job.profile || !job.checkpoint) return;
  postToTab(tabId, 'CHECKPOINT', { checkpoint: job.checkpoint }, job.requestId);
}

function sendProgress(tabId: number, job: SyncJob, phase: string, offset: number, message: string): void {
  postToTab(tabId, 'SYNC_PROGRESS', {
    phase,
    offset,
    mayhemFoundCount: job.mayhemFoundCount,
    detailsCompleted: job.detailsCompleted,
    detailsTotal: job.detailsTotal,
    earliestSeenMs: job.checkpoint?.earliestSeenMs ?? null,
    message,
  }, job.requestId);
}

chrome.runtime.onMessage.addListener((message: BridgeRequest, sender, sendResponse) => {
  if (message?.namespace !== namespace) return false;

  if (message.type === 'CHECK_WEGAME_LOGIN' && !sender.tab?.id) {
    void callWeGame('SearchPlayer', { nickname: 'MayhemDPS', from_src: 'lol_helper' })
      .then(() => sendResponse({ namespace, type: 'LOGIN_STATUS', payload: { loggedIn: true } }))
      .catch((error: unknown) => sendResponse({
        namespace,
        type: 'LOGIN_STATUS',
        payload: { loggedIn: (error as WeGameApiError).code !== 'NOT_LOGGED_IN' },
      }));
    return true;
  }

  const tabId = sender.tab?.id;
  if (tabId === undefined) return false;
  void handleTabMessage(tabId, message);
  return false;
});

async function checkLogin(tabId: number, requestId: string): Promise<void> {
  try {
    await callWeGame('SearchPlayer', { nickname: 'MayhemDPS', from_src: 'lol_helper' });
    postToTab(tabId, 'LOGIN_STATUS', { loggedIn: true }, requestId);
  } catch (error) {
    postToTab(tabId, 'LOGIN_STATUS', {
      loggedIn: (error as WeGameApiError).code !== 'NOT_LOGGED_IN',
    }, requestId);
  }
}

async function handleTabMessage(tabId: number, message: BridgeRequest): Promise<void> {
  const payload = message.payload ?? {};
  switch (message.type) {
    case 'PING':
      postToTab(tabId, 'PONG', {}, message.requestId);
      return;
    case 'CHECK_WEGAME_LOGIN':
      await checkLogin(tabId, message.requestId);
      return;
    case 'PAUSE_SYNC': {
      const job = jobsByTab.get(tabId);
      if (job) job.controller.abort();
      return;
    }
    case 'START_SYNC':
      await runSync(tabId, message.requestId, payload, false);
      return;
    case 'RESUME_SYNC':
      await runSync(tabId, message.requestId, payload, true);
      return;
    default:
      return;
  }
}

function parseRule(value: unknown): WeGameModeRule {
  if (!value || typeof value !== 'object') return defaultModeRule;
  const rule = value as Partial<WeGameModeRule>;
  return {
    queueIds: Array.isArray(rule.queueIds) ? rule.queueIds : defaultModeRule.queueIds,
    gameTypes: Array.isArray(rule.gameTypes) ? rule.gameTypes : defaultModeRule.gameTypes,
    keywords: Array.isArray(rule.keywords) ? rule.keywords : defaultModeRule.keywords,
  };
}

async function loadSearchProfile(
  tabId: number,
  job: SyncJob,
  riotId: string,
  areaId: number,
): Promise<PlayerProfile> {
  const trimmedRiotId = riotId.trim();
  const rawResponses: unknown[] = [];
  const query = async (nickname: string): Promise<unknown | null> => {
    try {
      const raw = await callWeGame('SearchPlayer', {
        nickname,
        from_src: 'lol_helper',
      }, job.controller.signal);
      rawResponses.push(raw);
      sendDebug(tabId, job, 'SearchPlayer', raw, {
        nickname,
        from_src: 'lol_helper',
      });
      return raw;
    } catch (error) {
      if (error instanceof WeGameApiError && error.code === 'PLAYER_NOT_FOUND') return null;
      throw error;
    }
  };

  let raw = await query(trimmedRiotId);
  let profile = raw ? parseSearchPlayerResponse(raw, areaId, trimmedRiotId) : null;
  if (!profile && trimmedRiotId.includes('#')) {
    const nickname = trimmedRiotId.slice(0, trimmedRiotId.indexOf('#')).trim();
    if (nickname) {
      raw = await query(nickname);
      profile = raw ? parseSearchPlayerResponse(raw, areaId, trimmedRiotId) : null;
    }
  }

  if (!profile) {
    const otherAreas = [...new Set(rawResponses.flatMap((response) =>
      extractSearchPlayers(response)
        .map((player) => player.area)
        .filter((foundArea) => foundArea !== areaId),
    ))].map(getAreaName);
    const targetAreaName = getAreaName(areaId);
    const message = otherAreas.length > 0
      ? `在 ${targetAreaName} 未找到该角色，但在以下大区找到同名角色：${otherAreas.join('、')}，请核对大区后重试。`
      : '未找到该 Riot ID，请确认昵称或是否已在 WeGame 登录。';
    throw new WeGameApiError('PLAYER_NOT_FOUND', message);
  }

  job.profile = profile;
  postToTab(tabId, 'PROFILE_FOUND', { profile }, job.requestId);
  return profile;
}

async function syncDetails(
  tabId: number,
  job: SyncJob,
  profile: PlayerProfile,
  matches: MayhemMatch[],
  existingIds: Set<string>,
): Promise<void> {
  const checkpoint = job.checkpoint!;
  const byGameId = new Map(matches.map((match) => [match.gameId, match]));
  const pendingIds = [...checkpoint.pendingDetailGameIds];
  let addedPendingCount = 0;
  for (const match of matches) {
    if (match.startTimeMs >= getBeijingYearRange(job.targetYear)[0]
      && !match.detailLoaded
      && !existingIds.has(match.gameId)
      && !pendingIds.includes(match.gameId)) {
      pendingIds.push(match.gameId);
      addedPendingCount += 1;
    }
  }

  job.detailsTotal += addedPendingCount;
  checkpoint.pendingDetailGameIds = [...pendingIds];
  for (const gameId of pendingIds) {
    if (job.controller.signal.aborted) throw new DOMException('Sync paused', 'AbortError');
    const match = byGameId.get(gameId);
    if (!match) continue;
    sendProgress(tabId, job, 'details', checkpoint.nextOffset, `正在补拉详情 ${job.detailsCompleted + 1}/${job.detailsTotal}`);
    const raw = await callWeGame('GetBattleDetail', {
      account_type: 2,
      area: profile.areaId,
      id: profile.openid,
      from_src: 'lol_helper',
      game_id: gameId,
    }, job.controller.signal);
    sendDebug(tabId, job, 'GetBattleDetail', raw, {
      account_type: 2,
      area: profile.areaId,
      id: profile.openid,
      from_src: 'lol_helper',
      game_id: gameId,
    });
    const detail = parseBattleDetailResponse(raw, match, profile);
    postToTab(tabId, 'MATCHES', { profileKey: profile.profileKey, matches: [detail] }, job.requestId);
    checkpoint.pendingDetailGameIds = checkpoint.pendingDetailGameIds.filter((id) => id !== gameId);
    existingIds.add(gameId);
    checkpoint.lastSyncedAtMs = Date.now();
    job.detailsCompleted += 1;
    sendCheckpoint(tabId, job);
    sendProgress(tabId, job, 'details', checkpoint.nextOffset, `已补拉 ${job.detailsCompleted}/${job.detailsTotal} 条详情`);
  }
}

async function runSync(
  tabId: number,
  requestId: string,
  payload: Record<string, unknown>,
  resume: boolean,
): Promise<void> {
  const previousJob = jobsByTab.get(tabId);
  previousJob?.controller.abort();
  const checkpointInput = payload.checkpoint as SyncCheckpoint | undefined;
  const targetYear = Number(payload.targetYear ?? checkpointInput?.targetYear ?? new Date().getFullYear());
  const job: SyncJob = {
    controller: new AbortController(),
    requestId,
    profile: null,
    targetYear,
    checkpoint: null,
    mayhemFoundCount: 0,
    detailsCompleted: 0,
    detailsTotal: 0,
  };
  jobsByTab.set(tabId, job);

  try {
    const riotId = String(payload.riotId ?? '');
    const areaId = Number(payload.areaId);
    const profile = await loadSearchProfile(tabId, job, riotId, areaId);
    const checkpoint = resume && checkpointInput?.profileKey === profile.profileKey
      ? { ...checkpointInput, pendingDetailGameIds: [...checkpointInput.pendingDetailGameIds] }
      : {
          profileKey: profile.profileKey,
          targetYear,
          nextOffset: 0,
          earliestSeenMs: null,
          reachedYearStart: false,
          reachedHistoryLimit: false,
          pendingDetailGameIds: [],
          lastSyncedAtMs: Date.now(),
        } satisfies SyncCheckpoint;
    job.checkpoint = checkpoint;

    const modeRule = parseRule(payload.modeRule);
    const accumulated: MayhemMatch[] = (Array.isArray(payload.existingMatches)
      ? payload.existingMatches as MayhemMatch[]
      : []).filter((match) => match.profileKey === profile.profileKey);
    const suppliedIds = new Set(Array.isArray(payload.existingGameIds) ? payload.existingGameIds as string[] : []);
    const existingIds = new Set(accumulated
      .filter((match) => match.detailLoaded && suppliedIds.has(match.gameId))
      .map((match) => match.gameId));
    job.detailsTotal = checkpoint.pendingDetailGameIds.length;
    await syncDetails(tabId, job, profile, accumulated, existingIds);

    const yearStart = getBeijingYearRange(targetYear)[0];
    let pageSize = 10;
    while (!checkpoint.reachedYearStart && !checkpoint.reachedHistoryLimit) {
      if (job.controller.signal.aborted) throw new DOMException('Sync paused', 'AbortError');
      sendProgress(tabId, job, 'list', checkpoint.nextOffset, `正在读取对局列表，offset ${checkpoint.nextOffset}`);
      const listPayload: Record<string, unknown> = {
        account_type: 2,
        area: profile.areaId,
        id: profile.openid,
        from_src: 'lol_helper',
        offset: checkpoint.nextOffset,
        count: pageSize,
      };
      let raw: unknown;
      try {
        raw = await callWeGame('GetBattleList', listPayload, job.controller.signal);
      } catch (error) {
        const apiError = error as WeGameApiError;
        const isFirstPageResultFail = checkpoint.nextOffset === 0
          && (apiError.rawCode === '8000002' || apiError.message.includes('8000002'));
        if (!isFirstPageResultFail) throw error;
        pageSize = 8;
        listPayload.count = pageSize;
        raw = await callWeGame('GetBattleList', listPayload, job.controller.signal);
      }
      sendDebug(tabId, job, 'GetBattleList', raw, listPayload);
      const batch = parseBattleListResponse(raw, profile.profileKey, profile.areaId, modeRule);
      const rawRecord = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
      const dataRecord = rawRecord.data && typeof rawRecord.data === 'object'
        ? rawRecord.data as Record<string, unknown>
        : {};
      const list = rawRecord.battles
        ?? dataRecord.battles
        ?? rawRecord.battle_list
        ?? dataRecord.battle_list
        ?? rawRecord.list
        ?? dataRecord.list
        ?? rawRecord.games
        ?? dataRecord.games;
      const rawList = Array.isArray(list) ? list : [];
      const rawCount = rawList.length;
      if (rawCount === 0) {
        checkpoint.reachedHistoryLimit = true;
        checkpoint.lastSyncedAtMs = Date.now();
        sendCheckpoint(tabId, job);
        break;
      }

      accumulated.push(...batch);
      job.mayhemFoundCount += batch.length;
      postToTab(tabId, 'MATCHES', { profileKey: profile.profileKey, matches: batch }, requestId);
      const times = rawList
        .map((entry) => {
          const battle = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
          return readWeGameTimestamp(
            battle.start_time ?? battle.game_start_time ?? battle.startTime ?? battle.game_start_timestamp,
          );
        })
        .filter((time) => time > 0);
      const earliestBatchTime = times.length ? Math.min(...times) : null;
      if (earliestBatchTime !== null) {
        checkpoint.earliestSeenMs = checkpoint.earliestSeenMs === null
          ? earliestBatchTime
          : Math.min(checkpoint.earliestSeenMs, earliestBatchTime);
      }
      if (earliestBatchTime !== null && earliestBatchTime < yearStart) checkpoint.reachedYearStart = true;
      checkpoint.nextOffset += rawCount;
      checkpoint.lastSyncedAtMs = Date.now();

      await syncDetails(tabId, job, profile, batch, existingIds);
      sendCheckpoint(tabId, job);
      sendProgress(tabId, job, 'list', checkpoint.nextOffset, `已发现 ${job.mayhemFoundCount} 场海克斯对局`);
      if (rawCount < pageSize) checkpoint.reachedHistoryLimit = true;
    }

    sendCheckpoint(tabId, job);
    postToTab(tabId, 'SYNC_COMPLETED', {
      profileKey: profile.profileKey,
      checkpoint,
      mayhemFoundCount: job.mayhemFoundCount,
      detailsCompleted: job.detailsCompleted,
    }, requestId);
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      sendCheckpoint(tabId, job);
      postToTab(tabId, 'SYNC_PAUSED', {
        profileKey: job.profile?.profileKey,
        checkpoint: job.checkpoint,
      }, requestId);
      return;
    }
    const apiError = error instanceof WeGameApiError
      ? error
      : new WeGameApiError('UNKNOWN_ERROR', (error as Error).message);
    if (apiError.raw !== undefined && apiError.endpoint) {
      sendDebug(tabId, job, apiError.endpoint, apiError.raw, apiError.requestPayload);
    }
    sendCheckpoint(tabId, job);
    postToTab(tabId, 'SYNC_ERROR', {
      code: apiError.code,
      message: apiError.message,
      profileKey: job.profile?.profileKey,
      checkpoint: job.checkpoint,
    }, requestId);
  } finally {
    if (jobsByTab.get(tabId) === job) jobsByTab.delete(tabId);
  }
}
