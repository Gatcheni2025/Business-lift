'use strict';
// Copies Firebase Storage objects to TEYZA_FILE_ROOT and records them in Postgres.
// Usage: node scripts/copy-storage.js
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const admin = require('../../teyza-mobile-v39/node_modules/firebase-admin');

async function main() {
  if (!admin.apps.length) admin.initializeApp({ storageBucket: process.env.TEYZA_FIREBASE_BUCKET || 'business-lift-3c19c.firebasestorage.app' });
  const bucket = admin.storage().bucket();
  const root = process.env.TEYZA_FILE_ROOT || '/var/lib/teyza/files';
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const [files] = await bucket.getFiles();
  let copied = 0;
  for (const file of files) {
    const [bytes] = await file.download();
    const target = path.join(root, file.name);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o750 });
    fs.writeFileSync(target, bytes, { mode: 0o640 });
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    await pool.query(
      `INSERT INTO teyza_platform.files(object_path, content_type, byte_size, sha256)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (object_path) DO UPDATE SET byte_size=EXCLUDED.byte_size, sha256=EXCLUDED.sha256`,
      [file.name, file.metadata?.contentType || null, bytes.length, sha],
    );
    copied += 1;
  }
  console.log(JSON.stringify({ ok: true, copied }));
  await pool.end();
}

main().catch((error) => { console.error(error); process.exit(1); });
