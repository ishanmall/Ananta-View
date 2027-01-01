import * as THREE from 'three';
import type { ShadowMapRenderer } from '../sky/sky';
// @ts-ignore Vite raw GLSL import
import TREE_GLSL from './tree.glsl?raw';
import * as TB from "./tree-helpers.js";

const {
  TWO_PI, clumpNoise, canvasToNormalCanvas, drawLeaf,
  buildCanopyMesh, buildPalmMesh, buildBambooMesh, buildSaplingMesh,
  buildBroadleafMesh, buildBushMesh, buildFernMesh, buildFlowerMesh,
  buildLogMesh, buildGroundMesh, buildVinesMesh
} = TB as any;

export interface TreeSystemOptions {
  isMobile?: boolean;
  getHeight?: (x: number, z: number) => number;
  canPlace?: (x: number, z: number, kind: string) => boolean;
  onTrunk?: (x: number, z: number, radius: number, topY: number) => void;
  areaHalfSize?: number;
  seed?: number;
  ktx2Url?: string;
}

interface MatInfo { tex: WebGLTexture; normTex: WebGLTexture | null; isFoliage: boolean; isBark: boolean; roughness: number; swayH: number; }
type Pair = [THREE.BufferGeometry, MatInfo];
interface Batch {
  vao: WebGLVertexArrayObject; indexCount: number; instanceCount: number; mat: MatInfo;
  cx: number; cy: number; cz: number; radius: number;
}
interface Prog { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null; }

function parseShaders(src: string): { vs: string; depthFs: string; fs: string } {
  const get = (tag: string) => { const m = src.split(`// @PASS:${tag}`)[1]; return (m ? m.split('// @PASS:')[0] : '').trim(); };
  return { vs: get('VS'), depthFs: get('DEPTH'), fs: get('FS') };
}

function extractFrustum(m: Float32Array, out: Float32Array): void {
  const set = (i: number, a: number, b: number, c: number, d: number) => {
    const l = Math.hypot(a, b, c) || 1;
    out[i] = a / l; out[i + 1] = b / l; out[i + 2] = c / l; out[i + 3] = d / l;
  };
  set(0, m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);
  set(4, m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
  set(8, m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);
  set(12, m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
  set(16, m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);
  set(20, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
}

function sphereInFrustum(f: Float32Array, x: number, y: number, z: number, r: number): boolean {
  for (let i = 0; i < 24; i += 4) if (f[i] * x + f[i + 1] * y + f[i + 2] * z + f[i + 3] < -r) return false;
  return true;
}

export class TreeSystem {
  private gl: WebGL2RenderingContext;
  private sky: any;
  private prog: Prog;
  private depthProg: Prog;
  private seed: number;
  private getHeight: (x: number, z: number) => number;
  private canPlace: (x: number, z: number, k: string) => boolean;
  private onTrunk?: (x: number, z: number, r: number, topY: number) => void;
  private areaHalfSize: number;
  private mats: Record<'bark' | 'palmBark' | 'bamboo' | 'clump' | 'frond' | 'broad' | 'flower', MatInfo>;
  private textures: WebGLTexture[] = [];
  private buffers: WebGLBuffer[] = [];
  private vaos: WebGLVertexArrayObject[] = [];
  private batches: Batch[] = [];
  private frustum = new Float32Array(24);
  private time = 0;
  private windSpeed = 6.5;

  constructor(gl: WebGL2RenderingContext, sky: any, o: TreeSystemOptions = {}) {
    this.gl = gl; this.sky = sky; this.seed = o.seed ?? 7;
    this.getHeight = o.getHeight ?? (() => 0);
    this.canPlace = o.canPlace ?? (() => true);
    this.onTrunk = o.onTrunk;
    this.areaHalfSize = o.areaHalfSize ?? 360;

    const { vs, depthFs, fs } = parseShaders(TREE_GLSL);
    this.prog = this.makeProg(vs, fs);
    this.depthProg = this.makeProg(vs, depthFs);
    this.mats = this.createMaterials();
    this.tryLoadKTX2(o.ktx2Url ?? '/textures/jungle.ktx2');

    const r = (a = 0, b = 1) => this.rand(a, b);
    const m = o.isMobile ? 0.85 : 1.35;
    const emergent = buildCanopyMesh(20, this.mats, r, true) as Pair[];
    const mid = buildCanopyMesh(12, this.mats, r, false) as Pair[];
    const bush = buildBushMesh(this.mats, r) as Pair[];

    const specs: [string, Pair[], number, number, number, number, number, boolean][] = [
      ['canopy', emergent, 120, 0.85, 1.25, 0.8, 19, true],
      ['canopy', mid, 210, 0.72, 1.18, 0.55, 12, true],
      ['palm', buildPalmMesh(this.mats, r) as Pair[], 70, 0.8, 1.18, 0.35, 10, false],
      ['palm', buildPalmMesh(this.mats, r) as Pair[], 65, 0.92, 1.38, 0.35, 10, false],
      ['bamboo', buildBambooMesh(this.mats, r) as Pair[], 90, 0.78, 1.15, 1.0, 9, false],
      ['sapling', buildSaplingMesh(this.mats, r) as Pair[], 180, 0.75, 1.22, 0.25, 5, false],
      ['broadleaf', buildBroadleafMesh(this.mats, r) as Pair[], 240, 0.75, 1.35, 0, 0, false],
      ['bush', bush, 680, 0.8, 1.55, 0, 0, true],
      ['fern', buildFernMesh(this.mats, r) as Pair[], 1250, 0.65, 1.45, 0, 0, false],
      ['flower', buildFlowerMesh(this.mats, r) as Pair[], 220, 0.7, 1.25, 0, 0, false],
      ['log', buildLogMesh(this.mats) as Pair[], 40, 0.85, 1.35, 0, 0, false],
      ['ground', buildGroundMesh(this.mats, r) as Pair[], 1800, 0.65, 1.4, 0, 0, false],
      ['mountainCanopy', emergent, 180, 0.75, 1.2, 0.75, 18, false],
      ['mountainCanopy', mid, 280, 0.65, 1.1, 0.5, 11, false],
      ['mountainBush', bush, 950, 0.9, 1.8, 0, 0, false],
    ];
    specs.forEach(([k, p, n, s0, s1, cr, ch, keep]) => this.scatterChunked(k, p, Math.round(n * m), s0, s1, cr, ch, keep));
  }

  private rand(a = 0, b = 1): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return a + (b - a) * (this.seed / 2147483647);
  }

  private async tryLoadKTX2(url: string): Promise<void> {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (!res.ok) return;
      const { KTX2Loader } = await import('three/examples/jsm/loaders/KTX2Loader.js');
      const loader = new KTX2Loader().setTranscoderPath('/basis/');
      const tex = await loader.loadAsync(url);
      const gl = this.gl, mip = (tex as any).mipmaps?.[0];
      if (mip?.data) {
        gl.bindTexture(gl.TEXTURE_2D, this.mats.clump.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mip.width, mip.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mip.data);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      tex.dispose(); loader.dispose();
    } catch {}
  }

  private makeProg(v: string, f: string): Prog {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Tree shader error');
      gl.attachShader(p, s); gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'Tree link error');
    const c = new Map<string, WebGLUniformLocation | null>();
    return { p, u: n => (c.has(n) ? c.get(n)! : (c.set(n, gl.getUniformLocation(p, n)), c.get(n)!)) };
  }

  private uploadCanvas(cv: HTMLCanvasElement, rep = false, premul = false): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!, wrap = rep ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premul ? 1 : 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    this.textures.push(t);
    return t;
  }

  private makePBRMat(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, isFoliage: boolean, isBark: boolean, roughness: number, swayH: number, rep = false): MatInfo {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d')!, w, h);
    const tex = this.uploadCanvas(cv, rep, isFoliage);
    const normTex = this.uploadCanvas(canvasToNormalCanvas(cv, isFoliage ? 1.8 : 3.4), rep, false);
    return { tex, normTex, isFoliage, isBark, roughness, swayH };
  }

  private createMaterials() {
    const clump = this.makePBRMat(512, 512, ctx => {
      for (let i = 0; i < 190; i++) {
        const a = this.rand(0, TWO_PI), r = Math.sqrt(this.rand()) * 174;
        drawLeaf(ctx, 256 + Math.cos(a) * r, 256 + Math.sin(a) * r, this.rand(50, 86), this.rand(18, 31), a + this.rand(0.8, 2.3), this.rand() < 0.14 ? this.rand(66, 86) : this.rand(88, 134), this.rand(19, 38));
      }
    }, true, false, 0.58, 18);

    const frond = this.makePBRMat(256, 1024, ctx => {
      ctx.strokeStyle = '#566b22'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(128, 1024); ctx.lineTo(128, 18); ctx.stroke();
      for (let i = 0; i < 56; i++) {
        const y = 995 - i * 17, len = 56 + 94 * Math.sin((Math.PI * (i + 4)) / 62);
        for (const s of [-1, 1]) drawLeaf(ctx, 128, y, len, 11, s * this.rand(0.84, 1.12), this.rand(82, 116), this.rand(21, 36));
      }
    }, true, false, 0.52, 12);

    const broad = this.makePBRMat(256, 768, ctx => {
      drawLeaf(ctx, 128, 764, 756, 228, 0, 104, 31, 60);
      ctx.globalCompositeOperation = 'destination-out'; ctx.lineWidth = 4;
      for (let i = 0; i < 10; i++) { const y = this.rand(110, 630), s = i % 2 ? 1 : -1; ctx.beginPath(); ctx.moveTo(128 + s * 135, y - 42); ctx.lineTo(128 + s * this.rand(28, 74), y); ctx.stroke(); }
    }, true, false, 0.44, 4);

    const flower = this.makePBRMat(256, 256, ctx => {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TWO_PI + this.rand(-0.2, 0.2);
        drawLeaf(ctx, 128, 134, this.rand(74, 104), this.rand(28, 42), a, i % 2 === 0 ? this.rand(4, 18) : this.rand(24, 42), this.rand(46, 58), 88);
      }
      ctx.fillStyle = '#fde047'; ctx.beginPath(); ctx.arc(128, 134, 16, 0, TWO_PI); ctx.fill();
    }, true, false, 0.48, 2.5);

    const bark = this.makePBRMat(256, 512, (ctx, w, h) => {
      ctx.fillStyle = '#4e3c2b'; ctx.fillRect(0, 0, w, h);
      const pal = ['#35271a', '#69523d', '#5a4431', '#2b1f14', '#435526', '#7b644c'];
      for (let i = 0; i < 2600; i++) { ctx.fillStyle = pal[i % pal.length]; ctx.fillRect(this.rand(0, w), this.rand(0, h), this.rand(1.5, 7), this.rand(4, 44)); }
    }, false, true, 0.92, 18, true);

    const palmBark = this.makePBRMat(256, 512, (ctx, w, h) => {
      ctx.fillStyle = '#6f5c47'; ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        ctx.fillStyle = 'rgba(42,32,22,0.55)'; ctx.fillRect(0, y, w, 4);
        ctx.fillStyle = 'rgba(155,136,112,0.35)'; ctx.fillRect(0, y + 4, w, 3);
      }
      for (let i = 0; i < 900; i++) { ctx.fillStyle = i % 2 ? 'rgba(48,38,26,0.35)' : 'rgba(128,112,92,0.28)'; ctx.fillRect(this.rand(0, w), this.rand(0, h), this.rand(1, 3), this.rand(6, 20)); }
    }, false, true, 0.88, 12, true);

    const bamboo = this.makePBRMat(128, 256, (ctx, w, h) => {
      ctx.fillStyle = '#537625'; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 420; i++) { ctx.fillStyle = i % 2 ? '#6c9132' : '#3d5818'; ctx.fillRect(this.rand(0, w), this.rand(0, h), this.rand(1, 3), this.rand(8, 28)); }
      for (let y = 0; y < h; y += 64) { ctx.fillStyle = '#2d4010'; ctx.fillRect(0, y, w, 4); ctx.fillStyle = '#b4c96d'; ctx.fillRect(0, y + 4, w, 3); }
    }, false, false, 0.65, 10, true);

    return { bark, palmBark, bamboo, clump, frond, broad, flower };
  }

  addLayout(kind: 'canopy' | 'palm' | 'bamboo' | 'bush' | 'fern' | 'vines' | 'flower' | 'sapling' | 'log', list: number[][], size = 12): void {
    if (!list.length) return;
    const r = (a = 0, b = 1) => this.rand(a, b);
    const parts = (kind === 'canopy' ? buildCanopyMesh(size, this.mats, r, size >= 16)
      : kind === 'palm' ? buildPalmMesh(this.mats, r)
      : kind === 'bamboo' ? buildBambooMesh(this.mats, r)
      : kind === 'sapling' ? buildSaplingMesh(this.mats, r)
      : kind === 'bush' ? buildBushMesh(this.mats, r)
      : kind === 'fern' ? buildFernMesh(this.mats, r)
      : kind === 'flower' ? buildFlowerMesh(this.mats, r)
      : kind === 'log' ? buildLogMesh(this.mats)
      : buildVinesMesh(this.mats, r)) as Pair[];
    this.scatterChunked(kind, parts, list.length, 1, 1, 0, 0, false, list);
  }

  private scatterChunked(kind: string, parts: Pair[], count: number, s0: number, s1: number, cr: number, ch: number, keep: boolean, fixed?: number[][]): void {
    const pls: [number, number, number, number, number, number, number][] = [];
    if (fixed) {
      for (const [x, z, ry, sc] of fixed) {
        const v = this.rand(0.76, 1.06);
        pls.push([x, z, ry, sc, v * 0.88, v, v * 0.78]);
      }
    } else {
      for (let t = 0; t < count * 35 && pls.length < count; t++) {
        const x = this.rand(-this.areaHalfSize, this.areaHalfSize), z = this.rand(-this.areaHalfSize, this.areaHalfSize);
        const cl = clumpNoise(x, z, 28, this.seed * 0.01) * (0.45 + 0.55 * clumpNoise(x, z, 9, this.seed * 0.03 + 7));
        if (this.rand() > 0.28 + 1.45 * cl * cl || !this.canPlace(x, z, kind)) continue;
        const sc = this.rand(s0, s1) * (0.85 + 0.3 * cl), v = this.rand(0.65, 1.12), pal = this.rand();
        let tr = v * this.rand(0.84, 1.04), tg = v * this.rand(0.94, 1.08), tb = v * this.rand(0.74, 0.94);
        if (kind === 'flower') { tr = this.rand(0.95, 1.15); tg = this.rand(0.65, 0.95); tb = this.rand(0.45, 0.75); }
        else if (pal > 0.82) { tr = v * 1.02; tg = v * 1.04; tb = v * 0.64; }
        else if (pal < 0.20) { tr = v * 0.58; tg = v * 0.78; tb = v * 0.64; }
        pls.push([x, z, this.rand(0, TWO_PI), sc, tr, tg, tb]);
        if (cr > 0 && this.onTrunk) this.onTrunk(x, z, cr * sc, this.getHeight(x, z) + ch * sc);
      }
    }
    if (!pls.length) { if (!keep) parts.forEach(([g]) => g.dispose()); return; }

    const buckets = new Map<string, typeof pls>();
    const cell = fixed ? 2048 : Math.max(120, (this.areaHalfSize * 2) / 4);
    for (const item of pls) {
      const key = `${Math.floor(item[0] / cell)},${Math.floor(item[1] / cell)}`;
      let b = buckets.get(key); if (!b) buckets.set(key, b = []);
      b.push(item);
    }

    const gl = this.gl, dummy = new THREE.Object3D();
    for (const [geom, mat] of parts) {
      const pos = geom.attributes.position.array as Float32Array, idxA = geom.index;
      const idx = idxA ? (idxA.array instanceof Uint32Array ? idxA.array : new Uint32Array(idxA.array)) : new Uint32Array(pos.length / 3).map((_, k) => k);
      const mkStatic = (arr: Float32Array) => { const b = gl.createBuffer()!; this.buffers.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); return b; };
      const pBuf = mkStatic(pos), nBuf = mkStatic(geom.attributes.normal.array as Float32Array), uBuf = mkStatic(geom.attributes.uv.array as Float32Array);
      const eBuf = gl.createBuffer()!; this.buffers.push(eBuf); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

      for (const list of buckets.values()) {
        const n = list.length, matData = new Float32Array(n * 16), tintData = new Float32Array(n * 3);
        let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
        for (let i = 0; i < n; i++) {
          const [x, z, ry, sc, tr, tg, tb] = list[i], y = this.getHeight(x, z) - (kind === 'log' ? -0.12 : 0.35);
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
          dummy.position.set(x, y, z); dummy.rotation.y = ry;
          dummy.scale.set(sc * this.rand(0.9, 1.1), sc * this.rand(0.88, 1.14), sc * this.rand(0.9, 1.1));
          dummy.updateMatrix();
          matData.set(dummy.matrix.elements, i * 16);
          tintData.set([tr, tg, tb], i * 3);
        }
        const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5 + 8, cz = (minZ + maxZ) * 0.5;
        const radius = Math.hypot(maxX - cx, maxY - cy + 12, maxZ - cz) + 22;

        const vao = gl.createVertexArray()!; this.vaos.push(vao); gl.bindVertexArray(vao);
        const bindAttr = (loc: number, buf: WebGLBuffer, sz: number) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0); };
        bindAttr(0, pBuf, 3); bindAttr(1, nBuf, 3); bindAttr(2, uBuf, 2);

        const mb = gl.createBuffer()!; this.buffers.push(mb); gl.bindBuffer(gl.ARRAY_BUFFER, mb); gl.bufferData(gl.ARRAY_BUFFER, matData, gl.STATIC_DRAW);
        for (let c = 0; c < 4; c++) { gl.enableVertexAttribArray(3 + c); gl.vertexAttribPointer(3 + c, 4, gl.FLOAT, false, 64, c * 16); gl.vertexAttribDivisor(3 + c, 1); }

        const tb = gl.createBuffer()!; this.buffers.push(tb); gl.bindBuffer(gl.ARRAY_BUFFER, tb); gl.bufferData(gl.ARRAY_BUFFER, tintData, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(7, 1);

        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eBuf);
        gl.bindVertexArray(null);
        this.batches.push({ vao, indexCount: idx.length, instanceCount: n, mat, cx, cy, cz, radius });
      }
      if (!keep) geom.dispose();
    }
  }

  setParams(p: { wind?: number }): void { if (p.wind !== undefined) this.windSpeed = p.wind; }
  reset(): void { this.windSpeed = 6.5; }
  update(dt: number): void { if (!this.sky?.state?.paused) this.time += dt; }

  renderDepth(lightVP: Float32Array): void {
    const gl = this.gl, P = this.depthProg, s = this.sky?.state ?? {}, wa = s.windAngle ?? 0.52;
    extractFrustum(lightVP, this.frustum);
    gl.useProgram(P.p); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.uniformMatrix4fv(P.u('uVP'), false, lightVP);
    gl.uniform1f(P.u('uTime'), s.time ?? this.time);
    gl.uniform1f(P.u('uWind'), Math.max(0.05, Math.min((s.wind ?? this.windSpeed) / 10, 2.2)));
    gl.uniform2f(P.u('uWindDir'), Math.cos(wa), Math.sin(wa));
    gl.uniform1i(P.u('uMap'), 0); gl.activeTexture(gl.TEXTURE0);
    for (const b of this.batches) {
      if (!sphereInFrustum(this.frustum, b.cx, b.cy, b.cz, b.radius)) continue;
      gl.uniform1f(P.u('uFoliage'), b.mat.isFoliage ? 1 : 0);
      gl.uniform1f(P.u('uSwayH'), b.mat.swayH);
      gl.bindTexture(gl.TEXTURE_2D, b.mat.tex); gl.bindVertexArray(b.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, 0, b.instanceCount);
    }
    gl.bindVertexArray(null);
  }

  render(cam: any, matVP: Float32Array, shadows?: ShadowMapRenderer | null): void {
    const gl = this.gl, s = this.sky?.state ?? {}, sun = s.sun ?? [0.4, 0.7, 0.5], moon = s.moon ?? [-0.4, 0.5, -0.5], wa = s.windAngle ?? 0.52;
    extractFrustum(matVP, this.frustum);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND);
    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.u('uVP'), false, matVP);
    gl.uniform3fv(this.prog.u('uSun'), sun); gl.uniform3fv(this.prog.u('uMoon'), moon); gl.uniform3fv(this.prog.u('uCam'), cam.pos);
    const L = this.sky?.getLighting?.(cam.pos);
    if (L) {
      gl.uniform3fv(this.prog.u('uSunCol'), L.sunCol ?? L.mainColor);
      gl.uniform3fv(this.prog.u('uMoonCol'), L.moonCol ?? [0, 0, 0]);
      gl.uniform3fv(this.prog.u('uSkyAmb'), L.skyAmbient);
      gl.uniform3fv(this.prog.u('uGndAmb'), L.groundAmbient);
      gl.uniform3fv(this.prog.u('uFogCol'), L.fogCol ?? [0.42, 0.58, 0.74]);
      if (L.drift2) gl.uniform2fv(this.prog.u('uDrift2'), L.drift2);
    }
    gl.uniform1f(this.prog.u('uTime'), s.time ?? this.time);
    gl.uniform1f(this.prog.u('uWind'), Math.max(0.05, Math.min((s.wind ?? this.windSpeed) / 10, 2.2)));
    gl.uniform1f(this.prog.u('uRain'), s.rain ?? 0);
    gl.uniform1f(this.prog.u('uFlash'), s.flash ?? 0);
    gl.uniform2f(this.prog.u('uWindDir'), Math.cos(wa), Math.sin(wa));
    gl.uniform1i(this.prog.u('uMap'), 0);
    gl.uniform1i(this.prog.u('uNormMap'), 1);
    gl.uniform1i(this.prog.u('uShadowMap'), 8);
    if (shadows) {
      gl.uniform1f(this.prog.u('uHasShadow'), 1);
      shadows.bind({ uShadowMap: this.prog.u('uShadowMap'), uLVP: this.prog.u('uLVP'), uShadowMapSize: this.prog.u('uShadowMapSize') }, 8);
    } else gl.uniform1f(this.prog.u('uHasShadow'), 0);

    for (const b of this.batches) {
      if (!sphereInFrustum(this.frustum, b.cx, b.cy, b.cz, b.radius)) continue;
      if (b.mat.isFoliage) { gl.disable(gl.CULL_FACE); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
      else { gl.enable(gl.CULL_FACE); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
      gl.uniform1f(this.prog.u('uFoliage'), b.mat.isFoliage ? 1 : 0);
      gl.uniform1f(this.prog.u('uBark'), b.mat.isBark ? 1 : 0);
      gl.uniform1f(this.prog.u('uRough'), b.mat.roughness);
      gl.uniform1f(this.prog.u('uSwayH'), b.mat.swayH);
      gl.uniform1f(this.prog.u('uHasNorm'), b.mat.normTex ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.mat.tex);
      if (b.mat.normTex) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b.mat.normTex); }
      gl.bindVertexArray(b.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, 0, b.instanceCount);
    }
    gl.bindVertexArray(null); gl.disable(gl.CULL_FACE); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.prog.p); gl.deleteProgram(this.depthProg.p);
    this.vaos.forEach(v => gl.deleteVertexArray(v));
    this.buffers.forEach(b => gl.deleteBuffer(b));
    this.textures.forEach(t => gl.deleteTexture(t));
    this.batches = [];
  }
}

const jHash = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };

export const jungleCanPlace = (ox = 0, oz = 0) => (x: number, z: number) => {
  const d = oz - z;
  return !(d > -8 && d < 55 && Math.abs(x - ox) < 20);
};

export function dressJungle(trees: TreeSystem, rocks: any, getHeight: (x: number, z: number) => number, ox = 0, oz = 0, mobile = false): void {
  const at = (list: [number, number, number][]) => list.map(([x, d, sc], i) => [ox + x, oz - d, jHash(i + x) * 6.283, sc]);
  trees.addLayout('canopy', at([[5.6, 7.5, 1.15]]), 18);
  trees.addLayout('palm', at([[-8.5, 12, 0.85], [7, 11, 1.1], [2.5, 28, 0.8], [-4, 40, 0.92], [12, 30, 1.0]]));
  trees.addLayout('bamboo', at([[-6.5, 17, 1.1], [-8.5, 19, 1.2], [-5.5, 21, 0.9]]));
  trees.addLayout('canopy', at([[4, 18, 0.78], [9.5, 22, 0.88], [-10, 26, 0.92]]), 12);
  trees.addLayout('bush', at([[-6.5, 9, 0.9], [-7.5, 11.5, 1.3], [-5.8, 13, 1], [-9, 14, 1.5], [2, 27, 1.1], [5, 25, 1.3], [7.5, 24, 1.2], [10, 20, 1.4], [-3, 30, 1.2]]));
  trees.addLayout('flower', at([[-4.2, 8.5, 1.0], [3.8, 10.2, 1.1], [-5.2, 15.5, 0.9], [6.2, 16.0, 1.0]]));
  const wall = (n: number, seed: number, clear: number, s0: number, s1: number): [number, number, number][] => {
    const out: [number, number, number][] = [], want = mobile ? Math.round(n * 0.5) : n;
    for (let i = 0; out.length < want && i < n * 6; i++) {
      const x = (jHash(i * 3 + seed) - 0.5) * 70, d = 4 + jHash(i * 7 + seed + 1) * 66;
      if (Math.abs(x) > clear + d * 0.12 || d > 44) out.push([x, d, s0 + jHash(i + seed + 2) * (s1 - s0)]);
    }
    return out;
  };
  trees.addLayout('canopy', at(wall(55, 11, 8, 0.65, 0.95)), 12);
  trees.addLayout('canopy', at(wall(28, 23, 10, 0.7, 0.95)), 19);
  trees.addLayout('palm', at(wall(25, 37, 8, 0.65, 1.05)));
  trees.addLayout('bush', at(wall(240, 53, 5.5, 0.7, 1.5)));
  trees.addLayout('fern', at(wall(280, 71, 4.5, 0.6, 1.25)));
  const x = ox - 2.6, z = oz - 13;
  rocks.addRock({ kind: 'mossRock', x, y: getHeight(x, z) - 0.15, z, scale: 1.05, yaw: 0.6, moss: 1 });
  rocks.build();
}


