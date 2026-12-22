// Partilhas recebidas de outras apps (Web Share Target; Android com a app instalada).
// O service worker guarda cada partilha numa cache própria e aqui passa a tarefa da Inbox.
import * as S from './store.js';
import { esc } from './util.js';
import { sanitize } from './richtext.js';

const SHARE_CACHE = 'gtd-partilhas'; // o mesmo nome em sw.js
const MAX_FILE = 25 * 1048576;
const MAX_TITLE = 300;
const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'»”]/gi;

/** Texto simples → HTML, com uma linha por <div> e os endereços como ligações */
function textToHtml(text) {
  return text.split(/\r?\n/).map((line) => {
    let out = '', last = 0;
    for (const m of line.matchAll(URL_RE)) {
      out += esc(line.slice(last, m.index)) + `<a href="${esc(m[0])}">${esc(m[0])}</a>`;
      last = m.index + m[0].length;
    }
    return `<div>${out + esc(line.slice(last)) || '<br>'}</div>`;
  }).join('');
}

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Título e descrição da tarefa a partir do que a outra app enviou */
export function shareToTask({ title = '', text = '', url = '', fileNames = [] }) {
  title = title.trim().replace(/\s+/g, ' ');
  text = text.trim();
  url = url.trim();
  // No Android o endereço costuma vir dentro do texto
  const link = url || text.match(URL_RE)?.[0] || '';
  const firstLine = text.replace(URL_RE, '').split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, ' ')).find(Boolean) || '';
  const full = title || firstLine || hostOf(link) || fileNames[0] || 'Partilha';
  const notes = [];
  // O texto só vai para a descrição se tiver mais do que o título
  if (full.length > MAX_TITLE && full !== text) notes.push(full);
  if (text && (text !== full || full.length > MAX_TITLE)) notes.push(text);
  if (url && !text.includes(url)) notes.push(url);
  return { title: full.slice(0, MAX_TITLE), descHtml: notes.length ? sanitize(textToHtml(notes.join('\n'))) : '' };
}

async function importOne(id, form) {
  const files = form.getAll('files').filter((f) => f instanceof File && f.size);
  const field = (k) => (typeof form.get(k) === 'string' ? form.get(k) : '');
  const data = shareToTask({ title: field('title'), text: field('text'), url: field('url'), fileNames: files.map((f) => f.name) });
  const attachments = [];
  const tooBig = [];
  for (const f of files) {
    if (f.size > MAX_FILE) tooBig.push(f.name);
    else attachments.push(await S.addFile(f));
  }
  const task = await S.saveTask(S.newTask({ id, ...data, attachments }), false);
  return { task, tooBig };
}

/** Cria na Inbox uma tarefa por cada partilha por tratar. Devolve [{ task, tooBig }]. */
export async function importShares() {
  if (!('caches' in window) || !(await caches.has(SHARE_CACHE))) return [];
  const run = async () => {
    const cache = await caches.open(SHARE_CACHE);
    const out = [];
    for (const req of await cache.keys()) {
      const id = new URL(req.url).pathname.split('/').pop();
      // O id da tarefa é o da partilha: se a app fechar a meio, não fica duplicada
      if (!S.getTask(id)) out.push(await importOne(id, await (await cache.match(req)).formData()));
      await cache.delete(req);
    }
    return out;
  };
  // Só uma janela de cada vez
  return navigator.locks ? navigator.locks.request('gtd-partilhas', run) : run();
}
