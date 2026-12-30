import { CameraBasis, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec3, clamp, lerp, makeProgram } from "./sky";

export type TreeSpecies =
  | "palm" | "plumBlossom" | "peepal" | "jungle" | "pine" | "oak"
  | "banyan" | "maple" | "willow" | "birch";

export const TREE_SPECIES_LIST: readonly TreeSpecies[] = [
  "palm", "plumBlossom", "peepal", "jungle", "pine", "oak",
  "banyan", "maple", "willow", "birch"
];

export interface TreeInstance {
  species: TreeSpecies; x: number; y: number; z: number;
  scale?: number; heightScale?: number; yaw?: number; hue?: number; seed?: number;
}
export interface TreeSystemOptions { isMobile?: boolean; maxPetalsPerBlossomTree?: number; raytrace?: boolean; }
interface RawMesh { pos: Float32Array; norm: Float32Array; uv: Float32Array; extra: Float32Array; idx: Uint32Array; }
interface Proto { wood: RawMesh; foliage: RawMesh; canopyRadius: number; canopyHeight: number; canopyCenter: Vec3; }
interface GPUInst { vao: WebGLVertexArrayObject; bufs: WebGLBuffer[]; aBuf: WebGLBuffer; bBuf: WebGLBuffer; iCount: number; n: number; }
interface Spec { id: number; stiff: number; swayMode: number; rough: number; backStr: number; backTint: Vec3; density: number; }
interface Batch {
  species: TreeSpecies; spec: Spec; proto: Proto;
  woodTex: WebGLTexture; leafTex: WebGLTexture;
  wood: GPUInst; foliage: GPUInst; instances: TreeInstance[];
}

const TAU = 6.28318530718, GA = 2.399963229728653;
const SPECS: Record<TreeSpecies, Spec> = {
  palm:        { id: 0, stiff: 0.78, swayMode: 1, rough: 0.62, backStr: 0.82, backTint: [0.32, 0.56, 0.09], density: 0.55 },
  plumBlossom: { id: 1, stiff: 1.08, swayMode: 0, rough: 0.74, backStr: 1.10, backTint: [0.98, 0.54, 0.72], density: 0.82 },
  peepal:      { id: 2, stiff: 1.38, swayMode: 0, rough: 0.60, backStr: 0.76, backTint: [0.28, 0.54, 0.08], density: 1.05 },
  jungle:      { id: 3, stiff: 1.20, swayMode: 0, rough: 0.66, backStr: 0.72, backTint: [0.22, 0.48, 0.07], density: 1.15 },
  pine:        { id: 4, stiff: 1.28, swayMode: 0, rough: 0.84, backStr: 0.42, backTint: [0.14, 0.34, 0.10], density: 1.25 },
  oak:         { id: 5, stiff: 1.32, swayMode: 0, rough: 0.70, backStr: 0.68, backTint: [0.26, 0.48, 0.09], density: 1.10 },
  banyan:      { id: 6, stiff: 1.50, swayMode: 0, rough: 0.58, backStr: 0.70, backTint: [0.20, 0.46, 0.08], density: 1.25 },
  maple:       { id: 7, stiff: 1.18, swayMode: 0, rough: 0.66, backStr: 1.00, backTint: [0.92, 0.30, 0.08], density: 0.95 },
  willow:      { id: 8, stiff: 0.85, swayMode: 2, rough: 0.68, backStr: 0.84, backTint: [0.36, 0.58, 0.16], density: 0.80 },
  birch:       { id: 9, stiff: 1.02, swayMode: 0, rough: 0.64, backStr: 0.88, backTint: [0.46, 0.66, 0.14], density: 0.78 }
};

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
const vN = (x: number, y: number, z: number): Vec3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const vX = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

class MB {
  p: number[] = []; n: number[] = []; u: number[] = []; e: number[] = []; i: number[] = [];
  v(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, ex: number, ey: number, ez: number, ew: number) {
    const id = this.p.length / 3;
    this.p.push(px, py, pz); this.n.push(nx, ny, nz); this.u.push(u, v); this.e.push(ex, ey, ez, ew);
    return id;
  }
  tri(a: number, b: number, c: number) { this.i.push(a, b, c); }
  out(): RawMesh { return { pos: new Float32Array(this.p), norm: new Float32Array(this.n), uv: new Float32Array(this.u), extra: new Float32Array(this.e), idx: new Uint32Array(this.i) }; }
}

function addTube(mb: MB, pts: Vec3[], rads: number[], segs: number, flute: number, fFreq: number, ringA: number, ao0: number, ao1: number, tint: number, ph: number, maxH: number) {
  const m = pts.length;
  if (m < 2) return;
  const base = mb.p.length / 3;
  let t0 = vN(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]);
  let r = vN(...vX(Math.abs(t0[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], t0)), b = vN(...vX(t0, r)), arc = 0;
  for (let i = 0; i < m; i++) {
    const p = pts[i];
    if (i > 0) {
      arc += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]);
      const pN = pts[Math.min(i + 1, m - 1)], pP = pts[Math.max(i - 1, 0)];
      const cur = vN(pN[0] - pP[0], pN[1] - pP[1], pN[2] - pP[2]), d = r[0] * cur[0] + r[1] * cur[1] + r[2] * cur[2];
      r = vN(r[0] - cur[0] * d, r[1] - cur[1] * d, r[2] - cur[2] * d); b = vN(...vX(cur, r));
    }
    const f = i / (m - 1), hF = clamp(p[1] / Math.max(maxH, 1), 0, 1.5), ao = lerp(ao0, ao1, f), rg = ringA > 0 ? 1 + ringA * Math.sin(arc * 12) : 1;
    for (let s = 0; s <= segs; s++) {
      const u = s / segs, a = u * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const nx = r[0] * ca + b[0] * sa, ny = r[1] * ca + b[1] * sa, nz = r[2] * ca + b[2] * sa;
      const fl = flute > 0 ? 1 + flute * Math.max(0, 1 - f * 4.5) * (0.55 + 0.45 * Math.cos(a * fFreq + f * 1.8)) : 1;
      const re = rads[i] * fl * rg;
      mb.v(p[0] + nx * re, p[1] + ny * re, p[2] + nz * re, nx, ny, nz, u, arc * 0.48, hF, ao, tint, ph);
    }
  }
  const st = segs + 1;
  for (let i = 0; i < m - 1; i++) for (let s = 0; s < segs; s++) { const a = base + i * st + s; mb.tri(a, a + st, a + 1); mb.tri(a + 1, a + st, a + st + 1); }
}

function addCard(mb: MB, pos: Vec3, cCenter: Vec3, w: number, len: number, droop: number, pitch: number, yaw: number, segY: number, maxH: number, cRad: number, tint: number, ph: number, centered: boolean) {
  const base = mb.p.length / 3, cp = Math.cos(-pitch), sp = Math.sin(-pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const outN = vN(pos[0] - cCenter[0], (pos[1] - cCenter[1]) * 1.15 + 0.55, pos[2] - cCenter[2]);
  const rDist = Math.hypot(pos[0] - cCenter[0], (pos[1] - cCenter[1]) * 1.15, pos[2] - cCenter[2]);
  const aoBase = clamp(0.18 + 0.82 * clamp(rDist / Math.max(cRad, 1.5), 0, 1) * (0.42 + 0.58 * clamp(outN[1] * 0.5 + 0.5, 0, 1)), 0.16, 1);

  for (let j = 0; j <= segY; j++) {
    const v = j / segY, lz = centered ? (v - 0.5) * len : v * len, l2 = centered ? (v - 0.5) * (v - 0.5) * 2.6 : v * v;
    for (let i = 0; i <= 2; i++) {
      const u = i * 0.5, lx = (u - 0.5) * w, ly = Math.abs(lx) * 0.28 - droop * len * l2;
      const y1 = ly * cp - lz * sp, z1 = ly * sp + lz * cp;
      const rx = lx * cy + z1 * sy, rz = -lx * sy + z1 * cy;
      const wx = pos[0] + rx, wy = pos[1] + y1, wz = pos[2] + rz;
      const gnx = (u - 0.5) * 0.42, gny = 0.90, gnz = droop * (centered ? (v - 0.5) : v) * 0.9;
      const ny1 = gny * cp - gnz * sp, nz1 = gny * sp + gnz * cp;
      const rnx = gnx * cy + nz1 * sy, rnz = -gnx * sy + nz1 * cy;
      const fn = centered ? vN(lerp(rnx, outN[0], 0.78), lerp(ny1, outN[1], 0.78), lerp(rnz, outN[2], 0.78)) : vN(rnx, ny1, rnz);
      const ao = centered ? clamp(aoBase * (0.76 + 0.30 * v), 0.16, 1) : clamp(0.35 + 0.65 * v, 0.28, 1);
      mb.v(wx, wy, wz, fn[0], fn[1], fn[2], u, v, clamp(wy / Math.max(maxH, 1), 0.08, 1.6), ao, tint, ph);
    }
  }
  for (let j = 0; j < segY; j++) for (let i = 0; i < 2; i++) { const a = base + j * 3 + i; mb.tri(a, a + 3, a + 1); mb.tri(a + 1, a + 3, a + 4); }
}

function addSpray(mb: MB, c: Vec3, cCenter: Vec3, rad: number, cardSz: number, cnt: number, maxH: number, cRad: number, rand: () => number) {
  for (let i = 0; i < cnt; i++) {
    const z = rand() * 2 - 1, a = rand() * TAU, s = Math.sqrt(Math.max(0, 1 - z * z)), d = rad * Math.pow(rand(), 0.52);
    const p: Vec3 = [c[0] + s * Math.cos(a) * d, c[1] + z * d * 0.64, c[2] + s * Math.sin(a) * d];
    const sz = cardSz * lerp(0.75, 1.32, rand()), yaw = rand() * TAU, pitch = lerp(-0.55, 0.85, rand());
    const tnt = rand(), ph = rand();
    addCard(mb, p, cCenter, sz, sz, 0.22, pitch, yaw, 2, maxH, cRad, tnt, ph, true);
    if (i % 2 === 0) {
      addCard(mb, p, cCenter, sz * 0.88, sz * 0.88, 0.24, pitch + 0.45, yaw + 1.48, 2, maxH, cRad, clamp(tnt + 0.12, 0, 1), ph, true);
    }
  }
}

function addCoconut(mb: MB, cx: number, cy: number, cz: number, r: number, ph: number) {
  const base = mb.p.length / 3;
  for (let j = 0; j <= 5; j++) {
    const phi = (j / 5) * Math.PI, sp = Math.sin(phi), cp = Math.cos(phi);
    for (let i = 0; i <= 7; i++) {
      const th = (i / 7) * TAU, nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
      mb.v(cx + nx * r, cy + ny * r * 1.15, cz + nz * r, nx, ny, nz, i / 7, j / 5, 1, 0.55, 0.96, ph);
    }
  }
  for (let j = 0; j < 5; j++) for (let i = 0; i < 7; i++) { const a = base + j * 8 + i; mb.tri(a, a + 8, a + 1); mb.tri(a + 1, a + 8, a + 9); }
}

function growBranch(w: MB, f: MB, start: Vec3, dir: Vec3, len: number, rad: number, depth: number, maxD: number, maxH: number, cC: Vec3, cR: number, cfg: number[], rand: () => number) {
  const [spread, upB, crook, kids, lDec, sRad, sSz, sCnt, rSegs] = cfg;
  const segs = depth === 0 ? 6 : 4, pts: Vec3[] = [start], rads = [rad];
  let cur: Vec3 = [...start], d = vN(dir[0], dir[1], dir[2]), rEnd = rad * (depth === maxD ? 0.32 : 0.64);
  for (let i = 1; i <= segs; i++) {
    d = vN(d[0] + (rand() - 0.5) * crook, d[1] + upB * 0.14 + (rand() - 0.5) * crook * 0.55, d[2] + (rand() - 0.5) * crook);
    cur = [cur[0] + (d[0] * len) / segs, cur[1] + (d[1] * len) / segs, cur[2] + (d[2] * len) / segs];
    pts.push(cur); rads.push(lerp(rad, rEnd, i / segs));
  }
  addTube(w, pts, rads, Math.max(4, rSegs - depth * 2), depth === 0 ? 0.12 : 0, 5, 0, clamp(0.36 + depth * 0.14, 0.35, 0.9), clamp(0.60 + depth * 0.12, 0.55, 1), 0.25, rand(), maxH);
  if (depth >= maxD - 1) {
    const k = depth === maxD ? 1 : 0.62;
    addSpray(f, cur, cC, sRad * k, sSz * k, Math.max(3, Math.round(sCnt * k)), maxH, cR, rand);
  }
  if (depth >= maxD) return;
  const nc = depth === 0 ? kids : Math.max(2, kids - 1), cRad = rEnd * Math.pow(1 / nc, 0.47), by = rand() * TAU;
  for (let c = 0; c < nc; c++) {
    const yaw = by + c * GA + (rand() - 0.5) * 0.45, sp = spread * lerp(0.76, 1.24, rand());
    const cd = vN(d[0] * 0.5 + Math.cos(yaw) * sp, Math.max(-0.15, d[1] * 0.55 + upB + (rand() - 0.5) * 0.28), d[2] * 0.5 + Math.sin(yaw) * sp);
    growBranch(w, f, pts[Math.max(1, segs - (c & 1))], cd, len * lDec * lerp(0.84, 1.15, rand()), cRad * lerp(0.88, 1.12, rand()), depth + 1, maxD, maxH, cC, cR, cfg, rand);
  }
}

function buildProto(sp: TreeSpecies, hi: boolean): Proto {
  const w = new MB(), f = new MB(), r = rng(SPECS[sp].id * 1009 + 733);
  if (sp === "palm") {
    const H = 10.6, n = hi ? 18 : 12, pts: Vec3[] = [], rads: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, c = Math.sin(t * Math.PI * 0.88) * 0.55 + t * t * 0.85;
      pts.push([1.7 * c, t * H - 0.2 * (1 - t), 0.4 * t * t]); rads.push(lerp(0.26, 0.135, Math.pow(t, 0.65)) + 0.14 * Math.exp(-t * 8.5));
    }
    addTube(w, pts, rads, hi ? 9 : 7, 0.05, 5, 0.06, 0.42, 0.96, 0.2, 0.2, H);
    const ap = pts[n];
    for (let c = 0; c < 6; c++) { const a = (c / 6) * TAU + r() * 0.3; addCoconut(w, ap[0] + Math.cos(a) * 0.24, ap[1] - 0.24 - (c & 1) * 0.09, ap[2] + Math.sin(a) * 0.24, 0.13, r()); }
    const fc = hi ? 18 : 12;
    for (let i = 0; i < fc; i++) addCard(f, ap, ap, lerp(1.25, 1.55, r()), lerp(3.7, 4.9, r()), lerp(0.32, 0.62, r()), 1.05 - (i / fc) * 1.28, i * GA, hi ? 6 : 4, H, 4.8, r(), r(), false);
    return { wood: w.out(), foliage: f.out(), canopyRadius: 4.8, canopyHeight: H + 0.8, canopyCenter: ap };
  }
  if (sp === "plumBlossom") {
    const H = 7.0, cC: Vec3 = [0.25, 4.6, 0.1], pts: Vec3[] = [[0, -0.25, 0], [0.14, 0.6, -0.05], [0.3, 1.4, 0.08], [0.2, 2.1, 0.12], [0.24, 2.75, 0.05]];
    addTube(w, pts, [0.44, 0.34, 0.29, 0.24, 0.2], hi ? 9 : 7, 0.15, 5, 0, 0.38, 0.78, 0.2, 0.1, H);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + r() * 0.4; addTube(w, [[Math.cos(a) * 0.22, 0.5, Math.sin(a) * 0.22], [Math.cos(a) * 0.65, 0.1, Math.sin(a) * 0.65], [Math.cos(a) * 1.15, -0.2, Math.sin(a) * 1.15]], [0.13, 0.08, 0.04], 5, 0, 0, 0, 0.35, 0.55, 0.1, r(), H); }
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.35 + (r() - 0.5) * 0.3, el = i === 0 ? 0.82 : lerp(0.32, 0.64, r());
      growBranch(w, f, i < 2 ? pts[3] : pts[4], vN(Math.cos(a) * (1 - el * 0.45), el, Math.sin(a) * (1 - el * 0.45)), lerp(2.1, 2.8, r()), 0.145, 0, 2, H, cC, 4.6, [0.74, 0.18, 0.38, 3, 0.68, 1.35, 1.55, hi ? 12 : 8, 7], r);
    }
    return { wood: w.out(), foliage: f.out(), canopyRadius: 4.6, canopyHeight: H, canopyCenter: cC };
  }
  if (sp === "peepal" || sp === "banyan") {
    const isB = sp === "banyan", H = isB ? 15.2 : 14.0, cC: Vec3 = [0, isB ? 9.6 : 9.0, 0], cRad = isB ? 10.2 : 8.6;
    const pts: Vec3[] = [[0, -0.45, 0], [-0.08, 0.9, 0.05], [-0.18, 2.3, -0.04], [-0.1, 3.8, 0.06], [-0.04, 5.1, 0.02]];
    addTube(w, pts, isB ? [1.55, 1.18, 0.98, 0.86, 0.72] : [1.28, 0.96, 0.82, 0.74, 0.64], hi ? 12 : 9, isB ? 0.32 : 0.24, 6, 0, 0.32, 0.72, 0.22, 0.3, H);
    for (let i = 0; i < (isB ? 9 : 7); i++) {
      const a = (i / (isB ? 9 : 7)) * TAU + (r() - 0.5) * 0.2, rd = lerp(2.8, isB ? 4.4 : 3.7, r());
      addTube(w, [[Math.cos(a) * 0.55, 1.95, Math.sin(a) * 0.55], [Math.cos(a) * rd * 0.55, 0.6, Math.sin(a) * rd * 0.55], [Math.cos(a) * rd, -0.35, Math.sin(a) * rd]], [0.44, 0.26, 0.08], 6, 0.1, 4, 0, 0.36, 0.58, 0.18, r(), H);
    }
    const nL = isB ? 7 : 6;
    for (let i = 0; i < nL; i++) {
      const a = (i / nL) * TAU + 0.18 + (r() - 0.5) * 0.24, el = i === 0 ? 0.84 : lerp(isB ? 0.26 : 0.36, isB ? 0.48 : 0.58, r());
      growBranch(w, f, pts[4], vN(Math.cos(a) * (1 - el * 0.38), el, Math.sin(a) * (1 - el * 0.38)), i === 0 ? 4.6 : lerp(4.8, isB ? 6.8 : 5.8, r()), isB ? 0.42 : 0.38, 0, 2, H, cC, cRad, [isB ? 0.88 : 0.8, 0.20, 0.24, 3, 0.68, isB ? 2.5 : 2.25, 2.15, hi ? 12 : 8, 8], r);
      if (i > 0) {
        const props = isB ? 2 : 1;
        for (let k = 0; k < props; k++) {
          const dd = lerp(2.2, isB ? 5.6 : 3.6, r()), ax = Math.cos(a + k * 0.25) * dd, az = Math.sin(a + k * 0.25) * dd, sy = 5.0 + dd * el * 0.76;
          addTube(w, [[ax, sy, az], [ax + (r() - 0.5) * 0.25, sy * 0.52, az + (r() - 0.5) * 0.25], [ax + (r() - 0.5) * 0.3, -0.35, az + (r() - 0.5) * 0.3]], isB ? [0.12, 0.09, 0.07] : [0.06, 0.042, 0.03], 5, 0, 0, 0, 0.48, 0.34, 0.3, r(), H);
        }
      }
    }
    return { wood: w.out(), foliage: f.out(), canopyRadius: cRad, canopyHeight: H, canopyCenter: cC };
  }
  if (sp === "pine") {
    const H = 13.6, cC: Vec3 = [0, 7.4, 0], pts: Vec3[] = [], rads: number[] = [];
    for (let i = 0; i <= 9; i++) { const t = i / 9; pts.push([Math.sin(t * 2.4) * 0.14, t * H - 0.3 * (1 - t), Math.cos(t * 2) * 0.1 - 0.1]); rads.push(lerp(0.38, 0.04, Math.pow(t, 0.85)) + 0.1 * Math.exp(-t * 9)); }
    addTube(w, pts, rads, hi ? 8 : 6, 0.08, 6, 0, 0.36, 0.9, 0.16, 0.5, H);
    const wh = hi ? 9 : 7;
    for (let k = 0; k < wh; k++) {
      const fr = lerp(0.22, 0.94, k / (wh - 1)), py = fr * H, cR = (1 - fr * 0.86) * 3.7, nb = k > wh - 3 ? 4 : 5;
      for (let b = 0; b < nb; b++) {
        const a = k * GA + (b / nb) * TAU + (r() - 0.5) * 0.25, ln = cR * lerp(0.84, 1.16, r()), ca = Math.cos(a), sa = Math.sin(a);
        const bp: Vec3[] = [[0, py, 0], [ca * ln * 0.5, py - ln * 0.18, sa * ln * 0.5], [ca * ln, py - ln * 0.08, sa * ln]];
        addTube(w, bp, [0.095 * (1 - fr * 0.6), 0.055 * (1 - fr * 0.6), 0.02], 4, 0, 0, 0, 0.45, 0.85, 0.2, r(), H);
        addSpray(f, bp[1], cC, 0.72 * (1 - fr * 0.35), 1.35 * (1 - fr * 0.32), hi ? 4 : 3, H, 3.8, r);
        addSpray(f, bp[2], cC, 0.62 * (1 - fr * 0.35), 1.25 * (1 - fr * 0.32), hi ? 4 : 3, H, 3.8, r);
      }
    }
    addSpray(f, [0, H + 0.15, 0], cC, 0.55, 1.05, 4, H, 3.8, r);
    return { wood: w.out(), foliage: f.out(), canopyRadius: 3.8, canopyHeight: H + 0.5, canopyCenter: cC };
  }
  if (sp === "willow") {
    const H = 10.8, cC: Vec3 = [0, 6.2, 0], pts: Vec3[] = [[0, -0.3, 0], [0.18, 1.1, -0.1], [0.32, 2.4, 0.12], [0.16, 3.7, 0.08]];
    addTube(w, pts, [0.58, 0.46, 0.38, 0.30], hi ? 9 : 7, 0.14, 5, 0, 0.38, 0.78, 0.2, 0.2, H);
    const nL = 6;
    for (let i = 0; i < nL; i++) {
      const a = (i / nL) * TAU + r() * 0.3, ca = Math.cos(a), sa = Math.sin(a), ln = lerp(3.4, 4.6, r());
      const bPts: Vec3[] = [pts[3], [ca * ln * 0.45, 5.8 + r(), sa * ln * 0.45], [ca * ln, 6.4 + r() * 0.8, sa * ln]];
      addTube(w, bPts, [0.22, 0.13, 0.05], 5, 0, 0, 0, 0.45, 0.8, 0.2, r(), H);
      const drapes = hi ? 9 : 6;
      for (let d = 0; d < drapes; d++) {
        const t = lerp(0.35, 1.0, d / (drapes - 1)), px = lerp(bPts[0][0], bPts[2][0], t) + (r() - 0.5) * 1.4;
        const py = lerp(bPts[1][1], bPts[2][1], t) + 0.5, pz = lerp(bPts[0][2], bPts[2][2], t) + (r() - 0.5) * 1.4;
        addCard(f, [px, py, pz], cC, lerp(0.85, 1.35, r()), lerp(3.8, 5.6, r()), 0.06, -1.52, r() * TAU, hi ? 5 : 3, H, 5.8, r(), r(), false);
      }
    }
    addSpray(f, [0, 7.6, 0], cC, 2.2, 1.8, hi ? 8 : 5, H, 5.8, r);
    return { wood: w.out(), foliage: f.out(), canopyRadius: 5.8, canopyHeight: H, canopyCenter: cC };
  }
  if (sp === "birch") {
    const H = 12.2, cC: Vec3 = [0, 7.8, 0], pts: Vec3[] = [], rads: number[] = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([Math.sin(t * 2.8) * 0.22, t * H * 0.72 - 0.25 * (1 - t), Math.cos(t * 2.2) * 0.15 - 0.15]); rads.push(lerp(0.24, 0.08, Math.pow(t, 0.75)) + 0.06 * Math.exp(-t * 8)); }
    addTube(w, pts, rads, hi ? 8 : 6, 0.04, 4, 0, 0.45, 0.92, 0.15, 0.3, H);
    for (let i = 0; i < 6; i++) {
      const a = i * GA + r() * 0.3, orig = pts[Math.min(8, 3 + i)];
      growBranch(w, f, orig, vN(Math.cos(a) * 0.65, lerp(0.55, 0.85, r()), Math.sin(a) * 0.65), lerp(2.2, 3.2, r()), 0.09, 0, 2, H, cC, 4.2, [0.68, 0.28, 0.32, 3, 0.66, 1.35, 1.45, hi ? 9 : 6, 6], r);
    }
    return { wood: w.out(), foliage: f.out(), canopyRadius: 4.2, canopyHeight: H, canopyCenter: cC };
  }
  const isJ = sp === "jungle", isM = sp === "maple";
  const H = isJ ? 15.0 : isM ? 10.6 : 11.2, cC: Vec3 = [0, isJ ? 11.0 : isM ? 6.8 : 7.0, 0], topY = isJ ? 8.6 : 3.2;
  const pts: Vec3[] = [], rads: number[] = [];
  for (let i = 0; i <= 7; i++) { const t = i / 7; pts.push([Math.sin(t * 2.1) * 0.32, t * topY - 0.35 * (1 - t), Math.cos(t * 1.9) * 0.2 - 0.2]); rads.push(lerp(isJ ? 0.66 : isM ? 0.56 : 0.76, isJ ? 0.32 : isM ? 0.28 : 0.42, Math.pow(t, 0.6)) + (isJ ? 0.34 : 0.2) * Math.exp(-t * 7)); }
  addTube(w, pts, rads, hi ? 10 : 7, isJ ? 0.28 : 0.16, 6, 0, 0.35, 0.78, 0.2, 0.4, H);
  const top = pts[7], nL = isJ ? 7 : isM ? 6 : 5, cRad = isJ ? 6.6 : isM ? 5.2 : 5.8;
  for (let i = 0; i < nL; i++) {
    const a = i * GA + r() * 0.25, el = i === 0 ? 0.85 : lerp(0.42, 0.72, r());
    const orig: Vec3 = isJ ? [0, H * (0.56 + 0.04 * i), 0] : top;
    growBranch(w, f, orig, vN(Math.cos(a) * (1 - el * 0.4), el, Math.sin(a) * (1 - el * 0.4)), lerp(isJ ? 3.2 : 2.8, isJ ? 4.8 : 3.8, r()), isJ ? 0.22 : isM ? 0.20 : 0.26, 0, 2, H, cC, cRad, [0.74, 0.26, 0.28, 3, 0.65, isJ ? 2.0 : 1.8, isJ ? 2.0 : 1.8, hi ? 10 : 7, 7], r);
    if (isJ && i < 4) { const mx = Math.cos(a) * 2.1, mz = Math.sin(a) * 2.1, my = orig[1] + 0.9; addTube(w, [[mx, my, mz], [mx + (r() - 0.5) * 0.5, my * 0.55, mz], [mx, lerp(1, 3.5, r()), mz + (r() - 0.5) * 0.5]], [0.035, 0.025, 0.018], 4, 0, 0, 0, 0.5, 0.4, 0.25, r(), H); }
  }
  return { wood: w.out(), foliage: f.out(), canopyRadius: cRad, canopyHeight: H, canopyCenter: cC };
}

function drawVeinedLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, w: number, ang: number, hue: number, sat: number, lit: number, mode: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  const g = ctx.createLinearGradient(-w, 0, w, 0);
  g.addColorStop(0, `hsl(${hue},${sat}%,${Math.max(6, lit - 9)}%)`);
  g.addColorStop(0.5, `hsl(${hue + 6},${sat + 4}%,${lit + 4}%)`);
  g.addColorStop(1, `hsl(${hue},${sat}%,${Math.max(6, lit - 6)}%)`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, 0);
  if (mode === 1) {
    ctx.bezierCurveTo(w * 1.15, -len * 0.12, w * 0.85, -len * 0.58, 0, -len * 0.78);
    ctx.lineTo(0, -len * 1.12);
    ctx.bezierCurveTo(-w * 0.14, -len * 0.78, -w * 0.95, -len * 0.52, -w * 1.15, -len * 0.12);
    ctx.closePath();
  } else if (mode === 2) {
    for (let s = 1; s >= -1; s -= 2) {
      const steps = 6;
      for (let k = 1; k <= steps; k++) {
        const t = s > 0 ? k / steps : 1 - (k - 1) / steps;
        const env = Math.sin(t * Math.PI) * (0.72 + 0.34 * Math.sin(t * Math.PI * 5));
        ctx.lineTo(s * w * env, -t * len);
      }
    }
    ctx.closePath();
  } else {
    ctx.quadraticCurveTo(w, -len * 0.45, 0, -len);
    ctx.quadraticCurveTo(-w, -len * 0.45, 0, 0);
  }
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue + 10},${sat - 8}%,${lit + 14}%,0.48)`; ctx.lineWidth = Math.max(0.8, w * 0.045);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * (mode === 1 ? 0.96 : 0.9));
  for (let k = 1; k < 5; k++) { const yy = (-len * k) / 6.2; ctx.moveTo(0, yy); ctx.lineTo(w * 0.38, yy - len * 0.09); ctx.moveTo(0, yy); ctx.lineTo(-w * 0.38, yy - len * 0.09); }
  ctx.stroke(); ctx.restore();
}

function paintTex(gl: WebGL2RenderingContext, anisoExt: EXT_texture_filter_anisotropic | null, maxA: number, w: number, h: number, repeat: boolean, draw: (c: CanvasRenderingContext2D) => void): WebGLTexture {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  draw(cv.getContext("2d")!);
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxA);
  return t;
}

function makeSpeciesTextures(gl: WebGL2RenderingContext, sp: TreeSpecies, ext: EXT_texture_filter_anisotropic | null, maxA: number) {
  const r = rng(SPECS[sp].id * 3137 + 91), R = (a: number, b: number) => lerp(a, b, r());
  const woodTex = paintTex(gl, ext, maxA, 256, 512, true, c => {
    const pal: Record<TreeSpecies, [string, string[], boolean]> = {
      palm:        ["#3e3124", ["#261d14", "#544332", "#1e1610", "#655442"], true],
      plumBlossom: ["#1f1615", ["#110b0a", "#30211e", "#452f29", "#543c34"], true],
      peepal:      ["#4a443b", ["#312d27", "#615a4f", "#24211c", "#424a32"], false],
      jungle:      ["#2e2218", ["#1a120c", "#453526", "#231911", "#2e381b"], false],
      pine:        ["#3a2015", ["#201009", "#522f1e", "#2b160e", "#5e3824"], false],
      oak:         ["#2c241d", ["#18130f", "#40352b", "#221c16", "#313a20"], false],
      banyan:      ["#3f3830", ["#26211c", "#544c42", "#1e1a16", "#353d27"], false],
      maple:       ["#38332f", ["#211e1b", "#4e4741", "#2a2623", "#3d3935"], false],
      willow:      ["#352e26", ["#1f1a15", "#4a4035", "#29231d", "#3a4028"], false],
      birch:       ["#d4cfc6", ["#b8b2a7", "#e6e2da", "#2a2521", "#3e3731"], true]
    };
    const [bg, cols, horiz] = pal[sp];
    c.fillStyle = bg; c.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 2000; i++) {
      c.fillStyle = cols[i % cols.length];
      if (sp === "birch" && i % 5 === 0) c.fillRect(R(0, 256), R(0, 512), R(16, 52), R(1.5, 4.0));
      else if (horiz && i % 4 === 0) c.fillRect(R(0, 256), R(0, 512), R(18, 65), R(1.5, 4.5));
      else c.fillRect(R(0, 256), R(0, 512), R(1.5, 6.0), R(14, 52));
    }
    if (sp === "palm") { c.strokeStyle = "rgba(18,13,9,0.62)"; c.lineWidth = 3; for (let y = 8; y < 512; y += 16) { c.beginPath(); c.moveTo(0, y); c.lineTo(256, y + R(-2, 2)); c.stroke(); } }
  });

  const leafTex = sp === "palm"
    ? paintTex(gl, ext, maxA, 256, 512, false, c => {
        c.strokeStyle = "#48541c"; c.lineWidth = 6; c.beginPath(); c.moveTo(128, 512); c.lineTo(128, 12); c.stroke();
        for (let i = 0; i < 48; i++) {
          const y = 496 - i * 10.0, ln = 36 + 78 * Math.sin((Math.PI * (i + 3)) / 54);
          for (const s of [-1, 1]) drawVeinedLeaf(c, 128, y, ln, 7.5, s * R(0.86, 1.12), R(86, 114), 48, R(14, 24), 0);
        }
      })
    : sp === "willow"
    ? paintTex(gl, ext, maxA, 256, 512, false, c => {
        c.strokeStyle = "#3f4a24"; c.lineWidth = 2.5;
        for (let st = 0; st < 5; st++) {
          const x = 44 + st * 42 + R(-8, 8);
          c.beginPath(); c.moveTo(x, 0); c.lineTo(x + R(-10, 10), 512); c.stroke();
          for (let y = 12; y < 500; y += 14) {
            for (const s of [-1, 1]) drawVeinedLeaf(c, x, y, R(28, 46), R(4.5, 6.5), Math.PI + s * R(0.25, 0.55), R(82, 108), 42, R(18, 29), 0);
          }
        }
      })
    : paintTex(gl, ext, maxA, 512, 512, false, c => {
        const twigs = (col: string, n: number) => {
          c.strokeStyle = col; c.lineCap = "round";
          for (let i = 0; i < n; i++) { const a = R(0, TAU), d = R(90, 210); c.lineWidth = R(1.8, 3.8); c.beginPath(); c.moveTo(256, 256); c.quadraticCurveTo(256 + Math.cos(a + 0.3) * d * 0.5, 256 + Math.sin(a + 0.3) * d * 0.5, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d); c.stroke(); }
        };
        if (sp === "plumBlossom") {
          twigs("#2a1a17", 14);
          for (let i = 0; i < 150; i++) {
            const a = R(0, TAU), rad = Math.sqrt(r()) * 195, bx = 256 + Math.cos(a) * rad, by = 256 + Math.sin(a) * rad, pr = R(12, 22), rot = R(0, TAU);
            const lit = R(70, 90), hue = R(334, 352);
            c.save(); c.translate(bx, by); c.rotate(rot);
            for (let p = 0; p < 5; p++) {
              c.rotate(TAU / 5);
              const g = c.createRadialGradient(0, -pr * 0.3, 1, 0, -pr * 0.55, pr * 0.75);
              g.addColorStop(0, `hsl(${hue},76%,${lit - 24}%)`); g.addColorStop(0.55, `hsl(${hue},80%,${lit}%)`); g.addColorStop(1, `hsl(${hue + 4},86%,${Math.min(96, lit + 6)}%)`);
              c.fillStyle = g; c.beginPath(); c.ellipse(0, -pr * 0.55, pr * 0.44, pr * 0.56, 0, 0, TAU); c.fill();
            }
            c.fillStyle = "#9c1e44"; c.beginPath(); c.arc(0, 0, pr * 0.19, 0, TAU); c.fill();
            c.restore();
          }
          for (let i = 0; i < 18; i++) { const a = R(0, TAU), d = Math.sqrt(r()) * 160; drawVeinedLeaf(c, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d, R(22, 34), R(9, 13), a + R(0.6, 2), R(92, 114), 46, R(16, 25), 0); }
        } else if (sp === "pine") {
          twigs("#362214", 12);
          for (let i = 0; i < 310; i++) {
            const a = R(0, TAU), d = Math.sqrt(r()) * 168, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, na = a + R(-0.85, 0.85), nl = R(32, 68);
            c.strokeStyle = `hsl(${R(118, 152)},${R(32, 48)}%,${R(10, 20)}%)`; c.lineWidth = R(1.8, 3.2);
            c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(na) * nl, y + Math.sin(na) * nl); c.stroke();
          }
        } else if (sp === "maple") {
          twigs("#2c221d", 10);
          for (let i = 0; i < 165; i++) {
            const a = R(0, TAU), d = Math.sqrt(r()) * 180;
            drawVeinedLeaf(c, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d, R(52, 82), R(24, 38), a + R(0.7, 2.3), R(4, 34), R(68, 86), R(24, 42), 2);
          }
        } else {
          twigs("#291e14", 10);
          const mode = sp === "peepal" ? 1 : sp === "oak" ? 2 : 0;
          const cnt = sp === "banyan" ? 185 : 165;
          const hMin = sp === "birch" ? 74 : sp === "banyan" ? 100 : sp === "peepal" ? 90 : 84;
          const hMax = sp === "birch" ? 100 : sp === "banyan" ? 132 : sp === "peepal" ? 120 : 122;
          const lMin = sp === "birch" ? 20 : 11, lMax = sp === "birch" ? 32 : 24;
          for (let i = 0; i < cnt; i++) {
            const a = R(0, TAU), d = Math.sqrt(r()) * 178;
            drawVeinedLeaf(c, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d, R(50, 84), R(22, 36), a + R(0.7, 2.3), R(hMin, hMax), R(42, 58), R(lMin, lMax), mode);
          }
        }
      });

  return { woodTex, leafTex };
}

const TREE_VS = `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;layout(location=1)in vec3 aNorm;layout(location=2)in vec2 aUv;layout(location=3)in vec4 aEx;
layout(location=4)in vec4 aIA;layout(location=5)in vec4 aIB;
uniform mat4 uVP;uniform vec2 uWindDir;uniform float uTime,uWind,uStiff,uSwayMode,uFol;
out vec3 vW,vN,vLocalP;out vec2 vUv;out vec4 vEx;out float vHue,vSeed,vYaw;
void main(){
  float yaw=aIA.w,ca=cos(yaw),sa=sin(yaw);vec3 sc=vec3(aIB.x,aIB.y,aIB.x),lp=aPos*sc,ln=normalize(aNorm/max(sc,vec3(0.01)));
  vec3 rp=vec3(lp.x*ca-lp.z*sa,lp.y,lp.x*sa+lp.z*ca),rn=normalize(vec3(ln.x*ca-ln.z*sa,ln.y,ln.x*sa+ln.z*ca)),wp=aIA.xyz+rp;
  vec2 wd=normalize(uWindDir),pw=vec2(-wd.y,wd.x);
  float h=clamp(aEx.x,0.,1.5),bend=h*h*(3.-min(h,1.2))*0.5,ph=dot(aIA.xz,vec2(0.13,0.17))+aIB.w*6.28318;
  float gust=sin(uTime*1.3+ph)+0.4*sin(uTime*3.1+ph*2.3),wA=clamp(uWind/11.,0.05,2.2)/max(uStiff,0.4);
  wp.xz+=(wd*(0.24+0.52*gust)+pw*sin(uTime*1.7+ph*1.4)*0.24)*bend*wA*aIB.x;
  wp.y-=abs(gust)*bend*0.05*wA*aIB.x;
  if(uFol>0.5){
    if(uSwayMode>1.5){float tip=aUv.y*aUv.y,wh=sin(uTime*(1.6+uWind*0.1)+aEx.w*6.28318+ph+aUv.y*3.2);wp.xz+=(wd*0.7+pw*0.4)*wh*tip*0.42*wA*aIB.x;}
    else if(uSwayMode>0.5){float tip=aUv.y*aUv.y,wh=sin(uTime*(2.2+uWind*0.12)+aEx.w*6.28318+ph+aUv.y*2.4);wp.xz+=wd*wh*tip*0.32*wA*aIB.x;wp.y-=abs(wh)*tip*0.12*wA*aIB.x;}
    else{float fl=sin(uTime*4.6+wp.x*2.3+wp.z*2.7+ph)*0.055*wA*length(aUv-0.5);wp.y+=fl;wp.xz+=pw*fl*0.6;}
  }
  vW=wp;vN=rn;vLocalP=aPos;vUv=aUv;vEx=aEx;vHue=aIB.z;vSeed=aIB.w;vYaw=yaw;
  gl_Position=uVP*vec4(wp,1.);
}`;

const makeCanopyRT = (steps: number) => `
uniform vec3 uCanopyCenter;
uniform float uCanopyRad,uCanopyDensity;
vec3 toLocalDir(vec3 d,float yaw){float c=cos(yaw),s=sin(yaw);return vec3(d.x*c+d.z*s,d.y,-d.x*s+d.z*c);}
float canopyDensityFast(vec3 p){
  vec3 rel=(p-uCanopyCenter)/max(vec3(uCanopyRad,uCanopyRad*0.72,uCanopyRad),vec3(0.5));
  float r2=dot(rel,rel);
  if(r2>=1.15)return 0.;
  return smoothstep(1.15,0.22,r2)*smoothstep(0.22,0.82,noise(p.xz*0.85+p.y*0.48))*uCanopyDensity;
}
float traceCanopySun(vec3 ro,vec3 rdLocal,float dist){
  if(dist>150.){
    vec3 rel=(ro-uCanopyCenter)/max(vec3(uCanopyRad,uCanopyRad*0.72,uCanopyRad),vec3(0.5));
    return exp(-smoothstep(1.15,0.18,dot(rel,rel))*uCanopyDensity*0.82);
  }
  float maxD=uCanopyRad*1.3,dt=maxD/${steps}.0,t=dt*0.45,tau=0.;
  for(int i=0;i<${steps};i++){tau+=canopyDensityFast(ro+rdLocal*t)*dt;t+=dt;}
  return exp(-tau*1.12);
}
float canopySkyAO(vec3 p){
  float ry=(p.y-uCanopyCenter.y)/max(uCanopyRad*0.72,0.5);
  return mix(0.46,1.,smoothstep(-0.78,0.88,ry));
}`;

const makeWoodFS = (steps: number) => `#version 300 es
${SKY_COMMON_GLSL}
${makeCanopyRT(steps)}
uniform sampler2D uTex;uniform int uSp;
in vec3 vW,vN,vLocalP;in vec2 vUv;in vec4 vEx;in float vHue,vSeed,vYaw;out vec4 fragColor;
float orenNayar(vec3 N,vec3 L,vec3 V,float r){
  float nl=max(dot(N,L),0.),nv=max(dot(N,V),0.),s2=r*r;
  float A=1.-0.5*s2/(s2+0.33),B=0.45*s2/(s2+0.09);
  float ga=dot(V-N*nv,L-N*nl);
  return nl*(A+B*max(0.,ga)*sqrt(max(1.-nl*nl,0.)*max(1.-nv*nv,0.))/max(max(nl,nv),0.01));
}
void main(){
  vec3 N=normalize(vN),cv=uCamPos-vW;float dist=length(cv);vec3 V=cv/max(dist,1e-4);
  vec3 texC=texture(uTex,vUv*vec2(1.,1.4)).rgb;
  if(dist<75.){
    float lum=dot(texC,vec3(0.299,0.587,0.114))+noise(vW.xz*7.5+vW.y*2.2)*0.16;
    vec3 bump=normalize(N-(dFdx(vW)*dFdx(lum)+dFdy(vW)*dFdy(lum))*1.6*(1.-smoothstep(18.,75.,dist)));
    N=normalize(mix(N,bump,0.70));
  }
  vec3 alb=uSp==0&&vEx.z>0.85?mix(vec3(0.04,0.07,0.012),vec3(0.11,0.06,0.016),noise(vUv*12.+vSeed*9.)):pow(texC,vec3(2.2));
  alb*=mix(0.80,1.12,vHue)*(1.-0.28*uRain);
  float moss=smoothstep(0.42,0.86,N.y)*smoothstep(0.46,0.82,noise(vW.xz*1.4+vW.y*0.7))*(uSp==1||uSp==9?0.08:0.32);
  alb=mix(alb,vec3(0.032,0.075,0.018),moss);
  vec3 L=uSun.y>-0.03?uSun:uMoon,E=uSun.y>-0.03?sunColor()*3.1:moonColor()*2.25;
  float canSh=traceCanopySun(vLocalP,toLocalDir(L,vYaw),dist);
  float diff=orenNayar(N,L,V,0.86),ao=clamp(vEx.y,0.22,1.)*mix(0.66,1.,canSh);
  vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(N.x,0.14,N.z))),0.45)*0.62+vec3(0.035,0.052,0.018)*max(0.,-N.y);
  vec3 H=normalize(L+V);float wSpec=pow(max(dot(N,H),0.),mix(14.,64.,uRain))*(0.01+0.22*uRain)*max(dot(N,L),0.)*canSh;
  vec3 col=alb*(E*diff*canSh*(0.35+0.65*ao)+amb*ao)+E*wSpec;
  float fogD=mix(4200.,780.,clamp(uRain+uTurb*4.5,0.,1.));
  col=mix(col,clearSky(normalize(vec3(-V.x,0.008,-V.z))),1.-exp(-pow(dist/fogD,1.38)));
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);
}`;

const makeFolFS = (steps: number) => `#version 300 es
${SKY_COMMON_GLSL}
${makeCanopyRT(steps)}
uniform sampler2D uTex;uniform vec3 uBackTint;uniform float uRough,uBackStr;
in vec3 vW,vN,vLocalP;in vec2 vUv;in vec4 vEx;in float vHue,vSeed,vYaw;out vec4 fragColor;
float hg(float g,float mu){return(1.-g*g)/(4.*PI*pow(max(1.+g*g-2.*g*mu,0.001),1.5));}
float ggxD(float nh,float a2){float d=nh*nh*(a2-1.)+1.;return a2/(PI*d*d+1e-5);}
void main(){
  vec3 cv=uCamPos-vW;float dist=length(cv);vec3 V=cv/max(dist,1e-4);
  vec4 tx=texture(uTex,vUv);
  if(tx.a*(1.+clamp(dist*0.0032,0.,0.38))<0.44)discard;
  vec3 rawN=normalize(vN);
  float micro=dist<90.?(noise(vUv*18.+vSeed*13.)-0.5)*0.22:0.;
  vec3 N=normalize(mix(rawN,gl_FrontFacing?rawN:-rawN,0.28)+vec3(micro,0.,-micro));
  vec3 alb=pow(tx.rgb,vec3(2.2))*mix(vec3(0.80,0.86,0.78),vec3(1.12,1.08,1.00),vHue)*(0.78+0.34*vEx.z)*(1.-0.22*uRain);
  vec3 L=uSun.y>-0.03?uSun:uMoon,E=uSun.y>-0.03?sunColor()*3.15:moonColor()*2.25;
  float rtSun=traceCanopySun(vLocalP,toLocalDir(L,vYaw),dist);
  float ao=clamp(vEx.y,0.18,1.)*canopySkyAO(vLocalP);
  float ndl=clamp((dot(N,L)+0.24)/1.24,0.,1.);
  vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(N.x,0.16,N.z))),0.45)*0.66+vec3(0.035,0.06,0.018)*max(0.,-N.y)*0.75;
  float phase=0.72*hg(0.65,dot(-V,L))+0.28*hg(0.18,dot(-V,L));
  float back=phase*0.82+clamp(dot(-N,L),0.,1.)*0.22;
  vec3 sss=mix(alb*1.32,uBackTint,0.38)*E*back*uBackStr*mix(0.24,1.,rtSun)*(0.35+0.65*ao);
  vec3 H=normalize(L+V);
  float rEff=clamp(uRough*(1.-0.58*uRain),0.16,0.92);
  float F=0.03+0.97*pow(1.-max(dot(V,H),0.),5.);
  float spec=ggxD(max(dot(N,H),0.),rEff*rEff)*F*(0.10+0.36*uRain)*max(dot(N,L),0.)*rtSun;
  vec3 col=alb*(E*ndl*rtSun*(0.32+0.68*ao)+amb*ao)+sss+E*spec;
  float fogD=mix(4200.,780.,clamp(uRain+uTurb*4.5,0.,1.));
  col=mix(col,clearSky(normalize(vec3(-V.x,0.008,-V.z))),1.-exp(-pow(dist/fogD,1.38)));
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);
}`;

const PETAL_VS = `#version 300 es
precision highp float;
layout(location=0)in vec4 aO;layout(location=1)in vec4 aS;
uniform mat4 uVP;uniform vec2 uWindDir;uniform float uTime,uWind,uScale;
out float vA,vSpin,vT;
void main(){
  float life=fract(uTime*(0.085+0.045*aS.w)+aS.x);vec2 wd=normalize(uWindDir),pw=vec2(-wd.y,wd.x);
  float dr=life*(1.8+uWind*0.55)*(0.65+0.6*aS.z),sw=sin(uTime*2.1+aS.y*28.+life*9.)*(0.55+0.45*aS.z);
  vec4 clip=uVP*vec4(aO.x+(aS.y-0.5)*4.5+wd.x*dr+pw.x*sw,aO.y+aO.w*(1.-life),aO.z+(aS.z-0.5)*4.5+wd.y*dr+pw.y*sw,1.);
  gl_Position=clip;gl_PointSize=clamp(uScale*0.05/max(clip.w,0.6),1.5,9.);
  vA=smoothstep(0.,0.12,life)*smoothstep(1.,0.82,life)*smoothstep(90.,20.,clip.w);vSpin=uTime*3.8+aS.x*24.;vT=aS.w;}`;

const PETAL_FS = `#version 300 es
${SKY_COMMON_GLSL}
in float vA,vSpin,vT;out vec4 fragColor;
void main(){
  vec2 p=gl_PointCoord-0.5;float c=cos(vSpin),s=sin(vSpin);vec2 r=vec2(p.x*c-p.y*s,p.x*s+p.y*c);
  float sh=(r.x*r.x)/0.18+(r.y*r.y)/0.09;if(sh>1.)discard;
  vec3 lit=mix(vec3(0.92,0.44,0.62),vec3(0.99,0.78,0.86),vT)*(sunColor()*1.85+moonColor()*1.2+clearSky(vec3(0.,1.,0.))*0.72);
  fragColor=vec4(lit,vA*(1.-smoothstep(0.55,1.,sh))*0.9);}`;

export class TreeSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  raytrace = true;
  private readonly maxPetals: number;
  private readonly pWood: GLProgram;
  private readonly pFol: GLProgram;
  private readonly pPetal: GLProgram;
  private readonly batches = new Map<TreeSpecies, Batch>();
  private petal: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; count: number } | null = null;
  private dirty = false;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: TreeSystemOptions = {}) {
    this.gl = gl; this.sky = sky;
    const mob = options.isMobile ?? false;
    this.maxPetals = options.maxPetalsPerBlossomTree ?? (mob ? 22 : 44);
    const extA = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    const maxA = extA ? Math.min(8, gl.getParameter(extA.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;

    const rtSteps = mob ? 3 : 4;
    this.pWood = makeProgram(gl, TREE_VS, makeWoodFS(rtSteps));
    this.pFol = makeProgram(gl, TREE_VS, makeFolFS(rtSteps));
    this.pPetal = makeProgram(gl, PETAL_VS, PETAL_FS);

    for (const sp of TREE_SPECIES_LIST) {
      const proto = buildProto(sp, !mob);
      const { woodTex, leafTex } = makeSpeciesTextures(gl, sp, extA, maxA);
      this.batches.set(sp, {
        species: sp, spec: SPECS[sp], proto, woodTex, leafTex,
        wood: this.makeInst(proto.wood), foliage: this.makeInst(proto.foliage), instances: []
      });
    }
  }

  private makeInst(m: RawMesh): GPUInst {
    const gl = this.gl, vao = gl.createVertexArray()!, bufs: WebGLBuffer[] = [];
    gl.bindVertexArray(vao);
    const st = (loc: number, d: Float32Array, sz: number) => {
      const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
    };
    st(0, m.pos, 3); st(1, m.norm, 3); st(2, m.uv, 2); st(3, m.extra, 4);
    const dy = (loc: number) => {
      const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, 16, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1); return b;
    };
    const aBuf = dy(4), bBuf = dy(5), ib = gl.createBuffer()!;
    bufs.push(ib); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, bufs, aBuf, bBuf, iCount: m.idx.length, n: 0 };
  }

  addTree(inst: TreeInstance): void { const b = this.batches.get(inst.species); if (b) { b.instances.push(inst); this.dirty = true; } }
  addTrees(list: TreeInstance[]): void { for (const t of list) this.addTree(t); }
  getTotalTreeCount(): number { let n = 0; for (const b of this.batches.values()) n += b.instances.length; return n; }
  getCanopyRadius(sp: TreeSpecies): number { return this.batches.get(sp)?.proto.canopyRadius ?? 4.5; }

  clear(): void {
    for (const b of this.batches.values()) { b.instances.length = 0; b.wood.n = 0; b.foliage.n = 0; }
    this.freePetals(); this.dirty = false;
  }

  private freePetals(): void {
    if (!this.petal) return;
    this.gl.deleteVertexArray(this.petal.vao); this.gl.deleteBuffer(this.petal.vb); this.petal = null;
  }

  build(): void {
    const gl = this.gl, r = rng(8849), pet: number[] = [];
    for (const b of this.batches.values()) {
      const n = b.instances.length; b.wood.n = n; b.foliage.n = n;
      if (n === 0) continue;
      const dA = new Float32Array(n * 4), dB = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const t = b.instances[i], sc = t.scale ?? 1, hSc = t.heightScale ?? sc;
        dA.set([t.x, t.y, t.z, t.yaw ?? r() * TAU], i * 4);
        dB.set([sc, hSc, t.hue ?? r(), t.seed ?? r()], i * 4);
        if (b.species === "plumBlossom") {
          for (let p = 0; p < this.maxPetals; p++) pet.push(t.x, t.y, t.z, b.proto.canopyHeight * hSc * 0.9, r(), r(), r(), r());
        }
      }
      for (const g of [b.wood, b.foliage]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, g.aBuf); gl.bufferData(gl.ARRAY_BUFFER, dA, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, g.bBuf); gl.bufferData(gl.ARRAY_BUFFER, dB, gl.STATIC_DRAW);
      }
    }
    this.freePetals();
    if (pet.length > 0) {
      const vao = gl.createVertexArray()!, vb = gl.createBuffer()!;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pet), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      gl.bindVertexArray(null); this.petal = { vao, vb, count: pet.length / 8 };
    }
    this.dirty = false;
  }

  render(cam: CameraBasis, matVP: Float32Array, viewportH = this.gl.drawingBufferHeight): void {
    if (this.dirty) this.build();
    const gl = this.gl, wu = this.pWood.u, fu = this.pFol.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);

    gl.useProgram(this.pWood.p); this.sky.applyAtmosphereUniforms(wu, cam.pos);
    gl.uniformMatrix4fv(wu.uVP, false, matVP); gl.uniform1f(wu.uFol, 0); gl.uniform1i(wu.uTex, 0);
    for (const b of this.batches.values()) {
      if (b.wood.n === 0) continue;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.woodTex);
      gl.uniform1i(wu.uSp, b.spec.id); gl.uniform1f(wu.uStiff, b.spec.stiff); gl.uniform1f(wu.uSwayMode, b.spec.swayMode);
      gl.uniform3fv(wu.uCanopyCenter, b.proto.canopyCenter); gl.uniform1f(wu.uCanopyRad, b.proto.canopyRadius); gl.uniform1f(wu.uCanopyDensity, b.spec.density);
      gl.bindVertexArray(b.wood.vao); gl.drawElementsInstanced(gl.TRIANGLES, b.wood.iCount, gl.UNSIGNED_INT, 0, b.wood.n);
    }

    gl.useProgram(this.pFol.p); this.sky.applyAtmosphereUniforms(fu, cam.pos);
    gl.uniformMatrix4fv(fu.uVP, false, matVP); gl.uniform1f(fu.uFol, 1); gl.uniform1i(fu.uTex, 0);
    for (const b of this.batches.values()) {
      if (b.foliage.n === 0) continue;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.leafTex);
      gl.uniform3fv(fu.uBackTint, b.spec.backTint); gl.uniform1f(fu.uRough, b.spec.rough); gl.uniform1f(fu.uBackStr, b.spec.backStr);
      gl.uniform1f(fu.uStiff, b.spec.stiff); gl.uniform1f(fu.uSwayMode, b.spec.swayMode);
      gl.uniform3fv(fu.uCanopyCenter, b.proto.canopyCenter); gl.uniform1f(fu.uCanopyRad, b.proto.canopyRadius); gl.uniform1f(fu.uCanopyDensity, b.spec.density);
      gl.bindVertexArray(b.foliage.vao); gl.drawElementsInstanced(gl.TRIANGLES, b.foliage.iCount, gl.UNSIGNED_INT, 0, b.foliage.n);
    }

    if (this.petal && this.petal.count > 0) {
      const pu = this.pPetal.u;
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.useProgram(this.pPetal.p); this.sky.applyAtmosphereUniforms(pu, cam.pos);
      gl.uniformMatrix4fv(pu.uVP, false, matVP); gl.uniform1f(pu.uScale, viewportH / (2 * cam.tanHalf));
      gl.bindVertexArray(this.petal.vao); gl.drawArrays(gl.POINTS, 0, this.petal.count);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    [this.pWood, this.pFol, this.pPetal].forEach(p => gl.deleteProgram(p.p));
    for (const b of this.batches.values()) {
      gl.deleteTexture(b.woodTex); gl.deleteTexture(b.leafTex);
      for (const g of [b.wood, b.foliage]) { gl.deleteVertexArray(g.vao); g.bufs.forEach(x => gl.deleteBuffer(x)); }
    }
    this.freePetals();
  }
}

export function populateSampleTrees(trees: TreeSystem, sampleHeight: (x: number, z: number) => number, ox = 0, oz = 0): void {
  const s: [TreeSpecies, number, number, number, number][] = [
    ["banyan", 0, 0, 1.12, 0.3], ["peepal", -16, 12, 1.10, 0.8], ["plumBlossom", -12, 6, 1.05, 1.2],
    ["maple", 10, -10, 1.08, 2.1], ["willow", -18, -8, 1.02, 0.5], ["birch", 14, -4, 1.0, 1.6],
    ["palm", 13, 8, 1, 0.25], ["palm", 16, 3, 0.88, 1.1], ["jungle", -8, -15, 1.05, 0.8],
    ["pine", 8, -16, 1, 1.9], ["oak", -2, 15, 0.98, 2.2]
  ];
  for (const [species, dx, dz, scale, yaw] of s) trees.addTree({ species, x: ox + dx, y: sampleHeight(ox + dx, oz + dz), z: oz + dz, scale, yaw });
  trees.build();
}
