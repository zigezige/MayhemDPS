import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatCleanRiotId, isValidRiotId, resolveTencentSgpServerId,
  type ExportBundle, type SgpSyncProgress } from '@mayhemdps/shared';
import { syncSgpMatches, type SgpSyncOptions } from './sync';

type Middleware = (req: IncomingMessage, res: ServerResponse) => void;
interface Job {
  jobId: string;
  state: 'running' | 'completed' | 'cancelled' | 'error';
  progress: SgpSyncProgress | null;
  result?: ExportBundle;
  error?: string;
}

async function readOptions(req: IncomingMessage): Promise<SgpSyncOptions> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new Error('请求内容过长。');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const { year, queueId = 2400, riotId = '', server = '', lockfile = '' } = data;
  if (!Number.isInteger(year) || year < 2009 || year > 9999) throw new Error('年份无效。');
  if (!Number.isSafeInteger(queueId) || queueId <= 0) throw new Error('队列编号必须为正整数。');
  if (![riotId, server, lockfile].every((v) => typeof v === 'string')) throw new Error('同步参数格式错误。');
  if (riotId.trim() && !isValidRiotId(riotId)) throw new Error('主 Riot ID 请使用昵称#标签格式。');
  return { year, queueId, riotId: formatCleanRiotId(riotId), lockfile: lockfile.trim() || undefined,
    server: server.trim() ? resolveTencentSgpServerId(undefined, server) : undefined };
}

export function sgpLocalSyncPlugin() {
  let current: Job | undefined;
  let controller: AbortController | undefined;
  const middleware: Middleware = async (req, res) => {
    function send(status: number, value: unknown) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    }
    const address = req.socket.remoteAddress;
    if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') {
      return send(403, { error: 'SGP 本地同步仅允许本机访问。' });
    }
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`
      && req.headers.origin !== `https://${req.headers.host}`) {
      return send(403, { error: '请在本地页面发起同步。' });
    }
    const path = req.url?.split('?')[0];
    if (req.method === 'GET' && path === '/status') {
      const running = current?.state === 'running';
      return send(200, { available: true, running, activeJobId: running ? current?.jobId : null });
    }
    if (req.method === 'GET' && current && path === `/sync/${current.jobId}`) return send(200, current);
    if (req.method === 'POST' && path === '/cancel') {
      controller?.abort();
      return send(200, { ok: true });
    }
    if (req.method !== 'POST' || path !== '/sync') return send(404, { error: '未找到同步任务。' });
    let options: SgpSyncOptions;
    try {
      options = await readOptions(req);
    } catch (error) {
      return send(400, { error: error instanceof SyntaxError || error instanceof TypeError
        ? '请求 JSON 无效。' : (error as Error).message });
    }
    if (current?.state === 'running') return send(409, { error: '已有同步任务正在运行。' });
    const job: Job = { jobId: randomUUID(), state: 'running', progress: null };
    current = job;
    controller = new AbortController();
    const { signal } = controller;
    send(202, { jobId: job.jobId });
    setImmediate(() => {
      void syncSgpMatches({ ...options, signal }, (progress) => { job.progress = progress; })
        .then(({ bundle }) => {
          job.state = 'completed';
          job.result = bundle;
        }).catch((error: Error) => {
          job.state = signal.aborted ? 'cancelled' : 'error';
          if (!signal.aborted) job.error = error.message;
        });
    });
  };
  return {
    name: 'sgp-local-sync',
    configureServer(server: { middlewares: { use(path: string, handler: Middleware): unknown } }) {
      server.middlewares.use('/api/sgp', middleware);
    },
  };
}
