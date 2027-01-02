'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDocumentStore, createMemoryBackend, createPostgresBackend } = require('../document-store');
const { createFileBucket } = require('../files');
const { firebasePasswordHash, verifyFirebasePassword } = require('../firebase-password');
const { createAuth } = require('../auth');

const databaseUrl = process.env.DATABASE_URL || 'postgres://teyza:teyza@127.0.0.1:5432/teyza_platform';

test('document store filters, orders, and pages like the mobile service expects', async () => {
  const db = createDocumentStore(createMemoryBackend());
  await db.doc('teyzaPublicShops/b').set({ status: 'active', name: 'B' });
  await db.doc('teyzaPublicShops/a').set({ status: 'active', name: 'A' });
  await db.doc('teyzaPublicShops/c').set({ status: 'hidden', name: 'C' });
  const page = await db.collection('teyzaPublicShops').where('status', '==', 'active').orderBy('__name__').limit(1).get();
  assert.equal(page.docs[0].id, 'a');
  const next = await db.collection('teyzaPublicShops').where('status', '==', 'active').orderBy('__name__').startAfter('a').limit(5).get();
  assert.deepEqual(next.docs.map((row) => row.id), ['b']);
});

test('postgres document store commits and rolls back a transaction', async () => {
  const pool = new Pool({ connectionString: databaseUrl });
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  await pool.query('DELETE FROM teyza_platform.documents');
  const db = createDocumentStore(createPostgresBackend(pool));
  await db.runTransaction(async (tx) => {
    tx.set(db.doc('teyzaBilling/shop1'), { status: 'paid', monthlyCents: 9900 });
  });
  const saved = await db.doc('teyzaBilling/shop1').get();
  assert.equal(saved.data().status, 'paid');
  await assert.rejects(() => db.runTransaction(async (tx) => {
    tx.set(db.doc('teyzaBilling/shop1'), { status: 'changed' });
    throw new Error('stop');
  }));
  const again = await db.doc('teyzaBilling/shop1').get();
  assert.equal(again.data().status, 'paid');
  await pool.end();
});

test('signed file URLs reject a changed signature and serve the stored bytes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teyza-files-'));
  const bucket = createFileBucket({ root, secret: 'file-secret', publicBaseUrl: 'https://admin.teyza.co.za' });
  await bucket.file('teyza-private/shop/photo.jpg').save(Buffer.from('photo-bytes'));
  const url = new URL(bucket.signedUrl('teyza-private/shop/photo.jpg', 60));
  const disk = bucket.verify(url.pathname.slice('/api/files/v1/'.length), url.searchParams.get('expires'), url.searchParams.get('signature'));
  assert.equal(fs.readFileSync(disk, 'utf8'), 'photo-bytes');
  assert.equal(bucket.verify(url.pathname.slice('/api/files/v1/'.length), url.searchParams.get('expires'), '00'), null);
});

test('firebase scrypt verification accepts the exported hash and rejects a wrong password', () => {
  const params = {
    signerKey: Buffer.from('signer-key-for-test').toString('base64'),
    saltSeparator: Buffer.from('sep').toString('base64'),
    rounds: 8,
    memCost: 14,
  };
  const salt = Buffer.from('user-salt').toString('base64');
  const hash = firebasePasswordHash('correct horse', salt, params);
  assert.equal(verifyFirebasePassword('correct horse', hash, salt, params), true);
  assert.equal(verifyFirebasePassword('wrong', hash, salt, params), false);
});

test('imported firebase user can sign in and receives a VPS session', async () => {
  const pool = new Pool({ connectionString: databaseUrl });
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  const params = {
    signerKey: Buffer.from('signer-key-for-test').toString('base64'),
    saltSeparator: Buffer.from('sep').toString('base64'),
    rounds: 8,
    memCost: 14,
  };
  const salt = Buffer.from('user-salt').toString('base64');
  const auth = createAuth({ pool, secret: 'auth-secret', mode: 'vps', hashParams: params });
  await pool.query('DELETE FROM teyza_platform.sessions');
  await pool.query('DELETE FROM teyza_platform.users');
  await auth.importFirebaseUser({
    localId: 'user-1',
    email: 'seller@example.test',
    emailVerified: true,
    passwordHash: firebasePasswordHash('market-pass', salt, params),
    salt,
  });
  const session = await auth.signInWithPassword('seller@example.test', 'market-pass');
  const actor = await auth.verifyIdToken(session.token);
  assert.equal(actor.uid, 'user-1');
  assert.equal(actor.email_verified, true);
  await pool.end();
});
