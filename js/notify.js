// Notificações por data/hora.
// Nota: sem servidor de push, o browser só garante disparar notificações enquanto a app
// está aberta (ou em segundo plano recente). Ver README para detalhes.
import { state, saveTask, ACTIVE, getContext } from './store.js';
import { nowLocalStr } from './util.js';

export const supported = () => 'Notification' in window && 'serviceWorker' in navigator;
export const permission = () => (supported() ? Notification.permission : 'unsupported');

export async function requestPermission() {
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission === 'granted') await registerPeriodicSync();
  return Notification.permission;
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
  checkDue();
  timer = setInterval(checkDue, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDue(); });
  if (permission() === 'granted') registerPeriodicSync();
}
