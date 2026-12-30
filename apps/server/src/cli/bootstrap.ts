import { parseArgs } from 'node:util';
import { migrate, postgres } from '../db.js';
import { bootstrap } from '../common.js';
const { values: v } = parseArgs({
  options: {
    'team-name': { type: 'string' },
    'area-id': { type: 'string' },
    'admin-riot-id': { type: 'string' },
    slug: { type: 'string' },
  },
});
const db = postgres();
try {
  await migrate(db, new URL('../../migrations/', import.meta.url));
  const result = await bootstrap(
    db,
    v['team-name'] ?? '',
    Number(v['area-id'] ?? process.env.TEAM_DEFAULT_AREA_ID),
    v['admin-riot-id'] ?? '',
    v.slug,
  );
  console.log(result ? result.token + '\n' + result.inviteUrl : 'Team already initialized');
} finally {
  await db.close();
}
