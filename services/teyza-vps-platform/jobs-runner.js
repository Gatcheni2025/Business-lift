'use strict';
// Runs queued document triggers and the former Cloud Scheduler jobs once.
// systemd starts this from teyza-mobile-jobs.timer.
const { Pool } = require('pg');
const { createDocumentStore, createPostgresBackend } = require('./document-store');
const { createFileBucket } = require('./files');
const { createAuth } = require('./auth');
const { installFirebaseShim } = require('./firebase-shim');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = createDocumentStore(createPostgresBackend(pool));
  const bucket = createFileBucket({
    root: process.env.TEYZA_FILE_ROOT || '/var/lib/teyza/files',
    secret: process.env.TEYZA_FILE_SIGNING_SECRET || 'local',
    publicBaseUrl: process.env.TEYZA_PUBLIC_BASE_URL || 'https://admin.teyza.co.za',
  });
  const auth = createAuth({ pool, secret: process.env.TEYZA_AUTH_SECRET || 'local', mode: 'vps', hashParams: {} });
  const registry = installFirebaseShim({ db, bucket, auth });
  require('../teyza-mobile-v39/index.js');

  const due = await pool.query(
    `SELECT id, kind, payload FROM teyza_platform.jobs
     WHERE status='queued' AND run_after <= now()
     ORDER BY created_at LIMIT 40`,
  );
  for (const job of due.rows) {
    try {
      if (job.kind === 'document-write') {
        for (const trigger of registry.triggers) {
          await trigger.handler({ params: {}, data: null, path: job.payload.path });
        }
      }
      await pool.query(`UPDATE teyza_platform.jobs SET status='done', updated_at=now() WHERE id=$1`, [job.id]);
    } catch (error) {
      await pool.query(
        `UPDATE teyza_platform.jobs SET status='queued', attempts=attempts+1, last_error=$2, run_after=now() + interval '5 minutes', updated_at=now() WHERE id=$1`,
        [job.id, String(error.message || error).slice(0, 300)],
      );
    }
  }

  if (process.env.TEYZA_RUN_SCHEDULES === '1') {
    for (const schedule of registry.schedules) {
      await schedule.handler();
    }
  }
  await pool.end();
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { main };
