import { resolve } from 'node:path';
import { config } from 'dotenv';
import { connectDatabase, loadCatalog } from '@arena/db';
import { FileStore, MySqlStore } from './store';
import { createAuctionServer } from './http';

config({ path: ['.env', '../.env'], quiet: true });
const production = process.env.NODE_ENV === 'production';
const origins = (process.env.CLIENT_ORIGIN ??
  (production ? '' : 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173'))
  .split(',').map(value => value.trim()).filter(Boolean);
if (production && (!process.env.DATABASE_URL || !origins.length)) {
  throw new Error('Production requires DATABASE_URL and CLIENT_ORIGIN.');
}
const pool = process.env.DATABASE_URL ? connectDatabase() : undefined;
const store = pool ? new MySqlStore(pool) : new FileStore(process.env.ROOM_DATA_DIR || resolve('.runtime'));
const catalog = await loadCatalog(pool);
if (catalog.meta.overseasUnknown) console.warn(
  `${catalog.meta.overseasUnknown} active players are excluded pending registration verification.`,
);
const app = await createAuctionServer(store, catalog, origins);
const port = await app.listen(Number(process.env.PORT || 4000));
console.log(`Auction Arena listening on http://localhost:${port}`);
async function stop() {
  await app.close();
  await pool?.end();
}
process.once('SIGTERM', () => { void stop(); });
process.once('SIGINT', () => { void stop(); });
