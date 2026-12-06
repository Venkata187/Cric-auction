import { readFileSync } from 'node:fs';
import { createPool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import type { Player, PlayersResponse } from '@arena/shared';
import seed from '../data/players.json';
import scoring from '../../shared/scoring.json';

export function connectDatabase() {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error('Set DATABASE_URL before running this command.');
  const url = new URL(value);
  if (url.protocol !== 'mysql:') throw new Error('DATABASE_URL must use mysql://.');
  const sslEnabled = process.env.NODE_ENV === 'production' || process.env.DB_SSL === 'true';
  return createPool({
    host: url.hostname, port: Number(url.port) || 3306, user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: 6, enableKeepAlive: true,
    ssl: sslEnabled ? {
      rejectUnauthorized: true, verifyIdentity: true,
      ...(process.env.DB_SSL_CA ? { ca: readFileSync(process.env.DB_SSL_CA, 'utf8') } : {}),
    } : undefined,
  });
}

export type Database = ReturnType<typeof connectDatabase>;

export function parseJSON<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

export async function loadCatalog(pool?: Database): Promise<PlayersResponse> {
  const catalog = seed as PlayersResponse;
  if (!pool) return catalog;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT is_overseas, impact_rating, tier, base_price_lakh, data_json FROM players ORDER BY impact_rating DESC, name');
  if (!rows.length) throw new Error('The players table is empty. Run npm run import-players.');
  const known = new Map(catalog.players.map(player => [player.id, player]));
  const players: Player[] = rows.map(row => {
    const player = parseJSON<Player>(row.data_json);
    const verified = known.get(player.id);
    const overseas = row.is_overseas === null ? verified?.overseas ?? null : Boolean(row.is_overseas);
    const profile = overseas === verified?.overseas ? verified : overseas === player.overseas ? player : undefined;
    return {
      ...player, overseas, country: profile?.country, countrySource: profile?.countrySource,
      rating: Number(row.impact_rating), tier: row.tier, base: row.base_price_lakh,
    };
  });
  return {
    players,
    meta: { ...catalog.meta, poolSize: players.filter(player => player.career.matches >= scoring.minimumCareerMatches).length,
      totalPlayers: players.length, overseasUnknown: players.filter(player => player.active && player.overseas === null).length },
  };
}

export async function importCatalog(pool: Database, updateOnly = false) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (updateOnly) {
      const [rows] = await connection.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM players');
      if (!Number(rows[0].total)) throw new Error('Run npm run import-players before computing database ratings.');
    }
    for (const player of (seed as PlayersResponse).players) {
      if (updateOnly) {
        await connection.execute('UPDATE players SET name=?, role=?, is_wicketkeeper=?, active_2026=?, impact_rating=?, tier=?, base_price_lakh=?, data_json=?, is_overseas=COALESCE(is_overseas, ?) WHERE player_id=?',
          [player.name, player.role, player.keeper, player.active, player.rating, player.tier, player.base, JSON.stringify(player), player.overseas, player.id]);
      } else {
        await connection.execute(
          `INSERT INTO players (player_id, name, role, is_wicketkeeper, is_overseas, active_2026, impact_rating, tier, base_price_lakh, data_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name=VALUES(name), role=VALUES(role), is_wicketkeeper=VALUES(is_wicketkeeper),
           is_overseas=COALESCE(is_overseas, VALUES(is_overseas)),
           active_2026=VALUES(active_2026), impact_rating=VALUES(impact_rating), tier=VALUES(tier),
           base_price_lakh=VALUES(base_price_lakh), data_json=VALUES(data_json)`,
          [player.id, player.name, player.role, player.keeper, player.overseas, player.active, player.rating,
            player.tier, player.base, JSON.stringify(player)],
        );
      }
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function importOverseas(pool: Database, records: { player_id: string; is_overseas: string }[]) {
  if (!records.length) throw new Error('The overseas CSV has no data rows.');
  const connection = await pool.getConnection();
  const seen = new Set<string>();
  try {
    await connection.beginTransaction();
    for (const row of records) {
      const value = row.is_overseas?.toLowerCase();
      if (!/^[a-f\d]{8}$/i.test(row.player_id) || !['0', '1', 'true', 'false'].includes(value) || seen.has(row.player_id)) {
        throw new Error(`Invalid or repeated overseas row for ${row.player_id ?? 'missing player_id'}.`);
      }
      seen.add(row.player_id);
      const [result] = await connection.execute<ResultSetHeader>('UPDATE players SET is_overseas=? WHERE player_id=?',
        [value === '1' || value === 'true', row.player_id]);
      if (!result.affectedRows) throw new Error(`Unknown player ID ${row.player_id}.`);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
