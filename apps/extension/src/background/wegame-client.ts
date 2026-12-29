export type WeGameErrorCode =
  | 'NOT_LOGGED_IN'
  | 'VERIFY_REQUIRED'
  | 'HISTORY_HIDDEN'
  | 'PLAYER_NOT_FOUND'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

interface WeGameErrorMetadata {
  raw?: unknown;
  endpoint?: string;
  requestPayload?: Record<string, unknown>;
  rawCode?: string;
}

interface FetchResult {
  ok: boolean;
  status: number;
  text: string;
  networkError?: boolean;
}

export class WeGameApiError extends Error {
  readonly raw?: unknown;
  readonly endpoint?: string;
  readonly requestPayload?: Record<string, unknown>;
  readonly rawCode?: string;

  constructor(
    public readonly code: WeGameErrorCode,
    message: string,
    metadata: WeGameErrorMetadata = {},
  ) {
    super(message);
    this.name = 'WeGameApiError';
    this.raw = metadata.raw;
    this.endpoint = metadata.endpoint;
    this.requestPayload = metadata.requestPayload;
    this.rawCode = metadata.rawCode;
  }
}

const apiBase = 'https://www.wegame.com.cn/api/v1/wegame.pallas.game.LolBattle/';
let nextAllowedAt = 0;

async function waitBeforeRequest(signal?: AbortSignal): Promise<void> {
  const waitMs = Math.max(0, nextAllowedAt - Date.now());
  if (waitMs === 0) return;

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(resolve, waitMs);
    const abort = () => {
      clearTimeout(timeout);
      reject(new DOMException('Sync paused', 'AbortError'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

async function fetchViaWeGameTab(
  endpoint: string,
  requestBody: string,
  signal?: AbortSignal,
): Promise<FetchResult | null> {
  if (signal?.aborted) throw new DOMException('Sync paused', 'AbortError');

  let tabs: chrome.tabs.Tab[];
  try {
    tabs = await chrome.tabs.query({ url: 'https://www.wegame.com.cn/*' });
  } catch {
    return null;
  }
  const tab = tabs.find((candidate) => candidate.status === 'complete') ?? tabs[0];
  if (tab?.id === undefined) return null;

  try {
    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async (path: string, body: string): Promise<FetchResult> => {
        try {
          const response = await window.fetch(path, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'content-type': 'application/json',
              'trpc-caller': 'wegame.pallas.web.LolBattle',
            },
            body,
          });
          return {
            ok: response.ok,
            status: response.status,
            text: await response.text(),
          };
        } catch {
          return { ok: false, status: 0, text: '', networkError: true };
        }
      },
      args: [`/api/v1/wegame.pallas.game.LolBattle/${endpoint}`, requestBody],
    });
    if (signal?.aborted) throw new DOMException('Sync paused', 'AbortError');
    const result = injected[0]?.result as FetchResult | undefined;
    return result && !result.networkError ? result : null;
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    return null;
  }
}

async function fetchViaServiceWorker(
  endpoint: string,
  requestBody: string,
  signal?: AbortSignal,
): Promise<FetchResult> {
  const response = await fetch(`${apiBase}${endpoint}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      'trpc-caller': 'wegame.pallas.web.LolBattle',
    },
    body: requestBody,
    signal,
  });
  return {
    ok: response.ok,
    status: response.status,
    text: await response.text(),
  };
}

function parseResponseBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function classifyApiError(
  raw: unknown,
  metadata: Omit<WeGameErrorMetadata, 'rawCode'>,
): WeGameApiError | null {
  const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result = body.result && typeof body.result === 'object'
    ? body.result as Record<string, unknown>
    : {};
  const hasResultCode = Object.prototype.hasOwnProperty.call(result, 'error_code');
  const rawCode = String(hasResultCode
    ? result.error_code
    : body.code ?? body.err_code ?? body.error_code ?? '');
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const error = (code: WeGameErrorCode, message: string) => new WeGameApiError(code, message, {
    ...metadata,
    raw,
    ...(rawCode ? { rawCode } : {}),
  });

  if (hasResultCode && rawCode === '0') return null;
  if (rawCode === '8000102') {
    return error('NOT_LOGGED_IN', '登录状态已失效，请在 WeGame 页面重新登录。');
  }
  if (['8000022', '8000120', '8000103'].includes(rawCode)) {
    return error('VERIFY_REQUIRED', '需要人机校验或触发限流，请先在 WeGame 页面刷新/验证后继续同步。');
  }
  if (rawCode === '8000002') {
    return error('UNKNOWN_ERROR', 'WeGame 战绩列表返回 ResultFail（错误码 8000002），请确认已在 WeGame 标签页登录并刷新 WeGame 页面后重试。');
  }
  if (['8000009', '8000021'].includes(rawCode)
    || text.includes('WG_COMM_ERR_USER_CONFIG_LIMIT')
    || /隐藏战绩|不公开/.test(text)) {
    return error('HISTORY_HIDDEN', '目标召唤师设置了战绩隐私权限，无法公开查询。');
  }
  if (rawCode === '8000004') {
    return error('PLAYER_NOT_FOUND', '当前大区没有查询到角色，请核对昵称或更换大区重试。');
  }
  if (rawCode === '8000101') {
    return error('UNKNOWN_ERROR', 'WeGame 接口参数被拒绝（错误码 8000101）。');
  }
  if (hasResultCode && rawCode !== '0') {
    const message = String(result.error_message ?? `WeGame 接口返回错误码 ${rawCode}。`);
    return error('UNKNOWN_ERROR', `${message}（错误码 ${rawCode}）`);
  }
  if (/验证|人机|频繁|验证码/.test(text)) {
    return error('VERIFY_REQUIRED', '需要人机校验或触发限流，请先在 WeGame 页面刷新/验证后继续同步。');
  }
  return null;
}

export async function callWeGame(
  endpoint: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  await waitBeforeRequest(signal);
  if (signal?.aborted) throw new DOMException('Sync paused', 'AbortError');
  nextAllowedAt = Date.now() + 900 + Math.floor(Math.random() * 400);

  const requestBody = JSON.stringify(payload);
  const metadata = { endpoint, requestPayload: payload };
  let response: FetchResult | null = await fetchViaWeGameTab(endpoint, requestBody, signal);
  if (signal?.aborted) throw new DOMException('Sync paused', 'AbortError');

  if (!response) {
    try {
      response = await fetchViaServiceWorker(endpoint, requestBody, signal);
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw error;
      throw new WeGameApiError('NETWORK_ERROR', 'WeGame 网络请求失败。', metadata);
    }
  }
  if (signal?.aborted) throw new DOMException('Sync paused', 'AbortError');

  const raw = parseResponseBody(response.text);
  const classified = classifyApiError(raw, metadata);
  if (classified) throw classified;
  if (response.status === 401) {
    throw new WeGameApiError('NOT_LOGGED_IN', '请登录 WeGame 后重试。', {
      ...metadata,
      raw,
      rawCode: '401',
    });
  }
  if (response.status === 429) {
    throw new WeGameApiError('VERIFY_REQUIRED', '请求触发 WeGame 限流。', {
      ...metadata,
      raw,
      rawCode: '429',
    });
  }
  if (!response.ok) {
    throw new WeGameApiError('UNKNOWN_ERROR', `WeGame HTTP ${response.status}`, {
      ...metadata,
      raw,
      rawCode: String(response.status),
    });
  }
  if (typeof raw === 'string') {
    throw new WeGameApiError('NOT_LOGGED_IN', 'WeGame 返回了非 JSON 页面。', {
      ...metadata,
      raw,
    });
  }
  return raw;
}
