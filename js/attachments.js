import { getFile } from './store.js';
import { icon } from './icons.js';
import { esc, fmtSize, toast } from './util.js';

/** Abre um anexo (imagens/PDF numa nova janela; restantes são descarregados) */
export async function openAttachment(id) {
  let f;
  try { f = await getFile(id); }
  catch (e) { return toast(e.status === 404 ? 'Este anexo ainda não foi enviado pelo outro dispositivo' : e.status === 0 ? 'Sem ligação: este anexo ainda não está neste dispositivo' : e.message); }
  if (!f) return toast('Anexo não encontrado');
  const url = URL.createObjectURL(f.blob);
  const a = document.createElement('a');
  a.href = url;
  if (/^(image\/|application\/pdf|text\/plain)/.test(f.type)) a.target = '_blank';
  else a.download = f.name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function renderAttachments(container, list, onRemove) {
  container.innerHTML = (list || []).map((a) => `
    <div class="att">
      <button type="button" class="att-open" data-open="${a.id}">${icon('clip', 'xs')} <span>${esc(a.name)}</span> <small>${fmtSize(a.size)}</small></button>
      ${onRemove ? `<button type="button" class="icon-btn" data-rm="${a.id}" aria-label="Remover anexo ${esc(a.name)}">${icon('x')}</button>` : ''}
    </div>`).join('');
  container.onclick = (e) => {
    const o = e.target.closest('[data-open]');
    if (o) { e.stopPropagation(); openAttachment(o.dataset.open); }
    const r = e.target.closest('[data-rm]');
    if (r && onRemove) { e.stopPropagation(); onRemove(r.dataset.rm); }
  };
}
