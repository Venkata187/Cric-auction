import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { parse } from 'csv-parse/sync';
import type { RowDataPacket } from 'mysql2/promise';
import { connectDatabase, importCatalog, importOverseas } from './database';

config({ path: ['.env', '../backend/.env', '../.env'], quiet: true });
const [command, csvPath] = process.argv.slice(2);
const pool = connectDatabase();
try {
  switch (command) {
    case 'migrate': {
      const directory = new URL('../migrations/', import.meta.url);
      await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(120) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
      const [applied] = await pool.query<RowDataPacket[]>('SELECT name FROM schema_migrations');
      const names = new Set(applied.map(row => row.name));
      for (const file of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
        if (names.has(file)) continue;
        const sql = await readFile(new URL(file, directory), 'utf8');
        for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) {
          await pool.query(statement);
        }
        await pool.execute('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
        console.log(`Applied ${file}`);
      }
      break;
    }
    case 'import-players':
    case 'compute-ratings':
      await importCatalog(pool, command === 'compute-ratings');
      console.log('Player catalog updated.');
      break;
    case 'import-overseas': {
      if (!csvPath) throw new Error('Supply a CSV with player_id,is_overseas columns.');
      const path = resolve(process.env.INIT_CWD ?? process.cwd(), csvPath);
      const rows = parse(await readFile(path, 'utf8'), { columns: true, trim: true, skip_empty_lines: true, bom: true });
      await importOverseas(pool, rows);
      console.log(`Updated ${rows.length} overseas assignments.`);
      break;
    }
    default:
      throw new Error('Unknown database command.');
  }
} finally {
  await pool.end();
}