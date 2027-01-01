import { DEFAULT_SETTINGS } from './themes.js';

const DB_NAME = 'inkleaf-db';
const DB_VERSION = 2;
const LEGACY_STORE = 'books';
const META_STORE = 'books_meta';
const DATA_STORE = 'books_data';
const SETTINGS_KEY = 'inkleaf:settings';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const upgradeTx = req.transaction;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(DATA_STORE)) {
        db.createObjectStore(DATA_STORE, { keyPath: 'id' });
      }
      // Migrate v1 single-store records into split meta + data stores
      if (event.oldVersion < 2 && db.objectStoreNames.contains(LEGACY_STORE)) {
        const legacy = upgradeTx.objectStore(LEGACY_STORE);
        const metaStore = upgradeTx.objectStore(META_STORE);
        const dataStore = upgradeTx.objectStore(DATA_STORE);
        legacy.getAll().onsuccess = (e) => {
          for (const rec of e.target.result || []) {
            const { data, ...meta } = rec;
            metaStore.put(meta);
            if (data) dataStore.put({ id: rec.id, data });
          }
          db.deleteObjectStore(LEGACY_STORE);
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function runTx(storeNames, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(storeNames, mode);
        let result;
        let settled = false;

        const finish = (err) => {
          db.close();
          if (settled) return;
          settled = true;
          if (err) reject(err);
          else resolve(result);
        };

        transaction.oncomplete = () => finish(null);
        transaction.onerror = () => finish(transaction.error || new Error('IndexedDB transaction failed'));
        transaction.onabort = () => finish(transaction.error || new Error('IndexedDB transaction aborted'));

        try {
          const maybeReq = fn(transaction);
          if (maybeReq && typeof maybeReq === 'object' && 'onsuccess' in maybeReq) {
            maybeReq.onsuccess = () => {
              result = maybeReq.result;
            };
          } else {
            result = maybeReq;
          }
        } catch (err) {
          try { transaction.abort(); } catch { /* ignore */ }
          finish(err);
        }
      })
  );
}

export async function saveBook(bookRecord) {
  const { data, ...meta } = bookRecord;
  await runTx([META_STORE, DATA_STORE], 'readwrite', (t) => {
    t.objectStore(META_STORE).put(meta);
    t.objectStore(DATA_STORE).put({ id: meta.id, data });
  });
}

export async function getBook(id) {
  const [meta, payload] = await Promise.all([
    runTx([META_STORE], 'readonly', (t) => t.objectStore(META_STORE).get(id)),
    runTx([DATA_STORE], 'readonly', (t) => t.objectStore(DATA_STORE).get(id)),
  ]);
  if (!meta || !payload?.data) return null;
  return { ...meta, data: payload.data };
}

export async function deleteBook(id) {
  await runTx([META_STORE, DATA_STORE], 'readwrite', (t) => {
    t.objectStore(META_STORE).delete(id);
    t.objectStore(DATA_STORE).delete(id);
  });
  try {
    localStorage.removeItem(stateKey(id));
  } catch {
    // Ignore storage access errors
  }
}

export async function listBooks() {
  const all = await runTx([META_STORE], 'readonly', (t) => t.objectStore(META_STORE).getAll());
  return (all || []).sort(
    (a, b) => (b.lastOpenedAt || b.addedAt || 0) - (a.lastOpenedAt || a.addedAt || 0)
  );
}

export async function touchBookOpened(id) {
  const meta = await runTx([META_STORE], 'readonly', (t) => t.objectStore(META_STORE).get(id));
  if (!meta) return;
  meta.lastOpenedAt = Date.now();
  await runTx([META_STORE], 'readwrite', (t) => t.objectStore(META_STORE).put(meta));
}

function stateKey(bookId) {
  return `inkleaf:state:${bookId}`;
}

export function getBookState(bookId) {
  try {
    const raw = localStorage.getItem(stateKey(bookId));
    if (!raw) return { cfi: null, percent: 0, bookmarks: [], highlights: [] };
    const parsed = JSON.parse(raw);
    return {
      cfi: parsed.cfi || null,
      percent: typeof parsed.percent === 'number' ? parsed.percent : 0,
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
    };
  } catch {
    return { cfi: null, percent: 0, bookmarks: [], highlights: [] };
  }
}

export function saveBookState(bookId, patch) {
  const next = { ...getBookState(bookId), ...patch };
  try {
    localStorage.setItem(stateKey(bookId), JSON.stringify(next));
  } catch {
    // Ignore QuotaExceededError / SecurityError so reading never crashes
  }
  return next;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage errors
  }
  return merged;
}
