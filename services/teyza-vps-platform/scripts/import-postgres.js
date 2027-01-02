'use strict';
// Imports a Firestore NDJSON export into teyza_platform.documents.
// Usage: node scripts/import-postgres.js /var/backups/teyza/firestore.ndjson
const fs = require('node:fs');
const readline = require('node:readline');
const { Pool } = require('pg');
const { splitPath } = require('../document-store');

async function main() {
  const source = process.argv[2];
  if (!source) throw new Error('Pass the NDJSON export path.');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const counts = {};
  const input = readline.createInterface({ input: fs.createReadStream(source) });
  for await (const line of input) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    const { collection, docId, path } = splitPath(row.path);
    await pool.query(
      `INSERT INTO teyza_platform.documents(path, collection, doc_id, data, updated_at)
       VALUES ($1,$2,$3,$4::jsonb, now())
       ON CONFLICT (path) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
      [path, collection, docId, JSON.stringify(row.data || {})],
    );
    counts[collection] = (counts[collection] || 0) + 1;
  }
  await pool.query(
    `INSERT INTO teyza_platform.import_runs(id, source, finished_at, counts, ok)
     VALUES ($1,$2, now(), $3::jsonb, true)`,
    [require('node:crypto').randomUUID(), source, JSON.stringify(counts)],
  );
  console.log(JSON.stringify({ ok: true, counts }));
  await pool.end();
}

main().catch((error) => { console.error(error); process.exit(1); });
