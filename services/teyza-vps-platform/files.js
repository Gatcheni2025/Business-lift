'use strict';
// Private files live under TEYZA_FILE_ROOT, default /var/lib/teyza/files.
// Downloads use a short-lived HMAC URL. Nginx serves the bytes only after the
// Node service checks that signature.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function safeObjectPath(objectPath) {
  const clean = String(objectPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\') || path.isAbsolute(clean)) {
    throw Object.assign(new Error('Invalid file path.'), { status: 400 });
  }
  return clean;
}

function createFileBucket({ root, secret, publicBaseUrl }) {
  const base = path.resolve(root);
  fs.mkdirSync(base, { recursive: true, mode: 0o750 });

  function diskPath(objectPath) {
    const resolved = path.resolve(base, safeObjectPath(objectPath));
    if (!resolved.startsWith(base + path.sep) && resolved !== base) {
      throw Object.assign(new Error('Invalid file path.'), { status: 400 });
    }
    return resolved;
  }

  function sign(objectPath, expiresAt) {
    return crypto.createHmac('sha256', secret).update(objectPath + '\n' + expiresAt).digest('hex');
  }

  const bucket = {
    async getMetadata() {
      fs.accessSync(base, fs.constants.R_OK | fs.constants.W_OK);
      return [{ name: base }];
    },
    file(objectPath) {
      const clean = safeObjectPath(objectPath);
      return {
        async save(bytes) {
          const target = diskPath(clean);
          fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o750 });
          fs.writeFileSync(target, bytes, { mode: 0o640 });
        },
        async download() {
          return [fs.readFileSync(diskPath(clean))];
        },
        async delete(options) {
          try { fs.unlinkSync(diskPath(clean)); }
          catch (error) { if (!(options?.ignoreNotFound && error.code === 'ENOENT')) throw error; }
        },
        async exists() {
          return [fs.existsSync(diskPath(clean))];
        },
      };
    },
    signedUrl(objectPath, ttlSeconds = 300) {
      const clean = safeObjectPath(objectPath);
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      const signature = sign(clean, expiresAt);
      return `${publicBaseUrl.replace(/\/$/, '')}/api/files/v1/${encodeURIComponent(clean)}?expires=${expiresAt}&signature=${signature}`;
    },
    verify(objectPath, expires, signature) {
      const clean = safeObjectPath(decodeURIComponent(objectPath));
      if (!/^\d+$/.test(String(expires)) || Number(expires) < Math.floor(Date.now() / 1000)) return null;
      const expected = sign(clean, expires);
      const given = String(signature || '');
      if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return null;
      return diskPath(clean);
    },
  };
  return bucket;
}

module.exports = { createFileBucket, safeObjectPath };
