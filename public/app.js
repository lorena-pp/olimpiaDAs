// Vista general.
import { h, api, toast, shrink, teamOf, sportOf, isPlayed, formatDate, avatar, dialog, onSubmit } from './common.js';

const main = document.getElementById('main');
let state;
let snapshot = '';
let sportFilter = 'todos';
let openMatch = null; // { id, body }

const myName = () => localStorage.getItem('nombre') || '';
const nameField = (label) => h('label', {}, label,
  h('input', { name: 'author', required: true, maxlength: 30, autocomplete: 'nickname', value: myName() }));

async function refresh() {
  const next = await api('GET', '/api/state');
  const text = JSON.stringify(next);
  if (text === snapshot) return;
  snapshot = text;
  state = next;
  render();
  if (openMatch) fillMatch();
}

// ---------- Clasificación: la pista ----------
function track() {
  const best = Math.max(...state.standings.map((r) => r.points));
  const scale = Math.max(12, best * 1.1);
  const medals = ['🥇', '🥈', '🥉', '🐢'];
  const anyPlayed = best > 0;
  return h('ol', { class: 'track', 'aria-label': 'Clasificación' },
    state.standings.map((row, i) => {
      const team = teamOf(state, row.teamId);
      const runner = h('span', { class: 'runner', 'aria-hidden': 'true' }, anyPlayed ? medals[row.position - 1] : '🏃');
      const lane = h('div', { class: 'lane' }, runner);
      lane.style.setProperty('--progress', row.points / scale);
      return h('li', { class: `lane-row ${team.color}` },
        h('span', { class: 'position' }, `${row.position}º`),
        h('span', { class: 'team-name' }, team.name, row.golden ? ' ✨' : ''),
        lane,
        h('span', { class: 'points' }, h('strong', {}, String(row.points)), ' pts'));
    }));
}

function headline() {
  const [first, second] = state.standings;
  if (first.points === 0) return 'Todo el mundo sigue en la línea de salida';
  if (first.points === second.points && !first.golden) return 'Empate en cabeza, que alguien haga algo';
  const name = teamOf(state, first.teamId).name.toLowerCase();
  return state.finished ? `¡El ${name} gana las OlimpiaDAs!` : `Manda el ${name}`;
}

function viewRanking() {
  const upcoming = state.matches.filter((m) => !isPlayed(m) && m.date)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  const played = state.matches.filter(isPlayed).length;
  return [
    h('h1', {}, headline()),
    h('p', { class: 'lead' }, `${played} de ${state.matches.length} partidos jugados. Ganar suma 3, empatar 1.`),
    track(),
    state.finished && state.ties.length
      ? h('p', { class: 'golden' }, '✨ Hay empate a puntos: toca jugar el punto de oro.') : null,
    h('h2', {}, 'Las cuentas'),
    h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Tabla de puntos' },
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col' }, 'Equipo'),
          [['J', 'Jugados'], ['G', 'Ganados'], ['E', 'Empatados'], ['P', 'Perdidos']]
            .map(([s, long]) => h('th', { scope: 'col' }, h('abbr', { title: long }, s))),
          state.sports.map((s) => h('th', { scope: 'col' }, h('span', { role: 'img', 'aria-label': s.name, title: s.name }, s.icon))),
          h('th', { scope: 'col' }, 'Total'))),
        h('tbody', {}, state.standings.map((r) => h('tr', {},
          h('th', { scope: 'row' }, h('span', { class: `dot ${teamOf(state, r.teamId).color}` }), teamOf(state, r.teamId).name),
          [r.played, r.won, r.drawn, r.lost].map((n) => h('td', {}, String(n))),
          state.sports.map((s) => h('td', {}, String(r.bySport[s.id] ?? '–'))),
          h('td', {}, h('strong', {}, String(r.points)))))))),
    h('h2', {}, 'Lo próximo'),
    upcoming.length
      ? h('div', { class: 'matches' }, upcoming.map(matchCard))
      : h('p', { class: 'empty' }, 'Todavía no hay fechas. En cuanto se sepan, aparecerán aquí.'),
  ];
}

// ---------- Partidos ----------
function matchCard(m) {
  const sport = sportOf(state, m.sport);
  const played = isPlayed(m);
  const teams = m.sport === 'bolos' && played ? [...m.teams].sort((a, b) => b.score - a.score) : m.teams;
  const top = Math.max(...teams.map((t) => t.score ?? 0));
  return h('button', { class: 'match', type: 'button', onclick: () => showMatch(m.id) },
    h('span', { class: 'match-sport' }, `${sport.icon} ${sport.name}`),
    teams.map((t) => {
      const team = teamOf(state, t.teamId);
      return h('span', { class: `side ${team.color}${played && t.score === top ? ' winner' : ''}` },
        h('span', {}, team.name),
        h('strong', {}, played ? String(t.score) : '–'));
    }),
    h('span', { class: 'match-meta' },
      h('span', {}, [formatDate(m.date), m.place].filter(Boolean).join(', ') || (played ? 'Jugado' : 'Sin fecha todavía')),
      m.photos.length ? h('span', {}, `📸 ${m.photos.length}`) : null));
}

function viewMatches() {
  const list = state.matches.filter((m) => sportFilter === 'todos' || m.sport === sportFilter);
  return [
    h('h1', {}, 'Partidos'),
    h('p', { class: 'lead' }, 'Toca un partido para subir fotos o votar al MVP.'),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar por deporte' },
      [{ id: 'todos', name: 'Todos', icon: '🏟️' }, ...state.sports].map((s) =>
        h('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(sportFilter === s.id),
          onclick: () => { sportFilter = s.id; render(); },
        }, `${s.icon} ${s.name}`))),
    h('div', { class: 'matches' }, list.map(matchCard)),
  ];
}

function showMatch(id) {
  const m = state.matches.find((x) => x.id === id);
  const sport = sportOf(state, m.sport);
  const body = h('div', {});
  const el = dialog(`${sport.icon} ${sport.name}`, body);
  el.addEventListener('close', () => { openMatch = null; });

  // Los formularios se crean una sola vez para no borrar lo escrito al refrescar.
  const summary = h('div', {});
  const gallery = h('div', {});
  const votes = h('div', {});

  const upload = h('form', {
    class: 'stack',
    onsubmit: onSubmit(async (data, form) => {
      const files = [...form.elements.photo.files];
      const author = data.get('author').trim();
      localStorage.setItem('nombre', author);
      for (const file of files) {
        await api('POST', `/api/matches/${id}/photos`, { author, image: await shrink(file) });
      }
      form.elements.photo.value = '';
      toast(files.length > 1 ? 'Fotos subidas' : 'Foto subida');
      await refresh();
    }),
  },
  h('h3', {}, 'Sube tus fotos'),
  nameField('Tu nombre'),
  h('label', {}, 'Fotos', h('input', { name: 'photo', type: 'file', accept: 'image/*', multiple: true, required: true })),
  h('button', { type: 'submit' }, 'Subir fotos'));

  const players = state.players.filter((p) => m.teams.some((t) => t.teamId === p.teamId));
  const voteForm = h('form', {
    class: 'stack',
    onsubmit: onSubmit(async (data) => {
      const voter = data.get('author').trim();
      localStorage.setItem('nombre', voter);
      await api('POST', `/api/matches/${id}/vote`, { voter, playerId: Number(data.get('player')) });
      toast('Voto guardado');
      await refresh();
    }),
  },
  nameField('Tu nombre'),
  h('label', {}, 'MVP',
    h('select', { name: 'player', required: true },
      h('option', { value: '' }, 'Elige a quien lo ha petado'),
      m.teams.map((t) => h('optgroup', { label: teamOf(state, t.teamId).name },
        players.filter((p) => p.teamId === t.teamId).map((p) =>
          h('option', { value: p.id }, p.alias ? `${p.name} (${p.alias})` : p.name)))))),
  h('button', { type: 'submit' }, 'Votar'));

  body.append(summary, h('h3', {}, 'MVP del partido'), votes, voteForm, gallery, upload);
  openMatch = { id, summary, gallery, votes, voteForm };
  fillMatch();
}

function fillMatch() {
  const { id, summary, gallery, votes, voteForm } = openMatch;
  const m = state.matches.find((x) => x.id === id);
  const played = isPlayed(m);
  summary.replaceChildren(
    ...m.teams.map((t) => h('p', { class: `side ${teamOf(state, t.teamId).color}` },
      h('span', {}, teamOf(state, t.teamId).name), h('strong', {}, played ? String(t.score) : '–'))),
    h('p', { class: 'muted' }, [formatDate(m.date), m.place].filter(Boolean).join(', ') || 'Fecha y lugar por decidir'));

  voteForm.hidden = !played;
  const ranking = [...m.votes].sort((a, b) => b.n - a.n).slice(0, 3);
  votes.replaceChildren(ranking.length
    ? h('ul', { class: 'plain' }, ranking.map((v) =>
      h('li', {}, `${state.players.find((p) => p.id === v.playerId).name}: ${v.n} ${v.n === 1 ? 'voto' : 'votos'}`)))
    : h('p', { class: 'muted' }, played ? 'Nadie ha votado aún. Estrena la urna.' : 'La votación se abre cuando haya resultado.'));

  gallery.replaceChildren(
    h('h3', {}, 'Fotos del partido'),
    m.photos.length
      ? h('div', { class: 'gallery' }, m.photos.map(photo))
      : h('p', { class: 'muted' }, 'Sin pruebas gráficas todavía.'));
}

function photo(p) {
  const img = h('img', { src: `/uploads/${p.file}`, alt: `Foto subida por ${p.author}`, loading: 'lazy' });
  return h('figure', {},
    h('a', { href: `/uploads/${p.file}`, target: '_blank', rel: 'noopener' }, img),
    h('figcaption', {}, `Subida por ${p.author}`));
}

// ---------- Equipos ----------
function editAlias(player) {
  const el = dialog(`Alias de ${player.name}`,
    h('form', {
      class: 'stack',
      onsubmit: onSubmit(async (data) => {
        localStorage.setItem('nombre', data.get('author').trim());
        await api('POST', `/api/players/${player.id}/alias`, { alias: data.get('alias'), author: data.get('author') });
        el.close();
        toast('Alias guardado');
        await refresh();
      }),
    },
    h('label', {}, 'Nuevo alias', h('input', { name: 'alias', maxlength: 30, value: player.alias, autofocus: true })),
    nameField('Tu nombre (para saber quién ha sido)'),
    h('button', { type: 'submit' }, 'Guardar alias')));
}

function viewTeams() {
  return [
    h('h1', {}, 'Equipos'),
    h('p', { class: 'lead' }, `${state.players.length} atletas de élite (según ellos). Los alias los puede cambiar cualquiera.`),
    state.teams.map((t) => {
      const players = state.players.filter((p) => p.teamId === t.id);
      return h('section', { class: `team ${t.color}` },
        h('h2', {}, t.name, h('small', {}, ` ${players.length} personas`)),
        h('ul', { class: 'players' }, players.map((p) => h('li', {},
          avatar(state, p),
          h('span', { class: 'player-name' }, p.name),
          h('span', { class: 'alias' }, p.alias ? `“${p.alias}”` : 'sin alias'),
          h('button', { type: 'button', class: 'ghost', onclick: () => editAlias(p), 'aria-label': `Cambiar alias de ${p.name}` }, 'Cambiar alias')))));
    }),
  ];
}

// ---------- Muro de fotos y MVP ----------
function viewPhotos() {
  const photos = state.matches.flatMap((m) => m.photos.map((p) => ({ ...p, match: m }))).sort((a, b) => b.id - a.id);
  return [
    h('h1', {}, 'Muro de fotos'),
    h('p', { class: 'lead' }, 'Todas las fotos de todos los partidos. Para subir una, entra en su partido.'),
    photos.length
      ? h('div', { class: 'gallery wall' }, photos.map((p) => {
        const figure = photo(p);
        const sport = sportOf(state, p.match.sport);
        figure.querySelector('figcaption').append(
          h('button', { type: 'button', class: 'link', onclick: () => showMatch(p.match.id) }, `Ver ${sport.icon} ${sport.name}`));
        return figure;
      }))
      : h('p', { class: 'empty' }, 'El muro está en blanco. Ve a Partidos y sube la primera foto.'),
  ];
}

function viewMvp() {
  return [
    h('h1', {}, 'Ranking de MVPs'),
    h('p', { class: 'lead' }, 'Cuenta cuántos partidos ha ganado cada uno como MVP. Desempatan los votos totales.'),
    state.mvp.length
      ? h('ol', { class: 'mvp' }, state.mvp.map((row) => {
        const p = state.players.find((x) => x.id === row.playerId);
        return h('li', {}, avatar(state, p),
          h('span', {}, h('strong', {}, p.name), p.alias ? ` “${p.alias}”` : '', h('small', {}, teamOf(state, p.teamId).name)),
          h('span', {}, `${row.awards} MVP, ${row.votes} ${row.votes === 1 ? 'voto' : 'votos'}`));
      }))
      : h('p', { class: 'empty' }, 'Aún no hay votos. Se vota dentro de cada partido jugado.'),
  ];
}

const VIEWS = { clasificacion: viewRanking, partidos: viewMatches, equipos: viewTeams, fotos: viewPhotos, mvp: viewMvp };
const current = () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'clasificacion');

function render() {
  if (!state) return;
  const view = current();
  // Al redibujar, el teclado vuelve al mismo botón.
  const focused = main.contains(document.activeElement) ? document.activeElement.textContent : null;
  main.replaceChildren(...VIEWS[view]().flat().filter(Boolean));
  if (focused) [...main.querySelectorAll('button')].find((b) => b.textContent === focused)?.focus({ preventScroll: true });
  for (const link of document.querySelectorAll('nav a')) {
    link.toggleAttribute('aria-current', link.hash === `#${view}`);
  }
}

document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); main.focus(); });
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});
refresh().catch((err) => main.replaceChildren(h('p', { class: 'empty' }, `${err.message} Recarga la página.`)));
setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 10000);
