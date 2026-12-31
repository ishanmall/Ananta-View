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
  maxDist: number;
}

interface Program {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

const TWO_PI = Math.PI * 2;
const GOLDEN_ANGLE = 2.39996;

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
uniform vec3 uCam;
uniform float uTime, uWind, uFoliage, uMaxDist;
uniform vec2 uWindDir;

out vec3 vW, vN, vTint;
out vec2 vUv;

void main() {
  mat4 inst = mat4(aM0, aM1, aM2, aM3);
  vec3 o = inst[3].xyz;
  if (length(o.xz - uCam.xz) > uMaxDist) {
    gl_Position = vec4(2.0);
    return;
  }
  float sc = length(inst[0].xyz);
  float y = clamp(aPos.y / 16.0, 0.0, 1.0);
  float bend = y * y * (3.0 - y) * 0.5;
  float ph = o.x * 0.13 + o.z * 0.17;
  float gust = sin(uTime * 1.3 + ph) + 0.4 * sin(uTime * 3.1 + ph * 2.3);
  vec3 pos = aPos;
  vec3 wDir = vec3(uWindDir.x, 0.0, uWindDir.y);
  vec3 localDir = (wDir * mat3(inst)) / max(sc * sc, 1e-4);
  pos += localDir * uWind * gust * bend * 1.15;
  if (uFoliage > 0.5) {
    pos.y += sin(uTime * 5.0 + aPos.x * 2.7 + aPos.z * 3.1 + ph) * 0.07 * uWind * aUv.y;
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
  if (uFoliage > 0.5 && tex.a < 0.45) discard;

  vec3 alb = pow(tex.rgb, vec3(2.2)) * vTint;
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (uFoliage > 0.5 && dot(N, V) < 0.0) N = -N;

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
    float back = pow(max(dot(-V, L), 0.0), 4.0) * 0.85;
    c += alb * sunCol * back;
  }

  float specPow = mix(uFoliage > 0.5 ? 24.0 : 12.0, 64.0, uRain);
  float specStr = mix(uFoliage > 0.5 ? 0.12 : 0.04, 0.35, uRain);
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
    const m = isMobile ? 0.45 : 1.0;

    const tallCanopy = this.buildCanopyTree(17, mats);
    const midCanopy = this.buildCanopyTree(12, mats);
    const bushMesh = this.buildBush(mats);

    this.scatter('canopy', tallCanopy, Math.round(130 * m), 0.85, 1.25, 0.75, 16, true, 900);
    this.scatter('canopy', midCanopy, Math.round(190 * m), 0.75, 1.15, 0.55, 11, true, 900);
    this.scatter('palm', this.buildPalm(mats), Math.round(150 * m), 0.75, 1.25, 0.35, 9, false, 700);
    this.scatter('broadleaf', this.buildBroadleaf(mats), Math.round(300 * m), 0.75, 1.35, 0, 0, false, 240);
    this.scatter('bamboo', this.buildBamboo(mats), Math.round(75 * m), 0.75, 1.15, 1.1, 8, false, 360);
    this.scatter('bush', bushMesh, Math.round(520 * m), 0.85, 1.65, 0, 0, true, 320);
    this.scatter('fern', this.buildFern(mats), Math.round(900 * m), 0.65, 1.55, 0, 0, false, 150);
    this.scatter('ground', this.buildGroundCover(mats), Math.round(1200 * m), 0.65, 1.45, 0, 0, false, 110);

    this.scatter('mountainCanopy', tallCanopy, Math.round(180 * m), 0.8, 1.25, 0.7, 15, false, 900);
    this.scatter('mountainCanopy', midCanopy, Math.round(250 * m), 0.7, 1.15, 0.5, 10, false, 900);
    this.scatter('mountainBush', bushMesh, Math.round(800 * m), 0.95, 1.9, 0, 0, false, 450);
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

  private drawNoisePattern(bg: string, palette: string[], count: number, maxW: number, maxH: number) {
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
    const clumpTex = this.makeTexture(256, 256, ctx => {
      for (let i = 0; i < 150; i++) {
        const a = this.rand(0, TWO_PI);
        const r = Math.sqrt(this.rand()) * 85;
        this.drawLeaf(
          ctx,
          128 + Math.cos(a) * r,
          128 + Math.sin(a) * r,
          this.rand(28, 46),
          this.rand(10, 16),
          a + this.rand(0.8, 2.3),
          this.rand(82, 125),
          this.rand(20, 38)
        );
      }
    });

    const frondTex = this.makeTexture(128, 512, ctx => {
      ctx.strokeStyle = '#6b7a2a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(64, 512);
      ctx.lineTo(64, 10);
      ctx.stroke();
      for (let i = 0; i < 50; i++) {
        const y = 495 - i * 9;
        const len = 30 + 45 * Math.sin((Math.PI * (i + 4)) / 56);
        for (const side of [-1, 1]) {
          this.drawLeaf(ctx, 64, y, len, 6, side * this.rand(0.85, 1.1), this.rand(80, 105), this.rand(24, 36));
        }
      }
    });

    const broadTex = this.makeTexture(128, 384, ctx => {
      this.drawLeaf(ctx, 64, 382, 380, 115, 0, 100, 33);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 2;
      for (let i = 0; i < 9; i++) {
        const y = this.rand(60, 310);
        const side = i % 2 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(64 + side * 65, y - 20);
        ctx.lineTo(64 + side * this.rand(15, 40), y);
        ctx.stroke();
      }
    });

    const barkTex = this.makeTexture(
      128,
      256,
      this.drawNoisePattern('#54402e', ['#2e2218', '#6f5a43', '#3d3022', '#4f5a2c'], 1400, 5, 22),
      true
    );

    const greenTex = this.makeTexture(
      64,
      128,
      this.drawNoisePattern('#6c8a2f', ['#86a83c', '#557022', '#a9b860'], 300, 3, 12),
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
    const segs = 8, radSegs = 6;
    const geom = new THREE.TubeGeometry(curve, segs, 1, radSegs, false);
    const pos = geom.attributes.position;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const center = curve.getPointAt(t);
      for (let j = 0; j <= radSegs; j++) {
        const idx = i * (radSegs + 1) + j;
        const radius =
          THREE.MathUtils.lerp(rBottom, rTop, t) *
          (1 + buttress * Math.max(0, 1 - t * 7) * (1 + 0.8 * Math.cos((j / radSegs) * TWO_PI * 3)));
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
    const geom = new THREE.PlaneGeometry(width, length, 1, 2);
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
        const size = this.rand(1.7, 2.7);
        leafGeoms.push(this.buildLeafCard(size, size, 0.15, this.rand(-0.5, 0.9), this.rand(0, TWO_PI), pos));
      }
    };

    for (let i = 0; i < 7; i++) {
      const angle = i * GOLDEN_ANGLE;
      const y = height * (0.58 + 0.05 * i);
      const reach = this.rand(3, 6) * (1 - i * 0.05);
      const start = new THREE.Vector3(0, y, 0);
      const end = new THREE.Vector3(Math.cos(angle) * reach, y + this.rand(1.5, 3), Math.sin(angle) * reach);
      const mid = start.clone().lerp(end, 0.5);
      mid.y += 1;
      woodGeoms.push(this.buildBranch([start, mid, end], height * 0.012, 0.04));
      addCluster(end, 2.1, 14);
      addCluster(mid, 1.3, 4);
      if (i < 4) {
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

    addCluster(new THREE.Vector3(0, height + 0.8, 0), 2.4, 18);

    return [
      [mergeGeometries(woodGeoms)!, mats.bark],
      [mergeGeometries(leafGeoms)!, mats.clump],
    ];
  }

  private buildBush(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = i * GOLDEN_ANGLE;
      const r = this.rand(0.15, 1.25);
      const y = this.rand(0.15, 1.25);
      const size = this.rand(1.5, 2.3);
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
    for (let i = 0; i < 13; i++) {
      fronds.push(this.buildLeafCard(1.6, this.rand(4, 5), this.rand(0.35, 0.7), 1.1 - (i / 13) * 1.3, i * GOLDEN_ANGLE, top));
    }
    return [
      [trunk, mats.bark],
      [mergeGeometries(fronds)!, mats.frond],
    ];
  }

  private buildBroadleaf(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      leaves.push(
        this.buildLeafCard(
          this.rand(0.85, 1.25),
          this.rand(2, 3),
          this.rand(0.3, 0.75),
          this.rand(0.3, 1.3),
          i * GOLDEN_ANGLE,
          new THREE.Vector3(0, 1 + i * 0.16, 0)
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
    for (let i = 0; i < 10; i++) {
      const x = this.rand(-1.2, 1.2);
      const z = this.rand(-1.2, 1.2);
      const h = this.rand(6, 10);
      const top = new THREE.Vector3(x * 1.9, h, z * 1.9);
      culms.push(this.buildBranch([new THREE.Vector3(x, -0.6, z), new THREE.Vector3(x * 1.2, h * 0.5, z * 1.2), top], 0.08, 0.035));
      for (let j = 0; j < 8; j++) {
        const pos = new THREE.Vector3(x, 0, z).lerp(top, this.rand(0.45, 1));
        leaves.push(this.buildLeafCard(0.5, this.rand(0.9, 1.4), 0.4, this.rand(-0.2, 0.5), this.rand(0, TWO_PI), pos));
      }
    }
    return [
      [mergeGeometries(culms)!, mats.green],
      [mergeGeometries(leaves)!, mats.frond],
    ];
  }

  private buildFern(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      fronds.push(this.buildLeafCard(0.6, this.rand(1, 1.6), this.rand(0.55, 0.85), this.rand(0.6, 1.1), i * GOLDEN_ANGLE, new THREE.Vector3(0, 0.1, 0)));
    }
    return [[mergeGeometries(fronds)!, mats.frond]];
  }

  private buildGroundCover(mats: ReturnType<TreeSystem['createMaterials']>): GeometryMaterialPair[] {
    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      fronds.push(this.buildLeafCard(0.75, this.rand(0.4, 0.8), 0.5, this.rand(0.8, 1.3), i * GOLDEN_ANGLE, new THREE.Vector3(0, 0, 0)));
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
    keepGeom: boolean,
    maxDist: number
  ): void {
    const placements: [number, number, number, number, number][] = [];
    const maxTries = count * 35;
    for (let t = 0; t < maxTries && placements.length < count; t++) {
      const x = this.rand(-this.areaHalfSize, this.areaHalfSize);
      const z = this.rand(-this.areaHalfSize, this.areaHalfSize);
      if (this.canPlace(x, z, kind)) {
        const sc = this.rand(minScale, maxScale);
        placements.push([x, z, this.rand(0, TWO_PI), sc, this.rand(0.72, 1.18)]);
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
      const [x, z, rotY, sc, tint] = placements[i];
      dummy.position.set(x, this.getHeight(x, z) - 0.35, z);
      dummy.rotation.y = rotY;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      matData.set(dummy.matrix.elements, i * 16);
      tintData[i * 3] = tint;
      tintData[i * 3 + 1] = tint;
      tintData[i * 3 + 2] = tint * 0.9;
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

      this.batches.push({ vao, indexCount: indices.length, instanceCount: instCount, mat, maxDist });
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
      gl.uniform1f(this.prog.u('uMaxDist'), b.maxDist);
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
