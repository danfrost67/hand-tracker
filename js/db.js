// Minimal promise wrapper around IndexedDB.
// Stores: sessions (keyPath id), hands (keyPath id, indexed by sessionId).

const DB_NAME = 'handtracker';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('hands')) {
          db.createObjectStore('hands', { keyPath: 'id' }).createIndex('sessionId', 'sessionId');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const db = {
  get: (store, id) => run(store, 'readonly', s => s.get(id)),
  put: (store, obj) => run(store, 'readwrite', s => s.put(obj)),
  del: (store, id) => run(store, 'readwrite', s => s.delete(id)),
  all: store => run(store, 'readonly', s => s.getAll()),
  handsFor: sessionId => run('hands', 'readonly', s => s.index('sessionId').getAll(sessionId)),
};
