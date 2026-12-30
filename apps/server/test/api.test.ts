import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { adapter, migrate, type Database } from '../src/db.js';
import { baseUrl, bootstrap, hash } from '../src/common.js';
import { createApp } from '../src/app.js';

test('Phase 1 PostgreSQL API', async (t) => {
  const pg = new PGlite({ extensions: { pg_trgm } });
  const db: Database = {
    ...adapter(pg),
    close: () => pg.close(),
    transaction: (fn) => pg.transaction((tx) => fn(adapter(tx))),
  };
  t.after(() => db.close());
  await migrate(db);
  await migrate(db);
  assert.equal((await db.query('SELECT * FROM schema_migrations')).length, 1);
  assert.equal((await db.query("SELECT * FROM pg_indexes WHERE indexname='idx_mp_riot_id_trgm'")).length, 1);
  const app = await createApp(db);
  t.after(() => app.close());
  const admin = await bootstrap(db, 'A', 1, 'Admin#1');
  assert(admin);
  const a = admin.member.id;
  async function call(
    method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH',
    url: string,
    payload?: object,
    key = admin!.token,
    status = 200,
  ) {
    const headers = key.startsWith('mdps_session=')
      ? { cookie: key }
      : key
        ? { authorization: 'Bearer ' + key }
        : {};
    const res = await app.inject({ method, url: '/api/' + url, headers, payload });
    assert.equal(res.statusCode, status, url + ' ' + (res.statusCode >= 400 ? res.body : ''));
    return { ...res.json(), cookie: String(res.headers['set-cookie'] ?? '') };
  }
  const get = (url: string, key?: string, status?: number) => call('GET', url, undefined, key, status);
  const post = (url: string, b?: object, key?: string, status?: number) => call('POST', url, b, key, status);
  const exchange = (token: string) => post('auth/exchange', { token }, '');
  await t.test('CORS preflight allows Tauri and trusted web origins without credentials', async () => {
    const preflight = (origin: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/api/sync/runs',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization,content-type',
        },
      });
    const allowed = [baseUrl(), 'tauri://localhost', 'https://tauri.localhost', 'http://tauri.localhost'];
    if (process.env.NODE_ENV !== 'production') allowed.push('http://localhost:5173', 'http://127.0.0.1:5173');
    else {
      for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
        if (origin !== baseUrl())
          assert.equal((await preflight(origin)).headers['access-control-allow-origin'], undefined);
      }
    }
    for (const origin of allowed) {
      const response = await preflight(origin);
      assert.equal(response.statusCode, 204);
      assert.equal(response.headers['access-control-allow-origin'], origin);
      assert.equal(response.headers['access-control-allow-credentials'], 'true');
      assert.match(String(response.headers['access-control-allow-headers']), /Authorization.*Content-Type/i);
    }
    assert.equal(
      (await preflight('https://tauri.localhost.invalid')).headers['access-control-allow-origin'],
      undefined,
    );
    await get('sync/plan', '', 401);
  });
  await t.test('bootstrap, activation, cookie, logout and wrong key', async () => {
    assert.equal(await bootstrap(db, 'A', 1, 'Admin#1'), null);
    assert.match(admin.token, /^mdps_[\w-]{43}$/);
    assert.ok(admin.inviteUrl.endsWith('/invite#' + admin.token));
    const [token] = await db.query('SELECT * FROM member_tokens');
    assert.equal(token.tokenHash, hash(admin.token));
    assert.equal(token.tokenPrefix, admin.token.slice(0, 10));
    assert.equal(admin.member.activatedAt, null);
    assert.ok((await get('health', '')).ok);
    const login = await exchange(admin.token);
    assert.ok(login.member.activatedAt);
    assert.match(login.cookie, /HttpOnly.*SameSite=Lax/);
    if (process.env.NODE_ENV === 'production' || baseUrl().startsWith('https:'))
      assert.match(login.cookie, /Secure/);
    const cookie = login.cookie.split(';')[0];
    const activity = () =>
      db.query(
        'SELECT t.last_used_at,s.last_seen_at,s.expires_at FROM member_tokens t JOIN web_sessions s ON t.id=s.token_id',
      );
    const first = await activity();
    for (const read of await Promise.all(Array.from({ length: 5 }, () => get('auth/me', cookie))))
      assert.equal(read.cookie, '');
    assert.deepEqual(await activity(), first);
    await db.exec(
      "UPDATE member_tokens SET last_used_at=now()-interval '6 minutes'; UPDATE web_sessions SET last_seen_at=now()-interval '6 minutes'",
    );
    const stale = await activity();
    assert.match((await get('auth/me', cookie)).cookie, /mdps_session=/);
    const refreshed = await activity();
    assert.notEqual(refreshed[0].lastUsedAt, stale[0].lastUsedAt);
    assert.notEqual(refreshed[0].lastSeenAt, stale[0].lastSeenAt);
    assert.equal((await get('auth/me', cookie)).member.activatedAt, login.member.activatedAt);
    await post('auth/logout', {}, cookie);
    await get('auth/me', cookie, 401);
    await post('auth/exchange', { token: 'bad' }, '', 401);
  });
  const friend = await post('admin/members', { riotId: 'Bee', puuid: 'B', displayName: 'Bee alias' });
  const b = friend.member.id,
    key = friend.token;
  const cookie = (await exchange(key)).cookie.split(';')[0];
  const runs = 'sync/runs';
  const info = { year: 2026 };
  const run = runs + '/' + (await post(runs, info)).runId;
  const parallel = runs + '/' + (await post(runs, { ...info, force: true }, key)).runId;
  await t.test('lease conflict, force, heartbeat and ownership', async () => {
    const conflict = await post(runs, info, key, 409);
    assert.equal(conflict.error.code, 'SYNC_ALREADY_RUNNING');
    assert.ok(conflict.error.details.riotId);
    await post(run + '/heartbeat', {}, key, 403);
    const expiry = (await post(run + '/heartbeat')).leaseExpiresAt;
    assert.ok(Date.parse(expiry) > Date.now() + 170000);
    await get('admin/members', key, 403);
    await post(run + '/members/' + a + '/resolve', { puuid: 'A' });
  });
  const time = Date.UTC(2026, 1, 1);
  function game(gameId: string, startTimeMs = time, win = true) {
    return {
      gameId,
      areaId: 1,
      queueId: 2400,
      startTimeMs,
      durationSec: 45,
      participants: ['A', 'B', 'C'].map((puuid, i) => ({
        puuid,
        riotId: [startTimeMs < time ? 'Old' : 'New', 'Bee', win ? 'Random' : 'Other'][i],
        win,
        teamSideId: 100,
        kills: 2,
        deaths: 1,
        assists: 4,
        championId: 3,
        damageToChampions: 12,
        damageTaken: 10,
      })),
    };
  }
  const data = { targetMemberId: a, batchIndex: 0, matches: [game('1')] };
  const upload = run + '/matches';
  const done = run + '/members/' + a + '/complete';
  const completion = {
    status: 'success',
    totalBatches: 1,
    latestMatchMs: time,
    earliestMatchMs: time,
    reachedYearStart: true,
  };
  const source = async () =>
    (await db.query("SELECT source_type FROM match_participants WHERE puuid='b' AND game_id='1'"))[0]
      .sourceType;
  const player = 'players/' + b + '/matches?year=2026';
  await t.test('queue, region, blank puuid, side and size validation', async () => {
    for (const change of [{ queueId: 1 }, { areaId: 2 }])
      await post(upload, { ...data, matches: [{ ...game('1'), ...change }] }, undefined, 400);
    for (const change of [{ puuid: ' ' }, { teamSideId: 200 }]) {
      const g = game('1');
      Object.assign(g.participants[2], change);
      await post(upload, { ...data, matches: [g] }, undefined, 400);
    }
    await post(upload, { x: 'x'.repeat(2097152) }, undefined, 413);
  });
  await t.test('two uploaders, monotone source, continuous batches and watermark', async () => {
    const counts = (
      insertedMatches: number,
      insertedParticipants: number,
      upgradedParticipants: number,
      duplicateParticipants: number,
    ) => ({
      batchIndex: 0,
      matchCount: 1,
      insertedMatches,
      insertedParticipants,
      upgradedParticipants,
      duplicateParticipants,
      cookie: '',
    });
    assert.deepEqual(await post(upload, data), counts(1, 3, 0, 0));
    assert.equal(await source(), 'co_play');
    const [cursor] = await db.query('SELECT * FROM sync_cursors WHERE member_id=$1', [b]);
    assert.equal(cursor.coverageStatus, 'co_play_only');
    assert.equal(cursor.lastPersonalSyncAt, null);
    assert.deepEqual(
      await post(parallel + '/matches', { ...data, targetMemberId: b }, key),
      counts(0, 0, 1, 2),
    );
    assert.equal(await source(), 'personal_history');
    assert.deepEqual(await post(upload, data), counts(0, 0, 0, 3));
    assert.equal(await source(), 'personal_history');
    assert.equal((await db.query('SELECT * FROM matches')).length, 1);
    assert.equal((await db.query('SELECT * FROM match_participants')).length, 3);
    assert.equal(
      (await post(done, { ...completion, totalBatches: 2 }, undefined, 409)).error.code,
      'INCOMPLETE_BATCHES',
    );
    await post(upload, { ...data, batchIndex: 2 });
    await post(done, { ...completion, totalBatches: 2 }, undefined, 409);
    assert.equal((await db.query('SELECT * FROM sync_cursors WHERE member_id=$1', [a])).length, 0);
    await post(upload, { ...data, batchIndex: 1 });
    assert.ok((await post(done, { ...completion, totalBatches: 3 })).cursor.lastPersonalSyncAt);
    const coPlay = await post(
      parallel + '/members/' + b + '/complete',
      { status: 'failed', totalBatches: 1 },
      key,
    );
    assert.equal(coPlay.cursor.coverageStatus, 'co_play_only');
    await post(parallel + '/finish', {}, key);
    await post(run + '/finish');
    await post(run + '/heartbeat', {}, undefined, 409);
  });
  const again = runs + '/' + (await post(runs, info)).runId;
  await t.test('backfill and revocation preserve delegated sync', async () => {
    const old = runs + '/' + (await post(runs, { year: 2025 })).runId;
    await post(old + '/matches', { ...data, matches: [game('old', Date.UTC(2025, 1, 1))] });
    assert.equal((await get('auth/me')).member.riotId, 'New');
    await post('admin/members/' + b + '/revoke');
    const ranked = (await get('team/ranking?year=2026')).ranking.find(
      (m: { memberId: number }) => m.memberId === b,
    );
    assert.equal(ranked.status, 'revoked');
    assert.equal(ranked.displayName, 'Bee alias');
    await get('auth/me', key, 401);
    await get('auth/me', cookie, 401);
    assert.equal((await get(player)).matches.length, 1);
    assert.equal(
      (await get('sync/plan?year=2026')).members.find((m: { id: number }) => m.id === b).status,
      'revoked',
    );
    await post(again + '/matches', {
      targetMemberId: b,
      batchIndex: 0,
      matches: [game('2', time + 1, false)],
    });
    assert.equal((await get(player)).matches.length, 2);
  });
  await t.test('personal exclusions isolated, reversible and batched', async () => {
    const newKey = (await post('admin/members/' + b + '/tokens')).token;
    await get('auth/me', key, 401);
    const matches = (await get(player)).matches;
    const path = 'me/exclusions/' + matches[0].id;
    await call('PUT', path);
    assert.equal((await get(player)).matches[0].excludedByMe, true);
    assert.equal((await get(player, newKey)).matches[0].excludedByMe, false);
    await call('DELETE', path);
    assert.equal((await get(player)).matches[0].excludedByMe, false);
    await post('me/exclusions/batch', { matchIds: matches.map((m: { id: number }) => m.id), excluded: true });
    assert.deepEqual(
      (await get(player)).matches.map((m: { excludedByMe: boolean }) => m.excludedByMe),
      [true, true],
    );
  });
  await t.test(
    'incremental completion preserves year start and solo games stay in player history',
    async () => {
      const incremental =
        runs + '/' + (await post(runs, { ...info, force: true, mode: 'incremental' })).runId;
      const solo = game('solo');
      solo.participants[1].puuid = 'D';
      solo.participants[1].riotId = 'Random second';
      solo.participants.pop();
      const stats = await post(incremental + '/matches', { ...data, matches: [solo, solo] });
      assert.equal(stats.insertedMatches, 1);
      assert.equal(stats.insertedParticipants, 2);
      assert.equal(stats.duplicateParticipants, 2);
      const completed = await post(incremental + '/members/' + a + '/complete', {
        ...completion,
        reachedYearStart: false,
      });
      assert.equal(completed.cursor.reachedYearStart, true);
      await post(incremental + '/finish');
      assert.equal((await get('players/' + a + '/matches?year=2026')).matches.length, 3);
    },
  );
  await t.test('ranking keeps solo by default and filters by team size and minimum games', async () => {
    const rank = async (filters = '') => (await get('team/ranking?year=2026' + filters)).ranking;
    assert.deepEqual(await rank(), await rank('&scope=all&minGames=0&sortBy=contribution'));
    assert.deepEqual(
      (await rank('&sortBy=games')).map((m: { games: number }) => m.games),
      [3, 2],
    );
    assert.equal((await rank('&minGames=3'))[0].memberId, a);
    const shared = await rank('&scope=squad');
    assert.deepEqual(
      shared.map((m: { games: number }) => m.games),
      [2, 2],
    );
    assert.deepEqual(await rank('&scope=squad&squadSize=2,4'), shared);
    assert.deepEqual(await rank('&scope=squad&minGames=3'), []);
    assert.deepEqual(await rank('&scope=squad&squadSize=3,4,5&minGames=1'), []);
    for (const key of ['winRate', 'avgDamage', 'avgDamageTaken', 'games', 'contribution']) {
      const rows = await rank('&sortBy=' + key);
      assert.ok((rows[0][key] ?? -1) >= (rows[1][key] ?? -1));
    }
    for (const bad of ['scope=solo', 'sortBy=unknown', 'squadSize=1,3', 'minGames=-1', 'minGames=0.5'])
      await get('team/ranking?year=2026&' + bad, undefined, 400);
  });
  await t.test('short games, squad filters, ranking, search by alias and puuid', async () => {
    for (const [filter, n] of [
      ['', 2],
      ['2', 2],
      ['3,4,5', 0],
      ['2,3,4,5', 2],
    ]) {
      const stats = await get('team/stats?year=2026' + (filter ? '&squadSize=' + filter : ''));
      assert.equal(stats.games, n);
      assert.equal(stats.matches.length, n);
      assert.deepEqual(
        stats.matches.map((g: { gameId: string }) => g.gameId),
        n ? ['2', '1'] : [],
      );
      assert.ok(stats.matches.every((g: { excludedByMe: boolean }) => g.excludedByMe));
    }
    assert.equal((await get('team/ranking?year=2026')).ranking[0].coverageStatus, 'complete');
    const historical = (await get('teammates/search?q=random')).results;
    assert.deepEqual(
      historical.map((h: { games: number }) => h.games),
      [3, 1],
    );
    assert.deepEqual(
      historical[0].matches.map((g: { gameId: string }) => g.gameId),
      ['2', '1', 'old'],
    );
    for (const q of ['aND', 'C']) {
      const [hit] = (await get('teammates/search?year=2026&q=' + q)).results;
      assert.deepEqual(hit.aliases, ['Other', 'Random']);
      assert.equal(hit.games, 2);
      assert.equal(hit.matches.length, 2);
      assert.equal(hit.winRate, 0.5);
    }
  });
  await t.test('failed scan retains previous watermark, history limit requires rescan', async () => {
    const before = (await get('sync/status?year=2026')).members[0];
    assert.equal(before.stopBeforeMs, time - 86400000);
    const failed = await post(again + '/members/' + a + '/complete', {
      status: 'failed',
      totalBatches: 0,
      errorCode: 'RATE_LIMITED',
      errorMessage: 'retry later',
      latestMatchMs: time + 100,
    });
    assert.equal(failed.cursor.latestMatchMs, time);
    assert.equal(failed.cursor.lastPersonalSyncAt, before.cursor.lastPersonalSyncAt);
    assert.equal(failed.cursor.coverageStatus, 'complete');
    assert.equal(failed.cursor.reachedYearStart, true);
    assert.equal(failed.cursor.lastAttemptStatus, 'failed');
    assert.equal(failed.cursor.lastErrorCode, 'RATE_LIMITED');
    assert.equal(failed.cursor.lastErrorMessage, 'retry later');
    assert.equal((await get('sync/plan?year=2026')).members[0].stopBeforeMs, time - 86400000);
    const limited = await post(again + '/members/' + b + '/complete', {
      ...completion,
      reachedYearStart: false,
      reachedHistoryLimit: true,
    });
    assert.equal(limited.cursor.coverageStatus, 'incomplete_limit');
    assert.equal((await post(again + '/finish')).status, 'partial_failed');
    for (const mode of ['incremental', 'full_rescan']) {
      const next = runs + '/' + (await post(runs, { ...info, mode })).runId;
      const { cursor } = await post(next + '/members/' + b + '/complete', {
        status: 'success',
        totalBatches: 0,
      });
      assert.equal(cursor.reachedHistoryLimit, mode === 'incremental');
      assert.equal(cursor.coverageStatus, mode === 'incremental' ? 'incomplete_limit' : 'complete');
      await post(next + '/finish');
    }
    await call('PATCH', 'admin/members/' + b, { syncEnabled: false });
    assert.equal((await get('sync/plan?year=2026')).members.length, 1);
    assert.equal((await get('team/members')).members.length, 2);
  });
  await t.test('simultaneous acquisition and expired run replacement', async () => {
    const acquire = () =>
      app.inject({
        method: 'POST',
        url: '/api/sync/runs',
        payload: info,
        headers: { authorization: 'Bearer ' + admin.token },
      });
    const responses = await Promise.all([acquire(), acquire()]);
    assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409]);
    const runId = responses.find((r) => r.statusCode === 200)!.json().runId;
    await db.query("UPDATE sync_runs SET lease_expires_at=now()-interval '1 second' WHERE id=$1", [runId]);
    await post(runs + '/' + runId + '/heartbeat', {}, undefined, 409);
    await post(runs, info);
    assert.equal((await db.query('SELECT status FROM sync_runs WHERE id=$1', [runId]))[0].status, 'expired');
  });
  await t.test('rate limit', async () => {
    for (let i = 0; i < 13; i++) await post('auth/exchange', { token: 'bad' }, '', i === 12 ? 429 : 401);
  });
});
