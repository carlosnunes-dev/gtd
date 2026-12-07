// Diálogos (folha inferior no telemóvel, janela modal no desktop)
import { icon } from './icons.js';
import { esc } from './util.js';

export function openSheet({ title, content, onClose, wide = false }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet' + (wide ? ' wide' : '');
  dlg.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn close" aria-label="Fechar">${icon('close')}</button></div><div class="sheet-body"></div>`;
  dlg.querySelector('.sheet-body').append(content);
  document.body.append(dlg);
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    dlg.close();
    dlg.remove();
    onClose?.(result);
  };
  dlg.querySelector('.close').onclick = () => close();
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) close(); });
  dlg.showModal();
  return { dlg, close };
}

export function confirmSheet(message, okLabel = 'Confirmar', danger = true) {
  return new Promise((resolve) => {
    const c = document.createElement('div');
    c.innerHTML = `<p>${esc(message)}</p><div class="form-actions"><button type="button" class="btn ghost" data-r="0">Cancelar</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(okLabel)}</button></div>`;
    let result = false;
    const s = openSheet({ title: 'Confirmar', content: c, onClose: () => resolve(result) });
    c.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { result = b.dataset.r === '1'; s.close(); }
    });
  });
}
