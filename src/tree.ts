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

interface MatInfo { tex: WebGLTexture; isFoliage: boolean; roughness: number; }
type Pair = [THREE.BufferGeometry, MatInfo];
interface Batch { vao: WebGLVertexArrayObject; indexCount: number; instanceCount: number; mat: MatInfo; }
interface Prog { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null; }

const TWO_PI = Math.PI * 2, GA = 2.39996;
const vhash = (i: number, j: number, s: number) => { const n = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };
const clumpNoise = (x: number, z: number, sc: number, s: number) => {
  const u = x / sc, v = z / sc, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const su = fu * fu * (3 - 2 * fu), sv = fv * fv * (3 - 2 * fv);
  const a = vhash(i, j, s), b = vhash(i + 1, j, s), c = vhash(i, j + 1, s), d = vhash(i + 1, j + 1, s);
  return a + (b - a) * su + (c + (d - c) * su - (a + (b - a) * su)) * sv;
};

const TREE_VS = `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;layout(location=1)in vec3 aNorm;layout(location=2)in vec2 aUv;
layout(location=3)in vec4 aM0;layout(location=4)in vec4 aM1;layout(location=5)in vec4 aM2;layout(location=6)in vec4 aM3;layout(location=7)in vec3 aTint;
uniform mat4 uVP;uniform float uTime,uWind,uFoliage;uniform vec2 uWindDir;
out vec3 vW,vN,vTint;out vec2 vUv;out float vH;
void main(){
  mat4 inst=mat4(aM0,aM1,aM2,aM3);vec3 o=inst[3].xyz,pos=aPos;float sc=length(inst[0].xyz),y=clamp(aPos.y/16.,0.,1.),bend=y*y*(3.-y)*0.5,ph=o.x*0.13+o.z*0.17;
  float gw=0.5+0.5*sin(uTime*0.24-o.x*0.028-o.z*0.022),gust=(sin(uTime*1.15+ph)+0.35*sin(uTime*2.6+ph*2.1))*(0.45+0.85*gw*gw);
  pos+=((vec3(uWindDir.x,0.,uWindDir.y)*mat3(inst))/max(sc*sc,1e-4))*uWind*gust*bend*1.05;pos.y-=abs(gust)*uWind*bend*0.18;
  if(uFoliage>0.5)pos.y+=sin(uTime*4.6+aPos.x*2.7+aPos.z*3.1+ph)*0.06*uWind*aUv.y;
  vec4 wp=inst*vec4(pos,1.);vW=wp.xyz;vN=normalize(mat3(inst)*aNorm);vUv=aUv;vTint=aTint;vH=clamp((aPos.y+0.5)/15.0,0.,1.);gl_Position=uVP*wp;
}`;

const TREE_FS = `#version 300 es
precision highp float;
in vec3 vW,vN,vTint;in vec2 vUv;in float vH;
uniform sampler2D uMap;uniform vec3 uSun,uMoon,uCam;uniform vec2 uWindDir;uniform float uTime,uWind,uRain,uFlash,uFoliage;
out vec4 o;
float hsh(vec2 p){vec3 q=fract(p.xyx*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);return mix(mix(hsh(i),hsh(i+vec2(1,0)),f.x),mix(hsh(i+vec2(0,1)),hsh(i+1.),f.x),f.y);}
float cldSh(vec2 xz,vec3 L){if(L.y<0.04)return 1.;vec2 p=(xz+L.xz*(120./max(L.y,0.2)))*0.011-uWindDir*uTime*(0.035+0.012*uWind);return mix(1.,0.36,smoothstep(0.45-uRain*0.18,0.82-uRain*0.12,n2(p)*0.65+n2(p*2.3+4.1)*0.35)*(1.-uRain*0.4));}
void main(){
  vec4 tex=texture(uMap,vUv);float vFar=0.;
  if(uFoliage>0.5){vec2 fw=fwidth(vUv)*512.;vFar=clamp((log2(max(max(fw.x,fw.y),1.))-0.8)/2.4,0.,1.);if(mix(tex.a,smoothstep(0.08,0.28,tex.a),vFar)<0.42)discard;}
  vec3 alb=pow(tex.rgb,vec3(2.2))*vTint,N=normalize(vN),V=normalize(uCam-vW);
  bool bf=uFoliage>0.5&&!gl_FrontFacing;
  if(bf){N=-N;alb=mix(alb,alb*vec3(0.45,0.58,0.34),0.55);}
  float sy=uSun.y,day=smoothstep(-0.06,0.22,sy),eve=smoothstep(-0.07,0.04,sy)*(1.-smoothstep(0.06,0.34,sy)),night=1.-smoothstep(-0.12,0.04,sy);
  vec3 L=sy>-0.03?normalize(uSun):normalize(vec3(uMoon.x,max(uMoon.y,0.14),uMoon.z)),H=normalize(L+V);
  float rainD=1.-uRain*0.54,luma=dot(alb,vec3(0.2126,0.7152,0.0722));
  alb=mix(alb,vec3(luma*0.78,luma*0.92,luma*1.12),night*0.48)*(1.-uRain*0.20);
  // Deep canopy & trunk self-shadowing (darker interior/base, sunlit crown)
  float hAO=mix(0.26,1.0,smoothstep(0.0,0.78,vH)),canopyAO=mix(0.52,1.0,clamp(N.y*0.5+0.5,0.,1.))*hAO*(bf?0.68:1.0);
  float dapple=mix(0.58,1.12,n2(vW.xz*0.35+vW.y*0.2))*cldSh(vW.xz,L);
  float selfSh=smoothstep(-0.18,0.55,dot(N,L))*mix(0.42,1.0,smoothstep(0.05,0.72,vH))*dapple;
  vec3 sunC=mix(vec3(0.14,0.21,0.35)*smoothstep(-0.04,0.14,uMoon.y),mix(vec3(1.95,1.82,1.48),vec3(2.35,0.98,0.40),eve),day)*rainD;
  vec3 skyA=mix(vec3(0.018,0.034,0.068),mix(vec3(0.28,0.44,0.64),vec3(0.44,0.28,0.30),eve),day)*(1.-uRain*0.36);
  vec3 gndA=mix(vec3(0.006,0.010,0.018),mix(vec3(0.07,0.09,0.03),vec3(0.15,0.08,0.03),eve),day);
  vec3 amb=mix(gndA,skyA,clamp(N.y*0.5+0.5,0.,1.))*canopyAO;
  float diff=uFoliage>0.5?clamp(dot(N,L)*0.55+0.45,0.,1.):max(dot(N,L),0.);
  vec3 c=alb*(amb+sunC*diff*selfSh);
  if(uFoliage>0.5){
    float trans=pow(clamp(dot(V,-normalize(L+N*0.55)),0.,1.),3.2);
    vec3 sssTint=mix(vec3(0.82,1.12,0.32),vec3(1.28,0.72,0.22),eve);
    c+=alb*sssTint*sunC*trans*dapple*(0.55+0.65*vH)*1.15;
  }
  float spP=mix(uFoliage>0.5?mix(28.,8.,vFar):14.,72.,uRain),spS=mix(uFoliage>0.5?(bf?0.02:mix(0.14,0.02,vFar)):0.04,0.38,uRain);
  c+=sunC*pow(max(dot(N,H),0.),spP)*spS*selfSh+alb*vec3(0.55,0.68,1.0)*uFlash*(0.3+0.7*vH);
  float dist=length(uCam-vW),fog=1.-exp(-dist*dist*0.0000072);
  vec3 fogC=mix(vec3(0.014,0.030,0.058),mix(vec3(0.42,0.58,0.74),vec3(0.60,0.36,0.24),eve),day);
  fogC=mix(fogC,vec3(0.13,0.16,0.20)*(0.08+0.92*day),uRain*0.75);
  o=vec4(mix(c,fogC,clamp(fog,0.,0.62)),1.);
}`;

export class TreeSystem {
  private gl: WebGL2RenderingContext; private sky: any; private prog: Prog; private seed: number;
  private getHeight: (x: number, z: number) => number; private canPlace: (x: number, z: number, k: string) => boolean;
  private onTrunk?: (x: number, z: number, r: number, topY: number) => void; private areaHalfSize: number;
  private textures: WebGLTexture[] = []; private buffers: WebGLBuffer[] = []; private vaos: WebGLVertexArrayObject[] = []; private batches: Batch[] = [];
  private time = 0; private windSpeed = 6.5;

  constructor(gl: WebGL2RenderingContext, sky: any, o: TreeSystemOptions = {}) {
    this.gl = gl; this.sky = sky; this.seed = o.seed ?? 7; this.getHeight = o.getHeight ?? (() => 0);
    this.canPlace = o.canPlace ?? (() => true); this.onTrunk = o.onTrunk; this.areaHalfSize = o.areaHalfSize ?? 360;
    this.prog = this.makeProg(TREE_VS, TREE_FS);
    const mats = this.createMaterials(), m = o.isMobile ? 0.9 : 1.45;
    const tall = this.buildCanopy(17, mats), mid = this.buildCanopy(12, mats), bush = this.buildBush(mats);
    const specs: [string, Pair[], number, number, number, number, number, boolean][] = [
      ['canopy', tall, 160, 0.8, 1.25, 0.75, 16, true], ['canopy', mid, 240, 0.7, 1.15, 0.55, 11, true],
      ['palm', this.buildPalm(mats), 180, 0.75, 1.25, 0.35, 9, false], ['broadleaf', this.buildBroadleaf(mats), 420, 0.75, 1.35, 0, 0, false],
      ['bamboo', this.buildBamboo(mats), 95, 0.75, 1.15, 1.1, 8, false], ['bush', bush, 750, 0.8, 1.6, 0, 0, true],
      ['fern', this.buildFern(mats), 1400, 0.65, 1.55, 0, 0, false], ['ground', this.buildGround(mats), 2200, 0.65, 1.45, 0, 0, false],
      ['mountainCanopy', tall, 220, 0.75, 1.2, 0.7, 15, false], ['mountainCanopy', mid, 320, 0.65, 1.1, 0.5, 10, false],
      ['mountainBush', bush, 1100, 0.9, 1.85, 0, 0, false],
    ];
    specs.forEach(([k, p, n, s0, s1, cr, ch, keep]) => this.scatter(k, p, Math.round(n * m), s0, s1, cr, ch, keep));
  }

  private rand(a = 0, b = 1): number { this.seed = (this.seed * 16807) % 2147483647; return a + (b - a) * (this.seed / 2147483647); }

  private makeProg(v: string, f: string): Prog {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Tree shader error');
      gl.attachShader(p, s); gl.deleteShader(s);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'Tree link error');
    const c = new Map<string, WebGLUniformLocation | null>();
    return { p, u: n => (c.has(n) ? c.get(n)! : (c.set(n, gl.getUniformLocation(p, n)), c.get(n)!)) };
  }

  private makeTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, rep = false): WebGLTexture {
    const gl = this.gl, cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d')!, w, h);
    const t = gl.createTexture()!, wrap = rep ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    this.textures.push(t); return t;
  }

  private drawLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, w: number, ang: number, hue: number, l: number): void {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    const g = ctx.createLinearGradient(-w, 0, w, 0);
    g.addColorStop(0, `hsl(${hue},54%,${l - 8}%)`); g.addColorStop(0.5, `hsl(${hue + 9},62%,${l + 6}%)`); g.addColorStop(1, `hsl(${hue},54%,${l - 4}%)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(w, -len * 0.45, 0, -len); ctx.quadraticCurveTo(-w, -len * 0.45, 0, 0); ctx.fill();
    ctx.strokeStyle = `hsla(${hue + 14},48%,${l + 17}%,0.65)`; ctx.lineWidth = Math.max(1, w * 0.04); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.92);
    for (let i = 1; i < 6; i++) { const yy = (-len * i) / 7; ctx.moveTo(0, yy); ctx.lineTo(-w * 0.35, yy - len * 0.09); ctx.moveTo(0, yy); ctx.lineTo(w * 0.35, yy - len * 0.09); }
    ctx.stroke(); ctx.restore();
  }

  private createMaterials() {
    const noisePat = (bg: string, pal: string[], n: number, mw: number, mh: number) => (ctx: CanvasRenderingContext2D, w: number, h: number) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < n; i++) { ctx.fillStyle = pal[i % pal.length]; ctx.fillRect(this.rand(0, w), this.rand(0, h), this.rand(1, mw), this.rand(2, mh)); }
    };
    const clump = this.makeTex(512, 512, ctx => {
      for (let i = 0; i < 175; i++) {
        const a = this.rand(0, TWO_PI), r = Math.sqrt(this.rand()) * 170;
        const hue = this.rand() < 0.12 ? this.rand(52, 78) : this.rand(84, 132);
        this.drawLeaf(ctx, 256 + Math.cos(a) * r, 256 + Math.sin(a) * r, this.rand(55, 90), this.rand(20, 32), a + this.rand(0.8, 2.3), hue, this.rand(17, 37));
      }
    });
    const frond = this.makeTex(256, 1024, ctx => {
      ctx.strokeStyle = '#5c6b24'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(128, 1024); ctx.lineTo(128, 20); ctx.stroke();
      for (let i = 0; i < 55; i++) {
        const y = 990 - i * 17, len = 60 + 90 * Math.sin((Math.PI * (i + 4)) / 62);
        for (const s of [-1, 1]) this.drawLeaf(ctx, 128, y, len, 11, s * this.rand(0.85, 1.1), this.rand(78, 112), this.rand(20, 36));
      }
    });
    const broad = this.makeTex(256, 768, ctx => {
      this.drawLeaf(ctx, 128, 766, 760, 230, 0, 102, 31); ctx.globalCompositeOperation = 'destination-out'; ctx.lineWidth = 3;
      for (let i = 0; i < 9; i++) { const y = this.rand(120, 620), s = i % 2 ? 1 : -1; ctx.beginPath(); ctx.moveTo(128 + s * 130, y - 40); ctx.lineTo(128 + s * this.rand(30, 80), y); ctx.stroke(); }
    });
    const bark = this.makeTex(256, 512, noisePat('#4b3828', ['#241a12', '#68523d', '#35291d', '#495428', '#1d150f'], 2600, 7, 40), true);
    const green = this.makeTex(128, 256, noisePat('#5c7826', ['#7b9c35', '#445c1b', '#9db052', '#354815'], 500, 4, 20), true);
    return { bark: { tex: bark, isFoliage: false, roughness: 0.95 }, green: { tex: green, isFoliage: false, roughness: 0.9 }, clump: { tex: clump, isFoliage: true, roughness: 0.6 }, frond: { tex: frond, isFoliage: true, roughness: 0.6 }, broad: { tex: broad, isFoliage: true, roughness: 0.6 } };
  }

  private buildBranch(pts: THREE.Vector3[], r0: number, r1: number, but = 0): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3(pts), g = new THREE.TubeGeometry(curve, 14, 1, 8, false), pos = g.attributes.position;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14, c = curve.getPointAt(t);
      for (let j = 0; j <= 8; j++) {
        const k = i * 9 + j, r = THREE.MathUtils.lerp(r0, r1, t) * (1 + but * Math.max(0, 1 - t * 7) * (1 + 0.8 * Math.cos((j / 8) * TWO_PI * 3)));
        pos.setXYZ(k, c.x + (pos.getX(k) - c.x) * r, c.y + (pos.getY(k) - c.y) * r, c.z + (pos.getZ(k) - c.z) * r);
      }
    }
    g.computeVertexNormals(); return g;
  }

  private buildLeaf(w: number, l: number, droop: number, pitch: number, yaw: number, off: THREE.Vector3): THREE.BufferGeometry {
    const g = new THREE.PlaneGeometry(w, l, 2, 5); g.translate(0, l / 2, 0); g.rotateX(Math.PI / 2);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getZ(i) / l; p.setY(i, Math.abs(p.getX(i)) * 0.25 - droop * l * t * t); }
    g.computeVertexNormals(); g.rotateX(-pitch); g.rotateY(yaw); g.translate(off.x, off.y, off.z); return g;
  }

  private buildCanopy(h: number, m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const wood = [this.buildBranch([new THREE.Vector3(0, -1.2, 0), new THREE.Vector3(this.rand(-0.4, 0.4), h * 0.35, this.rand(-0.4, 0.4)), new THREE.Vector3(this.rand(-0.6, 0.6), h * 0.7, this.rand(-0.6, 0.6)), new THREE.Vector3(0, h, 0)], h * 0.032, h * 0.012, 1.4)];
    const leaves: THREE.BufferGeometry[] = [];
    const cluster = (c: THREE.Vector3, rad: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const u = this.rand(-1, 1), th = this.rand(0, TWO_PI), s = Math.sqrt(1 - u * u), sz = this.rand(1.4, 2.3);
        leaves.push(this.buildLeaf(sz, sz, 0.15, this.rand(-0.5, 0.9), this.rand(0, TWO_PI), c.clone().add(new THREE.Vector3(s * Math.cos(th) * rad, u * rad * 0.5, s * Math.sin(th) * rad))));
      }
    };
    for (let i = 0; i < 9; i++) {
      const a = i * GA, y = h * (0.58 + 0.04 * i), reach = this.rand(3, 6) * (1 - i * 0.05);
      const st = new THREE.Vector3(0, y, 0), en = new THREE.Vector3(Math.cos(a) * reach, y + this.rand(1.5, 3), Math.sin(a) * reach), md = st.clone().lerp(en, 0.5); md.y += 1;
      wood.push(this.buildBranch([st, md, en], h * 0.012, 0.04)); cluster(en, 2, 22); cluster(md, 1.3, 6);
      if (i < 5) wood.push(this.buildBranch([md.clone(), new THREE.Vector3(md.x + this.rand(-0.5, 0.5), md.y * 0.6, md.z), new THREE.Vector3(md.x, this.rand(1, 4), md.z + this.rand(-0.5, 0.5))], 0.035, 0.02));
    }
    cluster(new THREE.Vector3(0, h + 0.8, 0), 2.3, 26);
    return [[mergeGeometries(wood)!, m.bark], [mergeGeometries(leaves)!, m.clump]];
  }

  private buildBush(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const l: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 20; i++) { const a = i * GA, r = this.rand(0.15, 1.25), sz = this.rand(1.2, 2); l.push(this.buildLeaf(sz, sz, 0.2, this.rand(-0.35, 0.95), a + this.rand(-0.5, 0.5), new THREE.Vector3(Math.cos(a) * r, this.rand(0.15, 1.25), Math.sin(a) * r))); }
    return [[mergeGeometries(l)!, m.clump]];
  }

  private buildPalm(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const h = this.rand(8, 11), ln = this.rand(1, 2.4), top = new THREE.Vector3(ln, h, 0);
    const trunk = this.buildBranch([new THREE.Vector3(0, -0.8, 0), new THREE.Vector3(ln * 0.2, h * 0.4, 0), new THREE.Vector3(ln * 0.6, h * 0.75, 0), top], 0.28, 0.15, 0.4);
    const f: THREE.BufferGeometry[] = []; for (let i = 0; i < 16; i++) f.push(this.buildLeaf(1.5, this.rand(4, 5), this.rand(0.35, 0.7), 1.1 - (i / 16) * 1.3, i * GA, top));
    return [[trunk, m.bark], [mergeGeometries(f)!, m.frond]];
  }

  private buildBroadleaf(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const l: THREE.BufferGeometry[] = []; for (let i = 0; i < 11; i++) l.push(this.buildLeaf(this.rand(0.8, 1.2), this.rand(2, 3), this.rand(0.3, 0.75), this.rand(0.3, 1.3), i * GA, new THREE.Vector3(0, 1 + i * 0.14, 0)));
    return [[this.buildBranch([new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0.05, 1, 0), new THREE.Vector3(0, 2.5, 0)], 0.17, 0.07), m.green], [mergeGeometries(l)!, m.broad]];
  }

  private buildBamboo(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const c: THREE.BufferGeometry[] = [], l: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const x = this.rand(-1.2, 1.2), z = this.rand(-1.2, 1.2), h = this.rand(6, 10), top = new THREE.Vector3(x * 1.9, h, z * 1.9);
      c.push(this.buildBranch([new THREE.Vector3(x, -0.6, z), new THREE.Vector3(x * 1.2, h * 0.5, z * 1.2), top], 0.08, 0.035));
      for (let j = 0; j < 12; j++) l.push(this.buildLeaf(0.45, this.rand(0.9, 1.4), 0.4, this.rand(-0.2, 0.5), this.rand(0, TWO_PI), new THREE.Vector3(x, 0, z).lerp(top, this.rand(0.45, 1))));
    }
    return [[mergeGeometries(c)!, m.green], [mergeGeometries(l)!, m.frond]];
  }

  private buildFern(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const f: THREE.BufferGeometry[] = []; for (let i = 0; i < 12; i++) f.push(this.buildLeaf(0.55, this.rand(1, 1.6), this.rand(0.55, 0.85), this.rand(0.6, 1.1), i * GA, new THREE.Vector3(0, 0.1, 0)));
    return [[mergeGeometries(f)!, m.frond]];
  }

  private buildGround(m: ReturnType<TreeSystem['createMaterials']>): Pair[] {
    const f: THREE.BufferGeometry[] = []; for (let i = 0; i < 5; i++) f.push(this.buildLeaf(0.7, this.rand(0.4, 0.8), 0.5, this.rand(0.8, 1.3), i * GA, new THREE.Vector3(0, 0, 0)));
    return [[mergeGeometries(f)!, m.frond]];
  }

  private scatter(kind: string, parts: Pair[], count: number, s0: number, s1: number, cr: number, ch: number, keep: boolean): void {
    const pls: [number, number, number, number, number, number, number][] = [];
    for (let t = 0; t < count * 35 && pls.length < count; t++) {
      const x = this.rand(-this.areaHalfSize, this.areaHalfSize), z = this.rand(-this.areaHalfSize, this.areaHalfSize);
      const cl = clumpNoise(x, z, 28, this.seed * 0.01) * (0.45 + 0.55 * clumpNoise(x, z, 9, this.seed * 0.03 + 7));
      if (this.rand() > 0.28 + 1.45 * cl * cl || !this.canPlace(x, z, kind)) continue;
      const sc = this.rand(s0, s1) * (0.85 + 0.3 * cl), v = this.rand(0.58, 1.16), pal = this.rand();
      // Multi-biome foliage palette: deep emerald, sunlit olive, lush jungle, golden-amber & rare crimson tropical accents
      let tr = v * this.rand(0.82, 1.06), tg = v * this.rand(0.92, 1.08), tb = v * this.rand(0.74, 0.96);
      if (pal > 0.93) { tr = v * 1.28; tg = v * 0.62; tb = v * 0.28; }
      else if (pal > 0.82) { tr = v * 1.18; tg = v * 1.02; tb = v * 0.42; }
      else if (pal < 0.20) { tr = v * 0.58; tg = v * 0.78; tb = v * 0.64; }
      pls.push([x, z, this.rand(0, TWO_PI), sc, tr, tg, tb]);
      if (cr > 0 && this.onTrunk) this.onTrunk(x, z, cr * sc, this.getHeight(x, z) + ch * sc);
    }
    if (!pls.length) { if (!keep) parts.forEach(([g]) => g.dispose()); return; }

    const n = pls.length, matData = new Float32Array(n * 16), tintData = new Float32Array(n * 3), dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const [x, z, ry, sc, tr, tg, tb] = pls[i];
      dummy.position.set(x, this.getHeight(x, z) - 0.35, z); dummy.rotation.y = ry;
      dummy.scale.set(sc * this.rand(0.9, 1.1), sc * this.rand(0.88, 1.14), sc * this.rand(0.9, 1.1)); dummy.updateMatrix();
      matData.set(dummy.matrix.elements, i * 16); tintData.set([tr, tg, tb], i * 3);
    }

    const gl = this.gl;
    for (const [geom, mat] of parts) {
      const pos = geom.attributes.position.array as Float32Array, idxA = geom.index;
      const idx = idxA ? (idxA.array instanceof Uint32Array ? idxA.array : new Uint32Array(idxA.array)) : new Uint32Array(pos.length / 3).map((_, k) => k);
      const vao = gl.createVertexArray()!; this.vaos.push(vao); gl.bindVertexArray(vao);
      const vbo = (loc: number, arr: Float32Array, sz: number, div = 0) => {
        const b = gl.createBuffer()!; this.buffers.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0); if (div) gl.vertexAttribDivisor(loc, div);
      };
      vbo(0, pos, 3); vbo(1, geom.attributes.normal.array as Float32Array, 3); vbo(2, geom.attributes.uv.array as Float32Array, 2); vbo(7, tintData, 3, 1);
      const mb = gl.createBuffer()!; this.buffers.push(mb); gl.bindBuffer(gl.ARRAY_BUFFER, mb); gl.bufferData(gl.ARRAY_BUFFER, matData, gl.STATIC_DRAW);
      for (let c = 0; c < 4; c++) { gl.enableVertexAttribArray(3 + c); gl.vertexAttribPointer(3 + c, 4, gl.FLOAT, false, 64, c * 16); gl.vertexAttribDivisor(3 + c, 1); }
      const eb = gl.createBuffer()!; this.buffers.push(eb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null); if (!keep) geom.dispose();
      this.batches.push({ vao, indexCount: idx.length, instanceCount: n, mat });
    }
  }

  setParams(p: { wind?: number }): void { if (p.wind !== undefined) this.windSpeed = p.wind; }
  reset(): void { this.windSpeed = 6.5; }
  update(dt: number): void { if (!this.sky?.state?.paused) this.time += dt; }

  render(cam: any, matVP: Float32Array): void {
    const gl = this.gl, s = this.sky?.state ?? {}, sun = s.sun ?? [0.4, 0.7, 0.5], moon = s.moon ?? [-0.4, 0.5, -0.5], wa = s.windAngle ?? 0.52;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND);
    gl.useProgram(this.prog.p);
    gl.uniformMatrix4fv(this.prog.u('uVP'), false, matVP);
    gl.uniform3fv(this.prog.u('uSun'), sun); gl.uniform3fv(this.prog.u('uMoon'), moon); gl.uniform3fv(this.prog.u('uCam'), cam.pos);
    gl.uniform1f(this.prog.u('uTime'), this.time); gl.uniform1f(this.prog.u('uWind'), Math.max(0.05, Math.min(this.windSpeed / 12, 2)));
    gl.uniform1f(this.prog.u('uRain'), s.rain ?? 0); gl.uniform1f(this.prog.u('uFlash'), s.flash ?? 0);
    gl.uniform2f(this.prog.u('uWindDir'), Math.cos(wa), Math.sin(wa)); gl.uniform1i(this.prog.u('uMap'), 0);
    for (const b of this.batches) {
      if (b.mat.isFoliage) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
      gl.uniform1f(this.prog.u('uFoliage'), b.mat.isFoliage ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.mat.tex);
      gl.bindVertexArray(b.vao); gl.drawElementsInstanced(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, 0, b.instanceCount);
    }
    gl.bindVertexArray(null); gl.disable(gl.CULL_FACE);
  }

  dispose(): void {
    const gl = this.gl; gl.deleteProgram(this.prog.p);
    this.vaos.forEach(v => gl.deleteVertexArray(v)); this.buffers.forEach(b => gl.deleteBuffer(b)); this.textures.forEach(t => gl.deleteTexture(t));
    this.batches = [];
  }
}
