// Ecrãs da aplicação
import * as S from './store.js';
import { icon } from './icons.js';
import { esc, fmtDate, html, toast, todayStr } from './util.js';
import { sanitize, handleChecklistClick } from './richtext.js';
import { renderAttachments } from './attachments.js';
import { openEditor } from './editor.js';
import { openProcess } from './process.js';
import { openSheet, confirmSheet } from './ui.js';
import * as notify from './notify.js';
import * as geo from './geo.js';
import * as Q from './search.js';
import { renderAccount } from './auth.js';
import { reviewDue, reviewLabel } from './review.js';
import { enableSwipe } from './swipe.js';

const count = (status) => S.state.tasks.filter((t) => S.effStatus(t) === status).length;
const activeIn = (pred) => S.state.tasks.filter((t) => S.ACTIVE.includes(t.status) && pred(t)).length;

// ---------------- Início ----------------
/** Secções visíveis (só as que têm tarefas) */
export function sections() {
  const main = [
    { href: '#/lista/inbox', icon: 'inbox', label: 'Inbox', n: count('inbox'), cls: 'inbox' },
    { href: '#/lista/agora', icon: 'bolt', label: 'Agora', n: count('agora'), cls: 'agora' },
    { href: '#/lista/depois', icon: 'clock', label: 'Depois', n: count('depois'), cls: 'depois' },
  ].filter((s) => s.n > 0);
  const projects = S.activeProjects()
    .map((p) => ({ href: `#/projeto/${p.id}`, icon: 'folder', label: p.name, n: activeIn((t) => t.projectId === p.id) }))
    .filter((p) => p.n > 0)
    .sort((a, b) => a.label.localeCompare(b.label, 'pt'));
  const ctxActive = S.state.contexts.filter((c) => activeIn((t) => t.contextIds.includes(c.id)) > 0).length;
  const others = [
    { href: '#/contextos', icon: 'at', label: 'Contextos', n: ctxActive, always: true },
    { href: '#/revisao', icon: 'repeat', label: 'Revisão semanal', n: reviewLabel().toLowerCase(), always: true, cls: reviewDue() ? 'due' : '' },
    { href: '#/espera', icon: 'user', label: 'Em espera', n: activeIn((t) => !!t.waitingFor) },
    { href: '#/agenda', icon: 'calendar', label: 'Agenda', n: activeIn((t) => !!t.execDate) },
    { href: '#/lista/incubado', icon: 'cloud', label: 'Incubado', n: count('incubado') },
    { href: '#/lista/concluido', icon: 'checkCircle', label: 'Concluídas', n: count('concluido') },
    { href: '#/arquivo', icon: 'archive', label: 'Arquivo', n: count('arquivado') + S.state.projects.filter((p) => p.archived).length },
    { href: '#/lista/lixo', icon: 'trash', label: 'Lixo', n: count('lixo') },
  ].filter((s) => s.n > 0 || s.always);
  return { main, projects, others };
}

function urgentCount(status) {
  return S.state.tasks.filter((t) => S.effStatus(t) === status && ['overdue', 'due'].includes(S.urgency(t))).length;
}

export function renderHome(container, current = '') {
  const { main, projects, others } = sections();
  const row = (s) => `<a class="nav-row ${s.cls || ''} ${current === s.href ? 'active' : ''}" href="${s.href}">${icon(s.icon)}<span class="lbl">${esc(s.label)}</span><span class="n">${s.n || ''}</span></a>`;
  const empty = !main.length && !projects.length && !others.some((s) => typeof s.n === 'number' && s.n > 0);
  container.innerHTML = `
    <form class="capture" autocomplete="off">
      <input name="q" placeholder="O que tens em mente? (vai para a Inbox)" aria-label="Capturar para a Inbox" maxlength="300">
      <button class="icon-btn primary" aria-label="Adicionar à Inbox">${icon('plus')}</button>
    </form>
    ${reviewDue() && !current ? `<a class="review-banner" href="#/revisao">${icon('repeat')}<span><b>Revisão semanal</b><br><small>${esc(reviewLabel())}. Põe o sistema em dia em poucos passos.</small></span>${icon('chevron')}</a>` : ''}
    ${empty ? `<div class="empty big">${icon('checkCircle')}<h2>Mente limpa</h2><p>Não há tarefas. Captura tudo o que te passa pela cabeça na caixa acima ou no botão +.</p></div>` : ''}
    ${main.length ? `<nav class="cards">${main.map((s) => `<a class="card ${s.cls} ${current === s.href ? 'active' : ''}" href="${s.href}">${icon(s.icon)}<span class="lbl">${s.label}</span><span class="n">${s.n}</span>${urgentCount(s.cls) ? `<span class="badge-urgent" title="Tarefas com prazo próximo ou ultrapassado">${urgentCount(s.cls)}</span>` : ''}</a>`).join('')}</nav>` : ''}
    ${projects.length ? `<section class="group"><h2><a href="#/projetos">Projetos</a></h2>${projects.map(row).join('')}</section>` : ''}
    ${others.length ? `<section class="group"><h2>Outras</h2>${others.map(row).join('')}</section>` : ''}`;
  container.querySelector('.capture').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = e.target.elements.q;
    const title = inp.value.trim();
    if (!title) return;
    await S.saveTask(S.newTask({ title }));
    inp.value = '';
    toast('Adicionada à Inbox');
  });
}

// ---------------- Linha de tarefa ----------------
function taskRow(t, listKey, ts = []) {
  const u = S.urgency(t);
  const desc = S.hasDescription(t), chk = S.hasChecklist(t);
  const meta = [];
  if (t.execDate) meta.push(`<span class="m exec" title="Dia de execução">${icon('calendar', 'xs')}${fmtDate(t.execDate)}</span>`);
  if (t.deadline) meta.push(`<span class="m dl" title="Prazo">${icon('flag', 'xs')}${fmtDate(t.deadline)}</span>`);
  if (t.notifyAt) meta.push(`<span class="m" title="Notificação">${icon('bell', 'xs')}${fmtDate(t.notifyAt)}</span>`);
  if (t.status === 'lixo') { const n = S.trashDaysLeft(t); meta.push(`<span class="m" title="Apagada de vez automaticamente">${icon('trash', 'xs')}${n > 1 ? `apagada de vez em ${n} dias` : 'apagada de vez em breve'}</span>`); }
  if (t.waitingFor) meta.push(`<span class="m" title="Em espera de">${icon('user', 'xs')}${esc(t.waitingFor)}</span>`);
  if (t.projectId && !listKey.startsWith('p:')) { const p = S.getProject(t.projectId); if (p) meta.push(`<a class="m proj" href="#/projeto/${p.id}">${icon('folder', 'xs')}${esc(p.name)}</a>`); }
  for (const id of t.contextIds) { const c = S.getContext(id); if (c) meta.push(`<a class="m ctx" href="#/contexto/${c.id}">${esc(c.name)}</a>`); }
  if ((!listKey.startsWith('s:') && t.status !== 'inbox') || (listKey === 's:agora' && t.status !== 'agora')) meta.push(`<span class="m st">${S.STATUS[t.status]}</span>`);
  const inds = [
    desc ? `<span title="Tem descrição">${icon('sheet', 'xs')}</span>` : '',
    chk ? `<span title="Tem lista de verificação">${icon('checkbox', 'xs')}</span>` : '',
    t.attachments?.length ? `<span title="Tem anexos">${icon('clip', 'xs')}</span>` : '',
    t.recurrence ? `<span title="Recorrente">${icon('repeat', 'xs')}</span>` : '',
    t.notifyOnLocation ? `<span title="Lembrete por localização">${icon('pin', 'xs')}</span>` : '',
  ].join('');
  const done = t.status === 'concluido', trash = t.status === 'lixo', archived = t.status === 'arquivado';
  const urgLabel = { overdue: 'Fora do prazo', due: 'Prazo a terminar', late: 'Data de execução passada' }[u];
  const expandable = desc || t.attachments?.length;
  const inbox = t.status === 'inbox';
  const far = S.isElsewhere(t);
  return `
  <li class="task ${u ? 'urg-' + u : ''} ${done ? 'done' : ''} ${far ? 'far' : ''}" data-id="${t.id}">
    ${trash ? `<span class="chk-space"></span>` : `<button class="chk ${done ? 'on' : ''}" data-a="toggle" aria-label="${done ? 'Marcar como por fazer' : 'Marcar como concluída'}">${icon('check')}</button>`}
    <div class="tbody ${expandable || inbox ? 'expandable' : ''}" ${inbox ? 'data-a="edit" role="button" tabindex="0"' : expandable ? 'data-a="expand" role="button" tabindex="0" aria-expanded="false"' : ''}>
      <div class="ttl"><span class="title">${Q.highlight(t.title, ts)}</span><span class="inds">${inds}</span>${urgLabel ? `<span class="sr-only">(${urgLabel})</span>` : ''}${far ? '<span class="sr-only">(noutro local)</span>' : ''}</div>
      ${ts.length && Q.snippet(t, ts) ? `<div class="snip">${Q.snippet(t, ts)}</div>` : ''}
      ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
      <div class="details" hidden></div>
    </div>
    <div class="tactions">
      ${t.status === 'inbox' ? `<button class="icon-btn accent" data-a="process" title="Processar" aria-label="Processar">${icon('process')}</button>` : ''}
      ${S.canPostpone(t) ? `<button class="icon-btn" data-a="postpone" title="Adiar" aria-label="Adiar">${icon('snooze')}</button>` : ''}
      ${archived ? `<button class="icon-btn" data-a="unarchive" title="Tirar do arquivo" aria-label="Tirar do arquivo">${icon('restore')}</button>` : trash ? '' : `<button class="icon-btn" data-a="archive" title="Arquivar" aria-label="Arquivar">${icon('archive')}</button>`}
      ${trash ? `<button class="icon-btn" data-a="restore" title="Restaurar" aria-label="Restaurar">${icon('restore')}</button>` : `<button class="icon-btn" data-a="edit" title="Editar" aria-label="Editar">${icon('pencil')}</button>`}
      <button class="icon-btn" data-a="delete" title="${trash ? 'Apagar de vez' : 'Apagar'}" aria-label="${trash ? 'Apagar de vez' : 'Apagar'}">${icon('trash')}</button>
      <span class="grip" data-grip title="Arrastar para ordenar" aria-hidden="true">${icon('grip')}</span>
    </div>
  </li>`;
}

async function completeTask(t) {
  await S.complete(t);
  toast(t.recurrence ? 'Concluída — próxima ocorrência agendada' : 'Concluída', t.recurrence ? null : { label: 'Desfazer', run: () => S.restore(t) });
}

/** Folha com as opções de adiamento rápido (o prazo não muda) */
export function openPostpone(t) {
  const opts = [[1, '1 dia'], [2, '2 dias'], [3, '3 dias'], [7, '1 semana']];
  const c = document.createElement('div');
  c.innerHTML = `<p class="hint">Adiar o dia de execução${t.deadline ? ' (o prazo mantém-se)' : ''}.</p>
    <div class="postpone-opts">${opts.map(([n, l]) => `<button type="button" class="btn" data-days="${n}">${l}<small>${fmtDate(S.postponeTarget(t, n))}</small></button>`).join('')}</div>`;
  const s = openSheet({ title: 'Adiar', content: c });
  c.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-days]');
    if (!b) return;
    s.close();
    const undo = await S.postpone(t, Number(b.dataset.days));
    toast(`Adiada para ${fmtDate(t.execDate)}`, { label: 'Desfazer', run: undo });
  });
}

function fillDetails(li, t) {
  const d = li.querySelector('.details');
  d.innerHTML = `${S.hasDescription(t) ? `<div class="richtext">${sanitize(t.descHtml)}</div>` : ''}<div class="att-list"></div>`;
  renderAttachments(d.querySelector('.att-list'), t.attachments);
  d.querySelector('.richtext')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (e.target.closest('a')) return;
    if (handleChecklistClick(e)) {
      t.descHtml = sanitize(d.querySelector('.richtext').innerHTML);
      await S.saveTask(t, false);
    }
  });
}

/** Há tarefas ativas com contextos com localização, mas a localização está desligada neste dispositivo */
function geoHint(tasks) {
  if (S.state.meta.settings.geo || !geo.supported()) return false;
  return tasks.some((t) => S.ACTIVE.includes(t.status) && t.contextIds.some((id) => S.getContext(id)?.location));
}

// ---------------- Lista ----------------
/** Nº de dias da opção "próximos dias" no Agora e se está aberta (só em memória) */
const UPCOMING_DAYS = 3;
let upcomingOpen = false;

function upcomingHtml() {
  const list = S.upcoming(UPCOMING_DAYS);
  return `<button type="button" class="btn upcoming-toggle" data-upcoming aria-expanded="${upcomingOpen}">${icon('calendar', 'xs')} ${upcomingOpen ? 'Esconder' : 'Ver'} próximos ${UPCOMING_DAYS} dias <span class="n">${list.length}</span></button>
    ${!upcomingOpen ? '' : list.length ? `<ul class="tasks upcoming">${list.map((t) => taskRow(t, 's:depois')).join('')}</ul>`
      : `<p class="hint res-empty">Sem tarefas para os próximos ${UPCOMING_DAYS} dias.</p>`}`;
}

export function renderList(container, key, opts = {}) {
  const def = S.listDef(key);
  if (!def) { container.innerHTML = `<div class="empty">${icon('x')}<p>Lista não encontrada.</p></div>`; return; }
  const tasks = S.tasksFor(key);
  const mode = S.sortMode(key);
  const defaults = {};
  if (def.status && !['concluido', 'lixo'].includes(def.status)) defaults.status = def.status;
  if (def.project) { defaults.projectId = def.project.id; defaults.status = 'agora'; }
  if (def.context) { defaults.contextIds = [def.context.id]; defaults.status = 'agora'; }
  const canAdd = !['concluido', 'lixo', 'arquivado'].includes(def.status);
  const dateLabel = def.status === 'concluido' ? 'Data de conclusão' : def.status === 'lixo' ? 'Data de eliminação' : 'Data de execução';

  const st = Q.searchState(key);

  container.innerHTML = `
    <div class="list-head">
      ${opts.showTitle ? `<h1 class="list-title">${esc(def.title)}</h1>` : ''}
      <div class="list-tools">
        <div class="seg" role="group" aria-label="Ordenação">
          <button class="${mode === 'data' ? 'on' : ''}" data-sort="data" aria-pressed="${mode === 'data'}">${icon('calendar', 'xs')} ${dateLabel}</button>
          <button class="${mode === 'manual' ? 'on' : ''}" data-sort="manual" aria-pressed="${mode === 'manual'}">${icon('grip', 'xs')} Manual</button>
        </div>
        ${def.project ? `<button class="btn small ghost" data-proj-edit>${icon('pencil', 'xs')} Projeto</button>` : ''}
        ${def.context ? `<button class="btn small ghost" data-ctx-edit>${icon('pencil', 'xs')} Contexto</button>` : ''}
        ${def.status === 'lixo' && tasks.length ? `<button class="btn small danger" data-empty-trash>${icon('trash', 'xs')} Esvaziar lixo</button>` : ''}
      </div>
      <button class="icon-btn search-toggle ${st.open ? 'on' : ''}" data-search-toggle aria-label="Pesquisar e filtrar" title="Pesquisar e filtrar" aria-expanded="${st.open}">${icon('search')}</button>
    </div>
    <div class="search-area" ${st.open ? '' : 'hidden'}></div>
    ${canAdd ? `<form class="capture small" autocomplete="off"><input name="q" placeholder="Adicionar a ${esc(def.title)}…" maxlength="300" aria-label="Adicionar tarefa a ${esc(def.title)}"><button class="icon-btn" aria-label="Adicionar">${icon('plus')}</button></form>` : ''}
    ${geoHint(tasks) ? `<p class="geo-hint">${icon('pin', 'xs')} <span>A localização está desligada neste dispositivo, por isso as tarefas de contextos noutro sítio não vão para o fim.</span> <button type="button" class="link-btn" data-geo-on>Ligar</button></p>` : ''}
    ${def.status === 'lixo' && tasks.length ? `<p class="hint">As tarefas são apagadas de vez ${S.TRASH_DAYS} dias depois de virem para o Lixo. Até lá podes restaurá-las.</p>` : ''}
    <div class="results"></div>`;
  container.querySelector('[data-geo-on]')?.addEventListener('click', async () => {
    try {
      await geo.getCurrentPosition();
      S.state.meta.settings.geo = true;
      await S.saveMeta('settings');
      geo.start();
      toast('Localização ligada');
    } catch (err) { toast(err.message); }
  });

  const area = container.querySelector('.search-area');
  const results = container.querySelector('.results');
  const searching = () => st.open && (Q.terms(st.q).length || Q.activeFilterCount(st.f));

  // Desenha só os resultados (não a barra), para não perder o foco ao escrever
  const drawResults = () => {
    const ts = st.open ? Q.terms(st.q) : [];
    const f = st.open ? st.f : {};
    if (!searching()) {
      results.innerHTML = tasks.length ? `<ul class="tasks ${mode === 'manual' ? 'manual' : ''}">${tasks.map((t) => taskRow(t, key)).join('')}</ul>`
        : `<div class="empty">${icon(def.status === 'arquivado' ? 'archive' : 'checkCircle')}<p>${def.status === 'inbox' ? 'Inbox vazia. Tudo processado!' : def.status === 'arquivado' ? 'Não há tarefas arquivadas.' : 'Sem tarefas nesta lista.'}</p></div>`;
      if (key === 's:agora') results.insertAdjacentHTML('beforeend', upcomingHtml());
      const ul = results.querySelector('ul.tasks:not(.upcoming)');
      if (ul) enableDrag(ul, key);
      return;
    }
    const here = tasks.filter((t) => Q.matchesQuery(t, ts) && Q.matchesFilters(t, f));
    let out = `<h2 class="res-head">${ts.length ? `Em ${esc(def.title)}` : 'Resultado'} <span class="n">${here.length}${ts.length ? '' : ` de ${tasks.length}`}</span></h2>`;
    out += here.length ? `<ul class="tasks searching">${here.map((t) => taskRow(t, key, ts)).join('')}</ul>`
      : `<p class="hint res-empty">Nenhuma tarefa ${ts.length ? 'encontrada nesta lista' : 'corresponde aos filtros'}.</p>`;
    if (ts.length) {
      // Restantes tarefas (todas as outras listas), ativas primeiro
      const inList = new Set(tasks.map((t) => t.id));
      const order = Object.keys(S.STATUS);
      const others = S.state.tasks.filter((t) => !inList.has(t.id) && Q.matchesQuery(t, ts) && Q.matchesFilters(t, f))
        .sort((a, b) => order.indexOf(S.effStatus(a)) - order.indexOf(S.effStatus(b)) || (a.execDate || '9999').localeCompare(b.execDate || '9999') || a.createdAt - b.createdAt);
      out += `<h2 class="res-head">Noutras listas <span class="n">${others.length}</span></h2>`;
      out += others.length ? `<ul class="tasks searching">${others.map((t) => taskRow(t, '', ts)).join('')}</ul>`
        : `<p class="hint res-empty">Nenhuma tarefa encontrada noutras listas.</p>`;
    }
    results.innerHTML = out;
  };

  const drawSearch = (focus) => {
    area.hidden = !st.open;
    area.innerHTML = st.open ? Q.searchBarHtml(st, def) : '';
    const tg = container.querySelector('[data-search-toggle]');
    tg.classList.toggle('on', st.open);
    tg.setAttribute('aria-expanded', String(st.open));
    if (!st.open) return;
    const inp = area.querySelector('input[name=search]');
    inp.addEventListener('input', () => { st.q = inp.value; drawResults(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); if (inp.value) { inp.value = ''; st.q = ''; drawResults(); } else close(); } });
    area.querySelector('[data-search-close]').onclick = close;
    area.querySelector('[data-filters]').onclick = () => { st.showFilters = !st.showFilters; drawSearch(); };
    const form = area.querySelector('form.filters');
    if (form) {
      form.addEventListener('change', (e) => {
        Q.readFilters(form, st);
        // o seletor de intervalo e o botão "Limpar" dependem dos valores: redesenha a barra
        if (e.target.name === 'exec' || !!form.querySelector('[data-clear-filters]') !== !!Q.activeFilterCount(st.f)) drawSearch();
        else updCount();
        drawResults();
      });
      form.querySelector('[data-clear-filters]')?.addEventListener('click', () => { st.f = {}; drawSearch(); drawResults(); });
    }
    if (focus) inp.focus();
  };
  const updCount = () => {
    const n = Q.activeFilterCount(st.f);
    const b = area.querySelector('[data-filters]');
    b.querySelector('.fcount')?.remove();
    if (n) b.insertAdjacentHTML('beforeend', ` <span class="fcount">${n}</span>`);
  };
  const close = () => { Object.assign(st, { open: false, showFilters: false, q: '', f: {} }); drawSearch(); drawResults(); container.querySelector('[data-search-toggle]').focus(); };
  container.querySelector('[data-search-toggle]').onclick = () => {
    if (st.open) return close();
    st.open = true;
    drawSearch(true);
    drawResults();
  };
  drawSearch(false);
  drawResults();

  container.querySelector('.capture')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = e.target.elements.q.value.trim();
    if (!title) return;
    const over = { ...structuredClone(defaults), title };
    if (over.status === 'agora') over.execDate = todayStr();
    await S.saveTask(S.newTask(over));
  });
  container.querySelectorAll('[data-sort]').forEach((b) => (b.onclick = () => {
    if (b.dataset.sort === 'manual' && !S.state.meta.orders[key]) S.setManualOrder(key, tasks.map((t) => t.id));
    else S.setSortMode(key, b.dataset.sort);
  }));
  container.querySelector('[data-proj-edit]')?.addEventListener('click', () => editProject(def.project));
  container.querySelector('[data-ctx-edit]')?.addEventListener('click', () => editContext(def.context));
  container.querySelector('[data-empty-trash]')?.addEventListener('click', async () => {
    if (await confirmSheet(`Apagar de vez ${tasks.length} tarefa(s)?`, 'Esvaziar')) S.emptyTrash();
  });

  results.addEventListener('click', async (e) => {
    if (e.target.closest('[data-upcoming]')) {
      upcomingOpen = !upcomingOpen;
      drawResults();
      results.querySelector('[data-upcoming]').focus({ preventScroll: true });
      return;
    }
    const el = e.target.closest('[data-a]');
    if (!el || e.target.closest('a.m')) return;
    const li = el.closest('li.task');
    if (!li) return;
    const t = S.getTask(li.dataset.id);
    const a = el.dataset.a;
    if (a === 'toggle') {
      if (t.status === 'concluido') { await S.restore(t); return; }
      li.classList.add('completing');
      await new Promise((r) => setTimeout(r, 250));
      await completeTask(t);
    } else if (a === 'edit') openEditor(t);
    else if (a === 'process') openProcess(t);
    else if (a === 'postpone') openPostpone(t);
    else if (a === 'restore') { await S.restore(t); toast('Tarefa restaurada'); }
    else if (a === 'archive') {
      await S.archiveTask(t);
      toast('Arquivada', { label: 'Desfazer', run: () => S.restore(t) });
    } else if (a === 'unarchive') { await S.restore(t); toast(`Tirada do arquivo (${S.STATUS[t.status]})`); }
    else if (a === 'delete') {
      if (t.status === 'lixo') {
        if (await confirmSheet('Apagar esta tarefa de vez?', 'Apagar')) S.deleteForever(t);
      } else {
        await S.setStatus(t, 'lixo');
        toast('Movida para o lixo', { label: 'Desfazer', run: () => S.restore(t) });
      }
    } else if (a === 'expand') {
      const d = li.querySelector('.details');
      if (d.hidden) fillDetails(li, t);
      d.hidden = !d.hidden;
      el.setAttribute('aria-expanded', String(!d.hidden));
    }
  });
  // Deslizar no telemóvel: direita conclui, esquerda adia (nos estados que têm o botão Adiar)
  enableSwipe(results, (li) => {
    const t = S.getTask(li.dataset.id);
    return {
      right: t && S.DATE_DRIVEN.includes(t.status) ? () => completeTask(t) : null,
      left: t && S.canPostpone(t) ? () => openPostpone(t) : null,
    };
  });
  results.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tbody[data-a]')) { e.preventDefault(); e.target.click(); }
  });
}

/** Ordenação manual por arrastar (rato e toque), a partir da pega */
function enableDrag(ul, key) {
  ul.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-grip]');
    if (!grip || e.button > 0) return;
    e.preventDefault();
    const li = grip.closest('li.task');
    li.classList.add('dragging');
    ul.classList.add('is-dragging');
    let lastY = e.clientY;
    const move = (ev) => {
      lastY = ev.clientY;
      const siblings = [...ul.children].filter((x) => x !== li);
      const after = siblings.find((s) => { const r = s.getBoundingClientRect(); return lastY < r.top + r.height / 2; });
      if (after) { if (li.nextElementSibling !== after) ul.insertBefore(li, after); }
      else if (ul.lastElementChild !== li) ul.appendChild(li);
      // desloca a página perto das margens
      if (ev.clientY < 70) window.scrollBy(0, -12); else if (ev.clientY > innerHeight - 70) window.scrollBy(0, 12);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      li.classList.remove('dragging');
      ul.classList.remove('is-dragging');
      const ids = [...ul.children].map((x) => x.dataset.id);
      const before = S.tasksFor(key).map((t) => t.id);
      if (ids.join() !== before.join() || S.sortMode(key) !== 'manual') S.setManualOrder(key, ids);
    };
    // Ouvintes na janela: mover o elemento no DOM faria perder a captura do ponteiro
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

// ---------------- Projetos ----------------
export function renderProjects(container) {
  const list = S.activeProjects().sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  container.innerHTML = `
    <form class="capture small" autocomplete="off"><input name="q" placeholder="Novo projeto…" maxlength="120" aria-label="Novo projeto"><button class="icon-btn" aria-label="Criar projeto">${icon('plus')}</button></form>
    ${list.length ? `<div class="group">${list.map((p) => {
      const n = activeIn((t) => t.projectId === p.id);
      return `<div class="nav-row">${icon('folder')}<a class="lbl" href="#/projeto/${p.id}">${esc(p.name)}</a>${n ? '' : '<small class="hint">sem ações ativas</small>'}<span class="n">${n}</span><button class="icon-btn" data-archive="${p.id}" title="Arquivar projeto" aria-label="Arquivar projeto ${esc(p.name)}">${icon('archive')}</button><button class="icon-btn" data-edit="${p.id}" aria-label="Editar projeto ${esc(p.name)}">${icon('pencil')}</button></div>`;
    }).join('')}</div>` : `<div class="empty">${icon('folder')}<p>Ainda não há projetos. Um projeto é qualquer resultado que exige mais do que uma ação.</p></div>`}`;
  container.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = e.target.elements.q.value.trim();
    if (!v) return;
    await S.createProject(v);
    S.emit();
  });
  container.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editProject(S.getProject(b.dataset.edit))));
  container.querySelectorAll('[data-archive]').forEach((b) => (b.onclick = () => archiveProject(S.getProject(b.dataset.archive))));
}

async function archiveProject(p) {
  await S.archiveProject(p);
  if (location.hash.includes(p.id)) location.hash = '#/projetos';
  toast('Projeto arquivado', { label: 'Desfazer', run: () => S.unarchiveProject(p) });
}

function editProject(p) {
  const f = html(`<form class="task-form"><label class="field"><span>Nome</span><input name="name" required maxlength="120" value="${esc(p.name)}"></label>
    <div class="form-actions"><button type="button" class="btn ghost danger-text" data-del>${icon('trash')} Apagar projeto</button>
    <button type="button" class="btn ghost" data-arch>${icon(p.archived ? 'restore' : 'archive')} ${p.archived ? 'Tirar do arquivo' : 'Arquivar'}</button><span class="spacer"></span><button class="btn primary">Guardar</button></div></form>`);
  const s = openSheet({ title: 'Projeto', content: f });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.elements.name.value.trim();
    if (!name) return;
    p.name = name;
    await S.saveProject(p);
    s.close();
  });
  f.querySelector('[data-arch]').onclick = async () => {
    s.close();
    if (p.archived) { await S.unarchiveProject(p); toast('Projeto tirado do arquivo'); } else await archiveProject(p);
  };
  f.querySelector('[data-del]').onclick = async () => {
    s.close();
    if (await confirmSheet(`Apagar o projeto "${p.name}"? As tarefas mantêm-se, mas deixam de estar associadas.`, 'Apagar')) {
      await S.deleteProject(p);
      if (location.hash.includes(p.id)) location.hash = '#/projetos';
    }
  };
}

// ---------------- Arquivo ----------------
export function renderArchive(container) {
  const projs = S.state.projects.filter((p) => p.archived).sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  container.innerHTML = `
    ${projs.length ? `<section class="group"><h2>Projetos arquivados</h2>${projs.map((p) => {
      const n = S.state.tasks.filter((t) => t.projectId === p.id && t.status === 'arquivado').length;
      return `<div class="nav-row">${icon('folder')}<span class="lbl">${esc(p.name)}</span>${n ? `<small class="hint">${n} tarefa${n > 1 ? 's' : ''}</small>` : ''}<button class="icon-btn" data-unarch="${p.id}" title="Tirar do arquivo" aria-label="Tirar do arquivo o projeto ${esc(p.name)}">${icon('restore')}</button><button class="icon-btn" data-edit="${p.id}" aria-label="Editar projeto ${esc(p.name)}">${icon('pencil')}</button></div>`;
    }).join('')}</section>` : ''}
    <section class="group"><h2>Tarefas arquivadas</h2><div class="arch-tasks"></div></section>`;
  renderList(container.querySelector('.arch-tasks'), 's:arquivado');
  container.querySelectorAll('[data-unarch]').forEach((b) => (b.onclick = async () => {
    await S.unarchiveProject(S.getProject(b.dataset.unarch));
    toast('Projeto tirado do arquivo');
  }));
  container.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editProject(S.getProject(b.dataset.edit))));
}

// ---------------- Contextos ----------------
export function renderContexts(container) {
  const list = S.state.contexts.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  container.innerHTML = `
    <form class="capture small" autocomplete="off"><input name="q" placeholder="Novo contexto (ex.: @telefone)…" maxlength="60" aria-label="Novo contexto"><button class="icon-btn" aria-label="Criar contexto">${icon('plus')}</button></form>
    <div class="group">${list.map((c) => {
      const n = activeIn((t) => t.contextIds.includes(c.id));
      return `<div class="nav-row">${icon('at')}<a class="lbl" href="#/contexto/${c.id}">${esc(c.name)}</a>${c.location ? `<span class="loc" title="Tem localização">${icon('pin', 'xs')} ${c.location.radius} m</span>` : ''}<span class="n">${n}</span><button class="icon-btn" data-edit="${c.id}" aria-label="Editar contexto ${esc(c.name)}">${icon('pencil')}</button></div>`;
    }).join('')}</div>`;
  container.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = e.target.elements.q.value.trim();
    if (!v) return;
    await S.createContext(v);
    S.emit();
  });
  container.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editContext(S.getContext(b.dataset.edit))));
}

export function editContext(c) {
  const loc = c.location || {};
  const isAll = c === S.allContext(); // @todos é o predefinido: não se renomeia nem se apaga
  const f = html(`<form class="task-form" novalidate>
    <label class="field"><span>Nome</span><input name="name" required maxlength="60" value="${esc(c.name)}" ${isAll ? 'readonly' : ''}></label>
    ${isAll ? '<p class="hint">É o contexto predefinido das tarefas novas, por isso não pode ser renomeado nem apagado.</p>' : ''}
    <fieldset class="field"><legend>${icon('pin')} Localização</legend>
      <p class="hint">Quando estiveres a menos de <i>raio</i> metros deste ponto (com a app aberta), recebes um lembrete das tarefas deste contexto marcadas com "Notificar quando chegar ao local".</p>
      <button type="button" class="btn small" data-here>${icon('pin', 'xs')} Usar a minha localização atual</button>
      <div class="grid3 mt">
        <label class="field"><span>Latitude</span><input name="lat" inputmode="decimal" value="${loc.lat ?? ''}" placeholder="38.7223"></label>
        <label class="field"><span>Longitude</span><input name="lng" inputmode="decimal" value="${loc.lng ?? ''}" placeholder="-9.1393"></label>
        <label class="field"><span>Raio (m)</span><input name="radius" type="number" min="50" max="5000" step="10" value="${loc.radius ?? 150}"></label>
      </div>
      <p class="hint map-link"></p>
    </fieldset>
    <div class="form-actions">${isAll ? '' : `<button type="button" class="btn ghost danger-text" data-del>${icon('trash')} Apagar</button>`}
      <button type="button" class="btn ghost" data-clear>Remover localização</button><span class="spacer"></span><button class="btn primary">Guardar</button></div></form>`);
  const s = openSheet({ title: 'Contexto', content: f });
  const updLink = () => {
    const lat = parseFloat(f.elements.lat.value), lng = parseFloat(f.elements.lng.value);
    f.querySelector('.map-link').innerHTML = Number.isFinite(lat) && Number.isFinite(lng)
      ? `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}" target="_blank" rel="noopener">Ver no mapa</a>` : '';
  };
  updLink();
  f.elements.lat.oninput = f.elements.lng.oninput = updLink;
  f.querySelector('[data-here]').onclick = async (e) => {
    e.target.disabled = true;
    try {
      const p = await geo.getCurrentPosition();
      f.elements.lat.value = p.lat.toFixed(6);
      f.elements.lng.value = p.lng.toFixed(6);
      updLink();
      toast(`Localização obtida (precisão ~${Math.round(p.accuracy)} m)`);
    } catch (err) { toast(err.message); }
    e.target.disabled = false;
  };
  f.querySelector('[data-clear]').onclick = () => { f.elements.lat.value = ''; f.elements.lng.value = ''; updLink(); };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.elements.name.value.trim();
    if (!name) return f.elements.name.focus();
    const lat = parseFloat(String(f.elements.lat.value).replace(',', '.'));
    const lng = parseFloat(String(f.elements.lng.value).replace(',', '.'));
    const hasLoc = Number.isFinite(lat) && Number.isFinite(lng);
    if ((f.elements.lat.value || f.elements.lng.value) && !hasLoc) return toast('Latitude/longitude inválidas');
    c.name = S.normalizeContextName(name);
    c.location = hasLoc ? { lat, lng, radius: Math.max(50, Number(f.elements.radius.value) || 150) } : null;
    await S.saveContext(c);
    s.close();
    geo.refresh();
    if (hasLoc && !S.state.meta.settings.geo) toast('Ativa os lembretes por localização nas Definições');
  });
  f.querySelector('[data-del]')?.addEventListener('click', async () => {
    s.close();
    if (await confirmSheet(`Apagar o contexto ${c.name}? É removido de todas as tarefas.`, 'Apagar')) {
      await S.deleteContext(c);
      if (location.hash.includes(c.id)) location.hash = '#/contextos';
    }
  });
}

// ---------------- Definições ----------------
export function renderSettings(container) {
  const perm = notify.permission();
  const permLabel = { granted: 'Ativas', denied: 'Bloqueadas (altera nas definições do browser)', default: 'Por ativar', unsupported: 'Não suportadas neste browser' }[perm];
  container.innerHTML = `
    <section class="group pad" data-account></section>
    <section class="group pad">
      <h2>${icon('bell')} Notificações</h2>
      <p>Estado: <b>${permLabel}</b></p>
      <div class="row-btns">
        ${perm === 'default' ? `<button class="btn primary" data-perm>Ativar notificações</button>` : ''}
        ${perm === 'granted' ? `<button class="btn" data-test>Enviar notificação de teste</button>` : ''}
      </div>
      <label class="check-field"><input type="checkbox" data-daily ${S.state.meta.settings.daily !== false ? 'checked' : ''}><span>Resumo diário às 8:00 com as tarefas em Agora</span></label>
      <p class="hint">As notificações por data e hora disparam enquanto a app está aberta ou em segundo plano. Com a app instalada no Android (Chrome), também é verificada periodicamente em segundo plano. Sem servidor, o browser não garante notificações com a app totalmente fechada — ver README.</p>
    </section>
    <section class="group pad">
      <h2>${icon('pin')} Lembretes por localização</h2>
      <label class="check-field"><input type="checkbox" data-geo ${S.state.meta.settings.geo ? 'checked' : ''} ${geo.supported() ? '' : 'disabled'}><span>Acompanhar a minha localização enquanto a app está aberta</span></label>
      <p class="hint">Define a localização de cada contexto em <a href="#/contextos">Contextos</a>. Os browsers não permitem "geofences" em segundo plano: o lembrete só funciona com a app aberta no ecrã (ou recentemente em segundo plano).</p>
      <p class="hint">Com esta opção ativa, as tarefas em que todos os contextos têm localização e ficam noutro sítio aparecem no fim das listas, esbatidas.</p>
    </section>
    <section class="group pad">
      <h2>${icon('download')} Cópia de segurança</h2>
      <p class="hint">Os dados ficam guardados na tua conta. Podes também exportar uma cópia em ficheiro. Importar substitui todos os dados da conta.</p>
      <div class="row-btns">
        <button class="btn" data-export>${icon('download', 'xs')} Exportar (JSON)</button>
        <label class="btn file-btn">${icon('upload', 'xs')} Importar<input type="file" accept="application/json,.json" data-import hidden></label>
      </div>
    </section>
    <p class="hint center">GTD · versão 1.0</p>`;
  renderAccount(container.querySelector('[data-account]'));
  container.querySelector('[data-perm]')?.addEventListener('click', async () => { await notify.requestPermission(); S.emit(); });
  container.querySelector('[data-test]')?.addEventListener('click', () => notify.show('Notificação de teste', { body: 'As notificações estão a funcionar.', tag: 'teste' }));
  container.querySelector('[data-daily]').addEventListener('change', async (e) => {
    S.state.meta.settings.daily = e.target.checked;
    await S.saveMeta('settings');
    if (e.target.checked) notify.checkDaily();
  });
  container.querySelector('[data-geo]').addEventListener('change', async (e) => {
    S.state.meta.settings.geo = e.target.checked;
    await S.saveMeta('settings');
    if (e.target.checked) {
      try { await geo.getCurrentPosition(); geo.start(); toast('Lembretes por localização ativos'); if (notify.permission() === 'default') notify.requestPermission(); }
      catch (err) { toast(err.message); e.target.checked = false; S.state.meta.settings.geo = false; S.saveMeta('settings'); }
    } else geo.stop();
  });
  container.querySelector('[data-export]').addEventListener('click', async () => {
    let data;
    try { data = await S.exportData(); } catch (err) { return toast(err.message); }
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gtd-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  container.querySelector('[data-import]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!(await confirmSheet('Importar substitui todos os dados atuais da tua conta, em todos os dispositivos. Continuar?', 'Importar'))) return;
    try { await S.importData(JSON.parse(await file.text())); toast('Dados importados'); }
    catch (err) { toast('Erro ao importar: ' + err.message); }
  });
}
