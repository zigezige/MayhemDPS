import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { getBeijingYear, type PlayerMatch } from '@mayhemdps/shared';
import { adapter, migrate, type Database } from '../../server/src/db';
import { bootstrap } from '../../server/src/common';
import { createApp } from '../../server/src/app';
import { teamApi, TeamError, parseInvitation, toMayhemMatch, serverOrigin } from '../src/services/team-api';
import * as bridge from '../src/services/desktop-bridge';

const token = 'mdps_' + 'a'.repeat(43);
const year = getBeijingYear(Date.now());
const player = {
  puuid: 'a',
  riotId: '晨光#001',
  teamSideId: 100 as const,
  championId: 81,
  win: true,
  kills: 5,
  deaths: 1,
  assists: 9,
  damageToChampions: 32100,
  damageTaken: 12500,
};
const friend = { ...player, puuid: 'b', riotId: '晚霞#002', championId: 53 };
const stranger = { ...player, puuid: 'c', riotId: '路人#003', damageTaken: null };
const game = {
  gameId: '123',
  areaId: 1,
  queueId: 2400 as const,
  startTimeMs: Date.now(),
  durationSec: 128,
  participants: [player, friend, stranger],
};
test('invitation parsing and safe browser bridge', async () => {
  assert.deepEqual(parseInvitation(' ' + token + ' '), { token });
  assert.deepEqual(parseInvitation('https://team.example/invite#' + token), {
    token,
    serverUrl: 'https://team.example',
  });
  assert.throws(() => parseInvitation('https://team.example/invite#'));
  assert.throws(() => parseInvitation('http://unsafe.test/invite#' + token));
  assert.equal(bridge.isDesktopRuntime(), false);
  assert.equal(await bridge.getDesktopConfig(), null);
  assert.equal(await bridge.startTeamSync({ year }), null);
  assert.throws(() => serverOrigin('http://localhost:3000'));
  assert.throws(() => serverOrigin('http://example.test'));
  assert.equal(
    bridge.forceRetry(
      {
        phase: 'revoked',
        revoked: true,
        conflict: null,
        message: '',
        members: [],
        totals: {
          insertedMatches: 0,
          insertedParticipants: 0,
          upgradedParticipants: 0,
          duplicateParticipants: 0,
        },
      },
      { year },
    ),
    null,
  );
});
test('mapping preserves personal exclusions, null damage and only teammates', () => {
  const match: PlayerMatch = {
    ...game,
    id: 23,
    excludedByMe: true,
    participants: [...game.participants, { ...player, puuid: 'enemy', teamSideId: 200 as const }].map(
      (p, i) => ({ ...p, memberId: i < 2 ? i + 1 : null, sourceType: 'co_play' }),
    ),
  };
  const value = toMayhemMatch(match, 2);
  assert.equal(value.excluded, true);
  assert.equal(value.championId, 53);
  assert.equal(value.durationSec, 128);
  assert.deepEqual(
    value.teammates?.map((t) => t.puuid),
    ['a', 'c'],
  );
  assert.equal(value.teammates?.[1].damageTaken, null);
  assert.throws(() => toMayhemMatch(match, 99));
});
test('web client against live Fastify and PostgreSQL', async (t) => {
  const pg = new PGlite({ extensions: { pg_trgm } });
  const db: Database = {
    ...adapter(pg),
    close: () => pg.close(),
    transaction: (fn) => pg.transaction((tx) => fn(adapter(tx))),
  };
  await migrate(db);
  const app = await createApp(db);
  t.after(async () => {
    await app.close();
    await db.close();
  });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  const admin = await bootstrap(db, '晨星车队', 1, player.riotId);
  assert(admin);
  let cookie = '';
  const web = teamApi(undefined, undefined, async (input, init) => {
    assert.equal(init?.credentials, 'include');
    assert.match(String(input), /^\/api\//);
    const response = await fetch(base + input, { ...init, headers: { ...init?.headers, cookie } });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return response;
  });
  assert.equal((await web.exchange(admin.token)).isAdmin, true);
  assert.ok(cookie.startsWith('mdps_session='));
  assert.equal((await web.me()).team.name, '晨星车队');
  const other = await web.add({ riotId: friend.riotId, displayName: '小晚', syncEnabled: true });
  const a = admin.member.id,
    b = other.member.id;
  assert.equal((await web.admins()).members.length, 2);
  assert.equal((await web.members()).members.length, 2);
  await web.edit(b, { displayName: '晚霞' });
  const renewed = await web.tokens(b);
  let revoked = false;
  const desktop = teamApi(
    { serverUrl: 'https://team.example', token: renewed.token },
    () => {
      revoked = true;
    },
    async (input, init) => {
      assert.equal(init?.credentials, 'omit');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + renewed.token);
      return fetch(base + new URL(String(input)).pathname + new URL(String(input)).search, init);
    },
  );
  assert.equal((await desktop.exchange(renewed.token)).isAdmin, false);
  const sync = async (path: string, body: object) => {
    const response = await fetch(base + '/api/sync/runs' + path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const run = '/' + (await sync('', { year })).runId;
  for (const [id, puuid] of [
    [a, 'a'],
    [b, 'b'],
  ])
    await sync(run + '/members/' + id + '/resolve', { puuid });
  await sync(run + '/matches', { targetMemberId: a, batchIndex: 0, matches: [game] });
  await sync(run + '/members/' + a + '/complete', {
    status: 'success',
    totalBatches: 1,
    earliestMatchMs: game.startTimeMs,
    latestMatchMs: game.startTimeMs,
  });
  await sync(run + '/finish', {});
  assert.equal((await web.status(year)).members[0].cursor.coverageStatus, 'complete');
  const match = (await web.matches(a, year)).matches[0];
  assert.equal(match.participants.length, 3);
  await web.exclude(match.id, true);
  assert.equal((await web.matches(b, year)).matches[0].excludedByMe, true);
  assert.equal((await desktop.matches(b, year)).matches[0].excludedByMe, false);
  await web.exclude(match.id, false);
  assert.equal((await web.stats(year, [2])).matches[0].excludedByMe, false);
  await web.batch([match.id], true);
  assert.equal((await web.stats(year, [2, 3, 4, 5])).matches[0].excludedByMe, true);
  await web.batch([match.id], false);
  assert.equal((await web.ranking(year)).ranking.length, 2);
  assert.equal(
    (await web.ranking(year, { scope: 'squad', squadSize: '2,4', minGames: 1, sortBy: 'winRate' })).ranking
      .length,
    2,
  );
  assert.deepEqual(
    (await desktop.ranking(year, { scope: 'squad', squadSize: '3,5', minGames: 1 })).ranking,
    [],
  );
  assert.deepEqual((await web.ranking(year, { minGames: 2, sortBy: 'avgDamage' })).ranking, []);
  assert.equal((await web.search('路人#')).results[0].puuid, 'c');
  assert.equal((await web.search('c', year)).results[0].games, 1);
  await web.revoke(b);
  await assert.rejects(
    desktop.me(),
    (e) => e instanceof TeamError && e.status === 401 && e.code === 'TOKEN_REVOKED',
  );
  assert.equal(revoked, true);
  await web.edit(b, { status: 'active' });
  await web.logout();
  await assert.rejects(web.me(), TeamError);

  const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find((p) => p && existsSync(p));
  await t.test(
    'browser invitation, navigation, narrow layout and local archives',
    { skip: !executablePath },
    async () => {
      const prior = process.env.VITE_API_TARGET;
      process.env.VITE_API_TARGET = base;
      const vite = await createServer({
        configLoader: 'runner',
        server: { host: '127.0.0.1', port: 0 },
        logLevel: 'error',
      });
      try {
        await vite.listen();
        const origin = vite.resolvedUrls!.local[0];
        const browser = await chromium.launch({ executablePath, headless: true });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(6500);
          const errors: string[] = [];
          page.on('pageerror', (e) => errors.push(e.message));
          await page.route('https://ddragon.leagueoflegends.com/**', (r) => r.abort());
          let exchanges = 0;
          page.on('request', (r) => {
            if (r.url().endsWith('/api/auth/exchange')) exchanges++;
          });
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          const layout = async (name: string, width: number) => {
            await page.setViewportSize({ width, height: 844 });
            assert.ok(
              await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
              name + ' at ' + width,
            );
            if (process.env.MDPS_SCREENSHOTS)
              await page.screenshot({ path: join(tmpdir(), 'mdps-' + name + '-' + width + '.png') });
          };
          await page.goto(origin + 'invite#' + admin.token);
          await button('导出 PNG 海报').waitFor();
          assert.ok(page.url() === origin);
          assert.equal(exchanges, 1);
          for (const w of [1440, 768, 390]) await layout('personal', w);
          const download = page.waitForEvent('download');
          await button('导出 PNG 海报').click();
          const poster = await download;
          assert.match(poster.suggestedFilename(), /\.png$/);
          const png = await readFile(await poster.path());
          assert.equal(png.readUInt32BE(16), 1440);
          if (process.env.MDPS_SCREENSHOTS) await poster.saveAs(join(tmpdir(), 'mdps-poster.png'));
          const hasGoldText = await page.evaluate(async (data) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + data;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
            let gold = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i] > 190 && pixels[i + 1] > 150 && pixels[i + 2] < 160) gold++;
            }
            return gold > 100;
          }, png.toString('base64'));
          assert.ok(hasGoldText, 'export should contain the rendered dashboard');
          await page.getByLabel('参与统计', { exact: true }).click();
          await page.getByText('已排除 1 场', { exact: true }).waitFor();
          await button('恢复全部参与统计').click();
          await page.getByText('已排除 0 场', { exact: true }).waitFor();
          await button('共同对局').click();
          await page.getByText('共同对局明细').waitFor();
          await layout('joint', 390);
          await button('车队排行').click();
          await page.getByLabel('统计范围').selectOption('squad');
          await page.getByRole('combobox', { name: '排序' }).selectOption('games');
          await page.getByLabel('最少场次').fill('1');
          await page.getByLabel('2 排', { exact: true }).uncheck();
          await page.getByText('没有符合当前条件的成员。').waitFor();
          await layout('ranking', 390);
          await page.getByLabel('2 排', { exact: true }).check();
          await button('晚霞 · 晚霞#002').click();
          await button('导出 PNG 海报').waitFor();
          await button('历史队友').click();
          await page.getByRole('searchbox').fill('路人');
          await button('查找队友').click();
          await page.getByText('展开对局').click();
          await page.getByText('PUUID　c', { exact: true }).waitFor();
          await button('同步状态').click();
          await page.getByText(/Windows 桌面端/).waitFor();
          assert.equal(await button('同步车队').count(), 0);
          await button('车队管理').click();
          await button('添加成员').waitFor();
          await layout('admin', 390);
          await page.getByLabel('Riot ID', { exact: true }).fill('新队员#1234');
          await button('添加成员').click();
          await button('复制邀请链接').waitFor();
          await button('关闭').click();
          await button('退出登录').click();
          await button('进入车队').waitFor();
          await layout('login', 390);
          await button('本地档案').click();
          await button('SGP 本地同步').waitFor();
          await button('车队云端').click();
          await page.getByLabel('邀请链接或个人密钥').fill(admin.inviteUrl);
          await button('进入车队').click();
          await button('车队管理').click();
          await button('重置密钥').first().click();
          await button('确认签发').click();
          await button('复制个人密钥').waitFor();
          const newKey = await page.getByRole('dialog').getByLabel('个人密钥', { exact: true }).inputValue();
          assert.ok(newKey !== admin.token && newKey.startsWith('mdps_'));
          await button('关闭').click();
          await page.getByText(/会话已过期或密钥已停用/).waitFor();
          await button('进入车队').waitFor();
          // Exercise the real Tauri JS bindings against a local mock command/event transport.
          await page.addInitScript(
            ({ key }) => {
              // tsx may emit its function-name helper into serialized callbacks.
              Object.assign(window, { __name: Object });
              let callback: (event: { payload: unknown }) => void = () => {};
              const handlers = new Map<number, typeof callback>();
              let preferences = { autoSyncEnabled: false, minimizeToTray: true };
              let notify = callback;
              const counts = {
                insertedMatches: 3,
                insertedParticipants: 10,
                upgradedParticipants: 2,
                duplicateParticipants: 3,
              };
              const emit = (phase: string, extra: object = {}) =>
                callback({
                  payload: {
                    phase,
                    message: '进度更新',
                    conflict: null,
                    revoked: false,
                    members: [],
                    totals: counts,
                    ...extra,
                  },
                });
              Object.assign(window, {
                __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
                __TAURI_INTERNALS__: {
                  transformCallback(fn: typeof callback) {
                    const id = handlers.size + 1;
                    handlers.set(id, fn);
                    return id;
                  },
                  async invoke(
                    cmd: string,
                    args: {
                      request?: { force: boolean };
                      event?: string;
                      handler: number;
                      autoSyncEnabled: boolean;
                      minimizeToTray: boolean;
                    },
                  ) {
                    switch (cmd) {
                      case 'plugin:event|listen':
                        if (args.event === 'team-sync') callback = handlers.get(args.handler)!;
                        else if (args.event === 'desktop-preferences') notify = handlers.get(args.handler)!;
                        else throw Error('wrong event');
                        return args.handler;
                      case 'set_desktop_preferences':
                        preferences = {
                          autoSyncEnabled: args.autoSyncEnabled,
                          minimizeToTray: args.minimizeToTray,
                        };
                        notify({ payload: preferences });
                        return;
                      case 'plugin:event|unlisten':
                      case 'clear_desktop_credentials':
                        return;
                      case 'get_desktop_config':
                        return {
                          ...preferences,
                          serverUrl: location.origin,
                          token: key,
                          lockfilePath: 'C:/LeagueClient/lockfile',
                        };
                      case 'check_lcu_status':
                        return {
                          connected: true,
                          riotId: '账号#本机',
                          areaId: 1,
                          serverName: '艾欧尼亚',
                          requiresLockfile: false,
                          message: '已连接',
                        };
                      case 'check_desktop_update':
                        return { available: true, version: '1.2.3', notes: '修复更新' };
                      case 'pick_lockfile':
                        throw '请选择正确的客户端目录';
                      case 'start_team_sync':
                        if (!args.request?.force)
                          emit('conflict', {
                            conflict: { riotId: '另一位队员', leaseExpiresAt: '2026-01-01T10:00:00Z' },
                          });
                        else
                          emit('progress', {
                            members: [
                              {
                                ...counts,
                                memberId: 1,
                                riotId: '账号#本机',
                                page: 8,
                                matchedInYearCount: 17,
                                fetchedRawCount: 800,
                                status: 'running',
                              },
                            ],
                          });
                        return;
                      case 'cancel_team_sync':
                        emit('revoked', { revoked: true, message: '桌面密钥已失效' });
                        return;
                      default:
                        throw Error('unknown command');
                    }
                  },
                },
              });
            },
            { key: newKey },
          );
          await page.reload();
          await button('同步状态').click();
          await page.getByText(/艾欧尼亚 · 账号/).waitFor();
          await page.getByText(/发现新版 1.2.3/).waitFor();
          const auto = page.getByRole('checkbox', { name: /自动同步/ });
          const tray = page.getByRole('checkbox', { name: /最小化到系统托盘/ });
          await auto.click();
          await page.locator('label').filter({ hasText: '自动同步' }).locator('input:checked').waitFor();
          assert.ok(await tray.isChecked());
          await tray.click();
          await page
            .locator('label')
            .filter({ hasText: '最小化到系统托盘' })
            .locator('input:not(:checked)')
            .waitFor();
          assert.ok(await auto.isChecked());
          await button('选择 lockfile').click();
          await page.getByText('请选择正确的客户端目录').waitFor();
          await button('增量同步车队').click();
          await page.getByText(/另一位队员 正在同步/).waitFor();
          await button('确认强制并行同步').click();
          await page.getByText(/8 页 · 已读 800 条 · 命中 17 场/).waitFor();
          await layout('desktop', 1100);
          await button('取消同步').click();
          await page.getByText('桌面密钥已失效').waitFor();
          assert.deepEqual(errors, []);
        } finally {
          await browser.close();
        }
      } finally {
        await vite.close();
        if (prior === undefined) delete process.env.VITE_API_TARGET;
        else process.env.VITE_API_TARGET = prior;
      }
    },
  );
});
