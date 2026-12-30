import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { TeamMember, TeamInfo, AuthResponse } from '@mayhemdps/shared';
import { ApiError, baseUrl, hash, id, issue, label, puuid, requireValue, secret } from './common.js';
import type { Database, SQL } from './db.js';

const cookie = 'mdps_session';
const cookieOptions = () => {
  const insecureHttp =
    process.env.ALLOW_INSECURE_HTTP === 'true' && baseUrl().startsWith('http://');
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: !insecureHttp && (process.env.NODE_ENV === 'production' || baseUrl().startsWith('https:')),
    maxAge: 90 * 86400,
  };
};
async function identify(
  db: Database,
  reply: FastifyReply,
  key: string,
  kind: 'exchange' | 'bearer' | 'session',
): Promise<AuthResponse> {
  const session = kind === 'session';
  return db.transaction(async (tx) => {
    const digest = hash(key);
    const [m] = await tx.query<TeamMember & { tokenId: number; touchToken: boolean; renew: boolean }>(
      `
 SELECT m.*,t.id token_id, (t.last_used_at IS NULL OR t.last_used_at <= now()-interval '5 minutes') touch_token,
 ${session ? "s.last_seen_at <= now()-interval '5 minutes'" : 'false'} AS renew
 FROM team_members m JOIN member_tokens t ON m.id=t.member_id AND m.team_id=t.team_id
 ${session ? 'JOIN web_sessions s ON s.token_id=t.id AND s.member_id=m.id AND s.team_id=m.team_id' : ''}
 WHERE m.status='active' AND t.revoked_at IS NULL AND
 ${session ? 's.session_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()' : 't.token_hash=$1'}
 ${kind === 'exchange' ? 'FOR UPDATE OF m' : ''}`,
      [digest],
    );
    if (!m) throw new ApiError(401, 'TOKEN_REVOKED', 'Invalid or revoked credential');
    const { tokenId, touchToken, renew, ...member } = m;
    if (!member.activatedAt) {
      const [row] = await tx.query<TeamMember>(
        'UPDATE team_members SET activated_at=now() WHERE id=$1 AND activated_at IS NULL RETURNING activated_at',
        [m.id],
      );
      member.activatedAt = (
        row ?? (await tx.query<TeamMember>('SELECT activated_at FROM team_members WHERE id=$1', [m.id]))[0]
      ).activatedAt;
    }
    if (touchToken || kind === 'exchange')
      await tx.query(
        "UPDATE member_tokens SET last_used_at=now() WHERE id=$1 AND revoked_at IS NULL AND ($2 OR last_used_at IS NULL OR last_used_at <= now()-interval '5 minutes')",
        [tokenId, kind === 'exchange'],
      );
    if (session && renew) {
      const refreshed = await tx.query(
        "UPDATE web_sessions SET expires_at=now()+interval '90 days',last_seen_at=now() WHERE session_hash=$1 AND revoked_at IS NULL AND last_seen_at <= now()-interval '5 minutes' RETURNING id",
        [digest],
      );
      if (refreshed.length) reply.setCookie(cookie, key, cookieOptions());
    } else if (kind === 'exchange') {
      const value = secret();
      await tx.query(
        "INSERT INTO web_sessions(team_id,member_id,token_id,session_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '90 days')",
        [m.teamId, m.id, tokenId, hash(value)],
      );
      reply.setCookie(cookie, value, cookieOptions());
    }
    const [team] = await tx.query<TeamInfo>('SELECT * FROM teams WHERE id=$1', [m.teamId]);
    return { team, member, role: m.role, isAdmin: m.role === 'admin' };
  });
}
async function revoke(tx: SQL, memberId: number) {
  for (const table of ['member_tokens', 'web_sessions'])
    await tx.query(`UPDATE ${table} SET revoked_at=now() WHERE member_id=$1 AND revoked_at IS NULL`, [
      memberId,
    ]);
}
export function auth(app: FastifyInstance, db: Database) {
  app.decorateRequest('identity');
  app.addHook('onRequest', async (req, res) => {
    res.header('Cache-Control', 'no-store');
    const path = req.routeOptions.url;
    if (path === '/api/health' || path === '/api/auth/exchange') return;
    const bearer = req.headers.authorization;
    req.identity = await identify(
      db,
      res,
      bearer !== undefined ? (/^Bearer (\S+)$/i.exec(bearer)?.[1] ?? '') : (req.cookies[cookie] ?? ''),
      bearer !== undefined ? 'bearer' : 'session',
    );
    if (path?.startsWith('/api/admin/') && !req.identity.isAdmin)
      throw new ApiError(403, 'FORBIDDEN', 'Admin only');
  });
  app.post(
    '/api/auth/exchange',
    { config: { rateLimit: { max: 15, timeWindow: 60000 } } },
    async (req, res) => {
      const { token, client } = z
        .strictObject({ token: z.string().max(256), client: z.enum(['desktop', 'web']).optional() })
        .parse(req.body);
      return identify(db, res, token, client === 'desktop' ? 'bearer' : 'exchange');
    },
  );
  app.get('/api/auth/me', async (req) => req.identity);
  app.post('/api/auth/logout', async (req, res) => {
    await db.query('UPDATE web_sessions SET revoked_at=now() WHERE member_id=$1 AND session_hash=$2', [
      req.identity.member.id,
      hash(req.cookies[cookie] ?? ''),
    ]);
    res.removeHeader('set-cookie').clearCookie(cookie, { path: '/' });
    return { ok: true };
  });
  app.get('/api/team/members', async (req) => ({
    members: await db.query('SELECT * FROM team_members WHERE team_id=$1 ORDER BY id', [
      req.identity.team.id,
    ]),
  }));
  const members = '/api/admin/members';
  app.get(members, async (req) => ({
    members: await db.query(
      `SELECT m.*,
 (SELECT max(last_used_at) FROM member_tokens WHERE member_id=m.id) last_active_at,
 (SELECT max(started_at) FROM sync_runs WHERE uploader_member_id=m.id) last_upload_at,
 ARRAY(SELECT token_prefix FROM member_tokens WHERE member_id=m.id AND revoked_at IS NULL) token_prefixes
 FROM team_members m WHERE team_id=$1 ORDER BY id`,
      [req.identity.team.id],
    ),
  }));
  const profile = { riotId: label, displayName: label.nullish() };
  app.post(members, async (req) => {
    const { team } = req.identity;
    const b = z
      .strictObject({ ...profile, puuid: puuid.nullish(), syncEnabled: z.boolean().default(true) })
      .parse(req.body);
    return db.transaction(async (tx) => {
      const [m] = await tx.query<TeamMember>(
        'INSERT INTO team_members(team_id,area_id,riot_id,display_name,puuid,sync_enabled) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
        [team.id, team.defaultAreaId, b.riotId, b.displayName ?? null, b.puuid ?? null, b.syncEnabled],
      );
      return issue(tx, m);
    });
  });
  const path = members + '/:memberId';
  const target = (params: unknown) => z.object({ memberId: id }).parse(params).memberId;
  app.patch(path, async (req) => {
    const b = z
      .strictObject({ ...profile, syncEnabled: z.boolean(), status: z.literal('active') })
      .partial()
      .parse(req.body);
    return {
      member: requireValue(
        (
          await db.query(
            `UPDATE team_members SET riot_id=coalesce($3,riot_id),display_name=CASE WHEN $4 THEN $5 ELSE display_name END,
 sync_enabled=coalesce($6,sync_enabled),status=coalesce($7,status),updated_at=now() WHERE team_id=$1 AND id=$2 RETURNING *`,
            [
              req.identity.team.id,
              target(req.params),
              b.riotId ?? null,
              'displayName' in b,
              b.displayName ?? null,
              b.syncEnabled ?? null,
              b.status ?? null,
            ],
          )
        )[0],
      ),
    };
  });
  for (const action of ['revoke', 'tokens'])
    app.post(path + '/' + action, async (req) =>
      db.transaction(async (tx) => {
        const { revokeExisting } = z
          .strictObject({ revokeExisting: z.boolean().default(true) })
          .parse(req.body ?? {});
        const m = requireValue(
          (
            await tx.query<TeamMember>(
              'UPDATE team_members SET status=$3,updated_at=now() WHERE team_id=$1 AND id=$2 RETURNING *',
              [req.identity.team.id, target(req.params), action === 'revoke' ? 'revoked' : 'active'],
            )
          )[0],
        );
        if (action === 'revoke' || revokeExisting) await revoke(tx, m.id);
        return action === 'tokens' ? issue(tx, m) : { member: m };
      }),
    );
}
