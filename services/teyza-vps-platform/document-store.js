'use strict';
// Firestore-shaped document store backed by PostgreSQL JSON documents.
// The mobile service keeps calling doc(), collection(), and runTransaction().

function splitPath(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length || parts.length % 2 !== 0) throw new Error('Document path must name a collection and an id.');
  return { collection: parts.slice(0, -1).join('/'), docId: parts.at(-1), path: parts.join('/') };
}

function compare(a, b) {
  if (a === b) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  return a < b ? -1 : 1;
}

function matches(data, filters) {
  return filters.every(([field, op, wanted]) => {
    const value = field === '__name__' ? undefined : data?.[field];
    if (op === '==') return value === wanted;
    if (op === '!=') return value !== wanted;
    if (op === 'in') return Array.isArray(wanted) && wanted.includes(value);
    if (op === 'array-contains') return Array.isArray(value) && value.includes(wanted);
    if (op === '<') return compare(value, wanted) < 0;
    if (op === '<=') return compare(value, wanted) <= 0;
    if (op === '>') return compare(value, wanted) > 0;
    if (op === '>=') return compare(value, wanted) >= 0;
    return false;
  });
}

function createMemoryBackend() {
  const rows = new Map();
  return {
    async get(path) { return rows.has(path) ? structuredClone(rows.get(path)) : null; },
    async put(path, data) { rows.set(path, structuredClone(data)); },
    async remove(path) { rows.delete(path); },
    async list() { return [...rows.entries()].map(([path, data]) => ({ path, data: structuredClone(data) })); },
    async transaction(fn) { return fn(this); },
  };
}

function createPostgresBackend(pool) {
  return {
    async get(path, client = pool) {
      const result = await client.query('SELECT data FROM teyza_platform.documents WHERE path=$1', [path]);
      return result.rows[0] ? result.rows[0].data : null;
    },
    async put(path, data, client = pool) {
      const { collection, docId } = splitPath(path);
      await client.query(
        `INSERT INTO teyza_platform.documents(path, collection, doc_id, data, updated_at)
         VALUES ($1,$2,$3,$4::jsonb, now())
         ON CONFLICT (path) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
        [path, collection, docId, JSON.stringify(data)],
      );
    },
    async remove(path, client = pool) {
      await client.query('DELETE FROM teyza_platform.documents WHERE path=$1', [path]);
    },
    async list(client = pool) {
      const result = await client.query('SELECT path, data FROM teyza_platform.documents');
      return result.rows;
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx = {
          get: (path) => this.get(path, client),
          put: (path, data) => this.put(path, data, client),
          remove: (path) => this.remove(path, client),
          list: () => this.list(client),
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function createDocumentStore(backend, { onWrite } = {}) {
  const deleteMarker = Symbol('delete');
  const FieldValue = {
    delete: () => ({ __op: 'delete' }),
    serverTimestamp: () => ({ __op: 'serverTimestamp' }),
    increment: (n) => ({ __op: 'increment', n }),
  };

  function applyPatch(current, patch, merge) {
    const next = merge && current ? structuredClone(current) : {};
    for (const [key, value] of Object.entries(patch || {})) {
      if (value && value.__op === 'delete') delete next[key];
      else if (value && value.__op === 'serverTimestamp') next[key] = Date.now();
      else if (value && value.__op === 'increment') next[key] = (Number(next[key]) || 0) + Number(value.n || 0);
      else next[key] = value;
    }
    return next;
  }

  function snapshot(path, data) {
    return {
      exists: data != null,
      id: path.split('/').pop(),
      ref: doc(path),
      data: () => (data == null ? undefined : structuredClone(data)),
    };
  }

  function doc(path) {
    const clean = String(path).replace(/^\/+|\/+$/g, '');
    return {
      path: clean,
      id: clean.split('/').pop(),
      async get() { return snapshot(clean, await backend.get(clean)); },
      async set(value, options) {
        const current = options?.merge ? await backend.get(clean) : null;
        await backend.put(clean, applyPatch(current, value, options?.merge === true));
        if (onWrite) await onWrite(clean);
      },
      async create(value) {
        if (await backend.get(clean)) throw Object.assign(new Error('Document already exists.'), { status: 409 });
        await backend.put(clean, applyPatch(null, value, false));
        if (onWrite) await onWrite(clean);
      },
      async update(value) {
        const current = await backend.get(clean);
        if (current == null) throw Object.assign(new Error('Document missing.'), { status: 404 });
        await backend.put(clean, applyPatch(current, value, true));
        if (onWrite) await onWrite(clean);
      },
      async delete() {
        await backend.remove(clean);
        if (onWrite) await onWrite(clean);
      },
      collection(name) { return collection(clean + '/' + name); },
    };
  }

  function queryFrom(loader) {
    const state = { filters: [], orders: [], limit: null, after: null };
    const query = {
      where(field, op, value) { state.filters.push([field, op, value]); return query; },
      orderBy(field, direction = 'asc') { state.orders.push([field, direction === 'desc' ? 'desc' : 'asc']); return query; },
      limit(count) { state.limit = count; return query; },
      startAfter(cursor) { state.after = cursor; return query; },
      async get() {
        let rows = await loader();
        rows = rows.filter((row) => matches(row.data, state.filters));
        const orders = state.orders.length ? state.orders : [['__name__', 'asc']];
        rows.sort((a, b) => {
          for (const [field, direction] of orders) {
            const av = field === '__name__' ? a.id : a.data?.[field];
            const bv = field === '__name__' ? b.id : b.data?.[field];
            const cmp = compare(av, bv);
            if (cmp) return direction === 'desc' ? -cmp : cmp;
          }
          return 0;
        });
        if (state.after != null) {
          const marker = typeof state.after === 'string' ? state.after : state.after?.id;
          const index = rows.findIndex((row) => row.id === marker || row.path === marker || row.path.endsWith('/' + marker));
          rows = index >= 0 ? rows.slice(index + 1) : rows;
        }
        if (state.limit != null) rows = rows.slice(0, state.limit);
        return { docs: rows.map((row) => snapshot(row.path, row.data)), empty: rows.length === 0, size: rows.length };
      },
    };
    return query;
  }

  function collection(path) {
    const clean = String(path).replace(/^\/+|\/+$/g, '');
    const depth = clean.split('/').length;
    const query = queryFrom(async () => {
      const rows = await backend.list();
      return rows.filter((row) => row.path.startsWith(clean + '/') && row.path.split('/').length === depth + 1)
        .map((row) => ({ path: row.path, id: row.path.split('/').pop(), data: row.data }));
    });
    query.doc = (id) => doc(clean + '/' + (id || cryptoRandom()));
    return query;
  }

  function collectionGroup(name) {
    return queryFrom(async () => {
      const rows = await backend.list();
      return rows.filter((row) => {
        const parts = row.path.split('/');
        return parts.length >= 2 && parts.at(-2) === name;
      }).map((row) => ({ path: row.path, id: row.path.split('/').pop(), data: row.data }));
    });
  }

  async function runTransaction(fn) {
    return backend.transaction(async (txBackend) => {
      const txStore = createDocumentStore(txBackend);
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, value, options) => ref.set(value, options),
        update: (ref, value) => ref.update(value),
        create: (ref, value) => ref.create(value),
        delete: (ref) => ref.delete(),
      };
      // Transaction helpers above call the outer store. Rebind reads and writes
      // to the transaction backend so a failed transaction rolls back.
      tx.get = (ref) => txStore.doc(ref.path).get();
      tx.set = (ref, value, options) => txStore.doc(ref.path).set(value, options);
      tx.update = (ref, value) => txStore.doc(ref.path).update(value);
      tx.create = (ref, value) => txStore.doc(ref.path).create(value);
      tx.delete = (ref) => txStore.doc(ref.path).delete();
      return fn(tx);
    });
  }

  return {
    doc,
    collection,
    collectionGroup,
    runTransaction,
    FieldValue,
    deleteMarker,
    batch() {
      const ops = [];
      return {
        set(ref, value, options) { ops.push(() => ref.set(value, options)); return this; },
        update(ref, value) { ops.push(() => ref.update(value)); return this; },
        delete(ref) { ops.push(() => ref.delete()); return this; },
        async commit() { for (const op of ops) await op(); },
      };
    },
  };
}

function cryptoRandom() {
  return require('node:crypto').randomBytes(12).toString('hex');
}

module.exports = { createDocumentStore, createMemoryBackend, createPostgresBackend, splitPath };
