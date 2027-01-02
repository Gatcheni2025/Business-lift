'use strict';
// Rewrites stored Firebase Storage and Cloud Function file URLs to the VPS file route.
const { Pool } = require('pg');

const replacements = [
  [/https:\/\/firebasestorage\.googleapis\.com\/[^"'\s]+/g, (url) => url],
  [/https:\/\/storage\.googleapis\.com\/[^"'\s]+/g, (url) => url],
];

function rewrite(value, publicBase) {
  if (typeof value === 'string') {
    return value
      .replaceAll('https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaMobile', publicBase.replace(/\/$/, '') + '/api/mobile/v1')
      .replace(/https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/([^?"']+)/g, (_, objectPath) => publicBase.replace(/\/$/, '') + '/api/files/v1/' + objectPath);
  }
  if (Array.isArray(value)) return value.map((item) => rewrite(item, publicBase));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item, publicBase)]));
  }
  return value;
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const publicBase = process.env.TEYZA_PUBLIC_BASE_URL || 'https://admin.teyza.co.za';
  const rows = await pool.query('SELECT path, data FROM teyza_platform.documents');
  let changed = 0;
  for (const row of rows.rows) {
    const next = rewrite(row.data, publicBase);
    if (JSON.stringify(next) !== JSON.stringify(row.data)) {
      await pool.query('UPDATE teyza_platform.documents SET data=$2::jsonb, updated_at=now() WHERE path=$1', [row.path, JSON.stringify(next)]);
      changed += 1;
    }
  }
  console.log(JSON.stringify({ ok: true, scanned: rows.rows.length, changed, unused: replacements.length }));
  await pool.end();
}

main().catch((error) => { console.error(error); process.exit(1); });
