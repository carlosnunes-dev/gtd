// Pesquisa e filtros nas listas de tarefas
import * as S from './store.js';
import { icon } from './icons.js';
import { esc, todayStr, addInterval } from './util.js';

/** Estado da pesquisa por lista (só em memória: mantém-se entre redesenhos, não entre sessões) */
const states = new Map();
export function searchState(key) {
  if (!states.has(key)) states.set(key, { open: false, q: '', showFilters: false, f: {} });
  return states.get(key);
}

/** Minúsculas e sem acentos ("Ação" → "acao") */
const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const terms = (q) => fold(q).split(/\s+/).filter(Boolean);

const plain = (h) => {
  if (!h) return '';
  const d = document.createElement('div');
  d.innerHTML = h.replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, ' $&');
  return d.textContent.replace(/\s+/g, ' ').trim();
};
const cache = new WeakMap();
function textOf(t) {
  const c = cache.get(t);
  if (c && c.src === t.descHtml) return c.text;
  const text = plain(t.descHtml);
  cache.set(t, { src: t.descHtml, text });
  return text;
}

/** Texto pesquisável de uma tarefa: título, notas, "em espera de" e nomes dos anexos */
function haystack(t) {
  return fold([t.title, textOf(t), t.waitingFor || '', ...(t.attachments || []).map((a) => a.name || '')].join(' \n '));
}

export function matchesQuery(t, ts) {
  if (!ts.length) return true;
  const h = haystack(t);
  return ts.every((w) => h.includes(w));
}

// ---------------- Filtros ----------------
const EXEC = { '': 'Qualquer', late: 'Atrasada', today: 'Hoje', week: 'Próximos 7 dias', none: 'Sem data', range: 'Intervalo…' };
const DL = { '': 'Qualquer', any: 'Com prazo', overdue: 'Fora do prazo', week: 'Nos próximos 7 dias', none: 'Sem prazo' };

/** Que filtros fazem sentido numa lista */
function filterSpec(def) {
  return {
    project: !def.project,
    context: !def.context,
    status: !def.status,
  };
}

export function activeFilterCount(f) {
  return ['exec', 'dl', 'project', 'context', 'status', 'waiting', 'att', 'chk', 'rec'].filter((k) => f[k]).length;
}

export function matchesFilters(t, f) {
  const today = todayStr();
  const week = addInterval(today, 'diaria', 6);
  const ex = (t.execDate || '').slice(0, 10), dl = (t.deadline || '').slice(0, 10);
  if (f.exec) {
    if (f.exec === 'none') { if (ex) return false; }
    else if (!ex) return false;
    else if (f.exec === 'late' && !(ex < today)) return false;
    else if (f.exec === 'today' && ex !== today) return false;
    else if (f.exec === 'week' && !(ex >= today && ex <= week)) return false;
    else if (f.exec === 'range' && ((f.from && ex < f.from) || (f.to && ex > f.to))) return false;
  }
  if (f.dl) {
    if (f.dl === 'none') { if (dl) return false; }
    else if (!dl) return false;
    else if (f.dl === 'overdue' && !(dl < today)) return false;
    else if (f.dl === 'week' && !(dl >= today && dl <= week)) return false;
  }
  if (f.project) { if (f.project === 'none' ? t.projectId : t.projectId !== f.project) return false; }
  if (f.context) { if (f.context === 'none' ? t.contextIds.length : !t.contextIds.includes(f.context)) return false; }
  if (f.status && S.effStatus(t) !== f.status) return false;
  if (f.waiting && !t.waitingFor) return false;
  if (f.att && !t.attachments?.length) return false;
  if (f.chk && !S.hasChecklist(t)) return false;
  if (f.rec && !t.recurrence) return false;
  return true;
}

// ---------------- Realce ----------------
/** Escapa o texto e envolve em <mark> as ocorrências dos termos (sem distinguir acentos nem maiúsculas) */
export function highlight(text, ts) {
  text = String(text ?? '');
  if (!ts.length) return esc(text);
  const chars = [...text];
  const map = [];
  let folded = '';
  chars.forEach((c, i) => { const f = fold(c); folded += f; for (let k = 0; k < f.length; k++) map.push(i); });
  const on = new Array(chars.length).fill(false);
  for (const w of ts) {
    let from = 0, idx;
    while ((idx = folded.indexOf(w, from)) !== -1) {
      for (let k = map[idx]; k <= map[idx + w.length - 1]; k++) on[k] = true;
      from = idx + w.length;
    }
  }
  let out = '', open = false;
  chars.forEach((c, i) => {
    if (on[i] && !open) { out += '<mark>'; open = true; }
    if (!on[i] && open) { out += '</mark>'; open = false; }
    out += esc(c);
  });
  return out + (open ? '</mark>' : '');
}

/** Excerto das notas à volta da primeira ocorrência (quando o título não tem o termo) */
export function snippet(t, ts) {
  if (!ts.length) return '';
  const title = fold(t.title);
  const text = textOf(t);
  if (!text) return '';
  const f = fold(text);
  const hits = ts.filter((w) => !title.includes(w)).map((w) => f.indexOf(w)).filter((i) => i >= 0);
  if (!hits.length) return '';
  const at = Math.min(...hits);
  const start = Math.max(0, at - 40);
  const end = Math.min(text.length, at + 100);
  return (start ? '…' : '') + highlight(text.slice(start, end), ts) + (end < text.length ? '…' : '');
}

// ---------------- Interface ----------------
export function searchBarHtml(st, def) {
  const n = activeFilterCount(st.f);
  return `
    <div class="search-bar">
      <label class="search-input">${icon('search', 'xs')}<input type="search" name="search" value="${esc(st.q)}" placeholder="Pesquisar…" title="Pesquisa nos títulos e nas notas" aria-label="Pesquisar tarefas" enterkeyhint="search" autocomplete="off"></label>
      <button type="button" class="btn small ${st.showFilters || n ? 'on' : ''}" data-filters aria-expanded="${st.showFilters}">${icon('filter', 'xs')} Filtros${n ? ` <span class="fcount">${n}</span>` : ''}</button>
      <button type="button" class="icon-btn" data-search-close aria-label="Fechar pesquisa" title="Fechar pesquisa">${icon('close')}</button>
    </div>
    ${st.showFilters ? filtersHtml(st.f, def) : ''}`;
}

function select(name, label, opts, val) {
  return `<label class="field small"><span>${label}</span><select name="${name}">${Object.entries(opts)
    .map(([v, l]) => `<option value="${esc(v)}" ${v === (val || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
}

function filtersHtml(f, def) {
  const spec = filterSpec(def);
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt');
  const projects = { '': 'Qualquer', none: 'Sem projeto' };
  S.state.projects.slice().sort((a, b) => !!a.archived - !!b.archived || byName(a, b)).forEach((p) => (projects[p.id] = p.archived ? `${p.name} (arquivado)` : p.name));
  const contexts = { '': 'Qualquer', none: 'Sem contexto' };
  S.state.contexts.slice().sort(byName).forEach((c) => (contexts[c.id] = c.name));
  const statuses = { '': 'Qualquer' };
  S.ACTIVE.forEach((s) => (statuses[s] = S.STATUS[s]));
  const chk = (name, label) => `<label class="chip-check"><input type="checkbox" name="${name}" ${f[name] ? 'checked' : ''}><span>${label}</span></label>`;
  return `
    <form class="filters" autocomplete="off" onsubmit="return false">
      <div class="filters-grid">
        ${select('exec', `${icon('calendar', 'xs')} Data de execução`, EXEC, f.exec)}
        ${select('dl', `${icon('flag', 'xs')} Prazo`, DL, f.dl)}
        ${spec.project ? select('project', `${icon('folder', 'xs')} Projeto`, projects, f.project) : ''}
        ${spec.context ? select('context', `${icon('at', 'xs')} Contexto`, contexts, f.context) : ''}
        ${spec.status ? select('status', 'Estado', statuses, f.status) : ''}
      </div>
      ${f.exec === 'range' ? `<div class="filters-grid">
        <label class="field small"><span>De</span><input type="date" name="from" value="${esc(f.from || '')}"></label>
        <label class="field small"><span>Até</span><input type="date" name="to" value="${esc(f.to || '')}"></label></div>` : ''}
      <div class="chips">
        ${chk('waiting', `${icon('user', 'xs')} Em espera`)}
        ${chk('att', `${icon('clip', 'xs')} Com anexos`)}
        ${chk('chk', `${icon('checkbox', 'xs')} Com lista de verificação`)}
        ${chk('rec', `${icon('repeat', 'xs')} Recorrentes`)}
        ${activeFilterCount(f) ? `<button type="button" class="btn small ghost" data-clear-filters>Limpar filtros</button>` : ''}
      </div>
    </form>`;
}

/** Lê o formulário de filtros para o estado */
export function readFilters(form, st) {
  const f = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') { if (el.checked) f[el.name] = true; }
    else if (el.value) f[el.name] = el.value;
  }
  if (f.exec !== 'range') { delete f.from; delete f.to; }
  st.f = f;
}
