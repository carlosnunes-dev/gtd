// Utilitários genéricos
export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const pad = (n) => String(n).padStart(2, '0');

/** Data local no formato YYYY-MM-DD */
export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Data/hora local no formato YYYY-MM-DDTHH:mm */
export function nowLocalStr(d = new Date()) {
  return `${todayStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseDate(s) {
  if (!s) return null;
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  if (s.length > 10) {
    const [hh, mm] = s.slice(11, 16).split(':').map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0);
  }
  return new Date(y, m - 1, d);
}

/** Diferença em dias de calendário entre duas datas YYYY-MM-DD (b - a) */
export function daysBetween(a, b) {
  const da = parseDate(a), db = parseDate(b);
  return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) -
    Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Formata uma data de forma curta e relativa: "hoje", "amanhã", "3 dez" */
export function fmtDate(s) {
  if (!s) return '';
  const t = todayStr();
  const diff = daysBetween(t, s.slice(0, 10));
  let label;
  if (diff === 0) label = 'hoje';
  else if (diff === 1) label = 'amanhã';
  else if (diff === -1) label = 'ontem';
  else {
    const d = parseDate(s);
    label = `${d.getDate()} ${MESES[d.getMonth()]}`;
    if (d.getFullYear() !== new Date().getFullYear()) label += ` ${d.getFullYear()}`;
  }
  if (s.length > 10) label += ` ${s.slice(11, 16)}`;
  return label;
}

/** Soma um intervalo de recorrência a uma data (YYYY-MM-DD ou YYYY-MM-DDTHH:mm) */
export function addInterval(s, freq, n = 1) {
  const d = parseDate(s);
  const day = d.getDate();
  if (freq === 'diaria') d.setDate(d.getDate() + n);
  else if (freq === 'semanal') d.setDate(d.getDate() + 7 * n);
  else if (freq === 'mensal') {
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  } else if (freq === 'anual') {
    d.setDate(1);
    d.setFullYear(d.getFullYear() + n);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  }
  return s.length > 10 ? nowLocalStr(d) : todayStr(d);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}

/** Distância em metros entre dois pontos (fórmula de Haversine) */
export function distanceM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Cria um elemento a partir de HTML */
export function html(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

let toastTimer;
export function toast(msg, action) {
  let el = document.getElementById('toast');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { el.classList.remove('show'); action.run(); };
    el.appendChild(b);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 2500);
}
