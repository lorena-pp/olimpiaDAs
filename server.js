// Servidor sin dependencias: API, login de admin, subida de fotos y ficheros estáticos.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SPORTS, openDb, computeStandings } = require('./db');

const PUBLIC = path.join(__dirname, 'public');
const MAX_BODY = 8 * 1024 * 1024;
const SESSION_MS = 12 * 60 * 60 * 1000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// Texto corto y limpio; obligatorio salvo que se indique lo contrario.
function text(value, label, max, optional = false) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean && !optional) fail(400, `Falta ${label}.`);
  if (clean.length > max) fail(400, `${label}: máximo ${max} caracteres.`);
  return clean;
}

// Fecha y hora como las da el formulario (2027-01-15T17:00), o vacía.
function date(value) {
  const clean = text(value, 'la fecha', 16, true);
  if (clean && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean) || Number.isNaN(Date.parse(clean)))) {
    fail(400, 'La fecha no es válida. Elígela en el calendario.');
  }
  return clean;
}

// Detrás de HTTPS (directo o a través del proxy del hosting) la cookie solo viaja cifrada.
const cookie = (req, value, maxAge) => {
  const https = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  return `sesion=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${https ? '; Secure' : ''}`;
};

function createApp({ dataDir, email, password }) {
  if (!email || !password) throw new Error('Faltan ADMIN_EMAIL y ADMIN_PASSWORD');
  const uploads = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const db = openDb(dataDir);
  const sessions = new Map();
  const attempts = new Map();

  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const setting = (key, fallback) => {
    const row = one('SELECT value FROM settings WHERE key = ?', key);
    return row ? JSON.parse(row.value) : fallback;
  };
  const saveSetting = (key, value) =>
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key, JSON.stringify(value));

  const findPlayer = (id) => one('SELECT * FROM players WHERE id = ?', Number(id) || 0) || fail(404, 'Ese jugador no existe.');
  const findMatch = (id) => one('SELECT * FROM matches WHERE id = ?', Number(id) || 0) || fail(404, 'Ese partido no existe.');

  function state() {
    const teams = all('SELECT * FROM teams ORDER BY id');
    const players = all('SELECT id, team_id AS teamId, name, alias, photo FROM players ORDER BY id');
    const sides = all('SELECT match_id AS matchId, team_id AS teamId, score FROM match_teams ORDER BY team_id');
    const photos = all('SELECT id, match_id AS matchId, file, author, created_at AS createdAt FROM photos ORDER BY id DESC');
    const votes = all('SELECT match_id AS matchId, player_id AS playerId, COUNT(*) AS n FROM votes GROUP BY 1, 2');
    const matches = all('SELECT * FROM matches ORDER BY id').map((m) => ({
      ...m,
      teams: sides.filter((s) => s.matchId === m.id).map(({ teamId, score }) => ({ teamId, score })),
      photos: photos.filter((p) => p.matchId === m.id),
      votes: votes.filter((v) => v.matchId === m.id).map(({ playerId, n }) => ({ playerId, n })),
    }));

    // MVP de un partido: quien tenga más votos (si hay empate, todos ellos).
    const mvp = new Map();
    for (const m of matches) {
      const top = Math.max(0, ...m.votes.map((v) => v.n));
      for (const v of m.votes) {
        const row = mvp.get(v.playerId) || { playerId: v.playerId, awards: 0, votes: 0 };
        row.votes += v.n;
        if (v.n === top) row.awards += 1;
        mvp.set(v.playerId, row);
      }
    }

    return {
      sports: SPORTS, teams, players, matches,
      mvp: [...mvp.values()].sort((a, b) => b.awards - a.awards || b.votes - a.votes),
      settings: { allowDraws: setting('allowDraws', true) },
      ...computeStandings(teams, matches, setting('golden', [])),
    };
  }

  // Comprueba la firma del fichero: no nos fiamos del tipo que diga el navegador.
  function saveImage(dataUrl) {
    const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!match) fail(400, 'La foto tiene que ser JPG, PNG o WebP.');
    const buf = Buffer.from(match[1], 'base64');
    let ext;
    if (buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) ext = '.jpg';
    else if (buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) ext = '.png';
    else if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') ext = '.webp';
    else fail(400, 'Ese fichero no es una imagen válida.');
    const name = crypto.randomUUID() + ext;
    fs.writeFileSync(path.join(uploads, name), buf);
    return name;
  }
  const removeImage = (file) => { if (file) fs.rmSync(path.join(uploads, path.basename(file)), { force: true }); };

  const token = (req) => /(?:^|;\s*)sesion=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  const isAdmin = (req) => (sessions.get(token(req)) || 0) > Date.now();
  const same = (a, b) => crypto.timingSafeEqual(
    crypto.createHash('sha256').update(String(a)).digest(),
    crypto.createHash('sha256').update(String(b)).digest());

  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

  route('GET', /^\/api\/state$/, () => state());

  route('POST', /^\/api\/players\/(\d+)\/alias$/, ({ id, body }) => {
    const player = findPlayer(id);
    const alias = text(body.alias, 'el alias', 30, true);
    const author = text(body.author, 'tu nombre', 30);
    if (alias === player.alias) return;
    run('UPDATE players SET alias = ? WHERE id = ?', alias, id);
    run('INSERT INTO alias_log (player_id, old, new, author, created_at) VALUES (?, ?, ?, ?, ?)',
      id, player.alias, alias, author, new Date().toISOString());
  });

  route('POST', /^\/api\/matches\/(\d+)\/photos$/, ({ id, body }) => {
    findMatch(id);
    const author = text(body.author, 'tu nombre', 30);
    run('INSERT INTO photos (match_id, file, author, created_at) VALUES (?, ?, ?, ?)',
      id, saveImage(body.image), author, new Date().toISOString());
  });

  route('POST', /^\/api\/matches\/(\d+)\/vote$/, ({ id, body }) => {
    findMatch(id);
    const sides = all('SELECT team_id, score FROM match_teams WHERE match_id = ?', id);
    if (sides.some((s) => s.score === null)) fail(400, 'Se vota cuando el partido ya tiene resultado.');
    const voter = text(body.voter, 'tu nombre', 30).toLocaleLowerCase('es');
    if (!body.playerId) fail(400, 'Elige a quién votas.');
    const player = findPlayer(body.playerId);
    if (!sides.some((s) => s.team_id === player.team_id)) fail(400, 'Ese jugador no ha jugado este partido.');
    run('INSERT INTO votes (match_id, voter, player_id) VALUES (?, ?, ?) ' +
      'ON CONFLICT(match_id, voter) DO UPDATE SET player_id = excluded.player_id', id, voter, player.id);
  });

  route('POST', /^\/api\/login$/, ({ req, res, body }) => {
    const ip = req.socket.remoteAddress;
    const recent = (attempts.get(ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
    if (recent.length >= 8) fail(429, 'Demasiados intentos. Espera 10 minutos.');
    const ok = same(String(body.email).trim().toLowerCase(), email.toLowerCase()) & same(body.password, password);
    if (!ok) {
      attempts.set(ip, [...recent, Date.now()]);
      fail(401, 'El correo o la contraseña no coinciden.');
    }
    attempts.delete(ip);
    const id = crypto.randomBytes(32).toString('hex');
    sessions.set(id, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', cookie(req, id, SESSION_MS / 1000));
  });

  route('POST', /^\/api\/logout$/, ({ req, res }) => {
    sessions.delete(token(req));
    res.setHeader('Set-Cookie', cookie(req, '', 0));
  });

  // Todo lo que empieza por /api/admin exige sesión (se comprueba al despachar).
  route('GET', /^\/api\/admin\/log$/, () => all(
    'SELECT l.id, l.player_id AS playerId, p.name, l.old, l.new, l.author, l.created_at AS createdAt ' +
    'FROM alias_log l JOIN players p ON p.id = l.player_id ORDER BY l.id DESC LIMIT 50'));

  route('PUT', /^\/api\/admin\/matches\/(\d+)$/, ({ id, body }) => {
    const match = findMatch(id);
    const sides = all('SELECT team_id AS teamId FROM match_teams WHERE match_id = ?', id);
    const scores = sides.map(({ teamId }) => {
      const raw = body.scores?.[teamId];
      if (raw === '' || raw === null || raw === undefined) return null;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 9999) fail(400, 'Los marcadores son números enteros de 0 en adelante.');
      return n;
    });
    const filled = scores.filter((s) => s !== null).length;
    if (filled && filled !== scores.length) fail(400, 'Rellena el marcador de todos los equipos, o déjalos todos vacíos.');
    if (filled && match.sport !== 'bolos' && scores[0] === scores[1] && !setting('allowDraws', true)) {
      fail(400, 'Los empates están desactivados: jugad el desempate y apunta el resultado final.');
    }
    sides.forEach(({ teamId }, i) =>
      run('UPDATE match_teams SET score = ? WHERE match_id = ? AND team_id = ?', scores[i], id, teamId));
    run('UPDATE matches SET date = ?, place = ? WHERE id = ?',
      date(body.date), text(body.place, 'el lugar', 60, true), id);
  });

  function playerFields(body) {
    const teamId = Number(body.teamId);
    if (!one('SELECT 1 FROM teams WHERE id = ?', teamId)) fail(400, 'Elige un equipo.');
    return [teamId, text(body.name, 'el nombre', 40), text(body.alias, 'el alias', 30, true)];
  }

  route('POST', /^\/api\/admin\/players$/, ({ body }) => {
    run('INSERT INTO players (team_id, name, alias) VALUES (?, ?, ?)', ...playerFields(body));
  });

  route('PUT', /^\/api\/admin\/players\/(\d+)$/, ({ id, body }) => {
    const player = findPlayer(id);
    const fields = playerFields(body);
    let photo = player.photo;
    if (body.image) photo = saveImage(body.image);
    else if (body.removePhoto) photo = null;
    run('UPDATE players SET team_id = ?, name = ?, alias = ?, photo = ? WHERE id = ?', ...fields, photo, id);
    if (photo !== player.photo) removeImage(player.photo);
  });

  route('DELETE', /^\/api\/admin\/players\/(\d+)$/, ({ id }) => {
    const player = findPlayer(id);
    run('DELETE FROM players WHERE id = ?', id);
    removeImage(player.photo);
  });

  route('DELETE', /^\/api\/admin\/photos\/(\d+)$/, ({ id }) => {
    const photo = one('SELECT file FROM photos WHERE id = ?', id) || fail(404, 'Esa foto ya no está.');
    run('DELETE FROM photos WHERE id = ?', id);
    removeImage(photo.file);
  });

  route('PUT', /^\/api\/admin\/settings$/, ({ body }) => saveSetting('allowDraws', Boolean(body.allowDraws)));

  route('PUT', /^\/api\/admin\/golden$/, ({ body }) => {
    const order = Array.isArray(body.order) ? body.order.map(Number) : [];
    const { ties } = state();
    const valid = ties.some((t) => t.length === order.length && t.every((id) => order.includes(id)));
    if (!valid) fail(400, 'Esos equipos no están empatados ahora mismo.');
    const others = setting('golden', []).filter((g) => !g.some((id) => order.includes(id)));
    saveSetting('golden', [...others, order]);
  });

  route('DELETE', /^\/api\/admin\/golden$/, () => saveSetting('golden', []));

  async function readJson(req) {
    if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'Se esperaba JSON.');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) fail(413, 'La foto pesa demasiado.');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString() || '{}') || {}; } catch { return fail(400, 'JSON no válido.'); }
  }

  function serveFile(res, root, name) {
    const file = path.join(root, path.basename(name));
    const type = TYPES[path.extname(file)];
    if (!type || !fs.existsSync(file)) fail(404, 'No encontrado.');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': root === PUBLIC ? 'no-cache' : 'max-age=31536000' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    try {
      const { pathname } = new URL(req.url, 'http://local');
      if (pathname.startsWith('/api/')) {
        if (pathname.startsWith('/api/admin/') && !isAdmin(req)) fail(401, 'Tu sesión ha caducado. Vuelve a entrar.');
        for (const r of routes) {
          const found = r.method === req.method && r.pattern.exec(pathname);
          if (!found) continue;
          const body = req.method === 'GET' ? {} : await readJson(req);
          const result = r.handler({ req, res, body, id: Number(found[1]) });
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(result ?? { ok: true }));
        }
        fail(404, 'No encontrado.');
      }
      if (pathname === '/') return serveFile(res, PUBLIC, 'index.html');
      if (pathname === '/admin' || pathname === '/admin/') return serveFile(res, PUBLIC, 'admin.html');
      if (pathname.startsWith('/uploads/')) return serveFile(res, uploads, pathname);
      if (pathname.startsWith('/fonts/')) return serveFile(res, path.join(PUBLIC, 'fonts'), pathname);
      return serveFile(res, PUBLIC, pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) console.error(err);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: status === 500 ? 'Algo ha fallado en el servidor.' : err.message }));
    }
  });
  server.on('close', () => db.close());
  return server;
}

module.exports = { createApp };

if (require.main === module) {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const { ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 3000, HOST = '127.0.0.1', DATA_DIR = path.join(__dirname, 'data') } = process.env;
  createApp({ dataDir: DATA_DIR, email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).listen(PORT, HOST, () => {
    console.log(`OlimpiaDAs en http://localhost:${PORT}  (admin: http://localhost:${PORT}/admin)`);
  });
}
