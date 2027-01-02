'use strict';
// Loaded before the Cloud Function module. firebase-admin and firebase-functions
// resolve to VPS implementations so the existing service code can run unchanged.
const Module = require('node:module');

const registry = {
  requests: new Map(),
  schedules: [],
  triggers: [],
};

function installFirebaseShim({ db, bucket, auth, messaging }) {
  const firestore = () => db;
  firestore.FieldValue = db.FieldValue;
  firestore.Timestamp = {
    now: () => ({ toMillis: () => Date.now(), seconds: Math.floor(Date.now() / 1000) }),
    fromMillis: (ms) => ({ toMillis: () => ms, seconds: Math.floor(ms / 1000) }),
  };

  const admin = {
    apps: [{}],
    initializeApp() { return admin.apps[0]; },
    firestore,
    auth: () => auth,
    storage: () => ({ bucket: () => bucket }),
    messaging: () => messaging || { async send() { return 'fcm-disabled'; }, async sendEach() { return { responses: [] }; } },
  };

  const functions = {
    https: { onRequest: (_opts, handler) => handler || _opts },
    scheduler: { onSchedule: (opts, handler) => { registry.schedules.push({ opts, handler }); return handler; } },
    firestore: {
      onDocumentWritten: (opts, handler) => { registry.triggers.push({ type: 'written', opts, handler }); return handler; },
      onDocumentCreated: (opts, handler) => { registry.triggers.push({ type: 'created', opts, handler }); return handler; },
    },
    params: { defineSecret: (name) => ({ value: () => process.env[name] || '' }) },
  };

  const original = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === 'firebase-admin') return admin;
    if (request === 'firebase-admin/firestore') return { Timestamp: firestore.Timestamp, getFirestore: firestore };
    if (request === 'firebase-admin/app') return { initializeApp: admin.initializeApp, getApps: () => admin.apps };
    if (request === 'firebase-functions/v2/https') return { onRequest: (opts, handler) => { const fn = handler; registry.requests.set(opts, fn); return fn; } };
    if (request === 'firebase-functions/v2/scheduler') return functions.scheduler;
    if (request === 'firebase-functions/v2/firestore') return functions.firestore;
    if (request === 'firebase-functions/params') return functions.params;
    return original.call(this, request, parent, isMain);
  };
  return registry;
}

module.exports = { installFirebaseShim, registry };
