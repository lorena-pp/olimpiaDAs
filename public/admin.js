// Panel de administrador.
import { h, api, toast, shrink, teamOf, sportOf, isPlayed, formatDate, avatar, onSubmit } from './common.js';

const main = document.getElementById('main');
const TABS = { resultados: 'Resultados', jugadores: 'Jugadores', fotos: 'Fotos', ajustes: 'Ajustes' };
let tab = 'resultados';
let sportFilter = 'futbol';
let state;
let log = [];

// Formularios con cambios sin guardar, por clave. Se conservan al recargar los datos,
// al cambiar de pestaña y si la sesión caduca y hay que volver a entrar.
const drafts = new Map();
function keepDrafts() {
  for (const form of main.querySelectorAll('form[data-key][data-dirty]')) drafts.set(form.dataset.key, form);
}
function draft(key, form) {
  if (drafts.has(key)) return drafts.get(key);
  form.dataset.key = key;
  form.addEventListener('input', () => { form.dataset.dirty = ''; });
  return form;
}
window.addEventListener('beforeunload', (event) => {
  keepDrafts();
  if (drafts.size) event.preventDefault();
});

async function load() {
  try {
    log = await api('GET', '/api/admin/log');
    state = await api('GET', '/api/state');
    render();
  } catch (err) {
    if (err.status === 401) return login();
    toast(err.message, true);
  }
}

function login() {
  keepDrafts();
  main.replaceChildren(
    h('form', {
      class: 'stack login',
      onsubmit: onSubmit(async (data) => {
        await api('POST', '/api/login', { email: data.get('email'), password: data.get('password') });
        await load();
      }),
    },
    h('h1', {}, 'Solo organización'),
    h('label', {}, 'Correo', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
    h('label', {}, 'Contraseña', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })),
    h('button', { type: 'submit' }, 'Entrar')));
}

// Envía un cambio, avisa y recarga. Si la sesión ha caducado vuelve al login.
// form: el formulario guardado, que deja de contar como cambio pendiente.
async function send(method, url, body, message, form) {
  try {
    await api(method, url, body);
  } catch (err) {
    if (err.status === 401) login();
    throw err;
  }
  if (form) {
    drafts.delete(form.dataset.key);
    delete form.dataset.dirty;
  }
  toast(message);
  await load();
}
const click = (action) => () => action().catch((err) => toast(err.message, true));

// ---------- Resultados ----------
function matchForm(m) {
  const sport = sportOf(state, m.sport);
  return h('form', {
    class: 'card stack',
    onsubmit: onSubmit((data, form) => send('PUT', `/api/admin/matches/${m.id}`, {
      scores: Object.fromEntries(m.teams.map((t) => [t.teamId, data.get(`team${t.teamId}`)])),
      date: data.get('date'), place: data.get('place'),
    }, 'Partido guardado', form)),
  },
  h('h3', {}, `${sport.icon} ${m.teams.length > 2 ? 'Partida de los cuatro equipos' : m.teams.map((t) => teamOf(state, t.teamId).name).join(' contra ')}`),
  h('p', { class: 'muted' }, isPlayed(m) ? 'Con resultado' : 'Pendiente'),
  h('div', { class: 'scores' }, m.teams.map((t) => {
    const team = teamOf(state, t.teamId);
    return h('label', { class: `score ${team.color}` }, team.name,
      h('input', { name: `team${t.teamId}`, type: 'number', min: 0, max: 9999, inputmode: 'numeric', value: t.score }));
  })),
  h('div', { class: 'row' },
    h('label', {}, 'Fecha y hora', h('input', { name: 'date', type: 'datetime-local', value: m.date })),
    h('label', {}, 'Lugar', h('input', { name: 'place', maxlength: 60, value: m.place }))),
  h('button', { type: 'submit' }, 'Guardar partido'));
}

function goldenForm(ids) {
  const points = state.standings.find((r) => r.teamId === ids[0]).points;
  return h('form', {
    class: 'card stack',
    onsubmit: onSubmit((data, form) => {
      const order = ids.map((_, i) => Number(data.get(`pos${i}`)));
      if (new Set(order).size !== order.length) throw new Error('Cada puesto tiene que ser un equipo distinto.');
      return send('PUT', '/api/admin/golden', { order }, 'Punto de oro guardado', form);
    }),
  },
  h('h3', {}, `✨ Punto de oro: empate a ${points} puntos`),
  ids.map((_, i) => h('label', {}, i === 0 ? 'Gana el desempate' : `Queda en el puesto ${i + 1} del desempate`,
    h('select', { name: `pos${i}`, required: true },
      h('option', { value: '' }, 'Elige equipo'),
      ids.map((id) => h('option', { value: id }, teamOf(state, id).name))))),
  h('button', { type: 'submit' }, 'Guardar punto de oro'));
}

function viewResults() {
  return [
    state.ties.map((ids) => draft(`golden-${ids.join('-')}`, goldenForm(ids))),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Deporte' }, state.sports.map((s) =>
      h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(sportFilter === s.id),
        onclick: () => { sportFilter = s.id; render(); },
      }, `${s.icon} ${s.name}`))),
    h('div', { class: 'forms' }, state.matches.filter((m) => m.sport === sportFilter).map((m) => draft(`match-${m.id}`, matchForm(m)))),
  ];
}

// ---------- Jugadores ----------
function playerForm(p) {
  return h('form', {
    class: 'card stack',
    onsubmit: onSubmit(async (data, form) => {
      const file = data.get('photo');
      const body = {
        name: data.get('name'), alias: data.get('alias') || '', teamId: data.get('teamId'),
        removePhoto: data.has('removePhoto'),
        image: file?.size ? await shrink(file, 600) : null,
      };
      if (p.id) await send('PUT', `/api/admin/players/${p.id}`, body, 'Jugador guardado', form);
      else await send('POST', '/api/admin/players', body, 'Jugador añadido', form);
    }),
  },
  p.id ? h('div', { class: 'row' }, avatar(state, p), h('h3', {}, p.name)) : h('h3', {}, 'Añadir jugador'),
  h('label', {}, 'Nombre', h('input', { name: 'name', required: true, maxlength: 40, value: p.name })),
  h('label', {}, 'Alias', h('input', { name: 'alias', maxlength: 30, value: p.alias })),
  h('label', {}, 'Equipo', h('select', { name: 'teamId' },
    state.teams.map((t) => h('option', { value: t.id, selected: t.id === p.teamId }, t.name)))),
  p.id ? h('label', {}, 'Cambiar foto', h('input', { name: 'photo', type: 'file', accept: 'image/*' })) : null,
  p.photo ? h('label', { class: 'check' }, h('input', { name: 'removePhoto', type: 'checkbox' }), 'Quitar la foto actual') : null,
  h('div', { class: 'row' },
    h('button', { type: 'submit' }, p.id ? 'Guardar jugador' : 'Añadir jugador'),
    p.id ? h('button', {
      type: 'button', class: 'ghost danger',
      onclick: click(async () => {
        if (confirm(`¿Borrar a ${p.name}? También se borran sus votos de MVP.`)) {
          drafts.delete(`player-${p.id}`);
          await send('DELETE', `/api/admin/players/${p.id}`, {}, 'Jugador borrado');
        }
      }),
    }, 'Borrar') : null));
}

function viewPlayers() {
  return [
    h('div', { class: 'forms' }, draft('player-new', playerForm({ name: '', alias: '', teamId: 1 }))),
    state.teams.map((t) => [
      h('h2', {}, t.name),
      h('div', { class: 'forms' }, state.players.filter((p) => p.teamId === t.id).map((p) => draft(`player-${p.id}`, playerForm(p)))),
    ]),
  ];
}

// ---------- Fotos y ajustes ----------
function viewPhotos() {
  const photos = state.matches.flatMap((m) => m.photos.map((p) => ({ ...p, sport: sportOf(state, m.sport) })));
  if (!photos.length) return [h('p', { class: 'empty' }, 'Nadie ha subido fotos todavía.')];
  return [h('div', { class: 'gallery wall' }, photos.map((p) => h('figure', {},
    h('img', { src: `/uploads/${p.file}`, alt: `Foto subida por ${p.author}`, loading: 'lazy' }),
    h('figcaption', {}, `${p.sport.icon} Subida por ${p.author}`,
      h('button', {
        type: 'button', class: 'ghost danger',
        onclick: click(async () => {
          if (confirm(`¿Borrar la foto de ${p.author}?`)) await send('DELETE', `/api/admin/photos/${p.id}`, {}, 'Foto borrada');
        }),
      }, 'Borrar foto')))))];
}

function viewSettings() {
  return [
    h('section', { class: 'card stack' },
      h('h2', {}, 'Empates'),
      h('label', { class: 'check' },
        h('input', {
          type: 'checkbox', checked: state.settings.allowDraws,
          onchange: (e) => click(() => send('PUT', '/api/admin/settings', { allowDraws: e.target.checked }, 'Ajuste guardado'))(),
        }),
        'Permitir empates en los partidos (1 punto para cada equipo)'),
      h('button', { type: 'button', class: 'ghost', onclick: click(() => send('DELETE', '/api/admin/golden', {}, 'Puntos de oro borrados')) }, 'Borrar los puntos de oro guardados')),
    h('h2', {}, 'Cambios de alias'),
    log.length
      ? h('ul', { class: 'log' }, log.map((l) => h('li', {},
        h('span', {}, `${l.author} cambió el alias de ${l.name}: “${l.old || 'sin alias'}” por “${l.new || 'sin alias'}”`,
          h('small', {}, formatDate(l.createdAt))),
        h('button', {
          type: 'button', class: 'ghost',
          onclick: click(() => {
            const p = state.players.find((x) => x.id === l.playerId);
            return send('PUT', `/api/admin/players/${p.id}`, { ...p, alias: l.old }, 'Alias restaurado');
          }),
        }, 'Restaurar anterior'))))
      : h('p', { class: 'empty' }, 'Nadie ha cambiado ningún alias.'),
  ];
}

const VIEWS = { resultados: viewResults, jugadores: viewPlayers, fotos: viewPhotos, ajustes: viewSettings };

function render() {
  keepDrafts();
  main.replaceChildren(
    h('div', { class: 'row between' },
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Secciones del panel' },
        Object.entries(TABS).map(([id, label]) => h('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(tab === id),
          onclick: () => { tab = id; render(); },
        }, label))),
      h('button', { type: 'button', class: 'ghost', onclick: click(async () => { await api('POST', '/api/logout'); drafts.clear(); main.replaceChildren(); login(); }) }, 'Cerrar sesión')),
    h('h1', {}, TABS[tab]),
    ...VIEWS[tab]().flat(2).filter(Boolean));
}

load();
