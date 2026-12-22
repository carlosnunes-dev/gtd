// Criação / edição de tarefas
import * as S from './store.js';
import { createEditor } from './richtext.js';
import { openSheet, confirmSheet } from './ui.js';
import { icon } from './icons.js';
import { esc, toast, todayStr, parseDate } from './util.js';
import * as notify from './notify.js';
import { renderAttachments } from './attachments.js';

export function openEditor(task = null, defaults = {}) {
  const isNew = !task;
  const t = task ? S.fork(task) : S.newTask(defaults);
  if (isNew && (!defaults.status || defaults.status === 'agora') && !t.execDate) { t.execDate = todayStr(); t.status = 'agora'; }
  const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const addedFiles = [];
  const removedFiles = [];

  const form = document.createElement('form');
  form.className = 'task-form';
  form.noValidate = true;
  form.innerHTML = `
    <label class="field"><span>Nome</span>
      <input name="title" required maxlength="300" autocomplete="off" placeholder="O que é preciso fazer?" value="${esc(t.title)}"></label>
    <div class="grid2">
      <label class="field"><span>${icon('calendar')} Dia de execução</span>
        <div class="date-status"><input type="date" name="execDate" value="${t.execDate}"><span class="status-badge" aria-live="polite"></span></div></label>
      <div class="field"><span>${icon('flag')} Prazo</span>
        <button type="button" class="btn small ghost add-date" data-act="adddeadline" ${t.deadline ? 'hidden' : ''}>${icon('plus', 'xs')} Definir prazo</button>
        <div class="date-status" data-deadline ${t.deadline ? '' : 'hidden'}><input type="date" name="deadline" value="${t.deadline}" aria-label="Prazo"><button type="button" class="icon-btn" data-act="cleardeadline" aria-label="Sem prazo" title="Sem prazo">${icon('x')}</button></div></div>
    </div>
    <div class="field"><span>Descrição</span><div class="rte-slot"></div></div>
    <div class="grid2">
      <label class="field"><span>Projeto</span>
        <select name="projectId">
          <option value="">Sem projeto</option>
          ${S.state.projects.filter((p) => !p.archived || p.id === t.projectId).sort((a, b) => a.name.localeCompare(b.name, 'pt')).map((p) => `<option value="${p.id}" ${p.id === t.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          <option value="__new">+ Novo projeto…</option>
        </select>
        <input name="newProject" class="mt" placeholder="Nome do novo projeto" hidden maxlength="120"></label>
    </div>
    <div class="field"><span>Contextos</span>
      <div class="chips ctx-chips"></div>
      <div class="inline-add"><input name="newContext" placeholder="Novo contexto (ex.: @telefone)" maxlength="60"><button type="button" class="btn small" data-act="addctx">Adicionar</button></div>
      <label class="field"><span>${icon('user')} Delegada a (em espera)</span><input name="waitingFor" maxlength="120" placeholder="Pessoa" value="${esc(t.waitingFor)}"></label>
    </div>
    <div class="field"><span>${icon('bell')} Notificação</span>
      <div class="date-status"><input type="datetime-local" name="notifyAt" value="${t.notifyAt}"><button type="button" class="icon-btn" data-act="clearnotify" aria-label="Sem notificação" title="Sem notificação">${icon('x')}</button></div></div>
    <label class="check-field"><input type="checkbox" name="notifyOnLocation" ${t.notifyOnLocation ? 'checked' : ''}>
      <span>${icon('pin')} Notificar quando chegar ao local de um contexto desta tarefa <small class="hint loc-hint"></small></span></label>
    <div class="field"><span>${icon('repeat')} Recorrência</span>
      <div class="recur">
        <select name="freq">
          <option value="">Não se repete</option>
          ${[['diaria', 'Diária'], ['semanal', 'Semanal'], ['mensal', 'Mensal'], ['anual', 'Anual']].map(([k, v]) => `<option value="${k}" ${t.recurrence?.freq === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <label class="every" ${t.recurrence ? '' : 'hidden'}>a cada <input type="number" name="interval" min="1" max="365" value="${t.recurrence?.interval || 1}"> <span class="unit"></span></label>
      </div>
      <div class="chips weekdays" ${t.recurrence?.freq === 'semanal' ? '' : 'hidden'} role="group" aria-label="Dias da semana">
        ${WEEKDAYS.map((d, i) => `<button type="button" class="chip toggle ${t.recurrence?.days?.includes(i + 1) ? 'on' : ''}" data-wd="${i + 1}" aria-pressed="${!!t.recurrence?.days?.includes(i + 1)}">${d}</button>`).join('')}
      </div>
      <small class="hint recur-hint"></small>
    </div>
    <div class="field"><span>${icon('clip')} Anexos</span>
      <div class="att-list"></div>
      <label class="btn small file-btn">${icon('upload')} Adicionar ficheiro<input type="file" name="files" multiple hidden></label>
    </div>
    <div class="form-actions">
      ${isNew ? '' : `<button type="button" class="btn ghost danger-text" data-act="delete">${icon('trash')} ${t.status === 'lixo' ? 'Apagar de vez' : 'Apagar'}</button>`}
      <span class="spacer"></span>
      <button type="button" class="btn ghost" data-act="cancel">Cancelar</button>
      <button type="submit" class="btn primary">Guardar</button>
    </div>`;

  const editor = createEditor(t.descHtml);
  form.querySelector('.rte-slot').append(editor.el);
  const htmlBefore = editor.getHTML(); // o editor pode normalizar o HTML: só conta se for mesmo alterado

  // ----- Contextos -----
  const chips = form.querySelector('.ctx-chips');
  const renderChips = () => {
    const all = S.allContext();
    // @todos aparece primeiro
    chips.innerHTML = [...S.state.contexts].sort((a, b) => (b === all) - (a === all)).map((c) => `<button type="button" class="chip toggle ${t.contextIds.includes(c.id) ? 'on' : ''}" data-ctx="${c.id}" aria-pressed="${t.contextIds.includes(c.id)}">${esc(c.name)}${c.location ? ' ' + icon('pin', 'xs') : ''}</button>`).join('');
    const withLoc = t.contextIds.some((id) => S.getContext(id)?.location);
    form.querySelector('.loc-hint').textContent = withLoc ? '' : '(nenhum contexto escolhido tem localização definida)';
  };
  renderChips();
  chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ctx]');
    if (!b) return;
    const id = b.dataset.ctx;
    t.contextIds = t.contextIds.includes(id) ? t.contextIds.filter((x) => x !== id) : S.addContextTo(t.contextIds, id);
    renderChips();
  });
  const addCtx = async () => {
    const inp = form.elements.newContext;
    if (!inp.value.trim()) return;
    const c = await S.createContext(inp.value);
    t.contextIds = S.addContextTo(t.contextIds, c.id);
    inp.value = '';
    renderChips();
  };
  form.elements.newContext.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCtx(); } });

  // ----- Projeto -----
  const projSel = form.elements.projectId;
  projSel.addEventListener('change', () => {
    form.elements.newProject.hidden = projSel.value !== '__new';
    if (projSel.value === '__new') form.elements.newProject.focus();
  });

  // ----- Recorrência -----
  const units = { diaria: ['dia', 'dias'], semanal: ['semana', 'semanas'], mensal: ['mês', 'meses'], anual: ['ano', 'anos'] };
  let weekdays = [...(t.recurrence?.days || [])];
  const wdBox = form.querySelector('.weekdays');
  const updUnit = () => {
    const f = form.elements.freq.value;
    form.querySelector('.every').hidden = !f;
    wdBox.hidden = f !== 'semanal';
    if (f === 'semanal' && !weekdays.length && form.elements.execDate.value) {
      // Por defeito, o dia da semana da data de execução
      weekdays = [((parseDate(form.elements.execDate.value).getDay() + 6) % 7) + 1];
    }
    wdBox.querySelectorAll('[data-wd]').forEach((b) => { const on = weekdays.includes(Number(b.dataset.wd)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    if (f) form.querySelector('.unit').textContent = units[f][Number(form.elements.interval.value) === 1 ? 0 : 1];
    form.querySelector('.recur-hint').textContent = f ? 'Enquanto não for concluída, a tarefa não se duplica: ao concluí-la, passa para a próxima data.' : '';
  };
  wdBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wd]');
    if (!b) return;
    const d = Number(b.dataset.wd);
    weekdays = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort();
    updUnit();
  });
  form.elements.freq.addEventListener('change', updUnit);
  form.elements.interval.addEventListener('input', updUnit);
  updUnit();

  // ----- Anexos -----
  const attList = form.querySelector('.att-list');
  const renderAtt = () => renderAttachments(attList, t.attachments, (id) => {
    t.attachments = t.attachments.filter((a) => a.id !== id);
    removedFiles.push(id);
    renderAtt();
  });
  renderAtt();
  form.elements.files.addEventListener('change', async (e) => {
    for (const f of e.target.files) {
      if (f.size > 25 * 1048576) { toast(`${f.name} é demasiado grande (máx. 25 MB)`); continue; }
      const meta = await S.addFile(f);
      addedFiles.push(meta.id);
      t.attachments.push(meta);
    }
    e.target.value = '';
    renderAtt();
  });

  // ----- Estado automático pela data de execução -----
  const fe = form.elements;
  const badge = form.querySelector('.status-badge');
  const dateDriven = S.DATE_DRIVEN.includes(t.status);
  const statusNow = () => (dateDriven ? S.statusForDate(fe.execDate.value) || t.status : t.status);
  const updBadge = () => { const st = statusNow(); badge.textContent = S.STATUS[st]; badge.className = `status-badge st-${st}`; };
  fe.execDate.addEventListener('change', updBadge);
  fe.execDate.addEventListener('input', updBadge);
  updBadge();

  // ----- Notificação: sem data por defeito; ao escolher, sugere 8:00 da véspera -----
  const suggestNotify = () => { if (!fe.notifyAt.value) fe.notifyAt.value = S.defaultNotifyAt(fe.execDate.value, fe.deadline.value); };
  fe.notifyAt.addEventListener('pointerdown', suggestNotify);
  fe.notifyAt.addEventListener('focus', suggestNotify);
  fe.notifyAt.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') suggestNotify(); });

  // ----- Notificação -----
  form.elements.notifyAt.addEventListener('change', async () => {
    if (form.elements.notifyAt.value && notify.permission() === 'default') {
      const p = await notify.requestPermission();
      if (p === 'denied') toast('As notificações estão bloqueadas neste browser');
    }
  });
  form.elements.notifyOnLocation.addEventListener('change', () => {
    if (form.elements.notifyOnLocation.checked && !S.state.meta.settings.geo) toast('Ativa os lembretes por localização nas Definições');
  });

  let saved = false;
  const sheet = openSheet({
    title: isNew ? 'Nova tarefa' : 'Editar tarefa',
    content: form,
    wide: true,
    onClose: async () => {
      if (!saved) for (const id of addedFiles) await S.removeFile(id);
    },
  });

  form.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'cancel') sheet.close();
    if (act === 'addctx') addCtx();
    if (act === 'clearnotify') fe.notifyAt.value = '';
    if (act === 'adddeadline' || act === 'cleardeadline') {
      const on = act === 'adddeadline';
      fe.deadline.value = '';
      form.querySelector('[data-deadline]').hidden = !on;
      form.querySelector('[data-act="adddeadline"]').hidden = on;
      if (on) { fe.deadline.focus(); try { fe.deadline.showPicker(); } catch { /* sem showPicker */ } }
    }
    if (act === 'delete') {
      const orig = S.getTask(t.id);
      if (orig.status === 'lixo') {
        if (await confirmSheet('Apagar esta tarefa de vez? Não é possível desfazer.', 'Apagar')) { await S.deleteForever(orig); sheet.close(); }
      } else {
        await S.setStatus(orig, 'lixo');
        sheet.close();
        toast('Tarefa movida para o lixo', { label: 'Desfazer', run: () => S.restore(orig) });
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const title = f.title.value.trim();
    if (!title) { f.title.focus(); f.title.classList.add('invalid'); return; }
    if (f.newContext.value.trim()) await addCtx();
    t.title = title;
    if (editor.getHTML() !== htmlBefore) t.descHtml = editor.getHTML();
    const newStatus = statusNow();
    if (newStatus !== t.status) {
      t.prevStatus = t.status;
      if (newStatus === 'concluido') t.completedAt = Date.now();
      if (newStatus === 'lixo') t.trashedAt = Date.now();
      t.status = newStatus;
    }
    if (f.projectId.value === '__new') {
      t.projectId = f.newProject.value.trim() ? (await S.createProject(f.newProject.value)).id : null;
    } else t.projectId = f.projectId.value || null;
    t.execDate = f.execDate.value;
    t.deadline = f.deadline.value;
    t.notifyAt = f.notifyAt.value;
    t.waitingFor = f.waitingFor.value.trim();
    t.notifyOnLocation = f.notifyOnLocation.checked;
    t.recurrence = f.freq.value ? { freq: f.freq.value, interval: Math.max(1, Number(f.interval.value) || 1), ...(f.freq.value === 'semanal' && weekdays.length ? { days: weekdays } : {}) } : null;
    for (const id of removedFiles) await S.removeFile(id);
    saved = true;
    await S.saveTask(t);
    sheet.close();
    notify.checkDue();
    toast(isNew ? 'Tarefa criada' : 'Tarefa guardada');
  });

  if (isNew) setTimeout(() => form.elements.title.focus(), 50);
}
