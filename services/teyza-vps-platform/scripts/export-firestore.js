'use strict';
// One-off export. Needs Google credentials only for this read. Writes NDJSON.
// Usage: node scripts/export-firestore.js /var/backups/teyza/firestore.ndjson
const fs = require('node:fs');
const admin = require('../../teyza-mobile-v39/node_modules/firebase-admin');

async function exportCollection(db, ref, out, counts) {
  const snap = await ref.get();
  for (const doc of snap.docs) {
    const path = doc.ref.path;
    out.write(JSON.stringify({ path, data: doc.data() }) + '\n');
    const collection = path.split('/').slice(0, -1).join('/');
    counts[collection] = (counts[collection] || 0) + 1;
    const children = await doc.ref.listCollections();
    for (const child of children) await exportCollection(db, child, out, counts);
  }
}

async function main() {
  const target = process.argv[2];
  if (!target) throw new Error('Pass the output NDJSON path.');
  if (!admin.apps.length) admin.initializeApp();
  const db = admin.firestore();
  const out = fs.createWriteStream(target);
  const counts = {};
  const roots = await db.listCollections();
  for (const collection of roots) await exportCollection(db, collection, out, counts);
  await new Promise((resolve) => out.end(resolve));
  fs.writeFileSync(target + '.counts.json', JSON.stringify(counts, null, 2));
  console.log(JSON.stringify({ ok: true, collections: Object.keys(counts).length, counts }));
}

main().catch((error) => { console.error(error); process.exit(1); });
