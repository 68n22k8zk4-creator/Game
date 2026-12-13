// ПОДОПЫТНЫЕ — клиент (Three.js)
import * as THREE from 'three';

// ================================================================ утилиты
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const isTouch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = s => { s = Math.max(0, Math.ceil(s)); return (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); };
function angLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * t; }
const hex = c => '#' + c.toString(16).padStart(6, '0');
const pad2 = n => String(n).padStart(2, '0');

// приглушённые цвета комбинезонов
const PALETTE = [0x8c3a2a, 0x5f6236, 0x45545f, 0x97772f, 0xb3a993, 0x5a2833, 0x3b5750, 0xa3562b, 0x38383b, 0x75664f];
const HEADS = ['Лысый', 'Мешок', 'Противогаз', 'Сварщик', 'Ведро', 'Скотч'];
const EMOJI = ['😂', '😡', '👍', '💀', '🔥', '🫡'];
const SKIN = 0xc9b49a;
const GAMES = [
  { id: 'rebound', name: 'ОТСКОК', ic: '✱' },
  { id: 'stable', name: 'ТВЁРДАЯ ПОЧВА', ic: '▦' },
  { id: 'debris', name: 'ОБЛОМКИ', ic: '▣' },
  { id: 'minefield', name: 'МИННОЕ ПОЛЕ', ic: '✹' },
  { id: 'wrongway', name: 'НЕ ТУДА', ic: '⇊' },
  { id: 'tunnel', name: 'ТОННЕЛЬ', ic: '◫' },
  { id: 'spine', name: 'ХРЕБЕТ', ic: '☍' },
  { id: 'table', name: 'ЗА СТОЛОМ', ic: '⋔' },
  { id: 'infect', name: 'ЗАРАЗА', ic: '✚' },
];

// ================================================================ сеть
let ws = null, myId = null, roomCode = null, offset = 0, bestRtt = 1e9;
const serverNow = () => Date.now() + offset;
function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function connect() {
  return new Promise((res, rej) => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(proto + '://' + location.host);
    ws.onopen = () => { for (let i = 0; i < 5; i++) setTimeout(() => send({ t: 'ping', c: Date.now() }), i * 120); res(); };
    ws.onerror = () => rej();
    ws.onclose = () => { if (myId) $('#conn').classList.remove('hide'); };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } onMsg(m); };
  });
}
setInterval(() => send({ t: 'ping', c: Date.now() }), 10000);

// ================================================================ рендер (низкое разрешение + пиксели = ретро и быстро)
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(1);
const MAX_H = isTouch ? 400 : 540, MIN_H = 220;
let renderH = MAX_H;
const scene = new THREE.Scene();
const BG = 0x0a0908;
scene.background = new THREE.Color(BG);
scene.fog = new THREE.Fog(BG, 25, 70);
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 200);
function resize() {
  const w = innerWidth, h = innerHeight, s = Math.min(1, renderH / h);
  renderer.setSize(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)), false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  $('#rotate').classList.toggle('hide', !(isTouch && h > w && mode === 'game'));
}
addEventListener('resize', resize);

scene.add(new THREE.HemisphereLight(0x8f8a80, 0x1c1612, 1.25));
const sun = new THREE.DirectionalLight(0xffdcb4, 1.9);
sun.position.set(-5, 14, 8);
scene.add(sun);

// зерно поверх картинки
(function grain() {
  const c = $('#grain'); c.width = c.height = 128;
  const g = c.getContext('2d'), d = g.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255 | 0; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
})();

// ---------- грязные текстуры низкого разрешения
function pixTex(w, h, draw, noiseAmt = 22) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  if (noiseAmt) {
    const d = g.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) { const r = (Math.random() - 0.5) * noiseAmt; d.data[i] += r; d.data[i + 1] += r; d.data[i + 2] += r; }
    g.putImageData(d, 0, 0);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  return t;
}
const stains = (g, w, h, n, col) => { for (let i = 0; i < n; i++) { g.fillStyle = col; g.globalAlpha = rand(0.08, 0.3); g.beginPath(); g.arc(rand(0, w), rand(0, h), rand(2, w / 5), 0, 7); g.fill(); } g.globalAlpha = 1; };
const TEX = {
  concrete: pixTex(64, 64, (g, w, h) => { g.fillStyle = '#55514b'; g.fillRect(0, 0, w, h); stains(g, w, h, 14, '#2c2924'); g.strokeStyle = '#3a3631'; g.lineWidth = 1; g.beginPath(); g.moveTo(8, 0); g.lineTo(20, 30); g.lineTo(14, 64); g.stroke(); g.strokeRect(0.5, 0.5, w - 1, h - 1); }, 28),
  metal: pixTex(64, 64, (g, w, h) => { g.fillStyle = '#45484b'; g.fillRect(0, 0, w, h); stains(g, w, h, 8, '#6b3a1e'); g.strokeStyle = '#2a2c2e'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2); g.fillStyle = '#25272a'; for (const [x, y] of [[5, 5], [59, 5], [5, 59], [59, 59]]) g.fillRect(x - 1, y - 1, 3, 3); }, 20),
  hazard: pixTex(32, 8, (g, w, h) => { g.fillStyle = '#8a742b'; g.fillRect(0, 0, w, h); g.fillStyle = '#181715'; for (let x = -16; x < w + 16; x += 8) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 4, 0); g.lineTo(x + 4 - h, h); g.lineTo(x - h, h); g.fill(); } }, 26),
  dirt: pixTex(64, 64, (g, w, h) => { g.fillStyle = '#4a3d2e'; g.fillRect(0, 0, w, h); stains(g, w, h, 30, '#2a2218'); stains(g, w, h, 10, '#6a5a44'); }, 34),
  belt: pixTex(32, 32, (g, w, h) => { g.fillStyle = '#232220'; g.fillRect(0, 0, w, h); g.fillStyle = '#3a3835'; for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 2); g.fillStyle = '#121110'; g.fillRect(0, 0, 1, h); g.fillRect(w - 1, 0, 1, h); }, 16),
  wood: pixTex(64, 32, (g, w, h) => { g.fillStyle = '#5a3f2a'; g.fillRect(0, 0, w, h); g.fillStyle = '#3e2a1b'; for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 1); stains(g, w, h, 6, '#2a1a10'); }, 26),
  grate: pixTex(32, 32, (g, w, h) => { g.fillStyle = '#3d3f42'; g.fillRect(0, 0, w, h); g.fillStyle = '#141414'; for (let y = 2; y < h; y += 6) for (let x = 2; x < w; x += 6) g.fillRect(x, y, 3, 3); }, 18),
  tile: pixTex(32, 32, (g, w, h) => { g.fillStyle = '#9b988f'; g.fillRect(0, 0, w, h); g.fillStyle = '#5e5b54'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h); g.fillRect(0, h / 2, w, 1); g.fillRect(w / 2, 0, 1, h); stains(g, w, h, 5, '#5a4a32'); }, 22),
  rust: pixTex(32, 32, (g, w, h) => { g.fillStyle = '#5b3a24'; g.fillRect(0, 0, w, h); stains(g, w, h, 10, '#2e1d12'); stains(g, w, h, 6, '#8a5530'); }, 30),
  sack: pixTex(16, 16, (g, w, h) => { g.fillStyle = '#8a7354'; g.fillRect(0, 0, w, h); g.fillStyle = '#6e5a40'; for (let i = 0; i < w; i += 2) g.fillRect(i, 0, 1, h); }, 30),
};
const shared = o => { o.userData.shared = true; return o; };
function matTex(t, rx, ry, extra) { const c = t.clone(); c.needsUpdate = true; c.repeat.set(rx, ry); return new THREE.MeshLambertMaterial(Object.assign({ map: c }, extra || {})); }
const MAT = {
  dark: shared(new THREE.MeshLambertMaterial({ color: 0x1a1816 })),
  steel: shared(new THREE.MeshLambertMaterial({ color: 0x7a7c80 })),
  rubber: shared(new THREE.MeshLambertMaterial({ color: 0x222222 })),
  skin: shared(new THREE.MeshLambertMaterial({ color: SKIN })),
  eye: shared(new THREE.MeshBasicMaterial({ color: 0x0c0a09 })),
  glass: shared(new THREE.MeshBasicMaterial({ color: 0x3d4a3f })),
  blood: shared(new THREE.MeshLambertMaterial({ color: 0x5e0b0b })),
  red: shared(new THREE.MeshBasicMaterial({ color: 0xd2261b })),
  green: shared(new THREE.MeshBasicMaterial({ color: 0x5fd24a })),
  amber: shared(new THREE.MeshBasicMaterial({ color: 0xe0a030 })),
  lamp: shared(new THREE.MeshBasicMaterial({ color: 0xffe3a8 })),
  glowRed: shared(new THREE.MeshBasicMaterial({ color: 0xd2261b, transparent: true, opacity: 0.3, depthWrite: false })),
  glowGreen: shared(new THREE.MeshBasicMaterial({ color: 0x6fe04a, transparent: true, opacity: 0.22, depthWrite: false })),
  shadow: shared(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
  splat: shared(new THREE.MeshBasicMaterial({ color: 0x3e0606, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 })),
  hazard: shared(matTex(TEX.hazard, 1, 1)),
  rust: shared(matTex(TEX.rust, 1, 1)),
  sack: shared(matTex(TEX.sack, 1, 1)),
};

// ---------- фон: тёмный цех, колонны, трубы, печь внизу
(function buildEnv() {
  const env = new THREE.Group();
  const m = new THREE.Matrix4();
  const n = 18;
  const pillars = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 70, 3), MAT.dark, n);
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, r = 34 + (i % 3) * 6; m.makeTranslation(Math.sin(a) * r, -6, Math.cos(a) * r); pillars.setMatrixAt(i, m); }
  const pipes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.6, 0.6, 90, 8), MAT.rust, 6);
  for (let i = 0; i < 6; i++) { m.makeRotationZ(Math.PI / 2); m.premultiply(new THREE.Matrix4().makeRotationY(i * 0.55)); m.setPosition(0, 16 + i * 2.2, -20 + i * 6); pipes.setMatrixAt(i, m); }
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.2, 2.5), MAT.lamp, 8);
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; m.makeTranslation(Math.sin(a) * 28, 14, Math.cos(a) * 28); lamps.setMatrixAt(i, m); }
  env.add(pillars, pipes, lamps);
  const pit = new THREE.Mesh(new THREE.CircleGeometry(90, 24), new THREE.MeshBasicMaterial({ color: 0x4a1405 }));
  pit.rotation.x = -Math.PI / 2; pit.position.y = -40; env.add(pit);
  scene.add(env);
})();

// ================================================================ подопытные (персонажи)
const SG = {
  torso: new THREE.BoxGeometry(0.5, 0.58, 0.3), hips: new THREE.BoxGeometry(0.46, 0.2, 0.27),
  head: new THREE.BoxGeometry(0.32, 0.38, 0.33), eye: new THREE.BoxGeometry(0.06, 0.045, 0.02), mouth: new THREE.BoxGeometry(0.12, 0.025, 0.02),
  arm: new THREE.BoxGeometry(0.12, 0.48, 0.12), hand: new THREE.BoxGeometry(0.11, 0.11, 0.11),
  leg: new THREE.BoxGeometry(0.16, 0.52, 0.17), boot: new THREE.BoxGeometry(0.18, 0.11, 0.26),
  sack: new THREE.BoxGeometry(0.4, 0.47, 0.39), tie: new THREE.BoxGeometry(0.3, 0.05, 0.3),
  mask: new THREE.BoxGeometry(0.35, 0.41, 0.36), filter: new THREE.CylinderGeometry(0.09, 0.11, 0.16, 8).rotateX(Math.PI / 2), goggle: new THREE.CylinderGeometry(0.07, 0.07, 0.04, 8).rotateX(Math.PI / 2),
  weld: new THREE.BoxGeometry(0.38, 0.44, 0.12), visor: new THREE.BoxGeometry(0.26, 0.08, 0.02),
  bucket: new THREE.CylinderGeometry(0.24, 0.2, 0.46, 10), tape: new THREE.BoxGeometry(0.35, 0.07, 0.36),
  plate: new THREE.PlaneGeometry(0.2, 0.13), gun: new THREE.BoxGeometry(0.07, 0.1, 0.32),
  shadow: new THREE.CircleGeometry(0.42, 12).rotateX(-Math.PI / 2),
};
Object.values(SG).forEach(shared);
const suitMats = new Map();
function suitMat(i) { if (!suitMats.has(i)) suitMats.set(i, shared(new THREE.MeshLambertMaterial({ color: PALETTE[i] ?? 0x555555 }))); return suitMats.get(i); }
const plateTex = new Map();
function plateMat(n) {
  if (!plateTex.has(n)) {
    const t = pixTex(20, 13, (g, w, h) => { g.fillStyle = '#d8d0bf'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; g.font = 'bold 11px monospace'; g.textBaseline = 'middle'; g.fillText(pad2(n), 2, 7); }, 10);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    plateTex.set(n, shared(new THREE.MeshBasicMaterial({ map: t })));
  }
  return plateTex.get(n);
}
function makeSubject(color, head, num, scale = 1) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const sm = suitMat(color);
  const add = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  add(SG.hips, sm, 0, 0.68, 0);
  add(SG.torso, sm, 0, 1.03, 0);
  add(SG.plate, plateMat(num || 0), 0, 1.13, 0.152);
  const hd = new THREE.Group(); hd.position.set(0, 1.54, 0); body.add(hd);
  if (head === 1) { add(SG.sack, MAT.sack, 0, 0.02, 0, hd); add(SG.eye, MAT.eye, -0.08, 0.05, 0.2, hd); add(SG.eye, MAT.eye, 0.08, 0.05, 0.2, hd); add(SG.tie, MAT.dark, 0, -0.2, 0, hd); }
  else if (head === 2) { add(SG.mask, MAT.rubber, 0, 0, 0, hd); add(SG.goggle, MAT.glass, -0.08, 0.06, 0.18, hd); add(SG.goggle, MAT.glass, 0.08, 0.06, 0.18, hd); add(SG.filter, MAT.steel, 0, -0.1, 0.22, hd); }
  else {
    add(SG.head, MAT.skin, 0, 0, 0, hd);
    if (head === 3) { add(SG.weld, MAT.dark, 0, 0, 0.13, hd); add(SG.visor, MAT.glass, 0, 0.05, 0.195, hd); }
    else if (head === 4) { add(SG.bucket, MAT.rust, 0, 0.08, 0, hd); add(SG.mouth, MAT.eye, 0, -0.12, 0.17, hd); }
    else if (head === 5) { for (const y of [-0.12, 0.02, 0.14]) add(SG.tape, MAT.steel, 0, y, 0, hd); add(SG.eye, MAT.eye, -0.07, 0.075, 0.17, hd); add(SG.eye, MAT.eye, 0.07, 0.075, 0.17, hd); }
    else { add(SG.eye, MAT.eye, -0.07, 0.04, 0.17, hd); add(SG.eye, MAT.eye, 0.07, 0.04, 0.17, hd); add(SG.mouth, MAT.eye, 0, -0.1, 0.17, hd); }
  }
  const limb = (geo, mat, x, y, len, end, endMat, endZ = 0) => {
    const p = new THREE.Group(); p.position.set(x, y, 0); body.add(p);
    add(geo, mat, 0, -len / 2, 0, p);
    if (end) add(end, endMat, 0, -len - 0.02, endZ, p);
    return p;
  };
  const armL = limb(SG.arm, sm, -0.32, 1.28, 0.48, SG.hand, MAT.skin), armR = limb(SG.arm, sm, 0.32, 1.28, 0.48, SG.hand, MAT.skin);
  const legL = limb(SG.leg, sm, -0.12, 0.62, 0.5, SG.boot, MAT.rubber, 0.04), legR = limb(SG.leg, sm, 0.12, 0.62, 0.5, SG.boot, MAT.rubber, 0.04);
  root.scale.setScalar(scale);
  return { root, body, head: hd, armL, armR, legL, legR };
}
function poseSubject(rb, phase, speed, anim, t) {
  const w = Math.min(1, speed / 5), s = Math.sin(phase);
  rb.body.position.set(0, 0, 0); rb.body.rotation.set(0, 0, 0);
  if (anim === 4 || anim === 5) { // сидит (4 — ест)
    rb.body.position.y = -0.2;
    rb.legL.rotation.x = rb.legR.rotation.x = -1.45;
    rb.armL.rotation.x = -0.9; rb.armL.rotation.z = 0;
    const eat = anim === 4 ? (Math.sin(t * 9) * 0.5 + 0.5) : 0;
    rb.armR.rotation.x = -0.9 - eat * 1.4; rb.armR.rotation.z = eat * 0.3;
    rb.head.rotation.x = anim === 4 ? 0.2 + eat * 0.15 : 0;
    return;
  }
  if (anim === 2) {
    rb.legL.rotation.x = 0.45; rb.legR.rotation.x = -0.35;
    rb.armL.rotation.x = -2.5; rb.armR.rotation.x = -2.5; rb.armL.rotation.z = -0.25; rb.armR.rotation.z = 0.25;
  } else {
    rb.legL.rotation.x = s * 0.85 * w; rb.legR.rotation.x = -s * 0.85 * w;
    rb.armL.rotation.x = -s * 0.75 * w; rb.armR.rotation.x = s * 0.75 * w;
    rb.armL.rotation.z = -0.06; rb.armR.rotation.z = 0.06;
  }
  rb.head.rotation.x = 0;
  rb.body.rotation.x = anim === 3 ? 0.6 : w * 0.1;
  if (anim === 3) { rb.armL.rotation.x = rb.armR.rotation.x = -1.5; }
  rb.body.position.y = anim === 2 ? 0 : Math.abs(Math.cos(phase)) * 0.06 * w;
  rb.head.rotation.y = Math.sin(t * 0.7 + phase * 0.1) * 0.06;
}

// ================================================================ игроки
const ents = new Map();
let me = null;
const tagsEl = $('#tags');
function addEnt(p) {
  if (ents.has(p.id)) return ents.get(p.id);
  const rb = makeSubject(p.color, p.hat, p.num);
  scene.add(rb.root);
  const shadow = new THREE.Mesh(SG.shadow, MAT.shadow); scene.add(shadow);
  const tag = document.createElement('div'); tag.className = 'tag';
  tag.innerHTML = `<span class="em"></span><span class="st"></span><span class="nm"></span>`;
  tag.querySelector('.nm').textContent = '#' + pad2(p.num) + ' ' + p.name;
  tag.style.borderBottom = '2px solid ' + hex(PALETTE[p.color]);
  tagsEl.appendChild(tag);
  const e = {
    id: p.id, name: p.name, color: p.color, hat: p.hat, num: p.num, score: p.score || 0,
    rb, shadow, tag, tagSt: '', emoT: 0,
    pos: new THREE.Vector3(rand(-4, 4), 0, rand(-4, 4)), tgt: new THREE.Vector3(), yaw: 0, tyaw: 0,
    anim: 0, phase: 0, speed: 0, lastPos: new THREE.Vector3(), alive: true, visible: true, snap: true, finished: false,
    vel: new THREE.Vector3(), grounded: false, coyote: 0, dashT: 0, dashCd: 0, stun: 0, squash: 0, hitSet: new Set(),
  };
  e.tgt.copy(e.pos); e.lastPos.copy(e.pos);
  ents.set(p.id, e);
  if (p.id === myId) me = e;
  return e;
}
function removeEnt(id) {
  const e = ents.get(id); if (!e) return;
  scene.remove(e.rb.root); scene.remove(e.shadow); e.tag.remove();
  ents.delete(id);
  if (e === me) me = null;
}
function setVisible(e, v) { e.visible = v; e.rb.root.visible = v; e.shadow.visible = v; }
const tmpV = new THREE.Vector3();
function updateTags() {
  const W = innerWidth, H = innerHeight;
  for (const e of ents.values()) {
    const show = e.visible && mode !== 'menu' && mode !== 'final';
    if (!show) { if (e.tag.style.display !== 'none') e.tag.style.display = 'none'; continue; }
    tmpV.set(e.pos.x, e.pos.y + (e.anim >= 4 ? 1.85 : 2.05), e.pos.z).project(camera);
    if (tmpV.z > 1) { e.tag.style.display = 'none'; continue; }
    e.tag.style.display = '';
    const x = (tmpV.x * 0.5 + 0.5) * W, y = (-tmpV.y * 0.5 + 0.5) * H;
    e.tag.style.transform = `translate(${x | 0}px,${y | 0}px) translate(-50%,-100%)`;
    const st = (arena && arena.tagSt ? arena.tagSt(e) : '') || (e.finished ? '✓ ' : '');
    if (st !== e.tagSt) { e.tagSt = st; e.tag.querySelector('.st').textContent = st; }
    if (e === me) e.tag.style.opacity = '0.75';
  }
}

// ================================================================ звук (WebAudio, без файлов)
let actx = null, master = null, muted = localStorage.getItem('rp_mute') === '1', noiseBuf = null;
function initAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    master = actx.createGain(); master.gain.value = muted ? 0 : 0.6; master.connect(actx.destination);
    noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // давящий индустриальный гул
    const hum = actx.createGain(); hum.gain.value = 0.05; hum.connect(master);
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180; lp.connect(hum);
    for (const f of [41.2, 41.6, 61.7]) { const o = actx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(); }
    const lfo = actx.createOscillator(), lg = actx.createGain(); lfo.frequency.value = 0.13; lg.gain.value = 90; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
  } catch (e) { actx = null; }
}
function tone(f1, f2, dur, type = 'square', vol = 0.2, delay = 0) {
  if (!actx || muted) return;
  const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol = 0.3, freq = 1000, type = 'lowpass', delay = 0) {
  if (!actx || muted) return;
  const t = actx.currentTime + delay, s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur);
}
const sfx = {
  jump: () => noise(0.08, 0.12, 900),
  dash: () => noise(0.16, 0.22, 1800, 'highpass'),
  hit: () => { tone(140, 50, 0.16, 'sawtooth', 0.22); noise(0.12, 0.4, 700); },
  gore: () => { noise(0.5, 0.6, 500); noise(0.25, 0.35, 2500, 'bandpass', 0.03); tone(120, 30, 0.45, 'sawtooth', 0.2); },
  boom: () => { noise(1.1, 0.8, 380); tone(90, 25, 0.9, 'sine', 0.5); },
  shot: () => { noise(0.25, 0.9, 3000, 'highpass'); noise(0.4, 0.6, 400); },
  slam: () => { noise(0.3, 0.5, 260); tone(80, 35, 0.25, 'sine', 0.45); },
  beep: () => tone(660, 660, 0.09, 'square', 0.07),
  go: () => { tone(220, 220, 0.5, 'sawtooth', 0.12); tone(110, 110, 0.5, 'square', 0.1); },
  click: () => tone(1800, 1800, 0.02, 'square', 0.05),
  pick: () => { tone(440, 440, 0.12, 'square', 0.1); tone(220, 220, 0.3, 'square', 0.08, 0.1); },
  det: (f) => tone(f, f, 0.05, 'sine', 0.09),
  horn: () => { tone(185, 180, 1.2, 'sawtooth', 0.12); tone(233, 228, 1.2, 'sawtooth', 0.1); },
  creak: () => tone(70, 140, 0.5, 'sawtooth', 0.08),
  win: () => [196, 233, 294, 392].forEach((f, i) => tone(f, f, 0.35, 'square', 0.07, i * 0.2)),
  saw: () => noise(0.4, 0.1, 3200, 'bandpass'),
  inject: () => { tone(900, 300, 0.2, 'sine', 0.12); noise(0.1, 0.2, 4000, 'highpass'); },
};
function setMuted(v) {
  muted = v; localStorage.setItem('rp_mute', v ? '1' : '0');
  if (master) master.gain.value = v ? 0 : 0.6;
  $('#mute').textContent = v ? '🔇' : '🔊';
}

// ================================================================ эффекты: ошмётки, искры, лужи
const GIB_N = 100, SPARK_N = 60, SPLAT_N = 30;
const gibGeo = shared(new THREE.BoxGeometry(0.18, 0.18, 0.18)), sparkGeo = shared(new THREE.BoxGeometry(0.08, 0.08, 0.08));
const splatGeo = shared(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2));
const gibs = [], sparks = [], splats = [];
for (let i = 0; i < GIB_N; i++) { const m = new THREE.Mesh(gibGeo, MAT.blood); m.visible = false; scene.add(m); gibs.push({ m, v: new THREE.Vector3(), r: new THREE.Vector3(), life: 0 }); }
for (let i = 0; i < SPARK_N; i++) { const m = new THREE.Mesh(sparkGeo, MAT.blood); m.visible = false; scene.add(m); sparks.push({ m, v: new THREE.Vector3(), life: 0 }); }
for (let i = 0; i < SPLAT_N; i++) { const m = new THREE.Mesh(splatGeo, MAT.splat); m.visible = false; scene.add(m); splats.push(m); }
let gI = 0, sI = 0, spI = 0, shake = 0;
function splat(x, y, z, r) { const s = splats[spI++ % SPLAT_N]; s.position.set(x, y + 0.02 + (spI % 5) * 0.002, z); s.scale.set(r, 1, r * rand(0.7, 1.3)); s.rotation.y = rand(0, 6); s.visible = true; }
function burst(pos, colorIdx, kind) {
  const n = kind === 'mine' || kind === 'train' ? 22 : 16;
  const by = kind === 'shot' || kind === 'spine' ? 1.4 : 0.9;
  for (let i = 0; i < n; i++) {
    const d = gibs[gI++ % GIB_N];
    d.m.material = i % 3 === 0 ? MAT.blood : i % 3 === 1 ? suitMat(colorIdx) : (i % 4 === 0 ? MAT.skin : MAT.blood);
    d.m.position.set(pos.x + rand(-0.3, 0.3), pos.y + by + rand(-0.4, 0.4), pos.z + rand(-0.3, 0.3));
    const s = rand(0.5, 1.5); d.m.scale.set(s, kind === 'crush' || kind === 'spine' ? s * 0.4 : s, s);
    const f = kind === 'mine' || kind === 'train' ? 2 : 1;
    if (kind === 'crush') d.v.set(rand(-6, 6), rand(0, 2), rand(-6, 6));
    else d.v.set(rand(-5, 5) * f, rand(3, 10) * f, rand(-5, 5) * f);
    d.r.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
    d.life = rand(3, 5); d.m.visible = true;
  }
  sparkBurst(pos.x, pos.y + by, pos.z, 24, 6, MAT.blood);
  const g = arena ? arena.ground(pos.x, pos.z, pos.y + 0.5) : null;
  if (g !== null) { splat(pos.x, g, pos.z, rand(0.9, 1.5)); splat(pos.x + rand(-1, 1), g, pos.z + rand(-1, 1), rand(0.3, 0.7)); }
}
function sparkBurst(x, y, z, n, sp, mat) {
  for (let i = 0; i < n; i++) {
    const s = sparks[sI++ % SPARK_N];
    s.m.material = mat || MAT.amber;
    s.m.position.set(x, y, z); s.v.set(rand(-sp, sp), rand(0, sp * 1.1), rand(-sp, sp)); s.life = rand(0.3, 0.8); s.m.visible = true;
  }
}
function updateFx(dt) {
  for (const d of gibs) {
    if (d.life <= 0) continue;
    d.life -= dt; d.v.y -= 22 * dt;
    d.m.position.addScaledVector(d.v, dt);
    d.m.rotation.x += d.r.x * dt; d.m.rotation.y += d.r.y * dt; d.m.rotation.z += d.r.z * dt;
    if (arena) {
      const g = arena.ground(d.m.position.x, d.m.position.z, d.m.position.y + 0.3);
      if (g !== null && d.m.position.y < g + 0.07) { d.m.position.y = g + 0.07; if (d.v.y < -4 && Math.random() < 0.15) splat(d.m.position.x, g, d.m.position.z, rand(0.15, 0.35)); d.v.y *= -0.25; d.v.x *= 0.5; d.v.z *= 0.5; d.r.multiplyScalar(0.5); }
    }
    if (d.life < 0.4) d.m.scale.multiplyScalar(0.9);
    if (d.life <= 0) d.m.visible = false;
  }
  for (const s of sparks) { if (s.life <= 0) continue; s.life -= dt; s.v.y -= 20 * dt; s.m.position.addScaledVector(s.v, dt); if (s.life <= 0) s.m.visible = false; }
  shake = Math.max(0, shake - dt * 1.6);
}
function clearFx() { for (const d of gibs) { d.life = 0; d.m.visible = false; } for (const s of sparks) { s.life = 0; s.m.visible = false; } for (const s of splats) s.visible = false; }

const DEATH_LINES = {
  fall: ['#{n} сорвался в печь', '#{n} проверил гравитацию'],
  saw: ['#{n} распилен на запчасти', '#{n} встретил лезвие'],
  crush: ['#{n} раздавлен'],
  grind: ['#{n} перемолот', '#{n} ушёл в фарш'],
  mine: ['#{n} наступил на мину', '#{n} разлетелся по полю'],
  train: ['#{n} попал под поезд', '#{n} не нашёл нишу'],
  spine: ['#{n}: хребет сломан', '#{n} не успел передать'],
  shot: ['#{n} пойман с ложкой у рта', '#{n} ел слишком громко'],
  virus: ['#{n} не пережил заразу'],
  left: ['#{n} сбежал с полигона'],
  def: ['#{n} утилизирован'],
};
function feed(text, color) {
  const d = document.createElement('div');
  d.textContent = text; if (color != null) d.style.borderLeftColor = hex(PALETTE[color]);
  const f = $('#feed'); f.appendChild(d);
  while (f.children.length > 4) f.firstChild.remove();
  setTimeout(() => d.remove(), 4500);
}
function explodeEnt(e, kind) {
  if (!e.visible) return;
  setVisible(e, false);
  burst(e.pos, e.color, kind);
  if (kind === 'mine') sfx.boom(); else if (kind === 'shot') { sfx.shot(); setTimeout(sfx.gore, 60); } else sfx.gore();
  if (e === me) { shake = 0.7; if (navigator.vibrate) navigator.vibrate(150); }
  else shake = Math.max(shake, kind === 'mine' ? 0.5 : 0.2);
  const lines = DEATH_LINES[kind] || DEATH_LINES.def;
  feed(lines[Math.random() * lines.length | 0].replace('{n}', pad2(e.num) + ' ' + e.name), e.color);
}

// ================================================================ ввод
const keys = new Set();
let jumpQ = 0, dashQ = 0, mouseHeld = false, eatTouch = false;
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'Space') { jumpQ = 0.15; e.preventDefault(); }
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE' || e.code === 'KeyJ') dashQ = 0.15;
  if (/^Digit[1-6]$/.test(e.code)) emote(+e.code.slice(5) - 1);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouseHeld = false; });
canvas.addEventListener('mousedown', e => { if (e.button === 0) { dashQ = 0.15; mouseHeld = true; } if (e.button === 2) jumpQ = 0.15; });
addEventListener('mouseup', () => { mouseHeld = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('gesturestart', e => e.preventDefault());

const joyzone = $('#joyzone'), joybase = $('#joybase'), joyknob = $('#joyknob');
function joyReset() { joy.id = null; joy.x = joy.y = 0; joybase.style.left = '90px'; joybase.style.top = 'calc(100% - 110px)'; joybase.style.opacity = '.6'; joyknob.style.transform = ''; }
joyzone.addEventListener('touchstart', e => {
  e.preventDefault(); initAudio();
  for (const t of e.changedTouches) {
    if (joy.id !== null) break;
    const r = joyzone.getBoundingClientRect();
    joy.id = t.identifier; joy.ox = t.clientX; joy.oy = t.clientY;
    joybase.style.left = (t.clientX - r.left) + 'px'; joybase.style.top = (t.clientY - r.top) + 'px'; joybase.style.opacity = '1';
  }
}, { passive: false });
joyzone.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.identifier !== joy.id) continue;
    let dx = t.clientX - joy.ox, dy = t.clientY - joy.oy;
    const l = Math.hypot(dx, dy), R = 52;
    if (l > R) { dx *= R / l; dy *= R / l; }
    joy.x = dx / R; joy.y = dy / R;
    joyknob.style.transform = `translate(${dx}px,${dy}px)`;
  }
}, { passive: false });
const joyEnd = e => { for (const t of e.changedTouches) if (t.identifier === joy.id) joyReset(); };
joyzone.addEventListener('touchend', joyEnd); joyzone.addEventListener('touchcancel', joyEnd);
function holdBtn(el, down, up) {
  el.addEventListener('touchstart', e => { e.preventDefault(); initAudio(); down(); el.classList.add('on'); }, { passive: false });
  const end = e => { e.preventDefault(); el.classList.remove('on'); if (up) up(); };
  el.addEventListener('touchend', end, { passive: false }); el.addEventListener('touchcancel', end, { passive: false });
  el.addEventListener('mousedown', e => { e.preventDefault(); down(); el.classList.add('on'); });
  el.addEventListener('mouseup', e => { el.classList.remove('on'); if (up) up(); });
}
holdBtn($('#bJump'), () => { jumpQ = 0.15; });
holdBtn($('#bDash'), () => { dashQ = 0.15; });
holdBtn($('#bEat'), () => { eatTouch = true; }, () => { eatTouch = false; });
holdBtn($('#bEmote'), () => $('#emotes').classList.toggle('hide'));
EMOJI.forEach((em, i) => {
  const b = document.createElement('button'); b.textContent = em;
  b.addEventListener('touchstart', e => { e.preventDefault(); emote(i); $('#emotes').classList.add('hide'); }, { passive: false });
  b.addEventListener('click', () => { emote(i); $('#emotes').classList.add('hide'); });
  $('#emotes').appendChild(b);
});
let lastEmote = 0;
function emote(k) { if (!myId || performance.now() - lastEmote < 1200) return; lastEmote = performance.now(); send({ t: 'emote', k }); }
const eatHeld = () => keys.has('Space') || mouseHeld || eatTouch;

const mv = new THREE.Vector3();
function readMove() {
  let x = 0, z = 0;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) z += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) z -= 1;
  x += joy.x; z += joy.y;
  mv.set(x, 0, z);
  const l = mv.length();
  if (l > 1) mv.multiplyScalar(1 / l); else if (l < 0.12) mv.set(0, 0, 0);
  return mv;
}

// ================================================================ арены
let arena = null;
let mode = 'loading'; // loading | menu | lobby | game | final
let G = null;
const gameT = () => G ? (serverNow() - G.startAt) / 1000 : 0;

function disposeGroup(g) {
  g.traverse(o => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (m.userData.shared) return; if (m.map) m.map.dispose(); m.dispose(); });
  });
}
function setArena(kind, data) {
  if (arena) { scene.remove(arena.group); disposeGroup(arena.group); }
  arena = ARENAS[kind](data || {});
  arena.kind = kind;
  scene.add(arena.group);
  camSnap = true;
}
function base(o) {
  return Object.assign({
    group: new THREE.Group(), size: 8, camY: 0, killY: -12, track: false,
    ground: () => 0, collide: null, hazard: null, impact: null, surface: null, finish: null, update: null, onEvent: null, afterMove: null,
    hud: null, side: null, tagSt: null, speedMul: null, seated: false,
    spawn: (i, n) => { const a = i / Math.max(1, n) * Math.PI * 2 + 0.4; return [Math.sin(a) * 4, 0.1, Math.cos(a) * 4]; },
    title: '', desc: '',
  }, o);
}
function clampBox(p, hx, hz = hx) { p.x = clamp(p.x, -hx, hx); p.z = clamp(p.z, -hz, hz); }
function boxBlock(p, boxes, r = 0.38) {
  for (const b of boxes) {
    const dx = p.x - b[0], dz = p.z - b[1], ox = b[2] + r - Math.abs(dx), oz = b[3] + r - Math.abs(dz);
    if (ox > 0 && oz > 0 && p.y < (b[4] ?? 9)) { if (ox < oz) p.x += Math.sign(dx || 1) * ox; else p.z += Math.sign(dz || 1) * oz; }
  }
}
function mesh(grp, geo, mat, x, y, z) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); grp.add(m); return m; }
function floorBox(grp, w, d, mat, y = 0, x = 0, z = 0) { return mesh(grp, new THREE.BoxGeometry(w, 0.5, d), mat, x, y - 0.25, z); }
function addWalls(grp, hx, hz = hx, hgt = 1.1, mat) {
  const m = mat || matTex(TEX.hazard, hx * 0.8, 1);
  for (const [x, z, w, d] of [[0, -hz - 0.25, hx * 2 + 1, 0.5], [0, hz + 0.25, hx * 2 + 1, 0.5], [-hx - 0.25, 0, 0.5, hz * 2 + 1], [hx + 0.25, 0, 0.5, hz * 2 + 1]])
    mesh(grp, new THREE.BoxGeometry(w, hgt, d), m, x, hgt / 2 - 0.05, z);
}
function gridSpawn(i, n, ext) {
  const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const cx = i % cols, cz = i / cols | 0;
  return [cols > 1 ? (cx / (cols - 1) - 0.5) * ext : 0, 0.1, rows > 1 ? (cz / (rows - 1) - 0.5) * ext : 0];
}
function lamp(grp, x, y, z) { mesh(grp, new THREE.BoxGeometry(1.4, 0.12, 0.5), MAT.dark, x, y + 0.08, z); mesh(grp, new THREE.BoxGeometry(1.2, 0.04, 0.35), MAT.lamp, x, y, z); }
function sawDisc() {
  const g = new THREE.Group();
  mesh(g, SAWG.disc, MAT.steel, 0, 0, 0);
  for (let k = 0; k < 4; k++) { const t = mesh(g, SAWG.tooth, MAT.dark, 0, 0, 0); t.rotation.y = k * Math.PI / 4; }
  return g;
}
const SAWG = { disc: shared(new THREE.CylinderGeometry(1, 1, 0.06, 18)), tooth: shared(new THREE.BoxGeometry(2.15, 0.05, 0.16)) };

const ARENAS = {
  // ---------------------------------------------------- меню: подопытный под лампой
  menu() {
    const A = base({ size: 2.3, camY: 0.9 });
    mesh(A.group, new THREE.CylinderGeometry(1.4, 1.5, 0.3, 16), matTex(TEX.grate, 2, 2), 0, -0.15, 0);
    mesh(A.group, new THREE.ConeGeometry(1.5, 4, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe3a8, transparent: true, opacity: 0.06, depthWrite: false }), 0, 2.2, 0);
    lamp(A.group, 0, 4.2, 0);
    A.preview = null;
    A.setRobot = (c, h, n) => { if (A.preview) A.group.remove(A.preview.root); A.preview = makeSubject(c, h, n); A.group.add(A.preview.root); };
    A.update = (dt, t, now) => { if (A.preview) { A.preview.root.rotation.y = Math.sin(now * 0.5) * 0.9; poseSubject(A.preview, 0, 0, 0, now); A.preview.head.rotation.y = Math.sin(now * 0.8) * 0.3; } };
    return A;
  },

  // ---------------------------------------------------- лобби: камера ожидания
  lobby() {
    const half = 8;
    const A = base({ size: 8.4, title: 'Лобби' });
    floorBox(A.group, half * 2, half * 2, matTex(TEX.concrete, 6, 6));
    addWalls(A.group, half);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.6), new THREE.MeshBasicMaterial({
      map: pixTex(180, 52, (g, w, h) => {
        g.fillStyle = '#0b0b0a'; g.fillRect(0, 0, w, h); g.fillStyle = '#d9d2c3'; g.font = 'bold 16px monospace'; g.textAlign = 'center';
        g.fillText('ОЖИДАНИЕ СУБЪЕКТОВ', w / 2, 22); g.fillStyle = '#b8281e'; g.fillText('■ ЗАПИСЬ', w / 2, 42);
      }, 16)
    }));
    screen.position.set(0, 2.8, -half - 0.6); A.group.add(screen);
    for (const x of [-5, 0, 5]) lamp(A.group, x, 5, 0);
    const blocks = [[-4, -4, 0.8, 0.8, 1.2], [4, 3, 1, 0.6, 0.9]];
    for (const b of blocks) mesh(A.group, new THREE.BoxGeometry(b[2] * 2, b[4], b[3] * 2), MAT.rust, b[0], b[4] / 2, b[1]);
    A.ground = (x, z, y) => {
      for (const b of blocks) if (Math.abs(x - b[0]) < b[2] && Math.abs(z - b[1]) < b[3] && y > b[4] - 0.5) return b[4];
      return Math.abs(x) < half && Math.abs(z) < half ? 0 : null;
    };
    A.collide = p => { clampBox(p, half - 0.4); boxBlock(p, blocks.map(b => [b[0], b[1], b[2], b[3], b[4] - 0.4])); };
    A.spawn = () => [rand(-5, 5), 0.1, rand(1, 6)];
    return A;
  },

  // ---------------------------------------------------- 1. ОТСКОК: пружинящие стены с пилами
  rebound() {
    const half = 8;
    const A = base({ size: 8.8, title: 'ОТСКОК', desc: 'Стены пружинят, из них выезжают пилы. Толкай соперников рывком прямо в лезвия. Последний живой побеждает.' });
    floorBox(A.group, half * 2, half * 2, matTex(TEX.metal, 8, 8));
    addWalls(A.group, half, half, 1.3);
    for (const x of [-4, 4]) lamp(A.group, x, 6, 0);
    const wall = [0, 1, 2, 3].map(k => { const g = sawDisc(); g.scale.setScalar(1.15); A.group.add(g); return { g, k, ph: k * 1.7 }; });
    const floorSaws = [0, 1].map(k => { const g = sawDisc(); g.rotation.x = Math.PI / 2; g.scale.setScalar(0.75); A.group.add(g); return { g, k }; });
    const pos = [];
    function compute(t) {
      pos.length = 0;
      const tt = Math.max(0, t), w = 0.55 + tt * 0.012;
      for (const s of wall) {
        const a = Math.sin(tt * w + s.ph) * 6.2, inset = half - 0.15;
        const x = s.k < 2 ? a : (s.k === 2 ? -inset : inset), z = s.k < 2 ? (s.k === 0 ? -inset : inset) : a;
        s.g.position.set(x, 0.75, z); pos.push([x, z, 1.35, 1.5]);
      }
      const on = t > 25;
      floorSaws.forEach((s, i) => {
        s.g.visible = on || (t > 22 && ((t * 6) | 0) % 2 === 0);
        const a = tt * (0.5 + tt * 0.004) * (i ? -1 : 1) + i * Math.PI;
        const x = Math.cos(a) * 4.2, z = Math.sin(a * 2) * 2.6;
        s.g.position.set(x, on ? 0.55 : -0.3, z);
        s.g.rotation.y = Math.atan2(Math.cos(a), -Math.sin(a));
        if (on) pos.push([x, z, 0.85, 1.2]);
      });
    }
    A.update = (dt, t, now) => { compute(t); for (const s of wall) s.g.rotation.y = now * 14; for (const s of floorSaws) s.g.children.forEach(c => c.rotation.y += dt * 14); };
    A.hazard = (p, t) => { if (t < 0) return null; for (const [x, z, r, h] of pos) if ((p.x - x) ** 2 + (p.z - z) ** 2 < r * r && p.y < h) return 'saw'; return null; };
    A.collide = (p, e) => {
      const L = half - 0.42;
      for (const ax of ['x', 'z']) {
        if (Math.abs(p[ax]) > L) {
          p[ax] = Math.sign(p[ax]) * L;
          if (e && Math.sign(e.vel[ax]) === Math.sign(p[ax])) { e.vel[ax] = Math.abs(e.vel[ax]) > 4 ? -e.vel[ax] * 0.9 : 0; if (Math.abs(e.vel[ax]) > 4) { sfx.click(); shake = Math.max(shake, 0.12); } }
        }
      }
    };
    A.spawn = (i, n) => { const a = i / Math.max(1, n) * Math.PI * 2 + 0.4; return [Math.sin(a) * 3.5, 0.1, Math.cos(a) * 3.5]; };
    return A;
  },

  // ---------------------------------------------------- 2. ТВЁРДАЯ ПОЧВА: плитки рушатся
  stable(data) {
    const A = base({ size: 9.6, killY: -14, title: 'ТВЁРДАЯ ПОЧВА', desc: 'Плитки рушатся — сами и под ногами. Не стой на месте и не упади в печь. Последний живой побеждает.' });
    const N = 9, SP = 1.9, N2 = N * N, off = -(N - 1) / 2 * SP;
    const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, 0.45, 1.8), matTex(TEX.concrete, 1, 1), N2);
    const cx = i => off + (i % N) * SP, cz = i => off + (i / N | 0) * SP;
    const mtx = new THREE.Matrix4(), c = new THREE.Color();
    for (let i = 0; i < N2; i++) { mtx.makeTranslation(cx(i), -0.225, cz(i)); tiles.setMatrixAt(i, mtx); c.setScalar(0.8 + Math.random() * 0.25); tiles.setColorAt(i, c); }
    A.group.add(tiles);
    for (const x of [-4, 4]) lamp(A.group, x, 7, 0);
    const fallAt = new Float64Array(N2), active = new Set(), sent = new Set();
    const solid = i => !fallAt[i] || serverNow() < fallAt[i];
    const idx = (x, z) => { const gx = Math.round((x - off) / SP), gz = Math.round((z - off) / SP); if (gx < 0 || gz < 0 || gx >= N || gz >= N) return -1; if (Math.abs(x - cx(gx)) > 0.95 || Math.abs(z - cz(gz)) > 0.95) return -1; return gx + gz * N; };
    const warn = new THREE.Color(0x9a2a1c);
    function trigger(i, at) { if (fallAt[i]) return; fallAt[i] = at; active.add(i); tiles.setColorAt(i, warn); tiles.instanceColor.needsUpdate = true; }
    ((data.st && data.st.tiles) || []).forEach(([i, at]) => trigger(i, at));
    A.onEvent = m => { if (m.e === 'tile') trigger(m.i, m.at); };
    A.ground = (x, z, y) => { const i = idx(x, z); return i >= 0 && y >= -0.5 && solid(i) ? 0 : null; };
    A.afterMove = (e, t) => { if (!e.grounded || t < 0) return; const i = idx(e.pos.x, e.pos.z); if (i >= 0 && !sent.has(i) && !fallAt[i]) { sent.add(i); send({ t: 'tile', i }); } };
    A.update = () => {
      if (!active.size) return;
      const now = serverNow();
      for (const i of active) {
        const d = (now - fallAt[i]) / 1000; let y = -0.225, ox = 0, oz = 0;
        if (d < 0) { ox = rand(-0.04, 0.04); oz = rand(-0.04, 0.04); } else y -= 12 * d * d;
        if (y < -40) { mtx.makeScale(0, 0, 0); active.delete(i); } else { mtx.makeRotationZ(d > 0 ? d * 0.6 : 0); mtx.setPosition(cx(i) + ox, y, cz(i) + oz); }
        tiles.setMatrixAt(i, mtx);
      }
      tiles.instanceMatrix.needsUpdate = true;
    };
    A.spawn = (i, n) => gridSpawn(i, n, 9);
    return A;
  },

  // ---------------------------------------------------- 3. ОБЛОМКИ: платформы и летящие ящики
  debris(data) {
    const A = base({ size: 10.2, killY: -12, title: 'ОБЛОМКИ', desc: 'Стой на платформах, пока через них летят ящики. Ящик сбивает с ног, а платформы одна за другой уходят вниз.' });
    const P = [[0, 0]]; for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + Math.PI / 6; P.push([Math.cos(a) * 5.3, Math.sin(a) * 5.3]); }
    const R = 2.3;
    const dropAt = new Array(7).fill(Infinity); for (const [at, i] of data.drops || []) dropAt[i] = at;
    const pm = P.map(([x, z]) => { const g = new THREE.Group(); mesh(g, new THREE.CylinderGeometry(R, R * 0.9, 0.5, 14), matTex(TEX.grate, 3, 3), 0, -0.25, 0); mesh(g, new THREE.CylinderGeometry(0.25, 0.25, 30, 6), MAT.rust, 0, -15.5, 0); g.position.set(x, 0, z); A.group.add(g); return g; });
    lamp(A.group, 0, 7, 0);
    const CR = data.crates || [];
    const crateGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1), crateMat = matTex(TEX.wood, 1, 2);
    const pool = []; for (let i = 0; i < 14; i++) { const m = mesh(A.group, crateGeo, crateMat, 0, -50, 0); pool.push(m); }
    const laneGeo = new THREE.PlaneGeometry(24, 1.1).rotateX(-Math.PI / 2);
    const lanes = []; for (let i = 0; i < 8; i++) { const m = mesh(A.group, laneGeo, MAT.glowRed, 0, 0.03, 0); m.visible = false; lanes.push(m); }
    // пушки по краям
    for (const [x, z, r] of [[-13, 0, 0], [13, 0, Math.PI], [0, -13, -Math.PI / 2], [0, 13, Math.PI / 2]]) { const c = mesh(A.group, new THREE.BoxGeometry(2, 1.6, 2.6), MAT.dark, x, 0.9, z); c.rotation.y = r; }
    const L = 15;
    const cpos = (c, tms) => -L + c[3] * (tms - c[0]) / 1000;
    const live = []; let ptr = 0;
    function collect(tms) {
      live.length = 0;
      while (ptr < CR.length && cpos(CR[ptr], tms) > L + 2) ptr++;
      for (let i = ptr; i < CR.length && CR[i][0] - 900 <= tms; i++) if (cpos(CR[i], tms) <= L + 2) live.push(i);
    }
    const xz = (c, a) => { const s = c[1]; return s === 0 ? [a, c[2]] : s === 1 ? [-a, c[2]] : s === 2 ? [c[2], a] : [c[2], -a]; };
    const dirOf = c => [[1, 0], [-1, 0], [0, 1], [0, -1]][c[1]];
    let lastStarted = 0;
    A.update = (dt, t, now) => {
      const tms = t * 1000; collect(tms);
      let pi = 0, li = 0, started = 0;
      for (const i of live) {
        const c = CR[i];
        if (tms < c[0]) { if (li < lanes.length) { const l = lanes[li++]; l.visible = ((now * 8) | 0) % 2 === 0; l.rotation.y = c[1] < 2 ? 0 : Math.PI / 2; l.position.set(c[1] < 2 ? 0 : c[2], 0.03, c[1] < 2 ? c[2] : 0); } continue; }
        started++;
        if (pi >= pool.length) continue;
        const [x, z] = xz(c, cpos(c, tms)), m = pool[pi++];
        m.position.set(x, 0.75, z); m.rotation.set(tms * 0.004, tms * 0.003, 0);
      }
      for (; pi < pool.length; pi++) pool[pi].position.y = -50;
      for (; li < lanes.length; li++) lanes[li].visible = false;
      if (started > lastStarted) noise(0.25, 0.3, 200);
      lastStarted = started;
      P.forEach(([x, z], i) => {
        const d = (tms - dropAt[i]) / 1000;
        let y = 0, sx = 0;
        if (d > -1.6 && d < 0) sx = rand(-0.06, 0.06);
        if (d >= 0) y = -10 * d * d;
        pm[i].position.set(x + sx, Math.max(y, -60), z);
      });
    };
    A.ground = (x, z, y) => {
      if (y < -0.5) return null;
      const tms = gameT() * 1000;
      for (let i = 0; i < 7; i++) if (tms < dropAt[i] && (x - P[i][0]) ** 2 + (z - P[i][1]) ** 2 < R * R) return 0;
      return null;
    };
    const hitBy = new Set();
    A.impact = (p, t) => {
      if (t < 0) return null;
      const tms = t * 1000;
      for (const i of live) {
        const c = CR[i];
        if (tms < c[0] || hitBy.has(i)) continue;
        const [x, z] = xz(c, cpos(c, tms));
        if (Math.abs(p.x - x) < 0.95 && Math.abs(p.z - z) < 0.95 && p.y < 1.4) { hitBy.add(i); const [dx, dz] = dirOf(c); return { dx, dz, f: 13 }; }
      }
      return null;
    };
    A.spawn = (i, n) => { const [x, z] = P[i % 7]; const k = i / 7 | 0; return [x + (k ? 0.8 : 0), 0.1, z]; };
    return A;
  },

  // ---------------------------------------------------- 4. МИННОЕ ПОЛЕ: детектор + мясорубка сзади
  minefield(data) {
    const W = 6, Z0 = 21, ZEXIT = -19.6;
    const A = base({ size: 7.4, track: true, killY: -12, title: 'МИННОЕ ПОЛЕ', desc: 'Перейди поле к выходу. Мины не видно — следи за детектором: кольцо краснеет и пищит чаще рядом с миной. Сзади ползёт мясорубка.' });
    floorBox(A.group, W * 2, 44, matTex(TEX.dirt, 6, 22), 0, 0, 0);
    floorBox(A.group, W * 2, 6, matTex(TEX.concrete, 4, 2), 0.01, 0, -24);
    // забор с колючкой
    const postG = new THREE.BoxGeometry(0.15, 1.6, 0.15);
    for (let z = -21; z <= 22; z += 3) for (const x of [-W - 0.3, W + 0.3]) mesh(A.group, postG, MAT.rust, x, 0.8, z);
    for (const y of [0.6, 1.1, 1.5]) for (const x of [-W - 0.3, W + 0.3]) mesh(A.group, new THREE.BoxGeometry(0.03, 0.03, 44), MAT.steel, x, y, 0);
    // выход
    for (const x of [-2.2, 2.2]) mesh(A.group, new THREE.BoxGeometry(0.5, 3, 0.5), MAT.dark, x, 1.5, ZEXIT);
    mesh(A.group, new THREE.BoxGeometry(4.9, 0.4, 0.5), MAT.dark, 0, 3.1, ZEXIT);
    mesh(A.group, new THREE.BoxGeometry(1.2, 0.2, 0.2), MAT.green, 0, 2.75, ZEXIT + 0.3);
    for (let z = 15; z > -20; z -= 9) lamp(A.group, 0, 6, z);
    // мясорубка
    const grinder = new THREE.Group();
    const drum = new THREE.Group(); grinder.add(drum);
    mesh(drum, new THREE.CylinderGeometry(1.3, 1.3, W * 2 + 0.6, 12).rotateZ(Math.PI / 2), MAT.rust, 0, 0, 0);
    const spikeG = new THREE.BoxGeometry(0.25, 0.7, 0.25);
    const spikes = new THREE.InstancedMesh(spikeG, MAT.steel, 48); const sm = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < 48; i++) { const a = (i % 8) / 8 * Math.PI * 2, x = -W + 0.6 + (i / 8 | 0) * 2.2; q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), a); sm.compose(new THREE.Vector3(x, Math.cos(a) * 1.45, Math.sin(a) * 1.45), q, new THREE.Vector3(1, 1, 1)); spikes.setMatrixAt(i, sm); }
    drum.add(spikes);
    mesh(grinder, new THREE.BoxGeometry(W * 2 + 1.5, 3.4, 2.5), MAT.dark, 0, 0.6, 1.9);
    A.group.add(grinder);
    const gz = t => t < 5 ? Z0 + 2 : Z0 + 2 - (t - 5) * 1.05 - 0.006 * (t - 5) ** 2;
    const MINES = data.mines || [];
    const boomed = new Set((data.st && data.st.mines) || []);
    const crater = new THREE.CircleGeometry(0.9, 9).rotateX(-Math.PI / 2), craterMat = new THREE.MeshBasicMaterial({ color: 0x15110c, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const i of boomed) mesh(A.group, crater, craterMat, MINES[i][0], 0.02, MINES[i][1]);
    const ring = mesh(A.group, new THREE.RingGeometry(0.55, 0.72, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5fd24a, transparent: true, opacity: 0.8, depthWrite: false }), 0, 0.04, 0);
    let beepT = 0;
    function nearest(x, z) { let best = 99, bi = -1; MINES.forEach(([mx, mz], i) => { if (boomed.has(i)) return; const d = Math.hypot(mx - x, mz - z); if (d < best) { best = d; bi = i; } }); return [best, bi]; }
    function explode(i, by) {
      if (boomed.has(i)) return;
      boomed.add(i);
      const [x, z] = MINES[i];
      mesh(A.group, crater, craterMat, x, 0.02, z);
      sparkBurst(x, 0.3, z, 30, 9, MAT.amber); sfx.boom(); shake = Math.max(shake, 0.4);
      if (me && me.alive && me.visible && by !== myId) {
        const dx = me.pos.x - x, dz = me.pos.z - z, d = Math.hypot(dx, dz);
        if (d < 3.2) { me.vel.set(dx / (d || 1) * 14, 6, dz / (d || 1) * 14); me.stun = 0.6; me.grounded = false; }
      }
    }
    A.onEvent = m => {
      if (m.e === 'mine') explode(m.i, m.by);
    };
    A.update = (dt, t, now) => {
      grinder.position.set(0, 1.3, gz(t)); drum.rotation.x = now * 4;
      const target = me && me.visible && me.alive && !me.finished ? me : null;
      ring.visible = !!target;
      if (!target) return;
      ring.position.set(target.pos.x, 0.04, target.pos.z);
      const [d] = nearest(target.pos.x, target.pos.z);
      const k = clamp(1 - (d - 0.6) / 3.6, 0, 1);
      ring.material.color.setRGB(0.37 + k * 0.6, 0.82 - k * 0.7, 0.29 - k * 0.2);
      if (t > 0 && k > 0) { beepT -= dt; if (beepT <= 0) { beepT = lerp(0.9, 0.09, k); sfx.det(500 + k * 900); } }
    };
    A.afterMove = (e, t) => {
      if (t < 0 || !e.grounded) return;
      const [d, i] = nearest(e.pos.x, e.pos.z);
      if (i >= 0 && d < 0.55) { send({ t: 'mine', i }); explode(i, myId); die('mine'); }
    };
    A.hazard = (p, t) => (p.z > gz(t) - 1.55 ? 'grind' : null);
    A.finish = p => p.z < ZEXIT;
    A.collide = p => { p.x = clamp(p.x, -W + 0.4, W - 0.4); p.z = clamp(p.z, -26, Z0 + 1); };
    A.ground = (x, z) => (Math.abs(x) < W && z < 22 && z > -27 ? 0 : null);
    A.spawn = (i, n) => [(n > 1 ? (i / (n - 1) - 0.5) * 9 : 0), 0.1, 18.5];
    A.side = () => G ? `<div class="r">Выход: ${ents.size ? [...ents.values()].filter(e => e.finished).length : 0} / ${G.order.length}</div>` : '';
    return A;
  },

  // ---------------------------------------------------- 5. НЕ ТУДА: эскалатор вниз в мясорубку
  wrongway(data) {
    const HW = 3.6, TOP = -35, BOT = 13;
    const A = base({ size: 6.4, track: true, title: 'НЕ ТУДА', desc: 'Эскалатор едет вниз — прямо в мясорубку. Беги наверх против хода и перепрыгивай бочки. Первые наверху — победители.' });
    const beltTex = TEX.belt.clone(); beltTex.needsUpdate = true; beltTex.repeat.set(4, 28);
    const belt = mesh(A.group, new THREE.BoxGeometry(HW * 2, 0.5, BOT - TOP), new THREE.MeshLambertMaterial({ map: beltTex }), 0, -0.25, (BOT + TOP) / 2);
    floorBox(A.group, HW * 2 + 3, 8, matTex(TEX.concrete, 3, 3), 0.02, 0, TOP - 4);
    for (const x of [-HW - 0.3, HW + 0.3]) mesh(A.group, new THREE.BoxGeometry(0.5, 1.4, BOT - TOP + 2), MAT.hazard, x, 0.6, (BOT + TOP) / 2).material = matTex(TEX.hazard, 30, 1);
    for (let z = 8; z > TOP; z -= 9) lamp(A.group, 0, 5.5, z);
    mesh(A.group, new THREE.BoxGeometry(2, 0.2, 0.2), MAT.green, 0, 2.5, TOP - 0.5);
    const drum = new THREE.Group(); drum.position.set(0, 0.2, BOT + 0.9); A.group.add(drum);
    mesh(drum, new THREE.CylinderGeometry(1.1, 1.1, HW * 2, 10).rotateZ(Math.PI / 2), MAT.rust, 0, 0, 0);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const s = mesh(drum, new THREE.BoxGeometry(HW * 2, 0.2, 0.25), MAT.steel, 0, Math.cos(a) * 1.15, Math.sin(a) * 1.15); s.rotation.x = a; }
    const speed = t => t < 0 ? 0 : Math.min(5.2, 2 + t * 0.045);
    const BR = data.barrels || [], LANE = [-2.7, -0.9, 0.9, 2.7];
    const barrelG = new THREE.CylinderGeometry(0.45, 0.45, 1.3, 10).rotateZ(Math.PI / 2);
    const pool = []; for (let i = 0; i < 16; i++) pool.push(mesh(A.group, barrelG, MAT.rust, 0, -40, 0));
    const bz = (b, tms) => TOP - 2 + (b[2] + 3) * (tms - b[0]) / 1000;
    const live = []; let ptr = 0;
    let beltOff = 0;
    A.update = (dt, t) => {
      const tms = t * 1000; live.length = 0;
      while (ptr < BR.length && bz(BR[ptr], tms) > BOT + 2) ptr++;
      for (let i = ptr; i < BR.length && BR[i][0] <= tms; i++) if (bz(BR[i], tms) <= BOT + 2) live.push(i);
      let pi = 0;
      for (const i of live) { if (pi >= pool.length) break; const b = BR[i], m = pool[pi++]; const z = bz(b, tms); m.position.set(LANE[b[1]], 0.45, z); m.rotation.x = z * 2.2; }
      for (; pi < pool.length; pi++) pool[pi].position.y = -40;
      beltOff -= speed(t) * dt / ((BOT - TOP) / 28); beltTex.offset.y = beltOff;
      drum.rotation.x -= dt * 5;
    };
    const hitBy = new Set();
    A.impact = (p, t) => {
      const tms = t * 1000;
      for (const i of live) { if (hitBy.has(i)) continue; const b = BR[i]; const z = bz(b, tms); if (Math.abs(p.x - LANE[b[1]]) < 0.95 && Math.abs(p.z - z) < 0.7 && p.y < 0.85) { hitBy.add(i); return { dx: 0, dz: 1, f: 11 }; } }
      return null;
    };
    A.surface = (x, z, t) => (z > TOP && z < BOT ? [0, speed(t)] : null);
    A.hazard = p => (p.z > BOT - 0.6 ? 'grind' : null);
    A.finish = p => p.z < TOP - 0.3;
    A.collide = p => { p.x = clamp(p.x, -HW + 0.38, HW - 0.38); p.z = Math.max(p.z, TOP - 7.5); };
    A.ground = (x, z) => (Math.abs(x) < HW + 1.5 && z > TOP - 8 && z < BOT + 0.5 ? 0 : null);
    A.spawn = (i, n) => [LANE[i % 4] * 0.9, 0.1, 2 + (i / 4 | 0) * 1.4];
    return A;
  },

  // ---------------------------------------------------- 6. ТОННЕЛЬ: ниши на одну меньше
  tunnel(data) {
    const HX = 11, IN = 2.4, SLOTX = [-8, -4, 0, 4, 8];
    const slotPos = s => [SLOTX[s % 5], s < 5 ? -1 : 1];
    const A = base({ size: 10.8, title: 'ТОННЕЛЬ', desc: 'Сейчас пройдёт поезд. Открытых ниш в стенах на одну меньше, чем вас. Займи нишу первым — остальных размажет.' });
    floorBox(A.group, HX * 2, IN * 2 + 3, matTex(TEX.concrete, 8, 2));
    for (const z of [-0.75, 0.75]) mesh(A.group, new THREE.BoxGeometry(HX * 2 + 40, 0.12, 0.12), MAT.steel, 0, 0.06, z);
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.08, 2.2), MAT.rust, 30); const m4 = new THREE.Matrix4();
    for (let i = 0; i < 30; i++) { m4.makeTranslation(-HX - 10 + i * 1.45, 0.02, 0); sleepers.setMatrixAt(i, m4); } A.group.add(sleepers);
    const wallMat = matTex(TEX.concrete, 2, 1);
    for (const side of [-1, 1]) {
      let x0 = -HX - 15;
      for (const sx of [...SLOTX, HX + 15]) {
        const x1 = sx === HX + 15 ? sx : sx - 0.8, w = x1 - x0;
        if (w > 0) mesh(A.group, new THREE.BoxGeometry(w, 3.2, 0.6), wallMat, (x0 + x1) / 2, 1.6, side * (IN + 0.3));
        x0 = sx + 0.8;
      }
      for (const sx of SLOTX) {
        mesh(A.group, new THREE.BoxGeometry(1.8, 3.2, 0.4), wallMat, sx, 1.6, side * (IN + 1.5));
        for (const dx of [-0.85, 0.85]) mesh(A.group, new THREE.BoxGeometry(0.1, 3.2, 1.3), wallMat, sx + dx, 1.6, side * (IN + 0.95));
      }
    }
    const shutters = [], lights = [];
    for (let s = 0; s < 10; s++) {
      const [x, side] = slotPos(s);
      shutters.push(mesh(A.group, new THREE.BoxGeometry(1.6, 3, 0.15), matTex(TEX.metal, 1, 2), x, 1.5, side * (IN + 0.25)));
      lights.push(mesh(A.group, new THREE.BoxGeometry(0.5, 0.25, 0.25), MAT.dark, x, 3.35, side * (IN + 0.4)));
    }
    for (const x of [-6, 0, 6]) lamp(A.group, x, 5.5, 0);
    const beacons = [-HX + 0.5, HX - 0.5].map(x => mesh(A.group, new THREE.BoxGeometry(0.4, 0.4, 0.4), MAT.dark, x, 3.3, 0));
    // поезд
    const train = new THREE.Group(); A.group.add(train);
    mesh(train, new THREE.BoxGeometry(16, 3, 3.6), MAT.rust, 0, 1.7, 0);
    mesh(train, new THREE.BoxGeometry(0.2, 2.4, 3.2), MAT.dark, 8.05, 1.7, 0);
    for (const z of [-1, 1]) mesh(train, new THREE.BoxGeometry(0.15, 0.4, 0.5), MAT.lamp, 8.15, 0.8, z);
    train.visible = false;
    let wave = null, claims = new Map(), myClaimSent = -1, hornDone = false;
    function setWave(w) { wave = { nooks: new Set(w.nooks), at: w.at }; claims = new Map(w.claims || []); myClaimSent = -1; hornDone = false; }
    if (data.st && data.st.wave) setWave(data.st.wave);
    A.onEvent = m => {
      if (m.e === 'wave') { setWave(m); sfx.pick(); }
      else if (m.e === 'claim') { claims.set(m.i, m.id); if (m.id === myId) sfx.click(); }
    };
    const trainX = now => -48 + (now - wave.at) * 0.062;
    A.update = (dt, t, now) => {
      const sn = serverNow();
      for (let s = 0; s < 10; s++) {
        const open = wave && wave.nooks.has(s);
        shutters[s].position.y = open ? 4.6 : 1.5;
        const c = claims.get(s);
        lights[s].material = !open ? MAT.dark : c ? suitMat(ents.get(c) ? ents.get(c).color : 0) : MAT.green;
      }
      const warnOn = wave && sn > wave.at - 3500 && sn < wave.at + 1500;
      beacons.forEach(b => { b.material = warnOn && ((now * 4) | 0) % 2 ? MAT.red : MAT.dark; });
      if (wave && !hornDone && sn > wave.at - 1600) { hornDone = true; sfx.horn(); }
      if (wave && sn > wave.at - 200 && sn < wave.at + 1600) { train.visible = true; train.position.set(trainX(sn), 0, 0); if (Math.abs(train.position.x) < 12) shake = Math.max(shake, 0.25); }
      else train.visible = false;
    };
    const canEnter = s => wave && wave.nooks.has(s) && (!claims.has(s) || claims.get(s) === myId);
    A.collide = (p, e) => {
      p.x = clamp(p.x, -HX + 0.4, HX - 0.4);
      const side = p.z < 0 ? -1 : 1, s = SLOTX.findIndex(x => Math.abs(p.x - x) < 0.42) + (side > 0 ? 5 : 0);
      const inCol = SLOTX.some(x => Math.abs(p.x - x) < 0.42);
      if (Math.abs(p.z) > IN - 0.4) {
        if (inCol && canEnter(s)) { p.z = clamp(p.z, -(IN + 1.05), IN + 1.05); if (Math.abs(p.z) > IN) { const x = SLOTX[s % 5]; p.x = clamp(p.x, x - 0.4, x + 0.4); } }
        else p.z = side * (IN - 0.4);
      }
    };
    A.afterMove = e => {
      if (!wave || Math.abs(e.pos.z) < IN + 0.2) return;
      const s = SLOTX.findIndex(x => Math.abs(e.pos.x - x) < 0.6) + (e.pos.z > 0 ? 5 : 0);
      if (s >= 0 && wave.nooks.has(s) && !claims.has(s) && myClaimSent !== s) { myClaimSent = s; send({ t: 'nook', i: s }); }
    };
    A.hazard = p => {
      if (!wave) return null;
      const sn = serverNow();
      if (sn < wave.at - 100 || sn > wave.at + 1600) return null;
      const tx = trainX(sn);
      return p.x > tx - 8.3 && p.x < tx + 8.3 && Math.abs(p.z) < IN + 0.05 ? 'train' : null;
    };
    A.hud = () => {
      if (!wave) return null;
      const left = (wave.at - serverNow()) / 1000;
      if (left < -1.5) return null;
      return { text: left > 0 ? 'ПОЕЗД ЧЕРЕЗ ' + left.toFixed(1) : 'ПОЕЗД!', alert: left < 2, bar: clamp(left / 5, 0, 1) };
    };
    A.ground = (x, z) => (Math.abs(x) < HX && Math.abs(z) < IN + 1.3 ? 0 : null);
    A.spawn = (i, n) => [(n > 1 ? (i / (n - 1) - 0.5) * 14 : 0), 0.1, (i % 2 ? 0.8 : -0.8)];
    return A;
  },

  // ---------------------------------------------------- 7. ХРЕБЕТ: горячая картошка
  spine(data) {
    const half = 7;
    const A = base({ size: 7.8, title: 'ХРЕБЕТ', desc: 'На шее у одного — устройство с таймером. Передай его другому рывком-толчком. Когда таймер дойдёт до нуля, хребет носителя сломается.' });
    floorBox(A.group, half * 2, half * 2, matTex(TEX.tile, 7, 7));
    addWalls(A.group, half, half, 1.6, matTex(TEX.concrete, 4, 1));
    const pillars = [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]].map(([x, z]) => [x, z, 0.6, 0.6]);
    for (const [x, z] of pillars) mesh(A.group, new THREE.BoxGeometry(1.2, 4, 1.2), MAT.dark, x, 2, z);
    lamp(A.group, 0, 5.5, 0);
    const dev = new THREE.Group(); A.group.add(dev);
    mesh(dev, new THREE.BoxGeometry(0.42, 0.14, 0.42), MAT.dark, 0, 0, 0);
    const led = mesh(dev, new THREE.BoxGeometry(0.1, 0.06, 0.06), MAT.red, 0, 0.08, 0.2);
    dev.visible = false;
    let holder = null, boomAt = 0, beepT = 0;
    if (data.st && data.st.holder) { holder = data.st.holder.id; boomAt = data.st.holder.at; }
    A.onEvent = m => { if (m.e === 'holder') { holder = m.id; boomAt = m.at; sfx.pick(); if (m.id === myId && navigator.vibrate) navigator.vibrate(60); } };
    A.update = (dt, t, now) => {
      const h = holder && ents.get(holder);
      dev.visible = !!(h && h.visible);
      if (!dev.visible) return;
      dev.position.set(h.pos.x, h.pos.y + 1.33 + h.rb.body.position.y, h.pos.z); dev.rotation.y = h.yaw;
      const left = (boomAt - serverNow()) / 1000;
      led.visible = ((now * (left < 3 ? 8 : 3)) | 0) % 2 === 0;
      beepT -= dt; if (beepT <= 0 && left > 0) { beepT = clamp(left / 8, 0.1, 0.9); sfx.beep(); }
    };
    A.speedMul = e => (e.id === holder ? 1.1 : 1);
    A.tagSt = e => (e.id === holder ? '⏱ ' : '');
    A.hud = () => {
      if (!holder || !ents.get(holder)) return null;
      const left = Math.max(0, (boomAt - serverNow()) / 1000), mine = holder === myId;
      return { text: (mine ? 'У ТЕБЯ! ПЕРЕДАЙ  ' : '#' + pad2(ents.get(holder).num) + ' ' + ents.get(holder).name + '  ') + left.toFixed(1), alert: mine };
    };
    A.collide = p => { clampBox(p, half - 0.4); boxBlock(p, pillars); };
    A.spawn = (i, n) => { const a = i / Math.max(1, n) * Math.PI * 2; return [Math.sin(a) * 4.8, 0.1, Math.cos(a) * 4.8]; };
    return A;
  },

  // ---------------------------------------------------- 8. ЗА СТОЛОМ: ешь, пока надзиратель не смотрит
  table(data) {
    const A = base({ size: 5.2, camY: 0.4, seated: true, title: 'ЗА СТОЛОМ', desc: 'Ешь горох, пока надзиратель стоит спиной. Когда он оборачивается — сразу отпускай. Поймает с ложкой у рта — выстрел. Кто первым доест, тот победил.' });
    floorBox(A.group, 14, 10, matTex(TEX.tile, 7, 5));
    mesh(A.group, new THREE.BoxGeometry(7.6, 0.15, 2.1), matTex(TEX.wood, 3, 1), 0, 0.8, 0);
    for (const [x, z] of [[-3.5, -0.9], [3.5, -0.9], [-3.5, 0.9], [3.5, 0.9]]) mesh(A.group, new THREE.BoxGeometry(0.12, 0.8, 0.12), MAT.dark, x, 0.4, z);
    lamp(A.group, 0, 3.2, 0);
    mesh(A.group, new THREE.ConeGeometry(2.6, 2.6, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe3a8, transparent: true, opacity: 0.05, depthWrite: false }), 0, 1.9, 0);
    const SEATS = [[-2.4, 1], [-0.8, 1], [0.8, 1], [2.4, 1], [-2.4, -1], [-0.8, -1], [0.8, -1], [2.4, -1]];
    const peaG = new THREE.SphereGeometry(0.34, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), peaM = new THREE.MeshLambertMaterial({ color: 0x8fb33a, emissive: 0x1a2a05 });
    const peas = SEATS.map(([x, s]) => {
      const sx = x, sz = s * 1.4;
      mesh(A.group, new THREE.BoxGeometry(0.6, 0.45, 0.55), MAT.dark, sx, 0.22, sz + s * 0.1);
      mesh(A.group, new THREE.CylinderGeometry(0.33, 0.28, 0.04, 12), MAT.steel, sx, 0.9, s * 0.55);
      const p = mesh(A.group, peaG, peaM, sx, 0.91, s * 0.55); return p;
    });
    // надзиратель
    const boss = makeSubject(8, 2, 0, 1.3);
    boss.root.position.set(-4.9, 0, 0);
    const gun = mesh(boss.armR, SG.gun, MAT.dark, 0, -0.5, 0.15);
    A.group.add(boss.root);
    const flash = mesh(A.group, new THREE.BoxGeometry(0.3, 0.3, 0.3), MAT.amber, 0, -9, 0);
    const LK = data.looks || [];
    const look = tms => { for (const l of LK) { if (tms < l[0]) return { st: 'idle' }; if (tms < l[1]) return { st: 'turn', k: (tms - l[0]) / (l[1] - l[0]) }; if (tms < l[2]) return { st: 'look' }; if (tms < l[2] + 350) return { st: 'back', k: (tms - l[2]) / 350 }; } return { st: 'idle' }; };
    const prog = new Map((data.st && data.st.prog) || []);
    let eating = false, lastState = 'idle';
    A.seatOf = e => { const i = G ? G.order.indexOf(e.id) : 0; return SEATS[Math.max(0, i) % 8]; };
    A.onEvent = m => { if (m.e === 'prog') for (const [id, v] of m.p) prog.set(id, v); if (m.e === 'dead' && m.k === 'shot') { flash.position.set(-4.6, 1.6, 0.4); setTimeout(() => flash.position.y = -9, 90); } };
    A.update = (dt, t, now) => {
      const L = look(t * 1000);
      const yaw = L.st === 'idle' ? -Math.PI / 2 : L.st === 'turn' ? lerp(-Math.PI / 2, Math.PI / 2, L.k) : L.st === 'look' ? Math.PI / 2 : lerp(Math.PI / 2, -Math.PI / 2, L.k);
      boss.root.rotation.y = yaw;
      poseSubject(boss, 0, 0, 0, now);
      boss.armR.rotation.x = L.st === 'look' ? -1.5 : -0.2;
      if (L.st === 'turn' && lastState !== 'turn') sfx.creak();
      lastState = L.st;
      SEATS.forEach((s, i) => {
        const id = G && G.order[i];
        const e = id && ents.get(id);
        const v = e ? (e === me ? Math.max(prog.get(id) || 0, me.localProg || 0) : prog.get(id) || 0) : 100;
        const k = 1 - v / 100;
        peas[i].visible = k > 0.02 && !!e;
        peas[i].scale.set(0.4 + k * 0.6, 0.2 + k * 0.9, 0.4 + k * 0.6);
      });
      // своё поедание
      if (me && me.alive && me.visible && t >= 0) {
        const want = eatHeld();
        if (want !== eating) { eating = want; send({ t: 'eat', v: want ? 1 : 0 }); }
        if (eating) me.localProg = Math.min(100, Math.max(me.localProg || 0, prog.get(myId) || 0) + dt * 10.5);
        me.anim = eating ? 4 : 5;
      } else if (me) { if (eating) { eating = false; send({ t: 'eat', v: 0 }); } me.anim = 5; }
    };
    A.hud = t => {
      const L = look(t * 1000);
      if (L.st === 'look') return { text: 'НЕ ЕШЬ!', alert: true };
      if (L.st === 'turn') return { text: 'ОБОРАЧИВАЕТСЯ', alert: true };
      return { text: 'ЕШЬ' };
    };
    A.side = () => {
      if (!G) return '';
      return G.order.map(id => { const e = ents.get(id); if (!e) return ''; const v = e === me ? Math.max(prog.get(id) || 0, me.localProg || 0) : prog.get(id) || 0; return `<div class="r" style="${e.alive ? '' : 'opacity:.4;text-decoration:line-through'}"><span class="n" style="color:${hex(PALETTE[e.color])}">#${pad2(e.num)} ${esc(e.name)}</span><span class="bar"><i style="width:${v.toFixed(0)}%"></i></span></div>`; }).join('');
    };
    A.spawn = (i) => { const [x, s] = SEATS[i % 8]; return [x, 0, s * 1.45]; };
    A.seatYaw = i => (SEATS[i % 8][1] > 0 ? Math.PI : 0);
    return A;
  },

  // ---------------------------------------------------- 9. ЗАРАЗА: салки со шприцем
  infect(data) {
    const half = 8;
    const A = base({ size: 8.8, title: 'ЗАРАЗА', desc: 'Заражённый передаёт вирус рывком-толчком. Через 60 секунд все заражённые умрут. Убегай — или заражай других.' });
    floorBox(A.group, half * 2, half * 2, matTex(TEX.tile, 8, 8));
    addWalls(A.group, half, half, 1.4, matTex(TEX.concrete, 5, 1));
    const crates = [[-4, -2, 0.7, 0.7], [3.5, -4, 1, 0.6], [4, 3, 0.6, 1.1], [-3, 4.5, 1.1, 0.6], [0, 0, 0.6, 0.6]];
    for (const [x, z, w, d] of crates) mesh(A.group, new THREE.BoxGeometry(w * 2, 1.2, d * 2), matTex(TEX.wood, 1, 1), x, 0.6, z);
    for (const x of [-4, 4]) lamp(A.group, x, 5.5, 0);
    const inf = new Set((data.st && data.st.inf) || []);
    const glowG = new THREE.SphereGeometry(0.75, 10, 6);
    const glows = []; for (let i = 0; i < 8; i++) { const g = mesh(A.group, glowG, MAT.glowGreen, 0, -20, 0); g.scale.set(1, 1.5, 1); glows.push(g); }
    A.onEvent = m => { if (m.e === 'inf') { inf.add(m.id); const e = ents.get(m.id); if (e) sparkBurst(e.pos.x, 1.2, e.pos.z, 12, 3, MAT.green); sfx.inject(); if (m.id === myId && navigator.vibrate) navigator.vibrate(80); } };
    A.update = () => {
      let i = 0;
      for (const id of inf) { const e = ents.get(id); if (!e || !e.visible || i >= glows.length) continue; glows[i++].position.set(e.pos.x, e.pos.y + 1, e.pos.z); }
      for (; i < glows.length; i++) glows[i].position.y = -20;
    };
    A.speedMul = e => (inf.has(e.id) ? 1.08 : 1);
    A.tagSt = e => (inf.has(e.id) ? '☣ ' : '');
    A.hud = () => {
      if (!me || !me.alive) return null;
      return inf.has(myId) ? { text: 'ТЫ ЗАРАЖЁН — ЗАРАЗИ ДРУГИХ', alert: true } : { text: 'НЕ ДАЙ СЕБЯ УКОЛОТЬ' };
    };
    A.side = () => G ? `<div class="r">Здоровых: ${G.order.filter(id => { const e = ents.get(id); return e && e.alive && !inf.has(id); }).length}</div>` : '';
    A.collide = p => { clampBox(p, half - 0.4); boxBlock(p, crates); };
    A.spawn = (i, n) => { const a = i / Math.max(1, n) * Math.PI * 2 + 0.5; return [Math.sin(a) * 5.8, 0.1, Math.cos(a) * 5.8]; };
    return A;
  },

  // ---------------------------------------------------- финал
  podium(data) {
    const A = base({ size: 4.4, camY: 1.1 });
    floorBox(A.group, 16, 9, matTex(TEX.concrete, 6, 3));
    lamp(A.group, 0, 5, 0);
    mesh(A.group, new THREE.ConeGeometry(1.6, 4.6, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe3a8, transparent: true, opacity: 0.07, depthWrite: false }), 0, 2.6, 0);
    const blocks = [[0, 1.3], [-1.75, 0.85], [1.75, 0.5]];
    A.bots = [];
    (data.top || []).forEach((p, i) => {
      let x, y, z = 0;
      if (i < 3) {
        const [bx, h] = blocks[i];
        mesh(A.group, new THREE.BoxGeometry(1.5, h, 1.5), matTex(TEX.metal, 1, h), bx, h / 2, 0);
        mesh(A.group, new THREE.PlaneGeometry(0.7, 0.7), new THREE.MeshBasicMaterial({ map: pixTex(16, 16, g => { g.fillStyle = '#d9d2c3'; g.font = 'bold 14px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), 8, 9); }, 0), transparent: true }), bx, h / 2, 0.76);
        x = bx; y = h;
      } else { const k = i - 3; x = (k % 2 ? 1 : -1) * (3.2 + (k >> 1) * 1.1); y = 0; z = 0.4; }
      const rb = makeSubject(p.color, p.hat, p.num);
      rb.root.position.set(x, y, z);
      A.group.add(rb.root); A.bots.push({ rb, y, i });
      if (i >= 3) splat(x, 0, z + 0.5, 0.8);
    });
    A.update = (dt, t, now) => {
      for (const b of A.bots) {
        poseSubject(b.rb, 0, 0, 0, now);
        if (b.i === 0) { b.rb.armL.rotation.x = b.rb.armR.rotation.x = -2.9 + Math.sin(now * 5) * 0.15; b.rb.root.position.y = b.y + Math.abs(Math.sin(now * 3)) * 0.25; }
        else if (b.i < 3) { b.rb.head.rotation.x = 0.35; }
        else { b.rb.root.rotation.x = -1.45; b.rb.root.position.y = 0.17; }
      }
    };
    return A;
  },
};

// ================================================================ физика своего персонажа
const SPEED = 6.2, ACC = 42, AIR_ACC = 24, GRAV = 24, JUMP = 8.2, DASH = 16, DASH_T = 0.17, DASH_CD = 0.85;
const approach = (v, target, d) => v < target ? Math.min(target, v + d) : Math.max(target, v - d);
function canControl(t) {
  if (!me || !me.alive || !me.visible) return false;
  if (mode === 'lobby') return true;
  if (mode === 'game') return t >= 0 && !G.over && !arena.seated;
  return false;
}
function stepMe(dt, t) {
  const e = me, m = readMove();
  const sp = SPEED * (arena.speedMul ? arena.speedMul(e) : 1);
  if (e.dashT > 0) e.dashT -= dt;
  else {
    const acc = (e.grounded ? ACC : AIR_ACC) * (e.stun > 0 ? 0.12 : 1);
    e.vel.x = approach(e.vel.x, m.x * sp, acc * dt);
    e.vel.z = approach(e.vel.z, m.z * sp, acc * dt);
  }
  if (m.lengthSq() > 0.01 && e.dashT <= 0 && e.stun <= 0) e.tyaw = Math.atan2(m.x, m.z);
  if (jumpQ > 0 && (e.grounded || e.coyote > 0)) { e.vel.y = JUMP; e.grounded = false; e.coyote = 0; jumpQ = 0; sfx.jump(); }
  if (dashQ > 0 && e.dashCd <= 0 && e.stun <= 0) {
    let dx = m.x, dz = m.z;
    if (dx * dx + dz * dz < 0.01) { dx = Math.sin(e.yaw); dz = Math.cos(e.yaw); }
    const l = Math.hypot(dx, dz); dx /= l; dz /= l;
    e.vel.x = dx * DASH; e.vel.z = dz * DASH; if (!e.grounded) e.vel.y = Math.max(e.vel.y, 2.5);
    e.tyaw = Math.atan2(dx, dz);
    e.dashT = DASH_T; e.dashCd = DASH_CD; dashQ = 0; e.hitSet.clear(); sfx.dash();
  }
  e.dashCd -= dt; e.stun -= dt; e.coyote -= dt;
  e.vel.y = Math.max(e.vel.y - GRAV * dt, -28);
  if (e.grounded && arena.surface) { const s = arena.surface(e.pos.x, e.pos.z, t); if (s) { e.pos.x += s[0] * dt; e.pos.z += s[1] * dt; } }
  e.pos.addScaledVector(e.vel, dt);
  if (arena.collide) arena.collide(e.pos, e);
  for (const o of ents.values()) {
    if (o === e || !o.visible || !o.alive) continue;
    const dx = e.pos.x - o.pos.x, dz = e.pos.z - o.pos.z, d2 = dx * dx + dz * dz;
    if (d2 < 0.62 && d2 > 1e-6 && Math.abs(e.pos.y - o.pos.y) < 1.4) { const d = Math.sqrt(d2), k = (0.79 - d) * 0.5 / d; e.pos.x += dx * k; e.pos.z += dz * k; }
    if (e.dashT > 0 && !e.hitSet.has(o.id) && d2 < 1.5 && Math.abs(e.pos.y - o.pos.y) < 1.4) {
      e.hitSet.add(o.id);
      const d = Math.sqrt(d2) || 1;
      send({ t: 'hit', id: o.id, dx: -dx / d, dz: -dz / d });
      e.vel.x *= 0.25; e.vel.z *= 0.25; e.dashT = 0;
    }
  }
  const g = arena.ground(e.pos.x, e.pos.z, e.pos.y);
  if (g !== null && e.pos.y <= g && e.vel.y <= 0) {
    if (!e.grounded && e.vel.y < -9) e.squash = 0.25;
    e.pos.y = g; e.vel.y = 0; e.grounded = true; e.coyote = 0.1;
  } else if (g === null || e.pos.y > g + 0.05) e.grounded = false;
  if (mode === 'game' && !e.finished) {
    if (e.pos.y < arena.killY) return die('fall');
    const h = arena.hazard && arena.hazard(e.pos, t, e);
    if (h) return die(h);
    const im = arena.impact && arena.impact(e.pos, t, e);
    if (im) { e.vel.set(im.dx * im.f, 5, im.dz * im.f); e.stun = 0.55; e.dashT = 0; e.grounded = false; sfx.hit(); shake = Math.max(shake, 0.3); if (navigator.vibrate) navigator.vibrate(40); }
    if (arena.finish && arena.finish(e.pos)) { e.finished = true; send({ t: 'fin' }); sfx.pick(); }
  } else if (mode !== 'game' && e.pos.y < -10) { const s = arena.spawn(0, 1); e.pos.set(s[0], 3, s[2]); e.vel.set(0, 0, 0); }
}
function updateMe(dt, t) {
  if (!me || !arena) return;
  jumpQ -= dt; dashQ -= dt;
  if (canControl(t)) {
    let left = Math.min(dt, 0.1);
    while (left > 1e-4 && me.alive) { const h = Math.min(left, 1 / 90); stepMe(h, t - (left - h)); left -= h; }
    if (me.alive && arena.afterMove) arena.afterMove(me, t);
    me.anim = !me.grounded ? 2 : me.dashT > 0 ? 3 : (Math.hypot(me.vel.x, me.vel.z) > 0.5 ? 1 : 0);
  } else if (me.visible && !arena.seated) {
    const g = arena.ground(me.pos.x, me.pos.z, me.pos.y + 0.5);
    if (g !== null) me.pos.y = g;
    me.anim = 0;
  }
}
function die(kind) {
  if (!me || !me.alive) return;
  me.alive = false;
  send({ t: 'die', k: kind });
  explodeEnt(me, kind);
}
let sendAcc = 0, lastSent = '';
function netSend(dt) {
  sendAcc += dt;
  if (sendAcc < 0.066 || !me || !myId) return;
  sendAcc = 0;
  const p = [+me.pos.x.toFixed(2), +me.pos.y.toFixed(2), +me.pos.z.toFixed(2), +me.yaw.toFixed(2), me.visible ? me.anim : 9];
  const s = p.join(',');
  if (s === lastSent) return;
  lastSent = s;
  send({ t: 's', p });
}

// ================================================================ обновление всех персонажей
function updateEnts(dt, t, now) {
  const k = 1 - Math.exp(-14 * dt);
  for (const e of ents.values()) {
    if (e !== me) {
      if (e.snap) { e.pos.copy(e.tgt); e.snap = false; }
      else if (e.pos.distanceToSquared(e.tgt) > 25) e.pos.copy(e.tgt);
      else e.pos.lerp(e.tgt, k);
    }
    e.yaw = angLerp(e.yaw, e.tyaw, 1 - Math.exp(-16 * dt));
    const sp = Math.hypot(e.pos.x - e.lastPos.x, e.pos.z - e.lastPos.z) / Math.max(dt, 1e-3);
    e.speed = lerp(e.speed, Math.min(sp, 18), 0.3);
    e.lastPos.copy(e.pos);
    if (!e.visible) continue;
    e.phase += e.speed * dt * 2.4;
    e.rb.root.position.copy(e.pos);
    e.rb.root.rotation.y = e.yaw;
    poseSubject(e.rb, e.phase, e.speed, e.anim, now);
    e.squash = Math.max(0, e.squash - dt * 1.5);
    e.rb.body.scale.set(1 + e.squash * 0.6, 1 - e.squash, 1 + e.squash * 0.6);
    const g = arena ? arena.ground(e.pos.x, e.pos.z, e.pos.y + 0.3) : 0;
    if (g === null || arena.seated) e.shadow.visible = false;
    else { e.shadow.visible = true; e.shadow.position.set(e.pos.x, g + 0.03, e.pos.z); e.shadow.scale.setScalar(clamp(1 - (e.pos.y - g) * 0.15, 0.4, 1)); }
    if (e.emoT > 0) { e.emoT -= dt; if (e.emoT <= 0) e.tag.querySelector('.em').textContent = ''; }
  }
}

// ================================================================ камера
const camTgt = new THREE.Vector3(), camGoal = new THREE.Vector3(), camDir = new THREE.Vector3(0, 0.8, 0.6).normalize();
const shakeV = new THREE.Vector3();
let camSnap = true;
function focusEnt() {
  if (me && me.visible) return me;
  if (G) for (const id of G.order) { const e = ents.get(id); if (e && e.visible) return e; }
  return null;
}
function updateCamera(dt) {
  const S = arena ? arena.size : 8;
  const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const portrait = camera.aspect < 1;
  const dW = S * 0.98 / (tv * camera.aspect), dH = S * 0.95 / tv;
  const D = Math.max(dH, Math.min(dW, S * 2.4));
  camGoal.set(0, arena ? arena.camY : 0, mode === 'menu' || mode === 'final' ? 0 : S * 0.1);
  const f = focusEnt();
  if (f && mode !== 'menu' && mode !== 'final' && !(arena && arena.seated)) {
    if (arena.track) { camGoal.x = f.pos.x * 0.3; camGoal.z = f.pos.z - S * 0.15; }
    else { const k = portrait ? 0.45 : 0.15; camGoal.x += f.pos.x * k; camGoal.z += f.pos.z * k; }
  }
  if (camSnap) { camTgt.copy(camGoal); camSnap = false; } else camTgt.lerp(camGoal, 1 - Math.exp(-(arena && arena.track ? 6 : 4) * dt));
  const side = camera.aspect > 1 && (mode === 'menu' || (mode === 'final' && innerHeight < 520)) ? S * (mode === 'menu' ? 0.9 : 0.55) : 0;
  camera.position.copy(camTgt).addScaledVector(camDir, D);
  camera.position.x += side;
  if (shake > 0) camera.position.add(shakeV.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(shake * 0.35));
  camera.lookAt(camTgt.x + side, camTgt.y, camTgt.z);
  scene.fog.near = D * 0.85; scene.fog.far = D + 40;
}

// ================================================================ UI
const show = (sel, v = true) => $(sel).classList.toggle('hide', !v);
let toastT = null;
function toast(msg) { const t = $('#toast'); t.textContent = msg; show('#toast'); clearTimeout(toastT); toastT = setTimeout(() => show('#toast', false), 2200); }
const prof = {
  name: localStorage.getItem('rp_name') || '',
  color: +(localStorage.getItem('rp_color') ?? (Math.random() * 10 | 0)),
  hat: +(localStorage.getItem('rp_hat') ?? (Math.random() * 6 | 0)),
};
const previewNum = 1 + (Math.random() * 98 | 0);
function buildMenu() {
  $('#name').value = prof.name;
  const cw = $('#colors'); cw.innerHTML = '';
  PALETTE.forEach((c, i) => {
    const b = document.createElement('button'); b.className = 'sw' + (i === prof.color ? ' on' : ''); b.style.background = hex(c);
    b.onclick = () => { prof.color = i; localStorage.setItem('rp_color', i); buildMenu(); };
    cw.appendChild(b);
  });
  const hw = $('#hats'); hw.innerHTML = '';
  HEADS.forEach((n, i) => {
    const b = document.createElement('button'); b.className = 'chip' + (i === prof.hat ? ' on' : ''); b.textContent = n;
    b.onclick = () => { prof.hat = i; localStorage.setItem('rp_hat', i); buildMenu(); };
    hw.appendChild(b);
  });
  if (arena && arena.setRobot) arena.setRobot(prof.color, prof.hat, previewNum);
}
function enterMenu() {
  mode = 'menu';
  setArena('menu');
  buildMenu();
  show('#loading', false); show('#menu');
  const q = new URLSearchParams(location.search).get('room');
  if (q) { $('#code').value = q.toUpperCase().slice(0, 4); $('#join').classList.add('red'); $('#create').classList.remove('red'); }
}
async function enterRoom(kind) {
  initAudio();
  const name = $('#name').value.trim().slice(0, 14);
  prof.name = name; localStorage.setItem('rp_name', name);
  const code = $('#code').value.trim().toUpperCase();
  if (kind === 'join' && code.length !== 4) { $('#menuErr').textContent = 'Введи код из 4 букв'; return; }
  $('#menuErr').textContent = 'Подключение…';
  $('#create').disabled = $('#join').disabled = true;
  try {
    if (!ws || ws.readyState !== 1) await connect();
    send({ t: kind, code, name, color: prof.color, hat: prof.hat });
  } catch (e) { $('#menuErr').textContent = 'Нет связи с сервером'; }
  setTimeout(() => { $('#create').disabled = $('#join').disabled = false; }, 800);
}
$('#create').onclick = () => enterRoom('create');
$('#join').onclick = () => enterRoom('join');
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') enterRoom('join'); });
$('#name').addEventListener('keydown', e => { if (e.key === 'Enter') enterRoom($('#code').value.trim().length === 4 ? 'join' : 'create'); });
$('#mute').onclick = () => setMuted(!muted);
$('#leave').onclick = () => { if (confirm('Покинуть лобби?')) location.href = location.pathname; };
$('#reconnect').onclick = () => { location.href = location.pathname + (roomCode ? '?room=' + roomCode : ''); };
$('#lobbyToggle').onclick = () => { $('#lobby').classList.toggle('mini'); $('#lobbyToggle').textContent = $('#lobby').classList.contains('mini') ? '▸' : '▾'; };
$('#share').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + roomCode;
  try {
    if (navigator.share) await navigator.share({ title: 'ПОДОПЫТНЫЕ', text: 'Заходи в лобби ' + roomCode, url });
    else { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); }
  } catch (e) { try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch (_) { toast(url); } }
};
$('#start').onclick = () => send({ t: 'start' });

let room = null;
function renderLobby() {
  if (!room) return;
  $('#lcode').textContent = room.code;
  const isHost = room.host === myId;
  const pl = $('#plist'); pl.innerHTML = '';
  for (const p of room.players) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot" style="background:${hex(PALETTE[p.color])}"></span><span class="nm">#${pad2(p.num)} ${esc(p.name)}${p.id === myId ? ' <span style="color:var(--dim)">(ты)</span>' : ''}</span>${p.id === room.host ? '<span style="color:var(--dim)">ХОСТ</span>' : ''}`;
    pl.appendChild(li);
  }
  show('#hostCtl', isHost); show('#waitHost', !isHost);
  const rr = $('#roundsRow'); rr.innerHTML = 'Симуляций:';
  for (const n of [3, 5, 9, 12]) {
    const b = document.createElement('button'); b.className = 'chip' + (room.rounds === n ? ' on' : ''); b.textContent = n;
    b.onclick = () => send({ t: 'rounds', n }); rr.appendChild(b);
  }
  $('#lobbyHint').textContent = room.players.length < 2 ? 'Отправь друзьям код или ссылку. Можно начать одному — потренироваться.' : (isTouch ? 'Пока ждёте — можно толкаться.' : 'WASD — бег · Пробел — прыжок · Shift/ЛКМ — толчок · 1-6 — эмоции');
}
function setTouchLayout(seated) {
  show('#joyzone', !seated); show('#bJump', !seated); show('#bDash', !seated); show('#bEat', !!seated);
}
function enterLobby() {
  mode = 'lobby'; G = null;
  setArena('lobby');
  clearFx();
  ['#menu', '#hud', '#banner', '#side', '#intro', '#result', '#final', '#go', '#board'].forEach(s => show(s, false));
  show('#lobby'); show('#tools'); show('#touch', isTouch); setTouchLayout(false);
  for (const e of ents.values()) { e.alive = true; e.finished = false; setVisible(e, true); e.snap = true; }
  if (me) { const s = arena.spawn(); me.pos.set(s[0], 0.1, s[2]); me.vel.set(0, 0, 0); me.tgt.copy(me.pos); }
  renderLobby(); resize();
}

// ---------- табло выбора симуляции
const grid = $('#grid');
GAMES.forEach(g => { const c = document.createElement('div'); c.className = 'cell'; c.dataset.id = g.id; c.innerHTML = `<span class="ic">${g.ic}︎</span>${g.name}`; grid.appendChild(c); });
let boardTimers = [];
function runBoard(gid, played, round, rounds) {
  boardTimers.forEach(clearTimeout); boardTimers = [];
  const cells = [...grid.children];
  cells.forEach(c => { c.className = 'cell' + (played.includes(c.dataset.id) ? ' done' : ''); });
  $('#boardTtl').textContent = `СИМУЛЯЦИЯ ${pad2(round)} / ${pad2(rounds)}`;
  show('#board');
  const cand = cells.filter(c => !c.classList.contains('done') || c.dataset.id === gid);
  const target = cells.find(c => c.dataset.id === gid);
  const cross = $('#cross');
  const moveTo = c => { const r = c.getBoundingClientRect(); cross.style.left = (r.left + r.width / 2) + 'px'; cross.style.top = (r.top + r.height / 2) + 'px'; cells.forEach(x => x.classList.remove('cur')); c.classList.add('cur'); sfx.click(); };
  let tAcc = 0;
  const hops = 11;
  for (let i = 0; i < hops; i++) {
    tAcc += 70 + i * i * 4;
    const c = i === hops - 1 ? target : cand[Math.random() * cand.length | 0];
    boardTimers.push(setTimeout(() => moveTo(c), tAcc));
  }
  boardTimers.push(setTimeout(() => { target.classList.remove('cur'); target.classList.add('pick'); sfx.pick(); }, tAcc + 120));
}

// ---------- раунд
let lastCount = 99, goShown = false, introShown = false;
function startGame(m) {
  mode = 'game';
  G = { g: m.g, startAt: m.startAt, dur: m.dur / 1000, round: m.round, rounds: m.rounds, order: m.order, over: false };
  offset = offset || (m.now - Date.now());
  const data = Object.assign({}, m.data, { st: m.st });
  setArena(m.g, data);
  clearFx();
  const dead = new Set(m.dead || []), fin = new Set((m.st && m.st.fin) || []);
  for (const e of ents.values()) {
    const idx = m.order.indexOf(e.id);
    const inGame = idx >= 0 && !dead.has(e.id);
    e.alive = inGame; e.finished = fin.has(e.id); setVisible(e, inGame); e.localProg = 0;
    if (idx >= 0) {
      const s = arena.spawn(idx, m.order.length);
      e.pos.set(s[0], s[1], s[2]); e.tgt.copy(e.pos);
      e.yaw = e.tyaw = arena.seatYaw ? arena.seatYaw(idx) : (Math.atan2(-s[0], -s[2]) || 0);
      if (arena.track) e.yaw = e.tyaw = Math.PI;
    }
    e.vel.set(0, 0, 0); e.dashT = 0; e.stun = 0; e.anim = arena.seated ? 5 : 0; e.snap = true;
  }
  if (me && m.spect) { me.alive = false; setVisible(me, false); }
  ['#menu', '#lobby', '#result', '#final', '#banner', '#go', '#intro'].forEach(s => show(s, false));
  show('#hud'); show('#side', !!arena.side); show('#tools'); show('#touch', isTouch && !m.spect); setTouchLayout(arena.seated);
  $('#introRound').textContent = `СИМУЛЯЦИЯ ${pad2(m.round)} / ${pad2(m.rounds)}`;
  $('#introTitle').textContent = arena.title;
  $('#introDesc').textContent = arena.desc;
  $('#introCtl').textContent = arena.seated ? (isTouch ? 'Зажми кнопку ЕСТЬ' : 'Зажми пробел или ЛКМ, чтобы есть') : (isTouch ? 'Джойстик слева · ПРЫЖОК и ТОЛЧОК справа' : 'WASD — бег · Пробел — прыжок · Shift / ЛКМ — толчок');
  $('#count').textContent = '';
  const t = gameT();
  introShown = false;
  if (t < -5.8 && !m.spect) runBoard(m.g, m.played || [], m.round, m.rounds); else show('#board', false);
  lastCount = 99; goShown = t > 0.5;
  resize();
}
function updateHud(t) {
  if (mode !== 'game' || !G) return;
  if (t < 0) {
    if (t > -5.6 && !introShown) { introShown = true; show('#board', false); show('#intro'); }
    const c = Math.ceil(-t);
    if (introShown && c <= 3 && c !== lastCount) { lastCount = c; $('#count').textContent = c; sfx.beep(); }
  } else if (!goShown) {
    goShown = true; show('#intro', false); show('#board', false); sfx.go();
    const go = $('#go'); show('#go'); go.style.animation = 'none'; void go.offsetWidth; go.style.animation = '';
    setTimeout(() => show('#go', false), 900);
  }
  $('#hRound').innerHTML = `<b>${pad2(G.round)}/${pad2(G.rounds)}</b> ${esc(arena.title)}`;
  const left = G.dur - Math.max(0, t);
  $('#timer').textContent = fmtTime(left);
  if (t > 0 && left < 5.5 && left > 0 && Math.ceil(left) !== updateHud.lastTick) { updateHud.lastTick = Math.ceil(left); sfx.click(); }
  let alive = 0; for (const id of G.order) { const e = ents.get(id); if (e && e.alive) alive++; }
  $('#hAlive').innerHTML = `Живы: <b>${alive}</b>`;
  const b = arena.hud && t >= 0 && !G.over ? arena.hud(t) : null;
  const bn = $('#banner');
  if (b && me && (me.alive || arena.kind === 'tunnel' || arena.kind === 'spine')) {
    show('#banner'); bn.classList.toggle('alert', !!b.alert);
    bn.innerHTML = esc(b.text) + (b.bar != null ? `<div class="bar"><i style="width:${(b.bar * 100).toFixed(1)}%"></i></div>` : '');
  } else show('#banner', false);
  if (me && me.finished && !G.over) { show('#banner'); bn.classList.remove('alert'); bn.textContent = 'ВЫБРАЛСЯ'; }
  if (arena.side) $('#side').innerHTML = arena.side(t);
}
function showResult(m) {
  if (G) G.over = true;
  for (const id in m.scores) { const e = ents.get(+id); if (e) e.score = m.scores[id]; }
  let html = `<h2>${m.last ? 'ИСПЫТАНИЯ ОКОНЧЕНЫ' : 'ИТОГИ СИМУЛЯЦИИ'}</h2><div class="sep"></div>`;
  let place = 1;
  m.groups.forEach(gr => {
    gr.forEach(id => {
      const e = ents.get(id); if (!e) return;
      html += `<div class="rrow${e.alive || e.finished ? '' : ' dead'}"><span class="pl">${place}.</span><span class="sq" style="background:${hex(PALETTE[e.color])}"></span><span class="nm">#${pad2(e.num)} ${esc(e.name)}${id === myId ? ' (ты)' : ''}</span><span class="pts">+${m.pts[id] || 0}</span><span class="tot">${e.score}</span></div>`;
    });
    place++;
  });
  html += `<div class="hint">${m.last ? 'Подсчёт выживших…' : 'Подготовка следующей симуляции…'}</div>`;
  $('#result').innerHTML = html;
  show('#result'); show('#banner', false);
}
function showFinal(m) {
  mode = 'final'; G = null;
  for (const p of m.ranking) { const e = ents.get(p.id); if (e) e.score = p.score; }
  for (const e of ents.values()) setVisible(e, false);
  clearFx();
  setArena('podium', { top: m.ranking });
  sfx.win();
  ['#hud', '#banner', '#side', '#intro', '#result', '#touch', '#lobby', '#go', '#board'].forEach(s => show(s, false));
  const w = m.ranking[0];
  let html = `<div class="lbl" style="margin-top:0">Самый живучий субъект</div><div id="winner">#${w ? pad2(w.num) + ' ' + esc(w.name) : '—'}</div><div class="sep"></div>`;
  m.ranking.forEach((p, i) => { html += `<div class="rrow"><span class="pl">${i + 1}.</span><span class="sq" style="background:${hex(PALETTE[p.color])}"></span><span class="nm">#${pad2(p.num)} ${esc(p.name)}${p.id === myId ? ' (ты)' : ''}</span><span class="tot">${p.score}</span></div>`; });
  html += room && room.host === myId ? `<button class="btn red" id="toLobby" style="width:100%;margin-top:12px">В лобби</button>` : `<div class="hint">Скоро возврат в лобби…</div>`;
  $('#final').innerHTML = html; show('#final');
  const b = $('#toLobby'); if (b) b.onclick = () => send({ t: 'lobby' });
}

// ================================================================ сообщения сервера
function onMsg(m) {
  switch (m.t) {
    case 'pong': {
      const now = Date.now(), rtt = now - m.c;
      if (rtt <= bestRtt * 1.3 + 5) { bestRtt = Math.min(bestRtt, rtt); offset = m.s + rtt / 2 - now; }
      break;
    }
    case 'err': $('#menuErr').textContent = m.msg; break;
    case 'joined':
      myId = m.id; roomCode = m.code;
      history.replaceState(null, '', location.pathname + '?room=' + m.code);
      $('#menuErr').textContent = '';
      break;
    case 'room': {
      const first = !room;
      room = m;
      const ids = new Set(m.players.map(p => p.id));
      for (const id of [...ents.keys()]) if (!ids.has(id)) removeEnt(id);
      for (const p of m.players) {
        const isNew = !ents.has(p.id);
        const e = addEnt(p); e.score = p.score;
        if (isNew && (mode === 'game' || mode === 'final')) { e.alive = false; setVisible(e, false); }
      }
      if (m.state === 'lobby' && (first || mode !== 'lobby')) enterLobby();
      else if (first && m.state !== 'lobby') { mode = 'lobby'; show('#menu', false); show('#tools'); }
      renderLobby();
      if (mode === 'final' && !$('#toLobby') && room.host === myId) {
        const b = document.createElement('button'); b.className = 'btn red'; b.id = 'toLobby'; b.style.cssText = 'width:100%;margin-top:12px'; b.textContent = 'В лобби';
        b.onclick = () => send({ t: 'lobby' }); $('#final').appendChild(b);
      }
      break;
    }
    case 'game': startGame(m); break;
    case 'ss':
      for (const [id, x, y, z, r, a] of m.s) {
        if (id === myId) continue;
        const e = ents.get(id); if (!e) continue;
        e.tgt.set(x, y, z); e.tyaw = r; if (a !== 9) e.anim = a;
      }
      break;
    case 'ev': {
      if (m.e === 'dead') {
        const e = ents.get(m.id);
        if (e) { e.alive = false; if (m.k !== 'left') explodeEnt(e, m.k); else { setVisible(e, false); feed('#' + pad2(e.num) + ' ' + e.name + ' сбежал с полигона', e.color); } }
      } else if (m.e === 'hit') {
        const v = ents.get(m.id), by = ents.get(m.by);
        if (v && v.visible) { sparkBurst(v.pos.x, v.pos.y + 1, v.pos.z, 8, 4, MAT.amber); sfx.hit(); }
        if (m.id === myId && me && me.alive && !(arena && arena.seated)) {
          me.vel.set(m.dx * 13, 5.5, m.dz * 13); me.stun = 0.5; me.dashT = 0; me.grounded = false;
          shake = Math.max(shake, 0.3); if (navigator.vibrate) navigator.vibrate(40);
        }
        if (by && by !== me) by.anim = 3;
      } else if (m.e === 'fin') {
        const e = ents.get(m.id); if (e) { e.finished = true; feed('#' + pad2(e.num) + ' ' + e.name + ' выбрался (' + m.place + ')', e.color); }
      } else if (m.e === 'emote') {
        const e = ents.get(m.id); if (e) { e.tag.querySelector('.em').textContent = EMOJI[m.k] || ''; e.emoT = 2.2; }
      }
      if (arena && arena.onEvent && m.e !== 'hit' && m.e !== 'emote') arena.onEvent(m);
      break;
    }
    case 'result': showResult(m); break;
    case 'final': showFinal(m); break;
  }
}

// ================================================================ главный цикл + адаптивное разрешение
const clock = new THREE.Clock();
let fpsAcc = 0, fpsFrames = 0, qCool = 3;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.1);
  const now = performance.now() / 1000;
  const t = gameT();
  if (arena) {
    if (arena.update) arena.update(dt, t, now);
    if (arena.seated && me && me.visible && G) { const i = G.order.indexOf(myId); if (i >= 0) { const s = arena.spawn(i); me.pos.set(s[0], 0, s[2]); me.tyaw = arena.seatYaw(i); } }
    updateMe(dt, t);
    netSend(dt);
    updateEnts(dt, t, now);
  }
  updateFx(dt);
  updateHud(t);
  updateCamera(dt);
  renderer.render(scene, camera);
  updateTags();
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 1.5) {
    const fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; qCool--;
    if (qCool <= 0) {
      if (fps < 45 && renderH > MIN_H) { renderH = Math.max(MIN_H, renderH - 60); resize(); qCool = 2; }
      else if (fps > 58 && renderH < MAX_H) { renderH = Math.min(MAX_H, renderH + 40); resize(); qCool = 4; }
    }
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) clock.getDelta(); });

setMuted(muted);
resize();
enterMenu();
frame();
window.__rp = { scene, camera, renderer, ents, get arena() { return arena; }, get mode() { return mode; }, die };
