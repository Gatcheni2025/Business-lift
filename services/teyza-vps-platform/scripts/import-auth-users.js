'use strict';
// Imports `firebase auth:export` JSON. Password hashes stay Firebase scrypt until
// the owner supplies the project hash parameters at sign-in time.
const fs = require('node:fs');
const { Pool } = require('pg');
const { createAuth } = require('../auth');

async function main() {
  const source = process.argv[2];
  if (!source) throw new Error('Pass the Firebase auth export JSON path.');
  const payload = JSON.parse(fs.readFileSync(source, 'utf8'));
  const users = payload.users || payload;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const auth = createAuth({ pool, secret: process.env.TEYZA_AUTH_SECRET || 'import', mode: 'vps', hashParams: {} });
  let imported = 0;
  for (const user of users) {
    await auth.importFirebaseUser(user);
    imported += 1;
  }
  const count = await pool.query('SELECT count(*)::int AS n FROM teyza_platform.users');
  console.log(JSON.stringify({ ok: count.rows[0].n >= imported, imported, stored: count.rows[0].n }));
  await pool.end();
}

main().catch((error) => { console.error(error); process.exit(1); });
