const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

let server, base, dir, cookie;

async function call(method, url, body, auth = false) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth ? { Cookie: cookie } : {}) },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  return { status: res.status, data: await res.json(), res };
}
const state = async () => (await call('GET', '/api/state')).data;
const row = (s, teamId) => s.standings.find((r) => r.teamId === teamId);
const score = (id, scores) => call('PUT', `/api/admin/matches/${id}`, { scores }, true);
const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64');

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olimpiadas-'));
  server = createApp({ dataDir: dir, email: 'admin@test.local', password: 'secreta' });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await call('POST', '/api/login', { email: 'admin@test.local', password: 'secreta' });
  cookie = login.res.headers.get('set-cookie').split(';')[0];
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('datos iniciales: 27 personas y 31 partidos', async () => {
  const s = await state();
  assert.equal(s.players.length, 27);
  assert.equal(s.matches.length, 31);
  assert.equal(s.matches.filter((m) => m.sport === 'futbol').length, 6);
});

test('sin sesión no se puede tocar nada del admin', async () => {
  assert.equal((await call('PUT', '/api/admin/matches/1', { scores: { 1: 1, 2: 0 } })).status, 401);
  assert.equal((await call('POST', '/api/login', { email: 'admin@test.local', password: 'mal' })).status, 401);
});

test('ganar 3, empatar 1 y bolos 3-2-1-0', async () => {
  const s = await state();
  const [first, second] = s.matches;
  await score(first.id, { 1: 2, 2: 0 });
  await score(second.id, { 1: 1, 3: 1 });
  const bowling = s.matches.find((m) => m.sport === 'bolos');
  await score(bowling.id, { 1: 142, 2: 120, 3: 98, 4: 87 });
  const after = await state();
  assert.equal(row(after, 1).points, 3 + 1 + 3);
  assert.equal(row(after, 2).points, 2);
  assert.equal(row(after, 3).points, 1 + 1);
  assert.equal(row(after, 4).points, 0);
});

test('marcador a medias o negativo se rechaza; empates desactivables', async () => {
  assert.equal((await score(3, { 1: 2 })).status, 400);
  assert.equal((await score(3, { 1: -1, 4: 0 })).status, 400);
  await call('PUT', '/api/admin/settings', { allowDraws: false }, true);
  assert.equal((await score(3, { 1: 1, 4: 1 })).status, 400);
  await call('PUT', '/api/admin/settings', { allowDraws: true }, true);
});

test('punto de oro ordena a los empatados', async () => {
  // Verde 7, rosa 2, azul 2 tras las pruebas anteriores.
  assert.deepEqual((await state()).ties, [[2, 3]]);
  assert.equal((await call('PUT', '/api/admin/golden', { order: [3, 2] }, true)).status, 200);
  const s = await state();
  assert.equal(row(s, 3).position, 2);
  assert.equal(row(s, 2).position, 3);
  assert.deepEqual(s.ties, []);
});

test('alias público, fotos con autor y voto único por nombre', async () => {
  assert.equal((await call('POST', '/api/players/1/alias', { alias: 'La jefa', author: 'Javi' })).status, 200);
  assert.equal((await call('POST', '/api/players/1/alias', { alias: 'x', author: '' })).status, 400);
  assert.equal((await call('POST', '/api/matches/1/photos', { author: 'Irene', image: JPEG })).status, 200);
  assert.equal((await call('POST', '/api/matches/1/photos', { author: 'Irene', image: 'data:image/jpeg;base64,aG9sYQ==' })).status, 400);
  await call('POST', '/api/matches/1/vote', { voter: 'Adam', playerId: 1 });
  await call('POST', '/api/matches/1/vote', { voter: 'adam', playerId: 2 });
  const s = await state();
  assert.equal(s.players[0].alias, 'La jefa');
  assert.equal(s.matches[0].photos[0].author, 'Irene');
  assert.deepEqual(s.matches[0].votes, [{ playerId: 2, n: 1 }]);
});

test('las páginas cargan y no se puede salir de la carpeta pública', async () => {
  for (const url of ['/', '/admin', '/app.js', '/styles.css']) assert.equal((await fetch(base + url)).status, 200, url);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
});
