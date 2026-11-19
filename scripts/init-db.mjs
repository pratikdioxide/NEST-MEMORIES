// Creates the tables in Neon. Safe to run many times.
// Usage: npm run db:init   (reads DATABASE_URL from .env.local)
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. Put it in .env.local first.');
  process.exit(1);
}
const sql = neon(url);
const statements = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);

for (const s of statements) {
  await sql.query(s);
}
console.log(`Done. ${statements.length} statements applied.`);
