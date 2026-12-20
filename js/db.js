// Camada mínima sobre IndexedDB. Os dados ficam no dispositivo (para funcionar offline)
// e as alterações são registadas para serem sincronizadas com a conta do utilizador.
const DB_NAME = 'gtd';
const VERSION = 1;
export const STORES = ['tasks', 'projects', 'contexts', 'files'];
let dbPromise;

export function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

export async function getAll(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAll());
}
export async function get(store, key) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).get(key));
}
// ---------- Registo de alterações para sincronizar ----------
/** Lojas sincronizadas com o servidor; da 'meta' só estas chaves */
export const SYNC_STORES = ['tasks', 'projects', 'contexts', 'files'];
export const SYNC_META = ['orders', 'sortModes', 'lastReview'];
let tracking = false;
let pending = null; // { 'loja/chave': instante da alteração }
let onChange = null;
const synced = (store, key) => SYNC_STORES.includes(store) || (store === 'meta' && SYNC_META.includes(key));

/** Liga/desliga o registo de alterações e define a função chamada a cada alteração */
export function setTracking(on, cb = onChange) { tracking = on; onChange = cb; }

export async function getPending() {
  if (!pending) pending = (await get('meta', 'syncPending')) || {};
  return pending;
}
async function savePending() { await rawPut('meta', pending, 'syncPending'); }

export async function markChanged(store, key, t = Date.now()) {
  await getPending();
  pending[`${store}/${key}`] = t;
  await savePending();
  onChange?.();
}
/** Retira da lista as alterações já enviadas (se não mudaram entretanto) */
export async function clearPending(sent) {
  await getPending();
  for (const [id, t] of Object.entries(sent)) if (pending[id] === t) delete pending[id];
  await savePending();
}
export function resetPending() { pending = {}; return savePending(); }

async function rawPut(store, value, key) {
  const db = await openDB();
  const t = db.transaction(store, 'readwrite');
  key === undefined ? t.objectStore(store).put(value) : t.objectStore(store).put(value, key);
  return done(t);
}
async function rawDel(store, key) {
  const db = await openDB();
  const t = db.transaction(store, 'readwrite');
  t.objectStore(store).delete(key);
  return done(t);
}
/** Escrita vinda do servidor (não volta a ser enviada) */
export { rawPut as putFromServer, rawDel as delFromServer };

export async function put(store, value, key) {
  await rawPut(store, value, key);
  const k = key === undefined ? value.id : key;
  if (tracking && synced(store, k)) await markChanged(store, k);
}
export async function del(store, key) {
  await rawDel(store, key);
  if (tracking && synced(store, key)) await markChanged(store, key);
}
export async function keys(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAllKeys());
}
export async function clear(store, track = true) {
  const ks = tracking && track && SYNC_STORES.includes(store) ? await keys(store) : [];
  const db = await openDB();
  const t = db.transaction(store, 'readwrite');
  t.objectStore(store).clear();
  await done(t);
  for (const k of ks) await markChanged(store, k);
}
