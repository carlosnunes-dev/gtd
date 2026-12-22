// Ecrãs de entrada, troca de password, conta e gestão de utilizadores.
import * as db from './db.js';
import * as sync from './sync.js';
import { icon } from './icons.js';
import { esc, toast } from './util.js';
import { openSheet, confirmSheet } from './ui.js';

const ownLocalData = async () => (await db.keys('tasks')).length + (await db.keys('projects')).length > 0;

// ---------- Ecrã de autenticação (página inteira) ----------
function authScreen(inner) {
  let el = document.getElementById('auth');
  if (!el) {
    el = document.createElement('div');
    el.id = 'auth';
    document.body.append(el);
  }
  el.innerHTML = `<div class="auth-card"><div class="auth-brand">${icon('checkCircle')} GTD</div>${inner}</div>`;
  document.documentElement.classList.add('auth-open');
  return el;
}
function closeAuth() {
  document.getElementById('auth')?.remove();
  document.documentElement.classList.remove('auth-open');
}

function busy(form, on) {
  for (const b of form.querySelectorAll('button, input')) b.disabled = on;
}

/** Pede utilizador e password. Resolve com { user, password } quando a sessão fica válida. */
function loginForm({ name = '', message = '' } = {}) {
  return new Promise((resolve) => {
    const el = authScreen(`
      <h1>Entrar</h1>
      ${message ? `<p class="hint">${esc(message)}</p>` : ''}
      <form class="auth-form" autocomplete="on">
        <label class="field"><span>Utilizador</span><input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(name)}"></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary">Entrar</button>
      </form>`);
    const f = el.querySelector('form');
    f.elements[name ? 'password' : 'username'].focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = f.elements.username.value.trim().toLowerCase();
      const password = f.elements.password.value;
      busy(f, true);
      try {
        const { user } = await sync.api('auth.php?action=login', { username, password });
        resolve({ user, password });
      } catch (err) {
        f.querySelector('.auth-err').textContent = err.message;
        busy(f, false);
        f.elements.password.select();
      }
    });
  });
}

/** Troca de password. Com "current" conhecido (acabou de entrar), não a volta a pedir. */
function passwordForm({ current = '', forced = true, name = '' } = {}) {
  return new Promise((resolve) => {
    const el = authScreen(`
      <h1>Alterar password</h1>
      <p class="hint">${forced ? `Olá, <b>${esc(name)}</b>. No primeiro acesso tens de escolher uma password nova.` : ''}</p>
      <form class="auth-form">
        <input type="text" name="username" autocomplete="username" value="${esc(name)}" hidden>
        ${current ? '' : '<label class="field"><span>Password atual</span><input name="current" type="password" autocomplete="current-password" required></label>'}
        <label class="field"><span>Nova password (mínimo 6 caracteres)</span><input name="password" type="password" autocomplete="new-password" minlength="6" required></label>
        <label class="field"><span>Repetir a nova password</span><input name="confirm" type="password" autocomplete="new-password" minlength="6" required></label>
        <p class="auth-err" role="alert"></p>
        <button class="btn primary">Guardar password</button>
        ${forced ? '' : '<button type="button" class="btn ghost" data-cancel>Cancelar</button>'}
      </form>`);
    const f = el.querySelector('form');
    f.querySelector('input:not([hidden])').focus();
    f.querySelector('[data-cancel]')?.addEventListener('click', () => { closeAuth(); resolve(null); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = f.querySelector('.auth-err');
      if (f.elements.password.value !== f.elements.confirm.value) { err.textContent = 'As passwords não coincidem.'; return; }
      busy(f, true);
      try {
        const { user } = await sync.api('auth.php?action=password', { current: current || f.elements.current.value, password: f.elements.password.value });
        resolve(user);
      } catch (e2) {
        err.textContent = e2.message;
        busy(f, false);
      }
    });
  });
}

/** Mensagem de progresso no ecrã de autenticação */
function progress(text) {
  authScreen(`<p class="auth-progress">${esc(text)}</p>`);
}

/**
 * Associa os dados deste dispositivo ao utilizador que acabou de entrar:
 * - dados de antes de haver contas: passam para a conta (se a conta estiver vazia; senão pergunta);
 * - dados de outro utilizador: são apagados deste dispositivo.
 * Depois descarrega todos os dados da conta.
 */
async function adopt(user) {
  const prev = await sync.getUser();
  if (prev?.name === user.name) { await sync.setUser(user); return; }
  if (prev) {
    const n = await sync.pendingCount();
    if (n && !(await confirmSheet(`Há alterações de ${prev.name} que ainda não foram enviadas e vão perder-se neste dispositivo. Continuar?`, 'Continuar'))) return false;
  }
  progress('A preparar os teus dados…');
  const legacy = !prev && (await ownLocalData());
  const info = await sync.request(1e15, []);
  let claim = false;
  if (legacy) {
    claim = info.empty || await confirmSheet(`Este dispositivo tem tarefas guardadas antes de haver contas. Juntá-las às tarefas de ${user.name}? Se não, são apagadas deste dispositivo.`, 'Juntar', false);
  }
  if (!claim) await sync.wipeLocal();
  await db.resetPending();
  await db.put('meta', 0, 'syncRev');
  if (claim) await sync.markAllLocal();
  if (!info.empty || claim) await db.put('meta', true, 'seeded');
  await sync.setUser(user);
  progress('A sincronizar…');
  await sync.syncNow();
  if (sync.status.state !== 'ok') throw new Error(sync.status.error || 'Não foi possível sincronizar.');
  if (claim && !info.empty) await mergeDuplicateContexts();
  return true;
}

/** Depois de juntar dados de dois sítios, contextos com o mesmo nome passam a ser um só */
async function mergeDuplicateContexts() {
  db.setTracking(true);
  const contexts = await db.getAll('contexts');
  const byName = new Map();
  const remap = new Map();
  for (const c of contexts) {
    const k = c.name.toLowerCase();
    const keep = byName.get(k);
    if (!keep) byName.set(k, c);
    else remap.set(c.id, keep.id);
  }
  if (!remap.size) return;
  for (const t of await db.getAll('tasks')) {
    if (!t.contextIds?.some((id) => remap.has(id))) continue;
    t.contextIds = [...new Set(t.contextIds.map((id) => remap.get(id) || id))];
    await db.put('tasks', t);
  }
  for (const id of remap.keys()) await db.del('contexts', id);
  await sync.syncNow();
}

/** Garante uma sessão antes de abrir a app (no arranque) */
export async function ensureSession() {
  if (await sync.getUser()) return;
  let message = '';
  for (;;) {
    const { user, password } = await loginForm({ message });
    let u = user;
    if (u.mustChange) u = await passwordForm({ current: password, name: u.name });
    try {
      if ((await adopt(u)) !== false) break;
      message = '';
    } catch (e) {
      // Falhou a preparação inicial: fica por entrar e pode tentar de novo
      await db.del('meta', 'user');
      message = e.message;
    }
  }
  closeAuth();
}

/** A sessão expirou ou a password tem de ser alterada, com a app aberta */
let reauthing = false;
export async function reauth(kind) {
  if (reauthing) return;
  reauthing = true;
  const prev = await sync.getUser();
  try {
    if (kind === 'password') {
      await passwordForm({ name: prev?.name });
      closeAuth();
      return sync.syncNow();
    }
    const { user, password } = await loginForm({ name: prev?.name || '', message: 'A sessão terminou. Entra de novo para continuar a sincronizar.' });
    let u = user;
    if (u.mustChange) u = await passwordForm({ current: password, name: u.name });
    if (u.name === prev?.name) {
      await sync.setUser(u);
      closeAuth();
      sync.syncNow();
    } else if ((await adopt(u)) !== false) location.reload();
    else closeAuth();
  } finally { reauthing = false; }
}

// ---------- Secção "Conta" nas Definições ----------
const fmtWhen = (d) => d ? d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '';
export const pendingLabel = (n) => `${n} ${n === 1 ? 'alteração' : 'alterações'} por enviar`;
export function syncLabel(s = sync.status) {
  const n = s.pending ? ` · ${pendingLabel(s.pending)}` : '';
  return { syncing: 'A sincronizar…', ok: `Sincronizado às ${fmtWhen(s.last)}${n}`, offline: `Sem ligação${n || ': as alterações são enviadas quando houver rede'}`,
    error: `Erro: ${s.error}`, auth: 'Sessão terminada', idle: '' }[s.state] || '';
}

export async function renderAccount(section) {
  const user = await sync.getUser();
  if (!user) return;
  section.innerHTML = `
    <h2>${icon('user')} Conta</h2>
    <p>Sessão iniciada como <b>${esc(user.name)}</b>.</p>
    <p class="hint" data-sync-status>${esc(syncLabel())}</p>
    <div class="row-btns">
      <button class="btn" data-sync>Sincronizar agora</button>
      <button class="btn" data-pass>Alterar password</button>
      ${user.admin ? '<button class="btn" data-users>Utilizadores</button>' : ''}
      <button class="btn" data-logout>Sair</button>
    </div>
    <p class="hint">As tarefas ficam associadas à tua conta e aparecem em qualquer dispositivo onde entres. Neste dispositivo funcionam também sem rede.</p>`;
  section.querySelector('[data-sync]').onclick = () => sync.syncNow();
  section.querySelector('[data-pass]').onclick = async () => {
    const u = await passwordForm({ forced: false, name: user.name });
    closeAuth();
    if (u) toast('Password alterada');
  };
  section.querySelector('[data-users]')?.addEventListener('click', openUsers);
  section.querySelector('[data-logout]').onclick = logout;
}

async function logout() {
  await sync.syncNow();
  await sync.transferFiles();
  const n = await sync.pendingCount();
  const msg = n ? `Há ${pendingLabel(n)} (sem ligação ao servidor). Perde-se tudo o que não foi enviado. Sair mesmo assim?`
    : 'Sair da conta? Os dados são removidos deste dispositivo e voltam a aparecer quando entrares de novo.';
  if (!(await confirmSheet(msg, 'Sair'))) return;
  try { await sync.api('auth.php?action=logout', {}); } catch { /* sem rede: a sessão expira sozinha */ }
  await sync.wipeLocal();
  location.replace(location.pathname);
}

// ---------- Utilizadores (administrador) ----------
async function openUsers() {
  const c = document.createElement('div');
  c.innerHTML = `
    <div class="users-list"><p class="hint">A carregar…</p></div>
    <form class="users-form" autocomplete="off">
      <h3>Novo utilizador</h3>
      <label class="field"><span>Utilizador</span><input name="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field"><span>Password inicial (é alterada no primeiro acesso)</span><input name="password" type="text" minlength="6" required></label>
      <div class="form-actions"><span class="spacer"></span><button class="btn primary">Criar</button></div>
    </form>`;
  openSheet({ title: 'Utilizadores', content: c });
  const listEl = c.querySelector('.users-list');
  const load = async () => {
    try {
      const { users } = await sync.api('users.php?action=list');
      listEl.innerHTML = users.map((u) => `
        <div class="nav-row">${icon('user')}<span class="lbl">${esc(u.name)}${u.admin ? ' <small>(admin)</small>' : ''}${u.mustChange ? ' <small class="hint">· ainda não entrou</small>' : ''}</span>
        <button type="button" class="btn small" data-reset="${esc(u.name)}">Repor password</button></div>`).join('');
    } catch (e) { listEl.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  };
  listEl.onclick = async (e) => {
    const b = e.target.closest('[data-reset]');
    if (!b) return;
    const pw = prompt(`Nova password inicial para ${b.dataset.reset} (mínimo 6 caracteres). Terá de a alterar ao entrar.`);
    if (!pw) return;
    try { await sync.api('users.php?action=reset', { username: b.dataset.reset, password: pw }); toast('Password reposta'); load(); }
    catch (err) { toast(err.message); }
  };
  const f = c.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await sync.api('users.php?action=create', { username: f.elements.username.value.trim().toLowerCase(), password: f.elements.password.value });
      toast('Utilizador criado');
      f.reset();
      load();
    } catch (err) { toast(err.message); }
  });
  load();
}
