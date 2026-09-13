// Pure game logic for the bus-jam puzzle. No DOM, no three.js.
// Shared by the browser (app.js) and the node tools (level generator, tests).

export const DIRS = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
export const DIR_LIST = ["N", "S", "E", "W"];
export const CAPACITY = { 2: 6, 3: 16, 4: 24 };
export const COLOR_NAMES = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

// ---------------------------------------------------------------- rng
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- geometry
export function vehicleCells(v) {
  const cells = [];
  for (let t = 0; t < v.len; t++) {
    if (v.dir === "N" || v.dir === "S") cells.push([v.x, v.y + t]);
    else cells.push([v.x + t, v.y]);
  }
  return cells;
}

export function key(x, y) {
  return x + "," + y;
}

export function buildOccupancy(vehicles) {
  const occ = new Map();
  for (const v of vehicles) for (const [x, y] of vehicleCells(v)) occ.set(key(x, y), v.id);
  return occ;
}

// Path a vehicle takes when tapped: cells from its leading edge to off-grid.
// Returns { clear, blocker, free } where free = number of free cells before
// the blocker (used for the bump animation) and the total path length.
export function probeMove(level, v, occ) {
  const [dx, dy] = DIRS[v.dir];
  const cells = vehicleCells(v);
  // leading cell = the one furthest along dir
  let lead = cells[0];
  for (const c of cells) if (c[0] * dx + c[1] * dy > lead[0] * dx + lead[1] * dy) lead = c;
  let x = lead[0] + dx, y = lead[1] + dy, free = 0;
  while (x >= 0 && y >= 0 && x < level.w && y < level.h) {
    const id = occ.get(key(x, y));
    if (id !== undefined && id !== v.id) return { clear: false, blocker: id, free };
    free++;
    x += dx; y += dy;
  }
  return { clear: true, blocker: null, free, exitDistance: free + v.len };
}

// ---------------------------------------------------------------- game state
export class GameState {
  constructor(level, opts = {}) {
    this.level = level;
    this.slots = opts.slots ?? level.slots ?? 5;
    this.maxSlots = opts.maxSlots ?? level.maxSlots ?? 8;
    this.vehicles = new Map(level.vehicles.map(v => [v.id, { ...v }]));
    this.remaining = new Set(level.vehicles.map(v => v.id));
    this.parked = new Array(this.maxSlots).fill(null); // {id,color,left}
    this.queue = expandQueue(level.queue);
    this.qi = 0;
    this.revealed = new Set();
    this.status = "playing";
    this.history = [];
    this.moves = 0;
  }

  get headColor() {
    return this.qi < this.queue.length ? this.queue[this.qi] : null;
  }

  remainingVehicles() {
    return [...this.remaining].map(id => this.vehicles.get(id));
  }

  occupancy() {
    return buildOccupancy(this.remainingVehicles());
  }

  freeSlot() {
    for (let i = 0; i < this.slots; i++) if (!this.parked[i]) return i;
    return -1;
  }

  usedSlots() {
    let n = 0;
    for (let i = 0; i < this.slots; i++) if (this.parked[i]) n++;
    return n;
  }

  snapshot() {
    return {
      remaining: [...this.remaining],
      parked: this.parked.map(p => (p ? { ...p } : null)),
      qi: this.qi,
      revealed: [...this.revealed],
      status: this.status,
      moves: this.moves,
      slots: this.slots,
    };
  }

  restore(s) {
    this.remaining = new Set(s.remaining);
    this.parked = s.parked.map(p => (p ? { ...p } : null));
    this.qi = s.qi;
    this.revealed = new Set(s.revealed);
    this.status = s.status;
    this.moves = s.moves;
    this.slots = s.slots;
  }

  // Try to move vehicle `id`. Returns an event list describing what happened.
  tap(id) {
    if (this.status !== "playing") return { ok: false, reason: "over" };
    const v = this.vehicles.get(id);
    if (!v || !this.remaining.has(id)) return { ok: false, reason: "gone" };
    const events = [];
    if (v.mystery && !this.revealed.has(id)) {
      this.revealed.add(id);
      events.push({ t: "reveal", id, color: v.color });
    }
    const probe = probeMove(this.level, v, this.occupancy());
    if (!probe.clear) {
      return { ok: false, reason: "blocked", blocker: probe.blocker, free: probe.free, events };
    }
    const slot = this.freeSlot();
    if (slot < 0) return { ok: false, reason: "full", events };
    this.history.push(this.snapshot());
    this.moves++;
    this.remaining.delete(id);
    this.parked[slot] = { id, color: v.color, left: CAPACITY[v.len] };
    events.push({ t: "exit", id, distance: probe.exitDistance, slot });
    this.drain(events);
    if (this.qi >= this.queue.length) this.status = "won";
    else if (this.freeSlot() < 0) this.status = "lost";
    return { ok: true, events, status: this.status };
  }

  // Board every passenger that can board right now.
  drain(events) {
    while (this.qi < this.queue.length) {
      const c = this.queue[this.qi];
      let si = -1;
      for (let i = 0; i < this.slots; i++) {
        const p = this.parked[i];
        if (p && p.color === c && p.left > 0) { si = i; break; }
      }
      if (si < 0) break;
      const p = this.parked[si];
      p.left--;
      events.push({ t: "board", id: p.id, slot: si, qi: this.qi, color: c, left: p.left });
      this.qi++;
      if (p.left === 0) {
        events.push({ t: "depart", id: p.id, slot: si });
        this.parked[si] = null;
      }
    }
  }

  undo() {
    if (!this.history.length) return false;
    this.restore(this.history.pop());
    if (this.status === "lost") this.status = "playing";
    return true;
  }

  // Open one more slot (booster / continue after losing).
  addSlot() {
    if (this.slots >= this.maxSlots) return false;
    this.slots++;
    if (this.status === "lost") this.status = "playing";
    // a freed slot may let the head board if a matching vehicle waits? no: the
    // slot is empty, nothing changes until the next tap.
    return true;
  }

  // Reorder the not-yet-boarded queue. Keeps the first `keepHead` passengers.
  shuffleQueue(rng, keepHead = 0) {
    const rest = this.queue.slice(this.qi + keepHead);
    const runs = compressQueue(rest);
    for (let i = runs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [runs[i], runs[j]] = [runs[j], runs[i]];
    }
    this.queue = this.queue.slice(0, this.qi + keepHead).concat(expandQueue(runs));
    const events = [];
    this.drain(events);
    if (this.qi >= this.queue.length) this.status = "won";
    else if (this.status === "lost" && this.freeSlot() >= 0) this.status = "playing";
    return events;
  }
}

export function expandQueue(runs) {
  const out = [];
  for (const [c, n] of runs) for (let i = 0; i < n; i++) out.push(c);
  return out;
}

export function compressQueue(colors) {
  const runs = [];
  for (const c of colors) {
    if (runs.length && runs[runs.length - 1][0] === c) runs[runs.length - 1][1]++;
    else runs.push([c, 1]);
  }
  return runs;
}

// ---------------------------------------------------------------- solver
// Depth-first search with memo over (remaining set, parked contents, queue
// index). Returns the list of vehicle ids to tap in order, or null.
export function solve(level, opts = {}) {
  const slots = opts.slots ?? level.slots ?? 5;
  const nodeLimit = opts.nodeLimit ?? 200000;
  const state = new GameState(level, { slots, maxSlots: slots });
  if (opts.from) state.restore(opts.from);
  state.slots = slots;
  const seen = new Set();
  let nodes = 0;
  const path = [];

  function stateKey(s) {
    const rem = [...s.remaining].sort((a, b) => a - b).join(",");
    const park = s.parked.slice(0, s.slots).map(p => (p ? p.id + ":" + p.left : "-")).join("|");
    return rem + "#" + park + "#" + s.qi;
  }

  function upcoming(s) {
    // rank colours by first appearance in the remaining queue
    const rank = new Map();
    for (let i = s.qi; i < s.queue.length && rank.size < 8; i++) {
      if (!rank.has(s.queue[i])) rank.set(s.queue[i], i - s.qi);
    }
    return rank;
  }

  function dfs(s) {
    if (s.status === "won") return true;
    if (s.status === "lost") return false;
    if (++nodes > nodeLimit) return false;
    const k = stateKey(s);
    if (seen.has(k)) return false;
    seen.add(k);
    const occ = s.occupancy();
    const rank = upcoming(s);
    const cands = [];
    for (const v of s.remainingVehicles()) {
      const p = probeMove(level, v, occ);
      if (!p.clear) continue;
      const r = rank.has(v.color) ? rank.get(v.color) : 9999;
      cands.push([r, v.id]);
    }
    cands.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, id] of cands) {
      const snap = s.snapshot();
      const res = s.tap(id);
      if (res.ok) {
        path.push(id);
        if (dfs(s)) return true;
        path.pop();
      }
      s.restore(snap);
      s.history.pop();
      if (nodes > nodeLimit) return false;
    }
    return false;
  }

  const ok = dfs(state);
  return ok ? path.slice() : null;
}

// ---------------------------------------------------------------- masks
export const SHAPES = {
  rect: (u, v) => true,
  blob: (u, v) => u * u + v * v < 1,
  heart: (u, v) => { const y = -v * 1.15 + 0.15; const x = u * 1.15; return Math.pow(x * x + y * y - 1, 3) - x * x * y * y * y < 0; },
  diamond: (u, v) => Math.abs(u) + Math.abs(v) < 1.02,
  ring: (u, v) => { const r = u * u + v * v; return r < 1 && r > 0.16; },
  cross: (u, v) => Math.abs(u) < 0.42 || Math.abs(v) < 0.42,
  hex: (u, v) => Math.abs(v) < 0.95 && Math.abs(u) * 0.87 + Math.abs(v) * 0.5 < 0.98,
};

export function makeMask(w, h, shape) {
  const f = SHAPES[shape] || SHAPES.rect;
  const rows = [];
  for (let j = 0; j < h; j++) {
    let row = "";
    for (let i = 0; i < w; i++) {
      const u = ((i + 0.5) / w) * 2 - 1;
      const v = ((j + 0.5) / h) * 2 - 1;
      row += f(u, v) ? "#" : ".";
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- generator
// Reverse construction: vehicles slide in from the grid edge along their exit
// lane, so removing them in reverse insertion order is always possible.
export function generateLevel(spec, rng) {
  const { w, h, shape, vehicles: target, colors: nColors, window: win, mysteryFrac, slots } = spec;
  const mask = spec.mask || makeMask(w, h, shape);
  const inMask = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y][x] === "#";
  const occ = new Map();
  const placed = [];
  const lenWeights = spec.lenWeights || { 2: 0.45, 3: 0.35, 4: 0.2 };
  let attempts = 0;
  let nextId = 0;

  function pickLen() {
    const r = rng();
    let acc = 0;
    for (const [len, wgt] of Object.entries(lenWeights)) {
      acc += wgt;
      if (r < acc) return +len;
    }
    return 2;
  }

  while (placed.length < target && attempts < target * 200) {
    attempts++;
    const dir = DIR_LIST[Math.floor(rng() * 4)];
    const len = pickLen();
    const [dx, dy] = DIRS[dir];
    // lane: pick a row (E/W) or column (N/S); walk inward from the exit edge
    let x, y;
    if (dir === "E") { x = w - 1; y = Math.floor(rng() * h); }
    else if (dir === "W") { x = 0; y = Math.floor(rng() * h); }
    else if (dir === "S") { y = h - 1; x = Math.floor(rng() * w); }
    else { y = 0; x = Math.floor(rng() * w); }
    // walk inward (opposite of dir) collecting free cells until a vehicle
    const lane = [];
    let cx = x, cy = y;
    while (cx >= 0 && cy >= 0 && cx < w && cy < h && !occ.has(key(cx, cy))) {
      lane.push([cx, cy]);
      cx -= dx; cy -= dy;
    }
    // candidate windows of `len` consecutive mask cells inside the free lane
    const cands = [];
    for (let i = 0; i + len <= lane.length; i++) {
      let ok = true;
      for (let t = 0; t < len; t++) if (!inMask(lane[i + t][0], lane[i + t][1])) { ok = false; break; }
      if (ok) cands.push(i);
    }
    if (!cands.length) continue;
    // prefer deeper positions so the jam packs toward the centre
    const pick = rng() < 0.75 ? cands[cands.length - 1] : cands[Math.floor(rng() * cands.length)];
    const cells = lane.slice(pick, pick + len);
    const minX = Math.min(...cells.map(c => c[0]));
    const minY = Math.min(...cells.map(c => c[1]));
    const v = { id: nextId++, len, dir, x: minX, y: minY, color: 0, mystery: false };
    for (const [px, py] of cells) occ.set(key(px, py), v.id);
    placed.push(v);
  }

  // colours: cycle so every colour appears, then shuffle assignment
  const colorPool = [];
  for (let i = 0; i < placed.length; i++) colorPool.push(i % nColors);
  for (let i = colorPool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [colorPool[i], colorPool[j]] = [colorPool[j], colorPool[i]];
  }
  placed.forEach((v, i) => (v.color = colorPool[i]));

  // removal order = reverse insertion; queue = that order, locally shuffled
  const order = placed.slice().reverse();
  const q = order.slice();
  for (let i = 0; i < q.length; i++) {
    const j = Math.min(q.length - 1, i + Math.floor(rng() * (win + 1)));
    [q[i], q[j]] = [q[j], q[i]];
  }
  const queue = compressQueue(q.flatMap(v => new Array(CAPACITY[v.len]).fill(v.color)));

  // mystery vehicles: never the first two the intended solution needs
  const safe = new Set(order.slice(0, 2).map(v => v.id));
  for (const v of placed) if (!safe.has(v.id) && rng() < mysteryFrac) v.mystery = true;

  return { w, h, mask, vehicles: placed, queue, slots, maxSlots: slots + 3, shape };
}

export function levelSpec(n) {
  // n is 1-based level number
  const shapes = ["blob", "rect", "heart", "diamond", "hex", "ring", "cross"];
  const shape = n <= 2 ? "blob" : shapes[(n * 3 + 1) % shapes.length];
  const size = n < 5 ? [7, 8] : n < 12 ? [8, 9] : n < 18 ? [9, 10] : n < 24 ? [10, 11] : [11, 12];
  return {
    w: size[0], h: size[1], shape,
    vehicles: Math.min(28, 8 + Math.round(n * 0.7)),
    colors: Math.min(7, 3 + Math.floor((n - 1) / 5)),
    window: n < 4 ? 1 : n < 8 ? 2 : n < 14 ? 3 : n < 22 ? 4 : 5,
    mysteryFrac: n < 8 ? 0 : n < 15 ? 0.12 : 0.22,
    slots: 5,
  };
}
