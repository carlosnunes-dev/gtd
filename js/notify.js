// Notificações por data/hora.
// Nota: sem servidor de push, o browser só garante disparar notificações enquanto a app
// está aberta (ou em segundo plano recente). Ver README para detalhes.
import { state, saveTask, ACTIVE, getContext, tasksFor } from './store.js';
import { nowLocalStr, todayStr, toast } from './util.js';
import * as db from './db.js';

export const DAILY_TIME = '08:00';

export const supported = () => 'Notification' in window && 'serviceWorker' in navigator;
export const permission = () => (supported() ? Notification.permission : 'unsupported');

export async function requestPermission() {
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission === 'granted') { localStorage.setItem(WANTED, '1'); await registerPeriodicSync(); }
  return Notification.permission;
}

// Lembra-se de que as notificações já estiveram ativas neste dispositivo: se o browser
// retirar a permissão (ex.: o Chrome faz isso sozinho a sites pouco usados), avisa e
// oferece reativar com um toque (pedir a permissão exige um gesto do utilizador).
const WANTED = 'gtd-notif-wanted';
function checkRevoked() {
  if (!supported() || Notification.permission === 'granted') return;
  if (!localStorage.getItem(WANTED)) return;
  if (Notification.permission === 'denied') {
    toast('O browser bloqueou as notificações desta app. Volta a permiti-las nas definições do site.');
    localStorage.removeItem(WANTED);
    return;
  }
  toast('As notificações foram desligadas pelo browser', { label: 'Reativar', run: () => requestPermission() });
}

export async function show(title, options = {}) {
  if (permission() !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  await reg.showNotification(title, { icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', ...options });
  return true;
}

function body(t) {
  const parts = [];
  if (t.contextIds.length) parts.push(t.contextIds.map((id) => getContext(id)?.name).filter(Boolean).join(' '));
  if (t.deadline) parts.push(`Prazo: ${t.deadline.split('-').reverse().join('/')}`);
  return parts.join(' · ') || 'Lembrete GTD';
}

/** Verifica tarefas com notificação vencida e dispara-as */
export async function checkDue() {
  if (permission() !== 'granted') return;
  const now = nowLocalStr();
  for (const t of state.tasks) {
    if (!t.notifyAt || t.notifiedFor === t.notifyAt || t.notifyAt > now) continue;
    if (!ACTIVE.includes(t.status) && t.status !== 'incubado') continue;
    const ok = await show(t.title, { body: body(t), tag: 'task-' + t.id, data: { url: `./#/tarefa/${t.id}` } });
    if (ok) { t.notifiedFor = t.notifyAt; await saveTask(t, false); }
  }
}

/** Resumo diário às 8:00 com as tarefas em Agora (uma vez por dia) */
export async function checkDaily() {
  if (permission() !== 'granted' || state.meta.settings.daily === false) return;
  const today = todayStr();
  if (nowLocalStr() < `${today}T${DAILY_TIME}`) return;
  // O service worker pode já o ter enviado: a marca fica no IndexedDB
  if ((await db.get('meta', 'lastDaily')) === today) return;
  await db.put('meta', today, 'lastDaily');
  const tasks = tasksFor('s:agora');
  if (!tasks.length) return;
  const body = tasks.slice(0, 8).map((t) => '• ' + t.title).join('\n') + (tasks.length > 8 ? `\n+${tasks.length - 8} tarefas` : '');
  await show(`Agora: ${tasks.length} tarefa${tasks.length > 1 ? 's' : ''}`, { body, tag: 'resumo-diario', data: { url: './#/lista/agora' } });
}

/** Sincronização periódica (só Chrome/Edge com a app instalada): o service worker verifica lembretes em segundo plano */
async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!('periodicSync' in reg)) return;
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (st.state === 'granted') await reg.periodicSync.register('gtd-lembretes', { minInterval: 15 * 60 * 1000 });
  } catch { /* não suportado */ }
}

let timer;
export function start() {
  clearInterval(timer);
  const tick = () => { checkDue(); checkDaily(); };
  tick();
  timer = setInterval(tick, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  if (permission() === 'granted') { localStorage.setItem(WANTED, '1'); registerPeriodicSync(); }
  else setTimeout(checkRevoked, 1500);
}
