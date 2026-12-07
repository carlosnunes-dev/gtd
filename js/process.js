// Assistente de processamento da Inbox, segundo o diagrama GTD
import * as S from './store.js';
import { openSheet } from './ui.js';
import { icon } from './icons.js';
import { esc, toast } from './util.js';
import { openEditor } from './editor.js';

export function openProcess(task) {
  const box = document.createElement('div');
  box.className = 'process';
  const sheet = openSheet({ title: 'Processar', content: box });
  const finish = (msg) => { sheet.close(); toast(msg, { label: 'Desfazer', run: undo }); };
  const before = structuredClone(task);
  const undo = async () => { const cur = S.getTask(task.id); if (cur) { Object.assign(cur, before); await S.saveTask(cur); } };

  const step = (question, hint, options, extra = '') => {
    box.innerHTML = `
      <div class="proc-task">${esc(task.title)}</div>
      <h3 class="proc-q">${question}</h3>
      ${hint ? `<p class="hint">${hint}</p>` : ''}
      ${extra}
      <div class="proc-options">${options.map((o, i) => `<button type="button" class="btn proc-opt ${o.cls || ''}" data-i="${i}">${o.icon ? icon(o.icon) : ''}<span><b>${o.label}</b>${o.sub ? `<small>${o.sub}</small>` : ''}</span></button>`).join('')}</div>
      <button type="button" class="link-btn" data-full>Abrir edição completa</button>`;
    box.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => options[b.dataset.i].run()));
    box.querySelector('[data-full]').onclick = () => { sheet.close(); openEditor(S.getTask(task.id)); };
    box.querySelector('input')?.focus();
  };

  const actionable = () => step('É acionável?', 'Exige alguma ação da tua parte?', [
    { label: 'Sim', icon: 'check', cls: 'primary', run: multiStep },
    { label: 'Não', icon: 'x', run: notActionable },
  ]);

  const notActionable = () => step('O que fazer com isto?', '', [
    { label: 'Eliminar', sub: 'Vai para o lixo', icon: 'trash', run: async () => { await S.setStatus(task, 'lixo'); finish('Movida para o lixo'); } },
    { label: 'Incubar', sub: 'Um dia / talvez', icon: 'cloud', run: async () => { await S.setStatus(task, 'incubado'); finish('Incubada'); } },
    { label: 'Arquivar', sub: 'Guardar como referência', icon: 'archive', run: async () => { await S.setStatus(task, 'arquivado'); finish('Arquivada'); } },
  ]);

  const multiStep = () => step('Tem vários passos?', 'Se sim, é um projeto. Associa-o e define a próxima ação.', [
    { label: 'Sim, é um projeto', icon: 'folder', run: chooseProject },
    { label: 'Não', icon: 'chevron', run: twoMinutes },
  ]);

  const chooseProject = () => {
    const opts = S.state.projects.map((p) => `<option value="${p.id}" ${p.id === task.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    step('Que projeto?', 'Escolhe um projeto existente ou cria um novo.', [
      { label: 'Continuar', icon: 'chevron', cls: 'primary', run: async () => {
        const sel = box.querySelector('select').value;
        const name = box.querySelector('input').value.trim();
        if (name) task.projectId = (await S.createProject(name)).id;
        else if (sel) task.projectId = sel;
        else return toast('Escolhe ou cria um projeto');
        await S.saveTask(task);
        twoMinutes();
      } },
    ], `<div class="field">${opts ? `<select>${'<option value="">Escolher projeto…</option>' + opts}</select>` : '<select hidden><option value=""></option></select>'}
        <input class="mt" placeholder="Ou novo projeto…" maxlength="120"></div>`);
  };

  const twoMinutes = () => step('Demora menos de 2 minutos?', 'Se sim, faz já!', [
    { label: 'Sim — fiz agora', sub: 'Marcar como concluída', icon: 'checkCircle', cls: 'primary', run: async () => { await S.complete(task); finish('Concluída. Boa!'); } },
    { label: 'Não', icon: 'chevron', run: nextAction },
  ]);

  const nextAction = () => step('Qual é a próxima ação?', '', [
    { label: 'Delegar', sub: 'Fica em espera', icon: 'user', run: delegate },
    { label: 'Data ou hora específica', sub: 'Agenda', icon: 'calendar', run: schedule },
    { label: 'Para mim, tão rápido quanto possível', sub: 'Agora', icon: 'bolt', cls: 'primary', run: async () => { await S.setStatus(task, 'agora'); finish('Movida para Agora'); } },
    { label: 'Para mim, mais tarde', sub: 'Depois', icon: 'clock', run: later },
  ]);

  const delegate = () => step('Delegar a quem?', 'A tarefa fica na lista "Em espera".', [
    { label: 'Delegar', icon: 'user', cls: 'primary', run: async () => {
      const who = box.querySelector('input').value.trim();
      if (!who) return toast('Indica a pessoa');
      task.waitingFor = who;
      await S.setStatus(task, 'depois');
      finish(`Delegada a ${who}`);
    } },
  ], `<div class="field"><input placeholder="Nome da pessoa" maxlength="120" value="${esc(task.waitingFor)}"></div>`);

  const later = () => step('Quando?', 'Indica o dia de execução e o prazo (podes deixar em branco). A notificação fica para as 8:00 do dia anterior.', [
    { label: 'Mover para Depois', icon: 'clock', cls: 'primary', run: async () => {
      const [ex, dl] = box.querySelectorAll('input');
      task.execDate = ex.value;
      task.deadline = dl.value;
      if (!task.notifyAt) task.notifyAt = S.defaultNotifyAt(task.execDate, task.deadline);
      await S.setStatus(task, 'depois');
      finish('Movida para Depois');
    } },
  ], `<div class="grid2"><label class="field"><span>Dia de execução</span><input type="date" value="${task.execDate}"></label><label class="field"><span>Prazo</span><input type="date" value="${task.deadline}"></label></div>`);

  const schedule = () => step('Quando?', 'Define o dia de execução e, se quiseres, a hora da notificação.', [
    { label: 'Agendar', icon: 'calendar', cls: 'primary', run: async () => {
      const [d, h] = box.querySelectorAll('input');
      if (!d.value) return toast('Escolhe uma data');
      task.execDate = d.value;
      task.notifyAt = h.value ? `${d.value}T${h.value}` : (task.notifyAt || S.defaultNotifyAt(d.value, task.deadline));
      await S.setStatus(task, 'depois');
      finish('Agendada');
    } },
  ], `<div class="grid2"><label class="field"><span>Dia</span><input type="date" value="${task.execDate}"></label><label class="field"><span>Hora (notificação; vazio = 8:00 da véspera)</span><input type="time"></label></div>`);

  actionable();
}
