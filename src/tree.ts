import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface TreeSystemOptions {
  isMobile?: boolean;
  getHeight?: (x: number, z: number) => number;
  canPlace?: (x: number, z: number, kind: string) => boolean;
  onTrunk?: (x: number, z: number, radius: number, topY: number) => void;
  areaHalfSize?: number;
  seed?: number;
}

type GeometryMaterialPair = [THREE.BufferGeometry, MatInfo];

interface MatInfo {
  tex: WebGLTexture;
  isFoliage: boolean;
  roughness: number;
}

interface DrawBatch {
  vao: WebGLVertexArrayObject;
  indexCount: number;
  instanceCount: number;
  mat: MatInfo;
}

interface Program {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

const TWO_PI = Math.PI * 2;
const GOLDEN_ANGLE = 2.39996;

const vhash = (i: number, j: number, s: number) => {
  const n = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453;
  return n - Math.floor(n);
};

const clumpNoise = (x: number, z: number, scale: number, seed: number) => {
  const u = x / scale, v = z / scale;
  const i = Math.floor(u), j = Math.floor(v);
  const fu = u - i, fv = v - j;
  const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv);
  const a = vhash(i, j, seed), b = vhash(i + 1, j, seed);
  const c = vhash(i, j + 1, seed), d = vhash(i + 1, j + 1, seed);
  return (a + (b - a) * su) + ((c + (d - c) * su) - (a + (b - a) * su)) * sv;
};

const TREE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec2 aUv;
layout(location=3) in vec4 aM0;
layout(location=4) in vec4 aM1;
layout(location=5) in vec4 aM2;
layout(location=6) in vec4 aM3;
layout(location=7) in vec3 aTint;

uniform mat4 uVP;
uniform float uTime, uWind, uFoliage;
uniform vec2 uWindDir;

out vec3 vW, vN, vTint;
out vec2 vUv;

void main() {
  mat4 inst = mat4(aM0, aM1, aM2, aM3);
  vec3 o = inst[3].xyz;
  float sc = length(inst[0].xyz);
  float y = clamp(aPos.y / 16.0, 0.0, 1.0);
  float bend = y * y * (3.0 - y) * 0.5;
  float ph = o.x * 0.13 + o.z * 0.17;
  float gustWave = 0.5 + 0.5 * sin(uTime * 0.24 - o.x * 0.028 - o.z * 0.022);
  float gust = (sin(uTime * 1.15 + ph) + 0.35 * sin(uTime * 2.6 + ph * 2.1)) * (0.45 + 0.85 * gustWave * gustWave);
  vec3 pos = aPos;
  vec3 wDir = vec3(uWindDir.x, 0.0, uWindDir.y);
  vec3 localDir = (wDir * mat3(inst)) / max(sc * sc, 1e-4);
  pos += localDir * uWind * gust * bend * 1.05;
  pos.y -= abs(gust) * uWind * bend * 0.18;
  if (uFoliage > 0.5) {
    pos.y += sin(uTime * 4.6 + aPos.x * 2.7 + aPos.z * 3.1 + ph) * 0.06 * uWind * aUv.y;
  }
  vec4 wp = inst * vec4(pos, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(inst) * aNorm);
  vUv = aUv;
  vTint = aTint;
  gl_Position = uVP * wp;
}
`;

const TREE_FS = `#version 300 es
precision highp float;
in vec3 vW, vN, vTint;
in vec2 vUv;

uniform sampler2D uMap;
uniform vec3 uSun, uCam;
uniform float uRain, uFoliage;

out vec4 o;

void main() {
  vec4 tex = texture(uMap, vUv);
  float vFar = 0.0;
  if (uFoliage > 0.5) {
    vec2 fw = fwidth(vUv) * 512.0;
    vFar = clamp((log2(max(max(fw.x, fw.y), 1.0)) - 0.8) / 2.4, 0.0, 1.0);
    float al = mix(tex.a, smoothstep(0.08, 0.28, tex.a), vFar);
    if (al < 0.42) discard;
  }

  vec3 alb = pow(tex.rgb, vec3(2.2)) * vTint;
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  bool backFace = uFoliage > 0.5 && !gl_FrontFacing;
  if (backFace) {
    N = -N;
    float lum = dot(alb, vec3(0.34, 0.50, 0.16));
    alb = mix(alb, vec3(0.135, 0.162, 0.095) * (0.65 + 1.05 * lum), 0.48);
  }

  float sunEl = uSun.y;
  float day = smoothstep(-0.08, 0.18, sunEl);
  float sunset = smoothstep(-0.06, 0.05, sunEl) * (1.0 - smoothstep(0.08, 0.35, sunEl));
  vec3 L = sunEl > -0.02 ? normalize(uSun) : normalize(vec3(-uSun.x, max(-uSun.y, 0.25), -uSun.z));
  vec3 H = normalize(L + V);

  float rainDim = 1.0 - uRain * 0.5;
  vec3 sunCol = mix(vec3(0.11, 0.16, 0.26), mix(vec3(1.9, 1.75, 1.38), vec3(2.1, 0.92, 0.42), sunset), day) * rainDim;
  vec3 skyAmb = mix(vec3(0.025, 0.04, 0.075), mix(vec3(0.32, 0.46, 0.64), vec3(0.42, 0.30, 0.26), sunset), day) * (1.0 - uRain * 0.32);

  float ndl = max(dot(N, L), 0.0);
  float wrap = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
  float diff = uFoliage > 0.5 ? wrap : ndl;
  float hemi = N.y * 0.35 + 0.65;

  vec3 c = alb * (skyAmb * hemi + sunCol * diff);

  if (uFoliage > 0.5) {
    vec3 Hs = normalize(L + N * 0.60);
    float trans = pow(clamp(dot(V, -Hs), 0.0, 1.0), 3.2);
    c += alb * (sunCol * trans * 1.15 + skyAmb * 0.22);
  }

  float specPow = mix(uFoliage > 0.5 ? mix(24.0, 8.0, vFar) : 12.0, 64.0, uRain);
  float specStr = mix(uFoliage > 0.5 ? (backFace ? 0.03 : mix(0.12, 0.02, vFar)) : 0.04, 0.35, uRain);
  c += sunCol * pow(max(dot(N, H), 0.0), specPow) * specStr;

  float dist = length(uCam - vW);
  float fog = 1.0 - exp(-dist * dist * 0.0000075);
  vec3 fogCol = mix(vec3(0.02, 0.04, 0.07), mix(vec3(0.42, 0.58, 0.72), vec3(0.58, 0.38, 0.28), sunset), day);
  c = mix(c, fogCol, clamp(fog, 0.0, 0.62));

  o = vec4(c, 1.0);
}
`;

export class TreeSystem {
  private gl: WebGL2RenderingContext;
  private sky: any;
  private prog: Program;
  private seed: number;
  private getHeight: (x: number, z: number) => number;
  private canPlace: (x: number, z: number, kind: string) => boolean;
  private onTrunk?: (x: number, z: number, radius: number, topY: number) => void;
  private areaHalfSize: number;

  private textures: WebGLTexture[] = [];
  private buffers: WebGLBuffer[] = [];
  private vaos: WebGLVertexArrayObject[] = [];
  private batches: DrawBatch[] = [];

  private time = 0;
  private windSpeed = 6.5;

  constructor(gl: WebGL2RenderingContext, sky: any, options: TreeSystemOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    this.seed = options.seed ?? 7;
    this.getHeight = options.getHeight ?? (() => 0);
    this.canPlace = options.canPlace ?? (() => true);
    this.onTrunk = options.onTrunk;
    this.areaHalfSize = options.areaHalfSize ?? 360;

    const isMobile = !!options.isMobile;
    this.prog = this.makeProg(TREE_VS, TREE_FS);
    const mats = this.createMaterials();
    const m = isMobile ? 0.9 : 1.45;

    const tallCanopy = this.buildCanopyTree(17, mats);
    const midCanopy = this.buildCanopyTree(12, mats);
    const bushMesh = this.buildBush(mats);

    this.scatter('canopy', tallCanopy, Math.round(160 * m), 0.8, 1.25, 0.75, 16, true);
    this.scatter('canopy', midCanopy, Math.round(240 * m), 0.7, 1.15, 0.55, 11, true);
    this.scatter('palm', this.buildPalm(mats), Math.round(180 * m), 0.75, 1.25, 0.35, 9, false);
    this.scatter('broadleaf', this.buildBroadleaf(mats), Math.round(420 * m), 0.75, 1.35, 0, 0, false);
    this.scatter('bamboo', this.buildBamboo(mats), Math.round(95 * m), 0.75, 1.15, 1.1, 8, false);
    this.scatter('bush', bushMesh, Math.round(750 * m), 0.8, 1.6, 0, 0, true);
    this.scatter('fern', this.buildFern(mats), Math.round(1400 * m), 0.65, 1.55, 0, 0, false);
    this.scatter('ground', this.buildGroundCover(mats), Math.round(2200 * m), 0.65, 1.45, 0, 0, false);

    this.scatter('mountainCanopy', tallCanopy, Math.round(220 * m), 0.75, 1.2, 0.7, 15, false);
    this.scatter('mountainCanopy', midCanopy, Math.round(320 * m), 0.65, 1.1, 0.5, 10, false);
    this.scatter('mountainBush', bushMesh, Math.round(1100 * m), 0.9, 1.85, 0, 0, false);
  }

  private rand(min = 0, max = 1): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return min + (max - min) * (this.seed / 2147483647);
  }

  private makeProg(v: string, f: string): Program {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Tree shader error');
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'Tree link error');
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      u: n => {
        if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n));
        return cache.get(n)!;
      },
    };
  }

  private makeTexture(
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    repeat = false
  ): WebGLTexture {
    const gl = this.gl;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    draw(ctx, width, height);

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    this.textures.push(tex);
    return tex;
  }

  private drawLeaf(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    length: number,
    width: number,
    angle: number,
    hue: number,
    lightness: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    const grad = ctx.createLinearGradient(-width, 0, width, 0);
    grad.addColorStop(0, `hsl(${hue},55%,${lightness - 7}%)`);
    grad.addColorStop(0.5, `hsl(${hue + 8},60%,${lightness + 6}%)`);
    grad.addColorStop(1, `hsl(${hue},55%,${lightness - 3}%)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(width, -length * 0.45, 0, -length);
    ctx.quadraticCurveTo(-width, -length * 0.45, 0, 0);
    ctx.fill();

    ctx.strokeStyle = `hsla(${hue + 15},50%,${lightness + 18}%,0.7)`;
    ctx.lineWidth = Math.max(1, width * 0.04);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -length * 0.92);
    for (let i = 1; i < 6; i++) {
      const yy = (-length * i) / 7;
      for (const side of [-1, 1]) {
        ctx.moveTo(0, yy);
        ctx.lineTo(side * width * 0.35, yy - length * 0.09);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawNoisePattern(
    bg: string,
    palette: string[],
    count: number,
    maxW: number,
    maxH: number
  ) {
    return (ctx: CanvasRenderingContext2D, w: number, h: number) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = palette[i % palette.length];
        ctx.fillRect(this.rand(0, w), this.rand(0, h), this.rand(1, maxW), this.rand(2, maxH));
      }
    };
  }

  private createMaterials() {
    const clumpTex = this.makeTexture(512, 512, ctx => {
      for (let i = 0; i < 170; i++) {
        const a = this.rand(0, TWO_PI);
        const r = Math.sqrt(this.rand()) * 170;
        this.drawLeaf(
          ctx,
          256 + Math.cos(a) * r,
          256 + Math.sin(a) * r,
          this.rand(55, 90),
          this.rand(20, 32),
          a + this.rand(0.8, 2.3),
          this.rand(82, 125),
          this.rand(20, 38)
        );
      }
    });

    const frondTex = this.makeTexture(256, 1024, ctx => {
      ctx.strokeStyle = '#6b7a2a';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(128, 1024);
      ctx.lineTo(128, 20);
      ctx.stroke();
      for (let i = 0; i < 55; i++) {
        const y = 990 - i * 17;
        const len = 60 + 90 * Math.sin((Math.PI * (i + 4)) / 62);
        for (const side of [-1, 1]) {
          this.drawLeaf(ctx, 128, y, len, 11, side * this.rand(0.85, 1.1), this.rand(80, 105), this.rand(24, 36));
        }
      }
    });

    const broadTex = this.makeTexture(256, 768, ctx => {
      this.drawLeaf(ctx, 128, 766, 760, 230, 0, 100, 33);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 3;
      for (let i = 0; i < 9; i++) {
        const y = this.rand(120, 620);
        const side = i % 2 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(128 + side * 130, y - 40);
        ctx.lineTo(128 + side * this.rand(30, 80), y);
        ctx.stroke();
      }
    });

    const barkTex = this.makeTexture(
      256,
      512,
      this.drawNoisePattern('#54402e', ['#2e2218', '#6f5a43', '#3d3022', '#4f5a2c'], 2600, 7, 40),
      true
    );

    const greenTex = this.makeTexture(
      128,
      256,
      this.drawNoisePattern('#6c8a2f', ['#86a83c', '#557022', '#a9b860'], 500, 4, 20),
      true
    );

    return {
      bark: { tex: barkTex, isFoliage: false, roughness: 0.95 },
      green: { tex: greenTex, isFoliage: false, roughness: 0.9 },
      clump: { tex: clumpTex, isFoliage: true, roughness: 0.6 },
      frond: { tex: frondTex, isFoliage: true, roughness: 0.6 },
      broad: { tex: broadTex, isFoliage: true, roughness: 0.6 },
    };
  }

  private buildBranch(points: THREE.Vector3[], rBottom: number, rTop: number, buttress = 0): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3(points);
    const geom = new THREE.TubeGeometry(curve, 14, 1, 8, false);
    const pos = geom.attributes.position;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const center = curve.getPointAt(t);
      for (let j = 0; j <= 8; j++) {
        const idx = i * 9 + j;
        const radius =
          THREE.MathUtils.lerp(rBottom, rTop, t) *
          (1 + buttress * Math.max(0, 1 - t * 7) * (1 + 0.8 * Math.cos((j / 8) * TWO_PI * 3)));
        pos.setXYZ(
          idx,
          center.x + (pos.getX(idx) - center.x) * radius,
          center.y + (pos.getY(idx) - center.y) * radius,
          center.z + (pos.getZ(idx) - center.z) * radius
        );
      }
    }
    geom.computeVertexNormals();
    return geom;
  }

  private buildLeafCard(
    width: number,
    length: number,
    droop: number,
    pitch: number,
    yaw: number,
    offset: THREE.Vector3
  ): THREE.BufferGeometry {
    const geom = new THREE.PlaneGeometry(width, length, 2, 5);
    geom.translate(0, length / 2, 0);
    geom.rotateX(Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getZ(i) / length;
      pos.setY(i, Math.abs(pos.getX(i)) * 0.25 - droop * length * t * t);
    }
    geom.computeVertexNormals();
    geom.rotateX(-pitch);
    geom.rotateY(yaw);
    geom.translate(offset.x, offset.y, offset.z);
    return geom;
  }

  private buildCanopyTree(height: number, mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const woodGeoms: THREE.BufferGeometry[] = [
      this.buildBranch(
        [
          new THREE.Vector3(0, -1.2, 0),
          new THREE.Vector3(this.rand(-0.4, 0.4), height * 0.35, this.rand(-0.4, 0.4)),
          new THREE.Vector3(this.rand(-0.6, 0.6), height * 0.7, this.rand(-0.6, 0.6)),
          new THREE.Vector3(0, height, 0),
        ],
        height * 0.032,
        height * 0.012,
        1.4
      ),
    ];

    const leafGeoms: THREE.BufferGeometry[] = [];
    const addCluster = (center: THREE.Vector3, radius: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const u = this.rand(-1, 1);
        const theta = this.rand(0, TWO_PI);
        const s = Math.sqrt(1 - u * u);
        const pos = center
          .clone()
          .add(new THREE.Vector3(s * Math.cos(theta) * radius, u * radius * 0.5, s * Math.sin(theta) * radius));
        const size = this.rand(1.4, 2.3);
        leafGeoms.push(this.buildLeafCard(size, size, 0.15, this.rand(-0.5, 0.9), this.rand(0, TWO_PI), pos));
      }
    };

    for (let i = 0; i < 9; i++) {
      const angle = i * GOLDEN_ANGLE;
      const y = height * (0.58 + 0.04 * i);
      const reach = this.rand(3, 6) * (1 - i * 0.05);
      const start = new THREE.Vector3(0, y, 0);
      const end = new THREE.Vector3(Math.cos(angle) * reach, y + this.rand(1.5, 3), Math.sin(angle) * reach);
      const mid = start.clone().lerp(end, 0.5);
      mid.y += 1;
      woodGeoms.push(this.buildBranch([start, mid, end], height * 0.012, 0.04));
      addCluster(end, 2.0, 22);
      addCluster(mid, 1.3, 6);
      if (i < 5) {
        const v = mid.clone();
        woodGeoms.push(
          this.buildBranch(
            [
              v,
              new THREE.Vector3(v.x + this.rand(-0.5, 0.5), v.y * 0.6, v.z),
              new THREE.Vector3(v.x, this.rand(1, 4), v.z + this.rand(-0.5, 0.5)),
            ],
            0.035,
            0.02
          )
        );
      }
    }

    addCluster(new THREE.Vector3(0, height + 0.8, 0), 2.3, 26);

    return [
      [mergeGeometries(woodGeoms)!, mats.bark],
      [mergeGeometries(leafGeoms)!, mats.clump],
    ];
  }

  private buildBush(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 20; i++) {
      const a = i * GOLDEN_ANGLE;
      const r = this.rand(0.15, 1.25);
      const y = this.rand(0.15, 1.25);
      const size = this.rand(1.2, 2.0);
      leaves.push(
        this.buildLeafCard(
          size,
          size,
          0.2,
          this.rand(-0.35, 0.95),
          a + this.rand(-0.5, 0.5),
          new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
        )
      );
    }
    return [[mergeGeometries(leaves)!, mats.clump]];
  }

  private buildPalm(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const h = this.rand(8, 11);
    const lean = this.rand(1, 2.4);
    const top = new THREE.Vector3(lean, h, 0);
    const trunk = this.buildBranch(
      [
        new THREE.Vector3(0, -0.8, 0),
        new THREE.Vector3(lean * 0.2, h * 0.4, 0),
        new THREE.Vector3(lean * 0.6, h * 0.75, 0),
        top,
      ],
      0.28,
      0.15,
      0.4
    );

    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      fronds.push(this.buildLeafCard(1.5, this.rand(4, 5), this.rand(0.35, 0.7), 1.1 - (i / 16) * 1.3, i * GOLDEN_ANGLE, top));
    }
    return [
      [trunk, mats.bark],
      [mergeGeometries(fronds)!, mats.frond],
    ];
  }

  private buildBroadleaf(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 11; i++) {
      leaves.push(
        this.buildLeafCard(
          this.rand(0.8, 1.2),
          this.rand(2, 3),
          this.rand(0.3, 0.75),
          this.rand(0.3, 1.3),
          i * GOLDEN_ANGLE,
          new THREE.Vector3(0, 1 + i * 0.14, 0)
        )
      );
    }
    const stem = this.buildBranch(
      [new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0.05, 1, 0), new THREE.Vector3(0, 2.5, 0)],
      0.17,
      0.07
    );
    return [
      [stem, mats.green],
      [mergeGeometries(leaves)!, mats.broad],
    ];
  }

  private buildBamboo(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const culms: THREE.BufferGeometry[] = [];
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const x = this.rand(-1.2, 1.2);
      const z = this.rand(-1.2, 1.2);
      const h = this.rand(6, 10);
      const top = new THREE.Vector3(x * 1.9, h, z * 1.9);
      culms.push(this.buildBranch([new THREE.Vector3(x, -0.6, z), new THREE.Vector3(x * 1.2, h * 0.5, z * 1.2), top], 0.08, 0.035));
      for (let j = 0; j < 12; j++) {
        const pos = new THREE.Vector3(x, 0, z).lerp(top, this.rand(0.45, 1));
        leaves.push(this.buildLeafCard(0.45, this.rand(0.9, 1.4), 0.4, this.rand(-0.2, 0.5), this.rand(0, TWO_PI), pos));
      }
    }
    return [
      [mergeGeometries(culms)!, mats.green],
      [mergeGeometries(leaves)!, mats.frond],
    ];
  }

  private buildFern(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      fronds.push(this.buildLeafCard(0.55, this.rand(1, 1.6), this.rand(0.55, 0.85), this.rand(0.6, 1.1), i * GOLDEN_ANGLE, new THREE.Vector3(0, 0.1, 0)));
    }
    return [[mergeGeometries(fronds)!, mats.frond]];
  }

  private buildGroundCover(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      fronds.push(this.buildLeafCard(0.7, this.rand(0.4, 0.8), 0.5, this.rand(0.8, 1.3), i * GOLDEN_ANGLE, new THREE.Vector3(0, 0, 0)));
    }
    return [[mergeGeometries(fronds)!, mats.frond]];
  }

  private scatter(
    kind: string,
    parts: GeometryMaterialPair[],
    count: number,
    minScale: number,
    maxScale: number,
    collRadius: number,
    collHeight: number,
    keepGeom: boolean
  ): void {
    const placements: [number, number, number, number, number, number, number][] = [];
    const maxTries = count * 35;
    for (let t = 0; t < maxTries && placements.length < count; t++) {
      const x = this.rand(-this.areaHalfSize, this.areaHalfSize);
      const z = this.rand(-this.areaHalfSize, this.areaHalfSize);
      const cl = clumpNoise(x, z, 28, this.seed * 0.01) * (0.45 + 0.55 * clumpNoise(x, z, 9, this.seed * 0.03 + 7));
      if (this.rand() > 0.28 + 1.45 * cl * cl) continue;
      if (this.canPlace(x, z, kind)) {
        const sc = this.rand(minScale, maxScale) * (0.85 + 0.3 * cl);
        const v = this.rand(0.68, 1.14), age = this.rand();
        let tr = v * this.rand(0.92, 1.06), tg = v, tb = v * this.rand(0.84, 0.98);
        if (age > 0.91) { tr = tr * 0.7 + 0.22; tg = tg * 0.7 + 0.17; tb = tb * 0.7 + 0.07; }
        placements.push([x, z, this.rand(0, TWO_PI), sc, tr, tg, tb]);
        if (collRadius > 0 && this.onTrunk) {
          this.onTrunk(x, z, collRadius * sc, this.getHeight(x, z) + collHeight * sc);
        }
      }
    }
    if (placements.length === 0) {
      if (!keepGeom) parts.forEach(([g]) => g.dispose());
      return;
    }

    const instCount = placements.length;
    const matData = new Float32Array(instCount * 16);
    const tintData = new Float32Array(instCount * 3);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < instCount; i++) {
      const [x, z, rotY, sc, tr, tg, tb] = placements[i];
      dummy.position.set(x, this.getHeight(x, z) - 0.35, z);
      dummy.rotation.y = rotY;
      dummy.scale.set(sc * this.rand(0.90, 1.10), sc * this.rand(0.88, 1.14), sc * this.rand(0.90, 1.10));
      dummy.updateMatrix();
      matData.set(dummy.matrix.elements, i * 16);
      tintData[i * 3] = tr;
      tintData[i * 3 + 1] = tg;
      tintData[i * 3 + 2] = tb;
    }

    const gl = this.gl;
    for (const [geom, mat] of parts) {
      const pos = geom.attributes.position.array as Float32Array;
      const norm = geom.attributes.normal.array as Float32Array;
      const uv = geom.attributes.uv.array as Float32Array;
      const idxAttr = geom.index;
      const indices = idxAttr ? (idxAttr.array instanceof Uint32Array ? idxAttr.array : new Uint32Array(idxAttr.array)) : new Uint32Array(pos.length / 3).map((_, k) => k);

      const vao = gl.createVertexArray()!;
      this.vaos.push(vao);
      gl.bindVertexArray(vao);

      const addVBO = (loc: number, arr: Float32Array, size: number) => {
        const b = gl.createBuffer()!;
        this.buffers.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      addVBO(0, pos, 3);
      addVBO(1, norm, 3);
      addVBO(2, uv, 2);

      const matBuf = gl.createBuffer()!;
      this.buffers.push(matBuf);
      gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
      gl.bufferData(gl.ARRAY_BUFFER, matData, gl.STATIC_DRAW);
      for (let c = 0; c < 4; c++) {
        gl.enableVertexAttribArray(3 + c);
        gl.vertexAttribPointer(3 + c, 4, gl.FLOAT, false, 64, c * 16);
        gl.vertexAttribDivisor(3 + c, 1);
      }

      const tintBuf = gl.createBuffer()!;
      this.buffers.push(tintBuf);
      gl.bindBuffer(gl.ARRAY_BUFFER, tintBuf);
      gl.bufferData(gl.ARRAY_BUFFER, tintData, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(7);
      gl.vertexAttribPointer(7, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(7, 1);

      const ebo = gl.createBuffer()!;
      this.buffers.push(ebo);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

      gl.bindVertexArray(null);
      if (!keepGeom) geom.dispose();

      this.batches.push({ vao, indexCount: indices.length, instanceCount: instCount, mat });
    }
  }

  setParams(p: { wind?: number }): void {
    if (p.wind !== undefined) this.windSpeed = p.wind;
  }

  reset(): void {
    this.windSpeed = 6.5;
  }

  update(dt: number): void {
    if (!this.sky?.state?.paused) this.time += dt;
  }

  render(cam: any, matVP: Float32Array): void {
    const gl = this.gl;
    const sun = this.sky?.state?.sun ?? [0.4, 0.7, 0.5];
    const rain = this.sky?.state?.rain ?? 0;
    const windAng = this.sky?.state?.windAngle ?? 0.52;
    const wNorm = Math.max(0.05, Math.min(this.windSpeed / 12.0, 2.0));

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);

    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.u('uVP'), false, matVP);
    gl.uniform3fv(this.prog.u('uSun'), sun);
    gl.uniform3fv(this.prog.u('uCam'), cam.pos);
    gl.uniform1f(this.prog.u('uTime'), this.time);
    gl.uniform1f(this.prog.u('uWind'), wNorm);
    gl.uniform1f(this.prog.u('uRain'), rain);
    gl.uniform2f(this.prog.u('uWindDir'), Math.cos(windAng), Math.sin(windAng));
    gl.uniform1i(this.prog.u('uMap'), 0);

    for (let i = 0; i < this.batches.length; i++) {
      const b = this.batches[i];
      if (b.mat.isFoliage) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      gl.uniform1f(this.prog.u('uFoliage'), b.mat.isFoliage ? 1.0 : 0.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, b.mat.tex);
      gl.bindVertexArray(b.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, 0, b.instanceCount);
    }

    gl.bindVertexArray(null);
    gl.disable(gl.CULL_FACE);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.prog.p);
    this.vaos.forEach(v => gl.deleteVertexArray(v));
    this.buffers.forEach(b => gl.deleteBuffer(b));
    this.textures.forEach(t => gl.deleteTexture(t));
    this.batches = [];
  }
}
