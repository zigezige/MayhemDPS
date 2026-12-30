import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import limit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { ApiError, baseUrl } from './common.js';
import type { Database } from './db.js';
import { auth } from './auth.js';
import { sync } from './sync.js';
import { queries } from './queries.js';

export async function createApp(db: Database) {
  const app = Fastify({
    logger: false,
    trustProxy: process.env.NODE_ENV === 'production' ? (_address, hop) => hop === 0 : false,
  });
  const origins = [baseUrl(), 'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'];
  if (process.env.NODE_ENV !== 'production') origins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  await app.register(cors, {
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  await app.register(cookie);
  await app.register(limit, { global: false });
  app.setNotFoundHandler(async () => {
    throw new ApiError(404, 'NOT_FOUND', 'Route not found');
  });
  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _, reply) => {
    const e =
      err instanceof ApiError
        ? err
        : err.code === '23505'
          ? new ApiError(409, 'CONFLICT', 'Duplicate record')
          : err.statusCode === 429
            ? new ApiError(429, 'RATE_LIMITED', 'Too many requests')
            : err.statusCode === 413
              ? new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body too large')
              : err instanceof ZodError || (err.statusCode ?? 500) < 500
                ? new ApiError(400, 'INVALID_REQUEST', 'Invalid request')
                : new ApiError(500, 'INTERNAL_ERROR', 'Internal server error');
    if (e.statusCode === 500)
      console.error('API request failed', err instanceof Error ? err.constructor.name : 'Unknown');
    reply.code(e.statusCode).send({ error: { code: e.code, message: e.message, details: e.details } });
  });
  auth(app, db);
  sync(app, db);
  queries(app, db);
  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });
  return app;
}
