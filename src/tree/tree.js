import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const TWO_PI = Math.PI * 2;
export const GA = 2.39996323;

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

export function canvasToNormalCanvas(srcCanvas, strength = 2.6) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const src = srcCanvas.getContext('2d').getImageData(0, 0, w, h).data;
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

export function drawLeaf(ctx, x, y, len, w, ang, hue, l, sat = 56) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  const g = ctx.createLinearGradient(-w, 0, w, 0);
  g.addColorStop(0, `hsl(${hue},${sat}%,${l - 8}%)`);
  g.addColorStop(0.5, `hsl(${hue + 9},${sat + 8}%,${l + 6}%)`);
  g.addColorStop(1, `hsl(${hue},${sat}%,${l - 4}%)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(w, -len * 0.45, 0, -len);
  ctx.quadraticCurveTo(-w, -len * 0.45, 0, 0);
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue + 14},48%,${l + 17}%,0.62)`;
  ctx.lineWidth = Math.max(1, w * 0.045);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.92);
  for (let i = 1; i < 6; i++) {
    const yy = (-len * i) / 7;
    ctx.moveTo(0, yy); ctx.lineTo(-w * 0.36, yy - len * 0.09);
    ctx.moveTo(0, yy); ctx.lineTo(w * 0.36, yy - len * 0.09);
  }
  ctx.stroke(); ctx.restore();
}

export function buildBranch(pts, r0, r1, buttress = 0, uvScale = 1) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const segs = 12, radSegs = 7;
  const g = new THREE.TubeGeometry(curve, segs, 1, radSegs, false);
  const pos = g.attributes.position;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, c = curve.getPointAt(t);
    for (let j = 0; j <= radSegs; j++) {
      const k = i * (radSegs + 1) + j;
      const r = THREE.MathUtils.lerp(r0, r1, t) * (1 + buttress * Math.max(0, 1 - t * 6.5) * (1 + 0.85 * Math.cos((j / radSegs) * TWO_PI * 4)));
      pos.setXYZ(k, c.x + (pos.getX(k) - c.x) * r, c.y + (pos.getY(k) - c.y) * r, c.z + (pos.getZ(k) - c.z) * r);
    }
  }
  g.computeVertexNormals();
  const uv = g.attributes.uv, len = curve.getLength();
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getY(k) * 2 * uvScale, (uv.getX(k) * len) / (2.8 / uvScale));
  return g;
}

export function buildLeafCard(w, l, droop, pitch, yaw, off) {
  const g = new THREE.PlaneGeometry(w, l, 2, 4);
  g.translate(0, l / 2, 0); g.rotateX(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i) / l;
    p.setY(i, Math.abs(p.getX(i)) * 0.24 - droop * l * t * t);
  }
  g.computeVertexNormals(); g.rotateX(-pitch); g.rotateY(yaw); g.translate(off.x, off.y, off.z);
  return g;
}

export function buildCanopyMesh(h, m, rand, isEmergent = h >= 16) {
  const wood = [buildBranch([
    new THREE.Vector3(0, -1.2, 0),
    new THREE.Vector3(rand(-0.5, 0.5), h * 0.35, rand(-0.5, 0.5)),
    new THREE.Vector3(rand(-0.7, 0.7), h * 0.7, rand(-0.7, 0.7)),
    new THREE.Vector3(0, h, 0)
  ], h * (isEmergent ? 0.038 : 0.032), h * 0.011, isEmergent ? 1.85 : 1.1)];
  const leaves = [];
  const cluster = (c, rad, n) => {
    for (let i = 0; i < n; i++) {
      const u = rand(-1, 1), th = rand(0, TWO_PI), s = Math.sqrt(1 - u * u);
      const sz = rand(1.15, 1.95) * (isEmergent ? 1.12 : 0.95);
      leaves.push(buildLeafCard(sz, sz, 0.16, rand(-0.45, 0.85), rand(0, TWO_PI), c.clone().add(new THREE.Vector3(s * Math.cos(th) * rad, u * rad * 0.45, s * Math.sin(th) * rad))));
    }
  };
  const boughs = isEmergent ? 10 : 7;
  for (let i = 0; i < boughs; i++) {
    const a = i * GA + rand(-0.2, 0.2), y = h * (0.54 + 0.042 * i), reach = rand(3.2, isEmergent ? 6.8 : 4.8) * (1 - i * 0.04);
    const st = new THREE.Vector3(0, y, 0), en = new THREE.Vector3(Math.cos(a) * reach, y + rand(1.4, 3.2), Math.sin(a) * reach), md = st.clone().lerp(en, 0.52);
    md.y += rand(0.7, 1.2);
    wood.push(buildBranch([st, md, en], h * 0.013, 0.045, 0));
    cluster(en, isEmergent ? 2.4 : 1.9, isEmergent ? 26 : 18); cluster(md, 1.35, 6);
    if (isEmergent && i < 2) {
      wood.push(buildBranch([md.clone(), new THREE.Vector3(md.x + rand(-0.4, 0.4), md.y * 0.52, md.z + rand(-0.4, 0.4)), new THREE.Vector3(md.x + rand(-0.3, 0.3), rand(0.6, 2.4), md.z + rand(-0.3, 0.3))], 0.028, 0.014, 0));
    }
  }
  cluster(new THREE.Vector3(0, h + 0.8, 0), isEmergent ? 2.6 : 2.1, isEmergent ? 26 : 20);
  return [[mergeGeometries(wood), m.bark], [mergeGeometries(leaves), m.clump]];
}

export function buildPalmMesh(m, rand) {
  const h = rand(9.0, 12.2), ln = rand(1.2, 2.6), top = new THREE.Vector3(ln, h, 0);
  const trunk = buildBranch([new THREE.Vector3(0, -0.8, 0), new THREE.Vector3(ln * 0.18, h * 0.38, 0), new THREE.Vector3(ln * 0.58, h * 0.74, 0), top], 0.27, 0.14, 0.35);
  const coconuts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TWO_PI, c = new THREE.SphereGeometry(0.16, 7, 6);
    c.translate(top.x + Math.cos(a) * 0.22, top.y - 0.22, top.z + Math.sin(a) * 0.22);
    coconuts.push(c);
  }
  const f = [];
  for (let i = 0; i < 26; i++) f.push(buildLeafCard(2.0, rand(4.3, 5.8), rand(0.42, 0.76), 1.15 - (i / 26) * 1.55, i * GA, top));
  return [[mergeGeometries([trunk, ...coconuts]), m.palmBark], [mergeGeometries(f), m.frond]];
}

export function buildBambooMesh(m, rand) {
  const c = [], l = [];
  for (let i = 0; i < 12; i++) {
    const x = rand(-1.1, 1.1), z = rand(-1.1, 1.1), h = rand(6.5, 10.5), top = new THREE.Vector3(x * 1.85, h, z * 1.85);
    c.push(buildBranch([new THREE.Vector3(x, -0.5, z), new THREE.Vector3(x * 1.25, h * 0.5, z * 1.25), top], 0.075, 0.032, 0));
    for (let j = 0; j < 10; j++) l.push(buildLeafCard(0.45, rand(0.9, 1.45), 0.38, rand(-0.2, 0.55), rand(0, TWO_PI), new THREE.Vector3(x, 0, z).lerp(top, rand(0.45, 1.0))));
  }
  return [[mergeGeometries(c), m.bamboo], [mergeGeometries(l), m.frond]];
}

export function buildSaplingMesh(m, rand) {
  const h = rand(3.5, 5.6), top = new THREE.Vector3(rand(-0.7, 0.7), h, rand(-0.7, 0.7));
  const trunk = buildBranch([new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(rand(-0.4, 0.4), h * 0.5, rand(-0.4, 0.4)), top], 0.09, 0.03, 0.2);
  const l = [];
  for (let i = 0; i < 16; i++) {
    const a = i * GA, r = rand(0.2, 1.3), sz = rand(0.9, 1.45);
    l.push(buildLeafCard(sz, sz, 0.2, rand(-0.3, 0.8), a, top.clone().add(new THREE.Vector3(Math.cos(a) * r, rand(-0.8, 0.6), Math.sin(a) * r))));
  }
  return [[trunk, m.bark], [mergeGeometries(l), m.clump]];
}

export function buildBroadleafMesh(m, rand) {
  const l = [];
  for (let i = 0; i < 10; i++) l.push(buildLeafCard(rand(0.85, 1.25), rand(1.9, 2.9), rand(0.32, 0.72), rand(0.28, 1.25), i * GA, new THREE.Vector3(0, 0.75 + i * 0.14, 0)));
  return [[buildBranch([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0.05, 0.9, 0), new THREE.Vector3(0, 2.1, 0)], 0.14, 0.06, 0), m.bamboo], [mergeGeometries(l), m.broad]];
}

export function buildBushMesh(m, rand) {
  const l = [];
  for (let i = 0; i < 20; i++) {
    const a = i * GA, r = rand(0.15, 1.2), sz = rand(0.95, 1.55);
    l.push(buildLeafCard(sz, sz, 0.22, rand(-0.35, 0.9), a + rand(-0.4, 0.4), new THREE.Vector3(Math.cos(a) * r, rand(0.15, 1.2), Math.sin(a) * r)));
  }
  return [[mergeGeometries(l), m.clump]];
}

export function buildFernMesh(m, rand) {
  const f = [];
  for (let i = 0; i < 11; i++) f.push(buildLeafCard(0.52, rand(1.0, 1.65), rand(0.52, 0.85), rand(0.55, 1.05), i * GA, new THREE.Vector3(0, 0.08, 0)));
  return [[mergeGeometries(f), m.frond]];
}

export function buildFlowerMesh(m, rand) {
  const cards = [];
  for (let i = 0; i < 5; i++) {
    const a = i * GA;
    cards.push(buildLeafCard(0.45, 0.55, 0.15, rand(0.2, 0.9), a, new THREE.Vector3(Math.cos(a) * 0.18, rand(0.35, 0.85), Math.sin(a) * 0.18)));
  }
  return [[mergeGeometries(cards), m.flower]];
}

export function buildLogMesh(m) {
  return [[buildBranch([new THREE.Vector3(-2.4, 0, 0), new THREE.Vector3(0, 0.15, 0.2), new THREE.Vector3(2.6, -0.05, -0.15)], 0.34, 0.24, 0), m.bark]];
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
