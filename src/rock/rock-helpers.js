import { clamp, lerp } from "../sky/sky-helpers.js";

export const ROCK_KINDS = ["boulder", "basalt", "coastal", "riverStone", "pebbleCluster", "cliffOutcrop", "mossRock"];
export const SPECS = {
  boulder:       { id: 0, dark: [0.105, 0.100, 0.092], light: [0.32, 0.30, 0.27], vein: [0.54, 0.51, 0.46], moss: [0.068, 0.142, 0.036], rough: 0.92, strata: 2.0, mossB: 0.48, bump: 0.78, texSc: 0.48 },
  basalt:        { id: 1, dark: [0.042, 0.045, 0.050], light: [0.145, 0.152, 0.162], vein: [0.26, 0.26, 0.27], moss: [0.058, 0.125, 0.034], rough: 0.86, strata: 1.3, mossB: 0.28, bump: 0.85, texSc: 0.44 },
  coastal:       { id: 2, dark: [0.135, 0.122, 0.102], light: [0.40, 0.36, 0.29], vein: [0.62, 0.57, 0.47], moss: [0.072, 0.138, 0.048], rough: 0.88, strata: 4.8, mossB: 0.32, bump: 0.82, texSc: 0.45 },
  riverStone:    { id: 3, dark: [0.098, 0.102, 0.105], light: [0.28, 0.29, 0.27], vein: [0.52, 0.51, 0.48], moss: [0.062, 0.135, 0.040], rough: 0.74, strata: 1.6, mossB: 0.18, bump: 0.38, texSc: 0.72 },
  pebbleCluster: { id: 4, dark: [0.145, 0.132, 0.112], light: [0.44, 0.39, 0.32], vein: [0.64, 0.60, 0.52], moss: [0.070, 0.130, 0.040], rough: 0.76, strata: 2.2, mossB: 0.08, bump: 0.42, texSc: 1.55 },
  cliffOutcrop:  { id: 5, dark: [0.088, 0.082, 0.076], light: [0.27, 0.245, 0.21], vein: [0.44, 0.40, 0.34], moss: [0.062, 0.148, 0.035], rough: 0.94, strata: 5.5, mossB: 0.62, bump: 0.90, texSc: 0.32 },
  mossRock:      { id: 6, dark: [0.082, 0.088, 0.076], light: [0.25, 0.26, 0.22], vein: [0.42, 0.42, 0.36], moss: [0.075, 0.178, 0.038], rough: 0.92, strata: 2.2, mossB: 0.98, bump: 0.72, texSc: 0.54 }
};

export const rng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const h3 = (x, y, z) => { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };
function n3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const x00 = lerp(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), x10 = lerp(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u);
  const x01 = lerp(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), x11 = lerp(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}
function fbm3(x, y, z, oct = 4) { let v = 0, a = 0.5; for (let i = 0; i < oct; i++) { v += a * n3(x, y, z); x = x * 2.03 + 11.7; y = y * 2.01 - 7.3; z = z * 2.05 + 5.1; a *= 0.5; } return v; }
function ridge3(x, y, z, oct = 3) { let v = 0, a = 0.55; for (let i = 0; i < oct; i++) { const s = 1 - Math.abs(n3(x, y, z) * 2 - 1); v += s * s * a; x = x * 2.1 + 4.3; y = y * 2.1 - 9.1; z = z * 2.1 + 3.7; a *= 0.5; } return v; }

function ico(sub) {
  const t = (1 + Math.sqrt(5)) * 0.5;
  const verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; });
  let tris = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let s = 0; s < sub; s++) {
    const c = new Map(), mid = (a, b) => {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`, hit = c.get(k); if (hit !== undefined) return hit;
      const va = verts[a], vb = verts[b], mx = va[0] + vb[0], my = va[1] + vb[1], mz = va[2] + vb[2], l = Math.hypot(mx, my, mz) || 1;
      const id = verts.length; verts.push([mx / l, my / l, mz / l]); c.set(k, id); return id;
    };
    const next = [];
    for (const [a, b, d] of tris) { const ab = mid(a, b), bd = mid(b, d), da = mid(d, a); next.push([a, ab, da], [b, bd, ab], [d, da, bd], [ab, bd, da]); }
    tris = next;
  }
  return { verts, tris };
}

const makePlanes = (n, seed) => { const r = rng(seed), out = []; for (let i = 0; i < n; i++) { const a = r() * 6.2831853, z = r() * 2 - 1, s = Math.sqrt(Math.max(0, 1 - z * z)); out.push([s * Math.cos(a), z, s * Math.sin(a), lerp(0.64, 1.02, r())]); } return out; };
const clipP = (nx, ny, nz, pl) => { let m = 1.24; for (let i = 0; i < pl.length; i++) { const p = pl[i], d = nx * p[0] + ny * p[1] + nz * p[2]; if (d > 0.12) m = Math.min(m, p[3] / d); } return m; };
const chisel = (x, y, z, amt) => 1 + amt * ((ridge3(x * 2.3, y * 2.3, z * 2.3, 4) - 0.45) * 0.3 - Math.max(0, 1 - Math.abs(n3(x * 3 + 9, y * 3, z * 3) - 0.5) * 14) * 0.035);

class RockBuilder {
  constructor() { this.p = []; this.e = []; this.i = []; }
  add(sub, off, sc, fn, amt = 1) {
    const { verts, tris } = ico(sub), base = this.p.length / 3;
    for (const [nx, ny, nz] of verts) {
      const [r0, ao, st, wear] = fn(nx, ny, nz), r = r0 * chisel(nx + off[0], ny + off[1], nz + off[2], amt);
      const px = off[0] + nx * r * sc[0], py = off[1] + ny * r * sc[1], pz = off[2] + nz * r * sc[2];
      const groundAO = clamp(0.36 + 0.64 * clamp((py + 0.25) / Math.max(sc[1] * 1.15, 0.4), 0, 1), 0.30, 1);
      this.p.push(px, py, pz); this.e.push(clamp((py + 0.3) / Math.max(sc[1] * 1.8, 0.5), 0, 1.5), ao * groundAO, st, clamp(wear, 0, 1));
    }
    for (const [a, b, c] of tris) this.i.push(base + a, base + b, base + c);
  }
  out() {
    const vc = this.p.length / 3, norm = new Float32Array(vc * 3);
    for (let k = 0; k < this.i.length; k += 3) {
      const ia = this.i[k] * 3, ib = this.i[k + 1] * 3, ic = this.i[k + 2] * 3;
      const e1x = this.p[ib] - this.p[ia], e1y = this.p[ib + 1] - this.p[ia + 1], e1z = this.p[ib + 2] - this.p[ia + 2];
      const e2x = this.p[ic] - this.p[ia], e2y = this.p[ic + 1] - this.p[ia + 1], e2z = this.p[ic + 2] - this.p[ia + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      norm[ia] += nx; norm[ia + 1] += ny; norm[ia + 2] += nz; norm[ib] += nx; norm[ib + 1] += ny; norm[ib + 2] += nz; norm[ic] += nx; norm[ic + 1] += ny; norm[ic + 2] += nz;
    }
    for (let k = 0; k < vc; k++) { const o = k * 3, l = Math.hypot(norm[o], norm[o + 1], norm[o + 2]) || 1; norm[o] /= l; norm[o + 1] /= l; norm[o + 2] /= l; }
    return { pos: new Float32Array(this.p), norm, extra: new Float32Array(this.e), idx: new Uint32Array(this.i) };
  }
}

export function buildProto(kind, mob) {
  const b = new RockBuilder(), hi = mob ? 3 : 4, lo = mob ? 2 : 3;
  if (kind === "boulder") {
    const p1 = makePlanes(14, 1201), p2 = makePlanes(10, 1297);
    b.add(hi, [0, 0.28, 0], [1.26, 0.84, 1.06], (x, y, z) => { const pr = clipP(x, y, z, p1), br = fbm3(x * 2.2 + 2.1, y * 2.2 - 1.3, z * 2.2 + 4.2, 4), cr = ridge3(x * 3.8 - 1.4, y * 3.8 + 2.8, z * 3.8 - 0.7, 3), r = lerp(pr, 0.76 + 0.32 * br + 0.18 * cr, 0.36) * (y < -0.3 ? lerp(1, 0.56, (-y - 0.3) / 0.7) : 1); return [r, clamp(0.38 + 0.62 * clamp((r - 0.56) / 0.55, 0, 1), 0.28, 1), y + br * 0.4, cr * clamp((r - 0.75) * 2.2, 0, 1)]; });
    b.add(lo, [0.76, 0.1, 0.42], [0.64, 0.48, 0.58], (x, y, z) => [lerp(clipP(x, y, z, p2), 0.8 + 0.3 * fbm3(x * 2.5, y * 2.5, z * 2.5, 3), 0.38), clamp(0.42 + 0.58 * (y * 0.5 + 0.5), 0.30, 1), y, 0.45]);
    return b.out();
  }
  if (kind === "basalt") {
    const spurs = [[[0, 0.72, 0], [0.95, 1.35, 0.88], 2101], [[0.78, 0.46, 0.24], [0.74, 0.98, 0.68], 2131], [[-0.72, 0.42, 0.34], [0.72, 0.88, 0.64], 2179], [[0.14, 0.28, -0.78], [0.68, 0.72, 0.62], 2207], [[-0.45, 0.14, -0.56], [0.58, 0.46, 0.54], 2243]];
    spurs.forEach(([off, sc, sd], i) => { const pl = makePlanes(12, sd); b.add(i < 2 ? hi : lo, off, sc, (x, y, z) => { const pr = clipP(x, y, z, pl), cr = ridge3(x * 3.4 + sd * 0.01, y * 2.1, z * 3.4 - sd * 0.01, 4), r = clamp(lerp(pr, 0.76 + 0.38 * cr, 0.36) * lerp(1.12, 0.74, clamp(y * 0.5 + 0.5, 0, 1)) + Math.sin(y * 8.5 + cr * 2.2) * 0.055, 0.46, 1.32); return [r, clamp(0.34 + 0.66 * clamp((r - 0.52) / 0.6, 0, 1), 0.24, 1), y * 1.4 + cr * 0.3, cr]; }); });
    return b.out();
  }
  if (kind === "coastal") {
    const p1 = makePlanes(13, 2311), p2 = makePlanes(10, 2389);
    b.add(hi, [0, 0.24, 0], [1.48, 0.76, 1.18], (x, y, z) => { const pr = clipP(x, y, z, p1), pit = fbm3(x * 4.5 + 5.2, y * 4.5, z * 4.5 - 2.1, 3), r = clamp(lerp(pr, 0.82 + 0.28 * pit, 0.38) + Math.sin(y * 11 + pit * 3.5) * 0.075 + (y < 0.05 && y > -0.45 ? -0.14 * Math.sin(((y + 0.45) / 0.5) * Math.PI) : 0), 0.5, 1.36); return [r, clamp(0.34 + 0.66 * clamp((r - 0.56) / 0.55, 0, 1), 0.24, 1), y * 1.5 + pit * 0.4, clamp(pit * 1.2, 0, 1)]; });
    b.add(lo, [-0.92, 0.08, 0.35], [0.76, 0.44, 0.68], (x, y, z) => [lerp(clipP(x, y, z, p2), 0.82 + 0.25 * fbm3(x * 3, y * 3, z * 3, 3), 0.40), clamp(0.38 + 0.62 * (y * 0.5 + 0.5), 0.26, 1), y * 1.4, 0.55]);
    return b.out();
  }
  if (kind === "riverStone") {
    const p = makePlanes(9, 3307);
    b.add(hi, [0, 0.2, 0], [1.24, 0.52, 0.92], (x, y, z) => { const sm = fbm3(x * 1.5 + 3.1, y * 1.5 + 0.8, z * 1.5 - 2.4, 3); return [lerp(clipP(x, y, z, p), 0.86 + 0.22 * sm, 0.68), clamp(0.52 + 0.48 * (y * 0.5 + 0.5), 0.38, 1), y * 0.8 + sm * 0.2, sm * 0.5]; }, 0.15);
    return b.out();
  }
  if (kind === "pebbleCluster") {
    const r = rng(4409), n = mob ? 8 : 11;
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.2831853 + r() * 0.6, d = i === 0 ? 0.06 : lerp(0.28, 1.15, Math.pow(r(), 0.72)), sx = lerp(0.14, 0.33, r()), sy = sx * lerp(0.42, 0.66, r()), sz = sx * lerp(0.72, 1.15, r()), sd = r() * 19, tint = r(); b.add(lo, [Math.cos(a) * d, sy * 0.42, Math.sin(a) * d], [sx, sy, sz], (x, y, z) => { const v = fbm3(x * 2.1 + sd, y * 2.1, z * 2.1 - sd, 2); return [0.84 + 0.26 * v, clamp(0.48 + 0.52 * (y * 0.5 + 0.5), 0.36, 1), v, tint]; }, 0.15); }
    return b.out();
  }
  if (kind === "cliffOutcrop") {
    const p1 = makePlanes(16, 5519), p2 = makePlanes(11, 6617);
    b.add(hi, [0, 0.9, 0], [1.75, 1.62, 1.26], (x, y, z) => { const pr = clipP(x, y, z, p1), rg = ridge3(x * 2.8 + 1.2, y * 2.2 - 3.1, z * 2.8 + 0.9, 4), r = clamp(lerp(pr, 0.74 + 0.42 * rg, 0.38) + Math.sin(y * 12 + rg * 2.6) * 0.065, 0.48, 1.44); return [r, clamp(0.30 + 0.70 * clamp((r - 0.55) / 0.65, 0, 1), 0.22, 1), y * 1.8 + rg * 0.35, rg]; });
    b.add(lo, [1.22, 0.44, 0.34], [1.14, 0.92, 0.96], (x, y, z) => { const rg = ridge3(x * 3.1 - 2.2, y * 2.6, z * 3.1 + 4.1, 3); return [clamp(lerp(clipP(x, y, z, p2), 0.8 + 0.34 * rg, 0.40), 0.52, 1.34), clamp(0.34 + 0.66 * (y * 0.5 + 0.5), 0.24, 1), y * 1.5, rg]; });
    return b.out();
  }
  const p = makePlanes(12, 7723);
  b.add(hi, [0, 0.26, 0], [1.3, 0.76, 1.12], (x, y, z) => { const sf = fbm3(x * 2.3 - 3.4, y * 2.3 + 1.9, z * 2.3 + 2.7, 4), r = lerp(clipP(x, y, z, p), 0.82 + 0.3 * sf, 0.46) * (y < -0.3 ? lerp(1, 0.62, (-y - 0.3) / 0.7) : 1); return [r, clamp(0.36 + 0.64 * clamp((r - 0.6) / 0.5, 0, 1), 0.26, 1), y + sf * 0.4, 0.42]; });
  return b.out();
}

export function buildRockTextureData(mob) {
  const S = mob ? 256 : 512, mask = S - 1, H = new Float32Array(S * S), CAV = new Float32Array(S * S), tbl = new Float32Array(64 * 64), r = rng(7331);
  for (let i = 0; i < tbl.length; i++) tbl[i] = r();
  const tNoise = (u, v, freq) => {
    const x = u * freq, y = v * freq, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), fm = freq - 1;
    const at = (a, b) => tbl[((b & fm) & 63) * 64 + ((a & fm) & 63)];
    return lerp(lerp(at(ix, iy), at(ix + 1, iy), sx), lerp(at(ix, iy + 1), at(ix + 1, iy + 1), sx), sy);
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, wu = u + (tNoise(u + 0.13, v + 0.27, 4) - 0.5) * 0.14, wv = v + (tNoise(u + 0.61, v + 0.41, 4) - 0.5) * 0.14;
    const f1 = tNoise(wu, wv, 4), f2 = tNoise(wu, wv, 8), f3 = tNoise(wu, wv, 16), f4 = tNoise(u + 0.19, v + 0.43, 32), grain = tNoise(u + 0.71, v + 0.17, 64);
    const hairline = Math.pow(1 - Math.abs(tNoise(wu + 0.3, wv - 0.2, 8) * 2 - 1), 6) * 0.65 + Math.pow(1 - Math.abs(tNoise(wu - 0.5, wv + 0.4, 16) * 2 - 1), 5) * 0.35;
    const strata = 0.5 + 0.5 * Math.sin((v * 4 + f1 * 1.6 + f2 * 0.6) * 6.2831853), pit = f4 < 0.26 ? (0.26 - f4) * 1.8 : 0, id = y * S + x;
    H[id] = clamp(f1 * 0.38 + f2 * 0.24 + f3 * 0.16 + strata * 0.12 + grain * 0.10 - hairline * 0.32 - pit * 0.24, 0, 1);
    CAV[id] = clamp(1 - hairline * 0.75 - pit * 0.65, 0.18, 1);
  }
  const albBytes = new Uint8Array(S * S * 4), nrmBytes = new Uint8Array(S * S * 4), str = mob ? 3.8 : 5.4;
  for (let y = 0; y < S; y++) {
    const ym = ((y - 1) & mask) * S, yc = y * S, yp = ((y + 1) & mask) * S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask, id = yc + x, o = id * 4;
      const dx = (H[yc + xp] - H[yc + xm]) * str, dy = (H[yp + x] - H[ym + x]) * str, inv = 1 / Math.hypot(dx, dy, 1);
      nrmBytes[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255); nrmBytes[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      nrmBytes[o + 2] = Math.round((inv * 0.5 + 0.5) * 255); nrmBytes[o + 3] = Math.round(H[id] * 255);
      const spk = h3(x * 0.73, y * 0.73, 1.3), base = clamp(0.45 + (H[id] - 0.5) * 0.62 + (spk - 0.5) * 0.22, 0.08, 0.96), warm = (spk - 0.5) * 0.08;
      albBytes[o] = Math.round(clamp(base + warm, 0, 1) * 255); albBytes[o + 1] = Math.round(clamp(base, 0, 1) * 255);
      albBytes[o + 2] = Math.round(clamp(base - warm, 0, 1) * 255); albBytes[o + 3] = Math.round(CAV[id] * 255);
    }
  }
  return { S, albBytes, nrmBytes };
}

export function parseRockShaders(raw, skyCommon) {
  const s = raw.replace(/__SKY_COMMON__/g, skyCommon);
  const get = tag => { const m = s.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  return { VS: get("VS"), DEPTH: get("DEPTH"), FS: get("FS") };
}

