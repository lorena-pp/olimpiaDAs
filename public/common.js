// Utilidades compartidas entre la vista general y la de admin.
// Todo el texto de usuarios se inserta como nodos de texto, nunca como HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  }).catch(() => { throw new Error('No hay conexión con el servidor.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Algo ha fallado.'), { status: res.status });
  return data;
}

export function toast(message, isError = false) {
  const box = document.getElementById('toasts');
  const el = h('p', { class: isError ? 'toast error' : 'toast' }, message);
  box.append(el);
  // Como "popover" el aviso se pinta también por encima de los diálogos abiertos.
  box.popover = 'manual';
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover();
  setTimeout(() => el.remove(), 4500);
}

// Reduce la foto antes de subirla (y de paso elimina los metadatos, como la ubicación).
export async function shrink(file, max = 1600) {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('No puedo leer esa imagen. Prueba con un JPG o PNG.');
  });
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = h('canvas', {
    width: Math.round(bitmap.width * scale),
    height: Math.round(bitmap.height * scale),
  });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export const teamOf = (state, id) => state.teams.find((t) => t.id === id);
export const sportOf = (state, id) => state.sports.find((s) => s.id === id);
export const isPlayed = (m) => m.teams.every((t) => t.score !== null);

export function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleString('es-ES', {
    weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

export function avatar(state, player) {
  const color = teamOf(state, player.teamId).color;
  return player.photo
    ? h('img', { class: `avatar ${color}`, src: `/uploads/${player.photo}`, alt: '', loading: 'lazy' })
    : h('span', { class: `avatar ${color}`, 'aria-hidden': 'true' }, player.name.slice(0, 1).toUpperCase());
}

export function dialog(title, ...content) {
  const el = h('dialog', { 'aria-label': title },
    h('header', { class: 'dialog-head' },
      h('h2', {}, title),
      h('button', { class: 'ghost', type: 'button', 'aria-label': 'Cerrar', onclick: () => el.close() }, '✕')),
    ...content);
  el.addEventListener('close', () => el.remove());
  document.body.append(el);
  el.showModal();
  return el;
}

// Ejecuta una acción de formulario: bloquea el botón y muestra el error si falla.
export function onSubmit(action) {
  return async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = event.submitter || form.querySelector('button[type="submit"]');
    button.disabled = true;
    try { await action(new FormData(form), form); }
    catch (err) { toast(err.message, true); }
    finally { button.disabled = false; }
  };
}
