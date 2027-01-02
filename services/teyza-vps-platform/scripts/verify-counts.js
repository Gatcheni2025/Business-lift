'use strict';
// Compares export counts with PostgreSQL counts. Exit 1 if any collection differs.
const fs = require('node:fs');
const { Pool } = require('pg');

async function main() {
  const countsPath = process.argv[2];
  if (!countsPath) throw new Error('Pass the export counts JSON path.');
  const expected = JSON.parse(fs.readFileSync(countsPath, 'utf8'));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const result = await pool.query('SELECT collection, count(*)::int AS n FROM teyza_platform.documents GROUP BY collection');
  const actual = Object.fromEntries(result.rows.map((row) => [row.collection, row.n]));
  const mismatches = [];
  for (const [collection, count] of Object.entries(expected)) {
    if ((actual[collection] || 0) !== count) mismatches.push({ collection, expected: count, actual: actual[collection] || 0 });
  }
  console.log(JSON.stringify({ ok: mismatches.length === 0, mismatches, actual }));
  await pool.end();
  if (mismatches.length) process.exit(1);
}

main().catch((error) => { console.error(error); process.exit(1); });
