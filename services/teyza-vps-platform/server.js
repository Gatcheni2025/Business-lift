'use strict';
// VPS entry for teyzaMobile. Nginx proxies /api/mobile/v1 and /teyzaMobile here.
const http = require('node:http');
const fs = require('node:fs');
const { Pool } = require('pg');
const { createDocumentStore, createPostgresBackend } = require('./document-store');
const { createFileBucket } = require('./files');
const { createAuth } = require('./auth');
const { installFirebaseShim } = require('./firebase-shim');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = createDocumentStore(createPostgresBackend(pool), {
  async onWrite(path) {
    await pool.query(
      `INSERT INTO teyza_platform.jobs(id, kind, payload) VALUES ($1, 'document-write', $2::jsonb)`,
      [require('node:crypto').randomUUID(), JSON.stringify({ path })],
    );
  },
});
const bucket = createFileBucket({
  root: process.env.TEYZA_FILE_ROOT || '/var/lib/teyza/files',
  secret: process.env.TEYZA_FILE_SIGNING_SECRET || '',
  publicBaseUrl: process.env.TEYZA_PUBLIC_BASE_URL || 'https://admin.teyza.co.za',
});
const auth = createAuth({
  pool,
  secret: process.env.TEYZA_AUTH_SECRET || '',
  mode: process.env.TEYZA_AUTH_MODE || 'transition',
  hashParams: {
    signerKey: process.env.TEYZA_FIREBASE_SCRYPT_SIGNER_KEY || '',
    saltSeparator: process.env.TEYZA_FIREBASE_SCRYPT_SALT_SEPARATOR || '',
    rounds: Number(process.env.TEYZA_FIREBASE_SCRYPT_ROUNDS || 8),
    memCost: Number(process.env.TEYZA_FIREBASE_SCRYPT_MEM_COST || 14),
  },
});

const shimAuth = {
  verifyIdToken: (token) => auth.verifyIdToken(token),
  getUser: (uid) => auth.getUser(uid),
  getUserByEmail: (email) => auth.getUserByEmail(email),
  createUser: (values) => auth.createUser(values),
  updateUser: (uid, values) => auth.updateUser(uid, values),
  deleteUser: (uid) => auth.deleteUser(uid),
  revokeRefreshTokens: (uid) => auth.revokeRefreshTokens(uid),
  listUsers: (limit, pageToken) => auth.listUsers(limit, pageToken),
  createCustomToken: async (uid) => auth.signJwt({ uid, custom: true }),
};

installFirebaseShim({ db, bucket, auth: shimAuth });
const mobile = require('../teyza-mobile-v39/index.js');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function adapt(req, res, raw, url) {
  req.rawBody = raw;
  req.path = url.pathname;
  req.query = Object.fromEntries(url.searchParams.entries());
  req.get = (name) => req.headers[String(name).toLowerCase()];
  try { req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; }
  catch (_) { req.body = {}; }
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  res.set = (name, value) => { res.setHeader(name, value); return res; };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/mobile/v1/health')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, service: 'teyza-mobile-vps', authMode: process.env.TEYZA_AUTH_MODE || 'transition' }));
    return;
  }
  if (url.pathname.startsWith('/api/files/v1/')) {
    const objectPath = url.pathname.slice('/api/files/v1/'.length);
    const disk = bucket.verify(objectPath, url.searchParams.get('expires'), url.searchParams.get('signature'));
    if (!disk || !fs.existsSync(disk)) { res.statusCode = 403; res.end('File link expired.'); return; }
    fs.createReadStream(disk).pipe(res);
    return;
  }
  if (url.pathname.startsWith('/api/auth/v1/')) {
    const raw = await readBody(req);
    let body = {};
    try { body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch (_) { body = {}; }
    try {
      let result;
      if (url.pathname === '/api/auth/v1/otp/request') result = await auth.requestOtp(body.destination, body.channel === 'sms' ? 'sms' : 'email');
      else if (url.pathname === '/api/auth/v1/otp/verify') result = await auth.verifyOtp(body.challengeId, body.code);
      else if (url.pathname === '/api/auth/v1/password') result = await auth.signInWithPassword(body.email, body.password);
      else { res.statusCode = 404; res.end('Not found'); return; }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, ...result }));
    } catch (error) {
      res.statusCode = error.status || 503;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: error.message || 'Sign-in failed.' }));
    }
    return;
  }
  if (url.pathname === '/teyzaMobile' || url.pathname === '/api/mobile/v1' || url.pathname.startsWith('/api/mobile/v1/')) {
    const raw = await readBody(req);
    adapt(req, res, raw, url);
    await mobile.teyzaMobile(req, res);
    return;
  }
  res.statusCode = 404;
  res.end('Not found');
});

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  server.listen(port, '127.0.0.1', () => console.log('teyza-mobile-vps listening on ' + port));
}

module.exports = { server };
