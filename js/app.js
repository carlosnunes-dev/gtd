// Arranque, navegação e esqueleto da interface
import * as S from './store.js';
import { icon } from './icons.js';
import { renderHome, renderList, renderProjects, renderContexts, renderSettings, renderArchive } from './views.js';
import { renderReview } from './review.js';
import { openEditor } from './editor.js';
import * as notify from './notify.js';
import * as geo from './geo.js';
import * as db from './db.js';
import * as sync from './sync.js';
import { ensureSession, reauth, syncLabel, pendingLabel } from './auth.js';
import { importShares } from './share.js';
import { toast } from './util.js';

const $ = (s) => document.querySelector(s);
const desktop = matchMedia('(min-width: 900px)');

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [a, b] = parts;
  if (!a) return { name: 'home' };
  if (a === 'arquivo' || (a === 'lista' && b === 'arquivado')) return { name: 'archive', title: 'Arquivo', href: '#/arquivo' };
  if (a === 'lista' && S.STATUS[b]) return { name: 'list', key: `s:${b}`, href: `#/lista/${b}` };
  if (a === 'projeto' && b) return { name: 'list', key: `p:${b}`, href: `#/projeto/${b}`, parent: '#/projetos' };
  if (a === 'contexto' && b) return { name: 'list', key: `c:${b}`, href: `#/contexto/${b}`, parent: '#/contextos' };
  if (a === 'espera') return { name: 'list', key: 'espera', href: '#/espera' };
  if (a === 'agenda') return { name: 'list', key: 'agenda', href: '#/agenda' };
  if (a === 'projetos') return { name: 'projects', title: 'Projetos', href: '#/projetos' };
  if (a === 'contextos') return { name: 'contexts', title: 'Contextos', href: '#/contextos' };
  if (a === 'revisao') return { name: 'review', title: 'Revisão semanal', href: '#/revisao' };
  if (a === 'definicoes') return { name: 'settings', title: 'Definições', href: '#/definicoes' };
  if (a === 'tarefa') return { name: 'task', id: b };
  return { name: 'home' };
}

let lastRoute = { name: 'home' };

// ---------- Vista de abertura ----------
/** Inbox se tiver tarefas, senão Agora, senão o ecrã inicial (Outras) */
const startList = () => ['inbox', 'agora'].find((s) => S.tasksFor(`s:${s}`).length);
const startHref = () => { const s = startList(); return s ? `#/lista/${s}` : '#/'; };

/** Ao fim deste tempo em segundo plano, voltar à app conta como abri-la */
const AWAY_MS = 5 * 60 * 1000;
const AWAY_KEY = 'gtd-hidden-at';
const wasAway = () => { const at = Number(localStorage.getItem(AWAY_KEY)); return at > 0 && Date.now() - at > AWAY_MS; };

/** Até quando a vista de abertura ainda pode mudar com os dados que chegam do servidor (0 = o utilizador já mexeu) */
let settleUntil = 0;
function goToStart() {
  history.replaceState(null, '', startHref());
  settleUntil = Date.now() + 15000;
}
/** A meio de alguma coisa: folha aberta, texto por gravar ou pesquisa, revisão semanal */
const isBusy = () => !!document.querySelector('dialog[open]') || location.hash.startsWith('#/revisao') ||
  [...document.querySelectorAll('#layout input:not([type=checkbox]):not([type=radio])')].some((i) => i.matches('.capture input, .search-bar input') && i.value);

function render() {
  let route = parseRoute();
  if (route.name === 'task') {
    // Ligação direta para uma tarefa (ex.: a partir de uma notificação)
    const id = route.id;
    const t = id === 'nova' ? null : S.getTask(id);
    history.replaceState(null, '', lastRoute.href || startHref());
    route = parseRoute();
    if (t || id === 'nova') setTimeout(() => (t ? openEditor(t) : newTaskFromRoute()));
  }
  lastRoute = route;
  const isDesk = desktop.matches;
  const view = $('#view');
  const side = $('#sidebar');

  // Barra lateral (desktop): o ecrã inicial funciona como navegação
  let homeList = null;
  if (route.name === 'home' && isDesk) {
    // No desktop, o ecrã inicial mostra a Inbox ou o Agora; sem tarefas em nenhum, as Outras
    homeList = startList();
  }
  if (isDesk) renderHome(side.querySelector('.side-body'), homeList ? `#/lista/${homeList}` : route.href || '');

  let title = 'GTD';
  if (route.name === 'list') title = S.listDef(route.key)?.title || 'Lista';
  else if (route.title) title = route.title;
  $('#title').textContent = title;
  document.title = route.name === 'home' ? 'GTD' : `${title} · GTD`;
  $('#back').hidden = route.name === 'home' || isDesk;
  $('#back').onclick = () => { location.hash = route.parent || '#/'; };
  $('#topbar').classList.toggle('home', route.name === 'home');
  renderTabbar(route);

  const scroll = window.scrollY;
  // Mantém o foco na caixa de captura para se poderem adicionar várias tarefas seguidas
  const ae = document.activeElement;
  const refocus = ae?.matches?.('.capture input') ? (ae.closest('#sidebar') ? '#sidebar .capture input' : '#view .capture input')
    : ae?.matches?.('.search-bar input') ? '#view .search-bar input' : null;
  if (route.name === 'home') {
    if (homeList) {
      $('#title').textContent = S.STATUS[homeList];
      renderList(view, `s:${homeList}`);
    } else renderHome(view);
  } else if (route.name === 'list') renderList(view, route.key);
  else if (route.name === 'projects') renderProjects(view);
  else if (route.name === 'contexts') renderContexts(view);
  else if (route.name === 'archive') renderArchive(view);
  else if (route.name === 'settings') renderSettings(view);
  else if (route.name === 'review') renderReview(view);
  if (route.href === render.prevHref) window.scrollTo(0, scroll); else window.scrollTo(0, 0);
  render.prevHref = route.href;
  if (refocus) {
    const el = document.querySelector(refocus);
    el?.focus();
    // mantém o cursor onde estava (a caixa é redesenhada)
    try { if (el && ae.selectionStart != null && el.value === ae.value) el.setSelectionRange(ae.selectionStart, ae.selectionEnd); } catch {}
  }
}

// Barra de navegação inferior (telemóvel): vistas sempre visíveis; a Inbox só aparece se tiver tarefas
function renderTabbar(route) {
  const inboxN = S.state.tasks.filter((t) => S.effStatus(t) === 'inbox').length;
  const h = route.href || '';
  const tabs = [
    inboxN > 0 && { href: '#/lista/inbox', icon: 'inbox', label: 'Inbox', n: inboxN, on: h === '#/lista/inbox' },
    { href: '#/lista/agora', icon: 'bolt', label: 'Agora', on: h === '#/lista/agora' },
    { href: '#/lista/depois', icon: 'clock', label: 'Depois', on: h === '#/lista/depois' },
    { href: '#/projetos', icon: 'folder', label: 'Projetos', on: h.startsWith('#/projet') },
  ].filter(Boolean);
  tabs.push({ href: '#/', icon: 'more', label: 'Mais', on: !tabs.some((t) => t.on) && h !== '#/definicoes' });
  $('#tabbar').innerHTML = tabs.map((t) => `<a href="${t.href}" class="${t.on ? 'on' : ''}"${t.on ? ' aria-current="page"' : ''}>` +
    `<span class="tab-ic">${icon(t.icon)}${t.n ? `<span class="tab-n">${t.n > 99 ? '99+' : t.n}</span>` : ''}</span><span class="tab-lbl">${t.label}</span></a>`).join('');
}

// Indicador no topo: sem ligação e/ou alterações por enviar. Um envio normal demora pouco e não chega a aparecer.
const PILL_DELAY = 4000;
let pillTimer;
function renderSyncPill(st = sync.status) {
  const el = $('#sync-pill');
  if (!el) return;
  clearTimeout(pillTimer);
  const offline = st.offline || !navigator.onLine;
  const wait = st.since ? st.since + PILL_DELAY - Date.now() : 0;
  if (!offline && st.pending && wait > 0) pillTimer = setTimeout(() => renderSyncPill(), wait);
  el.hidden = !offline && (!st.pending || wait > 0);
  if (el.hidden) return;
  el.className = offline ? 'offline' : '';
  const label = [offline && 'Sem ligação', st.pending && pendingLabel(st.pending)].filter(Boolean).join(', ');
  const html = `${icon(offline ? 'cloudOff' : 'cloudUp', 'xs')}<span>${offline ? `Offline${st.pending ? ` · ${st.pending}` : ''}` : `${st.pending} por enviar`}</span>`;
  if (el.title !== label) { el.innerHTML = html; el.title = label; el.setAttribute('aria-label', label); }
}
async function pillClicked() {
  await sync.syncNow();
  await sync.transferFiles();
  toast(sync.status.state === 'ok' && !sync.status.pending ? 'Tudo sincronizado' : syncLabel());
}

function newTaskFromRoute() {
  const r = parseRoute();
  const defaults = {};
  if (r.name === 'list') {
    const def = S.listDef(r.key);
    if (def?.status && !['concluido', 'lixo'].includes(def.status)) defaults.status = def.status;
    if (def?.project) { defaults.projectId = def.project.id; defaults.status = 'agora'; }
    if (def?.context) { defaults.contextIds = [def.context.id]; defaults.status = 'agora'; }
  }
  openEditor(null, defaults);
}

/** Partilhas de outras apps → tarefas na Inbox. "opened": a app foi aberta por uma partilha. */
async function receiveShares(opened = false) {
  let done = [];
  try { done = await importShares(); } catch (e) { console.warn('Partilha', e); }
  if (!done.length) {
    if (opened) toast('Não foi possível receber a partilha');
    return;
  }
  const { task } = done.at(-1);
  const tooBig = done.flatMap((d) => d.tooBig);
  if (tooBig.length) toast(`Adicionada à Inbox sem ${tooBig.join(', ')} (máx. 25 MB)`);
  else toast(done.length > 1 ? `${done.length} partilhas adicionadas à Inbox` : 'Adicionada à Inbox', { label: 'Editar', run: () => openEditor(S.getTask(task.id)) });
}

/**
 * Apaga de vez o que está no Lixo há mais de 30 dias. Sincroniza primeiro: a tarefa pode ter
 * sido restaurada noutro dispositivo; sem ligação, fica para depois.
 */
async function cleanTrash() {
  if (!S.expiredTrash().length || document.querySelector('dialog[open]')) return;
  await sync.syncNow();
  if (sync.status.state === 'ok' && !document.querySelector('dialog[open]')) await S.purgeTrash();
}

async function main() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('SW', e));
    // Nova versão da app ativada: recarrega para não ficar a correr código antigo
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (!document.querySelector('dialog[open]')) location.reload();
      else document.addEventListener('visibilitychange', () => location.reload(), { once: true });
    });
  }
  // Sem sessão neste dispositivo: pede utilizador e password antes de abrir a app
  await ensureSession();
  document.body.insertAdjacentHTML('afterbegin', `
    <div id="layout">
      <aside id="sidebar" aria-label="Secções">
        <div class="side-head"><a href="#/" class="brand">${icon('checkCircle')} GTD</a><a href="#/definicoes" class="icon-btn" aria-label="Definições">${icon('gear')}</a></div>
        <div class="side-body"></div>
      </aside>
      <main id="main">
        <header id="topbar">
          <button id="back" class="icon-btn" aria-label="Voltar" hidden>${icon('back')}</button>
          <h1 id="title">GTD</h1>
          <button id="sync-pill" hidden></button>
          <a href="#/definicoes" class="icon-btn mobile-only" aria-label="Definições">${icon('gear')}</a>
        </header>
        <div id="view"></div>
      </main>
    </div>
    <nav id="tabbar" class="mobile-only" aria-label="Vistas"></nav>
    <button id="fab" aria-label="Nova tarefa" title="Nova tarefa (N)">${icon('plus')}</button>
    <div id="toast" role="status" aria-live="polite"></div>`);
  $('#fab').onclick = newTaskFromRoute;
  $('#sync-pill').onclick = pillClicked;
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('dialog[open]') &&
      !e.target.closest('input, textarea, select, [contenteditable]')) { e.preventDefault(); newTaskFromRoute(); }
  });

  db.setTracking(true);
  await S.init();
  S.subscribe(render);
  sync.start({
    onData: async () => {
      await S.init();
      if (document.querySelector('dialog[open]')) return;
      if (Date.now() < settleUntil && !isBusy()) history.replaceState(null, '', startHref());
      S.emit();
    },
    onAuth: (kind) => reauth(kind),
    onStatus: (st) => {
      const el = document.querySelector('[data-sync-status]');
      if (el) el.textContent = syncLabel(st);
      renderSyncPill(st);
    },
  });
  const shared = location.hash === '#/partilha';
  if (shared) history.replaceState(null, '', '#/lista/inbox');
  await receiveShares(shared);
  // Um endereço com destino (atalho, notificação) é respeitado; uma página reposta pelo sistema ao fim de algum tempo não
  const restored = performance.getEntriesByType('navigation')[0]?.type !== 'navigate';
  if (!location.hash.replace(/^#\/?/, '') || (restored && wasAway() && !location.hash.startsWith('#/revisao'))) goToStart();
  for (const ev of ['pointerdown', 'keydown', 'hashchange']) window.addEventListener(ev, () => { settleUntil = 0; }, true);
  window.addEventListener('hashchange', render);
  desktop.addEventListener('change', render);
  // Atualiza cores (atrasos) quando o dia muda e ao voltar à app
  setInterval(() => { if (!document.querySelector('dialog[open]')) render(); cleanTrash(); }, 5 * 60 * 1000);
  let notifiedAt = 0; // última navegação pedida por uma notificação
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { localStorage.setItem(AWAY_KEY, Date.now()); return; }
    if (wasAway() && !isBusy() && Date.now() - notifiedAt > 3000) goToStart();
    if (!document.querySelector('dialog[open]')) render();
  });
  render();
  cleanTrash();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type !== 'navigate') return;
      notifiedAt = Date.now();
      settleUntil = 0;
      location.hash = e.data.url.split('#')[1] || '/';
    });
  }
  notify.start();
  geo.start();
  if (navigator.storage?.persist) navigator.storage.persist();
}

main();
