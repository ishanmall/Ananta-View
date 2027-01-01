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
}

// Natural chlorophyll-balanced linear RGB palettes (no neon green clipping)
export const PRESETS: { name: string; base: RGB; mid: RGB; tip: RGB }[] = [
  { name: "Natural meadow", base: [0.018, 0.038, 0.008], mid: [0.068, 0.148, 0.024], tip: [0.165, 0.245, 0.048] },
  { name: "Olive sage",     base: [0.022, 0.034, 0.012], mid: [0.105, 0.155, 0.045], tip: [0.220, 0.275, 0.085] },
  { name: "Golden dune",    base: [0.045, 0.030, 0.008], mid: [0.260, 0.185, 0.038], tip: [0.480, 0.365, 0.095] },
  { name: "Blue fescue",    base: [0.012, 0.028, 0.022], mid: [0.042, 0.125, 0.105], tip: [0.115, 0.245, 0.205] },
  { name: "Autumn straw",   base: [0.038, 0.018, 0.006], mid: [0.210, 0.105, 0.022], tip: [0.410, 0.245, 0.055] },
];

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;

uniform mat4 uVP, uLVP;
uniform vec3 uSun, uMoon, uCam, uCamFwd;
uniform vec2 uWindDir, uRingCenter;
uniform float uTime, uWind, uRain, uFlash, uLandSize, uTileSize, uFadeIn, uFadeOut, uWidthMul, uShadowOn, uSmSize;
uniform vec4 uStep[16];
uniform vec3 uBase, uMid, uTip;
uniform sampler2DShadow uSh;
uniform sampler2D uLandTex, uMetaTex;

float hsh(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(hsh(i),hsh(i+vec2(1,0)),f.x),mix(hsh(i+vec2(0,1)),hsh(i+1.),f.x),f.y);
}
float shadow(vec3 w, vec3 N, vec3 L){
  if(uShadowOn<0.5) return 1.0;
  vec3 s=(uLVP*vec4(w+N*0.03,1.0)).xyz*.5+.5;
  if(any(lessThan(s,vec3(0.001)))||any(greaterThan(s,vec3(0.999)))) return 1.0;
  float bias=max(0.0018*(1.0-max(dot(N,L),0.0)),0.0007);
  float texel=1.0/max(uSmSize,256.0), r=0.0;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++)
    r+=texture(uSh,vec3(s.xy+vec2(x,y)*texel,s.z-bias));
  return r/9.0;
}
float cloudShadow(vec2 xz, vec3 L){
  if(L.y<0.04) return 1.0;
  vec2 p=(xz+L.xz*(120.0/max(L.y,0.2)))*0.011-uWindDir*uTime*(0.035+0.012*uWind);
  float c=noise(p)*0.65+noise(p*2.3+4.1)*0.35;
  return mix(1.0,0.42,smoothstep(0.46-uRain*0.18,0.82-uRain*0.12,c)*(1.0-uRain*0.4));
}
float patches(vec2 p){
  return smoothstep(.24,.76,noise(p*.12-uWindDir*uTime*.08)*.62+noise(p*.42+3.7)*.38);
}
`;

const GV = COMMON + `
layout(location=0) in vec4 aI;
out vec3 vW, vN, vT3, vTerrN;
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
    if (dist > 3.5 && fwdLen > 0.25 && dot(toB, fwdXZ / fwdLen) < -dist * 0.36) {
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
  float t = float(id / 2) / 6.0;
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
  for (int i = 0; i < 16; i++) {
    float age = uTime - uStep[i].z;
    if (uStep[i].w <= 0.0 || age < 0.0 || age > 14.0) continue;
    vec2 q = p - uStep[i].xy;
    float fall = 1.0 - smoothstep(0.15, 0.72, length(q));
    float A = fall * uStep[i].w * exp(-0.26 * age) * (1.0 + 0.25 * exp(-2.0 * age) * sin(11.0 * age));
    bend = mix(bend, normalize(q + 1e-4) * 0.98, clamp(A, 0.0, 1.0));
    crush = max(crush, A);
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
  vTerrN = normalize(vec3(-landInfo.g, 1.0, -landInfo.b));
  vT3 = T;
  vW = B;
  vT = t;
  vR = r;
  vP = patches(p);
  vRockAO = 1.0 - meta.r * 0.55;
  gl_Position = uVP * vec4(B, 1.0);
}
`;

const GF = COMMON + `
in vec3 vW, vN, vT3, vTerrN;
in float vT, vR, vP, vRockAO;
out vec4 o;

void main(){
  vec3 N = normalize(vN);
  vec3 TN = normalize(vTerrN);
  vec3 V = normalize(uCam - vW);
  vec3 T = normalize(vT3);
  float dist = length(uCam - vW);

  // Time-of-day weights: Day, Evening/Sunset, Night
  float sunY = uSun.y;
  float dayF = smoothstep(-0.06, 0.24, sunY);
  float eveF = smoothstep(-0.07, 0.04, sunY) * (1.0 - smoothstep(0.06, 0.34, sunY));
  float nightF = 1.0 - smoothstep(-0.12, 0.04, sunY);

  bool useSun = sunY > -0.03;
  vec3 L = useSun ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.14), uMoon.z));
  vec3 H = normalize(L + V);

  // Combined blade shadow map + terrain slope self-shadow + drifting cloud shadow
  float bladeSh = shadow(vW, TN, L);
  float slopeSh = smoothstep(-0.08, 0.28, dot(TN, L));
  float cldSh = cloudShadow(vW.xz, L);
  float directMask = bladeSh * slopeSh * cldSh;

  // Natural grass albedo with subtle dry/lush patch variation and wet darkening in rain
  vec3 dryTint = vec3(0.20, 0.17, 0.055);
  vec3 alb = mix(uBase, mix(uMid, uTip, clamp(vR * 0.72 + vP * 0.35, 0.0, 1.0)), smoothstep(0.0, 0.88, vT));
  alb = mix(alb, dryTint, (1.0 - vP) * 0.22 * vT);
  alb *= 1.0 - uRain * 0.18;

  // Nocturnal Purkinje desaturation so night grass reads naturally cool/muted
  float luma = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(alb, vec3(luma * 0.82, luma * 0.96, luma * 1.08), nightF * 0.42);

  // Root-to-tip ambient occlusion + rock/tree canopy AO
  float baseAo = mix(0.14, 1.0, smoothstep(0.0, 0.82, vT));
  float ao = mix(baseAo, max(baseAo, 0.45), smoothstep(8.0, 28.0, dist)) * vRockAO;

  // Direct light color (Day warm-white -> Evening golden-amber -> Night silver-blue moon)
  float rainDim = 1.0 - uRain * 0.58;
  vec3 dayCol = vec3(1.85, 1.78, 1.56);
  vec3 eveCol = vec3(2.25, 1.02, 0.44);
  vec3 moonCol = vec3(0.16, 0.23, 0.36) * smoothstep(-0.04, 0.14, uMoon.y);
  vec3 lightCol = mix(moonCol, mix(dayCol, eveCol, eveF), dayF) * rainDim;

  // Hemisphere ambient (sky zenith + warm/cool ground bounce)
  vec3 skyCol = mix(vec3(0.025, 0.045, 0.088), mix(vec3(0.32, 0.50, 0.72), vec3(0.46, 0.30, 0.34), eveF), dayF) * (1.0 - uRain * 0.38);
  vec3 gndCol = mix(vec3(0.008, 0.014, 0.022), mix(vec3(0.09, 0.12, 0.04), vec3(0.16, 0.09, 0.04), eveF), dayF);
  vec3 hemiAmb = mix(gndCol, skyCol, clamp(TN.y * 0.5 + 0.5, 0.0, 1.0) * (0.45 + 0.55 * vT));

  // Diffuse + chlorophyll backlit subsurface translucency
  float NdotL = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
  float backLit = pow(max(dot(V, -L), 0.0), 3.2) * (0.48 + 0.42 * eveF) + max(dot(-N, L), 0.0) * 0.35;
  vec3 sssTint = mix(vec3(0.75, 1.05, 0.28), vec3(1.18, 0.76, 0.24), eveF);

  // Anisotropic waxy grass cuticle specular (stronger when wet in rain)
  float NH = max(dot(N, H), 0.0);
  float rough = mix(0.38, 0.18, uRain);
  float a2 = rough * rough * rough * rough;
  float den = NH * NH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * den * den);
  float F = 0.028 + 0.972 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float th = dot(T, H);
  float aniso = pow(max(0.0, 1.0 - th * th), mix(28.0, 56.0, uRain));

  vec3 direct = alb * (NdotL + backLit * sssTint * vT) * lightCol * directMask;
  vec3 specCol = lightCol * (min(D * F, 1.2) * 0.22 + aniso * 0.16) * directMask * vT * vT * (1.0 + uRain * 0.85);
  vec3 ambient = alb * hemiAmb * ao;
  vec3 lightning = alb * vec3(0.55, 0.66, 0.98) * uFlash * (0.35 + 0.65 * vT);

  vec3 c = ambient + direct * (0.38 + 0.62 * ao) + specCol + lightning;

  // Distance blend to prevent moire aliasing on far hills
  vec3 farCol = (uMid * (hemiAmb * 0.85 + lightCol * slopeSh * cldSh * 0.45));
  c = mix(c, farCol, smoothstep(38.0, 175.0, dist) * 0.46);

  // Atmospheric aerial perspective fog matched to Day / Evening / Night
  float fog = 1.0 - exp(-dist * dist * 0.0000055);
  vec3 fogCol = mix(vec3(0.015, 0.032, 0.062), mix(vec3(0.42, 0.58, 0.74), vec3(0.62, 0.36, 0.24), eveF), dayF);
  fogCol = mix(fogCol, vec3(0.14, 0.17, 0.21) * (0.08 + 0.92 * dayF), uRain * 0.75);
  c = mix(c, fogCol, clamp(fog, 0.0, 0.58));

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

  private steps = new Float32Array(64);
  private stepAt = 0;
  private lastStepX = 1e9;
  private lastStepZ = 1e9;
  private time = 0;
  private windSpeed = 6.5;
  private preset = 0;

  constructor(gl: WebGL2RenderingContext, sky: any, opts: GrassOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    this.landSize = opts.landSize ?? 1280;
    this.windSpeed = opts.wind ?? 6.5;
    this.preset = Math.max(0, Math.min(PRESETS.length - 1, Math.trunc(opts.preset ?? 0)));

    const isMobile = !!opts.isMobile;
    this.grassProg = this.makeProg(GV, GF);
    this.depthProg = this.makeProg(GV, DEPTH_FS);

    const total = opts.bladeCount ?? (isMobile ? 165000 : 375000);
    const specs: [number, number, number, number, number, number][] = [
      [0.21, isMobile ? 14 : 16, 4.5, 0.0, isMobile ? 10.5 : 12.0, 1.0],
      [0.21, isMobile ? 30 : 34, 12.0, isMobile ? 8.5 : 9.5, isMobile ? 25.0 : 28.0, 1.35],
      [0.17, isMobile ? 64 : 74, 28.0, isMobile ? 20.0 : 22.0, isMobile ? 56.0 : 64.0, 1.85],
      [0.15, isMobile ? 140 : 164, 65.0, isMobile ? 46.0 : 52.0, isMobile ? 128.0 : 148.0, 2.55],
      [0.13, isMobile ? 300 : 360, 145.0, isMobile ? 108.0 : 124.0, isMobile ? 280.0 : 330.0, 3.4],
      [0.13, isMobile ? 620 : 720, 300.0, isMobile ? 240.0 : 280.0, isMobile ? 580.0 : 660.0, 4.6],
    ];

    this.rings = specs.map(([frac, tile, fwdOffset, fadeIn, fadeOut, widthMul], idx) => {
      const count = Math.max(1000, Math.floor(total * frac));
      return {
        vao: this.makeRingVAO(count, tile, 1337 + idx * 4999),
        count,
        tile,
        fwdOffset,
        fadeIn,
        fadeOut,
        widthMul,
      };
    });

    this.smSize = isMobile ? 512 : 1024;
    this.shadowTex = gl.createTexture()!;
    this.shadowFB = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.smSize, this.smSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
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

  setAudioEnabled(_on: boolean): void {}

  pushBend(x: number, z: number, strength = 1): void {
    this.steps.set([x, z, this.time, strength], this.stepAt * 4);
    this.stepAt = (this.stepAt + 1) % 16;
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

  update(dt: number, _landY?: number, _beachTop?: number): void {
    if (!this.sky?.state?.paused) this.time += dt;
  }

  private buildLightMatrix(lightDir: number[], camPos: number[]): Float32Array {
    const F = [-lightDir[0], -lightDir[1], -lightDir[2]];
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
    const moon = this.sky?.state?.moon ?? [-0.4, 0.5, -0.5];
    const rain = this.sky?.state?.rain ?? 0;
    const flash = this.sky?.state?.flash ?? 0;
    const windAng = this.sky?.state?.windAngle ?? 0.52;
    const wNorm = Math.max(0.05, Math.min(this.windSpeed / 10.0, 2.2));
    const c = PRESETS[this.preset];

    gl.useProgram(P.p);
    gl.uniformMatrix4fv(P.u("uVP"), false, vp);
    gl.uniformMatrix4fv(P.u("uLVP"), false, this.lightVP);
    gl.uniform3fv(P.u("uSun"), sun);
    gl.uniform3fv(P.u("uMoon"), moon);
    gl.uniform3fv(P.u("uCam"), cam.pos);
    gl.uniform3fv(P.u("uCamFwd"), cam.fwd);
    gl.uniform2f(P.u("uWindDir"), Math.cos(windAng), Math.sin(windAng));
    gl.uniform1f(P.u("uTime"), this.time);
    gl.uniform1f(P.u("uWind"), wNorm);
    gl.uniform1f(P.u("uRain"), rain);
    gl.uniform1f(P.u("uFlash"), flash);
    gl.uniform1f(P.u("uLandSize"), this.landSize);
    gl.uniform1f(P.u("uShadowOn"), this.shadowOn);
    gl.uniform1f(P.u("uSmSize"), this.smSize);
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
    const moon = this.sky?.state?.moon ?? [-0.4, 0.5, -0.5];
    const activeLight = sun[1] > -0.03 ? sun : moon;

    if (activeLight[1] < 0.05) {
      this.shadowOn = 0;
      return;
    }
    this.shadowOn = 1;
    this.lightVP = this.buildLightMatrix(activeLight, cam.pos);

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

    for (let i = 0; i < 2; i++) {
      const r = this.rings[i];
      gl.uniform2f(this.depthProg.u("uRingCenter"), cam.pos[0] + dx * r.fwdOffset, cam.pos[2] + dz * r.fwdOffset);
      gl.uniform1f(this.depthProg.u("uTileSize"), r.tile);
      gl.uniform1f(this.depthProg.u("uFadeIn"), -1.0);
      gl.uniform1f(this.depthProg.u("uFadeOut"), r.fadeOut);
      gl.uniform1f(this.depthProg.u("uWidthMul"), r.widthMul);
      gl.bindVertexArray(r.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 13, r.count);
    }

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
      gl.bindVertexArray(r.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 13, r.count);
    }

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  dispose(): void {
    const gl = this.gl;
    this.programs.forEach(p => gl.deleteProgram(p));
    this.buffers.forEach(b => gl.deleteBuffer(b));
    this.vaos.forEach(v => gl.deleteVertexArray(v));
    gl.deleteTexture(this.shadowTex);
    gl.deleteFramebuffer(this.shadowFB);
  }
}
