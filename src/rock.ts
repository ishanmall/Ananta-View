import { CameraBasis, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec3, clamp, lerp, makeProgram } from "./sky";

export type RockKind = "boulder" | "basalt" | "coastal" | "riverStone" | "pebbleCluster" | "cliffOutcrop" | "mossRock";
export const ROCK_KINDS: readonly RockKind[] = ["boulder", "basalt", "coastal", "riverStone", "pebbleCluster", "cliffOutcrop", "mossRock"];

export interface RockInstance {
  kind: RockKind; x: number; y: number; z: number;
  scale?: number; scaleX?: number; scaleY?: number; scaleZ?: number;
  yaw?: number; pitch?: number; hue?: number; moss?: number; wetness?: number; seed?: number;
}
export interface RockSystemOptions { isMobile?: boolean; waterLevel?: number; raytrace?: boolean; }

interface Spec { id: number; dark: Vec3; light: Vec3; vein: Vec3; moss: Vec3; rough: number; strata: number; mossB: number; bump: number; texSc: number; }
interface RawMesh { pos: Float32Array; norm: Float32Array; extra: Float32Array; idx: Uint32Array; }
interface GPU { vao: WebGLVertexArrayObject; bufs: WebGLBuffer[]; pBuf: WebGLBuffer; sBuf: WebGLBuffer; stBuf: WebGLBuffer; iCount: number; n: number; }
interface Batch { kind: RockKind; spec: Spec; gpu: GPU; instances: RockInstance[]; }

const SPECS: Record<RockKind, Spec> = {
  boulder:       { id: 0, dark: [0.11, 0.105, 0.098], light: [0.34, 0.32, 0.29], vein: [0.58, 0.55, 0.50], moss: [0.065, 0.145, 0.035], rough: 0.86, strata: 1.8, mossB: 0.45, bump: 0.62, texSc: 0.52 },
  basalt:        { id: 1, dark: [0.038, 0.041, 0.046], light: [0.135, 0.142, 0.152], vein: [0.24, 0.24, 0.25], moss: [0.055, 0.125, 0.032], rough: 0.78, strata: 1.1, mossB: 0.26, bump: 0.72, texSc: 0.46 },
  coastal:       { id: 2, dark: [0.14, 0.13, 0.11], light: [0.42, 0.38, 0.31], vein: [0.64, 0.59, 0.49], moss: [0.07, 0.14, 0.05], rough: 0.82, strata: 4.4, mossB: 0.3, bump: 0.68, texSc: 0.48 },
  riverStone:    { id: 3, dark: [0.095, 0.10, 0.105], light: [0.29, 0.30, 0.28], vein: [0.55, 0.54, 0.51], moss: [0.06, 0.14, 0.04], rough: 0.62, strata: 1.4, mossB: 0.16, bump: 0.24, texSc: 0.78 },
  pebbleCluster: { id: 4, dark: [0.15, 0.135, 0.115], light: [0.46, 0.41, 0.33], vein: [0.68, 0.64, 0.56], moss: [0.07, 0.13, 0.04], rough: 0.68, strata: 2.2, mossB: 0.06, bump: 0.32, texSc: 1.65 },
  cliffOutcrop:  { id: 5, dark: [0.085, 0.080, 0.074], light: [0.28, 0.255, 0.22], vein: [0.44, 0.40, 0.34], moss: [0.06, 0.15, 0.034], rough: 0.90, strata: 5.2, mossB: 0.62, bump: 0.76, texSc: 0.34 },
  mossRock:      { id: 6, dark: [0.08, 0.088, 0.075], light: [0.25, 0.26, 0.225], vein: [0.42, 0.42, 0.36], moss: [0.072, 0.185, 0.036], rough: 0.88, strata: 2.1, mossB: 0.98, bump: 0.56, texSc: 0.58 }
};

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

const h3 = (x: number, y: number, z: number) => { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };

function n3(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const x00 = lerp(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), x10 = lerp(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u);
  const x01 = lerp(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), x11 = lerp(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

function fbm3(x: number, y: number, z: number, oct = 4) {
  let v = 0, a = 0.5;
  for (let i = 0; i < oct; i++) { v += a * n3(x, y, z); x = x * 2.03 + 11.7; y = y * 2.01 - 7.3; z = z * 2.05 + 5.1; a *= 0.5; }
  return v;
}

function ridge3(x: number, y: number, z: number, oct = 3) {
  let v = 0, a = 0.55;
  for (let i = 0; i < oct; i++) { const s = 1 - Math.abs(n3(x, y, z) * 2 - 1); v += s * s * a; x = x * 2.1 + 4.3; y = y * 2.1 - 9.1; z = z * 2.1 + 3.7; a *= 0.5; }
  return v;
}

function ico(sub: number): { verts: Vec3[]; tris: [number, number, number][] } {
  const t = (1 + Math.sqrt(5)) * 0.5;
  const verts: Vec3[] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] as Vec3;
  });
  let tris: [number, number, number][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let s = 0; s < sub; s++) {
    const c = new Map<string, number>(), mid = (a: number, b: number) => {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`, hit = c.get(k);
      if (hit !== undefined) return hit;
      const va = verts[a], vb = verts[b], mx = va[0] + vb[0], my = va[1] + vb[1], mz = va[2] + vb[2], l = Math.hypot(mx, my, mz) || 1;
      const id = verts.length; verts.push([mx / l, my / l, mz / l]); c.set(k, id); return id;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, d] of tris) { const ab = mid(a, b), bd = mid(b, d), da = mid(d, a); next.push([a, ab, da], [b, bd, ab], [d, da, bd], [ab, bd, da]); }
    tris = next;
  }
  return { verts, tris };
}

const makePlanes = (n: number, seed: number) => {
  const r = rng(seed), out: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) { const a = r() * 6.2831853, z = r() * 2 - 1, s = Math.sqrt(Math.max(0, 1 - z * z)); out.push([s * Math.cos(a), z, s * Math.sin(a), lerp(0.68, 1.04, r())]); }
  return out;
};

const clipP = (nx: number, ny: number, nz: number, pl: [number, number, number, number][]) => {
  let m = 1.28;
  for (let i = 0; i < pl.length; i++) { const p = pl[i], d = nx * p[0] + ny * p[1] + nz * p[2]; if (d > 0.14) m = Math.min(m, p[3] / d); }
  return m;
};

class RockBuilder {
  p: number[] = []; e: number[] = []; i: number[] = [];
  add(sub: number, off: Vec3, sc: Vec3, fn: (x: number, y: number, z: number) => [number, number, number, number]) {
    const { verts, tris } = ico(sub), base = this.p.length / 3;
    for (const [nx, ny, nz] of verts) {
      const [r, ao, st, sh] = fn(nx, ny, nz), px = off[0] + nx * r * sc[0], py = off[1] + ny * r * sc[1], pz = off[2] + nz * r * sc[2];
      const groundAO = clamp(0.42 + 0.58 * clamp((py + 0.25) / Math.max(sc[1] * 1.1, 0.4), 0, 1), 0.35, 1);
      this.p.push(px, py, pz);
      this.e.push(clamp((py + 0.3) / Math.max(sc[1] * 1.8, 0.5), 0, 1.5), ao * groundAO, st, sh);
    }
    for (const [a, b, c] of tris) this.i.push(base + a, base + b, base + c);
  }
  out(): RawMesh {
    const vc = this.p.length / 3, norm = new Float32Array(vc * 3);
    for (let k = 0; k < this.i.length; k += 3) {
      const ia = this.i[k] * 3, ib = this.i[k + 1] * 3, ic = this.i[k + 2] * 3;
      const e1x = this.p[ib] - this.p[ia], e1y = this.p[ib + 1] - this.p[ia + 1], e1z = this.p[ib + 2] - this.p[ia + 2];
      const e2x = this.p[ic] - this.p[ia], e2y = this.p[ic + 1] - this.p[ia + 1], e2z = this.p[ic + 2] - this.p[ia + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      norm[ia] += nx; norm[ia + 1] += ny; norm[ia + 2] += nz;
      norm[ib] += nx; norm[ib + 1] += ny; norm[ib + 2] += nz;
      norm[ic] += nx; norm[ic + 1] += ny; norm[ic + 2] += nz;
    }
    for (let k = 0; k < vc; k++) { const o = k * 3, l = Math.hypot(norm[o], norm[o + 1], norm[o + 2]) || 1; norm[o] /= l; norm[o + 1] /= l; norm[o + 2] /= l; }
    return { pos: new Float32Array(this.p), norm, extra: new Float32Array(this.e), idx: new Uint32Array(this.i) };
  }
}

function buildProto(kind: RockKind, mob: boolean): RawMesh {
  const b = new RockBuilder(), hi = mob ? 2 : 3, lo = mob ? 1 : 2;
  if (kind === "boulder") {
    const p1 = makePlanes(12, 1201), p2 = makePlanes(8, 1297);
    b.add(hi, [0, 0.28, 0], [1.24, 0.84, 1.05], (x, y, z) => {
      const pr = clipP(x, y, z, p1), br = fbm3(x * 2 + 2.1, y * 2 - 1.3, z * 2 + 4.2, 4), cr = ridge3(x * 3.8 - 1.4, y * 3.8 + 2.8, z * 3.8 - 0.7, 3);
      const r = lerp(pr, 0.78 + 0.34 * br + 0.16 * cr, 0.45) * (y < -0.3 ? lerp(1, 0.58, (-y - 0.3) / 0.7) : 1);
      return [r, clamp(0.42 + 0.58 * clamp((r - 0.58) / 0.55, 0, 1), 0.3, 1), y + br * 0.4, cr];
    });
    b.add(lo, [0.76, 0.1, 0.42], [0.64, 0.48, 0.58], (x, y, z) => {
      const r = lerp(clipP(x, y, z, p2), 0.8 + 0.3 * fbm3(x * 2.5, y * 2.5, z * 2.5, 3), 0.45);
      return [r, clamp(0.45 + 0.55 * (y * 0.5 + 0.5), 0.32, 1), y, 0.5];
    });
    return b.out();
  }
  if (kind === "basalt") {
    const spurs: [Vec3, Vec3, number][] = [
      [[0, 0.72, 0], [0.95, 1.35, 0.88], 2101],
      [[0.78, 0.46, 0.24], [0.74, 0.98, 0.68], 2131],
      [[-0.72, 0.42, 0.34], [0.72, 0.88, 0.64], 2179],
      [[0.14, 0.28, -0.78], [0.68, 0.72, 0.62], 2207],
      [[-0.45, 0.14, -0.56], [0.58, 0.46, 0.54], 2243]
    ];
    for (let i = 0; i < spurs.length; i++) {
      const [off, sc, sd] = spurs[i], pl = makePlanes(11, sd);
      b.add(i < 2 ? hi : lo, off, sc, (x, y, z) => {
        const pr = clipP(x, y, z, pl), cr = ridge3(x * 3.4 + sd * 0.01, y * 2.1, z * 3.4 - sd * 0.01, 4);
        const step = Math.sin(y * 8.5 + cr * 2.2) * 0.055, taper = lerp(1.12, 0.74, clamp(y * 0.5 + 0.5, 0, 1));
        const r = clamp(lerp(pr, 0.76 + 0.38 * cr, 0.42) * taper + step, 0.46, 1.32);
        return [r, clamp(0.36 + 0.64 * clamp((r - 0.52) / 0.6, 0, 1), 0.26, 1), y * 1.4 + cr * 0.3, cr];
      });
    }
    return b.out();
  }
  if (kind === "coastal") {
    const p1 = makePlanes(11, 2311), p2 = makePlanes(9, 2389);
    b.add(hi, [0, 0.24, 0], [1.48, 0.76, 1.18], (x, y, z) => {
      const pr = clipP(x, y, z, p1), pit = fbm3(x * 4.5 + 5.2, y * 4.5, z * 4.5 - 2.1, 3);
      const strata = Math.sin(y * 11 + pit * 3.5) * 0.075, cut = y < 0.05 && y > -0.45 ? -0.14 * Math.sin(((y + 0.45) / 0.5) * Math.PI) : 0;
      const r = clamp(lerp(pr, 0.82 + 0.28 * pit, 0.44) + strata + cut, 0.5, 1.36);
      return [r, clamp(0.36 + 0.64 * clamp((r - 0.56) / 0.55, 0, 1), 0.25, 1), y * 1.5 + pit * 0.4, 0.65];
    });
    b.add(lo, [-0.92, 0.08, 0.35], [0.76, 0.44, 0.68], (x, y, z) => {
      const r = lerp(clipP(x, y, z, p2), 0.82 + 0.25 * fbm3(x * 3, y * 3, z * 3, 3), 0.45);
      return [r, clamp(0.4 + 0.6 * (y * 0.5 + 0.5), 0.28, 1), y * 1.4, 0.55];
    });
    return b.out();
  }
  if (kind === "riverStone") {
    b.add(hi, [0, 0.2, 0], [1.24, 0.52, 0.92], (x, y, z) => {
      const sm = fbm3(x * 1.35 + 3.1, y * 1.35 + 0.8, z * 1.35 - 2.4, 3);
      return [0.88 + 0.22 * sm, clamp(0.56 + 0.44 * (y * 0.5 + 0.5), 0.42, 1), y * 0.8 + sm * 0.2, 0.12];
    });
    return b.out();
  }
  if (kind === "pebbleCluster") {
    const r = rng(4409), n = mob ? 7 : 11;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2831853 + r() * 0.6, d = i === 0 ? 0.06 : lerp(0.28, 1.15, Math.pow(r(), 0.72));
      const sx = lerp(0.14, 0.33, r()), sy = sx * lerp(0.42, 0.66, r()), sz = sx * lerp(0.72, 1.15, r()), sd = r() * 19;
      b.add(lo, [Math.cos(a) * d, sy * 0.42, Math.sin(a) * d], [sx, sy, sz], (x, y, z) => {
        const v = fbm3(x * 2.1 + sd, y * 2.1, z * 2.1 - sd, 2);
        return [0.84 + 0.26 * v, clamp(0.52 + 0.48 * (y * 0.5 + 0.5), 0.38, 1), v, 0.2];
      });
    }
    return b.out();
  }
  if (kind === "cliffOutcrop") {
    const p1 = makePlanes(14, 5519), p2 = makePlanes(10, 6617);
    b.add(hi, [0, 0.9, 0], [1.75, 1.62, 1.26], (x, y, z) => {
      const pr = clipP(x, y, z, p1), rg = ridge3(x * 2.8 + 1.2, y * 2.2 - 3.1, z * 2.8 + 0.9, 4);
      const r = clamp(lerp(pr, 0.76 + 0.42 * rg, 0.46) + Math.sin(y * 12 + rg * 2.6) * 0.065, 0.48, 1.44);
      return [r, clamp(0.32 + 0.68 * clamp((r - 0.55) / 0.65, 0, 1), 0.24, 1), y * 1.8 + rg * 0.35, rg];
    });
    b.add(lo, [1.22, 0.44, 0.34], [1.14, 0.92, 0.96], (x, y, z) => {
      const rg = ridge3(x * 3.1 - 2.2, y * 2.6, z * 3.1 + 4.1, 3);
      return [clamp(lerp(clipP(x, y, z, p2), 0.8 + 0.34 * rg, 0.48), 0.52, 1.34), clamp(0.36 + 0.64 * (y * 0.5 + 0.5), 0.26, 1), y * 1.5, rg];
    });
    return b.out();
  }
  const p = makePlanes(10, 7723);
  b.add(hi, [0, 0.26, 0], [1.3, 0.76, 1.12], (x, y, z) => {
    const sf = fbm3(x * 2.3 - 3.4, y * 2.3 + 1.9, z * 2.3 + 2.7, 4);
    const r = lerp(clipP(x, y, z, p), 0.82 + 0.3 * sf, 0.55) * (y < -0.3 ? lerp(1, 0.62, (-y - 0.3) / 0.7) : 1);
    return [r, clamp(0.38 + 0.62 * clamp((r - 0.6) / 0.5, 0, 1), 0.28, 1), y + sf * 0.4, 0.38];
  });
  return b.out();
}

function makeRockTextures(gl: WebGL2RenderingContext, mob: boolean, extA: EXT_texture_filter_anisotropic | null, maxA: number) {
  const S = mob ? 256 : 512, mask = S - 1, H = new Float32Array(S * S), C = new Float32Array(S * S);
  const tbl = new Float32Array(64 * 64), r = rng(7331);
  for (let i = 0; i < tbl.length; i++) tbl[i] = r();
  const tNoise = (u: number, v: number, freq: number) => {
    const x = u * freq, y = v * freq, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), fm = freq - 1;
    const at = (a: number, b: number) => tbl[((b & fm) & 63) * 64 + ((a & fm) & 63)];
    return lerp(lerp(at(ix, iy), at(ix + 1, iy), sx), lerp(at(ix, iy + 1), at(ix + 1, iy + 1), sx), sy);
  };
  const vG = 8, vx = new Float32Array(vG * vG), vy = new Float32Array(vG * vG);
  for (let i = 0; i < vG * vG; i++) { vx[i] = r(); vy[i] = r(); }

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const n = 0.48 * tNoise(u, v, 4) + 0.27 * tNoise(u, v, 8) + 0.15 * tNoise(u, v, 16) + 0.1 * tNoise(u, v, 32);
      const px = u * vG + (n - 0.5) * 0.85, py = v * vG + (tNoise(u + 0.37, v + 0.61, 8) - 0.5) * 0.85;
      const cx = Math.floor(px), cy = Math.floor(py);
      let d1 = 9, d2 = 9;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const gx = (cx + i) & 7, gy = (cy + j) & 7, idx = gy * vG + gx;
        const d = Math.hypot(cx + i + vx[idx] - px, cy + j + vy[idx] - py);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      const edge = clamp((d2 - d1) * 5.2, 0, 1);
      const crack = 1 - edge * edge * (3 - 2 * edge);
      const strata = 0.5 + 0.5 * Math.sin((v * 5 + n * 1.4) * 6.2831853);
      const micro = tNoise(u + 0.19, v + 0.43, 64);
      const id = y * S + x;
      C[id] = crack;
      H[id] = clamp(n * 0.52 + strata * 0.16 + micro * 0.16 + (1 - crack) * 0.22 - crack * 0.26, 0, 1);
    }
  }

  const albBytes = new Uint8Array(S * S * 4), nrmBytes = new Uint8Array(S * S * 4);
  const str = mob ? 3.2 : 4.6;
  for (let y = 0; y < S; y++) {
    const ym = ((y - 1) & mask) * S, yc = y * S, yp = ((y + 1) & mask) * S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1) & mask, xp = (x + 1) & mask, id = yc + x, o = id * 4;
      const dx = (H[yc + xp] - H[yc + xm]) * str, dy = (H[yp + x] - H[ym + x]) * str, inv = 1 / Math.hypot(dx, dy, 1);
      nrmBytes[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      nrmBytes[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      nrmBytes[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrmBytes[o + 3] = Math.round(H[id] * 255);

      const spk = h3(x * 0.73, y * 0.73, 1.3), crack = C[id];
      const base = clamp(0.46 + (H[id] - 0.5) * 0.58 + (spk - 0.5) * 0.18 - crack * 0.32, 0.08, 0.96);
      const warm = (spk - 0.5) * 0.06;
      albBytes[o] = Math.round(clamp(base + warm, 0, 1) * 255);
      albBytes[o + 1] = Math.round(clamp(base, 0, 1) * 255);
      albBytes[o + 2] = Math.round(clamp(base - warm, 0, 1) * 255);
      albBytes[o + 3] = Math.round(clamp(1 - crack * 0.85, 0.1, 1) * 255);
    }
  }

  const upload = (bytes: Uint8Array) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (extA) gl.texParameterf(gl.TEXTURE_2D, extA.TEXTURE_MAX_ANISOTROPY_EXT, maxA);
    return t;
  };
  return { albTex: upload(albBytes), nrmTex: upload(nrmBytes) };
}

const ROCK_VS = `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;layout(location=1)in vec3 aNorm;layout(location=2)in vec4 aEx;
layout(location=3)in vec4 aPY;layout(location=4)in vec4 aSP;layout(location=5)in vec4 aSt;
uniform mat4 uVP;
out vec3 vW,vN;out vec4 vEx,vSt;
void main(){
  vec3 sc=max(aSP.xyz,vec3(0.01)),lp=aPos*sc,ln=normalize(aNorm/sc);
  float cp=cos(aSP.w),sp=sin(aSP.w),cy=cos(aPY.w),sy=sin(aPY.w);
  vec3 pp=vec3(lp.x,lp.y*cp-lp.z*sp,lp.y*sp+lp.z*cp),pn=vec3(ln.x,ln.y*cp-ln.z*sp,ln.y*sp+ln.z*cp);
  vW=aPY.xyz+vec3(pp.x*cy-pp.z*sy,pp.y,pp.x*sy+pp.z*cy);
  vN=normalize(vec3(pn.x*cy-pn.z*sy,pn.y,pn.x*sy+pn.z*cy));
  vEx=aEx;vSt=aSt;gl_Position=uVP*vec4(vW,1.);}`;

const makeRockFS = (pomSteps: number, shSteps: number) => `#version 300 es
${SKY_COMMON_GLSL}
uniform sampler2D uAlbTex,uNrmTex;
uniform vec3 uDark,uLight,uVein,uMoss;
uniform float uRough,uStrata,uMossB,uBump,uTexSc,uWaterLevel;
in vec3 vW,vN;in vec4 vEx,vSt;out vec4 fragColor;

vec2 domUV(vec3 p,vec3 abN){return abN.y>=abN.x&&abN.y>=abN.z?p.xz:abN.x>=abN.z?p.zy:p.xy;}

vec3 traceRockRelief(vec3 p,vec3 bN,vec3 abN,vec3 V,float dist){
  if(dist>32.)return p;
  float fade=1.-smoothstep(14.,32.,dist),nv=max(dot(bN,V),0.24);
  vec3 stepP=(V-bN*dot(V,bN))*(0.052*uBump*fade/(nv*${pomSteps}.0));
  float layerH=1.,curH=textureLod(uNrmTex,domUV(p,abN),0.).a,prevH=curH;
  vec3 curP=p,prevP=p;
  for(int i=0;i<${pomSteps};i++){
    if(curH>=layerH)break;
    prevP=curP;prevH=curH;curP-=stepP;layerH-=1./${pomSteps}.0;
    curH=textureLod(uNrmTex,domUV(curP,abN),0.).a;
  }
  float aD=curH-layerH,bD=prevH-(layerH+1./${pomSteps}.0);
  return mix(curP,prevP,clamp(aD/max(aD-bD,1e-4),0.,1.));
}

float traceRockSelfShadow(vec3 p,vec3 bN,vec3 abN,vec3 L,float h0,float dist){
  if(dist>36.||dot(bN,L)<=0.04)return 1.;
  float fade=1.-smoothstep(16.,36.,dist),nl=max(dot(bN,L),0.2);
  vec3 stepP=(L-bN*dot(L,bN))*(0.062*uBump/nl);
  float sh=1.,hRay=h0+0.04;
  for(int i=1;i<=${shSteps};i++){
    float fi=float(i)/${shSteps}.0;
    float diff=textureLod(uNrmTex,domUV(p+stepP*fi,abN),0.).a-(hRay+fi*0.42);
    if(diff>0.)sh=min(sh,1.-clamp(diff*3.0,0.,0.78));
  }
  return mix(1.,sh,fade);
}

float oren(vec3 n,vec3 l,vec3 v,float sig){
  float nl=max(dot(n,l),0.),nv=max(dot(n,v),0.04),s2=sig*sig,A=1.-0.5*s2/(s2+0.33),B=0.45*s2/(s2+0.09);
  vec3 lp=l-n*nl,vp=v-n*nv;float cp=dot(lp,vp)/max(length(lp)*length(vp),1e-4);
  return nl*(A+B*max(0.,cp)*sqrt(max(1.-min(nl,nv)*min(nl,nv),0.))*sqrt(max(1.-max(nl,nv)*max(nl,nv),0.))/max(max(nl,nv),0.04));
}

void main(){
  vec3 bN=normalize(vN),abN=abs(bN),cv=uCamPos-vW;float dist=length(cv);vec3 V=cv/max(dist,1e-4);
  vec3 w=pow(abN,vec3(4.));w/=max(w.x+w.y+w.z,1e-4);
  vec3 p0=vW*uTexSc+vec3(vSt.w*17.3,vSt.w*9.1,-vSt.w*13.7);
  vec3 p=traceRockRelief(p0,bN,abN,V,dist);

  vec4 aX=texture(uAlbTex,p.zy),aY=texture(uAlbTex,p.xz),aZ=texture(uAlbTex,p.xy);
  vec4 nX=texture(uNrmTex,p.zy),nY=texture(uNrmTex,p.xz),nZ=texture(uNrmTex,p.xy);
  vec4 albS=aX*w.x+aY*w.y+aZ*w.z;
  vec4 a2=dist<45.?texture(uAlbTex,domUV(p,abN)*2.7+0.37):albS;
  float hS=nX.a*w.x+nY.a*w.y+nZ.a*w.z,cav=clamp(albS.a*(0.65+0.35*a2.a),0.15,1.);
  float bStr=uBump*(1.-smoothstep(18.,110.,dist)*0.75);
  vec3 tX=(nX.xyz*2.-1.)*vec3(bStr,bStr,1.),tY=(nY.xyz*2.-1.)*vec3(bStr,bStr,1.),tZ=(nZ.xyz*2.-1.)*vec3(bStr,bStr,1.);
  vec3 N=normalize(vec3(bN.x,tX.y+bN.y,tX.x+bN.z)*w.x+vec3(tY.x+bN.x,bN.y,tY.y+bN.z)*w.y+vec3(tZ.x+bN.x,tZ.y+bN.y,bN.z)*w.z);

  float tone=clamp(albS.r*0.62+a2.r*0.24+(0.5+0.5*sin(vEx.z*uStrata+hS*3.8))*0.14,0.,1.);
  vec3 alb=mix(uDark,uLight,tone)*mix(vec3(0.86,0.88,0.90),vec3(1.14,1.10,1.04),vSt.x);
  float vein=smoothstep(0.86,0.97,abs(sin((p.x*1.7+p.y*2.3-p.z*1.3)*2.2+hS*4.2)))*smoothstep(0.45,0.85,albS.a);
  alb=mix(alb,uVein,vein*0.32)*(0.55+0.45*cav);

  float tideW=1.-smoothstep(uWaterLevel-0.15,uWaterLevel+0.9+0.1*sin(uTime*1.3+vW.x*0.12),vW.y);
  float wet=clamp(max(vSt.z,max(tideW,uRain*0.82)),0.,1.);
  float above=smoothstep(uWaterLevel+0.7,uWaterLevel+2.4,vW.y);
  float mossM=clamp(smoothstep(0.38,0.86,N.y)*smoothstep(0.35,0.72,1.-cav*0.45+noise(vW.xz*0.65)*0.55)*uMossB*vSt.y*above,0.,0.9);
  alb=mix(alb,uMoss*(0.72+0.55*a2.r),mossM);
  alb=mix(alb,vec3(0.035,0.08,0.035),smoothstep(uWaterLevel+0.45,uWaterLevel-0.25,vW.y)*smoothstep(0.35,0.78,hS)*0.55);
  alb=pow(max(alb,vec3(0.005)),vec3(1.+0.52*wet*(1.-0.5*mossM)));

  vec3 L=uSun.y>-0.03?uSun:uMoon,E=uSun.y>-0.03?sunColor()*3.15:moonColor()*2.25;
  float rEff=clamp(mix(uRough,0.92,mossM)*(1.-0.68*wet),0.16,0.95);
  float microSh=traceRockSelfShadow(p,bN,abN,L,hS,dist);
  float diff=oren(N,L,V,rEff)*microSh,ao=clamp(vEx.y*(0.52+0.48*cav),0.24,1.);
  vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(N.x,0.14,N.z))),0.46)*0.68+vec3(0.10,0.09,0.065)*max(0.,-N.y)*0.55;
  vec3 H=normalize(L+V);float f0=mix(0.04,0.02,wet),F=f0+(1.-f0)*pow(1.-max(dot(V,H),0.),5.);
  float spec=pow(max(dot(N,H),0.),mix(96.,10.,rEff*rEff))*F*(0.04+0.95*wet)*max(dot(N,L),0.)*microSh;

  vec3 wetRefl=vec3(0.);
  if(wet>0.04){
    vec3 R=reflect(-V,N);R.y=max(R.y,0.01);
    float Fv=f0+(1.-f0)*pow(1.-max(dot(N,V),0.),5.);
    wetRefl=clearSky(normalize(R))*Fv*wet*(1.-mossM*0.8)*ao*0.72;
  }

  vec3 col=alb*(E*diff*(0.4+0.6*ao)+amb*ao)+E*spec+wetRefl;
  float fogD=mix(4200.,780.,clamp(uRain+uTurb*4.5,0.,1.));
  col=mix(col,clearSky(normalize(vec3(-V.x,0.008,-V.z))),1.-exp(-pow(dist/fogD,1.38)));
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);}`;

export class RockSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  waterLevel: number;
  raytrace = true;
  private readonly pRock: GLProgram;
  private readonly albTex: WebGLTexture;
  private readonly nrmTex: WebGLTexture;
  private readonly batches = new Map<RockKind, Batch>();
  private dirty = false;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: RockSystemOptions = {}) {
    this.gl = gl; this.sky = sky; this.waterLevel = options.waterLevel ?? 0;
    const mob = options.isMobile ?? false;
    const extA = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    const maxA = extA ? Math.min(8, gl.getParameter(extA.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;
    this.pRock = makeProgram(gl, ROCK_VS, makeRockFS(mob ? 3 : 4, mob ? 2 : 3));
    const { albTex, nrmTex } = makeRockTextures(gl, mob, extA, maxA);
    this.albTex = albTex; this.nrmTex = nrmTex;
    for (const kind of ROCK_KINDS) {
      this.batches.set(kind, { kind, spec: SPECS[kind], gpu: this.makeGPU(buildProto(kind, mob)), instances: [] });
    }
  }

  private makeGPU(m: RawMesh): GPU {
    const gl = this.gl, vao = gl.createVertexArray()!, bufs: WebGLBuffer[] = [];
    gl.bindVertexArray(vao);
    const st = (loc: number, d: Float32Array, sz: number) => {
      const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
    };
    st(0, m.pos, 3); st(1, m.norm, 3); st(2, m.extra, 4);
    const dy = (loc: number) => {
      const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, 16, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1); return b;
    };
    const pBuf = dy(3), sBuf = dy(4), stBuf = dy(5), ib = gl.createBuffer()!;
    bufs.push(ib); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, bufs, pBuf, sBuf, stBuf, iCount: m.idx.length, n: 0 };
  }

  addRock(inst: RockInstance): void { const b = this.batches.get(inst.kind); if (b) { b.instances.push(inst); this.dirty = true; } }
  addRocks(list: RockInstance[]): void { for (const r of list) this.addRock(r); }
  clear(): void { for (const b of this.batches.values()) { b.instances.length = 0; b.gpu.n = 0; } this.dirty = false; }
  getTotalRockCount(): number { let t = 0; for (const b of this.batches.values()) t += b.instances.length; return t; }

  build(): void {
    const gl = this.gl, r = rng(9127);
    for (const b of this.batches.values()) {
      const n = b.instances.length; b.gpu.n = n;
      if (n === 0) continue;
      const pD = new Float32Array(n * 4), sD = new Float32Array(n * 4), stD = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const o = b.instances[i], sc = o.scale ?? 1;
        pD.set([o.x, o.y, o.z, o.yaw ?? r() * 6.2831853], i * 4);
        sD.set([o.scaleX ?? sc, o.scaleY ?? sc, o.scaleZ ?? sc, o.pitch ?? (r() - 0.5) * 0.24], i * 4);
        stD.set([o.hue ?? r(), o.moss ?? lerp(0.55, 1, r()), o.wetness ?? 0, o.seed ?? r()], i * 4);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.pBuf); gl.bufferData(gl.ARRAY_BUFFER, pD, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.sBuf); gl.bufferData(gl.ARRAY_BUFFER, sD, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.stBuf); gl.bufferData(gl.ARRAY_BUFFER, stD, gl.STATIC_DRAW);
    }
    this.dirty = false;
  }

  render(cam: CameraBasis, matVP: Float32Array): void {
    if (this.dirty) this.build();
    const gl = this.gl, u = this.pRock.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.pRock.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform1f(u.uWaterLevel, this.waterLevel);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.albTex); gl.uniform1i(u.uAlbTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.nrmTex); gl.uniform1i(u.uNrmTex, 1);

    for (const b of this.batches.values()) {
      if (b.gpu.n === 0) continue;
      const sp = b.spec;
      gl.uniform3fv(u.uDark, sp.dark); gl.uniform3fv(u.uLight, sp.light);
      gl.uniform3fv(u.uVein, sp.vein); gl.uniform3fv(u.uMoss, sp.moss);
      gl.uniform1f(u.uRough, sp.rough); gl.uniform1f(u.uStrata, sp.strata);
      gl.uniform1f(u.uMossB, sp.mossB); gl.uniform1f(u.uBump, sp.bump); gl.uniform1f(u.uTexSc, sp.texSc);
      gl.bindVertexArray(b.gpu.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.gpu.iCount, gl.UNSIGNED_INT, 0, b.gpu.n);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.pRock.p); gl.deleteTexture(this.albTex); gl.deleteTexture(this.nrmTex);
    for (const b of this.batches.values()) { gl.deleteVertexArray(b.gpu.vao); b.gpu.bufs.forEach(x => gl.deleteBuffer(x)); }
  }
}

export function populateSampleRocks(rocks: RockSystem, sampleHeight: (x: number, z: number) => number, ox = 0, oz = 0): void {
  const s: [RockKind, number, number, number, number, number?, number?][] = [
    ["cliffOutcrop", -10, -8, 1.8, 0.4, 0.85], ["basalt", 11, -6, 1.35, 1.1, 0.4, 0.4],
    ["coastal", 8, 9, 1.4, 2.1, 0.3, 0.65], ["boulder", -4, 4, 1.15, 0.8, 0.5],
    ["mossRock", -7, 6, 1.1, 1.9, 1.0], ["riverStone", 2, 7, 0.85, 0.3, 0.2, 0.5],
    ["riverStone", 3.4, 6.2, 0.58, 2.4, 0.2, 0.6], ["pebbleCluster", 5, 10, 1.2, 0.7], ["pebbleCluster", -2, 8, 1.05, 2.2]
  ];
  for (const [kind, dx, dz, scale, yaw, moss, wetness] of s) {
    const wx = ox + dx, wz = oz + dz;
    rocks.addRock({ kind, x: wx, y: sampleHeight(wx, wz) - 0.12 * scale, z: wz, scale, yaw, moss, wetness });
  }
  rocks.build();
}
