import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

// Applies db/schema.sql against DATABASE_URL. Idempotent (uses IF NOT EXISTS).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, '../../../../db/schema.sql');
const positionsPath = path.resolve(__dirname, '../../../../db/seed/positions.sql');

async function migrate() {
  const sql = fs.readFileSync(schemaPath, 'utf8');
  console.log(`Applying schema from ${schemaPath} ...`);
  await pool.query(sql);

  // positions is required by the scorecard and portfolio paths but lives in
  // db/seed because the original production rollout applied it separately.
  // It is idempotent, so fresh local development databases should receive it
  // through the same migration command as the base schema.
  const positionsSql = fs.readFileSync(positionsPath, 'utf8');
  console.log(`Applying positions schema from ${positionsPath} ...`);
  await pool.query(positionsSql);
  console.log('Migration complete.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
