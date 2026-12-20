// Revisão semanal guiada (GTD): passos para pôr o sistema em dia, um de cada vez.
import * as S from './store.js';
import { icon } from './icons.js';
import { esc, toast, todayStr, daysBetween, addInterval } from './util.js';

let step = 0; // passo atual (mantém-se enquanto a app está aberta)

/** Dias desde a última revisão (null se nunca foi feita) */
export function daysSinceReview() {
  const last = S.state.meta.lastReview;
  return last ? daysBetween(last, todayStr()) : null;
}

/** A revisão está em atraso: há mais de 7 dias, ou nunca foi feita e já há tarefas */
export function reviewDue() {
  const d = daysSinceReview();
  return d === null ? S.state.tasks.some((t) => S.ACTIVE.includes(t.status)) : d >= 7;
}

export function reviewLabel() {
  const d = daysSinceReview();
  if (d === null) return 'Nunca feita';
  if (d === 0) return 'Feita hoje';
  if (d === 1) return 'Feita ontem';
  return `Há ${d} dias`;
}

const active = (t) => S.ACTIVE.includes(t.status);
const n = (pred) => S.state.tasks.filter(pred).length;

function steps() {
  const today = todayStr();
  const in14 = addInterval(today, 'diaria', 14);
  const stalled = S.activeProjects().filter((p) => !S.state.tasks.some((t) => t.projectId === p.id && active(t)))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  return [
    { icon: 'inbox', title: 'Recolher', capture: true,
      text: 'Junta tudo o que anda solto: papéis, notas, emails, mensagens e ideias. Escreve na caixa cada coisa que tens em mente; vai para a Inbox.' },
    { icon: 'process', title: 'Esvaziar a Inbox', href: '#/lista/inbox', count: n((t) => S.effStatus(t) === 'inbox'),
      text: 'Processa cada item da Inbox até ficar vazia: decide o que é, qual a próxima ação e onde fica.', done: 'A Inbox está vazia.' },
    { icon: 'bolt', title: 'Rever Agora', href: '#/lista/agora', count: n((t) => S.effStatus(t) === 'agora'),
      text: 'Ainda faz sentido fazer tudo isto já? Conclui o que já foi feito, adia ou passa para Depois o que não é para já.' },
    { icon: 'clock', title: 'Rever Depois', href: '#/lista/depois', count: n((t) => S.effStatus(t) === 'depois'),
      text: 'Há alguma tarefa que deva passar para Agora? Alguma que já não interessa?' },
    { icon: 'calendar', title: 'Agenda das próximas 2 semanas', href: '#/agenda',
      count: n((t) => active(t) && ((t.execDate && t.execDate <= in14) || (t.deadline && t.deadline <= in14))),
      text: 'Vê o que tens marcado e os prazos até daqui a 2 semanas. Há algo a preparar desde já? Cria as tarefas que faltarem.' },
    { icon: 'folder', title: 'Projetos', href: '#/projetos', count: stalled.length, projects: stalled,
      text: 'Cada projeto ativo precisa de pelo menos uma próxima ação. Estes não têm nenhuma: acrescenta uma, ou arquiva o projeto.',
      done: 'Todos os projetos ativos têm uma próxima ação.' },
    { icon: 'user', title: 'Em espera', href: '#/espera', count: n((t) => active(t) && !!t.waitingFor),
      text: 'Recebeste o que estavas à espera? Há alguém a quem tenhas de lembrar ou perguntar como está?' },
    { icon: 'cloud', title: 'Incubado (Um dia/talvez)', href: '#/lista/incubado', count: n((t) => S.effStatus(t) === 'incubado'),
      text: 'Há algo que agora queiras ativar? Algo que já não te interessa e possa ir para o lixo?' },
    { icon: 'checkCircle', title: 'Terminar', finish: true,
      text: 'O sistema está em dia. Marca a revisão como feita; a próxima fica sugerida para daqui a uma semana.' },
  ];
}

export function renderReview(container) {
  const list = steps();
  step = Math.min(step, list.length - 1);
  const s = list[step];
  const dots = list.map((x, i) => `<button type="button" class="rv-dot ${i === step ? 'on' : i < step ? 'past' : ''}" data-go="${i}" aria-label="Passo ${i + 1}: ${esc(x.title)}"${i === step ? ' aria-current="step"' : ''}></button>`).join('');
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const what = s.projects ? plural(s.count, 'projeto sem próxima ação', 'projetos sem próxima ação') : plural(s.count, 'tarefa', 'tarefas');
  const countLine = s.count === undefined ? '' : s.count
    ? `<p class="rv-count">${esc(what)}</p>`
    : `<p class="rv-count ok">${icon('check')} ${esc(s.done || 'Nada a rever.')}</p>`;
  container.innerHTML = `
    <section class="group pad review">
      <p class="hint">Revisão semanal · passo ${step + 1} de ${list.length} · última: ${esc(reviewLabel().toLowerCase())}</p>
      <nav class="rv-dots" aria-label="Passos">${dots}</nav>
      <h2>${icon(s.icon)} ${esc(s.title)}</h2>
      <p>${esc(s.text)}</p>
      ${countLine}
      ${s.capture ? `<form class="capture" autocomplete="off"><input name="q" placeholder="O que tens em mente?" aria-label="Capturar para a Inbox" maxlength="300"><button class="icon-btn primary" aria-label="Adicionar à Inbox">${icon('plus')}</button></form>` : ''}
      ${s.projects?.length ? `<div class="rv-projects">${s.projects.map((p) => `<a class="nav-row" href="#/projeto/${p.id}">${icon('folder')}<span class="lbl">${esc(p.name)}</span>${icon('chevron')}</a>`).join('')}</div>` : ''}
      <div class="row-btns rv-actions">
        ${step > 0 ? `<button type="button" class="btn ghost" data-prev>${icon('back')} Anterior</button>` : ''}
        ${s.href && s.count ? `<a class="btn" href="${s.href}">Abrir</a>` : ''}
        ${s.finish ? '<button type="button" class="btn primary" data-finish>Marcar revisão como feita</button>'
          : '<button type="button" class="btn primary" data-next>Seguinte</button>'}
      </div>
    </section>`;
  const go = (i) => { step = i; renderReview(container); window.scrollTo(0, 0); };
  container.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(Number(b.dataset.go))));
  container.querySelector('[data-prev]')?.addEventListener('click', () => go(step - 1));
  container.querySelector('[data-next]')?.addEventListener('click', () => go(step + 1));
  container.querySelector('[data-finish]')?.addEventListener('click', async () => {
    S.state.meta.lastReview = todayStr();
    await S.saveMeta('lastReview');
    step = 0;
    toast('Revisão semanal feita. Até para a semana!');
    location.hash = '#/';
  });
  container.querySelector('.capture')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = e.target.elements.q;
    const title = inp.value.trim();
    if (!title) return;
    await S.saveTask(S.newTask({ title }));
    inp.value = '';
    toast('Adicionada à Inbox');
  });
}
