import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { ApiErrorCode, TeamMember, AuthResponse } from '@mayhemdps/shared';
import type { SQL } from './db.js';
declare module 'fastify' {
  interface FastifyRequest {
    identity: AuthResponse;
  }
}
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: ApiErrorCode,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function requireValue<T>(value: T | undefined): T {
  if (!value) throw new ApiError(404, 'NOT_FOUND', 'Record not found');
  return value;
}
export const id = z.coerce.number().int().positive();
export const label = z.string().trim().min(1).max(160);
export const puuid = label.toLowerCase();
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export const baseUrl = () => new URL(process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').origin;
export async function issue(tx: SQL, member: TeamMember) {
  const token = 'mdps_' + secret();
  await tx.query('INSERT INTO member_tokens(team_id,member_id,token_hash,token_prefix) VALUES($1,$2,$3,$4)', [
    member.teamId,
    member.id,
    hash(token),
    token.slice(0, 10),
  ]);
  return { member, token, inviteUrl: baseUrl() + '/invite#' + token };
}
export async function bootstrap(
  db: import('./db.js').Database,
  name: string,
  area: number,
  riotId: string,
  slug = 'default',
) {
  return db.transaction(async (tx) => {
    const [team] = await tx.query<{ id: number }>(
      'INSERT INTO teams(name,default_area_id,slug) VALUES($1,$2,$3) ON CONFLICT(slug) DO NOTHING RETURNING id',
      [label.parse(name), id.max(2147483647).parse(area), label.parse(slug)],
    );
    if (!team) return null;
    const [admin] = await tx.query<TeamMember>(
      "INSERT INTO team_members(team_id,area_id,riot_id,role) VALUES($1,$2,$3,'admin') RETURNING *",
      [team.id, area, label.parse(riotId)],
    );
    return issue(tx, admin);
  });
}
