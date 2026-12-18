// Usage: DATABASE_URL=... node scripts/restore.js backup.jsonl.gz --yes
// DESTRUCTIVE: replaces all application data with the backup. Schema must already be migrated.
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { pool } from '../server/db.js';
import { BACKUP_TABLES } from '../server/routes/adminx.js';

const [file, flag] = process.argv.slice(2);
if (!file || flag !== '--yes') { console.error('usage: node scripts/restore.js <backup.jsonl.gz> --yes   (replaces ALL data)'); process.exit(1); }
const c = await pool.connect();
try {
  await c.query('BEGIN');
  await c.query(`TRUNCATE ${[...BACKUP_TABLES].reverse().join(',')} RESTART IDENTITY CASCADE`);
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()) });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const { table, rows } = JSON.parse(line);
    if (!BACKUP_TABLES.includes(table)) throw new Error('unexpected table ' + table);
    if (rows.length) await c.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
    const seq = await c.query(`SELECT pg_get_serial_sequence($1,'id') AS s FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='id'`, [table]);
    if (seq.rows[0]?.s) await c.query(`SELECT setval($1, COALESCE((SELECT MAX(id) FROM ${table}),0)+1, false)`, [seq.rows[0].s]);
    console.log('restored', table, rows.length);
  }
  await c.query('COMMIT');
} catch (e) { await c.query('ROLLBACK'); console.error('restore failed, nothing changed:', e.message); process.exitCode = 1; }
finally { c.release(); await pool.end(); }
