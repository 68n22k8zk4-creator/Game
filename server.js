'use strict';
// ПОДОПЫТНЫЕ — сервер: раздаёт статику и ведёт лобби, раунды и логику симуляций через WebSocket
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const STATIC = new Set(['/index.html', '/game.js']); // раздаём только эти файлы из корня
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const fileCache = new Map();

function serve(req, res) {
  let url = '/';
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch (e) {}
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (url === '/' || url === '') url = '/index.html';
  if (!STATIC.has(url)) { res.writeHead(404); return res.end('404'); }
  const file = path.join(__dirname, url);
  let entry = fileCache.get(file);
  if (!entry) {
    try {
      const raw = fs.readFileSync(file);
      entry = { raw, gz: zlib.gzipSync(raw, { level: 9 }), type: MIME[path.extname(file)] || 'application/octet-stream' };
      fileCache.set(file, entry);
    } catch (e) { res.writeHead(404); return res.end('404'); }
  }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const headers = { 'Content-Type': entry.type, 'Cache-Control': url.endsWith('.html') ? 'no-cache' : 'public, max-age=600' };
  if (gz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(gz ? entry.gz : entry.raw);
}

const server = http.createServer(serve);
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024, perMessageDeflate: false });

// ---------------------------------------------------------------- симуляции
const GAMES = ['rebound', 'stable', 'debris', 'minefield', 'wrongway', 'tunnel', 'spine', 'table', 'infect'];
const MODE = { rebound: 'survive', stable: 'survive', debris: 'survive', minefield: 'race', wrongway: 'race', tunnel: 'survive', spine: 'survive', table: 'table', infect: 'infect' };
const INTRO = 8500;      // табло выбора + правила + отсчёт
const RESULT_MS = 7000;  // экран итогов раунда
const MAXP = 8;
const STABLE_TILES = 81;
const TUNNEL_SLOTS = 10;

const rooms = new Map();
let nextId = 1;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = (s, n) => String(s || '').replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : 0;
const rnd = (a, b) => a + Math.random() * (b - a);
const r2 = v => Math.round(v * 100) / 100;

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = ''; for (let i = 0; i < 4; i++) c += A[Math.random() * A.length | 0]; } while (rooms.has(c));
  return c;
}
function send(ws, m) { if (ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
function bcast(room, m) { const s = JSON.stringify(m); for (const p of room.players.values()) send(p.ws, s); }
function roomInfo(room) {
  return {
    t: 'room', code: room.code, host: room.host, state: room.state, rounds: room.rounds,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, hat: p.hat, num: p.num, score: p.score }))
  };
}

// данные, одинаковые для всех клиентов (расписания), генерируются тут
function makeData(g) {
  if (g === 'debris') {
    const crates = []; let t = 2500, k = 0;
    while (t < 86000) {
      const n = 1 + Math.min(2, k / 12 | 0);
      for (let i = 0; i < n; i++) crates.push([t + i * 350, Math.random() * 4 | 0, r2(rnd(-6, 6)), r2(9 + Math.min(8, k * 0.22) + rnd(0, 2))]);
      t += Math.max(650, 1900 - k * 45); k++;
    }
    const drops = shuffle([1, 2, 3, 4, 5, 6]).map((p, i) => [18000 + i * 10000, p]);
    return { data: { crates, drops }, dur: 90000 };
  }
  if (g === 'minefield') {
    const mines = [];
    let guard = 0;
    while (mines.length < 58 && guard++ < 5000) {
      const x = r2(rnd(-5.6, 5.6)), z = r2(rnd(-17.5, 14.5));
      if (mines.every(([mx, mz]) => (mx - x) ** 2 + (mz - z) ** 2 > 1.45 * 1.45)) mines.push([x, z]);
    }
    return { data: { mines }, dur: 75000 };
  }
  if (g === 'wrongway') {
    const barrels = []; let t = 2000, k = 0;
    while (t < 80000) { barrels.push([t, Math.random() * 4 | 0, r2(rnd(4.5, 6.5) + Math.min(3, k * 0.05))]); t += Math.max(420, 1300 - k * 22); k++; }
    return { data: { barrels }, dur: 80000 };
  }
  if (g === 'table') {
    const looks = []; let t = 3500;
    while (t < 92000) {
      const warn = Math.max(380, 750 - looks.length * 18);
      const d = rnd(1100, 2600);
      looks.push([t | 0, (t + warn) | 0, (t + warn + d) | 0]);
      t += warn + d + rnd(1300, 4200);
    }
    return { data: { looks }, dur: 95000 };
  }
  return { data: {}, dur: { rebound: 90000, stable: 100000, tunnel: 120000, spine: 160000, infect: 60000 }[g] };
}

function startMatch(room) {
  for (const p of room.players.values()) p.score = 0;
  room.playlist = [];
  while (room.playlist.length < room.rounds) {
    const bag = shuffle(GAMES.slice());
    if (room.playlist.length && bag[0] === room.playlist[room.playlist.length - 1]) bag.push(bag.shift());
    room.playlist.push(...bag);
  }
  room.playlist.length = room.rounds;
  room.roundIdx = 0;
  startRound(room);
}

function gameMsg(room, spect) {
  const G = room.game;
  const m = { t: 'game', g: G.g, startAt: G.startAt, dur: G.dur, data: G.data, order: G.ids, round: room.roundIdx + 1, rounds: room.rounds, played: room.playlist.slice(0, room.roundIdx), now: Date.now() };
  if (spect) {
    m.spect = true;
    m.dead = G.ids.filter(id => !G.alive.has(id));
    m.st = {
      tiles: [...G.tiles.entries()], mines: [...G.mines], fin: G.fin,
      wave: G.wave ? { nooks: G.wave.nooks, at: G.wave.at, claims: [...G.wave.claims.entries()] } : null,
      holder: G.holder ? { id: G.holder, at: G.boomAt } : null,
      inf: [...G.inf.keys()], prog: [...G.prog.entries()],
    };
  }
  return m;
}

function startRound(room) {
  clearTimeout(room.timer);
  const g = room.playlist[room.roundIdx];
  const { data, dur } = makeData(g);
  const ids = shuffle([...room.players.keys()]);
  const now = Date.now();
  room.game = {
    g, data, dur, ids, n: ids.length, startAt: now + INTRO, alive: new Set(ids), deaths: [],
    started: false, ending: 0, done: false,
    tiles: new Map(), nextFall: 0,                 // stable
    mines: new Set(), fin: [], finSet: new Set(),  // minefield / wrongway
    wave: null, waves: 0,                          // tunnel
    holder: null, boomAt: 0, passCd: 0, nextHolderAt: 0, // spine
    inf: new Map(),                                // infect
    eat: new Set(), prog: new Map(), nextProg: 0, winner: null, // table
  };
  room.state = 'play';
  bcast(room, gameMsg(room, false));
}

function killPlayer(room, id, kind) {
  const G = room.game;
  if (!G || G.done || !G.alive.has(id)) return;
  G.alive.delete(id);
  G.eat.delete(id);
  G.deaths.push(id);
  bcast(room, { t: 'ev', e: 'dead', id, k: kind || 'def' });
  if (G.g === 'spine' && G.holder === id) { G.holder = null; G.nextHolderAt = Date.now() + 1800; }
}

function scheduleWave(room, now) {
  const G = room.game;
  const alive = G.alive.size;
  const cnt = Math.max(1, Math.min(TUNNEL_SLOTS, alive - 1));
  const nooks = shuffle([...Array(TUNNEL_SLOTS).keys()]).slice(0, cnt);
  const at = now + Math.max(3200, 5000 - G.waves * 250);
  G.wave = { nooks, at, claims: new Map(), done: false };
  G.waves++;
  bcast(room, { t: 'ev', e: 'wave', nooks, at });
}

function newHolder(room, now) {
  const G = room.game;
  const alive = [...G.alive];
  if (!alive.length) return;
  G.holder = alive[Math.random() * alive.length | 0];
  G.boomAt = now + rnd(9000, 15000) | 0;
  G.passCd = now + 500;
  G.nextHolderAt = 0;
  bcast(room, { t: 'ev', e: 'holder', id: G.holder, at: G.boomAt });
}

function endRound(room) {
  const G = room.game;
  if (!G || G.done) return;
  const ids = G.ids.filter(id => room.players.has(id));
  const mode = MODE[G.g];
  if (mode === 'infect') {
    // в конце все заражённые погибают: позже заражён — выше место
    const infected = [...G.inf.entries()].filter(([id]) => G.alive.has(id)).sort((a, b) => a[1] - b[1]);
    for (const [id] of infected) killPlayer(room, id, 'virus');
  }
  G.done = true;
  const groups = [];
  const deadRev = G.deaths.filter(id => room.players.has(id)).reverse();
  if (mode === 'race') {
    G.fin.filter(id => room.players.has(id)).forEach(id => groups.push([id]));
    const rest = ids.filter(id => G.alive.has(id) && !G.finSet.has(id));
    if (rest.length) groups.push(rest);
    deadRev.forEach(id => groups.push([id]));
  } else if (mode === 'table') {
    const alive = ids.filter(id => G.alive.has(id)).sort((a, b) => (G.prog.get(b) || 0) - (G.prog.get(a) || 0));
    for (const id of alive) {
      const last = groups[groups.length - 1];
      if (last && Math.round(G.prog.get(last[0]) || 0) === Math.round(G.prog.get(id) || 0)) last.push(id); else groups.push([id]);
    }
    deadRev.forEach(id => groups.push([id]));
  } else {
    const alive = ids.filter(id => G.alive.has(id));
    if (alive.length) groups.push(alive);
    deadRev.forEach(id => groups.push([id]));
  }
  const PTS = [3, 2, 1];
  const pts = {};
  groups.forEach((gr, gi) => gr.forEach(id => { pts[id] = PTS[gi] || 0; room.players.get(id).score += pts[id]; }));
  const scores = {};
  for (const p of room.players.values()) scores[p.id] = p.score;
  const last = room.roundIdx + 1 >= room.rounds;
  room.state = 'result';
  bcast(room, { t: 'result', groups, pts, scores, last, g: G.g });
  room.timer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    room.roundIdx++;
    if (room.roundIdx >= room.rounds) finalScreen(room); else startRound(room);
  }, RESULT_MS);
}

function finalScreen(room) {
  room.state = 'final';
  room.game = null;
  const ranking = [...room.players.values()].sort((a, b) => b.score - a.score)
    .map(p => ({ id: p.id, name: p.name, color: p.color, hat: p.hat, num: p.num, score: p.score }));
  bcast(room, { t: 'final', ranking });
  room.timer = setTimeout(() => toLobby(room), 25000);
}

function toLobby(room) {
  clearTimeout(room.timer);
  room.state = 'lobby';
  room.game = null;
  bcast(room, roomInfo(room));
}

function tickGame(room, now) {
  const G = room.game;
  if (!G || G.done || now < G.startAt) return;
  const mode = MODE[G.g];
  if (!G.started) {
    G.started = true;
    if (G.g === 'stable') G.nextFall = now + 4000;
    if (G.g === 'tunnel') scheduleWave(room, now);
    if (G.g === 'spine') newHolder(room, now);
    if (G.g === 'infect' && G.n > 1) {
      const pool = shuffle([...G.alive]).slice(0, G.n >= 6 ? 2 : 1);
      for (const id of pool) { G.inf.set(id, now); bcast(room, { t: 'ev', e: 'inf', id }); }
    }
  }
  // логика конкретных симуляций
  if (G.g === 'stable' && now >= G.nextFall && G.tiles.size < STABLE_TILES) {
    const free = [...Array(STABLE_TILES).keys()].filter(i => !G.tiles.has(i));
    const i = free[Math.random() * free.length | 0];
    const at = now + 900;
    G.tiles.set(i, at);
    bcast(room, { t: 'ev', e: 'tile', i, at });
    G.nextFall = now + Math.max(350, 1400 - (now - G.startAt) / 60);
  }
  if (G.g === 'tunnel' && G.wave && !G.wave.done && now >= G.wave.at + 1800) {
    G.wave.done = true;
    if (G.alive.size > (G.n > 1 ? 1 : 0) && G.waves < 8) setTimeout(() => { if (room.game === G && !G.done) scheduleWave(room, Date.now()); }, 1000);
    else if (!G.ending) G.ending = now + 800;
  }
  if (G.g === 'spine') {
    if (G.holder && now >= G.boomAt) { const h = G.holder; G.holder = null; killPlayer(room, h, 'spine'); G.nextHolderAt = now + 1800; }
    if (!G.holder && G.nextHolderAt && now >= G.nextHolderAt && G.alive.size > (G.n > 1 ? 1 : 0)) newHolder(room, now);
  }
  if (G.g === 'table') {
    const rel = now - G.startAt;
    const look = G.data.looks.find(l => rel >= l[1] + 130 && rel < l[2]);
    for (const id of [...G.eat]) {
      if (!G.alive.has(id)) continue;
      if (look) { killPlayer(room, id, 'shot'); continue; }
      const v = Math.min(100, (G.prog.get(id) || 0) + 1.05);
      G.prog.set(id, v);
      if (v >= 100 && !G.winner) { G.winner = id; G.ending = now + 1500; G.eat.clear(); }
    }
    if (now >= G.nextProg) { G.nextProg = now + 300; bcast(room, { t: 'ev', e: 'prog', p: [...G.prog.entries()].map(([k, v]) => [k, Math.round(v)]) }); }
  }
  if (!G.ending) {
    const lone = G.n > 1 ? 1 : 0;
    let over = false;
    if (mode === 'survive') over = G.alive.size <= lone;
    else if (mode === 'race') over = [...G.alive].every(id => G.finSet.has(id));
    else if (mode === 'table') over = G.alive.size <= lone;
    else if (mode === 'infect') over = G.n > 1 && [...G.alive].every(id => G.inf.has(id));
    if (over) G.ending = now + 1600;
    else if (now >= G.startAt + G.dur) G.ending = now + 300;
  } else if (now >= G.ending) endRound(room);
}

function leave(p) {
  const room = p.room;
  if (!room) return;
  p.room = null;
  if (room.game && room.state === 'play') killPlayer(room, p.id, 'left');
  room.players.delete(p.id);
  if (!room.players.size) { clearTimeout(room.timer); rooms.delete(room.code); return; }
  if (room.host === p.id) room.host = room.players.keys().next().value;
  bcast(room, { t: 'ev', e: 'left', id: p.id });
  bcast(room, roomInfo(room));
}

function addPlayer(room, p, m) {
  p.name = clean(m.name, 14) || ('Субъект ' + p.id);
  p.color = Math.max(0, Math.min(9, m.color | 0));
  p.hat = Math.max(0, Math.min(5, m.hat | 0));
  const used = new Set([...room.players.values()].map(q => q.num));
  do { p.num = 1 + (Math.random() * 98 | 0); } while (used.has(p.num));
  p.score = 0; p.st = [0, 0, 0, 0, 0]; p.dirty = false;
  p.room = room;
  room.players.set(p.id, p);
  send(p.ws, { t: 'joined', id: p.id, code: room.code });
  bcast(room, roomInfo(room));
  if (room.state === 'play' && room.game) send(p.ws, gameMsg(room, true));
}

wss.on('connection', ws => {
  const p = { id: nextId++, ws, room: null };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    const room = p.room;
    const G = room && room.game;
    const now = Date.now();
    const live = G && !G.done && now >= G.startAt - 300 && G.alive.has(p.id);
    switch (m.t) {
      case 'ping': send(ws, { t: 'pong', c: m.c, s: now }); break;
      case 'create': {
        if (room) return;
        const r = { code: makeCode(), players: new Map(), host: p.id, state: 'lobby', rounds: 5, timer: null, game: null };
        rooms.set(r.code, r);
        addPlayer(r, p, m);
        break;
      }
      case 'join': {
        if (room) return;
        const r = rooms.get(clean(m.code, 4).toUpperCase());
        if (!r) return send(ws, { t: 'err', msg: 'Лобби не найдено' });
        if (r.players.size >= MAXP) return send(ws, { t: 'err', msg: 'Лобби заполнено (макс. ' + MAXP + ')' });
        addPlayer(r, p, m);
        break;
      }
      case 'rounds':
        if (room && room.host === p.id && room.state === 'lobby') { room.rounds = Math.max(1, Math.min(20, m.n | 0)); bcast(room, roomInfo(room)); }
        break;
      case 'start':
        if (room && room.host === p.id && room.state === 'lobby') startMatch(room);
        break;
      case 'lobby':
        if (room && room.host === p.id && room.state !== 'lobby') toLobby(room);
        break;
      case 's':
        if (room && Array.isArray(m.p) && m.p.length === 5) { p.st = m.p.map(num); p.dirty = true; }
        break;
      case 'die':
        if (room && room.state === 'play' && live && !G.finSet.has(p.id)) killPlayer(room, p.id, clean(m.k, 10));
        break;
      case 'tile': {
        if (!live || G.g !== 'stable') return;
        const i = m.i | 0;
        if (i < 0 || i >= STABLE_TILES || G.tiles.has(i) || now < G.startAt) return;
        const at = now + 550;
        G.tiles.set(i, at);
        bcast(room, { t: 'ev', e: 'tile', i, at });
        break;
      }
      case 'mine': {
        if (!live || G.g !== 'minefield') return;
        const i = m.i | 0;
        if (i < 0 || i >= G.data.mines.length || G.mines.has(i)) return;
        G.mines.add(i);
        bcast(room, { t: 'ev', e: 'mine', i, by: p.id });
        break;
      }
      case 'fin':
        if (!live || MODE[G.g] !== 'race' || G.finSet.has(p.id)) return;
        G.finSet.add(p.id); G.fin.push(p.id);
        bcast(room, { t: 'ev', e: 'fin', id: p.id, place: G.fin.length });
        break;
      case 'nook': {
        if (!live || G.g !== 'tunnel' || !G.wave || G.wave.done) return;
        const s = m.i | 0;
        if (!G.wave.nooks.includes(s) || G.wave.claims.has(s)) return;
        for (const v of G.wave.claims.values()) if (v === p.id) return;
        G.wave.claims.set(s, p.id);
        bcast(room, { t: 'ev', e: 'claim', i: s, id: p.id });
        break;
      }
      case 'eat':
        if (!live || G.g !== 'table' || G.winner) return;
        if (m.v) G.eat.add(p.id); else G.eat.delete(p.id);
        break;
      case 'hit': {
        if (!room) return;
        const tgt = room.players.get(m.id | 0);
        if (!tgt || tgt === p) return;
        let dx = num(m.dx), dz = num(m.dz);
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        if (G && G.g === 'table') return;
        bcast(room, { t: 'ev', e: 'hit', by: p.id, id: tgt.id, dx: +dx.toFixed(3), dz: +dz.toFixed(3) });
        if (live && G.alive.has(tgt.id)) {
          if (G.g === 'spine' && G.holder === p.id && now >= G.passCd) {
            G.holder = tgt.id; G.passCd = now + 700;
            bcast(room, { t: 'ev', e: 'holder', id: tgt.id, at: G.boomAt });
          }
          if (G.g === 'infect' && G.inf.has(p.id) && !G.inf.has(tgt.id)) {
            G.inf.set(tgt.id, now);
            bcast(room, { t: 'ev', e: 'inf', id: tgt.id, by: p.id });
          }
        }
        break;
      }
      case 'emote':
        if (room) bcast(room, { t: 'ev', e: 'emote', id: p.id, k: Math.max(0, Math.min(5, m.k | 0)) });
        break;
    }
  });
  ws.on('close', () => leave(p));
  ws.on('error', () => {});
});

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) if (room.state === 'play') tickGame(room, now);
}, 100);

setInterval(() => {
  for (const room of rooms.values()) {
    const list = [];
    for (const p of room.players.values()) if (p.dirty) { list.push([p.id, ...p.st]); p.dirty = false; }
    if (list.length) bcast(room, { t: 'ss', s: list });
  }
}, 66);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  }
}, 25000);

server.listen(PORT, () => console.log('Сервер запущен на порту ' + PORT));
