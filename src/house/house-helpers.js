export function parseHouseShaders(raw) {
  const get = tag => {
    const m = raw.split(`// @PASS:${tag}`)[1];
    return (m ? m.split("// @PASS:")[0] : "").trim();
  };
  return {
    VS: get("VS"),
    DEPTH: get("DEPTH"),
    FS: get("FS"),
    POOL_VS: get("POOL_VS"),
    POOL_FS: get("POOL_FS")
  };
}

export class MeshBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.col = [];
    this.idx = [];
  }

  addBox(w, h, d, cx, cy, cz, rgb, rough = 0.75, rotX = 0, rotZ = 0) {
    const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
    const cxR = Math.cos(rotX), sxR = Math.sin(rotX);
    const czR = Math.cos(rotZ), szR = Math.sin(rotZ);
    const rot = (x, y, z) => {
      const y1 = y * cxR - z * sxR, z1 = y * sxR + z * cxR;
      return [x * czR - y1 * szR, x * szR + y1 * czR, z1];
    };

    const faces = [
      { n: [1, 0, 0],  v: [[hx,-hy,-hz],[hx,hy,-hz],[hx,hy,hz],[hx,-hy,hz]] },
      { n: [-1, 0, 0], v: [[-hx,-hy,hz],[-hx,hy,hz],[-hx,hy,-hz],[-hx,-hy,-hz]] },
      { n: [0, 1, 0],  v: [[-hx,hy,-hz],[-hx,hy,hz],[hx,hy,hz],[hx,hy,-hz]] },
      { n: [0, -1, 0], v: [[-hx,-hy,hz],[-hx,-hy,-hz],[hx,-hy,-hz],[hx,-hy,hz]] },
      { n: [0, 0, 1],  v: [[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz]] },
      { n: [0, 0, -1], v: [[hx,-hy,-hz],[-hx,-hy,-hz],[-hx,hy,-hz],[hx,hy,-hz]] }
    ];

    for (const f of faces) {
      const base = this.pos.length / 3;
      const rn = rot(f.n[0], f.n[1], f.n[2]);
      for (const p of f.v) {
        const rp = rot(p[0], p[1], p[2]);
        this.pos.push(cx + rp[0], cy + rp[1], cz + rp[2]);
        this.norm.push(rn[0], rn[1], rn[2]);
        this.col.push(rgb[0], rgb[1], rgb[2], rough);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  addSphere(r, cx, cy, cz, rgb, matRough, seg = 10) {
    for (let lat = 0; lat < seg; lat++) {
      const t0 = (lat / seg) * Math.PI, t1 = ((lat + 1) / seg) * Math.PI;
      for (let lon = 0; lon < seg * 2; lon++) {
        const p0 = (lon / (seg * 2)) * Math.PI * 2, p1 = ((lon + 1) / (seg * 2)) * Math.PI * 2;
        const pt = (t, p) => [Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p)];
        const pts = [pt(t0, p0), pt(t1, p0), pt(t1, p1), pt(t0, p1)];
        const base = this.pos.length / 3;
        for (const n of pts) {
          this.pos.push(cx + n[0] * r, cy + n[1] * r, cz + n[2] * r);
          this.norm.push(n[0], n[1], n[2]);
          this.col.push(rgb[0], rgb[1], rgb[2], matRough);
        }
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  addCone(r, h, cx, cy, cz, rgb, matRough, seg = 12) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const base = this.pos.length / 3;
      const p0 = [cx, cy + h * 0.5, cz];
      const p1 = [cx + Math.cos(a0) * r, cy - h * 0.5, cz + Math.sin(a0) * r];
      const p2 = [cx + Math.cos(a1) * r, cy - h * 0.5, cz + Math.sin(a1) * r];
      const am = (a0 + a1) * 0.5;
      const nx = Math.cos(am), ny = r / h, nz = Math.sin(am), nl = Math.hypot(nx, ny, nz);
      for (const p of [p0, p1, p2]) {
        this.pos.push(p[0], p[1], p[2]);
        this.norm.push(nx / nl, ny / nl, nz / nl);
        this.col.push(rgb[0], rgb[1], rgb[2], matRough);
      }
      this.idx.push(base, base + 1, base + 2);
    }
  }

  addWindowFrame(w, h, cx, cy, cz, isZ = true) {
    const f = 0.08, d = 0.24;
    if (isZ) {
      this.addBox(w, f, d, cx, cy + h * 0.5, cz, PAL.metal, 6.26);
      this.addBox(w, f, d, cx, cy - h * 0.5, cz, PAL.metal, 6.26);
      this.addBox(f, h, d, cx - w * 0.5, cy, cz, PAL.metal, 6.26);
      this.addBox(f, h, d, cx + w * 0.5, cy, cz, PAL.metal, 6.26);
      this.addBox(0.06, h, 0.14, cx, cy, cz, PAL.metal, 6.26);
    }
  }

  finish() {
    return {
      pos: new Float32Array(this.pos),
      norm: new Float32Array(this.norm),
      col: new Float32Array(this.col),
      idx: new Uint32Array(this.idx)
    };
  }
}

export function buildPoolGrid(w, d, sx = 24, sz = 36) {
  const pos = [], idx = [];
  for (let z = 0; z <= sz; z++) {
    for (let x = 0; x <= sx; x++) {
      pos.push((x / sx - 0.5) * w, 0, (z / sz - 0.5) * d);
    }
  }
  const stride = sx + 1;
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      const a = z * stride + x, b = a + 1, c = a + stride, d0 = c + 1;
      idx.push(a, c, b, b, c, d0);
    }
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

export const PAL = {
  stucco:   [0.94, 0.93, 0.90],
  concrete: [0.58, 0.60, 0.63],
  oak:      [0.66, 0.48, 0.31],
  walnut:   [0.36, 0.25, 0.17],
  marble:   [0.95, 0.95, 0.93],
  metal:    [0.15, 0.17, 0.21],
  brass:    [0.85, 0.71, 0.29],
  sofa:     [0.86, 0.84, 0.80],
  rug:      [0.65, 0.68, 0.72],
  accent:   [0.23, 0.30, 0.40],
  bedding:  [0.97, 0.98, 1.00],
  glass:    [0.72, 0.86, 1.00],
  frosted:  [0.88, 0.94, 1.00],
  mirror:   [0.92, 0.96, 1.00],
  poolTile: [0.08, 0.44, 0.58],
  foliage:  [0.24, 0.44, 0.20],
  pink:     [0.95, 0.45, 0.71],
  flame:    [1.00, 0.48, 0.08],
  lamp:     [1.00, 0.94, 0.82],
  cyan:     [0.22, 0.74, 0.97],
  red:      [0.94, 0.27, 0.27],
  green:    [0.13, 0.77, 0.37],
  yellow:   [0.98, 0.80, 0.08],
  blind:    [0.90, 0.89, 0.86],
  steam:    [0.92, 0.95, 0.98]
};

export function buildHouseMeshes() {
  const opaque = new MeshBuilder();
  const glass = new MeshBuilder();

  // --- A. FOUNDATION, PATHWAY, PLANTERS, POOLSIDE, BBQ ---
  opaque.addBox(12.6, 1.8, 10.6, 0, -0.9, 0, PAL.concrete, 4.82);
  opaque.addBox(11.8, 0.08, 9.8, 0, 0.04, 0, PAL.oak, 1.38);

  for (let i = 0; i < 6; i++) {
    opaque.addBox(1.8, 0.08, 0.95, -0.9, -0.02, 5.9 + i * 1.25, PAL.concrete, 4.82);
  }
  [1, 3, 5].forEach(i => {
    const z = 5.9 + i * 1.25;
    opaque.addBox(0.08, 0.7, 0.08, 0.3, 0.35, z, PAL.metal, 6.28);
    opaque.addBox(0.2, 0.18, 0.2, 0.3, 0.77, z, PAL.lamp, 9.10);
  });

  opaque.addBox(3.2, 0.45, 0.8, 3.2, 0.22, 5.6, PAL.concrete, 4.82);
  for (let sx = 2.0; sx <= 4.4; sx += 0.8) {
    opaque.addSphere(0.34, sx, 0.66, 5.6, PAL.foliage, 0.86, 10);
  }

  // Pool Basin, Marble Coping & 2 Sun Loungers
  opaque.addBox(4.3, 0.45, 6.6, 9.4, -0.25, 0.3, PAL.poolTile, 0.35);
  opaque.addBox(0.32, 0.32, 6.7, 7.42, 0.04, 0.3, PAL.marble, 3.14);
  opaque.addBox(0.32, 0.32, 6.7, 11.38, 0.04, 0.3, PAL.marble, 3.14);
  opaque.addBox(4.28, 0.32, 0.32, 9.4, 0.04, -2.92, PAL.marble, 3.14);
  opaque.addBox(4.28, 0.32, 0.32, 9.4, 0.04, 3.52, PAL.marble, 3.14);

  [-1.0, 1.5].forEach(lz => {
    opaque.addBox(1.65, 0.12, 0.72, 6.9, 0.18, lz, PAL.metal, 6.28);
    opaque.addBox(1.60, 0.08, 0.68, 6.9, 0.27, lz, PAL.sofa, 5.88);
    opaque.addBox(0.55, 0.08, 0.68, 6.28, 0.45, lz, PAL.sofa, 5.88, 0, -0.45);
  });

  // Rear Wooden Patio Deck, Awning Housing & BBQ Grill
  // 3D Fireplace: charred logs, glowing ember bed & layered 3D flame cones
  opaque.addBox(0.14, 0.12, 0.62, 5.36, 0.56, -0.30, PAL.walnut, 2.85, 0.08, 0.12);
  opaque.addBox(0.12, 0.11, 0.58, 5.44, 0.58, -0.32, PAL.walnut, 2.85, -0.14, -0.18);
  opaque.addBox(0.11, 0.10, 0.50, 5.32, 0.62, -0.26, PAL.metal, 4.92, 0.22, -0.10);
  opaque.addBox(0.24, 0.05, 0.64, 0.0, -0.14, 0.0, PAL.flame, 8.15);
  opaque.addCone(0.11, 0.34,  0.00,  0.02,  0.00, PAL.flame, 8.20, 14);
  opaque.addCone(0.09, 0.28,  0.03, -0.01, -0.18, PAL.flame, 8.20, 12);
  opaque.addCone(0.09, 0.30, -0.02,  0.00,  0.17, PAL.flame, 8.20, 12);
  opaque.addCone(0.07, 0.22, -0.04, -0.04, -0.08, PAL.flame, 8.20, 10);
  opaque.addCone(0.07, 0.24,  0.04, -0.03,  0.09, PAL.flame, 8.20, 10);
  opaque.addCone(0.06, 0.18,  0.01, -0.05, -0.27, PAL.flame, 8.20, 10);
  opaque.addCone(0.06, 0.19, -0.01, -0.05,  0.26, PAL.flame, 8.20, 10);
  opaque.addSphere(0.08, 0.00, -0.09,  0.00, PAL.flame, 8.18, 8);
  opaque.addSphere(0.07, 0.02, -0.10, -0.15, PAL.flame, 8.18, 8);
  opaque.addSphere(0.07, -0.02, -0.10, 0.15, PAL.flame, 8.18, 8);
  opaque.addBox(4.4, 0.16, 0.18, -2.6, 3.05, -5.15, PAL.metal, 6.28);
  opaque.addBox(1.1, 0.88, 0.65, -5.1, 0.44, -6.8, PAL.metal, 6.28);
  opaque.addBox(0.96, 0.05, 0.52, -5.1, 0.90, -6.8, PAL.metal, 6.28);

  // --- B. GROUND FLOOR WALLS (Y = 0..3.4) ---
  const wH = 3.4, wT = 0.25;
  opaque.addBox(4.45, wH, wT, -3.775, wH / 2, 5.0, PAL.stucco, 0.82);
  opaque.addBox(1.3, 0.95, wT, -0.9, 2.925, 5.0, PAL.stucco, 0.82);
  opaque.addBox(1.15, wH, wT, 0.325, wH / 2, 5.0, PAL.stucco, 0.82);
  opaque.addBox(3.8, 0.6, wT, 2.8, 0.3, 5.0, PAL.stucco, 0.82);
  opaque.addBox(3.8, 0.6, wT, 2.8, 3.1, 5.0, PAL.stucco, 0.82);
  opaque.addBox(1.3, wH, wT, 5.35, wH / 2, 5.0, PAL.stucco, 0.82);
  glass.addBox(3.75, 2.15, 0.04, 2.8, 1.7, 5.0, PAL.glass, 0.08);
  opaque.addWindowFrame(3.8, 2.2, 2.8, 1.7, 5.0);
  opaque.addWindowFrame(3.4, 1.6, 3.1, 1.9, -5.0);
  opaque.addWindowFrame(4.0, 2.2, 2.8, 4.95, 5.0);
  opaque.addWindowFrame(3.4, 1.7, 2.9, 5.1, -5.0);
  opaque.addBox(0.08, 2.48, 0.28, -1.52, 1.24, 5.0, PAL.metal, 6.28);
  opaque.addBox(0.08, 2.48, 0.28, -0.28, 1.24, 5.0, PAL.metal, 6.28);
  opaque.addBox(1.32, 0.08, 0.28, -0.9, 2.45, 5.0, PAL.metal, 6.28);

  opaque.addBox(1.4, wH, wT, -5.3, wH / 2, -5.0, PAL.stucco, 0.82);
  opaque.addBox(4.0, 0.8, wT, -2.6, 3.0, -5.0, PAL.stucco, 0.82);
  opaque.addBox(2.0, wH, wT, 0.4, wH / 2, -5.0, PAL.stucco, 0.82);
  opaque.addBox(3.4, 1.1, wT, 3.1, 0.55, -5.0, PAL.stucco, 0.82);
  opaque.addBox(3.4, 0.7, wT, 3.1, 3.05, -5.0, PAL.stucco, 0.82);
  opaque.addBox(1.2, wH, wT, 5.4, wH / 2, -5.0, PAL.stucco, 0.82);
  glass.addBox(3.35, 1.55, 0.04, 3.1, 1.9, -5.0, PAL.glass, 0.08);

  opaque.addBox(wT, wH * 2, 10.25, -6.0, wH, 0, PAL.stucco, 0.82);
  opaque.addBox(0.08, wH * 2 - 0.4, 3.2, -6.14, wH, 2.2, PAL.walnut, 2.36);
  opaque.addBox(wT, wH * 2, 10.25, 6.0, wH, 0, PAL.stucco, 0.82);

  // --- C. LIVING ROOM ---
  opaque.addBox(3.8, 0.03, 2.8, 2.8, 0.09, 1.8, PAL.rug, 5.92);
  // Detailed L-Shaped Modern Sofa (walnut plinth, legs, armrests, segmented cushions, angled pillows)
  opaque.addBox(0.98, 0.10, 2.86, 1.60, 0.16, 1.80, PAL.walnut, 2.36);
  opaque.addBox(1.58, 0.10, 0.96, 2.26, 0.16, 2.74, PAL.walnut, 2.36);
  for (const [lx, lz] of [[1.18,0.45],[2.02,0.45],[1.18,3.15],[2.98,2.34],[2.98,3.15]]) {
    opaque.addBox(0.06, 0.12, 0.06, lx, 0.08, lz, PAL.metal, 6.28);
  }
  // Segmented seat cushions
  for (const cz of [0.88, 1.80, 2.72]) {
    opaque.addBox(0.86, 0.22, 0.86, 1.65, 0.32, cz, PAL.sofa, 5.88);
  }
  opaque.addBox(0.90, 0.22, 0.86, 2.56, 0.32, 2.72, PAL.sofa, 5.88);
  // Backrest frame + angled plush back cushions + armrests
  opaque.addBox(0.16, 0.62, 2.86, 1.18, 0.50, 1.80, PAL.sofa, 5.88);
  opaque.addBox(0.98, 0.44, 0.18, 1.60, 0.42, 0.44, PAL.sofa, 5.88);
  opaque.addBox(0.18, 0.44, 0.96, 3.04, 0.42, 2.74, PAL.sofa, 5.88);
  for (const cz of [0.90, 1.80, 2.70]) {
    opaque.addBox(0.18, 0.42, 0.84, 1.32, 0.60, cz, PAL.sofa, 5.88, 0, -0.14);
  }
  // Angled throw pillows
  opaque.addBox(0.12, 0.34, 0.38, 1.44, 0.58, 0.78, PAL.accent, 5.85, 0.18, -0.24);
  opaque.addBox(0.12, 0.34, 0.38, 1.44, 0.58, 2.82, PAL.accent, 5.85, -0.18, -0.24);
  opaque.addBox(0.36, 0.32, 0.12, 2.78, 0.56, 2.94, PAL.accent, 5.85, 0.22, 0.12);

  opaque.addBox(1.1, 0.06, 1.5, 3.3, 0.44, 1.5, PAL.marble, 3.14);
  opaque.addBox(0.9, 0.38, 0.08, 3.3, 0.22, 0.95, PAL.walnut, 2.36);
  opaque.addBox(0.9, 0.38, 0.08, 3.3, 0.22, 2.05, PAL.walnut, 2.36);

  opaque.addBox(0.48, 0.42, 2.6, 5.62, 0.36, 1.8, PAL.walnut, 2.36);
  opaque.addBox(0.06, 1.15, 2.0, 5.82, 1.55, 1.8, PAL.metal, 6.28);
  opaque.addBox(0.24, 0.38, 0.24, 5.6, 0.76, 2.9, PAL.metal, 6.28);
  opaque.addBox(0.06, 0.58, 0.58, 5.84, 2.45, 3.7, PAL.marble, 3.14);
  opaque.addBox(0.24, 0.24, 0.04, 0.32, 1.55, 4.84, PAL.metal, 6.28);

  opaque.addBox(0.65, 0.45, 1.4, 5.55, 0.26, -0.3, PAL.marble, 3.14);
  opaque.addBox(0.55, 2.8, 1.3, 5.60, 1.88, -0.3, PAL.concrete, 4.82);
  opaque.addBox(0.4, 0.55, 0.95, 5.40, 0.76, -0.3, PAL.metal, 6.28);

  // --- D. KITCHEN (HOLLOW FRIDGE, OVEN, COFFEE MAKER, TAP, STOVE, ISLAND, STOOLS) ---
  opaque.addBox(4.4, 0.88, 0.72, 3.4, 0.48, -4.5, PAL.walnut, 2.36);
  opaque.addBox(4.46, 0.06, 0.78, 3.4, 0.95, -4.5, PAL.marble, 3.14);

  // Hollow Fridge Shell + Shelves + Food
  opaque.addBox(0.95, 2.2, 0.05, 0.65, 1.14, -4.84, PAL.metal, 6.28);
  opaque.addBox(0.05, 2.2, 0.78, 0.20, 1.14, -4.45, PAL.metal, 6.28);
  opaque.addBox(0.05, 2.2, 0.78, 1.10, 1.14, -4.45, PAL.metal, 6.28);
  opaque.addBox(0.95, 0.05, 0.78, 0.65, 2.22, -4.45, PAL.metal, 6.28);
  opaque.addBox(0.95, 0.05, 0.78, 0.65, 0.06, -4.45, PAL.metal, 6.28);
  const foodCols = [PAL.red, PAL.green, PAL.yellow, PAL.cyan];
  [-0.55, 0, 0.55].forEach((sy, i) => {
    glass.addBox(0.84, 0.03, 0.62, 0.65, 1.14 + sy, -4.45, PAL.glass, 0.10);
    [-0.24, 0, 0.24].forEach((fx, j) => {
      opaque.addBox(0.14, 0.22, 0.14, 0.65 + fx, 1.27 + sy, -4.42, foodCols[(i + j) % 4], 0.55);
    });
  });

  // Built-in Oven Shell + Coffee Maker + Tap
  opaque.addBox(0.76, 0.58, 0.58, 5.1, 1.45, -4.45, PAL.metal, 6.28);
  opaque.addBox(0.30, 0.38, 0.28, 1.55, 1.15, -4.5, PAL.metal, 6.28);
  opaque.addBox(0.05, 0.35, 0.05, 2.3, 1.13, -4.65, PAL.brass, 6.22);
  opaque.addBox(0.05, 0.05, 0.25, 2.3, 1.30, -4.53, PAL.brass, 6.22);

  opaque.addBox(2.9, 0.88, 1.05, 2.8, 0.48, -2.55, PAL.walnut, 2.36);
  opaque.addBox(3.05, 0.07, 1.2, 2.8, 0.95, -2.55, PAL.marble, 3.14);
  // Detailed Kitchen Backsplash, Cabinet Pulls, Sink Basin & Range Hood
  opaque.addBox(4.42, 0.52, 0.04, 3.4, 1.24, -4.84, PAL.marble, 3.14);
  opaque.addBox(0.68, 0.04, 0.44, 2.3, 0.97, -4.48, PAL.metal, 6.28);
  opaque.addBox(1.15, 0.18, 0.56, 4.1, 2.35, -4.55, PAL.metal, 6.28);
  opaque.addBox(0.32, 0.92, 0.32, 4.1, 2.90, -4.62, PAL.metal, 6.28);
  for (const cx of [1.65, 2.35, 3.05, 3.75, 4.45, 5.15]) {
    opaque.addBox(0.025, 0.24, 0.04, cx, 0.64, -4.12, PAL.brass, 6.22);
  }
  for (const ix of [1.85, 2.80, 3.75]) {
    opaque.addBox(0.025, 0.24, 0.04, ix, 0.64, -2.01, PAL.brass, 6.22);
  }
  // Detailed 4-Legged Modern Bar Stools with Footrest & Low Backrest
  for (const bx of [1.9, 2.8, 3.7]) {
    opaque.addBox(0.44, 0.06, 0.42, bx, 0.68, -1.75, PAL.walnut, 2.36);
    opaque.addBox(0.38, 0.05, 0.36, bx, 0.72, -1.75, PAL.sofa, 5.88);
    opaque.addBox(0.42, 0.22, 0.05, bx, 0.84, -1.56, PAL.walnut, 2.36, -0.12, 0);
    for (const [dx, dz] of [[-0.17,-0.16],[0.17,-0.16],[-0.17,0.16],[0.17,0.16]]) {
      opaque.addBox(0.035, 0.66, 0.035, bx + dx, 0.34, -1.75 + dz, PAL.metal, 6.28);
    }
    opaque.addBox(0.36, 0.025, 0.025, bx, 0.24, -1.91, PAL.brass, 6.22);
    opaque.addBox(0.36, 0.025, 0.025, bx, 0.24, -1.59, PAL.brass, 6.22);
  }
  for (const px of [1.95, 2.8, 3.65]) {
    opaque.addBox(0.02, 1.15, 0.02, px, 2.8, -2.55, PAL.metal, 6.28);
    opaque.addCone(0.20, 0.22, px, 2.20, -2.55, PAL.brass, 6.22, 14);
    opaque.addSphere(0.068, px, 2.10, -2.55, PAL.lamp, 9.10, 10);
  }

  
  // ananta-ground-bulbs: recessed ceiling bulbs across the entire ground floor (always on)
  const gfBulbs = [
    // Living room
    [1.8, 0.6], [4.2, 0.6], [1.8, 3.0], [4.2, 3.0],
    // Entryway & central hall
    [-0.9, 3.8], [-0.9, 1.4], [-2.8, 3.4], [-2.8, 0.8],
    // Kitchen & rear hallway
    [1.4, -3.8], [4.4, -3.8], [-1.2, -3.2], [-3.8, -3.6]
  ];
  for (const [bx, bz] of gfBulbs) {
    opaque.addBox(0.22, 0.04, 0.22, bx, 3.21, bz, PAL.metal, 6.26);
    opaque.addSphere(0.075, bx, 3.16, bz, PAL.lamp, 9.10, 10);
  }

  
  // ananta-extra-bulbs: dense always-on bulbs across ground floor, 2nd floor, balcony, patio & pool
  const addCeilingBulb = (bx, by, bz, r = 0.075) => {
    opaque.addBox(0.22, 0.04, 0.22, bx, by, bz, PAL.metal, 6.26);
    opaque.addSphere(r, bx, by - 0.05, bz, PAL.lamp, 9.10, 10);
  };
  const addWallSconce = (bx, by, bz, dx = 0, dz = 0) => {
    opaque.addBox(0.14, 0.26, 0.14, bx, by, bz, PAL.metal, 6.26);
    opaque.addSphere(0.08, bx + dx, by, bz + dz, PAL.lamp, 9.10, 10);
  };

  // Extra Ground Floor ceiling bulbs (y = 3.21)
  const extraGf = [
    [0.2, 4.2], [3.0, 4.2], [5.2, 4.2],
    [0.2, 1.8], [3.0, 1.8], [5.2, 1.8],
    [0.2, -0.8], [3.0, -0.8], [5.2, -0.8],
    [-4.6, 3.8], [-4.6, 1.6], [-4.6, -1.0], [-4.6, -3.6],
    [-2.4, -2.0], [2.8, -4.3], [5.1, -3.2]
  ];
  for (const [bx, bz] of extraGf) addCeilingBulb(bx, 3.21, bz, 0.078);

  // Ground Floor wall sconces & front porch entrance lights
  addWallSconce(-5.80, 2.25, 3.2, 0.08, 0);
  addWallSconce(-5.80, 2.25, -3.4, 0.08, 0);
  addWallSconce(5.80, 2.25, 3.6, -0.08, 0);
  addWallSconce(5.80, 2.25, -2.8, -0.08, 0);
  addWallSconce(-1.75, 2.35, 5.18, 0, 0.08);
  addWallSconce(-0.05, 2.35, 5.18, 0, 0.08);

  // 2nd Floor ceiling bulbs (bedroom, study, bathroom, stairwell, hallway)
  const f2Bulbs = [
    [-4.6, -3.8], [-2.2, -3.8], [0.4, -3.8], [3.0, -3.8], [5.0, -3.8],
    [-4.6, -1.2], [-2.2, -1.2], [0.4, -1.2], [3.0, -1.2], [5.0, -1.2],
    [-4.6, 1.6],  [-2.2, 1.6],  [-0.4, 1.6], [2.8, 1.6],  [5.0, 1.6],
    [-4.6, 3.9],  [-2.2, 3.9],  [-0.4, 3.9], [2.8, 3.9],  [5.0, 3.9]
  ];
  for (const [bx, bz] of f2Bulbs) addCeilingBulb(bx, 6.46, bz, 0.08);

  // 2nd Floor Balcony ceiling & railing post bulbs
  for (const bx of [-5.0, -3.5, -2.0, -0.5]) {
    addCeilingBulb(bx, 6.42, 6.15, 0.075);
    opaque.addBox(0.08, 0.08, 0.08, bx, 4.52, 7.28, PAL.metal, 6.26);
    opaque.addSphere(0.065, bx, 4.60, 7.28, PAL.lamp, 9.10, 10);
  }

  // Rear patio deck & BBQ lights
  for (const bx of [-4.6, -2.6, -0.6]) {
    addWallSconce(bx, 2.85, -5.18, 0, -0.08);
  }
  for (const [bx, bz] of [[-5.6, -8.8], [-1.8, -8.8], [2.0, -8.8]]) {
    opaque.addBox(0.08, 0.65, 0.08, bx, 0.32, bz, PAL.metal, 6.28);
    opaque.addBox(0.18, 0.16, 0.18, bx, 0.72, bz, PAL.lamp, 9.10);
  }

  // Poolside bollard bulbs
  for (const pz of [-2.4, 0.3, 3.0]) {
    opaque.addBox(0.08, 0.60, 0.08, 11.75, 0.30, pz, PAL.metal, 6.28);
    opaque.addBox(0.18, 0.16, 0.18, 11.75, 0.68, pz, PAL.lamp, 9.10);
  }

  // --- E. WALKABLE STAIRCASE & GLASS ELEVATOR ---
  const steps = 16, startZ = 2.2, endZ = -2.6, totalRise = 3.4;
  const stepRise = totalRise / steps, stepRun = (startZ - endZ) / steps;
  for (let i = 0; i < steps; i++) {
    opaque.addBox(1.85, 0.07, stepRun + 0.04, -4.55, (i + 1) * stepRise - 0.035, startZ - (i + 0.5) * stepRun, PAL.oak, 1.38);
  }
  // Lift removed: fill former elevator shaft with walkable 2nd-floor slab + oak flooring
  opaque.addBox(1.55, 0.18, 1.55, -2.85, 3.31, -1.1, PAL.concrete, 4.82);
  opaque.addBox(1.52, 0.04, 1.52, -2.85, 3.42, -1.1, PAL.oak, 1.38);

  // --- F. SECOND FLOOR, BALCONY, ENSUITE BATHROOM & STUDY ---
  const f2Y = 3.4, f2H = 3.2;
  // 2nd floor slabs with clean cutout for stairwell (x:-5.9..-3.6, z:-2.6..2.2) & elevator shaft (x:-3.55..-2.15, z:-1.8..-0.4)
  opaque.addBox(3.8, 0.18, 2.3, -4.0, 3.31, -3.75, PAL.concrete, 4.82);
  opaque.addBox(3.75, 0.04, 2.25, -4.0, 3.42, -3.75, PAL.oak, 1.38);
  opaque.addBox(1.5, 0.18, 0.8, -2.85, 3.31, -2.2, PAL.concrete, 4.82);
  opaque.addBox(1.48, 0.04, 0.78, -2.85, 3.42, -2.2, PAL.oak, 1.38);
  opaque.addBox(8.0, 0.18, 4.7, 1.9, 3.31, -2.55, PAL.concrete, 4.82);
  opaque.addBox(7.95, 0.04, 4.62, 1.9, 3.42, -2.55, PAL.oak, 1.38);
  opaque.addBox(4.08, 0.18, 5.3, -1.56, 3.31, 2.25, PAL.concrete, 4.82);
  opaque.addBox(4.02, 0.04, 5.22, -1.56, 3.42, 2.25, PAL.oak, 1.38);
  // Staircase metal stringer beam under steps
  opaque.addBox(0.16, 0.22, 5.9, -4.55, 1.55, -0.2, PAL.metal, 6.28, 0.615, 0);

  glass.addBox(0.03, 1.05, 5.0, 0.48, 3.96, 2.3, PAL.glass, 0.08);
  opaque.addBox(0.06, 0.05, 5.0, 0.48, 4.49, 2.3, PAL.metal, 6.28);
  glass.addBox(5.37, 1.05, 0.03, 3.16, 3.96, -0.22, PAL.glass, 0.08);
  opaque.addBox(5.37, 0.05, 0.06, 3.16, 4.49, -0.22, PAL.metal, 6.28);

  // ananta-balcony-deck: solid cantilevered balcony slab + oak decking + soffit trim
  opaque.addBox(6.15, 0.20, 2.38, -2.80, 3.30, 6.18, PAL.concrete, 4.82);
  opaque.addBox(6.08, 0.04, 2.30, -2.80, 3.42, 6.18, PAL.oak, 1.38);
  opaque.addBox(6.15, 0.08, 0.08, -2.80, 3.40, 7.36, PAL.metal, 6.26);
  opaque.addBox(2.8, f2H, wT, -4.6, f2Y + f2H / 2, 5.0, PAL.stucco, 0.82);
  opaque.addBox(2.6, 0.7, wT, -1.9, f2Y + 2.85, 5.0, PAL.stucco, 0.82);
  opaque.addBox(1.4, f2H, wT, 0.1, f2Y + f2H / 2, 5.0, PAL.stucco, 0.82);
  opaque.addBox(4.0, 0.45, wT, 2.8, f2Y + 0.225, 5.0, PAL.stucco, 0.82);
  opaque.addBox(4.0, 0.55, wT, 2.8, f2Y + 2.925, 5.0, PAL.stucco, 0.82);
  glass.addBox(4.0, 2.2, 0.04, 2.8, f2Y + 1.55, 5.0, PAL.glass, 0.08);
  opaque.addBox(1.2, f2H, wT, 5.4, f2Y + f2H / 2, 5.0, PAL.stucco, 0.82);

  // Balcony
  opaque.addBox(6.0, 0.2, 2.3, -2.8, 3.31, 6.15, PAL.concrete, 4.82);
  opaque.addBox(5.9, 0.04, 2.2, -2.8, 3.42, 6.15, PAL.oak, 1.38);
  glass.addBox(6.0, 1.05, 0.03, -2.8, 3.96, 7.28, PAL.glass, 0.08);
  opaque.addBox(6.0, 0.05, 0.06, -2.8, 4.49, 7.28, PAL.metal, 6.28);
  glass.addBox(0.03, 1.05, 2.3, -5.78, 3.96, 6.15, PAL.glass, 0.08);
  glass.addBox(0.03, 1.05, 2.3, 0.18, 3.96, 6.15, PAL.glass, 0.08);

  // Upper Back Wall
  opaque.addBox(7.2, f2H, wT, -2.4, f2Y + f2H / 2, -5.0, PAL.stucco, 0.82);
  opaque.addBox(3.4, 0.85, wT, 2.9, f2Y + 0.425, -5.0, PAL.stucco, 0.82);
  opaque.addBox(3.4, 0.65, wT, 2.9, f2Y + 2.875, -5.0, PAL.stucco, 0.82);
  opaque.addBox(1.4, f2H, wT, 5.3, f2Y + f2H / 2, -5.0, PAL.stucco, 0.82);
  glass.addBox(3.35, 1.65, 0.04, 2.9, f2Y + 1.7, -5.0, PAL.glass, 0.08);

  // Ensuite Bathroom
  opaque.addBox(3.5, 0.05, 2.4, -4.05, f2Y + 0.04, -3.6, PAL.marble, 3.14);
  glass.addBox(0.05, 2.6, 2.4, -2.25, f2Y + 1.3, -3.6, PAL.frosted, 0.45);
  opaque.addBox(0.35, 0.04, 0.35, -5.2, f2Y + 2.45, -4.1, PAL.brass, 6.22);
  glass.addBox(0.04, 2.2, 1.2, -4.55, f2Y + 1.1, -4.2, PAL.glass, 0.08);
  opaque.addBox(1.35, 0.78, 0.55, -3.4, f2Y + 0.42, -4.5, PAL.walnut, 2.36);
  opaque.addBox(1.4, 0.06, 0.6, -3.4, f2Y + 0.84, -4.5, PAL.marble, 3.14);
  opaque.addBox(1.1, 0.95, 0.03, -3.4, f2Y + 1.55, -4.83, PAL.mirror, 0.06);

  // Study Desk & Laptop Base
  opaque.addBox(1.35, 0.06, 0.65, -0.9, f2Y + 0.74, 1.2, PAL.walnut, 2.36);
  opaque.addBox(0.05, 0.72, 0.58, -1.52, f2Y + 0.36, 1.2, PAL.metal, 6.28);
  opaque.addBox(0.05, 0.72, 0.58, -0.28, f2Y + 0.36, 1.2, PAL.metal, 6.28);
  opaque.addBox(0.36, 0.02, 0.25, -0.9, f2Y + 0.78, 1.24, PAL.metal, 6.28);

  // Master Bedroom & Hollow Wardrobe with Hanging Clothes
  opaque.addBox(3.2, 0.03, 2.8, 3.2, f2Y + 0.05, -2.6, PAL.rug, 5.92);
  opaque.addBox(2.2, 0.28, 2.0, 4.45, f2Y + 0.18, -2.6, PAL.walnut, 2.36);
  opaque.addBox(2.05, 0.26, 1.88, 4.45, f2Y + 0.44, -2.6, PAL.bedding, 5.84);
  opaque.addBox(0.14, 1.1, 2.1, 5.62, f2Y + 0.62, -2.6, PAL.accent, 5.85);
  opaque.addBox(0.42, 0.16, 0.68, 5.25, f2Y + 0.62, -2.1, PAL.sofa, 5.88);
  opaque.addBox(0.42, 0.16, 0.68, 5.25, f2Y + 0.62, -3.1, PAL.sofa, 5.88);
  opaque.addBox(0.75, 0.28, 1.92, 3.8, f2Y + 0.45, -2.6, PAL.accent, 5.85);
  for (const lz of [-1.25, -3.95]) {
    opaque.addBox(0.52, 0.48, 0.52, 5.45, f2Y + 0.26, lz, PAL.walnut, 2.36);
    opaque.addBox(0.24, 0.24, 0.24, 5.45, f2Y + 0.82, lz, PAL.lamp, 0.20);
  }

  // Hollow Wardrobe Shell + Brass Rod + 9 Hanging Garments
  opaque.addBox(2.0, 2.35, 0.05, -0.2, f2Y + 1.2, -4.84, PAL.walnut, 2.36);
  opaque.addBox(0.05, 2.35, 0.62, -1.18, f2Y + 1.2, -4.55, PAL.walnut, 2.36);
  opaque.addBox(0.05, 2.35, 0.62, 0.78, f2Y + 1.2, -4.55, PAL.walnut, 2.36);
  opaque.addBox(2.0, 0.05, 0.62, -0.2, f2Y + 2.35, -4.55, PAL.walnut, 2.36);
  opaque.addBox(1.9, 0.03, 0.03, -0.2, f2Y + 2.0, -4.55, PAL.brass, 6.22);
  const clothCols = [PAL.red, PAL.cyan, PAL.yellow, PAL.green, PAL.pink, PAL.accent, PAL.sofa, PAL.oak, PAL.bedding];
  for (let i = 0; i < 9; i++) {
    opaque.addBox(0.11, 0.88, 0.36, -1.0 + i * 0.2, f2Y + 1.52, -4.55, clothCols[i], 0.85);
  }

  // Flat Roof
  opaque.addBox(13.0, 0.34, 11.2, 0, 6.77, 0.2, PAL.concrete, 4.82);
  opaque.addBox(13.08, 0.16, 11.28, 0, 6.96, 0.2, PAL.metal, 6.28);
  opaque.addBox(6.4, 0.24, 2.8, -2.8, 6.74, 6.3, PAL.concrete, 4.82);

  // --- DYNAMIC PARTS ---
  const frontDoor = new MeshBuilder();
  frontDoor.addBox(1.2, 2.4, 0.07, 0.6, 1.2, 0, PAL.walnut, 2.36);
  frontDoor.addBox(0.04, 0.9, 0.12, 1.06, 1.15, 0, PAL.brass, 6.22);

  const patioDoor = new MeshBuilder();
  patioDoor.addBox(2.05, 2.52, 0.06, 0, 0, 0, PAL.glass, 0.10);
  patioDoor.addBox(2.05, 0.06, 0.08, 0, 1.24, 0, PAL.metal, 6.28);
  patioDoor.addBox(2.05, 0.06, 0.08, 0, -1.24, 0, PAL.metal, 6.28);

  const balconyDoor = new MeshBuilder();
  balconyDoor.addBox(1.32, 2.46, 0.06, 0, 0, 0, PAL.glass, 0.10);
  balconyDoor.addBox(1.32, 0.06, 0.08, 0, 1.21, 0, PAL.metal, 6.28);
  balconyDoor.addBox(1.32, 0.06, 0.08, 0, -1.21, 0, PAL.metal, 6.28);

  const fridgeDoor = new MeshBuilder();
  fridgeDoor.addBox(0.94, 2.18, 0.05, 0.47, 0, 0, PAL.metal, 6.28);
  fridgeDoor.addBox(0.03, 0.72, 0.06, 0.86, 0, 0.04, PAL.brass, 6.22);

  const wardDoorL = new MeshBuilder();
  wardDoorL.addBox(0.98, 2.32, 0.05, 0.49, 0, 0, PAL.walnut, 2.36);
  wardDoorL.addBox(0.03, 0.65, 0.05, 0.90, 0, 0.04, PAL.brass, 6.22);

  const wardDoorR = new MeshBuilder();
  wardDoorR.addBox(0.98, 2.32, 0.05, -0.49, 0, 0, PAL.walnut, 2.36);
  wardDoorR.addBox(0.03, 0.65, 0.05, -0.90, 0, 0.04, PAL.brass, 6.22);

  const blindLiving = new MeshBuilder();
  blindLiving.addBox(3.74, 2.12, 0.03, 0, -1.06, 0, PAL.blind, 0.86);

  const blindBed = new MeshBuilder();
  blindBed.addBox(3.34, 1.62, 0.03, 0, -0.81, 0, PAL.blind, 0.86);

  const elevCab = new MeshBuilder();

  const fan = new MeshBuilder();
  fan.addBox(1.7, 0.03, 0.18, 0, 0, 0, PAL.walnut, 2.36);
  fan.addBox(0.18, 0.03, 1.7, 0, 0, 0, PAL.walnut, 2.36);

  const tvScreen = new MeshBuilder();
  tvScreen.addBox(0.03, 1.05, 1.9, 0, 0, 0, [0.15, 0.45, 0.85], 7.12);

  const laptopScreen = new MeshBuilder();
  laptopScreen.addBox(0.36, 0.24, 0.02, 0, 0, 0, PAL.cyan, 0.15, -0.18);

  const stoveBurners = new MeshBuilder();
  stoveBurners.addBox(0.28, 0.03, 0.28, -0.3, 0, 0, PAL.metal, 6.28);
  stoveBurners.addBox(0.28, 0.03, 0.28, 0.3, 0, 0, PAL.metal, 6.28);

  const tapWater = new MeshBuilder();
  tapWater.addBox(0.03, 0.34, 0.03, 0, 0, 0, PAL.cyan, 0.08);

  const showerSpray = new MeshBuilder();
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      showerSpray.addBox(0.015, 2.1, 0.015, i * 0.12, 0, j * 0.12, PAL.cyan, 0.10);
    }
  }

  const steamPuff = new MeshBuilder();
  steamPuff.addBox(0.10, 0.28, 0.10, 0, 0, 0, PAL.steam, 0.90);

  const flame = new MeshBuilder();
  flame.addBox(0.22, 0.34, 0.72, 0, 0, 0, PAL.flame, 8.2);

  const lamp = new MeshBuilder();
  lamp.addBox(1.1, 0.08, 1.1, 0, 0, 0, PAL.lamp, 0.2);

  const floatLounger = new MeshBuilder();
  floatLounger.addBox(0.8, 0.08, 1.7, 0, 0, 0, PAL.pink, 0.65);
  floatLounger.addBox(0.72, 0.14, 0.3, 0, 0.08, -0.65, PAL.bedding, 5.84);

  const awning = new MeshBuilder();
  awning.addBox(4.3, 0.05, 2.4, 0, -0.1, -1.2, PAL.accent, 5.85, 0.12);

  return {
    opaque: opaque.finish(),
    glass: glass.finish(),
    frontDoor: frontDoor.finish(),
    patioDoor: patioDoor.finish(),
    balconyDoor: balconyDoor.finish(),
    fridgeDoor: fridgeDoor.finish(),
    wardDoorL: wardDoorL.finish(),
    wardDoorR: wardDoorR.finish(),
    blindLiving: blindLiving.finish(),
    blindBed: blindBed.finish(),
    elevCab: elevCab.finish(),
    fan: fan.finish(),
    tvScreen: tvScreen.finish(),
    laptopScreen: laptopScreen.finish(),
    stoveBurners: stoveBurners.finish(),
    tapWater: tapWater.finish(),
    showerSpray: showerSpray.finish(),
    steamPuff: steamPuff.finish(),
    flame: flame.finish(),
    lamp: lamp.finish(),
    floatLounger: floatLounger.finish(),
    awning: awning.finish(),
    poolWater: buildPoolGrid(3.65, 6.1, 24, 36)
  };
}
