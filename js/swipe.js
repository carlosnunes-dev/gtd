// Gestos nas tarefas (só toque): deslizar para a direita conclui, para a esquerda adia.
import { icon } from './icons.js';

const START = 12;  // px até se perceber que o movimento é horizontal
const TRIGGER = 90; // px a partir dos quais largar executa a ação
const EDGE = 20;   // margens do ecrã: gesto "voltar" do sistema

/**
 * Ativa os gestos nas linhas li.task dentro de root.
 * actionsFor(li) devolve { right, left }: função a executar ao largar, ou null se não se aplica.
 */
export function enableSwipe(root, actionsFor) {
  let cancelCurrent = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const li = e.target.closest('li.task');
    if (!li || e.target.closest('[data-grip]') || e.clientX < EDGE || e.clientX > innerWidth - EDGE) return;
    cancelCurrent?.();
    const actions = actionsFor(li);
    if (!actions.right && !actions.left) return;
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    let bg = null, dx = 0;

    const begin = () => {
      bg = document.createElement('li');
      bg.className = 'swipe-bg';
      bg.setAttribute('aria-hidden', 'true');
      bg.innerHTML = `<span class="sw-done">${icon('check')} Concluir</span><span class="sw-later">Adiar ${icon('snooze')}</span>`;
      li.before(bg);
      bg.style.top = `${li.offsetTop}px`;
      bg.style.height = `${li.offsetHeight}px`;
      li.parentElement.classList.add('swiping');
      li.classList.add('swiped');
    };
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      dx = ev.clientX - x0;
      if (!bg) {
        const dy = Math.abs(ev.clientY - y0);
        if (dy > START && dy >= Math.abs(dx)) return stop();
        if (Math.abs(dx) < START || Math.abs(dx) < dy * 1.5) return;
        begin();
      }
      const on = dx > 0 ? actions.right : actions.left;
      // Para um lado sem ação, a linha quase não se mexe
      li.style.transform = `translateX(${on ? dx : dx / 8}px)`;
      bg.className = `swipe-bg ${on ? (dx > 0 ? 'right' : 'left') : ''} ${on && Math.abs(dx) >= TRIGGER ? 'armed' : ''}`;
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      cancelCurrent = null;
    };
    const cleanup = () => {
      bg?.remove();
      li.classList.remove('swiped');
      li.style.transform = '';
      if (!li.parentElement?.querySelector('.swipe-bg')) li.parentElement?.classList.remove('swiping');
    };
    const back = () => {
      li.classList.remove('swiped'); // volta a animar
      li.style.transform = '';
      setTimeout(cleanup, 250);
    };
    const cancel = (ev) => { if (ev && ev.pointerId !== id) return; stop(); if (bg) back(); };
    const up = async (ev) => {
      if (ev.pointerId !== id) return;
      stop();
      if (!bg) return;
      // O toque que acabou num gesto não conta como clique
      const block = (c) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', block, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', block, true), 50);
      const run = Math.abs(dx) >= TRIGGER && (dx > 0 ? actions.right : actions.left);
      // A lista pode ter sido redesenhada durante o gesto
      if (!run || !li.isConnected) return back();
      if (dx > 0) {
        li.classList.remove('swiped');
        li.style.transform = 'translateX(105%)';
        await new Promise((r) => setTimeout(r, 200));
        try { await run(); } finally { cleanup(); }
      } else { back(); run(); }
    };
    cancelCurrent = cancel;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  });
}
