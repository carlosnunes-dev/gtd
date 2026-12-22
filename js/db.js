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
let onChange = null;
const synced = (store, key) => SYNC_STORES.includes(store) || (store === 'meta' && SYNC_META.includes(key));

/** Liga/desliga o registo de alterações e define a função chamada a cada alteração */
export function setTracking(on, cb = onChange) { tracking = on; onChange = cb; }

/** Executa fn numa única transação de escrita */
async function write(stores, fn) {
  const db = await openDB();
  const t = db.transaction([...new Set(stores)], 'readwrite');
  const end = done(t);
  end.catch(() => {});
  let out;
  try { out = await fn(t); } catch (e) { try { t.abort(); } catch { /* já terminou */ } throw e; }
  await end;
  return out;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** Os mapas da 'meta' vazios podem ter sido guardados como lista (o PHP não distingue {} de []) */
export const asMap = (v) => (Array.isArray(v) ? { ...v } : v);

/** Campos que só fazem sentido em conjunto: vão sempre todos com a mesma data */
const STATUS_FIELDS = ['status', 'prevStatus', 'completedAt', 'trashedAt', 'archivedWithProject'];

function changedFields(store, before, after) {
  const out = new Set([...Object.keys(before), ...Object.keys(after)].filter((f) => !same(before[f], after[f])));
  // O estado depende do dia de execução: mudar o dia confirma também o estado
  if (store === 'tasks' && ['execDate', ...STATUS_FIELDS].some((f) => out.has(f))) STATUS_FIELDS.forEach((f) => out.add(f));
  return [...out];
}
/** Cópia de "target" com os campos indicados tirados de "source" */
function overlay(target, source, fields) {
  const out = { ...target };
  for (const f of fields) if (source[f] === undefined) delete out[f]; else out[f] = source[f];
  return out;
}

/*
 * Alterações por enviar (meta 'syncPending'), por "loja/chave":
 *   { t, d: true }        apagado
 *   { t, a, f: {...} }    registo novo ou completo no instante a (e campos alterados depois)
 *   { t, f: {campo: t} }  só os campos alterados, cada um com o seu instante
 * t é sempre o instante da última alteração.
 */
const norm = (e) => (typeof e === 'number' ? { t: e, a: e, f: {} } : e); // números: formato antigo

/** Junta alterações ao registo, com o relógio acertado pelo servidor e sempre depois do que já se viu */
async function mark(meta, ids, how) {
  const pending = (await req(meta.get('syncPending'))) || {};
  const clock = (await req(meta.get('syncClock'))) || {};
  const t = Math.max(Date.now() + (clock.off || 0), (clock.last || 0) + 1);
  for (const id of ids) {
    const e = norm(pending[id]);
    if (how === 'del') pending[id] = { t, d: true };
    else if (how === 'all') pending[id] = { t, a: t, f: {} };
    else pending[id] = { ...(e && !e.d ? e : {}), t, f: { ...(e?.d ? {} : e?.f), ...Object.fromEntries(how.map((f) => [f, t])) } };
  }
  meta.put(pending, 'syncPending');
  meta.put({ ...clock, last: t }, 'syncClock');
}

export async function getPending() {
  const p = (await get('meta', 'syncPending')) || {};
  return Object.fromEntries(Object.entries(p).map(([id, e]) => [id, norm(e)]));
}
/** O que falta enviar de uma alteração depois de enviada a versão "sent" */
function remaining(e, sent) {
  e = norm(e);
  if (!e || !sent) return e;
  if (e.t === sent.t) return undefined;
  if (e.d || e.a > sent.t) return e;
  return { t: e.t, f: Object.fromEntries(Object.entries(e.f).filter(([, t]) => t > sent.t)) };
}

export async function markChanged(store, key) {
  await write(['meta'], (t) => mark(t.objectStore('meta'), [`${store}/${key}`], 'all'));
  onChange?.();
}
export const resetPending = () => rawPut('meta', {}, 'syncPending');

/** Retira das alterações por enviar as que já foram enviadas (se não mudaram entretanto) */
export async function clearPending(sent, more = {}) {
  await write(['meta'], async (t) => {
    const meta = t.objectStore('meta');
    const pending = (await req(meta.get('syncPending'))) || {};
    for (const [id, s] of Object.entries(sent)) {
      const left = remaining(pending[id], s);
      if (left) pending[id] = left; else delete pending[id];
    }
    meta.put(pending, 'syncPending');
    if (more.rev !== undefined) meta.put(more.rev, 'syncRev');
    if (more.now || more.last) {
      const clock = (await req(meta.get('syncClock'))) || {};
      const off = more.now ? more.now - Date.now() : 0;
      // Diferenças pequenas são só demora da rede
      if (more.now && Math.abs(off - (clock.off || 0)) > 30000) clock.off = Math.abs(off) > 30000 ? off : 0;
      clock.last = Math.max(clock.last || 0, more.last || 0);
      meta.put(clock, 'syncClock');
    }
  });
}

/**
 * Aplica uma alteração vinda do servidor (não volta a ser enviada). Os campos alterados aqui
 * que ainda não foram enviados mantêm-se. Devolve true se os dados locais mudaram.
 */
export async function applyFromServer(c, sent) {
  return write([c.s, 'meta'], async (t) => {
    const os = t.objectStore(c.s);
    const pending = (await req(t.objectStore('meta').get('syncPending'))) || {};
    const rest = remaining(pending[`${c.s}/${c.k}`], sent);
    // Por decidir no próximo envio: o servidor compara as datas e devolve o resultado
    if (rest && (rest.d || rest.a || c.d)) return false;
    let cur = await req(os.get(c.k));
    if (c.d) { os.delete(c.k); return cur !== undefined; }
    if (c.v === null || c.v === undefined) return false;
    let next = c.v;
    if (c.s === 'meta') { if (c.k !== 'lastReview') { next = asMap(next); cur = asMap(cur); } }
    else if (c.s === 'files') next = { id: next.id, name: next.name, type: next.type, size: next.size, ...(cur?.blob ? { blob: cur.blob } : {}) };
    if (rest && isObj(next) && isObj(cur)) next = overlay(next, cur, Object.keys(rest.f));
    if (cur !== undefined && same(cur, next)) return false;
    if (c.s === 'meta') os.put(next, c.k); else os.put(next);
    return true;
  });
}

/** Guarda o conteúdo descarregado de um anexo (se este ainda existir) */
export const setBlob = (id, blob) => write(['files'], async (t) => {
  const os = t.objectStore('files');
  const f = await req(os.get(id));
  if (f && !f.blob) os.put({ ...f, blob });
});

async function rawPut(store, value, key) {
  return write([store], (t) => { key === undefined ? t.objectStore(store).put(value) : t.objectStore(store).put(value, key); });
}
export const delFromServer = (store, key) => write([store], (t) => { t.objectStore(store).delete(key); });

/**
 * Guarda um registo e anota o que mudou. "base" é o registo como estava quando foi lido: só os campos
 * diferentes dela são escritos, para não repor valores antigos por cima dos que chegaram entretanto do
 * servidor. Devolve o registo como ficou.
 */
export async function put(store, value, key, base) {
  const k = key === undefined ? value.id : key;
  if (!tracking || !synced(store, k)) { await rawPut(store, value, key); return value; }
  value = structuredClone(value);
  const out = await write([store, 'meta'], async (t) => {
    const os = t.objectStore(store);
    let cur = await req(os.get(k));
    if (store === 'meta' && isObj(value)) cur = asMap(cur) || {};
    let next = value;
    let how = 'all';
    if (store !== 'files' && isObj(value) && isObj(cur)) {
      how = changedFields(store, base || cur, value);
      if (!how.length) return cur;
      next = overlay(cur, value, how);
    }
    if (key === undefined) os.put(next); else os.put(next, key);
    await mark(t.objectStore('meta'), [`${store}/${k}`], how);
    return next;
  });
  onChange?.();
  return out;
}
export async function del(store, key) {
  const track = tracking && synced(store, key);
  await write([store, 'meta'], async (t) => {
    t.objectStore(store).delete(key);
    if (track) await mark(t.objectStore('meta'), [`${store}/${key}`], 'del');
  });
  if (track) onChange?.();
}
export async function keys(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAllKeys());
}
export async function clear(store, track = true) {
  track = track && tracking && SYNC_STORES.includes(store);
  await write([store, 'meta'], async (t) => {
    const os = t.objectStore(store);
    const ks = track ? await req(os.getAllKeys()) : [];
    os.clear();
    if (ks.length) await mark(t.objectStore('meta'), ks.map((k) => `${store}/${k}`), 'del');
  });
  if (track) onChange?.();
}
