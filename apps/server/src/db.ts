import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

export interface SQL {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
}
export interface Database extends SQL {
  transaction<T>(fn: (tx: SQL) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Both adapters expose camelCase JSON fields, safe numeric ids and ISO timestamps.
export function adapter(client: {
  query(sql: string, params: unknown[]): Promise<{ rows: object[] }>;
  exec(sql: string): Promise<unknown>;
}): SQL {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const { rows } = await client.query(sql, params);
      return rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => {
            const name = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
            if (value instanceof Date) value = value.toISOString();
            if (
              typeof value === 'string' &&
              /^(id|teamId|memberId|matchId|tokenId|uploaderMemberId|lastSyncedByMemberId|.*Ms)$/.test(
                name,
              ) &&
              /^\d+$/.test(value)
            ) {
              value = Number(value);
              if (!Number.isSafeInteger(value)) throw Error('Unsafe bigint');
            }
            return [name, value];
          }),
        ),
      ) as T[];
    },
    async exec(sql) {
      await client.exec(sql);
    },
  };
}
export function postgres(): Database {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const wrap = (client: pg.Pool | pg.PoolClient) =>
    adapter({ query: (s, p) => client.query(s, p), exec: (s) => client.query(s) });
  return {
    ...wrap(pool),
    close: () => pool.end(),
    async transaction(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const result = await fn(wrap(c));
        await c.query('COMMIT');
        return result;
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    },
  };
}
export async function migrate(db: Database, dir = new URL('../migrations/', import.meta.url)) {
  await db.transaction(async (tx) => {
    await tx.exec(
      'SELECT pg_advisory_xact_lock(72002400); CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if ((await tx.query('SELECT 1 FROM schema_migrations WHERE version=$1', [file])).length) continue;
      await tx.exec(await readFile(new URL(file, dir), 'utf8'));
      await tx.query('INSERT INTO schema_migrations(version) VALUES ($1)', [file]);
    }
  });
}
