// Service worker: funcionamento offline, cliques em notificações e verificação
// periódica de lembretes em segundo plano (onde o browser o permitir).
const CACHE = 'gtd-v18';
/** Partilhas de outras apps à espera de passarem a tarefas (o mesmo nome em js/share.js) */
const SHARE_CACHE = 'gtd-partilhas';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/db.js', './js/store.js', './js/util.js', './js/icons.js', './js/ui.js',
  './js/richtext.js', './js/editor.js', './js/process.js', './js/views.js', './js/attachments.js',
  './js/notify.js', './js/geo.js', './js/search.js', './js/sync.js', './js/auth.js', './js/review.js',
  './js/share.js', './js/swipe.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Cache primeiro (a app abre logo, mesmo com rede fraca) e atualização em segundo plano.
// As versões novas chegam com um sw.js novo (CACHE diferente), que recarrega a app ao ativar.
async function refresh(req) {
  // no-cache: revalida com o servidor, para não guardar ficheiros antigos da cache HTTP
  const res = await fetch(req, req.mode === 'navigate' ? {} : { cache: 'no-cache' });
  if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
  return res;
}

// Partilha vinda de outra app (share_target do manifesto): fica guardada e a app cria a tarefa ao abrir
async function receiveShare(req) {
  try {
    const form = await req.formData();
    await (await caches.open(SHARE_CACHE)).put(`./partilhas/${crypto.randomUUID()}`, new Response(form));
  } catch (err) { console.warn('Partilha', err); } // a app avisa se não encontrar nada
  return Response.redirect(new URL('./#/partilha', self.registration.scope).href, 303);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.href === new URL('./partilhar', self.registration.scope).href) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // A API nunca passa pela cache
  if (url.pathname.includes('/api/')) return;
  e.respondWith((async () => {
    const cached = await caches.match(e.request, { ignoreSearch: true }) ||
      (e.request.mode === 'navigate' ? await caches.match('./index.html') : undefined);
    const fresh = refresh(e.request);
    if (cached) { e.waitUntil(fresh.catch(() => {})); return cached; }
    return fresh.catch(() => caches.match('./index.html'));
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope)) {
        await c.focus();
        c.postMessage({ type: 'navigate', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});

// ---- Verificação de lembretes em segundo plano (Periodic Background Sync) ----
function idb(op) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('gtd');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('tasks')) { db.close(); return resolve([]); }
      op(db, resolve, reject);
    };
  });
}
const pad = (n) => String(n).padStart(2, '0');
function nowLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function checkReminders() {
  const tasks = await idb((db, res) => { const q = db.transaction('tasks').objectStore('tasks').getAll(); q.onsuccess = () => res(q.result); });
  const now = nowLocal();
  const due = tasks.filter((t) => t.notifyAt && t.notifyAt <= now && t.notifiedFor !== t.notifyAt &&
    ['inbox', 'agora', 'depois', 'incubado'].includes(t.status));
  for (const t of due) {
    await self.registration.showNotification(t.title, {
      body: t.deadline ? `Prazo: ${t.deadline.split('-').reverse().join('/')}` : 'Lembrete GTD',
      tag: 'task-' + t.id, icon: 'icons/icon-192.png', data: { url: `./#/tarefa/${t.id}` },
    });
    t.notifiedFor = t.notifyAt;
  }
  if (due.length) {
    await idb((db, res) => {
      const tx = db.transaction('tasks', 'readwrite');
      due.forEach((t) => tx.objectStore('tasks').put(t));
      tx.oncomplete = () => res();
    });
  }
}

async function checkDaily() {
  const today = nowLocal().slice(0, 10);
  if (nowLocal() < `${today}T08:00`) return;
  const meta = await idb((db, res) => {
    const st = db.transaction('meta').objectStore('meta');
    const a = st.get('lastDaily'), b = st.get('settings');
    a.transaction.oncomplete = () => res({ last: a.result, settings: b.result });
  });
  if (meta.last === today || meta.settings?.daily === false) return;
  await idb((db, res) => { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put(today, 'lastDaily'); tx.oncomplete = () => res(); });
  const tasks = (await idb((db, res) => { const q = db.transaction('tasks').objectStore('tasks').getAll(); q.onsuccess = () => res(q.result); }))
    .filter((t) => t.status === 'agora' || (['depois', 'incubado'].includes(t.status) && t.execDate && t.execDate <= today));
  if (!tasks.length) return;
  const body = tasks.slice(0, 8).map((t) => '• ' + t.title).join('\n') + (tasks.length > 8 ? `\n+${tasks.length - 8} tarefas` : '');
  await self.registration.showNotification(`Agora: ${tasks.length} tarefa${tasks.length > 1 ? 's' : ''}`, {
    body, tag: 'resumo-diario', icon: 'icons/icon-192.png', data: { url: './#/lista/agora' },
  });
}

self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'gtd-lembretes') e.waitUntil(checkReminders().then(checkDaily));
});
