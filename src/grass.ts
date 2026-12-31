export interface GrassOptions {
  isMobile?: boolean;
  landSize?: number;
  bladeCount?: number;
  preset?: number;
  wind?: number;
}

type RGB = [number, number, number];
interface Program {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}
interface Ring {
  vao: WebGLVertexArrayObject;
  count: number;
  tile: number;
  fwdOffset: number;
  fadeIn: number;
  fadeOut: number;
  widthMul: number;
  segs: number;
}

export const PRESETS: { name: string; base: RGB; mid: RGB; tip: RGB }[] = [
  { name: "Spring meadow", base: [0.004, 0.035, 0.002], mid: [0.025, 0.27, 0.006], tip: [0.1, 0.42, 0.012] },
  { name: "Olive sage", base: [0.012, 0.028, 0.01], mid: [0.11, 0.21, 0.055], tip: [0.27, 0.36, 0.11] },
  { name: "Golden dune", base: [0.05, 0.03, 0.006], mid: [0.34, 0.22, 0.035], tip: [0.62, 0.45, 0.11] },
  { name: "Blue fescue", base: [0.004, 0.025, 0.02], mid: [0.035, 0.17, 0.13], tip: [0.13, 0.34, 0.27] },
  { name: "Autumn straw", base: [0.035, 0.014, 0.003], mid: [0.24, 0.11, 0.015], tip: [0.48, 0.27, 0.05] },
];

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;

uniform mat4 uVP, uLVP;
uniform vec3 uSun, uCam, uCamFwd;
uniform vec2 uWindDir, uRingCenter;
uniform float uTime, uWind, uRain, uLandSize, uTileSize, uFadeIn, uFadeOut, uWidthMul, uSegs, uShadowOn;
uniform vec4 uStep[16];
uniform vec3 uBase, uMid, uTip;
uniform sampler2DShadow uSh;
uniform sampler2D uLandTex, uMetaTex;

float hsh(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(hsh(i),hsh(i+vec2(1,0)),f.x),mix(hsh(i+vec2(0,1)),hsh(i+1.),f.x),f.y);
}
float shadow(vec3 w, float dist){
  if(uShadowOn<0.5 || dist>22.0) return 1.0;
  vec3 s=(uLVP*vec4(w,1)).xyz*.5+.5;
  if(any(lessThan(s,vec3(0)))||any(greaterThan(s,vec3(1)))) return 1.0;
  float r=texture(uSh,vec3(s.xy,s.z-0.0022))*2.0;
  vec2 o=vec2(1.0/512.0);
  r+=texture(uSh,vec3(s.xy+vec2(o.x,0.0),s.z-0.0022));
  r+=texture(uSh,vec3(s.xy-vec2(o.x,0.0),s.z-0.0022));
  r+=texture(uSh,vec3(s.xy+vec2(0.0,o.y),s.z-0.0022));
  r+=texture(uSh,vec3(s.xy-vec2(0.0,o.y),s.z-0.0022));
  return mix(1.0, r/6.0, 1.0-smoothstep(14.0, 21.0, dist));
}
float patches(vec2 p){
  return smoothstep(.28,.72,noise(p*.16-uWindDir*uTime*.15)*.65+noise(p*.48)*.35);
}
`;

const GV = COMMON + `
layout(location=0) in vec4 aI;
out vec3 vW, vN, vT3;
out float vT, vR, vP, vRockAO;

void main(){
  vec2 p = aI.xy + floor((uRingCenter - aI.xy) / uTileSize + 0.5) * uTileSize;
  vec2 toB = p - uCam.xz;
  float dist = length(toB);

  float band = 1.0;
  if (uFadeIn >= 0.0) {
    if (dist > uFadeOut || (uFadeIn > 0.0 && dist < uFadeIn * 0.65)) {
      gl_Position = vec4(2.0); return;
    }
    vec2 fwdXZ = uCamFwd.xz;
    float fwdLen = length(fwdXZ);
    if (dist > 3.0 && fwdLen > 0.25 && dot(toB, fwdXZ / fwdLen) < -dist * 0.30) {
      gl_Position = vec4(2.0); return;
    }
    band = (uFadeIn > 0.0 ? smoothstep(uFadeIn * 0.65, uFadeIn, dist) : 1.0)
         * (1.0 - smoothstep(uFadeOut * 0.85, uFadeOut, dist));
  }

  vec2 uv = p / uLandSize + 0.5;
  if (uv.x < 0.001 || uv.x > 0.999 || uv.y < 0.001 || uv.y > 0.999) {
    gl_Position = vec4(2.0); return;
  }

  vec4 landInfo = texture(uLandTex, uv);
  float h = landInfo.r;
  float slope = length(landInfo.gb);
  float beachTop = landInfo.a;
  vec4 meta = texture(uMetaTex, uv);

  float aboveBeach = smoothstep(beachTop + 0.10, beachTop + 1.15, h);
  float flatEnough = 1.0 - smoothstep(1.30, 2.20, slope);
  float clearPath = 1.0 - smoothstep(0.18, 0.45, meta.g);
  float grow = aboveBeach * flatEnough * clearPath * band;

  if (grow < 0.02) {
    gl_Position = vec4(2.0); return;
  }

  int id = gl_VertexID;
  float t = float(id / 2) / uSegs;
  float side = float(id % 2) * 2.0 - 1.0;
  float r = aI.z, r2 = aI.w;

  float clump = noise(p * 1.25);
  float big = noise(p * 0.28 + 7.0);
  float L = (0.34 + 0.46 * r) * (0.68 + 0.68 * clump) * (0.82 + 0.38 * big) * grow;

  float a = r2 * 6.2831853;
  vec2 flow = vec2(cos(noise(p * 0.24) * 5.0), sin(noise(p * 0.24) * 5.0));
  vec2 lean = normalize(vec2(cos(a), sin(a)) + flow * 0.85);
  vec2 W = uWindDir;

  float gust = noise(p * 0.15 - W * uTime * 1.4) * 0.75 + noise(p * 0.58 - W * uTime * 2.6) * 0.25;
  float prof = clamp(log(max((L - 0.67 * 0.5) / (0.13 * 0.5), 1.35)) / 1.6, 0.4, 1.4);
  float U = uWind * gust * 1.6 * prof;
  float Ca = U * U * pow(max(L, 0.08) / 0.46, 3.0);
  float drag = 0.8 * Ca / (1.0 + 0.6 * Ca) + 0.15 * U;
  float flutter = sin(uTime * (3.5 + 1.2 / max(L, 0.15)) + r * 40.0 + dot(p, W) * 2.0) * 0.07 * uWind * gust;
  vec2 bend = lean * (0.12 + 0.36 * r) + W * (drag * 0.65 + flutter);

  float crush = 0.0;
  if (dist < 22.0) {
    for (int i = 0; i < 16; i++) {
      float age = uTime - uStep[i].z;
      if (uStep[i].w <= 0.0 || age < 0.0 || age > 14.0) continue;
      vec2 q = p - uStep[i].xy;
      float fall = 1.0 - smoothstep(0.15, 0.72, length(q));
      float A = fall * uStep[i].w * exp(-0.26 * age) * (1.0 + 0.25 * exp(-2.0 * age) * sin(11.0 * age));
      bend = mix(bend, normalize(q + 1e-4) * 0.98, clamp(A, 0.0, 1.0));
      crush = max(crush, A);
    }
  }

  float k = min(length(bend), 0.98);
  vec2 dir = bend / max(length(bend), 1e-4);
  vec3 P0 = vec3(p.x, h - 0.04, p.y);
  vec3 P2 = P0 + vec3(dir.x * k, sqrt(max(1.0 - k * k * 0.85, 0.04)) * (1.0 - 0.75 * clamp(crush, 0.0, 1.0)), dir.y * k) * L;
  vec3 P1 = P0 + vec3(dir.x * k * 0.15, 0.7 * (1.0 - 0.8 * clamp(crush, 0.0, 1.0)), dir.y * k * 0.15) * L;

  vec3 B = mix(mix(P0, P1, t), mix(P1, P2, t), t);
  vec3 T = normalize(mix(P1 - P0, P2 - P1, t));
  float d = (t * t * t * t - 4.0 * t * t * t + 6.0 * t * t) / 3.0;
  B.xz += W * d * flutter * L * 0.5;

  vec2 view = normalize(toB + 1e-4);
  vec2 s2 = normalize(mix(vec2(-dir.y, dir.x), vec2(-view.y, view.x), 0.55));
  vec3 S = vec3(s2.x, 0.0, s2.y);

  float width = (0.011 + 0.006 * r2) * uWidthMul * max(1.0, pow(dist / 5.5, 0.82));
  B += S * side * width * (1.0 - t * t);

  vec3 N = normalize(cross(S, T));
  if (dot(N, uCam - B) < 0.0) N = -N;
  vN = normalize(N + S * side * 0.35);
  vT3 = T;
  vW = B;
  vT = t;
  vR = r;
  vP = patches(p);
  vRockAO = 1.0 - meta.r * 0.45;
  gl_Position = uVP * vec4(B, 1.0);
}
`;

const GF = COMMON + `
in vec3 vW, vN, vT3;
in float vT, vR, vP, vRockAO;
out vec4 o;

void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  vec3 T = normalize(vT3);
  float dist = length(uCam - vW);

  float sunEl = uSun.y;
  float day = smoothstep(-0.08, 0.18, sunEl);
  float sunset = smoothstep(-0.06, 0.05, sunEl) * (1.0 - smoothstep(0.08, 0.35, sunEl));
  vec3 L = sunEl > -0.02 ? normalize(uSun) : normalize(vec3(-uSun.x, max(-uSun.y, 0.25), -uSun.z));
  vec3 H = normalize(L + V);

  float sh = mix(1.0, shadow(vW, dist), day);
  float light = sh * mix(0.45, 1.25, vP);

  vec3 alb = mix(uBase, mix(uMid, uTip, vR * vP), smoothstep(0.0, 0.85, vT));
  float baseAo = max(0.08, exp(-0.7 * 3.5 * (1.0 - vT) * (1.0 - vT)));
  float ao = mix(baseAo, max(baseAo, 0.42), smoothstep(7.0, 24.0, dist)) * vRockAO;

  float NH = max(dot(N, H), 0.0);
  float a2 = 0.34 * 0.34 * 0.34 * 0.34;
  float den = NH * NH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * den * den);
  float F = 0.033 + 0.967 * pow(1.0 - max(dot(V, H), 0.0), 5.0);

  float dif = clamp(dot(N, L) * 0.6 + 0.4, 0.0, 1.0);
  float trans = max(dot(-N, L), 0.0) * 0.55 + pow(max(dot(V, -L), 0.0), 4.0) * 0.72;
  float th = dot(T, H);
  float spec = pow(max(0.0, 1.0 - th * th), 40.0);

  float rainDim = 1.0 - uRain * 0.52;
  vec3 sunCol = mix(vec3(0.11, 0.16, 0.26), mix(vec3(1.95, 1.85, 1.38), vec3(2.15, 0.92, 0.42), sunset), day) * rainDim;
  vec3 skyAmb = mix(vec3(0.022, 0.038, 0.07), mix(vec3(0.30, 0.48, 0.65), vec3(0.45, 0.32, 0.28), sunset), day) * (1.0 - uRain * 0.35);

  vec3 c = alb * (skyAmb * ao * 1.08 + sunCol * light * (dif + trans) * ao);
  c += vec3(0.12, 0.44, 0.05) * spec * light * day * rainDim * vT * vT * 0.85;
  c = mix(c, uMid * 0.85 * mix(0.55, 1.5, vP) * mix(0.12, 1.0, day), smoothstep(32.0, 165.0, dist) * 0.48);
  c += sunCol * min(D * F, 1.5) * light * vT * (0.24 + uRain * 0.32);

  float fog = 1.0 - exp(-dist * dist * 0.000006);
  vec3 fogCol = mix(vec3(0.02, 0.04, 0.07), mix(vec3(0.42, 0.58, 0.72), vec3(0.58, 0.38, 0.28), sunset), day);
  c = mix(c, fogCol, clamp(fog, 0.0, 0.55));

  o = vec4(c, 1.0);
}
`;

const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}
`;

const dot3 = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const toColumns = (rows: number[][]): Float32Array =>
  new Float32Array([0, 1, 2, 3].flatMap(c => rows.map(r => r[c])));

export class GrassSystem {
  private gl: WebGL2RenderingContext;
  private sky: any;
  private landSize: number;
  private grassProg: Program;
  private depthProg: Program;
  private programs: WebGLProgram[] = [];
  private buffers: WebGLBuffer[] = [];
  private vaos: WebGLVertexArrayObject[] = [];
  private rings: Ring[] = [];

  private smSize: number;
  private shadowTex: WebGLTexture;
  private shadowFB: WebGLFramebuffer;
  private lightVP: Float32Array = new Float32Array(16);
  private shadowOn = 0;
  private shadowTick = 0;

  private steps = new Float32Array(64);
  private stepAt = 0;
  private lastStepX = 1e9;
  private lastStepZ = 1e9;
  private time = 0;
  private windSpeed = 6.5;
  private preset = 0;

  private audio: AudioContext | null = null;
  private gain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private soundOn = false;

  constructor(gl: WebGL2RenderingContext, sky: any, opts: GrassOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    this.landSize = opts.landSize ?? 1280;
    this.windSpeed = opts.wind ?? 6.5;
    this.preset = Math.max(0, Math.min(PRESETS.length - 1, Math.trunc(opts.preset ?? 0)));

    const isMobile = !!opts.isMobile;
    this.grassProg = this.makeProg(GV, GF);
    this.depthProg = this.makeProg(GV, DEPTH_FS);

    const total = opts.bladeCount ?? (isMobile ? 95000 : 210000);
    // [fraction, tileSize, fwdOffset, fadeIn, fadeOut, widthMul, segments]
    const specs: [number, number, number, number, number, number, number][] = [
      [0.24, isMobile ? 14 : 16, 4.5, 0.0, isMobile ? 10.5 : 12.0, 1.05, 5],
      [0.22, isMobile ? 30 : 34, 12.0, isMobile ? 8.5 : 9.5, isMobile ? 25.0 : 28.0, 1.4, 4],
      [0.18, isMobile ? 64 : 74, 28.0, isMobile ? 20.0 : 22.0, isMobile ? 56.0 : 64.0, 1.95, 3],
      [0.14, isMobile ? 140 : 164, 65.0, isMobile ? 46.0 : 52.0, isMobile ? 128.0 : 148.0, 2.7, 2],
      [0.12, isMobile ? 300 : 360, 145.0, isMobile ? 108.0 : 124.0, isMobile ? 280.0 : 330.0, 3.6, 2],
      [0.10, isMobile ? 620 : 720, 300.0, isMobile ? 240.0 : 280.0, isMobile ? 580.0 : 660.0, 4.9, 2],
    ];

    this.rings = specs.map(([frac, tile, fwdOffset, fadeIn, fadeOut, widthMul, segs], idx) => {
      const count = Math.max(1000, Math.floor(total * frac));
      return {
        vao: this.makeRingVAO(count, tile, 1337 + idx * 4999),
        count,
        tile,
        fwdOffset,
        fadeIn,
        fadeOut,
        widthMul,
        segs,
      };
    });

    this.smSize = isMobile ? 384 : 512;
    this.shadowTex = gl.createTexture()!;
    this.shadowFB = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.smSize, this.smSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private makeProg(v: string, f: string): Program {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "Grass shader error");
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "Grass link error");
    this.programs.push(p);
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      u: n => {
        if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n));
        return cache.get(n)!;
      },
    };
  }

  private makeRingVAO(count: number, tileSize: number, seed: number): WebGLVertexArrayObject {
    const gl = this.gl;
    let s = seed >>> 0;
    const rand = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      data[i * 4] = rand() * tileSize;
      data[i * 4 + 1] = rand() * tileSize;
      data[i * 4 + 2] = rand();
      data[i * 4 + 3] = rand();
    }
    const v = gl.createVertexArray()!;
    const b = gl.createBuffer()!;
    this.vaos.push(v);
    this.buffers.push(b);
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
    return v;
  }

  setParams(p: { wind?: number; preset?: number }): void {
    if (p.wind !== undefined) this.windSpeed = p.wind;
    if (p.preset !== undefined) this.preset = ((Math.trunc(p.preset) % PRESETS.length) + PRESETS.length) % PRESETS.length;
  }

  setAudioEnabled(on: boolean): void {
    this.soundOn = on;
    if (on && !this.audio) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.audio = new AC();
      this.noiseBuf = this.audio.createBuffer(1, this.audio.sampleRate * 2, this.audio.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = this.audio.createBufferSource();
      const band = this.audio.createBiquadFilter();
      src.buffer = this.noiseBuf;
      src.loop = true;
      band.type = "bandpass";
      band.frequency.value = 1850;
      band.Q.value = 0.65;
      this.gain = this.audio.createGain();
      this.gain.gain.value = 0;
      src.connect(band);
      band.connect(this.gain);
      this.gain.connect(this.audio.destination);
      src.start();
    }
    if (on) void this.audio?.resume();
    else void this.audio?.suspend();
  }

  private playCrunch(vol = 0.14): void {
    if (!this.soundOn || !this.audio || !this.noiseBuf || this.audio.state !== "running") return;
    const src = this.audio.createBufferSource();
    const g = this.audio.createGain();
    const t = this.audio.currentTime;
    src.buffer = this.noiseBuf;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(g);
    g.connect(this.audio.destination);
    src.start(t, Math.random());
    src.stop(t + 0.18);
  }

  pushBend(x: number, z: number, strength = 1): void {
    this.steps.set([x, z, this.time, strength], this.stepAt * 4);
    this.stepAt = (this.stepAt + 1) % 16;
    this.playCrunch(0.14 * Math.min(strength, 1.2));
  }

  trackStep(x: number, z: number, eyeH: number, landY: number, beachTop: number, run: boolean): void {
    if (eyeH > 4.2 || landY < beachTop + 0.2) return;
    const d = Math.hypot(x - this.lastStepX, z - this.lastStepZ);
    const stride = run ? 1.15 : 0.78;
    if (d >= stride) {
      this.lastStepX = x;
      this.lastStepZ = z;
      this.pushBend(x, z, run ? 1.0 : 0.78);
    }
  }

  reset(): void {
    this.steps.fill(0);
    this.stepAt = 0;
    this.lastStepX = 1e9;
    this.lastStepZ = 1e9;
    this.windSpeed = 6.5;
  }

  update(dt: number, landY: number, beachTop: number): void {
    const paused = !!this.sky?.state?.paused;
    if (!paused) this.time += dt;
    if (this.audio && this.gain) {
      const inGrass = landY > beachTop + 0.2 ? 1 : 0;
      const wNorm = Math.min(this.windSpeed / 10, 2.2);
      const target = paused || !this.soundOn ? 0 : inGrass * wNorm * (0.025 + 0.012 * Math.sin(this.time * 1.7));
      this.gain.gain.setTargetAtTime(target, this.audio.currentTime, 0.25);
    }
  }

  private buildLightMatrix(sun: number[], camPos: number[]): Float32Array {
    const F = [-sun[0], -sun[1], -sun[2]];
    const l = Math.hypot(F[2], F[0]) || 1;
    const R = [-F[2] / l, 0, F[0] / l];
    const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const C = [camPos[0], camPos[1], camPos[2]];
    const row = (a: number[], k: number) => [...a.map(v => v / k), -dot3(a, C) / k];
    return toColumns([row(R, 20), row(U, 20), row(F, 65), [0, 0, 0, 1]]);
  }

  private bindCommon(P: Program, vp: Float32Array, cam: any, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const gl = this.gl;
    const sun = this.sky?.state?.sun ?? [0.4, 0.7, 0.5];
    const rain = this.sky?.state?.rain ?? 0;
    const windAng = this.sky?.state?.windAngle ?? 0.52;
    const wNorm = Math.max(0.05, Math.min(this.windSpeed / 10.0, 2.2));
    const c = PRESETS[this.preset];

    gl.useProgram(P.p);
    gl.uniformMatrix4fv(P.u("uVP"), false, vp);
    gl.uniformMatrix4fv(P.u("uLVP"), false, this.lightVP);
    gl.uniform3fv(P.u("uSun"), sun);
    gl.uniform3fv(P.u("uCam"), cam.pos);
    gl.uniform3fv(P.u("uCamFwd"), cam.fwd);
    gl.uniform2f(P.u("uWindDir"), Math.cos(windAng), Math.sin(windAng));
    gl.uniform1f(P.u("uTime"), this.time);
    gl.uniform1f(P.u("uWind"), wNorm);
    gl.uniform1f(P.u("uRain"), rain);
    gl.uniform1f(P.u("uLandSize"), this.landSize);
    gl.uniform1f(P.u("uShadowOn"), this.shadowOn);
    gl.uniform3fv(P.u("uBase"), c.base);
    gl.uniform3fv(P.u("uMid"), c.mid);
    gl.uniform3fv(P.u("uTip"), c.tip);
    gl.uniform4fv(P.u("uStep"), this.steps);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(P.u("uSh"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, landTex);
    gl.uniform1i(P.u("uLandTex"), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, metaTex);
    gl.uniform1i(P.u("uMetaTex"), 2);
  }

  renderShadow(cam: any, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const sun = this.sky?.state?.sun ?? [0.4, 0.7, 0.5];
    if (sun[1] < 0.06) {
      this.shadowOn = 0;
      return;
    }
    this.shadowOn = 1;
    if ((this.shadowTick++ & 1) === 1) return;
    this.lightVP = this.buildLightMatrix(sun, cam.pos);

    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
    gl.viewport(0, 0, this.smSize, this.smSize);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    this.bindCommon(this.depthProg, this.lightVP, cam, landTex, metaTex);
    const fx = cam.fwd[0], fz = cam.fwd[2];
    const fl = Math.hypot(fx, fz) || 1;
    const dx = fx / fl, dz = fz / fl;

    const r = this.rings[0];
    gl.uniform2f(this.depthProg.u("uRingCenter"), cam.pos[0] + dx * r.fwdOffset, cam.pos[2] + dz * r.fwdOffset);
    gl.uniform1f(this.depthProg.u("uTileSize"), r.tile);
    gl.uniform1f(this.depthProg.u("uFadeIn"), -1.0);
    gl.uniform1f(this.depthProg.u("uFadeOut"), r.fadeOut);
    gl.uniform1f(this.depthProg.u("uWidthMul"), r.widthMul);
    gl.uniform1f(this.depthProg.u("uSegs"), 2.0);
    gl.bindVertexArray(r.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 5, r.count);

    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  render(cam: any, matVP: Float32Array, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    this.bindCommon(this.grassProg, matVP, cam, landTex, metaTex);
    const fx = cam.fwd[0], fz = cam.fwd[2];
    const fl = Math.hypot(fx, fz) || 1;
    const dx = fx / fl, dz = fz / fl;

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      gl.uniform2f(this.grassProg.u("uRingCenter"), cam.pos[0] + dx * r.fwdOffset, cam.pos[2] + dz * r.fwdOffset);
      gl.uniform1f(this.grassProg.u("uTileSize"), r.tile);
      gl.uniform1f(this.grassProg.u("uFadeIn"), r.fadeIn);
      gl.uniform1f(this.grassProg.u("uFadeOut"), r.fadeOut);
      gl.uniform1f(this.grassProg.u("uWidthMul"), r.widthMul);
      gl.uniform1f(this.grassProg.u("uSegs"), r.segs);
      gl.bindVertexArray(r.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, r.segs * 2 + 1, r.count);
    }

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  dispose(): void {
    const gl = this.gl;
    void this.audio?.close();
    this.programs.forEach(p => gl.deleteProgram(p));
    this.buffers.forEach(b => gl.deleteBuffer(b));
    this.vaos.forEach(v => gl.deleteVertexArray(v));
    gl.deleteTexture(this.shadowTex);
    gl.deleteFramebuffer(this.shadowFB);
  }
}
