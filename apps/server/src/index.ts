import { migrate, postgres } from './db.js';
import { createApp } from './app.js';
const db = postgres();
await migrate(db);
const app = await createApp(db);
app.addHook('onClose', () => db.close());
await app.listen({ host: '0.0.0.0', port: 3000 });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close());
