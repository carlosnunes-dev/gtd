// Estado da aplicação (em memória) sincronizado com IndexedDB.
import * as db from './db.js';
import { fileWithBlob } from './sync.js';
import { uid, todayStr, nowLocalStr, addInterval, daysBetween, parseDate } from './util.js';

export const STATUS = {
  inbox: 'Inbox',
  agora: 'Agora',
  depois: 'Depois',
  incubado: 'Incubado',
  arquivado: 'Arquivado',
  concluido: 'Concluídas',
  lixo: 'Lixo',
};
/** Estados em que uma tarefa conta como "ativa" (por fazer) */
export const ACTIVE = ['inbox', 'agora', 'depois'];

export const state = {
  tasks: [],
  projects: [],
  contexts: [],
  meta: { orders: {}, sortModes: {}, settings: { geo: false, daily: true }, geoInside: [], lastReview: null },
  /** Contextos com localização onde estou agora (Set de ids); null enquanto a posição atual não é conhecida */
  here: null,
};

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
export const emit = () => listeners.forEach((fn) => fn());

/** Cada registo em memória como estava quando foi lido, para se saber que campos mudaram aqui */
const bases = new WeakMap();
const META_MAPS = ['orders', 'sortModes'];

/** Guarda só os campos alterados e traz para o objeto os que entretanto chegaram do servidor */
async function persist(store, obj, key) {
  const base = bases.get(obj);
  const sent = structuredClone(obj);
  bases.set(obj, sent);
  let saved;
  try { saved = await db.put(store, sent, key, base); } catch (e) { bases.set(obj, base); throw e; }
  const now = bases.get(obj);
  for (const f of new Set([...Object.keys(saved), ...Object.keys(sent)])) {
    const old = sent[f];
    if (db.same(saved[f], old)) continue;
    for (const o of [obj, now]) if (db.same(o[f], old)) { if (saved[f] === undefined) delete o[f]; else o[f] = structuredClone(saved[f]); }
  }
}
/** Cópia de um registo para editar: ao guardar, só conta o que mudou desde a cópia */
export function fork(obj) {
  const copy = structuredClone(obj);
  bases.set(copy, structuredClone(obj));
  return copy;
}

export async function init() {
  const [tasks, projects, contexts] = await Promise.all(['tasks', 'projects', 'contexts'].map(db.getAll));
  state.tasks = tasks;
  state.projects = projects;
  state.contexts = contexts;
  for (const x of [...tasks, ...projects, ...contexts]) bases.set(x, structuredClone(x));
  for (const k of Object.keys(state.meta)) {
    const v = await db.get('meta', k);
    if (v === undefined) continue;
    state.meta[k] = META_MAPS.includes(k) ? db.asMap(v) : v;
    if (META_MAPS.includes(k)) bases.set(state.meta[k], structuredClone(state.meta[k]));
  }
  if (!(await db.get('meta', 'seeded'))) {
    // Contextos pré-existentes
    for (const name of ['@casa', '@trabalho']) await saveContext({ id: uid(), name, location: null }, false);
    await db.put('meta', true, 'seeded');
  }
  if (!allContext()) await saveContext({ id: ALL_CONTEXT_ID, name: '@todos', location: null }, false);
}

export const saveMeta = (k) => (META_MAPS.includes(k) ? persist('meta', state.meta[k], k) : db.put('meta', state.meta[k], k));

// ---------- Tarefas ----------
/** Estado que corresponde a um dia de execução: hoje/passado → Agora; futuro → Depois; a 3 meses ou mais → Incubado */
export function statusForDate(execDate) {
  if (!execDate) return null;
  const today = todayStr();
  if (execDate <= today) return 'agora';
  if (execDate >= addInterval(today, 'mensal', 3)) return 'incubado';
  return 'depois';
}
/** Estados que seguem automaticamente a data de execução */
export const DATE_DRIVEN = ['inbox', 'agora', 'depois', 'incubado'];

/** Estado efetivo para as listas: tarefas de Depois/Incubado cuja data de execução já chegou aparecem em Agora */
export function effStatus(t) {
  if ((t.status === 'depois' || t.status === 'incubado') && t.execDate && t.execDate <= todayStr()) return 'agora';
  return t.status;
}

/** Id fixo do contexto @todos: igual em todos os dispositivos, para a sincronização não o duplicar */
export const ALL_CONTEXT_ID = 'todos';
/** Contexto @todos (predefinido e exclusivo: não se combina com outros) */
export const allContext = () => getContext(ALL_CONTEXT_ID) || state.contexts.find((c) => c.name.toLowerCase() === '@todos');

/** Contextos escolhidos por defeito numa tarefa nova (@todos) */
export function defaultContextIds() {
  const all = allContext();
  return all ? [all.id] : [];
}

/** Junta um contexto à escolha: @todos retira os restantes; qualquer outro retira @todos */
export function addContextTo(ids, id) {
  const allId = allContext()?.id;
  if (id === allId) return [id];
  return [...ids.filter((x) => x !== allId && x !== id), id];
}

/** Notificação predefinida: 8:00 do dia anterior à execução (ou ao prazo). Se já passou, 8:00 do próprio dia; se também já passou, nenhuma. */
export function defaultNotifyAt(execDate, deadline) {
  const now = nowLocalStr();
  const base = execDate || deadline;
  if (base) {
    const dayBefore = `${addInterval(base, 'diaria', -1)}T08:00`;
    if (dayBefore > now) return dayBefore;
    const sameDay = `${base}T08:00`;
    if (sameDay > now) return sameDay;
  }
  // Sem datas (ou já passadas): próximas 8:00
  const today = `${todayStr()}T08:00`;
  return today > now ? today : `${addInterval(todayStr(), 'diaria', 1)}T08:00`;
}

/** Próxima ocorrência de uma recorrência a partir de uma data (YYYY-MM-DD ou com hora) */
export function nextOccurrence(s, rec) {
  const n = Math.max(1, Number(rec.interval) || 1);
  if (rec.freq === 'semanal' && rec.days?.length) {
    // days: 1=segunda … 7=domingo
    const days = [...rec.days].sort();
    const d = parseDate(s);
    const wd = ((d.getDay() + 6) % 7) + 1;
    const laterThisWeek = days.find((x) => x > wd);
    const offset = laterThisWeek ? laterThisWeek - wd : 7 * n - wd + days[0];
    return addInterval(s, 'diaria', offset);
  }
  return addInterval(s, rec.freq, n);
}

export function newTask(over = {}) {
  return {
    id: uid(), title: '', descHtml: '', status: 'inbox', prevStatus: null,
    execDate: '', deadline: '', notifyAt: '', notifiedFor: '', notifyOnLocation: false,
    contextIds: [], projectId: null, waitingFor: '', recurrence: null, attachments: [],
    createdAt: Date.now(), updatedAt: Date.now(), completedAt: null, trashedAt: null,
    ...over,
    contextIds: over.contextIds?.length ? [...over.contextIds] : defaultContextIds(),
  };
}

export const getTask = (id) => state.tasks.find((t) => t.id === id);

export async function saveTask(task, notify = true) {
  task.updatedAt = Date.now();
  const i = state.tasks.findIndex((t) => t.id === task.id);
  if (i >= 0) state.tasks[i] = task; else state.tasks.push(task);
  await persist('tasks', task);
  if (notify) emit();
  return task;
}

export async function setStatus(task, status) {
  if (status === task.status) return;
  if (status === 'concluido') task.completedAt = Date.now();
  if (status === 'lixo') task.trashedAt = Date.now();
  task.prevStatus = task.status;
  task.status = status;
  await saveTask(task);
}

/** Restaura uma tarefa (de concluídas ou do lixo) para o estado anterior */
export async function restore(task) {
  // Do arquivo, uma tarefa concluída volta a Concluídas; nos outros casos regressa a um estado por fazer
  const blocked = task.status === 'arquivado' ? ['lixo', 'arquivado'] : ['concluido', 'lixo'];
  const back = task.prevStatus && !blocked.includes(task.prevStatus) ? task.prevStatus : 'inbox';
  task.prevStatus = task.status;
  task.status = back;
  task.completedAt = null;
  task.trashedAt = null;
  delete task.archivedWithProject;
  await saveTask(task);
}

/** Marca como concluída. Se for recorrente, guarda uma cópia concluída e avança as datas. */
export async function complete(task) {
  if (!task.recurrence) return setStatus(task, 'concluido');
  const done = { ...task, id: uid(), status: 'concluido', prevStatus: task.status, completedAt: Date.now(), recurrence: null, attachments: [] };
  await saveTask(done, false);
  const rec = task.recurrence;
  const t = todayStr();
  const next = (s) => {
    let v = nextOccurrence(s, rec);
    // A próxima ocorrência fica sempre no futuro (salta as que já passaram)
    let guard = 0;
    while (daysBetween(t, v.slice(0, 10)) <= 0 && guard++ < 1000) v = nextOccurrence(v, rec);
    return v;
  };
  // Uma única tarefa avança para a próxima ocorrência (nunca há duplicados por concluir)
  const baseDate = task.execDate || task.deadline || t;
  const newExec = next(baseDate);
  const shift = daysBetween(baseDate, newExec);
  task.execDate = newExec;
  if (DATE_DRIVEN.includes(task.status)) task.status = statusForDate(newExec);
  // Prazo e notificação mantêm a mesma distância ao dia de execução
  if (task.deadline) task.deadline = addInterval(task.deadline, 'diaria', shift);
  if (task.notifyAt) { task.notifyAt = addInterval(task.notifyAt, 'diaria', shift); task.notifiedFor = ''; }
  task.descHtml = task.descHtml.replace(/data-checked="true"/g, 'data-checked="false"');
  await saveTask(task);
}

/**
 * Adia a execução de uma tarefa n dias, sem mexer no prazo.
 * Conta a partir de hoje se o dia de execução já chegou (ou não existe); senão, a partir desse dia.
 * Uma notificação marcada para antes do novo dia avança o mesmo número de dias.
 * Devolve uma função que desfaz o adiamento.
 */
export const canPostpone = (t) => ['agora', 'depois', 'incubado'].includes(t.status);
/** Novo dia de execução ao adiar n dias */
export function postponeTarget(task, days) {
  const today = todayStr();
  return addInterval(task.execDate && task.execDate > today ? task.execDate : today, 'diaria', days);
}
export async function postpone(task, days) {
  const before = { execDate: task.execDate, status: task.status, notifyAt: task.notifyAt, notifiedFor: task.notifiedFor };
  const today = todayStr();
  const newExec = postponeTarget(task, days);
  const shift = daysBetween(task.execDate || today, newExec);
  task.execDate = newExec;
  task.status = statusForDate(newExec);
  if (task.notifyAt && task.notifyAt.slice(0, 10) < newExec) {
    task.notifyAt = addInterval(task.notifyAt, 'diaria', shift);
    task.notifiedFor = '';
  }
  await saveTask(task);
  return async () => { Object.assign(task, before); await saveTask(task); };
}

export async function deleteForever(task, notify = true) {
  for (const a of task.attachments || []) {
    // Uma cópia concluída de tarefa recorrente pode partilhar ficheiros: só apaga se ninguém os usar
    if (!state.tasks.some((t) => t.id !== task.id && t.attachments?.some((b) => b.id === a.id))) await db.del('files', a.id);
  }
  state.tasks = state.tasks.filter((t) => t.id !== task.id);
  await db.del('tasks', task.id);
  if (notify) emit();
}

export async function emptyTrash() {
  for (const t of state.tasks.filter((t) => t.status === 'lixo')) await deleteForever(t);
}

/** Dias que uma tarefa fica no Lixo antes de ser apagada de vez */
export const TRASH_DAYS = 30;
const trashedSince = (t) => t.trashedAt || t.updatedAt;
/** Dias que faltam para uma tarefa do Lixo ser apagada de vez (0 = na próxima limpeza) */
export const trashDaysLeft = (t) => Math.max(0, Math.ceil(TRASH_DAYS - (Date.now() - trashedSince(t)) / 86400000));
export const expiredTrash = () => state.tasks.filter((t) => t.status === 'lixo' && trashDaysLeft(t) === 0);
/** Apaga de vez o que está no Lixo há mais de TRASH_DAYS dias */
export async function purgeTrash() {
  const list = expiredTrash();
  for (const t of list) await deleteForever(t, false);
  if (list.length) emit();
}

// ---------- Anexos ----------
export async function addFile(file) {
  const id = uid();
  await db.put('files', { id, name: file.name, type: file.type, size: file.size, blob: file });
  return { id, name: file.name, type: file.type, size: file.size };
}
/** Anexo com o conteúdo (descarrega-o se ainda não estiver neste dispositivo) */
export const getFile = fileWithBlob;
export const removeFile = (id) => db.del('files', id);

// ---------- Projetos ----------
export const getProject = (id) => state.projects.find((p) => p.id === id);
export async function saveProject(p, notify = true) {
  const i = state.projects.findIndex((x) => x.id === p.id);
  if (i >= 0) state.projects[i] = p; else state.projects.push(p);
  await persist('projects', p);
  if (notify) emit();
  return p;
}
export async function createProject(name) {
  const existing = state.projects.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  // Criar um projeto com o nome de um arquivado volta a ativá-lo
  if (existing?.archived) await unarchiveProject(existing);
  return existing || saveProject({ id: uid(), name: name.trim(), createdAt: Date.now() }, false);
}
/** Projetos ativos (não arquivados) */
export const activeProjects = () => state.projects.filter((p) => !p.archived);

/** Arquiva uma tarefa (fica na secção Arquivo) */
export const archiveTask = (task) => setStatus(task, 'arquivado');

/** Arquiva um projeto e as suas tarefas por fazer */
export async function archiveProject(p) {
  for (const t of state.tasks.filter((t) => t.projectId === p.id && ACTIVE.includes(t.status))) {
    t.prevStatus = t.status;
    t.status = 'arquivado';
    t.archivedWithProject = p.id;
    await saveTask(t, false);
  }
  p.archived = true;
  p.archivedAt = Date.now();
  await saveProject(p);
}

/** Restaura um projeto arquivado e as tarefas que foram arquivadas com ele */
export async function unarchiveProject(p) {
  for (const t of state.tasks.filter((t) => t.archivedWithProject === p.id)) {
    if (t.status === 'arquivado') {
      const back = ACTIVE.includes(t.prevStatus) ? t.prevStatus : 'agora';
      t.prevStatus = t.status;
      t.status = back;
    }
    delete t.archivedWithProject;
    await saveTask(t, false);
  }
  p.archived = false;
  p.archivedAt = null;
  await saveProject(p);
}

export async function deleteProject(p) {
  for (const t of state.tasks.filter((t) => t.projectId === p.id)) { t.projectId = null; await saveTask(t, false); }
  state.projects = state.projects.filter((x) => x.id !== p.id);
  await db.del('projects', p.id);
  emit();
}

// ---------- Contextos ----------
export const getContext = (id) => state.contexts.find((c) => c.id === id);
export async function saveContext(c, notify = true) {
  const i = state.contexts.findIndex((x) => x.id === c.id);
  if (i >= 0) state.contexts[i] = c; else state.contexts.push(c);
  await persist('contexts', c);
  if (notify) emit();
  return c;
}
export function normalizeContextName(name) {
  name = name.trim().replace(/\s+/g, '-');
  return name.startsWith('@') ? name : '@' + name;
}
export async function createContext(name) {
  name = normalizeContextName(name);
  const existing = state.contexts.find((c) => c.name.toLowerCase() === name.toLowerCase());
  return existing || saveContext({ id: uid(), name, location: null }, false);
}
export async function deleteContext(c) {
  for (const t of state.tasks.filter((t) => t.contextIds.includes(c.id))) {
    t.contextIds = t.contextIds.filter((id) => id !== c.id);
    await saveTask(t, false);
  }
  state.contexts = state.contexts.filter((x) => x.id !== c.id);
  await db.del('contexts', c.id);
  emit();
}

// ---------- Listas ----------
/** Devolve a definição de uma lista a partir da sua chave */
export function listDef(key) {
  const [kind, id] = key.split(':');
  if (kind === 's') return { key, title: STATUS[id], status: id, filter: (t) => effStatus(t) === id };
  if (kind === 'p') {
    const p = getProject(id);
    return p && { key, title: p.name, project: p, filter: (t) => t.projectId === id && ACTIVE.includes(t.status) };
  }
  if (kind === 'c') {
    const c = getContext(id);
    return c && { key, title: c.name, context: c, filter: (t) => t.contextIds.includes(id) && ACTIVE.includes(t.status) };
  }
  if (kind === 'espera') return { key, title: 'Em espera', filter: (t) => !!t.waitingFor && ACTIVE.includes(t.status) };
  if (kind === 'agenda') return { key, title: 'Agenda', filter: (t) => !!t.execDate && ACTIVE.includes(t.status) };
  return null;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function dateSort(a, b) {
  // Sem data de execução vão para o fim
  if (a.execDate && !b.execDate) return -1;
  if (!a.execDate && b.execDate) return 1;
  return cmp(a.execDate, b.execDate) || cmp(a.deadline || '9999', b.deadline || '9999') || a.createdAt - b.createdAt;
}

/**
 * Tarefa "noutro local": todos os seus contextos têm localização e não estou
 * na área de nenhum deles. Com um contexto sem localização fica no seu lugar.
 * Só se sabe com a posição atual conhecida.
 */
export function isElsewhere(t) {
  if (!state.here || !ACTIVE.includes(t.status) || !t.contextIds.length) return false;
  return t.contextIds.every((id) => {
    const c = getContext(id);
    return !c || (c.location && !state.here.has(id));
  }) && t.contextIds.some((id) => getContext(id)?.location);
}

export const sortMode = (key) => state.meta.sortModes[key] || 'data';

export function tasksFor(key) {
  const def = listDef(key);
  if (!def) return [];
  const list = state.tasks.filter(def.filter);
  if (def.status === 'concluido') list.sort((a, b) => b.completedAt - a.completedAt);
  else if (def.status === 'lixo') list.sort((a, b) => b.trashedAt - a.trashedAt);
  else list.sort(dateSort);
  if (sortMode(key) === 'manual') {
    const order = state.meta.orders[key] || [];
    const pos = new Map(order.map((id, i) => [id, i]));
    // Tarefas novas (sem posição) ficam no fim, pela ordem de data
    list.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }
  // Tarefas de contextos noutro local vão para o fim, mantendo a ordem entre si
  if (state.here) list.sort((a, b) => isElsewhere(a) - isElsewhere(b));
  return list;
}

/** Recorrência que calha todos os dias (diária sem intervalo, ou semanal nos 7 dias) */
export function isDaily(t) {
  const r = t.recurrence;
  if (!r || (Number(r.interval) || 1) > 1) return false;
  return r.freq === 'diaria' || (r.freq === 'semanal' && r.days?.length === 7);
}

/** Tarefas por fazer com execução nos próximos n dias (a partir de amanhã), sem as que se repetem todos os dias */
export function upcoming(n) {
  const today = todayStr();
  const last = addInterval(today, 'diaria', n);
  return state.tasks
    .filter((t) => ['inbox', 'depois', 'incubado'].includes(t.status) && t.execDate > today && t.execDate <= last && !isDaily(t))
    .sort((a, b) => isElsewhere(a) - isElsewhere(b) || dateSort(a, b));
}

export async function setManualOrder(key, ids) {
  state.meta.orders[key] = ids;
  state.meta.sortModes[key] = 'manual';
  await saveMeta('orders');
  await saveMeta('sortModes');
  emit();
}
export async function setSortMode(key, mode) {
  state.meta.sortModes[key] = mode;
  await saveMeta('sortModes');
  emit();
}

/** Nível de urgência para a cor: overdue (vermelho a piscar), due (vermelho), late (laranja) */
export function urgency(t) {
  if (!ACTIVE.includes(t.status)) return '';
  const today = todayStr();
  if (t.deadline) {
    const d = daysBetween(today, t.deadline);
    if (d < 0) return 'overdue';
    if (d <= 2) return 'due';
  }
  if (t.execDate && daysBetween(today, t.execDate) < 0) return 'late';
  return '';
}

export const hasChecklist = (t) => /data-checked=/.test(t.descHtml || '');
export function hasDescription(t) {
  if (!t.descHtml) return false;
  return hasChecklist(t) || t.descHtml.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
}

// ---------- Cópia de segurança ----------
export async function exportData() {
  const files = [];
  for (const id of await db.keys('files')) {
    try { files.push(await fileWithBlob(id)); }
    catch (e) { if (e.status !== 404) throw new Error('Há anexos que ainda não estão neste dispositivo e não foi possível descarregá-los.'); }
  }
  const filesOut = await Promise.all(files.map(async (f) => ({
    ...f, blob: undefined, dataUrl: await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f.blob); }),
  })));
  return { app: 'gtd', version: 1, exportedAt: new Date().toISOString(), tasks: state.tasks, projects: state.projects, contexts: state.contexts, meta: state.meta, files: filesOut };
}

export async function importData(data) {
  if (data?.app !== 'gtd') throw new Error('Ficheiro inválido');
  for (const s of db.STORES) await db.clear(s);
  for (const t of data.tasks || []) await db.put('tasks', t);
  for (const p of data.projects || []) await db.put('projects', p);
  for (const c of data.contexts || []) await db.put('contexts', c);
  for (const f of data.files || []) {
    const blob = await (await fetch(f.dataUrl)).blob();
    await db.put('files', { id: f.id, name: f.name, type: f.type, size: f.size, blob });
  }
  for (const [k, v] of Object.entries(data.meta || {})) await db.put('meta', v, k);
  await db.put('meta', true, 'seeded');
  await init();
  emit();
}
