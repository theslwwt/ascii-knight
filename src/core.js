// ASCII Knight: a winged knight simulated every frame and drawn into a grid of text cells.
// The scene is a tiny depth-buffered rasterizer whose pixels are characters; a second pass
// turns every shaded cell into a glyph (ramp fill, contour stroke, or a mark).
// No DOM in this file: the page and the Node tools both load it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AsciiKnight = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TAU = Math.PI * 2, PI = Math.PI, DEG = Math.PI / 180;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const fract = (x) => x - Math.floor(x);
  const sgn = (x) => (x < 0 ? -1 : 1);

  function hash01(x, y) {
    let h = Math.imul(x | 0, 0x85EBCA6B) ^ Math.imul(y | 0, 0xC2B2AE35);
    h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D);
    h ^= h >>> 12; h = Math.imul(h, 0x297A2D39);
    h ^= h >>> 15;
    return (h >>> 8) / 16777216;
  }

  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = lerp(hash01(xi, yi), hash01(xi + 1, yi), u);
    const b = lerp(hash01(xi, yi + 1), hash01(xi + 1, yi + 1), u);
    return lerp(a, b, v);
  }

  class RNG {
    constructor(seed) { this.s = (seed >>> 0) || 1; }
    next() {
      let t = (this.s += 0x6D2B79F5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(a, b) { return a + (b - a) * this.next(); }
  }

  // ---------------------------------------------------------------- cell buffer

  const M = { EMPTY: 0, DIRECT: 1, ARMOR: 2, HELM: 3, BLADE: 4, FEATHER: 5, CLOTH: 6, TRIM: 7, MESH: 8, HALO: 9 };

  /** Which character continues a stroke running in the given grid direction. */
  function strokeGlyph(dx, dy) {
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ay < 0.42 * ax) return 45;            // -
    if (ax < 0.42 * ay) return 124;           // |
    return dx * dy < 0 ? 47 : 92;             // / or \
  }

  /** Character for a rim cell given the gradient that points into the shape. */
  function rimGlyph(gx, gy, round) {
    const tx = -gy, ty = gx, ax = Math.abs(tx), ay = Math.abs(ty);
    if (ay < 0.42 * ax) return gy > 0 ? 45 : 95;                    // - on top, _ below
    if (ax < 0.42 * ay) return round ? (gx > 0 ? 40 : 41) : 124;    // ( ) or |
    return tx * ty < 0 ? 47 : 92;
  }

  const STRIDE = 7; // sx, sy, sz, lum, par0, par1, par2

  class CellBuffer {
    constructor(cols, rows) {
      this.cols = cols; this.rows = rows;
      const n = (this.count = cols * rows);
      this.depth = new Float32Array(n);
      this.mat = new Uint8Array(n);
      this.oid = new Uint16Array(n);
      this.lum = new Float32Array(n);
      this.par = new Float32Array(n * 3);
      this.glyph = new Uint8Array(n);
      this.color = new Float32Array(n * 3);
      this.gx = 0; this.gy = 0;
    }

    clear() {
      this.depth.fill(Infinity);
      this.mat.fill(0); this.oid.fill(0); this.glyph.fill(0); this.color.fill(0);
    }

    /** One finished character at a projected point. */
    plot(x, y, z, g, r, gr, b) {
      if (!(x >= 0 && y >= 0 && x < this.cols && y < this.rows)) return;
      const i = (y | 0) * this.cols + (x | 0);
      if (z >= this.depth[i]) return;
      this.depth[i] = z; this.mat[i] = M.DIRECT; this.oid[i] = 0; this.glyph[i] = g;
      this.color[i * 3] = r; this.color[i * 3 + 1] = gr; this.color[i * 3 + 2] = b;
    }

    /** A stroke between two projected points, drawn with the character that follows its direction. */
    stroke(ax, ay, az, bx, by, bz, r, g, b, glyph) {
      const dx = bx - ax, dy = by - ay;
      if (!(isFinite(dx) && isFinite(dy))) return;
      const span = Math.max(Math.abs(dx), Math.abs(dy));
      if (span > 4000) return;
      const n = Math.max(Math.ceil(span), 1);
      const gl = glyph || strokeGlyph(dx, dy);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        this.plot(ax + dx * t, ay + dy * t, az + (bz - az) * t, gl, r, g, b);
      }
    }

    /** A filled triangle, sampled at cell centres. V holds the projected vertices. */
    tri(V, ia, ib, ic, mat, oid) {
      const a = ia * STRIDE, b = ib * STRIDE, c = ic * STRIDE;
      const x0 = V[a], y0 = V[a + 1], x1 = V[b], y1 = V[b + 1], x2 = V[c], y2 = V[c + 1];
      const cols = this.cols, rows = this.rows;
      // most triangles of a fine mesh are smaller than a cell and cover no cell centre: find that out first
      let minX = x0 < x1 ? x0 : x1, maxX = x0 < x1 ? x1 : x0; if (x2 < minX) minX = x2; else if (x2 > maxX) maxX = x2;
      if (!(maxX >= 0 && minX <= cols)) return;
      const c0 = Math.max(0, Math.ceil(Math.max(minX, -1) - 0.5));
      const c1 = Math.min(cols - 1, Math.floor(Math.min(maxX, cols + 1) - 0.5));
      if (c0 > c1) return;
      let minY = y0 < y1 ? y0 : y1, maxY = y0 < y1 ? y1 : y0; if (y2 < minY) minY = y2; else if (y2 > maxY) maxY = y2;
      if (!(maxY >= 0 && minY <= rows)) return;
      const r0 = Math.max(0, Math.ceil(Math.max(minY, -1) - 0.5));
      const r1 = Math.min(rows - 1, Math.floor(Math.min(maxY, rows + 1) - 0.5));
      if (r0 > r1) return;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (!(Math.abs(area) > 1e-5) || !isFinite(area)) return;
      const inv = 1 / area, e = -1e-4;
      const depth = this.depth, par = this.par;
      for (let r = r0; r <= r1; r++) {
        const py = r + 0.5;
        for (let cc = c0; cc <= c1; cc++) {
          const px = cc + 0.5;
          const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
          const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < e || w1 < e || w2 < e) continue;
          const z = w0 * V[a + 2] + w1 * V[b + 2] + w2 * V[c + 2];
          const i = r * cols + cc;
          if (z >= depth[i]) continue;
          depth[i] = z; this.mat[i] = mat; this.oid[i] = oid;
          this.lum[i] = w0 * V[a + 3] + w1 * V[b + 3] + w2 * V[c + 3];
          par[i * 3] = w0 * V[a + 4] + w1 * V[b + 4] + w2 * V[c + 4];
          par[i * 3 + 1] = w0 * V[a + 5] + w1 * V[b + 5] + w2 * V[c + 5];
          par[i * 3 + 2] = w0 * V[a + 6] + w1 * V[b + 6] + w2 * V[c + 6];
        }
      }
    }

    _in(c, r, dc, dr, id, m, z) {
      const cc = c + dc, rr = r + dr;
      if (cc < 0 || rr < 0 || cc >= this.cols || rr >= this.rows) return 1;
      const j = rr * this.cols + cc;
      if (this.oid[j] === id && this.mat[j] === m) return 1;
      // something nearer covers that cell: the rim there is not ours
      if (this.mat[j] !== M.EMPTY && this.depth[j] < z) return 1;
      return 0;
    }

    /** Is this cell on the visible rim of its object? Leaves the inward gradient in gx, gy. */
    rim(c, r, eps) {
      const i = r * this.cols + c, id = this.oid[i], m = this.mat[i], z = this.depth[i] - (eps || 0.02);
      const l = this._in(c, r, -1, 0, id, m, z), rt = this._in(c, r, 1, 0, id, m, z);
      const u = this._in(c, r, 0, -1, id, m, z), d = this._in(c, r, 0, 1, id, m, z);
      let edge = l === 0 || rt === 0;
      if (!edge) {
        // a flat rim only gets an outline if the shape is thick enough to keep a filling under it
        if (u === 0 && d === 0) return false;
        if (u === 0) edge = this._in(c, r, 0, 2, id, m, z) === 1 && this._in(c, r, 0, 3, id, m, z) === 1;
        if (d === 0) edge = this._in(c, r, 0, -2, id, m, z) === 1 && this._in(c, r, 0, -3, id, m, z) === 1;
      }
      if (!edge) return false;
      const ul = this._in(c, r, -1, -1, id, m, z), ur = this._in(c, r, 1, -1, id, m, z);
      const dl = this._in(c, r, -1, 1, id, m, z), dr = this._in(c, r, 1, 1, id, m, z);
      this.gx = (ur + 2 * rt + dr) - (ul + 2 * l + dl);
      this.gy = (dl + 2 * d + dr) - (ul + 2 * u + ur);
      return true;
    }
  }

  /**
   * Inner contours of a one-piece mesh: a cell is on one when a neighbour of the same object lies at another
   * depth (a step) or faces another way (a crease). par holds the surface normal. Only one side of the line is
   * marked: the nearer one at a step, the upper or left one at a crease. Leaves the gradient in gx, gy.
   */
  CellBuffer.prototype.crease = function (c, r, zStep, cosMin) {
    const cols = this.cols, rows = this.rows, i = r * cols + c;
    const id = this.oid[i], m = this.mat[i], z = this.depth[i], par = this.par;
    const nx = par[i * 3], ny = par[i * 3 + 1], nz = par[i * 3 + 2];
    let mark = false;
    const S = this._s || (this._s = new Float32Array(9));
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc, rr = r + dr, q = (dr + 1) * 3 + dc + 1;
        S[q] = 1;
        if ((dc === 0 && dr === 0) || cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const j = rr * cols + cc;
        if (this.oid[j] !== id || this.mat[j] !== m) continue;       // the rim pass draws that line
        const dz = this.depth[j] - z;
        // a step is a break in the slope, not the slope itself: a wall that leans away changes depth evenly,
        // so compare with the cell on the other side
        let step = Math.abs(dz) > zStep;
        if (step) {
          const c2 = c - dc, r2 = r - dr;
          if (c2 >= 0 && r2 >= 0 && c2 < cols && r2 < rows) {
            const o = r2 * cols + c2;
            if (this.oid[o] === id && this.mat[o] === m) step = Math.abs(dz - (z - this.depth[o])) > zStep;
          }
        }
        const fold = !step && nx * par[j * 3] + ny * par[j * 3 + 1] + nz * par[j * 3 + 2] < cosMin;
        if (!step && !fold) continue;
        S[q] = 0;
        if (dc !== 0 && dr !== 0) continue;                          // diagonals shape the line, they do not start it
        if (step ? dz > 0 : (dc > 0 || dr > 0)) mark = true;
      }
    }
    if (!mark) return false;
    this.gx = (S[2] + 2 * S[5] + S[8]) - (S[0] + 2 * S[3] + S[6]);
    this.gy = (S[6] + 2 * S[7] + S[8]) - (S[0] + 2 * S[1] + S[2]);
    return true;
  };

  // ---------------------------------------------------------------- look

  const codes = (s) => Array.from(s, (ch) => ch.charCodeAt(0));
  const RAMP = {
    armor: codes('.:-=+*#%8@$'),
    blade: codes(':;!|I#'),
    cloth: codes('.:;!|'),
    trim: codes('-=+*#%@'),
    down: codes('.:;oO0'),
  };
  const RAIN = codes('0123456789:.=+*<>|/7Z#');
  const FLOOR = codes('.:-=+*#');
  const CODE = codes('01<>{}[]()/\\=+*#$%&;:ABCDEFx7394');

  // white in a few tones: cool steel, warm feathers, grey cloth
  const TINT = {
    armor: [0.86, 0.86, 0.86], helm: [0.90, 0.90, 0.90], blade: [0.97, 0.97, 0.97], feather: [0.97, 0.97, 0.97],
    cloth: [0.56, 0.56, 0.56], trim: [0.92, 0.92, 0.92], white: [1, 1, 1], floor: [0.62, 0.62, 0.62],
    rune: [0.85, 0.85, 0.85], mote: [0.78, 0.78, 0.78],
  };

  // how a surface takes the light: ambient, key, back light, highlight, its sharpness, edge sheen
  const LM = {
    armor: { amb: 0.05, kd: 0.58, kb: 0.26, ks: 0.85, sh: 24, kf: 0.34 },
    blade: { amb: 0.20, kd: 0.40, kb: 0.12, ks: 0.90, sh: 40, kf: 0.20 },
    feather: { amb: 0.16, kd: 0.66, kb: 0.26, ks: 0.05, sh: 8, kf: 0.12 },
    cloth: { amb: 0.08, kd: 0.50, kb: 0.14, ks: 0.00, sh: 8, kf: 0.06 },
    trim: { amb: 0.18, kd: 0.55, kb: 0.15, ks: 0.60, sh: 20, kf: 0.20 },
    mesh: { amb: 0.16, kd: 0.62, kb: 0.26, ks: 0.70, sh: 18, kf: 0.36 },
    soft: { amb: 0.22, kd: 0.62, kb: 0.24, ks: 0.08, sh: 8, kf: 0.30 },
  };

  // how a piece of a generated mesh is coloured
  const ST = { STEEL: 1, VELVET: 2, GOLD: 3, FEATHER: 4, BLADE: 5, GLOW: 6 };
  // Grey and white, and one deep red. Every material is a ramp of its own from its shadow to its light:
  // steel runs the whole way from black to white, feathers stay high, and the velvet goes from black-red to red.
  const G = (t, v) => [t, v, v, v];
  const TONE = {
    steel: [G(0, 0.03), G(0.30, 0.20), G(0.62, 0.62), G(0.92, 0.95), G(1.25, 1.00)],
    // the one colour in the picture: royal velvet, for the cape and the plume only
    velvet: [[0, 0.035, 0.000, 0.008], [0.26, 0.24, 0.000, 0.025], [0.55, 0.60, 0.012, 0.055], [0.85, 0.90, 0.060, 0.090], [1.25, 1.00, 0.24, 0.20]],
    gold: [G(0, 0.04), G(0.32, 0.26), G(0.66, 0.70), G(0.95, 0.98), G(1.25, 1.00)],
    feather: [G(0, 0.05), G(0.22, 0.20), G(0.44, 0.50), G(0.66, 0.82), G(0.90, 0.98), G(1.25, 1.00)],
    blade: [G(0, 0.10), G(0.35, 0.42), G(0.70, 0.82), G(1.0, 1.00), G(1.25, 1.00)],
  };
  const WHITE = [1, 1, 1], SHEEN_CLOTH = [1.00, 0.30, 0.26];
  function tone(stops, l, o) {
    let q = 0;
    while (q < stops.length - 2 && l > stops[q + 1][0]) q++;
    const A = stops[q], B = stops[q + 1], t = clamp((l - A[0]) / (B[0] - A[0]), 0, 1);
    o[0] = A[1] + (B[1] - A[1]) * t; o[1] = A[2] + (B[2] - A[2]) * t; o[2] = A[3] + (B[3] - A[3]) * t;
    return o;
  }
  // how each style takes the light: ambient, key, back light, highlight and its sharpness, edge sheen
  const SLM = [null,
    { amb: 0.10, kd: 0.62, kb: 0.20, ks: 0.75, sh: 22, kf: 0.26 },   // steel
    { amb: 0.10, kd: 0.72, kb: 0.16, ks: 0.04, sh: 6, kf: 0.34 },    // velvet
    { amb: 0.12, kd: 0.66, kb: 0.18, ks: 0.70, sh: 16, kf: 0.22 },   // gold
    { amb: 0.12, kd: 0.74, kb: 0.20, ks: 0.05, sh: 8, kf: 0.16 },    // feather
    { amb: 0.20, kd: 0.50, kb: 0.14, ks: 0.90, sh: 36, kf: 0.22 },   // blade
    { amb: 1.00, kd: 0.00, kb: 0.00, ks: 0.00, sh: 8, kf: 0.00 },    // glow
  ];
  const RAMP_VELVET = codes(':;!il|1I');
  const mix3 = (a, b, t, o) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; };

  const OID = {
    TORSO: 2, FAULD: 3, HELM: 4, CAPE: 5, BLADE: 6, GUARD: 7, GRIP: 8, POMMEL: 9,
    LIMB: 10,      // 10..39: arms, legs, plates
    BONE: 40,      // 40, 41
    FEATHER: 100,  // 100.. one per feather, so every feather gets its own outline
    HALO: 50,
    MESH: 600,     // 600.. pieces of generated meshes; this.style[oid] says how each is coloured
  };

  // where the body and the sword stand: the cloth and the circles need to know
  const BODY_X = { s: 1.53, tx: 0, ty: 0, tz: 0.10, sg: 0 }, SWORD_X = { s: 1.10, tx: 0, ty: 0.0, tz: 0.285, sg: 1 };
  const DUST_FROM = 0.60;                    // how far along a feather the dust begins (wing look 8)
  const WING_ROOT = [-0.38, 0.76, 0.12];     // in the wing mesh: the place its feathers fan out from
  const GAPX = [-1, 1, -2, 2, 0, 0], GAPY = [0, 0, 0, 0, -1, 1];
  const AOX = [-2, 2, 0, 0, -4, 4, 0, 0, -2, 2, -2, 2], AOY = [0, 0, -1, 1, 0, 0, -2, 2, -1, -1, 1, 1];
  const norm3 = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const KEY = norm3(-0.45, 0.75, 0.6);    // key light: upper left, in front
  const BACK = norm3(0.6, 0.35, -0.7);    // back light: behind, to the right
  const FILL = norm3(0.75, 0.15, 0.6);    // a weak light from the other side, so the shadow side keeps its shape

  // ---------------------------------------------------------------- scene

  class Scene {
    constructor(cols, rows, opt) {
      opt = opt || {};
      this.cols = cols; this.rows = rows;
      this.aspect = opt.cellAspect || 2;
      this.density = opt.density || 1;
      const n = cols * rows;
      this.buf = new CellBuffer(cols, rows);
      this.cells = new Uint8Array(n * 4);
      this.glow = new Uint8Array(n * 4);
      this.gA = new Float32Array(n * 3);
      this.gB = new Float32Array(n * 3);
      this.P = new Float32Array(4096 * 3);
      this.PAR = new Float32Array(4096 * 3);
      this.VB = new Float32Array(4096 * STRIDE);
      this.fdir = new Float32Array(1024 * 2);
      this.R = { y: 0, cx: 0, cz: 0, rx: 0, rz: 0, e: 1, beak: 0 };
      this.xf = null;
      this.cam = { px: 0, py: 0, pz: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, focal: 100, cx: 0, cy: 0, dist: 6.4 };
      this.rng = new RNG(opt.seed || 7);

      this.time = 0;
      this.camMode = 'sway';        // sway | orbit | still
      this.userYaw = 0; this.userPitch = 0;
      this.fold = 0.06; this.flapT = -1; this.nextFlap = this.rng.range(7, 11);
      this.showHUD = true; this.showRain = true; this.showCreases = true;
      // two ways to keep the shapes apart, each can be switched: a dark gap round whatever stands in front, and
      // the wings a tone darker than the armour
      this.showGap = false; this.wingDim = 1;
      // how the wings are lit. 0: by the mesh (facets, cast shadows, relief); 1: by the feathers alone, dark at
      // the shoulder and white at the tips, a dark line between feathers; 2: the same with light running out
      // along the feathers; 3: code streaming out along them, like the rain and the blade
      // 4: ink, drawn in line with the inside left empty; 5: dust, solid at the shoulder and breaking up into
      // sparks that drift off the tips; 6: blades, a fan of separate rays of light with dark between them
      // 8: flow with a little dust at the tips of the feathers (the one in use)
      this.wingLook = 8;
      this.handWings = false;                  // the wings built feather by feather in code instead of the mesh
      this.lightTurn = 0;
      this.layer = new Uint8Array(1024);       // which layer of the picture an object id belongs to
      this.gap = new Uint8Array(cols * rows); this.fps = 0; this.ms = 0;
      this.charCount = 0; this.tris = 0;
      this.meshes = {};
      this.style = new Uint8Array(1024);
      this.nextOid = OID.MESH;
      this.wind = 0.6; this.gust = 0;          // one wind for the cape and the plume
      this.headYaw = 0; this.headPitch = 0;    // the head turns after the eye of the scene
      this.surge = 0;                          // the sword's flare: 1 at its start, fading to 0
      // the same flare as a body feels it: it starts from rest, swells and dies away. Anything that MOVES
      // with the flare follows this, never `surge` itself, which jumps to 1 in a single frame.
      this.swell = 0; this.swellLag = 0;
      this.shock = -1;                         // the ring it sends over the ground: 0..1 as it spreads, -1 when none
      this.nextFx = this.rng.range(6, 9); this.fxTurn = 0;
      this.blade = { ax: 0, ay: 0, bx: 0, by: 0, hw: 1, on: false };
      this._tc = [0, 0, 0];
      this._col = [0, 0, 0];
      this.SH = 320;                           // the shadow map: the scene's depth as the key light sees it
      this.shadow = new Float32Array(this.SH * this.SH);
      // The map is drawn into a second buffer and swapped in when it is whole. shadowEvery = 2 spreads the
      // drawing over two frames, half of the parts in each (a live page: shadows a frame late, a sixth of the
      // frame's work saved); 1 draws it whole every frame (stills, films).
      this.shadowB = new Float32Array(this.SH * this.SH).fill(Infinity);
      this.shadowEvery = 1; this.shPhase = 0;
      this.showShadows = true;
      this.L = [KEY[0], KEY[1], KEY[2]];
      // where the light stood for the map in use (s) and for the one being drawn (b): direction and the map's two axes
      this.sL = this.L; this.sX = [1, 0, 0]; this.sY = [0, 1, 0]; this.bL = this.L; this.bX = this.sX; this.bY = this.sY;
      this.zoom = 1; this.panX = 0; this.panY = 0; this.unitRows = 1;
      this.fan = new Uint8Array(1024);         // ids whose strokes fan out from a point kept in fdir
      this.useMeshes = true;        // generated parts replace the hand-built ones when they are loaded
      this.stand = null;            // name of a mesh to show alone, on a turntable

      const rng = this.rng;
      // feathers of one wing; the other is its mirror. g runs along the bones: 0..1 arm, 1..2 hand
      this.feathers = [];
      const add = (g, L, W, layer) => this.feathers.push({ g, L: L * rng.range(0.95, 1.05), W, layer, ph: rng.range(0, TAU), da: rng.range(-0.04, 0.04) });
      for (let i = 0; i < 10; i++) { const q = i / 9; add(1 + q, lerp(1.00, 0.85, q), 0.23, 0.006 * i); }                // primaries
      for (let i = 0; i < 9; i++) { const q = i / 8; add(0.12 + 0.88 * q, lerp(0.90, 1.00, q), 0.24, 0.006 * i - 0.02); } // secondaries
      for (let i = 0; i < 13; i++) { const q = i / 12; add(0.06 + 1.92 * q, 0.44, 0.20, 0.050 + 0.003 * i); }             // coverts
      for (let i = 0; i < 12; i++) { const q = i / 11; add(0.04 + 1.94 * q, 0.25, 0.17, 0.095 + 0.003 * i); }             // small coverts
      for (let i = 0; i < 12; i++) { const q = i / 11; add(0.03 + 1.95 * q, 0.14, 0.14, 0.135 + 0.003 * i); }             // the smallest, along the bone

      this.motes = [];
      for (let i = 0; i < 90; i++) {
        const a = rng.range(0, TAU), r = 0.3 + 2.4 * Math.sqrt(rng.next());
        this.motes.push({ x: r * Math.cos(a), y: rng.range(0, 2.6), z: r * Math.sin(a), v: rng.range(0.03, 0.09), ph: rng.range(0, TAU) });
      }
      this.fallen = [];
      for (let i = 0; i < 6; i++) this.fallen.push(this._shed({}, true));
    }

    _shed(f, anywhere) {
      const rng = this.rng, s = rng.next() < 0.5 ? -1 : 1;
      f.x = s * rng.range(0.5, 2.2); f.y = anywhere ? rng.range(0.1, 1.9) : rng.range(1.2, 1.9); f.z = rng.range(-0.5, -0.1);
      f.v = rng.range(0.10, 0.18); f.ph = rng.range(0, TAU);
      return f;
    }

    /** Fold the wings in and throw them open again. */
    flap() { if (this.flapT < 0) this.flapT = 0; }

    /** The sword flares: its code races, its circles blaze, the little wings rise, the floor lights up round its point. */
    surgeNow() { this.surge = 1; this.shock = 0; }

    advance(dt) {
      this.time += dt;
      const t = this.time, rng = this.rng;
      if (this.flapT >= 0) {
        this.flapT += dt / 2.6;
        if (this.flapT >= 1) this.flapT = -1;
      }
      // now and then something happens: the wings are thrown open, the sword flares, or both at once
      if (t >= this.nextFx) {
        const turn = this.fxTurn++ % 3;
        if (turn === 0 || turn === 2) this.flap();
        if (turn === 1 || turn === 2) this.surgeNow();
        this.nextFx = t + rng.range(9, 15);
      }
      this.surge = Math.max(0, this.surge - dt / 3.2);
      { const k = 1 - Math.exp(-dt * 3.6); this.swellLag += (this.surge - this.swellLag) * k; this.swell += (this.swellLag - this.swell) * k; }
      if (this.shock >= 0) { this.shock += dt / 2.2; if (this.shock >= 1) this.shock = -1; }
      let f = 0.06 + 0.05 * Math.sin(t * 0.8);
      if (this.flapT >= 0) {
        const q = this.flapT;
        if (q < 0.42) f += 0.8 * smooth(0, 0.42, q);
        else {
          // thrown open past the rest position, then settling
          const x = (q - 0.42) / 0.58 - 1;
          f += 0.8 * (1 - (1 + 2.70158 * x * x * x + 1.70158 * x * x));
        }
      }
      this.fold = clamp(f, -0.2, 1);

      // the wind: slow swells with gusts on top; the cape and the plume both take it from here
      this.wind = clamp(0.50 + 0.28 * Math.sin(t * 0.61) + 0.18 * Math.sin(t * 1.73 + 1.3) + 0.5 * (vnoise(t * 0.8, 3.3) - 0.5), 0.12, 1.3);
      this.gust += dt * (1.6 + 3.2 * this.wind);
      // the head turns to keep the eye of the scene in sight, as far as a neck goes, and never quite still
      this._camAngles();
      let want = Math.atan2(Math.sin(this.camYaw), Math.cos(this.camYaw));
      want = clamp(want, -1.05, 1.05) * 0.9 + 0.05 * Math.sin(t * 0.43);
      const ease = 1 - Math.exp(-dt * 2.6);
      this.headYaw += (want - this.headYaw) * ease;
      this.headPitch += (clamp(-this.camEl * 0.7, -0.35, 0.3) + 0.02 * Math.sin(t * 0.29) - this.headPitch) * ease;

      for (const m of this.motes) {
        m.y += m.v * dt;
        m.x += 0.03 * Math.sin(t * 0.5 + m.ph) * dt;
        if (m.y > 2.7) m.y = 0;
      }
      for (const fe of this.fallen) {
        fe.y -= fe.v * dt;
        fe.x += 0.12 * Math.sin(t * 1.1 + fe.ph) * dt;
        if (fe.y < 0) this._shed(fe, false);
      }
    }

    // ------------------------------------------------------------ camera

    /** Where the eye of the scene is: its turn round the figure and its height angle. */
    _camAngles() {
      const t = this.time;
      let yaw = this.userYaw;
      if (this.camMode === 'sway') yaw += 0.5 * Math.sin(t * 0.11);
      else if (this.camMode === 'orbit') yaw += t * 0.15;
      this.camYaw = yaw; this.camEl = clamp(0.17 + this.userPitch, -0.35, 1.1);
    }

    _setCam() {
      const c = this.cam;
      this._camAngles();
      const yaw = this.camYaw, el = this.camEl;
      let tx = 0, ty = 1.03, tz = 0; const d = c.dist;
      c.px = tx + d * Math.sin(yaw) * Math.cos(el);
      c.py = ty + d * Math.sin(el);
      c.pz = tz + d * Math.cos(yaw) * Math.cos(el);
      const f = norm3(tx - c.px, ty - c.py, tz - c.pz);
      c.fx = f[0]; c.fy = f[1]; c.fz = f[2];
      const r = norm3(-f[2], 0, f[0]);           // forward x up
      c.rx = r[0]; c.ry = r[1]; c.rz = r[2];
      c.ux = r[1] * f[2] - r[2] * f[1]; c.uy = r[2] * f[0] - r[0] * f[2]; c.uz = r[0] * f[1] - r[1] * f[0];
      // rows per world unit at the figure: the whole wing span and the whole height stay in view
      // the view can be moved across the picture and brought closer: the grid stays, so closer shows more
      const sx = c.rx * this.panX + c.ux * this.panY, sy2 = c.ry * this.panX + c.uy * this.panY, sz2 = c.rz * this.panX + c.uz * this.panY;
      c.px += sx; c.py += sy2; c.pz += sz2;
      const k = Math.min(this.cols / (2 * this.aspect * 2.28), this.rows / 3.05) * this.zoom;
      this.unitRows = k;
      c.focal = k * d;
      c.cx = this.cols / 2; c.cy = this.rows / 2;
    }

    /** World point to grid: column, row, distance. Leaves the result in this.sx, sy, sz. */
    _proj(x, y, z) {
      const c = this.cam, dx = x - c.px, dy = y - c.py, dz = z - c.pz;
      const zz = Math.max(dx * c.fx + dy * c.fy + dz * c.fz, 0.05), k = c.focal / zz;
      this.sx = c.cx + (dx * c.rx + dy * c.ry + dz * c.rz) * k * this.aspect;
      this.sy = c.cy - (dx * c.ux + dy * c.uy + dz * c.uz) * k;
      this.sz = zz;
    }

    _fog(z) { return clamp(1 - (z - this.cam.dist) * 0.13, 0.55, 1.12); }

    // ------------------------------------------------------------ mesh helpers

    _put(k, x, y, z) {
      const X = this.xf;
      if (X) {
        const dx = x - X.px, dy = y - X.py, dz = z - X.pz;
        const y1 = dy * X.cp - dz * X.sp, z1 = dy * X.sp + dz * X.cp;
        x = X.px + dx * X.cy + z1 * X.sy; y = X.py + y1; z = X.pz - dx * X.sy + z1 * X.cy;
      }
      const P = this.P; P[k * 3] = x; P[k * 3 + 1] = y; P[k * 3 + 2] = z;
    }

    _par(k, a, b, c) { const Q = this.PAR; Q[k * 3] = a; Q[k * 3 + 1] = b; Q[k * 3 + 2] = c; }

    /** Light, project and rasterize the NS by NT grid of points in P. wrap: the grid closes round. */
    _shade(NS, NT, wrap, mat, oid, lm) {
      const P = this.P, Q = this.PAR, V = this.VB, c = this.cam;
      let flip = 1;
      if (wrap) {
        // one orientation for the whole surface, taken where the ring is widest
        let best = -1, bi = 0;
        for (let i = 0; i < NS; i++) {
          const a = (i * NT) * 3, b = (i * NT + (NT >> 1)) * 3;
          const d = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
          if (d > best) { best = d; bi = i; }
        }
        let cx = 0, cy = 0, cz = 0;
        for (let j = 0; j < NT; j++) { const k = (bi * NT + j) * 3; cx += P[k]; cy += P[k + 1]; cz += P[k + 2]; }
        cx /= NT; cy /= NT; cz /= NT;
        const ia = Math.max(bi - 1, 0), ib = Math.min(bi + 1, NS - 1);
        const k0 = (bi * NT) * 3, kA = (ia * NT) * 3, kB = (ib * NT) * 3, kJ = (bi * NT + 1) * 3, kK = (bi * NT + NT - 1) * 3;
        const sx = P[kB] - P[kA], sy = P[kB + 1] - P[kA + 1], sz = P[kB + 2] - P[kA + 2];
        const ax = P[kJ] - P[kK], ay = P[kJ + 1] - P[kK + 1], az = P[kJ + 2] - P[kK + 2];
        const nx = ay * sz - az * sy, ny = az * sx - ax * sz, nz = ax * sy - ay * sx;
        if (nx * (P[k0] - cx) + ny * (P[k0 + 1] - cy) + nz * (P[k0 + 2] - cz) < 0) flip = -1;
      }
      for (let i = 0; i < NS; i++) {
        const ia = i > 0 ? i - 1 : 0, ib = i < NS - 1 ? i + 1 : NS - 1;
        for (let j = 0; j < NT; j++) {
          const kk = i * NT + j, k = kk * 3;
          const ja = wrap ? (j + NT - 1) % NT : (j > 0 ? j - 1 : 0);
          const jb = wrap ? (j + 1) % NT : (j < NT - 1 ? j + 1 : NT - 1);
          const kA = (ia * NT + j) * 3, kB = (ib * NT + j) * 3, kJ = (i * NT + jb) * 3, kK = (i * NT + ja) * 3;
          const sx = P[kB] - P[kA], sy = P[kB + 1] - P[kA + 1], sz = P[kB + 2] - P[kA + 2];
          const ax = P[kJ] - P[kK], ay = P[kJ + 1] - P[kK + 1], az = P[kJ + 2] - P[kK + 2];
          let nx = ay * sz - az * sy, ny = az * sx - ax * sz, nz = ax * sy - ay * sx;
          let nl = Math.hypot(nx, ny, nz);
          if (nl < 1e-9) { nx = 0; ny = 0; nz = 1; nl = 1; }
          nx = nx / nl * flip; ny = ny / nl * flip; nz = nz / nl * flip;
          const px = P[k], py = P[k + 1], pz = P[k + 2];
          let vx = c.px - px, vy = c.py - py, vz = c.pz - pz;
          const vl = Math.hypot(vx, vy, vz) || 1; vx /= vl; vy /= vl; vz /= vl;
          let nv = nx * vx + ny * vy + nz * vz;
          if (!wrap && nv < 0) { nx = -nx; ny = -ny; nz = -nz; nv = -nv; }
          const diff = Math.max(0, nx * KEY[0] + ny * KEY[1] + nz * KEY[2]);
          const back = Math.max(0, nx * BACK[0] + ny * BACK[1] + nz * BACK[2]);
          let hx = KEY[0] + vx, hy = KEY[1] + vy, hz = KEY[2] + vz;
          const hl = Math.hypot(hx, hy, hz) || 1;
          const nh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl);
          const fres = Math.pow(1 - Math.max(0, nv), 3);
          const fill = Math.max(0, nx * FILL[0] + ny * FILL[1] + nz * FILL[2]);
          let l = lm.amb + lm.kd * diff + lm.kb * back + 0.17 * fill + (lm.ks > 0 ? lm.ks * Math.pow(nh, lm.sh) : 0) + lm.kf * fres;
          // the light comes from above: the feet stand in less of it
          l *= 0.70 + 0.30 * smooth(0, 1.3, py);
          this._proj(px, py, pz);
          const q = kk * STRIDE;
          V[q] = this.sx; V[q + 1] = this.sy; V[q + 2] = this.sz;
          V[q + 3] = Math.min(l, 1.5) * this._fog(this.sz);
          V[q + 4] = Q[k]; V[q + 5] = Q[k + 1]; V[q + 6] = Q[k + 2];
        }
      }
      const buf = this.buf, jn = wrap ? NT : NT - 1;
      for (let i = 0; i < NS - 1; i++) {
        for (let j = 0; j < jn; j++) {
          const jb = (j + 1) % NT;
          const a = i * NT + j, b = (i + 1) * NT + j, cc = i * NT + jb, d = (i + 1) * NT + jb;
          buf.tri(V, a, b, cc, mat, oid);
          buf.tri(V, cc, b, d, mat, oid);
        }
      }
      this.tris += (NS - 1) * jn * 2;
    }

    /** A surface of rings stacked along y. f fills this.R for a ring at s in 0..1. par: sin, cos (1 = front), s. */
    _loftY(NS, NT, mat, oid, lm, f) {
      const R = this.R;
      for (let i = 0; i < NS; i++) {
        const s = i / (NS - 1);
        R.e = 1; R.beak = 0; R.cx = 0; R.cz = 0;
        f(s, R);
        for (let j = 0; j < NT; j++) {
          const th = j / NT * TAU, sa = Math.sin(th), ca = Math.cos(th);
          const x = R.cx + R.rx * sgn(sa) * Math.pow(Math.abs(sa), R.e);
          const z = R.cz + R.rz * sgn(ca) * Math.pow(Math.abs(ca), R.e) * (1 + R.beak * Math.pow(Math.max(0, ca), 3));
          const k = i * NT + j;
          this._put(k, x, R.y, z); this._par(k, sa, ca, s);
        }
      }
      this._shade(NS, NT, true, mat, oid, lm);
    }

    /** A tube from a to b. par: cos, sin, s. */
    _tube(ax, ay, az, bx, by, bz, r0, r1, NS, NT, mat, oid, lm, bulge) {
      let dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
      // two directions across the tube
      let ux, uy, uz;
      if (Math.abs(dy) < 0.9) { ux = -dz; uy = 0; uz = dx; } else { ux = 0; uy = dz; uz = -dy; }
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
      for (let i = 0; i < NS; i++) {
        const s = i / (NS - 1);
        const r = lerp(r0, r1, s) * (1 + (bulge || 0) * Math.sin(PI * s));
        const cx = ax + dx * len * s, cy = ay + dy * len * s, cz = az + dz * len * s;
        for (let j = 0; j < NT; j++) {
          const th = j / NT * TAU, ca = Math.cos(th), sa = Math.sin(th), k = i * NT + j;
          this._put(k, cx + (ux * ca + wx * sa) * r, cy + (uy * ca + wy * sa) * r, cz + (uz * ca + wz * sa) * r);
          this._par(k, ca, sa, s);
        }
      }
      this._shade(NS, NT, true, mat, oid, lm);
    }

    /** An ellipsoid, or the slice of it between two latitudes. */
    _ball(cx, cy, cz, rx, ry, rz, NS, NT, mat, oid, lm, phi0, phi1) {
      if (phi0 === undefined) { phi0 = -PI / 2; phi1 = PI / 2; }
      for (let i = 0; i < NS; i++) {
        const s = i / (NS - 1), phi = lerp(phi0, phi1, s), r = Math.max(Math.cos(phi), 0.04), y = cy + ry * Math.sin(phi);
        for (let j = 0; j < NT; j++) {
          const th = j / NT * TAU, sa = Math.sin(th), ca = Math.cos(th), k = i * NT + j;
          this._put(k, cx + rx * r * sa, y, cz + rz * r * ca); this._par(k, sa, ca, s);
        }
      }
      this._shade(NS, NT, true, mat, oid, lm);
    }

    // ------------------------------------------------------------ light and shadow

    /** The key light swings slowly, so highlights and shadows travel over him. Clears the shadow map. */
    _setLight() {
      // lightTurn: the key light carried round him by that angle (PI: it comes from behind, for views of his back)
      const t = this.time, a = this.lightTurn + 0.34 * Math.sin(t * 0.21) + 0.10 * Math.sin(t * 0.53);
      const ca = Math.cos(a), sa = Math.sin(a);
      const L = norm3(KEY[0] * ca + KEY[2] * sa, KEY[1] + 0.10 * Math.sin(t * 0.17), -KEY[0] * sa + KEY[2] * ca);
      this.L = L;
      this.shScale = this.SH / 6.0;
      if (this.shadowEvery <= 1) this.shPhase = 0;
      if (this.shPhase === 0) {
        // a new map begins: it keeps the light as it stands now until it is whole
        const X = norm3(L[2], 0, -L[0]);
        this.bL = L; this.bX = X;
        this.bY = [L[1] * X[2] - L[2] * X[1], L[2] * X[0] - L[0] * X[2], L[0] * X[1] - L[1] * X[0]];
        this.shadowB.fill(Infinity);
      }
    }

    /** All parts of this frame are drawn: if the map is whole now, it becomes the one in use. */
    _shadowDone() {
      const G = Math.max(1, this.shadowEvery | 0);
      if (this.shPhase >= G - 1) {
        const q = this.shadow; this.shadow = this.shadowB; this.shadowB = q;
        this.sL = this.bL; this.sX = this.bX; this.sY = this.bY;
        this.shPhase = 0;
      } else this.shPhase++;
    }

    /** Depth of one triangle as the light sees it. LB: x, y on the map and distance from the light. */
    _shadowTri(LB, ia, ib, ic) {
      const a = ia * 3, b = ib * 3, c = ic * 3, S = this.SH, D = this.shadowB;
      const x0 = LB[a], y0 = LB[a + 1], x1 = LB[b], y1 = LB[b + 1], x2 = LB[c], y2 = LB[c + 1];
      let minX = x0 < x1 ? x0 : x1, maxX = x0 < x1 ? x1 : x0; if (x2 < minX) minX = x2; else if (x2 > maxX) maxX = x2;
      const c0 = Math.max(0, Math.ceil(minX - 0.5)), c1 = Math.min(S - 1, Math.floor(maxX - 0.5));
      if (!(c0 <= c1)) return;
      let minY = y0 < y1 ? y0 : y1, maxY = y0 < y1 ? y1 : y0; if (y2 < minY) minY = y2; else if (y2 > maxY) maxY = y2;
      const r0 = Math.max(0, Math.ceil(minY - 0.5)), r1 = Math.min(S - 1, Math.floor(maxY - 0.5));
      if (!(r0 <= r1)) return;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (!(Math.abs(area) > 1e-6)) return;
      const inv = 1 / area;
      for (let r = r0; r <= r1; r++) {
        const py = r + 0.5;
        for (let cc = c0; cc <= c1; cc++) {
          const px = cc + 0.5;
          const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
          const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
          const z = w0 * LB[a + 2] + w1 * LB[b + 2] + w2 * LB[c + 2], i = r * S + cc;
          if (z < D[i]) D[i] = z;
        }
      }
    }

    /** How much of the key light reaches a point of the world: 0 in shadow, 1 in the open. nl: how squarely it faces the light. */
    _lit(x, y, z, nl) {
      if (!this.showShadows) return 1;
      const L = this.sL, X = this.sX, Y = this.sY, S = this.SH, D = this.shadow, sc = this.shScale;
      const dx = x, dy = y - 1.15, dz = z;
      const lx = (dx * X[0] + dy * X[1] + dz * X[2]) * sc + S / 2, ly = (dx * Y[0] + dy * Y[1] + dz * Y[2]) * sc + S / 2;
      const ld = -(dx * L[0] + dy * L[1] + dz * L[2]) - (0.035 + 0.10 * (1 - nl));
      const ix = Math.floor(lx), iy = Math.floor(ly);
      if (ix < 1 || iy < 1 || ix >= S - 1 || iy >= S - 1) return 1;
      let n = 0;
      for (let q = -1; q <= 1; q++) {
        const o = (iy + q) * S + ix;
        if (ld <= D[o - 1]) n++; if (ld <= D[o]) n++; if (ld <= D[o + 1]) n++;
      }
      return n / 9;
    }

    /** How open a cell is: cells with nearer things close by sit in a hollow and get less of the sky's light. */
    _ao(c, r, z) {
      const b = this.buf, cols = this.cols, rows = this.rows, D = b.depth;
      let occ = 0, open = 0;
      for (let q = 0; q < 12; q++) {
        const cc = c + AOX[q], rr = r + AOY[q];
        if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
        const d = z - D[rr * cols + cc];
        if (d > 0.012) occ += d < 0.10 ? 1 : d < 0.45 ? 1 - (d - 0.10) / 0.35 : 0;
        else if (d < -0.012 && d > -0.30) open += 1;       // this cell stands proud of that neighbour
      }
      // relief: a ridge (a feather lying on top, the crest of a fold) against a groove
      this._cav = (open - occ) / 12;
      return 1 - 0.80 * occ / 12;
    }

    // ------------------------------------------------------------ generated meshes

    /**
     * A triangle list from tools/bl_export.py: one unit tall, standing on y = 0, front on +z.
     * styles: how each connected piece is coloured, largest piece first (the last entry serves the rest).
     * layer: which layer of the picture the part is (1 figure, 2 cape, 3 wings, 5 sword); layers keep a gap between them.
     */
    addMesh(name, d, styles, layer) {
      const nv = d.p.length / 3, nt = d.i.length / 3;
      const m = { name, p: Float32Array.from(d.p), n: Float32Array.from(d.n), i: Uint32Array.from(d.i), nv, nt,
        bbox: d.bbox, comps: d.comps || [], VB: new Float32Array(nv * STRIDE), LB: new Float32Array(nv * 3),
        c: d.c ? Uint8Array.from(d.c) : new Uint8Array(nt), vc: new Uint8Array(nv), oids: [] };
      for (let t = 0; t < nt; t++) { const q = m.c[t]; m.vc[m.i[t * 3]] = q; m.vc[m.i[t * 3 + 1]] = q; m.vc[m.i[t * 3 + 2]] = q; }
      const pieces = Math.max(1, m.comps.length);
      styles = styles && styles.length ? styles : [ST.STEEL];
      m.oidsB = [];
      for (let q = 0; q < pieces; q++) {
        // two sets of ids: the second is for a mirrored copy, so each copy keeps its own outline and strokes
        for (const list of [m.oids, m.oidsB]) {
          const oid = this.nextOid++;
          list.push(oid);
          this.style[oid] = styles[Math.min(q, styles.length - 1)];
          this.layer[oid] = layer || 1;
        }
      }
      this.meshes[name] = m;
      return m;
    }

    /**
     * Draw a mesh. X places it: mirror (mx = -1), scale s, roll about z, pitch about x, yaw about y, then move
     * to tx, ty, tz. bend(x, y, z, out, piece, vertex), when given, first moves a point of the part in its own space
     * (cloth, plume, wing) and may leave one number of its own in out[3], which reaches every cell as `lum`.
     * par: the surface normal in the world, for the contours and the sheen.
     */
    _drawMesh(m, X, lm, bend) {
      const P = m.p, Nn = m.n, V = m.VB, c = this.cam, nv = m.nv, sc = X.s || 1, mx = X.mx || 1;
      const cy = Math.cos(X.yaw || 0), sy = Math.sin(X.yaw || 0), cp = Math.cos(X.pitch || 0), sp = Math.sin(X.pitch || 0);
      const cr = Math.cos(X.roll || 0), sr = Math.sin(X.roll || 0);
      const tx = X.tx || 0, ty = X.ty || 0, tz = X.tz || 0, B = this._bend || (this._bend = [0, 0, 0, 1]);
      const vc = m.vc, LB = m.LB, Lv = this.bL, LXv = this.bX, LYv = this.bY, shs = this.shScale, SH2 = this.SH / 2;
      // X.sg: which frame of the shadow map's turn this part is drawn into it
      const shadows = this.showShadows && !X.noShadow && (this.shadowEvery <= 1 || (X.sg | 0) % this.shadowEvery === this.shPhase);
      for (let k = 0; k < nv; k++) {
        let x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
        B[3] = 1;
        if (bend) { bend(x, y, z, B, vc[k], k); x = B[0]; y = B[1]; z = B[2]; }
        x *= sc * mx; y *= sc; z *= sc;
        const x0 = x * cr - y * sr, y0 = x * sr + y * cr;
        const y1 = y0 * cp - z * sp, z1 = y0 * sp + z * cp;
        const px = tx + x0 * cy + z1 * sy, py = ty + y1, pz = tz - x0 * sy + z1 * cy;
        const ax = Nn[k * 3] * mx, ay = Nn[k * 3 + 1], az = Nn[k * 3 + 2];
        const bx = ax * cr - ay * sr, by = ax * sr + ay * cr;
        const ny1 = by * cp - az * sp, nz1 = by * sp + az * cp;
        let nx = bx * cy + nz1 * sy, ny = ny1, nz = -bx * sy + nz1 * cy;
        // generated meshes have open sheets and mixed winding: turn the normal to whichever side faces the eye
        if (nx * (c.px - px) + ny * (c.py - py) + nz * (c.pz - pz) < 0) { nx = -nx; ny = -ny; nz = -nz; }
        this._proj(px, py, pz);
        const q = k * STRIDE;
        V[q] = this.sx; V[q + 1] = this.sy; V[q + 2] = this.sz;
        // the light is worked out per cell, in _resolve; this slot carries one number of the part's own
        // (a wing: how far along the feathers a point is), which a bend may leave in out[3]
        V[q + 3] = B[3];
        V[q + 4] = nx; V[q + 5] = ny; V[q + 6] = nz;
        if (shadows) {
          const dy2 = py - 1.15;
          LB[k * 3] = (px * LXv[0] + dy2 * LXv[1] + pz * LXv[2]) * shs + SH2;
          LB[k * 3 + 1] = (px * LYv[0] + dy2 * LYv[1] + pz * LYv[2]) * shs + SH2;
          LB[k * 3 + 2] = -(px * Lv[0] + dy2 * Lv[1] + pz * Lv[2]);
        }
      }
      const I = m.i, buf = this.buf, C = m.c, oids = X.copy ? m.oidsB : m.oids;
      for (let t = 0, n = m.nt; t < n; t++) {
        const i0 = I[t * 3], i1 = I[t * 3 + 1], i2 = I[t * 3 + 2];
        buf.tri(V, i0, i1, i2, M.MESH, oids[C[t]] || oids[0]);
        if (shadows) this._shadowTri(LB, i0, i1, i2);
      }
      this.tris += m.nt;
    }

    /** Where a point of a part lands in the world under the same placing. Leaves it in this._tc. */
    _place(X, x, y, z) {
      const sc = X.s || 1, mx = X.mx || 1;
      const cy = Math.cos(X.yaw || 0), sy = Math.sin(X.yaw || 0), cp = Math.cos(X.pitch || 0), sp = Math.sin(X.pitch || 0);
      const cr = Math.cos(X.roll || 0), sr = Math.sin(X.roll || 0);
      x *= sc * mx; y *= sc; z *= sc;
      const x0 = x * cr - y * sr, y0 = x * sr + y * cr;
      const y1 = y0 * cp - z * sp, z1 = y0 * sp + z * cp;
      const o = this._tc;
      o[0] = (X.tx || 0) + x0 * cy + z1 * sy; o[1] = (X.ty || 0) + y1; o[2] = (X.tz || 0) - x0 * sy + z1 * cy;
      return o;
    }

    /** One mesh alone on the floor, to look at from all sides. */
    _drawStand() {
      const m = this.meshes[this.stand];
      if (!m) return;
      const w = Math.max(m.bbox[1][0] - m.bbox[0][0], m.bbox[1][2] - m.bbox[0][2]);
      const s = Math.min(1.9, 3.2 / Math.max(w, 0.01));
      this._drawMesh(m, { s, yaw: this.standYaw || 0, ty: 1.21 - s / 2 }, LM.mesh);
    }

    // ------------------------------------------------------------ the knight

    _drawBody() {
      const t = this.time, breath = 0.5 + 0.5 * Math.sin(t * 1.1);
      // fauld: the skirt of plates under the breastplate
      this._loftY(7, 20, M.ARMOR, OID.FAULD, LM.armor, (s, R) => {
        R.y = 1.05 - 0.26 * s; R.rx = lerp(0.155, 0.215, s); R.rz = lerp(0.12, 0.17, s); R.e = 0.9;
      });
      // breastplate
      this._loftY(14, 22, M.ARMOR, OID.TORSO, LM.armor, (s, R) => {
        R.y = 1.02 + 0.56 * s;
        if (s < 0.5) { R.rx = lerp(0.15, 0.215, s / 0.5); R.rz = lerp(0.115, 0.165, s / 0.5); }
        else if (s < 0.82) { const q = (s - 0.5) / 0.32; R.rx = lerp(0.215, 0.20, q); R.rz = lerp(0.165, 0.15, q); }
        else { const q = (s - 0.82) / 0.18; R.rx = lerp(0.20, 0.075, q); R.rz = lerp(0.15, 0.075, q); }
        R.rz *= 1 + 0.035 * breath * Math.sin(PI * clamp(s, 0, 1));
        R.cz = 0.03 * Math.sin(PI * clamp(s / 0.95, 0, 1));
        R.e = 0.88;
      });
    }

    _drawLegs() {
      let id = OID.LIMB;
      for (const sd of [-1, 1]) {
        const hx = sd * 0.09, kx = sd * 0.115, ax = sd * 0.13;
        this._tube(hx, 0.90, 0, kx, 0.50, 0.04, 0.095, 0.072, 7, 14, M.ARMOR, id++, LM.armor, 0.06);      // thigh
        this._ball(kx, 0.50, 0.07, 0.075, 0.08, 0.07, 7, 12, M.ARMOR, id++, LM.armor);                     // knee
        this._tube(kx, 0.50, 0.04, ax, 0.09, 0.0, 0.072, 0.05, 8, 14, M.ARMOR, id++, LM.armor, 0.16);      // greave
        this._ball(ax, 0.05, 0.07, 0.057, 0.05, 0.13, 7, 12, M.ARMOR, id++, LM.armor);                     // foot
      }
    }

    _drawArms() {
      let id = OID.LIMB + 10;
      const lift = 0.006 * Math.sin(this.time * 1.1);
      for (const sd of [-1, 1]) {
        const sx = sd * 0.265, sy = 1.45 + lift, ex = sd * 0.37, ey = 1.16, ez = 0.12;
        const hx = sd * 0.035, hy = sd > 0 ? 1.20 : 1.11, hz = 0.35;
        this._tube(sx, sy, 0, ex, ey, ez, 0.07, 0.06, 6, 12, M.ARMOR, id++, LM.armor, 0.05);                // upper arm
        this._tube(ex, ey, ez, hx + sd * 0.045, hy, hz - 0.02, 0.062, 0.05, 7, 12, M.ARMOR, id++, LM.armor, 0.1); // vambrace
        this._ball(ex, ey, ez, 0.072, 0.072, 0.072, 7, 12, M.ARMOR, id++, LM.armor);                        // elbow
        this._ball(hx, hy, hz, 0.062, 0.05, 0.06, 7, 12, M.ARMOR, id++, LM.armor);                          // gauntlet
        // pauldron: two plates, one over the other
        this._ball(sd * 0.285, 1.475 + lift, 0, 0.135, 0.12, 0.15, 8, 16, M.ARMOR, id++, LM.armor, -0.5, PI / 2);
        this._ball(sd * 0.33, 1.40 + lift, 0.005, 0.105, 0.095, 0.125, 7, 14, M.ARMOR, id++, LM.armor, -0.6, PI / 2);
      }
    }

    _headXf() {
      const t = this.time;
      const yaw = 0.24 * Math.sin(t * 0.17) + 0.09 * Math.sin(t * 0.43), pitch = 0.05 * Math.sin(t * 0.29) + 0.03;
      this.xf = { px: 0, py: 1.60, pz: 0, cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch) };
    }

    _drawHelm() {
      // gorget
      this._tube(0, 1.55, 0.005, 0, 1.63, 0.005, 0.088, 0.076, 4, 14, M.ARMOR, OID.LIMB + 28, LM.armor, 0);
      const hm = this.useMeshes && this.meshes.helmet;
      if (hm) {
        // the generated helmet turning on the neck; its plume is a piece of its own and blows in the wind
        const yaw = this.headYaw, pitch = this.headPitch;
        const onBody = !!this.meshes.body;
        const X = onBody ? { s: 0.54, yaw, pitch, tx: 0, ty: 1.455, tz: -0.01, sg: 1 } : { s: 0.60, yaw, pitch, tx: 0, ty: 1.525, tz: 0.045 * Math.cos(yaw), sg: 1 };
        const w = this.wind, g = this.gust;
        this._drawMesh(hm, X, LM.mesh, (x, y, z, o, piece) => {
          if (piece === 0) {
            // how far along the plume from where it is held: the tip moves most
            const u = Math.min(Math.hypot(z - 0.15, y - 0.70) / 0.85, 1.25), u2 = u * u;
            x += (0.050 * Math.sin(g * 1.0 + u * 5.0) + 0.022 * Math.sin(g * 2.3 + u * 11 + x * 30)) * u2 * (0.35 + w);
            z -= (0.085 * (w - 0.45) + 0.020 * Math.sin(g * 1.4 + u * 6)) * u2;
            y += 0.030 * Math.sin(g * 0.9 + u * 4) * u2 * w;
          }
          o[0] = x; o[1] = y; o[2] = z;
        });
        return;
      }
      this._headXf();
      this._loftY(18, 24, M.HELM, OID.HELM, LM.armor, (s, R) => {
        R.y = 1.60 + 0.37 * s;
        let r;
        if (s < 0.12) r = lerp(0.088, 0.126, s / 0.12);
        else if (s < 0.62) r = 0.126 + 0.010 * Math.sin(PI * (s - 0.12) / 0.5);
        else { const q = (s - 0.62) / 0.38; r = 0.126 * Math.sqrt(Math.max(0.002, 1 - q * q)); }
        R.rx = r * 0.94; R.rz = r * 1.08; R.cz = 0.012;
        // the visor comes to a point
        const d = (s - 0.40) / 0.17; R.beak = 0.42 * Math.exp(-d * d);
      });
      // plume: strands that rise from the crown and fall behind
      const t = this.time, T = TINT.trim, b = this.buf;
      for (let j = 0; j < 18; j++) {
        const side = (j / 17 - 0.5) * 2, ph = j * 1.7;
        let px = 0, py = 0, pz = 0, has = false;
        for (let i = 0; i <= 10; i++) {
          const u = i / 10;
          const x = side * (0.010 + 0.06 * u) + 0.03 * u * Math.sin(t * 1.6 + u * 4 + ph);
          const y = 1.962 + 0.19 * Math.sin(PI * Math.min(u * 1.5, 1)) * (1 - 0.25 * Math.abs(side)) - 0.42 * u * u;
          const z = 0.03 - 0.40 * u + 0.02 * u * Math.sin(t * 1.3 + ph);
          this._put(0, x, y, z);
          this._proj(this.P[0], this.P[1], this.P[2]);
          const k = (0.95 - 0.5 * u) * this._fog(this.sz) * (0.75 + 0.25 * hash01(j, 3));
          if (has) b.stroke(px, py, pz, this.sx, this.sy, this.sz, T[0] * k, T[1] * k, T[2] * k);
          px = this.sx; py = this.sy; pz = this.sz; has = true;
        }
      }
      this.xf = null;
    }

    /** The body, standing; it breathes. */
    _drawBodyMesh(m) {
      const br = 0.5 + 0.5 * Math.sin(this.time * 1.1);
      this._drawMesh(m, BODY_X, LM.mesh, (x, y, z, o) => {
        // the chest swells and the shoulders rise a little with every breath
        const up = smooth(0.55, 0.85, y);
        o[0] = x * (1 + 0.012 * br * up); o[1] = y + 0.004 * br * up; o[2] = z + 0.010 * br * up * (z > -0.07 ? 1 : -0.4);
      });
    }

    /** The sword, point on the ground under his hands. Remembers where the blade is on the grid for the code on it. */
    _drawSwordMesh(m) {
      const X = SWORD_X;
      const t = this.time, w = this.wind, f = this.fold;
      // the little wings of the guard: grown to nearly twice their size, beating slowly with the big ones;
      // when the sword flares they rise and open, starting from rest (`swell`), never with a snap
      const lift = 0.20 + 0.16 * Math.sin(t * 0.9 - 0.6) + 0.46 * this.swell - 0.25 * Math.max(f, 0);
      const cl = Math.cos(lift), sl = Math.sin(lift);
      this._drawMesh(m, X, LM.blade, (x, y, z, o, piece) => {
        if (piece === 0 || piece === 1) {
          const sd = x < 0 ? -1 : 1;
          let dx = (Math.abs(x) - 0.023) * 1.85, dy = (y - 0.650) * 1.60;
          const span = clamp(dx / 0.37, 0, 1);
          // the tip lags behind the root and shivers in the wind
          const a2 = 0.10 * Math.sin(t * 0.9 - 0.6 - 1.4 * span) * span + 0.03 * Math.sin(this.gust * 1.7 + span * 6) * span * w;
          const c2 = Math.cos(a2), s2 = Math.sin(a2);
          const ex = dx * cl - dy * sl, ey = dx * sl + dy * cl;
          x = sd * (0.023 + ex * c2 - ey * s2); y = 0.650 + ex * s2 + ey * c2;
          z += 0.05 * span * Math.sin(t * 0.9 - 1.5);
        } else if (piece === 4) {
          // the small ring at the guard: its work is done by the circles of light, so it shrinks into the guard
          x *= 0.35; z = 0.04 + (z - 0.04) * 0.35;
        }
        o[0] = x; o[1] = y; o[2] = z;
      });
      const a = this._place(X, 0, 0.60, 0.04); this._proj(a[0], a[1], a[2]);
      const B = this.blade; B.ax = this.sx; B.ay = this.sy;
      const kpx = this.cam.focal / this.sz * this.aspect;
      const e = this._place(X, 0, 0.03, 0.04); this._proj(e[0], e[1], e[2]);
      B.bx = this.sx; B.by = this.sy; B.hw = Math.max(0.6, 0.042 * X.s * kpx); B.on = true;
      const g = this._place(X, 0, 0.66, 0.04);
      this.swordAt = [g[0], g[1], g[2]];
    }

    /**
     * For the cloth: how far back the body reaches at every place, seen from behind. Cloth is kept behind
     * this surface, so the cape cannot blow through the legs. Built once from the body mesh as it stands.
     */
    _buildBack(m) {
      const NX = 44, NY = 60, x0 = -0.66, x1 = 0.66, y0 = 0, y1 = 1.80;
      const raw = new Float32Array(NX * NY).fill(Infinity);
      const P = m.p, I = m.i, put = (x, y, z) => {
        const o = this._place(BODY_X, x, y, z);
        const cx = Math.floor((o[0] - x0) / (x1 - x0) * NX), cy = Math.floor((o[1] - y0) / (y1 - y0) * NY);
        if (cx < 0 || cy < 0 || cx >= NX || cy >= NY) return;
        const q = cy * NX + cx;
        if (o[2] < raw[q]) raw[q] = o[2];
      };
      for (let t = 0; t < m.nt; t++) {
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        put(P[a], P[a + 1], P[a + 2]); put(P[b], P[b + 1], P[b + 2]); put(P[c], P[c + 1], P[c + 2]);
        put((P[a] + P[b] + P[c]) / 3, (P[a + 1] + P[b + 1] + P[c + 1]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3);
      }
      // take the furthest-back value from a few cells around: closes the gap between the legs and gives
      // the cloth room at the edges of the body
      const B = new Float32Array(NX * NY).fill(Infinity);
      for (let y = 0; y < NY; y++) {
        for (let x = 0; x < NX; x++) {
          let v = Infinity;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const xx = x + dx, yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= NX || yy >= NY) continue;
              const q = raw[yy * NX + xx];
              if (q < v) v = q;
            }
          }
          B[y * NX + x] = v;
        }
      }
      this.back = { B, NX, NY, x0, x1, y0, y1 };
    }

    /** How far back the body reaches at this place in the world; Infinity where there is no body. */
    _backAt(x, y) {
      const K = this.back;
      const fx = (x - K.x0) / (K.x1 - K.x0) * K.NX - 0.5, fy = (y - K.y0) / (K.y1 - K.y0) * K.NY - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      if (ix < 0 || iy < 0 || ix >= K.NX - 1 || iy >= K.NY - 1) return Infinity;
      const q = iy * K.NX + ix, B = K.B, a = B[q], b = B[q + 1], c = B[q + K.NX], d = B[q + K.NX + 1];
      // between a place with body and one without, the nearest body decides
      if (!(a < Infinity && b < Infinity && c < Infinity && d < Infinity)) return Math.min(a, b, c, d);
      const u = fx - ix, v = fy - iy;
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    }

    /** A wing: one mesh, mirrored for the other side, bent from its root to its tip. */
    _drawWingMesh(m, sd) {
      const t = this.time, f = this.fold, w = this.wind, g = this.gust, ph = sd > 0 ? 0 : 0.4;
      const C33 = 0.8348, S33 = 0.5505;         // the mesh came leaning 33 degrees: stand it up first
      if (!m.flat) {
        // once: every vertex laid out on the flat wing (u outwards from the root, v up, depth), and how far
        // along the feathers it is: 0 where they start at the shoulder, 1 at the longest tip
        const W = m.flat = new Float32Array(m.nv * 4), P = m.p;
        for (let k = 0; k < m.nv; k++) {
          const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2], dy = y - 0.5, dz = z + 0.03;
          W[k * 4] = x + 0.78; W[k * 4 + 1] = 0.5 + dy * C33 + dz * S33 - 0.62; W[k * 4 + 2] = -dy * S33 + dz * C33;
          W[k * 4 + 3] = Math.min(1, Math.hypot(x - WING_ROOT[0], y - WING_ROOT[1], z - WING_ROOT[2]) / 1.20);
        }
      }
      // The beat depends only on how far out along the span a point is: worked out for WN places along it
      // each frame and read from there for every vertex (five values each: the turn up and down as cos and
      // sin, the sweep to and fro as cos and sin, how far the long feathers trail).
      const WN = 96, T = this._wingT || (this._wingT = new Float32Array((WN + 1) * 5));
      for (let i = 0; i <= WN; i++) {
        const sp = i / WN, sp2 = sp * sp;
        // a slow full beat, up and down, the tip half a beat behind the root; a wave runs out along the span
        const th = (0.40 - 0.50 * f + 0.17 * Math.sin(t * 0.9 + ph - 1.6 * sp) + 0.05 * Math.sin(t * 2.1 + ph - 4 * sp) * sp + 0.04 * (w - 0.5)) * (0.40 + 0.60 * sp);
        // and to and fro: on the way down it sweeps forward and cups the air, on the way up it opens back
        const ps = (0.08 + 1.05 * Math.max(f, 0) - 0.25 * Math.min(f, 0)) * sp + 0.24 * Math.sin(t * 0.9 + ph - 0.8 - 1.2 * sp) * sp2;
        T[i * 5] = Math.cos(th); T[i * 5 + 1] = Math.sin(th); T[i * 5 + 2] = Math.cos(ps); T[i * 5 + 3] = Math.sin(ps);
        T[i * 5 + 4] = 0.10 * Math.sin(t * 0.9 + ph - 2.2 - 2.0 * sp) * sp;
      }
      const shiver = 0.4 + w;
      // a point of the flat wing to where the beating wing has it
      const beat = (u, v, zz, o) => {
        const sp = clamp(u / 1.56, 0, 1), fi = sp * WN;
        let i = fi | 0; if (i >= WN) i = WN - 1;
        const fr = fi - i, a = i * 5;
        const ct = T[a] + (T[a + 5] - T[a]) * fr, st = T[a + 1] + (T[a + 6] - T[a + 1]) * fr;
        const cps = T[a + 2] + (T[a + 7] - T[a + 2]) * fr, sps = T[a + 3] + (T[a + 8] - T[a + 3]) * fr;
        const u1 = u * ct - v * st, v1 = u * st + v * ct;
        // the long feathers trail behind the bone and shiver in the wind
        zz += (T[a + 4] + (T[a + 9] - T[a + 4]) * fr) * clamp(0.5 - v, 0, 1)
            + (0.022 * Math.sin(g * 1.3 + u * 8 + v * 6) + 0.012 * Math.sin(g * 2.9 + u * 17)) * sp * shiver;
        o[0] = u1 * cps - zz * sps; o[1] = v1; o[2] = u1 * sps + zz * cps;
      };
      const X = { s: 1.3, mx: sd, tx: sd * 0.10, ty: 1.40, tz: -0.20, copy: sd < 0, sg: sd > 0 ? 0 : 1 };
      const W = m.flat;
      this._drawMesh(m, X, LM.soft, (x, y, z, o, piece, k) => {
        const q = k * 4;
        beat(W[q], W[q + 1], W[q + 2], o);
        o[3] = W[q + 3];
      });
      // every feather runs away from one place near the shoulder: keep where that is on the grid
      const o = this._bend;
      { const dy = WING_ROOT[1] - 0.5, dz = WING_ROOT[2] + 0.03; beat(WING_ROOT[0] + 0.78, 0.5 + dy * C33 + dz * S33 - 0.62, -dy * S33 + dz * C33, o); }
      const q = this._place(X, o[0], o[1], o[2]); this._proj(q[0], q[1], q[2]);
      for (const oid of (sd < 0 ? m.oidsB : m.oids)) { this.fdir[oid * 2] = this.sx; this.fdir[oid * 2 + 1] = this.sy; this.fan[oid] = 1; }
    }

    /** The cape: pinned at the shoulders, thrown back and to one side by the wind, the hem snapping. It cannot pass through him. */
    _drawCapeMesh(m) {
      const w = this.wind, g = this.gust, S = 1.32, TY = 0.20, TZ = -0.02;
      if (!this.back && this.meshes.body) this._buildBack(this.meshes.body);
      const back = this.back;
      this._drawMesh(m, { s: S, yaw: PI, tx: 0, ty: TY, tz: TZ, sg: 1 }, LM.soft, (x, y, z, o) => {
        const h = 1 - y, h2 = h * h;               // 0 at the shoulders, 1 at the hem
        // the part's own +z points behind him
        z += (0.06 + 0.34 * w) * Math.pow(h, 1.4) + 0.055 * h * Math.sin(g * 1.1 + x * 7 + y * 5) + 0.030 * h2 * Math.sin(g * 2.3 - x * 13 + y * 3);
        x += 0.16 * h2 * (w - 0.35) + 0.035 * h * Math.sin(g * 0.8 + y * 6);
        y += 0.07 * h2 * w + 0.015 * h2 * Math.sin(g * 1.9 + x * 9);
        if (back) {
          // where this point of the cloth is in the world, and how far back the body is there: stay behind it
          const lim = this._backAt(-x * S, TY + y * S);
          if (lim < Infinity) {
            const zmin = (TZ - lim + 0.045) / S;
            if (z < zmin) z = zmin;
          }
        }
        o[0] = x; o[1] = y; o[2] = z;
      });
    }

    _drawSword() {
      const zs = 0.36;
      // blade: a flat diamond, guard at s = 0, point at s = 1. par: across -1..1, s
      const NS = 16, NT = 5, AC = [-1, -0.3, 0, 0.3, 1], ZO = [0, 0.012, 0.009, 0.012, 0];
      for (let i = 0; i < NS; i++) {
        const s = i / (NS - 1), y = lerp(1.0, 0.03, s);
        const hw = s < 0.82 ? lerp(0.056, 0.044, s / 0.82) : lerp(0.044, 0.003, (s - 0.82) / 0.18);
        for (let j = 0; j < NT; j++) {
          const k = i * NT + j;
          this._put(k, AC[j] * hw, y, zs + ZO[j]); this._par(k, AC[j], s, 0);
        }
      }
      this._shade(NS, NT, false, M.BLADE, OID.BLADE, LM.blade);
      // guard: a bar that droops and swells towards its ends
      const GS = 13, GT = 10;
      for (let i = 0; i < GS; i++) {
        const q = i / (GS - 1) * 2 - 1, x = q * 0.25, a = Math.abs(q);
        const cy = 1.01 - 0.07 * a * a, r = 0.026 * (1 + 0.9 * a * a * a);
        for (let j = 0; j < GT; j++) {
          const th = j / GT * TAU, k = i * GT + j;
          this._put(k, x, cy + r * Math.cos(th), zs + r * Math.sin(th)); this._par(k, Math.cos(th), Math.sin(th), i / (GS - 1));
        }
      }
      this._shade(GS, GT, true, M.TRIM, OID.GUARD, LM.trim);
      this._tube(0, 1.02, zs, 0, 1.26, zs, 0.024, 0.021, 5, 8, M.TRIM, OID.GRIP, LM.trim, 0);
      this._ball(0, 1.29, zs, 0.046, 0.046, 0.046, 6, 10, M.TRIM, OID.POMMEL, LM.trim);
    }

    _drawCape() {
      const t = this.time, NS = 11, NT = 11;
      for (let i = 0; i < NS; i++) {
        const v = i / (NS - 1), w = lerp(0.40, 0.82, Math.pow(v, 0.8));
        for (let j = 0; j < NT; j++) {
          const u = j / (NT - 1), k = i * NT + j;
          const wave = Math.sin(u * 9 + t * 1.4 + v * 3) * 0.055 * v + Math.sin(u * 4 - t * 0.9) * 0.03 * v;
          const y = lerp(1.50, 0.24 + 0.05 * Math.sin(u * 11 + 1), v);
          this._put(k, (u - 0.5) * w, y, -0.17 - 0.25 * v + wave);
          this._par(k, u, v, 0);
        }
      }
      this._shade(NS, NT, false, M.CLOTH, OID.CAPE, LM.cloth);
    }

    /** A wing: two bones and the feathers that fan out from them. */
    _drawWing(sd) {
      const t = this.time, f = this.fold;
      const ph = sd > 0 ? 0 : 0.35;
      const a1 = (55 - 30 * f) * DEG + 0.02 * Math.sin(t * 0.8 + ph);
      const a2 = (12 - 62 * f) * DEG + 0.03 * Math.sin(t * 0.8 - 0.6 + ph);
      const psi = 0.16 + 0.55 * Math.max(f, 0) + 0.06 * Math.sin(t * 0.8 - 0.9 + ph);
      const cps = Math.cos(psi), sps = Math.sin(psi);
      const l1 = 0.85, l2 = 0.80;
      const ox = sd * 0.09, oy = 1.47, oz = -0.15;
      const wu = l1 * Math.cos(a1), wv = l1 * Math.sin(a1);
      const tu = wu + l2 * Math.cos(a2), tv = wv + l2 * Math.sin(a2);
      // wing plane to world: u outwards, v up, w towards the eye
      const X = (u, w) => ox + sd * (u * cps + w * sps);
      const Z = (u, w) => oz - u * sps + w * cps;

      // the leading edge
      const id0 = OID.BONE + (sd > 0 ? 0 : 1);
      this._tube(X(0, 0.17), oy, Z(0, 0.17), X(wu, 0.17), oy + wv, Z(wu, 0.17), 0.055, 0.045, 6, 8, M.TRIM, id0, LM.feather, 0);
      this._tube(X(wu, 0.17), oy + wv, Z(wu, 0.17), X(tu, 0.17), oy + tv, Z(tu, 0.17), 0.045, 0.018, 7, 8, M.TRIM, id0, LM.feather, 0);

      const NV = 8;
      let oid = OID.FEATHER + (sd > 0 ? 0 : 200);
      for (const fe of this.feathers) {
        const g = fe.g;
        let ru, rv, ang;
        if (g <= 1) { ru = wu * g; rv = wv * g; ang = lerp(-100, -82, g); }
        else { const q = g - 1; ru = lerp(wu, tu, q); rv = lerp(wv, tv, q); ang = lerp(-80, -6, Math.pow(q, 0.85)); }
        // folded, every feather turns to lie along the others
        ang = lerp(ang, -96, 0.62 * clamp(f, 0, 1)) * DEG + fe.da + 0.025 * Math.sin(t * 1.1 + fe.ph);
        const du = Math.cos(ang), dv = Math.sin(ang), pu = -dv, pv = du, L = fe.L, W = fe.W;
        for (let i = 0; i < NV; i++) {
          const v = i / (NV - 1);
          const sway = 0.03 * L * v * v * Math.sin(t * 1.3 + fe.ph);
          const cu = ru + du * L * v + pu * sway, cv = rv + dv * L * v + pv * sway - 0.05 * L * v * v;
          const shape = v < 0.5 ? Math.max(Math.pow(4 * v * (1 - v), 0.45), 0.55) : Math.pow(4 * v * (1 - v), 0.45);
          const hw = W * 0.5 * Math.max(shape, 0.04);
          for (let j = 0; j < 3; j++) {
            const a = j - 1, k = i * 3 + j, w = fe.layer + (j === 1 ? 0.014 : 0);
            const u2 = cu + pu * hw * a, v2 = cv + pv * hw * a;
            this._put(k, X(u2, w), oy + v2, Z(u2, w)); this._par(k, a, v, 0);
          }
        }
        // which way the feather runs on the grid, for the strokes it is drawn with
        const P = this.P, m0 = 1 * 3, m1 = ((NV - 1) * 3 + 1) * 3;
        this._proj(P[m0], P[m0 + 1], P[m0 + 2]);
        const x0 = this.sx, y0 = this.sy;
        this._proj(P[m1], P[m1 + 1], P[m1 + 2]);
        this.fdir[oid * 2] = this.sx - x0; this.fdir[oid * 2 + 1] = this.sy - y0;
        this._shade(NV, 3, false, M.FEATHER, oid, LM.feather);
        oid++;
      }
    }

    /**
     * The air: digital rain behind everything, lit by a shaft of light from above. Columns of characters fall
     * down the screen, each with a bright head and a fading tail; inside the shaft they are bright, outside
     * it they are barely there. It is the only light source that is drawn: there are no lanes or beams.
     */
    _drawRain() {
      const b = this.buf, t = this.time, cols = this.cols, rows = this.rows, far = this.cam.dist + 40;
      const d = this.density;
      for (let c = 0; c < cols; c++) {
        const h = hash01(c, 77);
        if (h > 0.62) continue;                                     // not every column rains
        for (let q = 0; q < 2; q++) {
          const hq = hash01(c, 131 + q * 17);
          const speed = (5 + 11 * hq) * d, len = Math.round((7 + 16 * hash01(c, 211 + q)) * d);
          const period = rows + len + (10 + 60 * hash01(c, 311 + q)) * d;
          const head = fract((t * speed + hq * 997) / period) * period;
          const r0 = Math.max(0, Math.ceil(head - len)), r1 = Math.min(rows - 1, Math.floor(head));
          for (let r = r0; r <= r1; r++) {
            const tail = 1 - (head - r) / len;
            // no shaft of light from above (he had it removed): the rain is lit evenly, dim, some columns a
            // little brighter than others
            const fade = 1 - smooth(0.60, 0.95, r / rows);
            let v = (0.13 + 0.30 * hash01(c, 53)) * Math.pow(tail, 1.5) * fade;
            if (r === Math.floor(head)) v = v * 2.0 + 0.10 * fade;
            if (v < 0.04) continue;
            const g = RAIN[(hash01(c * 31 + r, Math.floor(t * 2.5 + hash01(c, r) * 5)) * RAIN.length) | 0];
            v = Math.min(v, 0.95);
            b.plot(c, r, far, g, v, v, v);
          }
        }
      }
    }

    /**
     * The floor: a round plane of light under him, not a ball. Still, no waves: a pool of light that fades
     * outwards, a slow sheen turning round it, his shadow lying across it, and a bright line for its edge.
     */
    _drawFloor() {
      const b = this.buf, c = this.cam, t = this.time, cols = this.cols, rows = this.rows, R = 2.05;
      const sg = this.surge;
      for (let r = 0; r < rows; r++) {
        const yc = (c.cy - (r + 0.5)) / c.focal;
        for (let cc = 0; cc < cols; cc++) {
          const xc = (cc + 0.5 - c.cx) / (c.focal * this.aspect);
          // the ray through this cell, and where it meets the ground
          const dy = c.fy + c.ry * xc + c.uy * yc;
          if (dy > -1e-4) continue;
          const z = -c.py / dy;
          const gx = c.px + (c.fx + c.rx * xc + c.ux * yc) * z, gz = c.pz + (c.fz + c.rz * xc + c.uz * yc) * z;
          const rad = Math.hypot(gx, gz);
          if (rad > R) continue;
          const i = r * cols + cc;
          if (z >= b.depth[i]) continue;
          const p = rad / R, ang = Math.atan2(gz, gx), rs = Math.hypot(gx, gz - SWORD_X.tz);   // rs: distance from the sword's point, for its flare
          // a pool of light under his feet, fading out
          let v = 0.13 + 0.42 * Math.pow(1 - p, 1.5);
          // a slow sheen that goes round the plane
          v += 0.30 * Math.pow(Math.max(0, Math.cos(ang - t * 0.22)), 8) * (0.3 + 0.7 * p);
          // when the sword flares the pool brightens round its point and fades again: no wave runs out
          v += 0.9 * sg * Math.exp(-rs * rs * 1.4);
          v *= (0.22 + 0.78 * this._lit(gx, 0, gz, 1)) * this._fog(z);
          v *= smooth(1.0, 0.94, p) * 0.999 + 0.001;
          if (v < 0.06) continue;
          const g = FLOOR[Math.min(FLOOR.length - 1, (Math.pow(Math.min(v, 0.999), 0.8) * FLOOR.length) | 0)];
          v = Math.min(v, 1.1);
          b.depth[i] = z; b.mat[i] = M.DIRECT; b.oid[i] = 0; b.glyph[i] = g;
          b.color[i * 3] = v; b.color[i * 3 + 1] = v; b.color[i * 3 + 2] = v;
        }
      }
      // the edge: one bright line all the way round
      const S = 120;
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= S; i++) {
        const a = i / S * TAU, x = R * Math.cos(a), z = R * Math.sin(a);
        this._proj(x, 0.005, z);
        const k = (0.70 + 0.35 * Math.pow(Math.max(0, Math.cos(a - t * 0.22)), 4)) * this._fog(this.sz) * (0.45 + 0.55 * this._lit(x, 0, z, 1));
        if (i > 0) b.stroke(px, py, pz, this.sx, this.sy, this.sz - 0.01, k, k, k);
        px = this.sx; py = this.sy; pz = this.sz - 0.01;
      }
    }

    /**
     * A flat ring of light lying in the plane of the two unit directions A and B, round the point c.
     * bright(angle) gives its light round the ring. Thin things need both a band and a line: the band grows
     * with the picture when the eye comes closer, the line keeps the ring whole from far away, where the
     * band is thinner than a cell.
     */
    _ring(cx, cy, cz, A, B, r0, r1, S, bright, oid) {
      const b = this.buf, V = this.VB;
      for (let i = 0; i <= S; i++) {
        const a = i / S * TAU, ca = Math.cos(a), sa = Math.sin(a), sh = bright(a);
        for (let j = 0; j < 2; j++) {
          const rad = j ? r1 : r0, q = (i * 2 + j) * STRIDE;
          this._proj(cx + (A[0] * ca + B[0] * sa) * rad, cy + (A[1] * ca + B[1] * sa) * rad, cz + (A[2] * ca + B[2] * sa) * rad);
          V[q] = this.sx; V[q + 1] = this.sy; V[q + 2] = this.sz; V[q + 3] = sh; V[q + 4] = 0; V[q + 5] = 0; V[q + 6] = 0;
        }
      }
      for (let i = 0; i < S; i++) {
        const q = i * 2;
        b.tri(V, q, q + 1, q + 2, M.HALO, oid);
        b.tri(V, q + 2, q + 1, q + 3, M.HALO, oid);
      }
      let px = 0, py = 0, pz = 0;
      const rm = (r0 + r1) / 2;
      for (let i = 0; i <= S; i++) {
        const a = i / S * TAU, ca = Math.cos(a) * rm, sa = Math.sin(a) * rm;
        this._proj(cx + A[0] * ca + B[0] * sa, cy + A[1] * ca + B[1] * sa, cz + A[2] * ca + B[2] * sa);
        const k = Math.min(1.25, 0.55 + 0.6 * bright(a));
        if (i > 0 && k > 0.2) b.stroke(px, py, pz + 0.004, this.sx, this.sy, this.sz + 0.004, k, k, k);
        px = this.sx; py = this.sy; pz = this.sz;
      }
    }

    /** A halo over his head: a bright ring, tipped a little towards the eye so it always reads as a ring. */
    _drawHalo() {
      const c = this.cam, t = this.time, tip = 0.42, sg = this.surge;
      let fx = c.fx, fz = c.fz; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      this._ring(0, 2.17 + 0.012 * Math.sin(t * 0.9), -0.02, [c.rx, c.ry, c.rz], [fx * Math.cos(tip), Math.sin(tip), fz * Math.cos(tip)],
        0.200, 0.245, 72, (a) => 0.80 + 0.25 * Math.sin(a * 2 - t * 1.4) + 0.5 * sg, OID.HALO);
    }

    /**
     * The sword stands on a circle of its own: two rings of light upright behind its guard, facing forward,
     * marked round like a dial and turning against each other. They blaze when the sword flares.
     */
    _drawSwordCircle() {
      const t = this.time, sg = this.surge, S = this.swordAt;
      if (!S) return;
      const wob = 0.10 * Math.sin(t * 0.5);
      const A = [Math.cos(wob), 0, -Math.sin(wob)], B = [0, 1, 0];
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.3);
      // outer ring: twelve bright marks going round
      this._ring(S[0], S[1], S[2] - 0.035, A, B, 0.315, 0.345, 96,
        (a) => (0.20 + 0.50 * smooth(0.2, 0.75, Math.sin(a * 12 + t * 0.55)) + 0.10 * pulse) * (1 + 1.3 * sg), OID.HALO + 1);
      // inner ring: thinner, three long arcs going the other way
      this._ring(S[0], S[1], S[2] - 0.035, A, B, 0.235, 0.250, 72,
        (a) => (0.10 + 0.55 * smooth(-0.1, 0.5, Math.sin(a * 3 - t * 0.9))) * (1 + 1.3 * sg), OID.HALO + 2);
    }

    _drawParticles() {
      const b = this.buf, t = this.time, C = TINT.mote, Fc = TINT.feather;
      for (const m of this.motes) {
        this._proj(m.x, m.y, m.z);
        const tw = 0.5 + 0.5 * Math.sin(t * 1.7 + m.ph * 3);
        const k = (0.14 + 0.5 * tw * tw) * this._fog(this.sz) * smooth(0, 0.3, m.y) * (1 - smooth(2.3, 2.7, m.y));
        b.plot(this.sx, this.sy, this.sz, tw > 0.8 ? 42 : tw > 0.4 ? 39 : 46, C[0] * k, C[1] * k, C[2] * k);
      }
      const TUMBLE = [126, 47, 124, 92];
      for (const fe of this.fallen) {
        this._proj(fe.x, fe.y, fe.z);
        const k = 0.7 * this._fog(this.sz) * smooth(0, 0.25, fe.y);
        b.plot(this.sx, this.sy, this.sz, TUMBLE[Math.floor(t * 1.5 + fe.ph) & 3], Fc[0] * k, Fc[1] * k, Fc[2] * k);
      }
    }

    // ------------------------------------------------------------ frame

    render() {
      this._setCam();
      this._setLight();
      this.buf.clear();
      this.tris = 0;
      if (this.stand) {
        this._drawStand();
        this._shadowDone();
      } else {
        const G = this.useMeshes ? this.meshes : {};
        this.blade.on = false;
        if (this.showRain) this._drawRain();
        if (G.cape) this._drawCapeMesh(G.cape); else this._drawCape();
        if (G.body) this._drawBodyMesh(G.body); else { this._drawLegs(); this._drawBody(); this._drawArms(); }
        if (G.sword) this._drawSwordMesh(G.sword); else this._drawSword();
        this._drawHelm();
        if (G.wing && !this.handWings) { this._drawWingMesh(G.wing, 1); this._drawWingMesh(G.wing, -1); } else { this._drawWing(1); this._drawWing(-1); }
        this._shadowDone();
        this._drawFloor();             // after the parts: their shadow falls on it
        this._drawHalo();
        if (G.sword) this._drawSwordCircle();
        this._drawParticles();
      }
      this._resolve();
      if (this.showHUD) this._hud();
      this._pack();
    }

    /**
     * The gap: wherever something of another layer stands in front of a cell, close by, the cell is left empty.
     * That draws a dark line round the figure against the wings, round the sword against the legs, round
     * everything against the rain and the floor: the way a hand keeps shapes apart in ink.
     */
    _findGaps() {
      const b = this.buf, cols = this.cols, rows = this.rows, gap = this.gap, L = this.layer, D = b.depth, MT = b.mat, O = b.oid;
      gap.fill(0);
      const layerOf = (i) => { const m = MT[i]; return m === M.MESH ? L[O[i]] : m === M.DIRECT ? 4 : m === M.HALO ? 6 : 1; };
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (MT[i] === M.EMPTY) continue;
          const me = layerOf(i), z = D[i];
          for (let q = 0; q < 6; q++) {
            const cc = c + GAPX[q], rr = r + GAPY[q];
            if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue;
            const j = rr * cols + cc, mj = MT[j];
            // only solid things cut a gap: not the rain, the floor or the rings of light
            if (mj !== M.MESH || D[j] > z - 0.06) continue;
            if (L[O[j]] !== me) { gap[i] = 1; break; }
          }
        }
      }
    }

    /** Turn every shaded cell into a character and a colour. */
    _resolve() {
      const b = this.buf, cols = this.cols, rows = this.rows, t = this.time;
      const glint = fract(t * 0.09) * 1.7 - 0.35;
      const gaps = this.showGap ? (this._findGaps(), this.gap) : null;
      let n = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c, m = b.mat[i];
          if (m === M.EMPTY) continue;
          if (gaps && gaps[i]) { b.glyph[i] = 0; b.color[i * 3] = 0; b.color[i * 3 + 1] = 0; b.color[i * 3 + 2] = 0; continue; }
          n++;
          if (m === M.DIRECT) continue;
          let l = Math.min(b.lum[i], 1.4);
          const p0 = b.par[i * 3], p1 = b.par[i * 3 + 1], p2 = b.par[i * 3 + 2], id = b.oid[i];
          const e = b.rim(c, r, m === M.FEATHER ? 0.0015 : 0.02);
          let g = 46, k = 1, T = TINT.armor;
          const pick = (ramp, gamma) => ramp[Math.min(ramp.length - 1, Math.floor(Math.pow(clamp(l, 0, 0.999), gamma) * ramp.length))];
          if (m === M.HALO) {
            // the halo: light itself, with a line round its edge
            g = e ? rimGlyph(b.gx, b.gy, true) : l > 0.95 ? 35 : l > 0.75 ? 61 : 45;
            const v = Math.min(1.25, (e ? 1.05 : 0.9) * (0.55 + 0.6 * l));
            b.glyph[i] = g; b.color[i * 3] = v; b.color[i * 3 + 1] = v; b.color[i * 3 + 2] = v;
            continue;
          }
          if (m === M.MESH) {
            const st = this.style[id] || ST.STEEL, cm = this.cam, lm = SLM[st], C = this._col;
            // where in the world this cell is, and how it stands to the eye and to the light
            const z = b.depth[i], xc = (c + 0.5 - cm.cx) * z / (cm.focal * this.aspect), yc = (cm.cy - (r + 0.5)) * z / cm.focal;
            const wx = cm.px + cm.rx * xc + cm.ux * yc + cm.fx * z, wy = cm.py + cm.ry * xc + cm.uy * yc + cm.fy * z, wz = cm.pz + cm.rz * xc + cm.uz * yc + cm.fz * z;
            const nl0 = Math.hypot(p0, p1, p2) || 1, nx = p0 / nl0, ny = p1 / nl0, nz = p2 / nl0;
            let vx = cm.px - wx, vy = cm.py - wy, vz = cm.pz - wz; const vl = Math.hypot(vx, vy, vz) || 1; vx /= vl; vy /= vl; vz /= vl;
            const nv = Math.max(0, nx * vx + ny * vy + nz * vz), Lk = this.L;
            const nl = Math.max(0, nx * Lk[0] + ny * Lk[1] + nz * Lk[2]);
            const lit = nl > 0 ? this._lit(wx, wy, wz, nl) : 0, ao = this._ao(c, r, z);
            const hx = Lk[0] + vx, hy = Lk[1] + vy, hz = Lk[2] + vz, hl = Math.hypot(hx, hy, hz) || 1;
            const nh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl);
            const back = Math.max(0, nx * BACK[0] + ny * BACK[1] + nz * BACK[2]), fill = Math.max(0, nx * FILL[0] + ny * FILL[1] + nz * FILL[2]);
            const fres = Math.pow(1 - nv, 3);
            const spec = lm.ks > 0 ? lm.ks * Math.pow(nh, lm.sh) * lit : 0;
            l = (lm.amb + 0.14 * fill) * ao + lm.kb * back * (0.4 + 0.6 * ao) + lit * lm.kd * nl + spec + lm.kf * fres * (0.30 + 0.70 * lit) * ao;
            l *= (0.80 + 0.20 * smooth(0, 1.3, wy)) * this._fog(z) * (1 + (st === ST.FEATHER ? 0.95 : st === ST.VELVET ? 0.6 : 0.3) * this._cav);
            // a wing in its new looks takes inner lines from depth steps alone (one feather lying over the next).
            // Its normals cannot be trusted: the sheet has mixed winding, the normal between two vertices that
            // face opposite ways comes out short, and the fold test then marked whole patches as lines:
            // those were the dark blotches lying across the feathers.
            const wingNew = st === ST.FEATHER && this.fan[id] && this.wingLook > 0;
            const crease = !e && this.showCreases && b.crease(c, r, wingNew ? 0.022 : 0.035, wingNew ? -2 : 0.72);
            k = 1;
            if (st === ST.VELVET) {
              // velvet: black-red in the folds, deep red in the light, and a bright edge where the pile turns away from the eye
              tone(TONE.velvet, l, C);
              mix3(C, SHEEN_CLOTH, clamp(0.80 * Math.pow(1 - nv, 2.0) * (0.25 + 0.75 * lit) * ao, 0, 0.8), C);
              if (e) { g = rimGlyph(b.gx, b.gy, false); k = 1.15; }
              else if (crease) { g = rimGlyph(b.gx, b.gy, false); k = 0.85; }
              else g = pick(RAMP_VELVET, 0.8);
            } else if (st === ST.GOLD) {
              tone(TONE.gold, l, C);
              if (e) { g = rimGlyph(b.gx, b.gy, true); k = 1.1; }
              else if (crease) { g = rimGlyph(b.gx, b.gy, false); k = 0.9; }
              else g = pick(RAMP.trim, 0.85);
            } else if (st === ST.FEATHER) {
              // white in the light, running down through the greys in the shade
              const look = this.fan[id] ? this.wingLook : 0;
              // code: 1 a character of code, 2 its bright head. bare: the cell is left empty. mark: a glyph chosen here
              let code = 0, bare = false, mark = 0, lineK = look > 0 ? 0.42 : 0.50, lines = true, edge = e;
              if (look > 0) {
                // a wing lit by its feathers, not by its facets: the mesh's long thin triangles and the shadows
                // cast on them made blotches lying ACROSS the feathers. Everything here runs ALONG them.
                const al = clamp(b.lum[i], 0, 1), fog = this._fog(z);
                // which way from the shoulder this cell lies: cells on one feather share it, so anything
                // that depends on it alone makes streaks running out along the feathers
                const rdx = c + 0.5 - this.fdir[id * 2], rdy = (r + 0.5 - this.fdir[id * 2 + 1]) * 2;
                const ang = Math.atan2(rdy, rdx);
                if (look === 3) {
                  // lanes of code: each a narrow strip running out from the shoulder with its own pace
                  const lane = Math.floor(ang * 30), h1 = hash01(lane, 17);
                  const ph = fract(al * 2.4 - t * (0.28 + 0.30 * h1) + h1 * 9);
                  l = (0.14 + 0.92 * Math.pow(ph, 2.2)) * (0.55 + 0.45 * al) * fog;
                  code = ph > 0.93 ? 2 : 1;
                } else if (look === 4) {
                  // ink: the wing is drawn, not filled. Its outline and the edge of every feather are bright
                  // lines; between them only a few faint strokes lying along the feathers, drifting outwards
                  l = (0.52 + 0.48 * al) * fog; lineK = 0.92;
                  const lane = Math.floor(ang * 38);
                  if (fract(ang * 38) < 0.30 && hash01(lane, Math.floor(al * 22 - t * 0.5 + hash01(lane, 3) * 9)) < 0.42 && al > 0.10) {
                    mark = strokeGlyph(rdx, rdy); l *= 0.40;
                  } else bare = true;
                } else if (look === 5) {
                  // dust: whole at the shoulder, thinning towards the tips into sparks that drift out along
                  // the feathers and go out
                  const lane = Math.floor(ang * 64), h1 = hash01(lane, 5);
                  const h = hash01(lane, Math.floor(al * 44 - t * (0.9 + 1.4 * h1)));
                  const gone = smooth(0.34, 1.0, al), keep = 1 - 0.94 * gone;
                  if (h > keep) bare = true;
                  else {
                    l = (0.30 + 0.50 * Math.pow(al, 0.85)) * (0.90 + 0.20 * vnoise(ang * 24, 9.7)) * fog;
                    if (gone > 0.25) {
                      // what is left out here is a spark: small and bright
                      const hh = h / keep;
                      mark = hh < 0.25 ? 42 : hh < 0.55 ? 43 : hh < 0.8 ? 58 : 46;       // * + : .
                      l = Math.min(1.2, l + 0.55 * gone * (1 - hh));
                    }
                  }
                  if (gone > 0.45) { edge = false; lines = false; }      // the outline goes with the rest
                } else if (look === 6) {
                  // blades: the wing as a fan of separate rays from the shoulder, each its own length, dark between
                  // them, a pulse of light running out along each
                  const q = ang * 7.5, lane = Math.floor(q), h1 = hash01(lane, 41);
                  const across = 1 - Math.abs(2 * fract(q) - 1);                  // 1 down the middle of a blade, 0 at its edge
                  const open = smooth(0.22, 0.50, al);                              // near the shoulder they are one
                  const len = 0.62 + 0.38 * h1;
                  lines = false;
                  if (across < 0.30 * open || al > len + 0.03) { bare = true; edge = false; }
                  else {
                    const pulse = Math.pow(0.5 + 0.5 * Math.cos((al * 1.3 - t * 0.38 - h1 * 7) * 2 * PI), 6);
                    l = ((0.30 + 0.50 * Math.pow(across, 0.8)) * (0.55 + 0.45 * al) + (0.40 + 0.4 * this.swell) * pulse * across) * fog;
                    if ((across < 0.42 * open && open > 0.5) || al > len - 0.012) { mark = strokeGlyph(rdx, rdy); l = Math.max(l, 0.80 * fog); }
                  }
                } else {
                  // dark at the shoulder, white at the tips, and a faint grain along the feathers
                  l = (0.30 + 0.56 * Math.pow(al, 0.85)) * (0.90 + 0.20 * vnoise(ang * 24, 9.7)) * fog;
                  if (look === 2 || look === 8) {
                    // light running out along the feathers, each a little ahead of or behind its neighbours,
                    // so it comes as streaks, never as a ring; a flap or a flare of the sword sends more of it
                    const hot = Math.max(0, this.fold) + this.swell;
                    const ph = al * 1.15 - t * 0.30 + 2.6 * vnoise(ang * 11, 3.1);
                    l += (0.24 + 0.30 * hot) * Math.pow(0.5 + 0.5 * Math.cos(ph * 2 * PI), 4) * (0.30 + 0.70 * al) * fog;
                  }
                  if (look === 8) {
                    // and a little dust: the wing stays whole, only the last of each feather thins out into
                    // sparks that drift off along it
                    const lane = Math.floor(ang * 64), h1 = hash01(lane, 5);
                    const h = hash01(lane, Math.floor(al * 44 - t * (0.9 + 1.4 * h1)));
                    const gone = smooth(DUST_FROM, 1.0, al), keep = 1 - 0.88 * gone;
                    if (h > keep) bare = true;
                    else if (gone > 0.45) {
                      const hh = h / keep;
                      mark = hh < 0.25 ? 42 : hh < 0.55 ? 43 : hh < 0.8 ? 58 : 46;       // * + : .
                      l = Math.min(1.2, l + 0.45 * gone * (1 - hh));
                    }
                    if (gone > 0.50) { edge = false; lines = false; }
                  }
                }
              }
              tone(TONE.feather, this.fan[id] ? l * this.wingDim : l, C);
              if (this.fan[id]) {
                // a wing: solid shading like the armour, and a dark line where one feather lies over the next
                if (edge) { g = rimGlyph(b.gx, b.gy, true); k = 1.05; }
                else if (crease && lines) { g = rimGlyph(b.gx, b.gy, false); k = lineK; }
                else if (bare) { b.glyph[i] = 0; b.color[i * 3] = 0; b.color[i * 3 + 1] = 0; b.color[i * 3 + 2] = 0; n--; continue; }
                else if (mark) g = mark;
                else if (code) {
                  g = CODE[(hash01(c * 7 + Math.floor(t * 2.2 + hash01(c, r) * 9), r) * CODE.length) | 0];
                  if (code === 2) { C[0] = C[1] = C[2] = 1; k = 1.15; }
                }
                else g = pick(RAMP.armor, 0.85);
              } else if (e) { g = rimGlyph(b.gx, b.gy, true); k = 1.1; }
              else if (crease) { g = rimGlyph(b.gx, b.gy, false); k = 1.0; }
              else g = pick(RAMP.armor, 0.85);
            } else if (st === ST.BLADE) {
              const B = this.blade, sg = this.surge;
              // where on the blade this cell is: along it (0 at the guard, 1 at the point) and across it
              const ly = B.by - B.ay || 1, along = (r + 0.5 - B.ay) / ly;
              const across = Math.abs(c + 0.5 - (B.ax + (B.bx - B.ax) * along));
              tone(TONE.blade, l + 0.5 * sg, C);
              if (B.on && along > 0.03 && along < 0.90 && across <= Math.max(0.55, B.hw * 0.34)) {
                // code running down the fuller; it races when the sword flares
                const seq = r - Math.floor(t * (7 + 30 * sg));
                g = CODE[(hash01(seq, 91) * CODE.length) | 0];
                const pulse = Math.pow(Math.max(0, Math.sin(along * 9 - t * 2.4)), 3);
                C[0] = C[1] = C[2] = 1;
                k = 0.62 + 0.55 * pulse + 0.6 * sg;
              } else if (e) { g = rimGlyph(b.gx, b.gy, false); k = 1.2 + 0.4 * sg; }
              else if (crease) { g = rimGlyph(b.gx, b.gy, false); k = 1.0; }
              else g = pick(RAMP.blade, 0.9);
            } else if (st === ST.GLOW) {
              // the ring on the sword: plain bright metal, alight only while the sword flares
              const sg = this.surge;
              tone(TONE.gold, l + 0.9 * sg, C);
              g = e ? rimGlyph(b.gx, b.gy, true) : crease ? rimGlyph(b.gx, b.gy, false) : pick(RAMP.trim, 0.85); k = 1 + 0.5 * sg;
            } else {
              // steel: black in shadow, silver in the light, and a white sheen where a plate turns away from
              // the eye in the light, sliding along the edges as he or the eye moves
              tone(TONE.steel, l, C);
              mix3(C, WHITE, clamp(1.2 * Math.pow(1 - nv, 2.6) * (0.15 + 0.85 * lit) * ao, 0, 0.8), C);
              if (e) { g = rimGlyph(b.gx, b.gy, true); k = 1.15; }
              else if (crease) { g = rimGlyph(b.gx, b.gy, false); k = 0.95; }
              else g = pick(RAMP.armor, 0.8);
            }
            if ((e || crease) && l < 0.16) { tone(st === ST.VELVET ? TONE.velvet : st === ST.GOLD ? TONE.gold : st === ST.FEATHER ? TONE.feather : st === ST.BLADE ? TONE.blade : TONE.steel, 0.16, C); }
            b.glyph[i] = g;
            b.color[i * 3] = C[0] * k; b.color[i * 3 + 1] = C[1] * k; b.color[i * 3 + 2] = C[2] * k;
            continue;
          }
          if (m === M.ARMOR) {
            if (e) { g = rimGlyph(b.gx, b.gy, true); k = 0.30 + 0.75 * l; }
            else if (id === OID.TORSO && p1 > 0.3 && Math.abs(p0) < 0.075) { g = 124; k = 0.5 + 0.6 * l; }       // the ridge down the chest
            else if (id === OID.FAULD && fract(p2 * 4 + 0.12) < 0.2) { g = 61; k = 0.28 + 0.45 * l; }             // the joints of the skirt
            else { g = pick(RAMP.armor, 0.8); k = 0.14 + 1.0 * l; }
          } else if (m === M.HELM) {
            T = TINT.helm;
            const front = p1 > 0, ax = Math.abs(p0);
            if (front && p2 > 0.49 && p2 < 0.60 && ax > 0.10 && ax < 0.76) {
              // the slit: the only light that is his own
              g = 61; T = TINT.white; k = 1.05 + 0.2 * Math.sin(t * 1.3);
            } else if (e) { g = rimGlyph(b.gx, b.gy, true); k = 0.30 + 0.75 * l; }
            else if (front && ax < 0.8 && ((p2 > 0.42 && p2 <= 0.49) || (p2 >= 0.60 && p2 < 0.67))) { g = 45; k = 0.10 + 0.2 * l; }   // the shadow round the slit
            else if (front && ax < 0.08 && p2 > 0.08 && p2 < 0.92) { g = 124; k = 0.55 + 0.55 * l; }
            else if (front && p2 > 0.19 && p2 < 0.42 && ax < 0.62 && ((c + r) & 1) === 0) { g = 58; k = 0.25 + 0.35 * l; }  // breaths
            else { g = pick(RAMP.armor, 0.8); k = 0.14 + 1.0 * l; }
          } else if (m === M.BLADE) {
            T = TINT.blade;
            const au = Math.abs(p0), d = (p1 - glint) / 0.06;
            l = Math.min(l + 0.8 * Math.exp(-d * d), 1.4);
            if (au < 0.26 && p1 > 0.03 && p1 < 0.80) {
              // code running down the fuller
              const seq = r - Math.floor(t * 7);
              g = CODE[(hash01(seq, 91) * CODE.length) | 0];
              const pulse = Math.pow(Math.max(0, Math.sin(p1 * 10 - t * 2.4)), 3);
              T = TINT.white; k = 0.5 + 0.7 * pulse;
            } else if (e) { g = rimGlyph(b.gx, b.gy, false); k = 0.6 + 0.6 * l; }
            else { g = pick(RAMP.blade, 0.9); k = 0.3 + 0.9 * l; }
          } else if (m === M.FEATHER) {
            T = TINT.feather;
            const dx = this.fdir[id * 2], dy = this.fdir[id * 2 + 1];
            const tip = 0.35 + 0.65 * clamp(p1, 0, 1);
            if (e) { g = rimGlyph(b.gx, b.gy, true); k = (0.45 + 0.6 * l) * tip; }
            else if (Math.abs(p0) < 0.16) { g = strokeGlyph(dx, dy); k = (0.40 + 0.65 * l) * tip; }     // the shaft
            else {
              // the vane: strokes that run with the feather, dark where it comes out from under the others
              g = strokeGlyph(dx, dy); if (g === 124) g = l > 0.55 ? 124 : 58;
              k = (0.10 + 0.55 * l) * (0.30 + 0.70 * Math.pow(clamp(p1, 0, 1), 1.4));
            }
          } else if (m === M.CLOTH) {
            T = TINT.cloth;
            if (e) { g = rimGlyph(b.gx, b.gy, false); k = 0.35 + 0.5 * l; }
            else { g = pick(RAMP.cloth, 0.9); k = 0.28 + 0.8 * l; }
          } else {
            T = id >= OID.BONE && id < OID.FEATHER ? TINT.feather : TINT.trim;
            if (e) { g = rimGlyph(b.gx, b.gy, true); k = 0.5 + 0.6 * l; }
            else { g = pick(T === TINT.trim ? RAMP.trim : RAMP.down, 0.85); k = 0.3 + 0.9 * l; }
          }
          b.glyph[i] = g;
          b.color[i * 3] = T[0] * k; b.color[i * 3 + 1] = T[1] * k; b.color[i * 3 + 2] = T[2] * k;
        }
      }
      this.charCount = n;
    }

    _hud() {
      if (this.rows < 24 || this.cols < 70) return;
      const text = 'ASCII KNIGHT   chars ' + this.charCount + '   tris ' + this.tris +
        (this.ms > 0 ? '   ' + this.ms.toFixed(1) + ' ms' : '') + (this.fps > 0 ? '   ' + Math.round(this.fps) + ' fps' : '');
      const b = this.buf, row = 1;
      let col = 2;
      for (let q = 0; q < text.length && col < this.cols - 1; q++, col++) {
        const i = row * this.cols + col, ch = text.charCodeAt(q);
        b.glyph[i] = ch === 32 ? 0 : ch;
        b.color[i * 3] = 0.46; b.color[i * 3 + 1] = 0.46; b.color[i * 3 + 2] = 0.46;
      }
    }

    /** Cells for the screen, and a blurred copy of their light for the bloom. */
    _pack() {
      const b = this.buf, n = this.cols * this.rows, cells = this.cells, A = this.gA, B = this.gB;
      for (let i = 0; i < n; i++) {
        const g = b.glyph[i], r = b.color[i * 3], gr = b.color[i * 3 + 1], bl = b.color[i * 3 + 2];
        cells[i * 4] = clamp(r, 0, 1) * 255; cells[i * 4 + 1] = clamp(gr, 0, 1) * 255; cells[i * 4 + 2] = clamp(bl, 0, 1) * 255;
        cells[i * 4 + 3] = g > 32 && g < 127 ? g - 32 : 0;
        // how much of its cell a character inks
        let ink = 1;
        if (g === 0 || g === 32) ink = 0;
        else if (g === 46 || g === 44 || g === 39 || g === 96) ink = 0.3;
        else if (g === 45 || g === 95 || g === 58 || g === 59 || g === 47 || g === 92 || g === 124 || g === 40 || g === 41 || g === 43 || g === 61 || g === 42 || g === 126 || g === 33) ink = 0.6;
        A[i * 3] = r * ink; A[i * 3 + 1] = gr * ink; A[i * 3 + 2] = bl * ink;
      }
      // wide across, narrow down: a cell is twice as tall as it is wide
      const d = this.density;
      const r1 = Math.max(1, Math.round(4 * d)), r2 = Math.max(1, Math.round(8 * d)), r3 = Math.max(1, Math.round(2 * d)), r4 = Math.max(1, Math.round(4 * d));
      this._blurH(A, B, r1); this._blurH(B, A, r2);
      this._blurV(A, B, r3); this._blurV(B, A, r4);
      const glow = this.glow;
      for (let i = 0; i < n; i++) {
        glow[i * 4] = clamp(A[i * 3], 0, 1) * 255; glow[i * 4 + 1] = clamp(A[i * 3 + 1], 0, 1) * 255; glow[i * 4 + 2] = clamp(A[i * 3 + 2], 0, 1) * 255;
        glow[i * 4 + 3] = 255;
      }
    }

    _blurH(src, dst, rad) {
      const cols = this.cols, rows = this.rows, k = 1 / (2 * rad + 1);
      for (let ch = 0; ch < 3; ch++) {
        for (let r = 0; r < rows; r++) {
          const o = r * cols;
          let sum = 0;
          for (let c = -rad; c <= rad; c++) sum += src[(o + clamp(c, 0, cols - 1)) * 3 + ch];
          for (let c = 0; c < cols; c++) {
            dst[(o + c) * 3 + ch] = sum * k;
            sum += src[(o + Math.min(c + rad + 1, cols - 1)) * 3 + ch] - src[(o + Math.max(c - rad, 0)) * 3 + ch];
          }
        }
      }
    }

    _blurV(src, dst, rad) {
      const cols = this.cols, rows = this.rows, k = 1 / (2 * rad + 1);
      for (let ch = 0; ch < 3; ch++) {
        for (let c = 0; c < cols; c++) {
          let sum = 0;
          for (let r = -rad; r <= rad; r++) sum += src[(clamp(r, 0, rows - 1) * cols + c) * 3 + ch];
          for (let r = 0; r < rows; r++) {
            dst[(r * cols + c) * 3 + ch] = sum * k;
            sum += src[(Math.min(r + rad + 1, rows - 1) * cols + c) * 3 + ch] - src[(Math.max(r - rad, 0) * cols + c) * 3 + ch];
          }
        }
      }
    }

    /** The frame as plain text. */
    text() {
      const b = this.buf, out = [];
      for (let r = 0; r < this.rows; r++) {
        let line = '';
        for (let c = 0; c < this.cols; c++) {
          const g = b.glyph[r * this.cols + c];
          line += g > 32 && g < 127 ? String.fromCharCode(g) : ' ';
        }
        out.push(line.replace(/\s+$/, ''));
      }
      return out.join('\n');
    }
  }

  return { Scene, CellBuffer, M, ST, strokeGlyph, rimGlyph, version: '0.2.0' };
});
