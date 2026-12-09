// Lembretes por localização: enquanto a app está aberta, acompanha a posição e
// avisa quando se entra na área de um contexto que tenha tarefas marcadas.
import { state, saveMeta, ACTIVE, emit } from './store.js';
import { distanceM, toast } from './util.js';
import { show } from './notify.js';

let watchId = null;
export let lastPosition = null;

export const supported = () => 'geolocation' in navigator;

export function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!supported()) return reject(new Error('Geolocalização não suportada'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1 ? 'Permissão de localização recusada' : 'Não foi possível obter a localização')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

function tasksAt(ctx) {
  return state.tasks.filter((t) => t.notifyOnLocation && ACTIVE.includes(t.status) && t.contextIds.includes(ctx.id));
}

async function onPosition(pos) {
  lastPosition = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  const inside = new Set(state.meta.geoInside || []);
  let changed = false;
  for (const ctx of state.contexts) {
    if (!ctx.location) continue;
    const isIn = distanceM(lastPosition, ctx.location) <= (ctx.location.radius || 150);
    if (isIn && !inside.has(ctx.id)) {
      inside.add(ctx.id); changed = true;
      const tasks = tasksAt(ctx);
      if (tasks.length) {
        const title = `Estás em ${ctx.name}`;
        const body = tasks.slice(0, 5).map((t) => '• ' + t.title).join('\n') + (tasks.length > 5 ? `\n+${tasks.length - 5}` : '');
        const shown = await show(title, { body, tag: 'ctx-' + ctx.id, data: { url: `./#/contexto/${ctx.id}` } });
        if (!shown) toast(`${title}: ${tasks.length} tarefa(s)`);
      }
    } else if (!isIn && inside.has(ctx.id)) {
      inside.delete(ctx.id); changed = true;
    }
  }
  if (changed) { state.meta.geoInside = [...inside]; saveMeta('geoInside'); }
  // Posição atual conhecida: as listas passam a pôr no fim as tarefas de outros locais
  const before = state.here;
  state.here = inside;
  if (!before || before.size !== inside.size || [...inside].some((id) => !before.has(id))) emit();
}

/** Recalcula onde estou (p.ex. depois de mudar a localização de um contexto) */
export function refresh() {
  if (lastPosition) onPosition({ coords: { latitude: lastPosition.lat, longitude: lastPosition.lng } });
}

export function start() {
  stop();
  if (!supported() || !state.meta.settings.geo) return;
  watchId = navigator.geolocation.watchPosition(onPosition, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 60000 });
}
export function stop() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  lastPosition = null;
  if (state.here) { state.here = null; emit(); }
}
