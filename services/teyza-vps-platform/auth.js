'use strict';
// VPS sessions. Access tokens are HMAC JWTs. Firebase ID tokens stay accepted
// only while TEYZA_AUTH_MODE=transition, so existing app builds keep working
// until the owner switches the Flutter client to VPS sessions.
const crypto = require('node:crypto');
const { verifyFirebasePassword } = require('./firebase-password');

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signJwt(payload, secret, ttlSeconds = 3600) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  const sig = crypto.createHmac('sha256', secret).update(header + '.' + body).digest('base64url');
  return header + '.' + body + '.' + sig;
}

function readJwt(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac('sha256', secret).update(parts[0] + '.' + parts[1]).digest('base64url');
  const given = Buffer.from(parts[2]);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function hashSecret(value, secret) {
  return crypto.createHmac('sha256', secret).update(String(value)).digest('hex');
}

function createAuth({ pool, secret, hashParams, mode = 'transition', sendOtp }) {
  async function userByUid(uid) {
    const result = await pool.query('SELECT * FROM teyza_platform.users WHERE uid=$1', [uid]);
    return result.rows[0] || null;
  }

  function publicUser(row) {
    return {
      uid: row.uid,
      email: row.email,
      emailVerified: row.email_verified === true,
      phoneNumber: row.phone,
      disabled: row.disabled === true,
      displayName: row.display_name,
    };
  }

  async function issue(row) {
    if (!row || row.disabled) throw Object.assign(new Error('This account is disabled.'), { status: 403 });
    const token = signJwt({ uid: row.uid, email: row.email, email_verified: row.email_verified === true }, secret);
    await pool.query(
      'INSERT INTO teyza_platform.sessions(id, uid, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval \'1 hour\')',
      [crypto.randomUUID(), row.uid, hashSecret(token, secret)],
    );
    return { token, user: publicUser(row) };
  }

  return {
    signJwt: (payload) => signJwt(payload, secret),
    async verifyIdToken(token) {
      const payload = readJwt(token, secret);
      if (payload?.uid) {
        const row = await userByUid(payload.uid);
        if (!row || row.disabled) throw Object.assign(new Error('Session expired.'), { status: 401 });
        return { uid: row.uid, email: row.email, email_verified: row.email_verified === true };
      }
      if (mode === 'transition') {
        const error = Object.assign(new Error('Firebase session needs the transition verifier.'), { code: 'FIREBASE_TRANSITION' });
        throw error;
      }
      throw Object.assign(new Error('Session expired. Sign in again.'), { status: 401 });
    },
    async getUser(uid) {
      const row = await userByUid(uid);
      if (!row) throw Object.assign(new Error('User not found.'), { code: 'auth/user-not-found' });
      return publicUser(row);
    },
    async getUserByEmail(email) {
      const result = await pool.query('SELECT * FROM teyza_platform.users WHERE lower(email)=lower($1)', [email]);
      if (!result.rows[0]) throw Object.assign(new Error('User not found.'), { code: 'auth/user-not-found' });
      return publicUser(result.rows[0]);
    },
    async createUser(values) {
      const uid = values.uid || crypto.randomUUID();
      await pool.query(
        `INSERT INTO teyza_platform.users(uid, email, phone, email_verified, display_name, hash_algorithm)
         VALUES ($1,$2,$3,$4,$5,'vps')`,
        [uid, values.email || null, values.phoneNumber || null, values.emailVerified === true, values.displayName || null],
      );
      return publicUser(await userByUid(uid));
    },
    async updateUser(uid, values) {
      await pool.query(
        `UPDATE teyza_platform.users SET
           email=COALESCE($2, email),
           disabled=COALESCE($3, disabled),
           email_verified=COALESCE($4, email_verified),
           updated_at=now()
         WHERE uid=$1`,
        [uid, values.email ?? null, values.disabled ?? null, values.emailVerified ?? null],
      );
      return publicUser(await userByUid(uid));
    },
    async deleteUser(uid) {
      await pool.query('UPDATE teyza_platform.sessions SET revoked_at=now() WHERE uid=$1', [uid]);
      await pool.query('DELETE FROM teyza_platform.users WHERE uid=$1', [uid]);
    },
    async revokeRefreshTokens(uid) {
      await pool.query('UPDATE teyza_platform.sessions SET revoked_at=now() WHERE uid=$1 AND revoked_at IS NULL', [uid]);
    },
    async listUsers(limit = 100) {
      const result = await pool.query('SELECT * FROM teyza_platform.users ORDER BY uid LIMIT $1', [limit]);
      return { users: result.rows.map(publicUser) };
    },
    async requestOtp(destination, channel) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO teyza_platform.otp_challenges(id, destination, channel, code_hash, expires_at)
         VALUES ($1,$2,$3,$4, now() + interval '10 minutes')`,
        [id, destination, channel, hashSecret(code, secret)],
      );
      if (sendOtp) await sendOtp({ destination, channel, code });
      return { challengeId: id, expiresInSeconds: 600 };
    },
    async verifyOtp(challengeId, code) {
      const result = await pool.query('SELECT * FROM teyza_platform.otp_challenges WHERE id=$1', [challengeId]);
      const row = result.rows[0];
      if (!row || row.consumed_at || new Date(row.expires_at) < new Date() || row.attempts >= 5) {
        throw Object.assign(new Error('That code is no longer valid.'), { status: 401 });
      }
      await pool.query('UPDATE teyza_platform.otp_challenges SET attempts=attempts+1 WHERE id=$1', [challengeId]);
      if (row.code_hash !== hashSecret(code, secret)) throw Object.assign(new Error('That code is incorrect.'), { status: 401 });
      await pool.query('UPDATE teyza_platform.otp_challenges SET consumed_at=now() WHERE id=$1', [challengeId]);
      const field = row.channel === 'sms' ? 'phone' : 'email';
      let user = (await pool.query(`SELECT * FROM teyza_platform.users WHERE ${field}=$1`, [row.destination])).rows[0];
      if (!user) {
        const uid = crypto.randomUUID();
        await pool.query(
          `INSERT INTO teyza_platform.users(uid, email, phone, email_verified, phone_verified, hash_algorithm)
           VALUES ($1,$2,$3,$4,$5,'vps')`,
          [uid, field === 'email' ? row.destination : null, field === 'phone' ? row.destination : null, field === 'email', field === 'phone'],
        );
        user = await userByUid(uid);
      }
      return issue(user);
    },
    async signInWithPassword(email, password) {
      const result = await pool.query('SELECT * FROM teyza_platform.users WHERE lower(email)=lower($1)', [email]);
      const row = result.rows[0];
      if (!row?.password_hash) throw Object.assign(new Error('Email or password is incorrect.'), { status: 401 });
      const ok = row.hash_algorithm === 'firebase-scrypt'
        ? verifyFirebasePassword(password, row.password_hash, row.password_salt, hashParams)
        : false;
      if (!ok) throw Object.assign(new Error('Email or password is incorrect.'), { status: 401 });
      return issue(row);
    },
    async importFirebaseUser(record) {
      await pool.query(
        `INSERT INTO teyza_platform.users(uid, email, phone, email_verified, phone_verified, disabled, display_name, password_hash, password_salt, hash_algorithm, firebase_uid)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'firebase-scrypt',$1)
         ON CONFLICT (uid) DO UPDATE SET
           email=EXCLUDED.email, phone=EXCLUDED.phone, password_hash=EXCLUDED.password_hash,
           password_salt=EXCLUDED.password_salt, disabled=EXCLUDED.disabled, updated_at=now()`,
        [record.localId || record.uid, record.email || null, record.phoneNumber || null, record.emailVerified === true,
          Boolean(record.phoneNumber), record.disabled === true, record.displayName || null, record.passwordHash || null, record.salt || null],
      );
    },
  };
}

module.exports = { createAuth, signJwt, readJwt };
