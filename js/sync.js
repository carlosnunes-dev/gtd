// Ligação ao servidor: sessão do utilizador e sincronização dos dados.
// Os dados vivem no IndexedDB (funciona offline) e são enviados/recebidos da conta do utilizador.
import * as db from './db.js';

const API = './api/';
const MAX_PUSH = 3 * 1024 * 1024; // tamanho aproximado máximo de um envio
const CHUNK = 2 * 1024 * 1024; // os anexos são enviados em partes deste tamanho

export class ApiError extends Error {
  constructor(msg, status, data) { super(msg); this.status = status; this.data = data; }
}

async function send(path, opts) {
  let res;
  try {
    res = await fetch(API + path, { credentials: 'same-origin', cache: 'no-store', ...opts, headers: { 'X-Requested-With': 'gtd', ...opts.headers } });
  } catch {
    throw new ApiError('Sem ligação ao servidor.', 0);
  }
  return res;
}
async function json(res) {
  let data = null;
  try { data = await res.json(); } catch { /* resposta sem JSON */ }
  if (!res.ok || !data) throw new ApiError(data?.error || `Erro do servidor (${res.status})`, res.status, data);
  return data;
}
export const api = async (path, body) => json(await send(path, body === undefined ? { method: 'GET' }
  : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));

// ---------- Utilizador ----------
export const getUser = () => db.get('meta', 'user');
export const setUser = (u) => db.put('meta', u, 'user');

// ---------- Sincronização ----------
let running = null;
let again = false;
let timer = null;
let handlers = { onData: () => {}, onAuth: () => {}, onStatus: () => {} };
/** pending: alterações por enviar; since: desde quando há alterações por enviar */
export const status = { state: 'idle', last: null, error: '', offline: false, pending: 0, since: 0 };

async function setStatus(state, error = '') {
  if (state !== 'syncing') status.offline = state === 'offline'; // a tentar de novo, continua offline até conseguir
  Object.assign(status, { state, error }, state === 'ok' ? { last: new Date() } : {});
  await refreshPending();
}
async function refreshPending() {
  status.pending = await pendingCount();
  status.since = status.pending ? status.since || Date.now() : 0;
  handlers.onStatus(status);
}
async function failed(e) {
  if (e.status === 401) { await setStatus('auth', e.message); handlers.onAuth('login'); }
  else if (e.status === 403 && e.data?.mustChange) { await setStatus('auth', e.message); handlers.onAuth('password'); }
  else await setStatus(e.status === 0 ? 'offline' : 'error', e.message);
}

/** Um pedido ao servidor: envia alterações e recebe as do servidor desde "since" */
export const request = (since, changes, full = false) => api('sync.php', { proto: 2, since, changes, full });

const split = (id) => { const i = id.indexOf('/'); return [id.slice(0, i), id.slice(i + 1)]; };
/** Anexos novos: o conteúdo é enviado à parte (uploadFiles) */
const isUpload = (id, e) => id.startsWith('files/') && !e.d;

/**
 * Sincroniza: envia as alterações pendentes (em partes) e aplica as do servidor.
 * Cada registo vai completo, com o instante em que cada campo mudou: o servidor junta por campo.
 * Devolve true se chegaram dados novos.
 */
async function run() {
  let changedLocal = false;
  for (let guard = 0; guard < 200; guard++) {
    const pending = await db.getPending();
    const queue = Object.entries(pending).filter(([id, e]) => !isUpload(id, e));
    const sent = {};
    const changes = [];
    let size = 0;
    for (const [id, e] of queue) {
      const [s, k] = split(id);
      let v = e.d ? undefined : await db.get(s, k);
      if (s === 'meta' && k !== 'lastReview') v = db.asMap(v);
      const c = v === undefined ? { s, k, t: e.t, d: true } : { s, k, t: e.t, a: e.a, f: e.f, v };
      const n = JSON.stringify(c).length;
      if (changes.length && size + n > MAX_PUSH) break;
      changes.push(c);
      sent[id] = e;
      size += n;
    }
    const since = (await db.get('meta', 'syncRev')) || 0;
    let stale = await db.get('meta', 'syncStale');
    const res = await request(since, changes, !!stale);
    if (res.reset) {
      // Há demasiado tempo sem sincronizar: o servidor já não sabe o que foi apagado e manda tudo.
      // No fim, o que existe aqui e não veio foi apagado noutro dispositivo.
      stale = [];
      for (const s of db.SYNC_STORES) for (const k of await db.keys(s)) if (!pending[`${s}/${k}`]) stale.push(`${s}/${k}`);
    }
    let last = 0;
    for (const c of res.changes) {
      if (await db.applyFromServer(c, sent[`${c.s}/${c.k}`])) changedLocal = true;
      last = Math.max(last, c.t);
    }
    if (stale) {
      const seen = new Set([...res.changes.map((c) => `${c.s}/${c.k}`), ...Object.keys(sent)]);
      stale = stale.filter((id) => !seen.has(id));
      if (res.more) await db.put('meta', stale, 'syncStale');
      else {
        const now = await db.getPending();
        for (const id of stale) if (!now[id]) { await db.delFromServer(...split(id)); changedLocal = true; }
        await db.del('meta', 'syncStale');
      }
    }
    await db.clearPending(sent, { rev: res.rev, now: res.now, last });
    const left = Object.entries(await db.getPending()).some(([id, e]) => !isUpload(id, e));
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
        await setStatus('syncing');
        const changed = await run();
        await setStatus('ok');
        if (changed) await handlers.onData();
      } while (again);
      transferFiles(); // em segundo plano: as tarefas não esperam pelos anexos
    } catch (e) { await failed(e); } finally { running = null; }
  })();
  return running;
}

// ---------- Conteúdo dos anexos ----------
/** Envia um anexo em partes; se a ligação cair, continua onde ficou */
async function uploadFile(f, t) {
  const q = new URLSearchParams({ id: f.id, name: f.name || '', type: f.type || '', size: f.blob.size, t });
  let off = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const res = await json(await send(`file.php?${q}&off=${off}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f.blob.slice(off, off + CHUNK),
    }));
    if (res.done) return;
    off = res.have;
  }
  throw new ApiError('Não foi possível enviar o anexo.', 500);
}
async function uploadFiles() {
  for (const [id, e] of Object.entries(await db.getPending())) {
    if (!isUpload(id, e)) continue;
    const f = await db.get('files', split(id)[1]);
    if (f?.blob) await uploadFile(f, e.t);
    await db.clearPending({ [id]: e });
    await refreshPending();
  }
}

/** Anexo com o conteúdo, descarregando-o se ainda não estiver neste dispositivo */
export async function fileWithBlob(id) {
  const f = await db.get('files', id);
  if (!f || f.blob) return f;
  const res = await send(`file.php?id=${encodeURIComponent(id)}`, { method: 'GET' });
  if (!res.ok) await json(res); // lança o erro do servidor
  let blob;
  try { blob = new Blob([await res.arrayBuffer()], { type: f.type }); } catch { throw new ApiError('Sem ligação ao servidor.', 0); }
  await db.setBlob(id, blob);
  return { ...f, blob };
}
async function downloadFiles() {
  for (const f of await db.getAll('files')) {
    if (f.blob) continue;
    // 404: o outro dispositivo ainda não acabou de o enviar
    try { await fileWithBlob(f.id); } catch (e) { if (e.status !== 404) throw e; }
  }
}

let transfer = null;
/** Envia os anexos novos e descarrega os que faltam */
export function transferFiles() {
  transfer ??= (async () => {
    try { await uploadFiles(); await downloadFiles(); } catch (e) { await failed(e); } finally { transfer = null; }
  })();
  return transfer;
}

export function schedule(ms = 1500) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
}

export async function pendingCount() { return Object.keys(await db.getPending()).length; }

/** Liga a sincronização automática (após alterações, periodicamente, ao voltar à app e ao recuperar a rede) */
export function start(h) {
  handlers = { ...handlers, ...h };
  db.setTracking(true, () => { refreshPending(); schedule(); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => setStatus('offline'));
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
