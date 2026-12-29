import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import https from 'node:https';
import {
  TENCENT_SGP_SERVERS,
  type SgpSyncProgress,
  getBeijingYearRange,
  parseSgpGameToMayhemMatch,
  resolveTencentSgpServerId,
  type ExportBundle,
  type MayhemMatch,
  type PlayerProfile,
} from '@mayhemdps/shared';

export interface SgpSyncOptions {
  year: number;
  riotId?: string;
  server?: string;
  queueId: number;
  lockfile?: string;
  signal?: AbortSignal;
}

export interface SgpSyncResult {
  bundle: ExportBundle;
  serverKey: string;
  serverName: string;
}

interface LcuCredentials {
  port: number;
  token: string;
  platformId?: string;
}

interface Entitlements {
  accessToken: string;
  issuer: string;
  subject: string;
  [key: string]: unknown;
}

interface CurrentSummoner {
  puuid: string;
  gameName?: string;
  tagLine?: string;
  displayName?: string;
}

const USER_AGENT = 'LeagueOfLegendsClient/14.13.596.7996 (rcp-be-lol-match-history)';
const PAGE_SIZE = 100;
const MAX_PAGES = 40;

function clientNotReadyMessage(processFound: boolean): string {
  if (processFound) {
    return '检测到 LeagueClientUx 正在运行，但未能读取 LCU 端口或 Token。客户端可能以管理员权限运行，请以管理员权限打开终端重试，或传入 --lockfile "<LOL安装目录>\\LeagueClient\\lockfile"。';
  }
  return '未检测到运行中的 LeagueClientUx。请先打开 LOL 客户端并登录到大厅，再运行此脚本。';
}

function readCredentialsFromLockfile(filePath: string): LcuCredentials {
  const content = readFileSync(filePath, 'utf8').trim();
  const [name, , portText, token, protocol] = content.split(':');
  if (!name || !portText || !token || protocol !== 'https') {
    throw new Error(`无法解析 LCU lockfile：${filePath}`);
  }
  const port = Number(portText);
  if (!Number.isInteger(port) || port <= 0) throw new Error('LCU lockfile 中的端口无效。');
  return { port, token };
}

function readCredentialsFromProcess(): LcuCredentials {
  if (process.platform !== 'win32') {
    throw new Error('自动读取 LCU 凭证目前仅支持 Windows，请使用 --lockfile 指定路径。');
  }

  let commandLine = '';
  try {
    commandLine = execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_Process -Filter "Name=\'LeagueClientUx.exe\'" | Select-Object -ExpandProperty CommandLine',
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    commandLine = '';
  }

  const port = commandLine.match(/--app-port=(\d+)/)?.[1];
  const token = commandLine.match(/--remoting-auth-token=([\w-]+)/)?.[1];
  const platformId = commandLine.match(/--rso_platform_id=([\w-]+)/)?.[1];
  if (port && token) return { port: Number(port), token, platformId };

  let processFound = false;
  try {
    const result = execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      'if (Get-Process -Name LeagueClientUx -ErrorAction SilentlyContinue) { "running" }',
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    processFound = result.trim() === 'running';
  } catch {
    processFound = false;
  }
  throw new Error(clientNotReadyMessage(processFound));
}

function readLcuCredentials(lockfile?: string): LcuCredentials {
  if (lockfile) return readCredentialsFromLockfile(isAbsolute(lockfile) ? lockfile : resolve(lockfile));
  return readCredentialsFromProcess();
}

interface RequestOptions {
  signal?: AbortSignal;
  basicToken?: string;
  bearerToken?: string;
  userAgent?: string;
}

function requestJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const target = new URL(url);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.basicToken) {
    headers.authorization = `Basic ${Buffer.from(`riot:${options.basicToken}`).toString('base64')}`;
  }
  if (options.bearerToken) headers.authorization = `Bearer ${options.bearerToken}`;
  if (options.userAgent) headers['user-agent'] = options.userAgent;

  return new Promise((resolveRequest, rejectRequest) => {
    const request = https.request({
      signal: options.signal,
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers,
      ...(target.hostname === '127.0.0.1' ? { rejectUnauthorized: false } : {}),
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('error', rejectRequest);
      response.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if ((response.statusCode ?? 0) < 200 || (response.statusCode ?? 0) >= 300) {
          rejectRequest(new Error(`请求 ${target.pathname} 失败（HTTP ${response.statusCode}）：${text.slice(0, 400)}`));
          return;
        }
        try {
          resolveRequest(JSON.parse(text) as T);
        } catch {
          rejectRequest(new Error(`请求 ${target.pathname} 返回了无法解析的 JSON。`));
        }
      });
    });
    request.setTimeout(30_000, () => request.destroy(new Error('请求超时（30 秒）。')));
    request.on('error', rejectRequest);
    request.end();
  });
}

function lcuUrl(port: number, endpoint: string): string {
  return `https://127.0.0.1:${port}${endpoint}`;
}

export function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim() || 'current-account';
}

function extractSgpGames(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object') return [];
  const body = raw as Record<string, unknown>;
  const data = body.data && typeof body.data === 'object'
    ? body.data as Record<string, unknown>
    : {};
  const candidate = body.games ?? body.matchHistoryGames ?? body.matches
    ?? data.games ?? data.matchHistoryGames ?? data.matches;
  return Array.isArray(candidate) ? candidate : [];
}

function readGameStart(game: unknown): number {
  const outer = game && typeof game === 'object' ? game as Record<string, unknown> : {};
  let jsonValue = outer.json;
  if (typeof jsonValue === 'string') {
    try {
      jsonValue = JSON.parse(jsonValue);
    } catch {
      jsonValue = outer;
    }
  }
  const json = jsonValue && typeof jsonValue === 'object'
    ? jsonValue as Record<string, unknown>
    : outer;
  const value = Number(json.gameStartTimestamp || json.gameCreation || 0);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value < 1e12 ? value * 1000 : value;
}

async function fetchGames(
  serverUrl: string,
  puuid: string,
  queueId: number,
  startIndex: number,
  accessToken: string,
  signal?: AbortSignal,
): Promise<unknown[]> {
  const url = new URL(
    `/match-history-query/v1/products/lol/player/${encodeURIComponent(puuid)}/SUMMARY`,
    serverUrl,
  );
  url.searchParams.set('startIndex', String(startIndex));
  url.searchParams.set('count', String(PAGE_SIZE));
  url.searchParams.set('tag', `q_${queueId}`);
  const response = await requestJson<unknown>(url.toString(), {
    signal,
    bearerToken: accessToken,
    userAgent: USER_AGENT,
  });
  return extractSgpGames(response);
}

async function resolveTarget(
  options: SgpSyncOptions,
  credentials: LcuCredentials,
  currentSummoner: CurrentSummoner,
): Promise<{ puuid: string; riotId: string }> {
  if (!options.riotId) {
    const gameName = currentSummoner.gameName ?? currentSummoner.displayName ?? 'LeaguePlayer';
    const tagLine = currentSummoner.tagLine;
    return {
      puuid: currentSummoner.puuid,
      riotId: tagLine ? `${gameName}#${tagLine}` : gameName,
    };
  }

  const separator = options.riotId.lastIndexOf('#');
  if (separator <= 0 || separator === options.riotId.length - 1) {
    throw new Error('--riot-id 请使用“昵称#标签”格式。');
  }
  const gameName = options.riotId.slice(0, separator).trim();
  const tagLine = options.riotId.slice(separator + 1).trim();
  const query = new URLSearchParams({ gameName, tagLine });
  let alias: Record<string, unknown>;
  try {
    alias = await requestJson<Record<string, unknown>>(
      lcuUrl(credentials.port, `/lol-summoner/v1/alias/lookup?${query.toString()}`),
      { basicToken: credentials.token, signal: options.signal },
    );
  } catch (error) {
    options.signal?.throwIfAborted();
    throw new Error(`无法在当前客户端解析 Riot ID ${options.riotId}：${(error as Error).message}`);
  }
  const data = alias.data && typeof alias.data === 'object'
    ? alias.data as Record<string, unknown>
    : alias;
  const puuid = String(data.puuid ?? '');
  if (!puuid) throw new Error(`当前客户端未找到 Riot ID ${options.riotId}。`);
  const resolvedName = String(data.gameName ?? gameName);
  const resolvedTag = String(data.tagLine ?? tagLine);
  return { puuid, riotId: `${resolvedName}#${resolvedTag}` };
}

export async function syncSgpMatches(
  options: SgpSyncOptions,
  onProgress?: (progress: SgpSyncProgress) => void,
): Promise<SgpSyncResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  let progress: SgpSyncProgress = {
    phase: 'credentials', page: 0, fetchedCount: 0, matchedCount: 0, earliestSeenMs: null,
    message: '正在读取当前 LOL 客户端临时凭证…',
  };
  function report(phase: SgpSyncProgress['phase'], message: string, counts?: Partial<SgpSyncProgress>) {
    progress = { ...progress, ...counts, phase, message };
    onProgress?.(progress);
  }
  onProgress?.(progress);
  const credentials = readLcuCredentials(options.lockfile);
  report('resolve', '正在解析账号和服务器…');
  const lcuOptions = { signal, basicToken: credentials.token };
  const [entitlements, currentSummoner] = await Promise.all([
    requestJson<Entitlements>(lcuUrl(credentials.port, '/entitlements/v1/token'), lcuOptions),
    requestJson<CurrentSummoner>(lcuUrl(credentials.port, '/lol-summoner/v1/current-summoner'), lcuOptions),
  ]);
  if (!entitlements.accessToken) throw new Error('LCU 未返回临时 SGP accessToken，请确认已登录客户端。');
  if (!currentSummoner.puuid) throw new Error('LCU 未返回当前账号 puuid，请确认已登录客户端。');

  const serverKey = resolveTencentSgpServerId(
    entitlements.issuer,
    options.server ?? credentials.platformId,
  );
  const server = TENCENT_SGP_SERVERS[serverKey];
  if (!server) throw new Error(`不支持 SGP 服务器：${serverKey}`);
  const target = await resolveTarget(options, credentials, currentSummoner);
  const profileKey = `${server.areaId}:${target.puuid}`;
  const profile: PlayerProfile = {
    profileKey,
    riotId: target.riotId,
    areaId: server.areaId,
    openid: target.puuid,
    summonerName: options.riotId ? target.riotId.split('#')[0] : currentSummoner.displayName,
    updatedAtMs: Date.now(),
  };
  const [yearStart, yearEnd] = getBeijingYearRange(options.year);
  const matchesByGameId = new Map<string, MayhemMatch>();
  let earliestSeenMs: number | null = null;
  let reachedYearStart = false;
  let reachedHistoryLimit = false;
  let nextOffset = 0;

  report('fetching', `账号：${profile.riotId} · ${server.name}`);
  report('fetching', `服务器：${serverKey}，正在拉取 ${options.year} 年队列 ${options.queueId}…`);

  for (let page = 0; page < MAX_PAGES; page += 1) {
    signal?.throwIfAborted();
    const games = await fetchGames(
      server.url,
      target.puuid,
      options.queueId,
      nextOffset,
      entitlements.accessToken,
      signal,
    );
    if (games.length === 0) {
      reachedHistoryLimit = true;
      report('fetching', `offset ${nextOffset}：没有更多对局。`);
      break;
    }

    const pageStartTimes = games.map(readGameStart).filter((value) => value > 0);
    const pageEarliest = pageStartTimes.length ? Math.min(...pageStartTimes) : null;
    if (pageEarliest !== null) {
      earliestSeenMs = earliestSeenMs === null ? pageEarliest : Math.min(earliestSeenMs, pageEarliest);
    }

    let addedThisPage = 0;
    for (const game of games) {
      const match = parseSgpGameToMayhemMatch(game, profileKey, server.areaId, target.puuid);
      if (!match || match.startTimeMs < yearStart || match.startTimeMs > yearEnd) continue;
      if (!matchesByGameId.has(match.gameId)) addedThisPage += 1;
      matchesByGameId.set(match.gameId, match);
    }
    report('fetching', `已读取 ${Math.min(nextOffset + games.length, (page + 1) * PAGE_SIZE)} 条，新增 ${addedThisPage} 场，累计 ${matchesByGameId.size} 场。`, {
      page: page + 1, fetchedCount: nextOffset + games.length, matchedCount: matchesByGameId.size, earliestSeenMs,
    });

    nextOffset += PAGE_SIZE;
    if (pageEarliest !== null && pageEarliest < yearStart) {
      reachedYearStart = true;
      break;
    }
    if (games.length < PAGE_SIZE || page === MAX_PAGES - 1) {
      reachedHistoryLimit = true;
      break;
    }
    await sleep(200, undefined, { signal });
  }

  const matches = [...matchesByGameId.values()].sort((left, right) => left.startTimeMs - right.startTimeMs);
  const checkpoint = {
    profileKey,
    targetYear: options.year,
    nextOffset,
    earliestSeenMs,
    reachedYearStart,
    reachedHistoryLimit,
    pendingDetailGameIds: [],
    lastSyncedAtMs: Date.now(),
  };
  const bundle: ExportBundle = {
    version: 1,
    exportedAtMs: Date.now(),
    profile,
    matches,
    checkpoint,
  };

  const firstMatch = matches[0];
  const lastMatch = matches.at(-1);
  report('done', `完成：${matches.length} 场，覆盖日期 ${firstMatch ? new Date(firstMatch.startTimeMs).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '—'} 至 ${lastMatch ? new Date(lastMatch.startTimeMs).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '—'}。`);
  return { bundle, serverKey, serverName: server.name };
}
