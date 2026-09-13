import * as THREE from "./vendor/three.module.js";
import { GameState, probeMove, solve, CAPACITY, COLOR_NAMES, DIRS, mulberry32, vehicleCells } from "./core.js";
import { LEVELS } from "./levels.js";

// ------------------------------------------------------------------ config
const PALETTE = {
  red: 0xe24b4b, orange: 0xf08a2c, yellow: 0xf2c12e, green: 0x58b94a,
  cyan: 0x45c9d9, blue: 0x3b7de9, purple: 0x9b4fdb, pink: 0xe85ba8,
};
const COLORS = COLOR_NAMES.map(n => PALETTE[n]);
const CSS_COLORS = COLORS.map(c => "#" + c.toString(16).padStart(6, "0"));
const MYSTERY = 0x1a1c24;

const SLOT_Z = -2.5;        // parking row centre (board top edge is z = 0)
const SLOT_DX = 1.32;       // slot pitch
const QUEUE_HEAD = new THREE.Vector3(0, 0, -4.35);
const QUEUE_HALF_W = 5.0;
const QUEUE_ROW_DZ = 1.22;
const PAX_SPACING = 0.5;
const BOARD_INTERVAL = 0.065; // seconds between passengers boarding
const DRIVE_SPEED = 13;       // cells per second when a vehicle exits

const BOOSTERS_PER_LEVEL = { undo: 5, hint: 3, shuffle: 2 };
const SLOT_COST = 100;
const WIN_COINS = 50;

// ------------------------------------------------------------------ dom
const $ = s => document.querySelector(s);
const glCanvas = $("#gl"), fxCanvas = $("#fx"), labelsEl = $("#labels");
const panel = $("#panel"), toastEl = $("#toast");
const ui = {
  level: $("#levelChip"), coins: $("#coins"), mute: $("#muteBtn"),
  undo: $("#undoBtn"), hint: $("#hintBtn"), shuffle: $("#shuffleBtn"), slot: $("#slotBtn"),
  undoN: $("#undoN"), hintN: $("#hintN"), shuffleN: $("#shuffleN"), slotCost: $("#slotCost"),
};

// ------------------------------------------------------------------ save
const save = loadSave();
function loadSave() {
  try { return Object.assign({ level: 1, coins: 300, muted: false }, JSON.parse(localStorage.getItem("depotdash") || "{}")); }
  catch { return { level: 1, coins: 300, muted: false }; }
}
function persist() { try { localStorage.setItem("depotdash", JSON.stringify(save)); } catch {} }

// ------------------------------------------------------------------ audio
const audio = {
  ctx: null, muted: save.muted,
  unlock() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
  },
  tone(freq, dur, type = "sine", vol = 0.18, slide = 0, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  tap() { this.tone(520, 0.09, "triangle", 0.2, 300); },
  bump() { this.tone(110, 0.16, "square", 0.12, -50); this.tone(70, 0.2, "sawtooth", 0.08); },
  board(i) { this.tone(880 + (i % 6) * 60, 0.05, "square", 0.05); },
  park() { this.tone(330, 0.12, "triangle", 0.15, 120); },
  depart() { this.tone(260, 0.35, "sawtooth", 0.07, 420); },
  reveal() { this.tone(700, 0.15, "sine", 0.15, 500); },
  slotOpen() { this.tone(500, 0.1, "triangle", .15, 200); this.tone(750, 0.18, "triangle", .15, 250, 0.1); },
  win() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.28, "triangle", 0.18, 0, i * 0.11)); },
  lose() { [400, 330, 250].forEach((f, i) => this.tone(f, 0.3, "square", 0.08, -30, i * 0.16)); },
};

// ------------------------------------------------------------------ three setup
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfd5e2);

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
const CAM_ELEV = THREE.MathUtils.degToRad(58);

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a8, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(-6, 14, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);
scene.add(sun.target);

// ground: light lot with a subtle grid so movement reads
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0xd4d9e4, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

// ------------------------------------------------------------------ materials & geometry
const matCache = new Map();
function bodyMat(hex) {
  if (!matCache.has(hex)) matCache.set(hex, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55, metalness: 0.0 }));
  return matCache.get(hex);
}
const M = {
  trim: new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.6 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x232a3d, roughness: 0.2, metalness: 0.1 }),
  wheel: new THREE.MeshStandardMaterial({ color: 0x1e2128, roughness: 0.9 }),
  arrow: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xfff3b0, roughness: 0.3, emissive: 0x665a20 }),
  pax: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 }),
};

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
// Extruded rounded slab lying flat: width along x, length along z, height along y.
function slab(w, l, h, r, bevel) {
  const g = new THREE.ExtrudeGeometry(roundedRect(w, l, r), { depth: h, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); // shape in XZ, extrusion along +y
  g.translate(0, bevel, 0);
  return g;
}
function arrowShape(len, w) {
  const s = new THREE.Shape();
  const hw = w / 2, sw = w * 0.4, head = len * 0.45;
  const y0 = -len / 2, y1 = len / 2 - head, y2 = len / 2;
  s.moveTo(-sw / 2, y0); s.lineTo(sw / 2, y0); s.lineTo(sw / 2, y1); s.lineTo(hw, y1);
  s.lineTo(0, y2); s.lineTo(-hw, y1); s.lineTo(-sw / 2, y1); s.closePath();
  return s;
}
// Merge several geometries (with per-part colours) into one vertex-coloured
// geometry so a vehicle is a handful of draw calls instead of twenty.
function mergeGeos(parts) {
  const pos = [], nor = [], col = [];
  const c = new THREE.Color();
  for (const { geo, matrix, color } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    c.set(color);
    for (let i = 0; i < p.length; i += 3) { pos.push(p[i], p[i + 1], p[i + 2]); nor.push(n[i], n[i + 1], n[i + 2]); col.push(c.r, c.g, c.b); }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}
const detailMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
const tileMat = new THREE.MeshStandardMaterial({ color: 0xc3c9d6, roughness: 1 });
const mat4 = (x, y, z, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));

const geoCache = {};
function vehicleGeo(len) {
  if (geoCache[len]) return geoCache[len];
  const L = len - 0.1;
  const bodyY = 0.16, roofY = bodyY + 0.42 + 0.1, roofTop = roofY + 0.1 + 0.08;
  const body = slab(0.86, L, 0.42, 0.16, 0.06), roof = slab(0.74, L * 0.9, 0.1, 0.12, 0.04);
  body.translate(0, bodyY, 0); roof.translate(0, roofY, 0);
  const shell = mergeGeos([{ geo: body, color: 0xffffff }, { geo: roof, color: 0xffffff }]);
  shell.deleteAttribute("color");
  const arrow = new THREE.ExtrudeGeometry(arrowShape(Math.min(L * 0.62, 1.6), 0.5), { depth: 0.05, bevelEnabled: false });
  arrow.rotateX(-Math.PI / 2); arrow.rotateY(Math.PI); arrow.translate(0, roofTop + 0.005, 0);
  // details: windows, bumpers, lamps (vertex coloured, one draw call)
  const glass = 0x232a3d, trim = 0xf4f1e8, lamp = 0xfff3b0;
  const parts = [];
  const panes = len === 2 ? 1 : len === 3 ? 2 : 3, span = L * 0.6, pl = span / panes;
  const win = new THREE.BoxGeometry(0.05, 0.22, 1), front = new THREE.BoxGeometry(0.66, 0.24, 0.05), bumper = new THREE.BoxGeometry(0.9, 0.1, 0.1), lampG = new THREE.BoxGeometry(0.16, 0.09, 0.05);
  for (const side of [-1, 1]) for (let i = 0; i < panes; i++) parts.push({ geo: win, matrix: mat4(side * 0.43, bodyY + 0.3, -span / 2 + pl * (i + 0.5) + 0.05, 1, 1, pl * 0.8), color: glass });
  parts.push({ geo: front, matrix: mat4(0, bodyY + 0.3, -L / 2), color: glass });
  parts.push({ geo: front, matrix: mat4(0, bodyY + 0.28, L / 2, 0.85, 1, 1), color: glass });
  for (const z of [-L / 2 - 0.02, L / 2 + 0.02]) parts.push({ geo: bumper, matrix: mat4(0, 0.2, z), color: trim });
  for (const x of [-0.28, 0.28]) parts.push({ geo: lampG, matrix: mat4(x, 0.34, -L / 2 - 0.04), color: lamp });
  const g = {
    shell, arrow, roofTop,
    details: mergeGeos(parts),
    wheel: (() => { const w = new THREE.CylinderGeometry(0.16, 0.16, 0.14, 18); w.rotateZ(Math.PI / 2); return w; })(),
    axles: len === 2 ? [-0.5, 0.5] : len === 3 ? [-0.95, 0.95] : [-1.35, 0, 1.35],
  };
  geoCache[len] = g;
  return g;
}
const qMarkTex = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.font = "bold 104px 'Baloo 2', Arial"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("?", 64, 72);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const qMarkMat = new THREE.MeshBasicMaterial({ map: qMarkTex, transparent: true });

// Vehicle: forward is -z at rotation 0.
function makeVehicle(v) {
  const g = new THREE.Group();
  const len = v.len, geo = vehicleGeo(len);
  const colorHex = v.mystery ? MYSTERY : COLORS[v.color];
  const body = new THREE.Mesh(geo.shell, bodyMat(colorHex));
  body.castShadow = true; body.receiveShadow = true;
  const details = new THREE.Mesh(geo.details, detailMat); details.castShadow = true;
  const arrow = new THREE.Mesh(geo.arrow, M.arrow);
  // the "?" counter-rotates so it always reads upright on screen
  const q = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), qMarkMat); q.rotation.set(-Math.PI / 2, 0, HEADING[v.dir]); q.position.y = geo.roofTop + 0.02;
  arrow.visible = !v.mystery; q.visible = !!v.mystery;
  g.add(body, details, arrow, q);
  const wheels = [];
  for (const z of geo.axles) for (const x of [-0.42, 0.42]) { const w = new THREE.Mesh(geo.wheel, M.wheel); w.position.set(x, 0.16, z); g.add(w); wheels.push(w); }
  g.userData = { id: v.id, len, body, roof: body, details, arrow, q, wheels, color: v.color, mystery: v.mystery };
  return g;
}

// Slot tiles: canvas textured planes
function slotTexture(kind) {
  const c = document.createElement("canvas"); c.width = 128; c.height = 208;
  const x = c.getContext("2d");
  const rr = (X, Y, W, H, R) => { x.beginPath(); x.moveTo(X + R, Y); x.arcTo(X + W, Y, X + W, Y + H, R); x.arcTo(X + W, Y + H, X, Y + H, R); x.arcTo(X, Y + H, X, Y, R); x.arcTo(X, Y, X + W, Y, R); x.closePath(); };
  if (kind === "vip") { rr(6, 6, 116, 196, 16); x.fillStyle = "#d9b23a"; x.fill(); x.fillStyle = "#7a5300"; x.font = "bold 40px 'Baloo 2', Arial"; x.textAlign = "center"; x.save(); x.translate(64, 104); x.rotate(-Math.PI / 2); x.fillText("VIP", 0, 14); x.restore(); }
  else {
    rr(6, 6, 116, 196, 16); x.fillStyle = kind === "locked" ? "rgba(90,96,116,.55)" : "#5c6274"; x.fill();
    x.lineWidth = 6; x.strokeStyle = kind === "locked" ? "#8de07a" : "#c9ced9";
    if (kind === "locked") x.setLineDash([14, 10]);
    rr(9, 9, 110, 190, 14); x.stroke();
    if (kind === "locked") { x.setLineDash([]); x.fillStyle = "#8de07a"; rr(44, 92, 40, 12, 4); x.fill(); rr(58, 78, 12, 40, 4); x.fill(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const slotTex = { open: slotTexture("open"), locked: slotTexture("locked") };

// Passenger crowd: instanced heads and bodies with per-instance colour
const MAX_PAX = 420;
const paxHead = new THREE.InstancedMesh(new THREE.SphereGeometry(0.185, 14, 10), M.pax, MAX_PAX);
const paxBody = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.165, 0.22, 4, 10), M.pax, MAX_PAX);
paxHead.castShadow = paxBody.castShadow = true;
paxHead.instanceMatrix.setUsage(THREE.DynamicDrawUsage); paxBody.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(paxHead, paxBody);

// ------------------------------------------------------------------ tweens & scheduler
const tweens = [];
const ease = {
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inCubic: t => t * t * t,
  inOutQuad: t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  outBack: t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  outElastic: t => t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1,
  linear: t => t,
};
function tween(o) { const t = { t: -(o.delay || 0), dur: o.dur, ease: o.ease || ease.outCubic, update: o.update, done: o.done, tag: o.tag }; tweens.push(t); return t; }
function killTweens(tag) { for (let i = tweens.length - 1; i >= 0; i--) if (!tag || tweens[i].tag === tag) tweens.splice(i, 1); }
const schedule = []; // {at, fn}
let clock = 0;
function later(delay, fn, tag) { schedule.push({ at: clock + delay, fn, tag }); }

// ------------------------------------------------------------------ game view state
let level = null, state = null, levelIndex = save.level;
let vehicles = new Map();  // id -> group
let slots = [];            // {mesh, x, z}
let pax = [];              // {color, qi, state, pos, walkT, from, to, bob}
let dispatched = 0;        // passengers visually sent to a vehicle
let seatLabels = new Map();// id -> {el, group, left}
let boosters = { ...BOOSTERS_PER_LEVEL };
let phase = "idle";        // idle | playing | ending
let queueCurve = null, queueLen = 0;
let boardW = 0, boardH = 0, hintTimer = 0, queueFadeZ = -12, timeScale = 1;
let pendingEnd = null;     // "won"|"lost" awaiting animations
let boardGroup = new THREE.Group(); scene.add(boardGroup);

function cellToWorld(gx, gy, w, h) { return new THREE.Vector3(gx - w / 2 + 0.5, 0, gy + 0.5); }
const HEADING = { N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 };
function dirVec(d) { const [dx, dy] = DIRS[d]; return new THREE.Vector3(dx, 0, dy); }

function buildQueueCurve() {
  // head funnels in at the centre, then the line snakes upward row by row
  const z0 = QUEUE_HEAD.z;
  const pts = [QUEUE_HEAD.clone(), new THREE.Vector3(1.4, 0, z0 - 0.12), new THREE.Vector3(QUEUE_HALF_W, 0, z0 - 0.35)];
  let z = z0 - 0.35, x = QUEUE_HALF_W;
  for (let row = 0; row < 40; row++) {
    z -= QUEUE_ROW_DZ; pts.push(new THREE.Vector3(x, 0, z));
    x = -x; pts.push(new THREE.Vector3(x, 0, z));
  }
  queueCurve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
  queueLen = queueCurve.getLength();
}
function queuePoint(dist) {
  const u = Math.min(0.999, Math.max(0, dist / queueLen));
  return queueCurve.getPointAt(u);
}

function clearLevelView() {
  killTweens(); schedule.length = 0;
  for (const g of vehicles.values()) scene.remove(g);
  vehicles.clear();
  for (const s of slots) scene.remove(s.mesh);
  slots = [];
  for (const l of seatLabels.values()) l.el.remove();
  seatLabels.clear();
  while (boardGroup.children.length) boardGroup.remove(boardGroup.children[0]);
  pax = []; dispatched = 0; paxHead.count = paxBody.count = 0; visQueue.length = 0;
}

function loadLevel(n) {
  levelIndex = Math.min(n, LEVELS.length);
  level = LEVELS[levelIndex - 1];
  state = new GameState(level);
  boosters = { ...BOOSTERS_PER_LEVEL };
  pendingEnd = null; hintTimer = 0;
  clearLevelView();
  boardW = level.w; boardH = level.h;

  // board tiles for mask cells: soft asphalt pads so the silhouette reads
  const tileGeo = slab(0.96, 0.96, 0.03, 0.12, 0);
  const tileParts = [];
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) if (level.mask[y][x] === "#") {
    const p = cellToWorld(x, y, level.w, level.h); tileParts.push({ geo: tileGeo, matrix: mat4(p.x, 0, p.z), color: 0xffffff });
  }
  const tiles = new THREE.Mesh(mergeGeos(tileParts), tileMat); tiles.geometry.deleteAttribute("color"); tiles.receiveShadow = true; boardGroup.add(tiles);
  // vehicles
  for (const v of level.vehicles) {
    const g = makeVehicle(v);
    const cells = vehicleCells(v);
    const c = cells.reduce((a, [x, y]) => a.add(cellToWorld(x, y, level.w, level.h)), new THREE.Vector3()).multiplyScalar(1 / cells.length);
    g.position.copy(c); g.rotation.y = HEADING[v.dir];
    g.userData.home = c.clone();
    scene.add(g); vehicles.set(v.id, g);
  }
  // slots
  const nSlots = state.maxSlots;
  for (let i = 0; i < nSlots; i++) {
    const open = i < state.slots;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 1.95), new THREE.MeshBasicMaterial({ map: open ? slotTex.open : slotTex.locked, transparent: true }));
    m.rotation.x = -Math.PI / 2;
    const x = (i - (nSlots - 1) / 2) * SLOT_DX;
    m.position.set(x, 0.015, SLOT_Z); scene.add(m);
    slots.push({ mesh: m, x, z: SLOT_Z, open });
  }
  // passengers
  buildQueueCurve();
  const q = state.queue;
  for (let i = 0; i < q.length; i++) {
    pax.push({ color: q[i], qi: i, state: "queue", pos: queuePoint(i * PAX_SPACING), bob: Math.random() * 6.28, walkT: 0, from: null, to: null, yaw: 0 });
  }
  paxHead.count = paxBody.count = q.length;
  for (let i = 0; i < q.length; i++) { const c = new THREE.Color(COLORS[q[i]]); paxHead.setColorAt(i, c); paxBody.setColorAt(i, c); }
  paxHead.instanceColor.needsUpdate = true; paxBody.instanceColor.needsUpdate = true;
  fitCamera();
  updateHud();
  phase = "idle";
  showStartPanel();
}

function fitCamera() {
  const W = glCanvas.clientWidth || window.innerWidth, H = glCanvas.clientHeight || window.innerHeight;
  renderer.setSize(W, H, false);
  fxCanvas.width = W * Math.min(devicePixelRatio, 2); fxCanvas.height = H * Math.min(devicePixelRatio, 2);
  const aspect = W / H;
  const zTop = -4.35 - QUEUE_ROW_DZ * 6.2, zBot = boardH + 0.9;
  queueFadeZ = zTop + 0.4;
  const xHalf = Math.max(boardW / 2 + 0.6, (state.maxSlots * SLOT_DX) / 2 + 0.4);
  const spanZ = (zBot - zTop) * Math.sin(CAM_ELEV) + 1.6;
  // top HUD and bottom boosters eat roughly 20% of the height
  let hHalf = (spanZ / 2) * 1.2, wHalf = hHalf * aspect;
  if (wHalf < xHalf) { wHalf = xHalf; hHalf = wHalf / aspect; }
  camera.left = -wHalf; camera.right = wHalf; camera.top = hHalf; camera.bottom = -hHalf;
  camera.updateProjectionMatrix();
  const target = new THREE.Vector3(0, 0, (zTop + zBot) / 2 + 0.9);
  const dir = new THREE.Vector3(0, Math.sin(CAM_ELEV), Math.cos(CAM_ELEV));
  camera.position.copy(target).addScaledVector(dir, 60);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  sun.target.position.copy(target);
  const sc = sun.shadow.camera; sc.left = -18; sc.right = 18; sc.top = 20; sc.bottom = -20; sc.near = 1; sc.far = 80; sc.updateProjectionMatrix();
  sun.position.copy(target).add(new THREE.Vector3(-8, 20, 10));
}

// ------------------------------------------------------------------ hud & panels
function updateHud() {
  ui.level.textContent = "Level " + levelIndex;
  ui.coins.textContent = save.coins;
  ui.undoN.textContent = boosters.undo; ui.hintN.textContent = boosters.hint; ui.shuffleN.textContent = boosters.shuffle;
  ui.slotCost.textContent = SLOT_COST;
  ui.undo.disabled = boosters.undo <= 0 || !state || !state.history.length;
  ui.hint.disabled = boosters.hint <= 0; ui.shuffle.disabled = boosters.shuffle <= 0;
  ui.slot.disabled = !state || state.slots >= state.maxSlots;
  ui.mute.textContent = audio.muted ? "🔇" : "🔊";
}
function toast(msg, ms = 1400) { toastEl.textContent = msg; toastEl.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => toastEl.classList.remove("show"), ms); }
function showPanel(html) { panel.innerHTML = `<div class="card">${html}</div>`; panel.hidden = false; }
function hidePanel() { panel.hidden = true; }

function showStartPanel() {
  const hard = level.minSlots >= 4;
  showPanel(`
    <p class="title">Depot <span>Dash</span></p>
    ${hard ? '<div class="ribbon">HARD LEVEL</div>' : ""}
    <h2 style="font-size:26px">Level ${levelIndex}</h2>
    <p>${level.vehicles.length} buses · ${state.queue.length} passengers · ${new Set(state.queue).size} colours</p>
    <button class="btn" id="playBtn">PLAY</button>
    ${levelIndex > 1 ? '<button class="btn ghost" id="prevBtn">Previous level</button>' : ""}
  `);
  $("#playBtn").onclick = () => { audio.unlock(); hidePanel(); phase = "playing"; };
  const pb = $("#prevBtn"); if (pb) pb.onclick = () => { save.level = levelIndex - 1; persist(); loadLevel(levelIndex - 1); };
}
function showWinPanel() {
  const stars = state.moves <= level.vehicles.length ? 3 : state.moves <= level.vehicles.length + 3 ? 2 : 1;
  showPanel(`
    <div class="stars">${"⭐".repeat(stars)}<span style="opacity:.25">${"⭐".repeat(3 - stars)}</span></div>
    <h2 class="win">Level ${levelIndex} clear!</h2>
    <p>+${WIN_COINS} coins${levelIndex >= LEVELS.length ? " · you finished every level" : ""}</p>
    <button class="btn" id="nextBtn">${levelIndex >= LEVELS.length ? "PLAY AGAIN" : "NEXT LEVEL"}</button>
  `);
  $("#nextBtn").onclick = () => { const n = levelIndex >= LEVELS.length ? 1 : levelIndex + 1; save.level = n; persist(); loadLevel(n); hidePanel(); phase = "playing"; };
}
function showLosePanel() {
  const canBuy = save.coins >= SLOT_COST && state.slots < state.maxSlots;
  showPanel(`
    <h2 class="lose">Out of space!</h2>
    <p>No parked bus matches the next passenger.</p>
    ${state.slots < state.maxSlots ? `<button class="btn gold" id="buySlot" ${canBuy ? "" : "disabled style='opacity:.5'"}>+1 PARKING SLOT<small>${SLOT_COST} coins · you have ${save.coins}</small></button>
    <button class="btn blue" id="adSlot">FREE SLOT<small>watch a short ad (demo, 3 s)</small></button>` : ""}
    ${state.history.length ? '<button class="btn ghost" id="undoLose">UNDO LAST MOVE</button>' : ""}
    <button class="btn ghost" id="retryBtn">RETRY LEVEL</button>
  `);
  const b = $("#buySlot"); if (b && canBuy) b.onclick = () => { save.coins -= SLOT_COST; persist(); openSlot(); hidePanel(); phase = "playing"; };
  const a = $("#adSlot"); if (a) a.onclick = () => fakeAd(() => { openSlot(); hidePanel(); phase = "playing"; });
  const u = $("#undoLose"); if (u) u.onclick = () => { hidePanel(); phase = "playing"; doUndo(true); };
  $("#retryBtn").onclick = () => loadLevel(levelIndex);
}
function fakeAd(done) {
  let s = 3;
  showPanel(`<h2 style="font-size:24px">Ad break</h2><p>This is where a rewarded ad would play.</p><p id="adCount" style="font:800 40px var(--font-display);color:var(--ink)">${s}</p>`);
  const iv = setInterval(() => { s--; const el = $("#adCount"); if (el) el.textContent = s; if (s <= 0) { clearInterval(iv); done(); } }, 1000);
}

// ------------------------------------------------------------------ actions
function openSlot() {
  if (!state.addSlot()) return;
  const s = slots[state.slots - 1];
  s.open = true; s.mesh.material.map = slotTex.open; s.mesh.material.needsUpdate = true;
  audio.slotOpen();
  tween({ dur: 0.5, ease: ease.outBack, update: k => { s.mesh.scale.setScalar(0.6 + 0.4 * k); } });
  updateHud();
}

function doUndo(fromPanel) {
  if (!state.history.length) return;
  if (!fromPanel) { if (boosters.undo <= 0) return; boosters.undo--; }
  state.undo();
  pendingEnd = null;
  rebuildFromState();
  updateHud();
  audio.tap();
}

// Snap the whole view to the logical state (used by undo).
function rebuildFromState() {
  killTweens(); schedule.length = 0; visQueue.length = 0;
  for (const l of seatLabels.values()) l.el.remove();
  seatLabels.clear();
  for (const [id, g] of vehicles) {
    const v = state.vehicles.get(id);
    g.visible = true; g.scale.setScalar(1); g.position.y = 0;
    setRevealed(g, state.revealed.has(id) || !v.mystery);
    if (state.remaining.has(id)) { g.position.copy(g.userData.home); g.rotation.y = HEADING[v.dir]; }
    else {
      const si = state.parked.findIndex(p => p && p.id === id);
      if (si >= 0) { placeInSlot(g, si); makeSeatLabel(id, state.parked[si].left); g.userData.arrived = true; }
      else g.visible = false;
    }
  }
  dispatched = state.qi;
  for (let i = 0; i < pax.length; i++) {
    const p = pax[i];
    if (i < state.qi) { p.state = "gone"; }
    else { p.state = "queue"; p.pos = queuePoint((i - dispatched) * PAX_SPACING); p.color = state.queue[i]; }
  }
  recolorPax();
}
function recolorPax() {
  for (let i = 0; i < pax.length; i++) { const c = new THREE.Color(COLORS[pax[i].color]); paxHead.setColorAt(i, c); paxBody.setColorAt(i, c); }
  paxHead.instanceColor.needsUpdate = true; paxBody.instanceColor.needsUpdate = true;
}
function placeInSlot(g, si) {
  const s = slots[si];
  g.position.set(s.x, 0, s.z + (g.userData.len - 2) * 0.0); g.rotation.y = 0;
}
function setRevealed(g, revealed) {
  const u = g.userData;
  const hex = revealed ? COLORS[u.color] : MYSTERY;
  u.body.material = bodyMat(hex); u.roof.material = bodyMat(hex);
  u.arrow.visible = revealed; u.q.visible = !revealed;
}
function makeSeatLabel(id, left) {
  const el = document.createElement("div"); el.className = "seat";
  el.style.background = CSS_COLORS[vehicles.get(id).userData.color];
  el.textContent = left; labelsEl.appendChild(el);
  seatLabels.set(id, { el, group: vehicles.get(id), left });
}

function onTap(id) {
  if (phase !== "playing") return;
  const g = vehicles.get(id);
  const res = state.tap(id);
  for (const e of res.events || []) if (e.t === "reveal") revealAnim(g);
  if (!res.ok) {
    if (res.reason === "blocked") bumpAnim(g, res.free, res.blocker);
    else if (res.reason === "full") { toast("No free parking slot"); audio.bump(); }
    return;
  }
  audio.tap();
  hintTimer = 0;
  for (const e of res.events) {
    if (e.t === "exit") exitAnim(g, e.distance, e.slot);
    else if (e.t === "board") scheduleBoard(e);
    else if (e.t === "depart") scheduleDepart(e);
  }
  if (res.status !== "playing") pendingEnd = res.status;
  updateHud();
}

// ------------------------------------------------------------------ animations
function revealAnim(g) {
  audio.reveal();
  tween({ dur: 0.42, ease: ease.inOutQuad, update: k => {
    const s = Math.abs(Math.cos(k * Math.PI)); g.scale.x = 0.15 + 0.85 * s;
    if (k >= 0.5 && g.userData.q.visible) setRevealed(g, true);
  }, done: () => { g.scale.x = 1; } });
}
function bumpAnim(g, free, blockerId) {
  audio.bump();
  const d = dirVec(state.vehicles.get(g.userData.id).dir);
  const home = g.userData.home.clone();
  const amt = Math.min(free + 0.32, 1.4);
  killTweens("bump" + g.userData.id);
  tween({ dur: 0.13, ease: ease.outCubic, tag: "bump" + g.userData.id, update: k => { g.position.copy(home).addScaledVector(d, amt * k); spinWheels(g, amt * k); },
    done: () => tween({ dur: 0.45, ease: ease.outElastic, tag: "bump" + g.userData.id, update: k => g.position.copy(home).addScaledVector(d, amt * (1 - k)) }) });
  const b = vehicles.get(blockerId);
  if (b) {
    const bh = b.userData.home.clone();
    tween({ dur: 0.35, ease: ease.linear, tag: "bump" + blockerId, delay: 0.1, update: k => { b.position.copy(bh).addScaledVector(d, Math.sin(k * Math.PI) * 0.12); b.rotation.z = Math.sin(k * Math.PI * 4) * 0.05 * (1 - k); }, done: () => { b.position.copy(bh); b.rotation.z = 0; } });
    const mat = b.userData.body.material; const orig = mat.emissive.getHex();
    tween({ dur: 0.4, update: k => mat.emissive.setHex(k < 0.5 ? 0x552222 : orig), done: () => mat.emissive.setHex(orig), tag: "flash" + blockerId });
  }
}
function spinWheels(g, dist) { for (const w of g.userData.wheels) w.rotation.x = dist / 0.16; }
function exitAnim(g, distance, slotIndex) {
  killTweens("bump" + g.userData.id);
  const v = state.vehicles.get(g.userData.id);
  const d = dirVec(v.dir);
  const start = g.userData.home.clone();
  const travel = distance + 0.6;
  const exitPoint = start.clone().addScaledVector(d, travel);
  const s = slots[slotIndex];
  const dest = new THREE.Vector3(s.x, 0, s.z);
  const dur1 = Math.max(0.28, travel / DRIVE_SPEED + 0.12);
  g.userData.parkedSlot = slotIndex; g.userData.arrived = false;
  const seatLeft = CAPACITY[v.len];
  tween({ dur: dur1, ease: ease.inCubic, tag: "move" + v.id, update: k => { g.position.copy(start).addScaledVector(d, travel * k); spinWheels(g, travel * k); },
    done: () => {
      // curve to the slot, hopping over the board
      const p0 = exitPoint.clone(), p1 = exitPoint.clone().addScaledVector(d, 2.2), p2 = dest.clone().add(new THREE.Vector3(0, 0, 3.2)), p3 = dest.clone();
      const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
      const h0 = g.rotation.y;
      let h1 = 0; while (h1 - h0 > Math.PI) h1 -= Math.PI * 2; while (h1 - h0 < -Math.PI) h1 += Math.PI * 2;
      const len = curve.getLength();
      tween({ dur: Math.max(0.45, len / 14), ease: ease.inOutQuad, tag: "move" + v.id, update: k => {
          curve.getPointAt(k, g.position); g.position.y = Math.sin(k * Math.PI) * 1.1;
          g.rotation.y = h0 + (h1 - h0) * ease.outCubic(Math.min(1, k * 1.4)); spinWheels(g, travel + len * k);
        }, done: () => {
          g.position.copy(dest); g.position.y = 0; g.rotation.y = 0; audio.park(); g.userData.arrived = true;
          tween({ dur: 0.35, ease: ease.outElastic, update: k => { g.scale.set(1 + (1 - k) * 0.12, 1 - (1 - k) * 0.18, 1 + (1 - k) * 0.12); }, done: () => g.scale.setScalar(1) });
          const lbl = seatLabels.get(v.id); if (!lbl) makeSeatLabel(v.id, seatLeft);
        } });
    } });
}
// Visual boarding runs as a sequential queue so passengers only walk to a
// bus that has actually pulled in, and a bus only leaves after its last
// passenger reached the door.
const visQueue = [];
let nextVisAt = 0;
function scheduleBoard(e) { visQueue.push(e); }
function scheduleDepart(e) { visQueue.push(e); }
function pumpVisQueue() {
  while (visQueue.length && clock >= nextVisAt) {
    const e = visQueue[0];
    const g = vehicles.get(e.id);
    if (!g || !g.userData.arrived) break; // bus still on its way to the slot
    visQueue.shift();
    if (e.t === "board") {
      const p = pax[e.qi];
      if (p && p.state === "queue") {
        p.state = "walk"; p.from = p.pos.clone();
        p.to = new THREE.Vector3(g.position.x - 0.15, 0, slots[e.slot].z - g.userData.len / 2 + 0.25);
        p.walkT = 0; p.walkDur = 0.3 + Math.random() * 0.05;
        dispatched++;
        audio.board(e.qi);
        later(p.walkDur, () => {
          p.state = "gone";
          const lbl = seatLabels.get(e.id);
          if (lbl) { lbl.left = e.left; lbl.el.textContent = e.left; lbl.el.classList.add("bump"); setTimeout(() => lbl.el.classList.remove("bump"), 80); }
          tween({ dur: 0.18, update: k => { g.scale.y = 1 + Math.sin(k * Math.PI) * 0.06; }, done: () => { g.scale.y = 1; } });
        });
      }
      nextVisAt = clock + BOARD_INTERVAL;
    } else if (e.t === "depart") {
      later(0.4, () => departAnim(g));
      nextVisAt = clock + 0.12;
    }
  }
}
function departAnim(g) {
  const id = g.userData.id;
  const lbl = seatLabels.get(id); if (lbl) { lbl.el.remove(); seatLabels.delete(id); }
  g.userData.arrived = false;
  audio.depart();
  const start = g.position.clone();
  tween({ dur: 0.75, ease: ease.inCubic, tag: "move" + id, update: k => {
    g.position.x = start.x + 16 * k; g.position.z = start.z - 0.6 * k; g.rotation.y = -Math.PI / 2 * ease.outCubic(Math.min(1, k * 2.5)); spinWheels(g, 16 * k);
  }, done: () => { g.visible = false; } });
}

function hint() {
  if (boosters.hint <= 0 || phase !== "playing") return;
  const sol = solve(level, { slots: state.slots, from: state.snapshot(), nodeLimit: 60000 });
  if (!sol) { toast("No hint available from here — try Undo"); return; }
  boosters.hint--; updateHud();
  const g = vehicles.get(sol[0]);
  hintTimer = 2.4; hint.target = g;
}
function shuffle() {
  if (boosters.shuffle <= 0 || phase !== "playing") return;
  boosters.shuffle--;
  const rng = mulberry32((Date.now() & 0xffff) + levelIndex);
  const events = state.shuffleQueue(rng, 0);
  for (let i = state.qi; i < pax.length; i++) pax[i].color = state.queue[i];
  recolorPax();
  for (const e of events) { if (e.t === "board") scheduleBoard(e); else if (e.t === "depart") scheduleDepart(e); }
  if (state.status !== "playing") pendingEnd = state.status; else pendingEnd = null;
  audio.reveal();
  // little ripple through the crowd
  for (let i = state.qi; i < pax.length; i++) pax[i].bob += 3;
  updateHud();
}

// ------------------------------------------------------------------ confetti
const fx = fxCanvas.getContext("2d");
let confetti = [];
function burstConfetti() {
  const W = fxCanvas.width, H = fxCanvas.height;
  for (let i = 0; i < 160; i++) confetti.push({ x: W * (0.2 + Math.random() * 0.6), y: H * 0.35, vx: (Math.random() - 0.5) * 900, vy: -Math.random() * 900 - 200, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 12, c: CSS_COLORS[i % 8], s: 8 + Math.random() * 8 * (W / 800), life: 2.6 });
}
function drawConfetti(dt) {
  const W = fxCanvas.width, H = fxCanvas.height;
  fx.clearRect(0, 0, W, H);
  if (!confetti.length) return;
  const scale = W / 400;
  for (const p of confetti) {
    p.vy += 1400 * dt; p.x += p.vx * dt * scale; p.y += p.vy * dt * scale; p.vx *= 0.99; p.r += p.vr * dt; p.life -= dt;
    fx.save(); fx.translate(p.x, p.y); fx.rotate(p.r); fx.fillStyle = p.c; fx.globalAlpha = Math.min(1, p.life); fx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); fx.restore();
  }
  confetti = confetti.filter(p => p.life > 0 && p.y < H + 40);
}

// ------------------------------------------------------------------ input
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(ev) {
  const r = glCanvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const bodies = [];
  for (const id of state.remaining) { const g = vehicles.get(id); bodies.push(g.userData.body, g.userData.details ?? g.userData.body); }
  const hits = ray.intersectObjects(bodies, false);
  if (hits.length) {
    let o = hits[0].object; while (o && o.userData.id === undefined) o = o.parent;
    return o ? o.userData.id : null;
  }
  return null;
}
glCanvas.addEventListener("pointerdown", ev => {
  ev.preventDefault(); audio.unlock();
  if (phase !== "playing") return;
  const id = pick(ev);
  if (id !== null) onTap(id);
});
ui.undo.onclick = () => { audio.unlock(); doUndo(false); };
ui.hint.onclick = () => { audio.unlock(); hint(); };
ui.shuffle.onclick = () => { audio.unlock(); shuffle(); };
ui.slot.onclick = () => {
  audio.unlock();
  if (state.slots >= state.maxSlots) return;
  if (save.coins < SLOT_COST) { toast("Not enough coins (" + SLOT_COST + " needed)"); return; }
  save.coins -= SLOT_COST; persist(); openSlot();
};
ui.mute.onclick = () => { audio.unlock(); audio.muted = !audio.muted; save.muted = audio.muted; persist(); updateHud(); };
window.addEventListener("resize", () => { if (state) fitCamera(); });

// ------------------------------------------------------------------ main loop
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(1, 1, 1), tmpP = new THREE.Vector3();
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000) * timeScale; last = now; clock += dt;
  // tweens
  for (let i = tweens.length - 1; i >= 0; i--) {
    const t = tweens[i]; t.t += dt; if (t.t < 0) continue;
    const k = Math.min(1, t.t / t.dur); t.update(t.ease(k));
    if (k >= 1) { tweens.splice(i, 1); t.done && t.done(); }
  }
  for (let i = schedule.length - 1; i >= 0; i--) if (schedule[i].at <= clock) { const s = schedule.splice(i, 1)[0]; s.fn(); }
  if (state) pumpVisQueue();

  if (state) {
    // crowd
    for (let i = 0; i < pax.length; i++) {
      const p = pax[i];
      if (p.state === "gone") { tmpM.makeScale(0, 0, 0); paxHead.setMatrixAt(i, tmpM); paxBody.setMatrixAt(i, tmpM); continue; }
      let moving = false;
      if (p.state === "queue") {
        const target = queuePoint((i - dispatched) * PAX_SPACING);
        const dist = p.pos.distanceTo(target);
        if (dist > 0.01) { p.pos.lerp(target, Math.min(1, dt * 9)); moving = dist > 0.05; }
      } else if (p.state === "walk") {
        p.walkT += dt; const k = Math.min(1, p.walkT / p.walkDur);
        p.pos.lerpVectors(p.from, p.to, ease.inOutQuad(k)); moving = true;
      }
      p.bob += dt * (moving ? 18 : 3);
      const bobY = moving ? Math.abs(Math.sin(p.bob)) * 0.08 : Math.sin(p.bob) * 0.012;
      const tilt = moving ? Math.sin(p.bob) * 0.12 : 0;
      tmpQ.setFromEuler(new THREE.Euler(0, 0, tilt));
      // shrink away passengers that are beyond the visible queue area
      const fade = THREE.MathUtils.clamp((p.pos.z - (queueFadeZ - 1.2)) / 1.2, 0, 1);
      tmpS.setScalar(fade);
      tmpP.set(p.pos.x, 0.3 + bobY, p.pos.z); tmpM.compose(tmpP, tmpQ, tmpS); paxBody.setMatrixAt(i, tmpM);
      tmpP.set(p.pos.x, 0.62 + bobY * 1.1, p.pos.z); tmpM.compose(tmpP, tmpQ, tmpS); paxHead.setMatrixAt(i, tmpM);
      tmpS.setScalar(1);
    }
    paxHead.instanceMatrix.needsUpdate = paxBody.instanceMatrix.needsUpdate = true;

    // hint pulse
    if (hintTimer > 0 && hint.target) {
      hintTimer -= dt; const g = hint.target;
      const s = 1 + Math.sin(clock * 14) * 0.06; g.scale.set(s, s, s); g.position.y = Math.abs(Math.sin(clock * 7)) * 0.25;
      if (hintTimer <= 0) { g.scale.setScalar(1); g.position.y = 0; }
    }
    // seat labels follow their vehicles
    for (const [id, l] of seatLabels) {
      const g = l.group; tmpP.set(g.position.x, 1.15, g.position.z + 0.2).project(camera);
      const W = glCanvas.clientWidth, H = glCanvas.clientHeight;
      l.el.style.left = ((tmpP.x + 1) / 2 * W) + "px"; l.el.style.top = ((1 - tmpP.y) / 2 * H) + "px";
      l.el.style.display = g.visible ? "" : "none";
    }
    // end of level once animations settle
    if (pendingEnd && phase === "playing" && schedule.length === 0 && visQueue.length === 0 && !tweens.some(t => t.tag && t.tag.startsWith("move"))) {
      const result = pendingEnd; pendingEnd = null; phase = "ending";
      if (result === "won") { save.coins += WIN_COINS; save.level = Math.min(LEVELS.length, levelIndex + 1); persist(); audio.win(); burstConfetti(); later(0.9, showWinPanel); }
      else { audio.lose(); later(0.5, showLosePanel); }
      updateHud();
    }
  }
  drawConfetti(dt);
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ boot
document.fonts && document.fonts.ready.then(() => {});
loadLevel(save.level || 1);
$("#loading").remove();
requestAnimationFrame(frame);

// test hooks
window.__game = {
  get state() { return state; }, get level() { return level; }, get phase() { return phase; }, set phase(v) { phase = v; },
  tap: onTap, load: loadLevel, undo: () => doUndo(false), hint, shuffle, openSlot, hidePanel, get pending() { return pendingEnd; },
  get animating() { return schedule.length > 0 || tweens.length > 0 || visQueue.length > 0; }, get pax() { return pax; }, save,
  _vehicle: id => vehicles.get(id), _vehicles: () => vehicles.values(), _camera: camera,
  set timeScale(v) { timeScale = v; },
  _firstBlocked() {
    const occ = state.occupancy();
    for (const v of state.remainingVehicles()) if (!probeMove(level, v, occ).clear) return v.id;
    return null;
  },
  _forceLose() {
    // greedily remove vehicles whose colour is not the head colour until the slots fill
    for (let guard = 0; guard < 60 && state.status === "playing"; guard++) {
      const occ = state.occupancy();
      const cands = state.remainingVehicles().filter(v => probeMove(level, v, occ).clear);
      cands.sort((a, b) => (a.color === state.headColor) - (b.color === state.headColor));
      if (!cands.length) return false;
      onTap(cands[0].id);
    }
    return state.status === "lost";
  },
};
