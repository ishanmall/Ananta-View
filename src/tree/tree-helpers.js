import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const TWO_PI = Math.PI * 2;
export const GA = 2.39996;

export const vhash = (i, j, s) => {
  const n = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453;
  return n - Math.floor(n);
};

export const clumpNoise = (x, z, sc, s) => {
  const u = x / sc, v = z / sc, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv);
  const a = vhash(i, j, s), b = vhash(i + 1, j, s), c = vhash(i, j + 1, s), d = vhash(i + 1, j + 1, s);
  return a + (b - a) * su + (c + (d - c) * su - (a + (b - a) * su)) * sv;
};

// Generates a tangent-space normal map from any albedo canvas (gives bark & leaves real 3D relief)
export function canvasToNormalCanvas(srcCanvas, strength = 2.6) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const sCtx = srcCanvas.getContext('2d');
  const src = sCtx.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const oCtx = out.getContext('2d');
  const img = oCtx.createImageData(w, h);
  const dst = img.data;

  const lum = (x, y) => {
    const cx = (x + w) % w, cy = (y + h) % h, i = (cy * w + cx) * 4;
    return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) * strength;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * w + x) * 4;
      dst[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      dst[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      dst[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      dst[o + 3] = 255;
    }
  }
  oCtx.putImageData(img, 0, 0);
  return out;
}

export function drawLeaf(ctx, x, y, len, w, ang, hue, l) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  const g = ctx.createLinearGradient(-w, 0, w, 0);
  g.addColorStop(0, `hsl(${hue},54%,${l - 8}%)`);
  g.addColorStop(0.5, `hsl(${hue + 9},62%,${l + 6}%)`);
  g.addColorStop(1, `hsl(${hue},54%,${l - 4}%)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(w, -len * 0.45, 0, -len);
  ctx.quadraticCurveTo(-w, -len * 0.45, 0, 0);
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue + 14},48%,${l + 17}%,0.65)`;
  ctx.lineWidth = Math.max(1, w * 0.04);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.92);
  for (let i = 1; i < 6; i++) {
    const yy = (-len * i) / 7;
    ctx.moveTo(0, yy); ctx.lineTo(-w * 0.35, yy - len * 0.09);
    ctx.moveTo(0, yy); ctx.lineTo(w * 0.35, yy - len * 0.09);
  }
  ctx.stroke(); ctx.restore();
}

export function buildBranch(pts, r0, r1, but = 0, bark = false) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, 14, 1, 8, false);
  const pos = g.attributes.position;
  for (let i = 0; i <= 14; i++) {
    const t = i / 14, c = curve.getPointAt(t);
    for (let j = 0; j <= 8; j++) {
      const k = i * 9 + j;
      const r = THREE.MathUtils.lerp(r0, r1, t) * (1 + but * Math.max(0, 1 - t * 7) * (1 + 0.8 * Math.cos((j / 8) * TWO_PI * 3)));
      pos.setXYZ(k, c.x + (pos.getX(k) - c.x) * r, c.y + (pos.getY(k) - c.y) * r, c.z + (pos.getZ(k) - c.z) * r);
    }
  }
  g.computeVertexNormals();
  if (bark) {
    const uv = g.attributes.uv, len = curve.getLength();
    for (let k = 0; k < uv.count; k++) {
      const along = uv.getX(k), around = uv.getY(k);
      uv.setXY(k, around * 2, (along * len) / 3);
    }
  }
  return g;
}

export function buildLeafCard(w, l, droop, pitch, yaw, off) {
  const g = new THREE.PlaneGeometry(w, l, 2, 5);
  g.translate(0, l / 2, 0); g.rotateX(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i) / l;
    p.setY(i, Math.abs(p.getX(i)) * 0.25 - droop * l * t * t);
  }
  g.computeVertexNormals(); g.rotateX(-pitch); g.rotateY(yaw); g.translate(off.x, off.y, off.z);
  return g;
}

export function buildCanopyMesh(h, m, rand) {
  const wood = [buildBranch([
    new THREE.Vector3(0, -1.2, 0),
    new THREE.Vector3(rand(-0.4, 0.4), h * 0.35, rand(-0.4, 0.4)),
    new THREE.Vector3(rand(-0.6, 0.6), h * 0.7, rand(-0.6, 0.6)),
    new THREE.Vector3(0, h, 0)
  ], h * 0.032, h * 0.012, 1.4, true)];
  const leaves = [];
  const cluster = (c, rad, n) => {
    for (let i = 0; i < n; i++) {
      const u = rand(-1, 1), th = rand(0, TWO_PI), s = Math.sqrt(1 - u * u), sz = rand(1.1, 1.8);
      leaves.push(buildLeafCard(sz, sz, 0.15, rand(-0.5, 0.9), rand(0, TWO_PI), c.clone().add(new THREE.Vector3(s * Math.cos(th) * rad, u * rad * 0.5, s * Math.sin(th) * rad))));
    }
  };
  for (let i = 0; i < 9; i++) {
    const a = i * GA, y = h * (0.58 + 0.04 * i), reach = rand(3, 6) * (1 - i * 0.05);
    const st = new THREE.Vector3(0, y, 0), en = new THREE.Vector3(Math.cos(a) * reach, y + rand(1.5, 3), Math.sin(a) * reach), md = st.clone().lerp(en, 0.5);
    md.y += 1;
    wood.push(buildBranch([st, md, en], h * 0.012, 0.04, 0, true));
    cluster(en, 2, 30); cluster(md, 1.3, 6);
    if (i === 0) wood.push(buildBranch([en.clone(), new THREE.Vector3(en.x + 0.15, en.y * 0.55, en.z), new THREE.Vector3(en.x, 0.5, en.z + 0.1)], 0.022, 0.012));
    if (i < 1) wood.push(buildBranch([md.clone(), new THREE.Vector3(md.x + rand(-0.5, 0.5), md.y * 0.6, md.z), new THREE.Vector3(md.x, rand(1, 4), md.z + rand(-0.5, 0.5))], 0.03, 0.018));
  }
  cluster(new THREE.Vector3(0, h + 0.8, 0), 2.3, 28);
  return [[mergeGeometries(wood), m.bark], [mergeGeometries(leaves), m.clump]];
}

export function buildPalmMesh(m, rand) {
  const h = rand(8, 11), ln = rand(1, 2.4), top = new THREE.Vector3(ln, h, 0);
  const trunk = buildBranch([new THREE.Vector3(0, -0.8, 0), new THREE.Vector3(ln * 0.2, h * 0.4, 0), new THREE.Vector3(ln * 0.6, h * 0.75, 0), top], 0.28, 0.15, 0.4);
  const f = [];
  for (let i = 0; i < 28; i++) f.push(buildLeafCard(2.1, rand(4.5, 6), rand(0.4, 0.75), 1.15 - (i / 28) * 1.5, i * GA, top));
  return [[trunk, m.bark], [mergeGeometries(f), m.frond]];
}

export function buildBushMesh(m, rand) {
  const l = [];
  for (let i = 0; i < 22; i++) {
    const a = i * GA, r = rand(0.15, 1.25), sz = rand(1.0, 1.7);
    l.push(buildLeafCard(sz, sz, 0.2, rand(-0.35, 0.95), a + rand(-0.5, 0.5), new THREE.Vector3(Math.cos(a) * r, rand(0.15, 1.25), Math.sin(a) * r)));
  }
  return [[mergeGeometries(l), m.clump]];
}

export function buildBroadleafMesh(m, rand) {
  const l = [];
  for (let i = 0; i < 11; i++) l.push(buildLeafCard(rand(0.8, 1.2), rand(2, 3), rand(0.3, 0.75), rand(0.3, 1.3), i * GA, new THREE.Vector3(0, 1 + i * 0.14, 0)));
  return [[buildBranch([new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0.05, 1, 0), new THREE.Vector3(0, 2.5, 0)], 0.17, 0.07), m.green], [mergeGeometries(l), m.broad]];
}

export function buildBambooMesh(m, rand) {
  const c = [], l = [];
  for (let i = 0; i < 14; i++) {
    const x = rand(-1.2, 1.2), z = rand(-1.2, 1.2), h = rand(6, 10), top = new THREE.Vector3(x * 1.9, h, z * 1.9);
    c.push(buildBranch([new THREE.Vector3(x, -0.6, z), new THREE.Vector3(x * 1.2, h * 0.5, z * 1.2), top], 0.08, 0.035));
    for (let j = 0; j < 12; j++) l.push(buildLeafCard(0.45, rand(0.9, 1.4), 0.4, rand(-0.2, 0.5), rand(0, TWO_PI), new THREE.Vector3(x, 0, z).lerp(top, rand(0.45, 1))));
  }
  return [[mergeGeometries(c), m.green], [mergeGeometries(l), m.frond]];
}

export function buildFernMesh(m, rand) {
  const f = [];
  for (let i = 0; i < 12; i++) f.push(buildLeafCard(0.55, rand(1, 1.6), rand(0.55, 0.85), rand(0.6, 1.1), i * GA, new THREE.Vector3(0, 0.1, 0)));
  return [[mergeGeometries(f), m.frond]];
}

export function buildGroundMesh(m, rand) {
  const f = [];
  for (let i = 0; i < 5; i++) f.push(buildLeafCard(0.7, rand(0.4, 0.8), 0.5, rand(0.8, 1.3), i * GA, new THREE.Vector3(0, 0, 0)));
  return [[mergeGeometries(f), m.frond]];
}

export function buildVinesMesh(m, rand) {
  const v = [];
  for (let i = 0; i < 4; i++) {
    const x = rand(-1.8, 1.8), z = rand(-1, 1);
    v.push(buildBranch([new THREE.Vector3(x, 14, z), new THREE.Vector3(x + rand(-0.25, 0.25), 7, z), new THREE.Vector3(x + rand(-0.15, 0.15), rand(0.8, 3), z)], 0.016, 0.009));
  }
  return [[mergeGeometries(v), m.bark]];
}

// Composed clearing helpers (replaces separate jungle.ts)
const hash1 = n => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };

export const jungleCanPlace = (ox = 0, oz = 0) => (x, z) => {
  const d = oz - z;
  return !(d > -8 && d < 55 && Math.abs(x - ox) < 20);
};

export function dressJungle(trees, rocks, getHeight, ox = 0, oz = 0, mobile = false) {
  const at = list => list.map(([x, d, s], i) => [ox + x, oz - d, hash1(i + x) * 6.283, s]);
  trees.addLayout('canopy', at([[5.6, 7.5, 1.15]]), 14);
  trees.addLayout('palm', at([[-8.5, 12, 0.8], [7, 11, 1.1], [2.5, 28, 0.75], [-4, 40, 0.9], [12, 30, 1]]));
  trees.addLayout('bamboo', at([[-6.5, 17, 1.1], [-8.5, 19, 1.2], [-5.5, 21, 0.9]]));
  trees.addLayout('canopy', at([[4, 18, 0.75], [9.5, 22, 0.85], [-10, 26, 0.9]]), 12);
  trees.addLayout('bush', at([[-6.5, 9, 0.9], [-7.5, 11.5, 1.3], [-5.8, 13, 1], [-9, 14, 1.5], [2, 27, 1.1], [5, 25, 1.3], [7.5, 24, 1.2], [10, 20, 1.4], [-3, 30, 1.2]]));
  trees.addLayout('vines', at([[-3.5, 10, 1], [3, 11, 1], [6, 13, 1]]));
  const wall = (n, seed, clear, s0, s1) => {
    const out = [], want = mobile ? Math.round(n * 0.5) : n;
    for (let i = 0; out.length < want && i < n * 6; i++) {
      const x = (hash1(i * 3 + seed) - 0.5) * 70, d = 4 + hash1(i * 7 + seed + 1) * 66;
      if (Math.abs(x) > clear + d * 0.12 || d > 44) out.push([x, d, s0 + hash1(i + seed + 2) * (s1 - s0)]);
    }
    return out;
  };
  trees.addLayout('canopy', at(wall(60, 11, 8, 0.6, 0.95)), 12);
  trees.addLayout('canopy', at(wall(30, 23, 10, 0.65, 0.9)), 17);
  trees.addLayout('palm', at(wall(25, 37, 8, 0.6, 1)));
  trees.addLayout('bush', at(wall(260, 53, 5.5, 0.7, 1.5)));
  trees.addLayout('fern', at(wall(300, 71, 4.5, 0.6, 1.2)));
  const x = ox - 2.6, z = oz - 13;
  rocks.addRock({ kind: 'mossRock', x, y: getHeight(x, z) - 0.15, z, scale: 1.05, yaw: 0.6, moss: 1 });
  rocks.build();
}
