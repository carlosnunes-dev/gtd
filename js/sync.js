// Ligação ao servidor: sessão do utilizador e sincronização dos dados.
// Os dados vivem no IndexedDB (funciona offline) e são enviados/recebidos da conta do utilizador.
import * as db from './db.js';

const API = './api/';
const MAX_PUSH = 3 * 1024 * 1024; // tamanho aproximado máximo de um envio

export class ApiError extends Error {
  constructor(msg, status, data) { super(msg); this.status = status; this.data = data; }
}

export async function api(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Requested-With': 'gtd', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Sem ligação ao servidor.', 0);
  }
  let data = null;
  try { data = await res.json(); } catch { /* resposta sem JSON */ }
  if (!res.ok || !data) throw new ApiError(data?.error || `Erro do servidor (${res.status})`, res.status, data);
  return data;
}

// ---------- Utilizador ----------
export const getUser = () => db.get('meta', 'user');
export const setUser = (u) => db.put('meta', u, 'user');

// ---------- Conversão de anexos ----------
const blobToDataUrl = (blob) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
async function toWire(store, key) {
  const v = await db.get(store, key);
  if (v === undefined) return { d: true };
  if (store === 'files') return { v: { ...v, blob: undefined, dataUrl: await blobToDataUrl(v.blob) } };
  return { v };
}
async function fromWire(c) {
  if (c.d) return db.delFromServer(c.s, c.k);
  if (c.s === 'meta') return db.putFromServer('meta', c.v, c.k);
  let v = c.v;
  if (c.s === 'files' && v?.dataUrl) {
    const blob = await (await fetch(v.dataUrl)).blob();
    v = { id: v.id, name: v.name, type: v.type, size: v.size, blob };
  }
  if (v && typeof v === 'object') return db.putFromServer(c.s, v);
}

// ---------- Sincronização ----------
let running = null;
let again = false;
let timer = null;
let handlers = { onData: () => {}, onAuth: () => {}, onStatus: () => {} };
export const status = { state: 'idle', last: null, error: '' };

function setStatus(state, error = '') {
  Object.assign(status, { state, error }, state === 'ok' ? { last: new Date() } : {});
  handlers.onStatus(status);
}

/** Um pedido ao servidor: envia alterações e recebe as do servidor desde "since" */
export const request = (since, changes) => api('sync.php', { since, changes });

/**
 * Sincroniza: envia as alterações pendentes (em partes) e aplica as do servidor.
 * Devolve true se chegaram dados novos.
 */
async function run() {
  let changedLocal = false;
  for (let guard = 0; guard < 200; guard++) {
    const pending = { ...(await db.getPending()) };
    const sent = {};
    const changes = [];
    let size = 0;
    for (const [id, t] of Object.entries(pending)) {
      const i = id.indexOf('/');
      const s = id.slice(0, i), k = id.slice(i + 1);
      const w = await toWire(s, k);
      const c = { s, k, t, ...w };
      const n = JSON.stringify(c).length;
      if (changes.length && size + n > MAX_PUSH) break;
      changes.push(c);
      sent[id] = t;
      size += n;
    }
    const since = (await db.get('meta', 'syncRev')) || 0;
    const res = await request(since, changes);
    const nowPending = await db.getPending();
    for (const c of res.changes) {
      // Alterado aqui durante o pedido: fica a versão local (é enviada a seguir)
      if (nowPending[`${c.s}/${c.k}`] !== undefined && sent[`${c.s}/${c.k}`] !== nowPending[`${c.s}/${c.k}`]) continue;
      await fromWire(c);
      changedLocal = true;
    }
    await db.clearPending(sent);
    await db.put('meta', res.rev, 'syncRev');
    const left = Object.keys(await db.getPending()).length;
    if (!res.more && (!left || !changes.length)) break;
  }
  return changedLocal;
}

export async function syncNow() {
  if (!(await getUser())) return;
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        setStatus('syncing');
        const changed = await run();
        setStatus('ok');
        if (changed) await handlers.onData();
      } while (again);
    } catch (e) {
      if (e.status === 401) { setStatus('auth', e.message); handlers.onAuth('login'); }
      else if (e.status === 403 && e.data?.mustChange) { setStatus('auth', e.message); handlers.onAuth('password'); }
      else setStatus(e.status === 0 ? 'offline' : 'error', e.message);
    } finally { running = null; }
  })();
  return running;
}

export function schedule(ms = 1500) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
}

export async function pendingCount() { return Object.keys(await db.getPending()).length; }

/** Liga a sincronização automática (após alterações, periodicamente, ao voltar à app e ao recuperar a rede) */
export function start(h) {
  handlers = { ...handlers, ...h };
  db.setTracking(true, () => schedule());
  setInterval(() => { if (!document.hidden) syncNow(); }, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  window.addEventListener('online', () => syncNow());
  syncNow();
}

/** Marca todos os dados locais como alterados (para serem enviados para a conta) */
export async function markAllLocal() {
  for (const s of db.SYNC_STORES) for (const k of await db.keys(s)) await db.markChanged(s, k);
  for (const k of db.SYNC_META) if ((await db.get('meta', k)) !== undefined) await db.markChanged('meta', k);
}

/** Apaga todos os dados locais (ao sair ou ao mudar de utilizador) */
export async function wipeLocal() {
  db.setTracking(false);
  for (const s of db.STORES) await db.clear(s, false);
  // As definições são do dispositivo (localização, resumo diário): mantêm-se
  const settings = await db.get('meta', 'settings');
  await db.clear('meta', false);
  if (settings !== undefined) await db.put('meta', settings, 'settings');
  await db.resetPending();
}
