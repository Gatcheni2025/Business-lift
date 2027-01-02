'use strict';
// Verifies a password against a Firebase Auth export hash.
// Firebase SCRYPT: scrypt(password, salt + saltSeparator, N=2^memCost, r=rounds, p=1, dkLen=64),
// then AES-256-CTR of the project signer key with a zero IV. The stored hash is base64.
const crypto = require('node:crypto');

function b64(value) {
  return Buffer.from(String(value || ''), 'base64');
}

function firebasePasswordHash(password, salt, params) {
  const rounds = Number(params.rounds);
  const memCost = Number(params.memCost);
  if (!Number.isInteger(rounds) || rounds < 1 || !Number.isInteger(memCost) || memCost < 1) {
    throw new Error('Firebase scrypt parameters are missing.');
  }
  const derived = crypto.scryptSync(String(password), Buffer.concat([b64(salt), b64(params.saltSeparator)]), 64, {
    N: 2 ** memCost,
    r: rounds,
    p: 1,
    maxmem: 256 * 1024 * 1024,
  });
  const cipher = crypto.createCipheriv('aes-256-ctr', derived.subarray(0, 32), Buffer.alloc(16));
  return Buffer.concat([cipher.update(b64(params.signerKey)), cipher.final()]).toString('base64');
}

function verifyFirebasePassword(password, passwordHash, salt, params) {
  if (!passwordHash || !salt || !params?.signerKey) return false;
  const actual = Buffer.from(firebasePasswordHash(password, salt, params), 'base64');
  const expected = Buffer.from(String(passwordHash), 'base64');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

module.exports = { firebasePasswordHash, verifyFirebasePassword };
