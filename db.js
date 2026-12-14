// Base de datos, datos iniciales y reglas de puntuación.
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const SPORTS = [
  { id: 'futbol', name: 'Fútbol', icon: '⚽' },
  { id: 'baloncesto', name: 'Baloncesto', icon: '🏀' },
  { id: 'prisionero', name: 'Balón prisionero', icon: '🎯' },
  { id: 'voleibol', name: 'Voleibol', icon: '🏐' },
  { id: 'beisbol', name: 'Béisbol (Wii)', icon: '⚾' },
  { id: 'bolos', name: 'Bolos (Wii)', icon: '🎳' },
];

const TEAMS = [
  { id: 1, name: 'Equipo verde', color: 'verde', players: ['Marta', 'Dani Papa', 'Lorena', 'Marcos', 'Javi', 'Irene', 'Adam', 'Pablo'] },
  { id: 2, name: 'Equipo rosa', color: 'rosa', players: ['Pablito', 'David', 'Ines', 'Dani pollito', 'Pedro', 'Hugo', 'Kayet'] },
  { id: 3, name: 'Equipo azul', color: 'azul', players: ['Arancha', 'Luki', 'Arranz', 'Dario', 'Lourdes', 'Paula'] },
  { id: 4, name: 'Equipo rojo', color: 'rojo', players: ['Mateo', 'Sofia', 'Gallego', 'Zicheng', 'Carmen', 'Julia'] },
];

const BOWLING_POINTS = [3, 2, 1, 0];

function openDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'olimpiadas.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id),
      name TEXT NOT NULL, alias TEXT NOT NULL DEFAULT '', photo TEXT);
    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY, sport TEXT NOT NULL,
      date TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS match_teams (
      match_id INTEGER NOT NULL REFERENCES matches(id), team_id INTEGER NOT NULL REFERENCES teams(id),
      score INTEGER, PRIMARY KEY (match_id, team_id));
    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY, match_id INTEGER NOT NULL REFERENCES matches(id),
      file TEXT NOT NULL, author TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS votes (
      match_id INTEGER NOT NULL REFERENCES matches(id), voter TEXT NOT NULL,
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      PRIMARY KEY (match_id, voter));
    CREATE TABLE IF NOT EXISTS alias_log (
      id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      old TEXT NOT NULL, new TEXT NOT NULL, author TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  if (!db.prepare('SELECT 1 FROM teams').get()) seed(db);
  return db;
}

function seed(db) {
  const team = db.prepare('INSERT INTO teams (id, name, color) VALUES (?, ?, ?)');
  const player = db.prepare('INSERT INTO players (team_id, name) VALUES (?, ?)');
  const match = db.prepare('INSERT INTO matches (sport) VALUES (?)');
  const side = db.prepare('INSERT INTO match_teams (match_id, team_id) VALUES (?, ?)');

  db.exec('BEGIN');
  for (const t of TEAMS) {
    team.run(t.id, t.name, t.color);
    for (const name of t.players) player.run(t.id, name);
  }
  // Liguilla: cada pareja de equipos juega una vez en cada deporte.
  for (const sport of SPORTS.filter((s) => s.id !== 'bolos')) {
    for (let a = 0; a < TEAMS.length; a++) {
      for (let b = a + 1; b < TEAMS.length; b++) {
        const id = match.run(sport.id).lastInsertRowid;
        side.run(id, TEAMS[a].id);
        side.run(id, TEAMS[b].id);
      }
    }
  }
  // Bolos: una sola partida con los cuatro equipos.
  const bowling = match.run('bolos').lastInsertRowid;
  for (const t of TEAMS) side.run(bowling, t.id);
  db.exec('COMMIT');
}

const isPlayed = (m) => m.teams.every((t) => t.score !== null);

// Puntos que da un partido ya jugado a cada equipo.
function matchPoints(match) {
  if (match.sport === 'bolos') {
    // Empate a bolos: los empatados se llevan los puntos del puesto más alto.
    return match.teams.map((t) => {
      const better = match.teams.filter((o) => o.score > t.score).length;
      return { teamId: t.teamId, points: BOWLING_POINTS[better], result: better === 0 ? 'won' : 'lost' };
    });
  }
  const [a, b] = match.teams;
  return [[a, b], [b, a]].map(([me, rival]) => {
    if (me.score > rival.score) return { teamId: me.teamId, points: 3, result: 'won' };
    if (me.score === rival.score) return { teamId: me.teamId, points: 1, result: 'drawn' };
    return { teamId: me.teamId, points: 0, result: 'lost' };
  });
}

// golden: listas de ids de equipo ordenadas, una por cada punto de oro jugado.
function computeStandings(teams, matches, golden = []) {
  const rows = teams.map((t) => ({ teamId: t.id, points: 0, played: 0, won: 0, drawn: 0, lost: 0, bySport: {} }));
  const byId = new Map(rows.map((r) => [r.teamId, r]));

  for (const m of matches.filter(isPlayed)) {
    for (const { teamId, points, result } of matchPoints(m)) {
      const row = byId.get(teamId);
      row.points += points;
      row.played += 1;
      row[result] += 1;
      row.bySport[m.sport] = (row.bySport[m.sport] || 0) + points;
    }
  }

  rows.sort((a, b) => b.points - a.points || a.teamId - b.teamId);
  const ties = [];
  const sorted = [];
  for (let i = 0; i < rows.length; ) {
    const group = rows.filter((r) => r.points === rows[i].points);
    const ids = group.map((r) => r.teamId);
    // Un punto de oro solo vale si siguen empatados exactamente los mismos equipos.
    const order = golden.find((g) => g.length === ids.length && g.every((id) => ids.includes(id)));
    if (order) group.sort((a, b) => order.indexOf(a.teamId) - order.indexOf(b.teamId));
    group.forEach((row, j) => sorted.push({ ...row, position: order ? i + j + 1 : i + 1, golden: Boolean(order) }));
    if (group.length > 1 && !order && group[0].played > 0) ties.push(ids);
    i += group.length;
  }
  return { standings: sorted, ties, finished: matches.every(isPlayed) };
}

module.exports = { SPORTS, openDb, computeStandings, matchPoints, isPlayed };
