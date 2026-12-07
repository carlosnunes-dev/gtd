// Editor de texto rico simples (contenteditable) com listas de verificação clicáveis.
import { icon } from './icons.js';

const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'P', 'DIV', 'BR', 'UL', 'OL', 'LI', 'A', 'H3', 'BLOCKQUOTE', 'SPAN']);

/** Limpa HTML deixando só etiquetas e atributos seguros */
export function sanitize(input) {
  const doc = new DOMParser().parseFromString(`<div>${input || ''}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) { child.remove(); continue; }
      if (!ALLOWED.has(child.tagName)) {
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(child.tagName)) { child.remove(); continue; }
        walk(child);
        child.replaceWith(...child.childNodes);
        continue;
      }
      for (const attr of [...child.attributes]) {
        const n = attr.name;
        const keep = (child.tagName === 'A' && n === 'href' && /^(https?:|mailto:|tel:)/i.test(attr.value)) ||
          (child.tagName === 'LI' && n === 'data-checked') ||
          (child.tagName === 'UL' && n === 'class' && attr.value === 'checklist');
        if (!keep) child.removeAttribute(n);
      }
      if (child.tagName === 'A') { child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener'); }
      walk(child);
    }
  };
  walk(root);
  // Normaliza listas de verificação
  root.querySelectorAll('ul.checklist > li').forEach((li) => {
    if (li.getAttribute('data-checked') !== 'true') li.setAttribute('data-checked', 'false');
  });
  root.querySelectorAll('li[data-checked]').forEach((li) => {
    if (!li.parentElement?.classList.contains('checklist')) li.removeAttribute('data-checked');
  });
  const out = root.innerHTML.trim();
  return /^(<br>|<div><br><\/div>|<p><br><\/p>)*$/.test(out) ? '' : out;
}

/** Trata cliques nas caixas de verificação (zona à esquerda do item). Devolve true se alternou. */
export function handleChecklistClick(e) {
  const li = e.target.closest?.('ul.checklist > li');
  if (!li) return false;
  const rect = li.getBoundingClientRect();
  if (e.clientX - rect.left > 30) return false;
  e.preventDefault();
  li.setAttribute('data-checked', li.getAttribute('data-checked') === 'true' ? 'false' : 'true');
  return true;
}

/** Cria um editor; devolve { el, getHTML } */
export function createEditor(initialHtml = '') {
  const wrap = document.createElement('div');
  wrap.className = 'rte';
  const tools = [
    ['bold', 'bold', 'Negrito'],
    ['italic', 'italic', 'Itálico'],
    ['underline', 'underline', 'Sublinhado'],
    ['heading', 'heading', 'Título'],
    ['list', 'insertUnorderedList', 'Lista'],
    ['olist', 'insertOrderedList', 'Lista numerada'],
    ['checkbox', 'checklist', 'Lista de verificação'],
    ['link', 'link', 'Ligação'],
  ];
  wrap.innerHTML = `<div class="rte-toolbar" role="toolbar" aria-label="Formatação">${tools
    .map(([ic, cmd, label]) => `<button type="button" data-cmd="${cmd}" title="${label}" aria-label="${label}">${icon(ic)}</button>`)
    .join('')}</div><div class="rte-body richtext" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Descrição" data-placeholder="Notas, ligações, listas de verificação…"></div>`;
  const body = wrap.querySelector('.rte-body');
  body.innerHTML = sanitize(initialHtml);

  const currentList = () => {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    let n = sel.anchorNode;
    if (n?.nodeType === 3) n = n.parentElement;
    return n?.closest?.('ul, ol');
  };

  wrap.querySelector('.rte-toolbar').addEventListener('mousedown', (e) => e.preventDefault());
  wrap.querySelector('.rte-toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    body.focus();
    const cmd = b.dataset.cmd;
    if (cmd === 'checklist') {
      let list = currentList();
      if (list && list.classList.contains('checklist')) {
        document.execCommand('insertUnorderedList'); // remove a lista
        return;
      }
      if (!list || list.tagName !== 'UL') document.execCommand('insertUnorderedList');
      list = currentList();
      if (list) {
        list.classList.add('checklist');
        list.querySelectorAll(':scope > li').forEach((li) => li.setAttribute('data-checked', li.getAttribute('data-checked') === 'true' ? 'true' : 'false'));
      }
    } else if (cmd === 'heading') {
      const block = document.queryCommandValue('formatBlock');
      document.execCommand('formatBlock', false, /h3/i.test(block) ? 'div' : 'h3');
    } else if (cmd === 'link') {
      const url = prompt('Endereço da ligação (https://…)');
      if (url) document.execCommand('createLink', false, /^[a-z]+:/i.test(url) ? url : 'https://' + url);
    } else {
      document.execCommand(cmd);
    }
  });

  body.addEventListener('click', (e) => {
    if (handleChecklistClick(e)) return;
    const a = e.target.closest('a');
    if (a && (e.ctrlKey || e.metaKey)) window.open(a.href, '_blank', 'noopener');
  });
  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && currentList()?.classList.contains('checklist')) {
      // Os novos itens começam por marcar
      setTimeout(() => {
        const sel = getSelection();
        let n = sel.anchorNode;
        if (n?.nodeType === 3) n = n.parentElement;
        const li = n?.closest?.('ul.checklist > li');
        if (li && !li.textContent.trim()) li.setAttribute('data-checked', 'false');
      });
    }
  });

  return { el: wrap, getHTML: () => sanitize(body.innerHTML) };
}
