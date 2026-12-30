/**
 * Local persistence: one namespaced key-value table.
 *  - Android / iOS: SQLite (@capacitor-community/sqlite), table kv(ns, key, value, updated)
 *  - Web / dev:     IndexedDB (idb)
 * Values are JSON. Nothing here ever leaves the device.
 */
import { Capacitor } from '@capacitor/core';

export type Namespace =
  | 'settings'
  | 'reading' // last position, bookmarks
  | 'translation' // downloaded translations: key = resource id, value = string[6236]
  | 'tafsir' // per-ayah cache: key = `${id}:${verseKey}`
  | 'wbw' // word meanings cache: key = `${lang}:${verseKey}`
  | 'tasmee' // recitation sessions: key = session id
  | 'hifz' // memorisation plans and progress
  | 'hadith' // daily-hadith memorisation and review state
  | 'adhkar' // adhkar counters: key = day
  | 'seerah' // the user's books, bookmarks and the place reached in each book
  | 'audio'; // downloaded surah audio index

interface Backend {
  get<T>(ns: Namespace, key: string): Promise<T | undefined>;
  set(ns: Namespace, key: string, value: unknown): Promise<void>;
  del(ns: Namespace, key: string): Promise<void>;
  list<T>(ns: Namespace): Promise<{ key: string; value: T; updated: number }[]>;
  keys(ns: Namespace): Promise<string[]>;
  clear(ns: Namespace): Promise<void>;
}

// ---------------- IndexedDB ----------------
async function createIdb(): Promise<Backend> {
  const { openDB } = await import('idb');
  const db = await openDB('sanad', 1, {
    upgrade(d) {
      const s = d.createObjectStore('kv', { keyPath: ['ns', 'key'] });
      s.createIndex('ns', 'ns');
    },
  });
  return {
    async get(ns, key) {
      return (await db.get('kv', [ns, key]))?.value;
    },
    async set(ns, key, value) {
      await db.put('kv', { ns, key, value, updated: Date.now() });
    },
    async del(ns, key) {
      await db.delete('kv', [ns, key]);
    },
    async list(ns) {
      return (await db.getAllFromIndex('kv', 'ns', ns)).map((r) => ({ key: r.key, value: r.value, updated: r.updated }));
    },
    async keys(ns) {
      return (await db.getAllKeysFromIndex('kv', 'ns', ns)).map((k) => (k as [string, string])[1]);
    },
    async clear(ns) {
      const tx = db.transaction('kv', 'readwrite');
      let cursor = await tx.store.index('ns').openCursor(ns);
      while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
      }
      await tx.done;
    },
  };
}

// ---------------- SQLite (native) ----------------
async function createSqlite(): Promise<Backend> {
  const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const name = 'sanad';
  const consistent = (await sqlite.checkConnectionsConsistency()).result;
  const exists = (await sqlite.isConnection(name, false)).result;
  const conn = consistent && exists ? await sqlite.retrieveConnection(name, false) : await sqlite.createConnection(name, false, 'no-encryption', 1, false);
  await conn.open();
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS kv (
      ns TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated INTEGER NOT NULL,
      PRIMARY KEY (ns, key)
    );
    PRAGMA journal_mode = WAL;
  `);
  const parse = (s: string) => JSON.parse(s);
  return {
    async get(ns, key) {
      const r = await conn.query('SELECT value FROM kv WHERE ns = ? AND key = ?', [ns, key]);
      return r.values?.length ? parse(r.values[0].value) : undefined;
    },
    async set(ns, key, value) {
      await conn.run('INSERT OR REPLACE INTO kv (ns, key, value, updated) VALUES (?, ?, ?, ?)', [ns, key, JSON.stringify(value), Date.now()], false);
    },
    async del(ns, key) {
      await conn.run('DELETE FROM kv WHERE ns = ? AND key = ?', [ns, key], false);
    },
    async list(ns) {
      const r = await conn.query('SELECT key, value, updated FROM kv WHERE ns = ? ORDER BY updated DESC', [ns]);
      return (r.values ?? []).map((row) => ({ key: row.key, value: parse(row.value), updated: row.updated }));
    },
    async keys(ns) {
      const r = await conn.query('SELECT key FROM kv WHERE ns = ?', [ns]);
      return (r.values ?? []).map((row) => row.key);
    },
    async clear(ns) {
      await conn.run('DELETE FROM kv WHERE ns = ?', [ns], false);
    },
  };
}

// ---------------- Fallback (private mode / blocked storage) ----------------
function createMemory(): Backend {
  const m = new Map<string, { value: unknown; updated: number }>();
  const k = (ns: string, key: string) => ns + '\u0000' + key;
  return {
    async get(ns, key) { return m.get(k(ns, key))?.value as never; },
    async set(ns, key, value) { m.set(k(ns, key), { value, updated: Date.now() }); },
    async del(ns, key) { m.delete(k(ns, key)); },
    async list(ns) {
      return [...m.entries()].filter(([x]) => x.startsWith(ns + '\u0000')).map(([x, v]) => ({ key: x.slice(ns.length + 1), value: v.value as never, updated: v.updated }));
    },
    async keys(ns) { return [...m.keys()].filter((x) => x.startsWith(ns + '\u0000')).map((x) => x.slice(ns.length + 1)); },
    async clear(ns) { for (const x of [...m.keys()]) if (x.startsWith(ns + '\u0000')) m.delete(x); },
  };
}

let backend: Promise<Backend> | null = null;
export let storageKind: 'sqlite' | 'indexeddb' | 'memory' = 'memory';

function getBackend(): Promise<Backend> {
  if (!backend) {
    backend = (async () => {
      if (Capacitor.isNativePlatform()) {
        try {
          const b = await createSqlite();
          storageKind = 'sqlite';
          return b;
        } catch (e) {
          console.error('SQLite unavailable, falling back to IndexedDB', e);
        }
      }
      try {
        const b = await createIdb();
        storageKind = 'indexeddb';
        return b;
      } catch (e) {
        console.error('IndexedDB unavailable, data will not persist', e);
        storageKind = 'memory';
        return createMemory();
      }
    })();
  }
  return backend;
}

export const db: Backend = {
  get: async (ns, key) => (await getBackend()).get(ns, key),
  set: async (ns, key, value) => (await getBackend()).set(ns, key, value),
  del: async (ns, key) => (await getBackend()).del(ns, key),
  list: async (ns) => (await getBackend()).list(ns),
  keys: async (ns) => (await getBackend()).keys(ns),
  clear: async (ns) => (await getBackend()).clear(ns),
};

export function initStorage(): Promise<unknown> {
  return getBackend();
}
