export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type SkyPreset = "day" | "sunset" | "midnight";

export interface GLProgram {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export interface CameraBasis {
  fwd: Vec3;
  right: Vec3;
  up: Vec3;
  pos: Vec3;
  tanHalf: number;
  aspect: number;
}

export interface SkyOptions {
  isMobile?: boolean;
  hour?: number;
  preset?: SkyPreset;
  wind?: number;
  windAngle?: number;
  storm?: boolean;
  raytrace?: boolean;
  cloudScale?: number;
  adaptive?: boolean;
  noiseUnit?: number;
}

export interface SkyState {
  hour: number;
  preset: SkyPreset;
  wind: number;
  windAngle: number;
  storm: boolean;
  paused: boolean;
  raytrace: boolean;
  time: number;
  rain: number;
  flash: number;
  turb: number;
  haze: number;
  coverage: number;
  sunFlat: number;
  sun: Vec3;
  moon: Vec3;
}

export interface SkyLighting {
  isDay: boolean;
  mainDir: Vec3;
  mainColor: Vec3;
  mainIntensity: number;
  skyAmbient: Vec3;
  groundAmbient: Vec3;
  flashColor: Vec3;
  flashIntensity: number;
  lightVP: Float32Array;
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent))
  );
}

/** Creates a high-performance WebGL2 context with HDR float-buffer support enabled when available. */
export function createWebGL2Context(
  canvas: HTMLCanvasElement,
  antialias = true
): WebGL2RenderingContext {
  const gl = canvas.getContext("webgl2", {
    antialias,
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("WebGL2 is required.");
  gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");
  return gl;
}

export function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(log || "Shader compile failed");
  }
  return sh;
}

interface Pending {
  p: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
}

function startProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): Pending {
  const p = gl.createProgram()!;
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  return { p, vs, fs };
}

function finishProgram(gl: WebGL2RenderingContext, { p, vs, fs }: Pending): GLProgram {
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
  const log = ok
    ? ""
    : gl.getShaderInfoLog(vs) ||
      gl.getShaderInfoLog(fs) ||
      gl.getProgramInfoLog(p) ||
      "Program link failed";
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!ok) {
    gl.deleteProgram(p);
    throw new Error(log);
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    if (info) u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

export function makeProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): GLProgram {
  return finishProgram(gl, startProgram(gl, vsSrc, fsSrc));
}

/** Builds an orthographic light-space View-Projection matrix for directional shadow mapping. */
export function buildLightVP(lightDir: Vec3, center: Vec3, halfExtent = 60, depth = 160): Float32Array {
  const fx = -lightDir[0], fy = -lightDir[1], fz = -lightDir[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const Fx = fx / fl, Fy = fy / fl, Fz = fz / fl;

  const upX = Math.abs(Fy) > 0.98 ? 1 : 0;
  const upY = Math.abs(Fy) > 0.98 ? 0 : 1;
  const upZ = 0;

  let rx = upY * Fz - upZ * Fy;
  let ry = upZ * Fx - upX * Fz;
  let rz = upX * Fy - upY * Fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl;
  ry /= rl;
  rz /= rl;

  const ux = Fy * rz - Fz * ry;
  const uy = Fz * rx - Fx * rz;
  const uz = Fx * ry - Fy * rx;
  const dot = (ax: number, ay: number, az: number) =>
    ax * center[0] + ay * center[1] + az * center[2];

  const invE = 1 / halfExtent;
  const invD = 1 / depth;

  return new Float32Array([
    rx * invE, ux * invE, Fx * invD, 0,
    ry * invE, uy * invE, Fy * invD, 0,
    rz * invE, uz * invE, Fz * invD, 0,
    -dot(rx, ry, rz) * invE, -dot(ux, uy, uz) * invE, -dot(Fx, Fy, Fz) * invD, 1,
  ]);
}

export const FSQ_VS = `#version 300 es
out vec2 vUv;
void main(){
  vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  vUv=p*0.5+0.5;
  gl_Position=vec4(p,0.,1.);
}`;

// ============================================================================
// SHARED SKY GLSL (USED BY SEA, SAND, ROCK & REFLECTION SHADERS)
// ============================================================================

export const SKY_COMMON_GLSL = `
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DShadow;
const float PI=3.14159265359;
const vec3 BR=vec3(0.041,0.097,0.242),BO=vec3(0.008,0.022,0.002);
uniform vec3 uSun,uMoon,uCamPos,uSunCol,uMoonCol;
uniform float uTime,uHour,uRain,uFlash,uTurb,uWind,uSunFlat,uMorn,uEve;
uniform vec2 uWindDir,uDrift2,uDrift3;
uniform sampler2D uNoise2;
uniform sampler3D uNoise3;

float airmass(float y){float cy=clamp(y,0.,1.);return 1./(cy+0.50572*pow(degrees(asin(cy))+6.07995,-1.6364));}
float mornAmt(){return uMorn;}
float eveAmt(){return uEve;}
vec3 sunColor(){return uSunCol;}
vec3 moonColor(){return uMoonCol;}

float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float h31(vec3 p){p=fract(p*0.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
vec3 h33(vec3 p){p=fract(p*vec3(0.1031,0.1030,0.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise2,(i+f+0.5)/256.,0.).r;}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise3,(i+f+0.5)/64.,0.).r;}
float fbm(vec2 p){float v=0.,a=0.5;for(int i=0;i<4;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return v;}
float fbm5(vec2 p){float v=0.,a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return v;}
float fbm3(vec3 p){float v=0.,a=0.5;for(int i=0;i<3;i++){v+=a*n3(p);p=p*2.03+vec3(13.7,-7.3,5.1);a*=0.5;}return v;}

// Drifting world-space cloud shadow attenuation (1.0 = sunlit, ~0.32 = under dense cumulus)
float cloudShadow(vec3 worldPos){
  vec3 L=uSun.y>-0.03?uSun:uMoon;
  if(L.y<=0.02)return 1.;
  vec2 proj=worldPos.xz+L.xz*(180./max(L.y,0.18));
  vec2 p=proj*0.0028-uDrift2;
  float cov=0.47-0.24*uRain;
  float dens=smoothstep(cov,0.82-0.16*uRain,fbm(p));
  return mix(1.,0.32,dens*(1.-uRain*0.45));
}

// 9-tap hardware PCF shadow lookup for WebGL2 sampler2DShadow
float sampleShadowPCF(sampler2DShadow shMap,mat4 lvp,vec3 worldPos,vec3 N,float mapSize){
  vec3 L=uSun.y>-0.03?uSun:uMoon;
  vec4 sc=lvp*vec4(worldPos+N*0.05,1.);
  vec3 s=sc.xyz/max(sc.w,1e-4)*0.5+0.5;
  if(any(lessThan(s,vec3(0.)))||any(greaterThan(s,vec3(1.))))return 1.;
  float bias=max(0.0014*(1.-dot(N,L)),0.0005);
  float texel=1./max(mapSize,512.),r=0.;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
    r+=texture(shMap,vec3(s.xy+vec2(x,y)*texel,s.z-bias));
  }
  return r/9.;
}

vec3 sunGlow(vec3 d){
  float sd=max(dot(d,uSun),0.),low=1.-smoothstep(0.,0.32,max(uSun.y,0.));
  float haze=pow(sd,10.)*(0.28+0.95*low)+pow(sd,90.)*(0.85+1.65*low)+pow(sd,950.)*3.4;
  vec3 sc=sunColor(),warm=mix(sc,sc*vec3(1.22,1.08,0.88),clamp(low*0.75+eveAmt()*0.4,0.,1.));
  return warm*haze*smoothstep(-0.055,0.025,uSun.y)*(1.-0.85*uRain);
}

vec3 milkyWay(vec3 d,bool hi,out float dustOcc,out float galB){
  dustOcc=0.;galB=1.5;
  float night=1.-smoothstep(-0.14,0.02,uSun.y);
  if(night<=0.01||d.y<=0.||uRain>=0.98)return vec3(0.);
  vec3 gc=normalize(vec3(0.42,0.32,0.85)),ms=normalize(vec3(0.809,0.293,-0.510));
  galB=asin(clamp(dot(d,ms),-1.,1.));
  float b2=galB*galB,core=pow(max(dot(d,gc),0.),3.4);
  float bandW=exp(-b2*8.5),bandM=exp(-b2*32.),bandC=exp(-b2*102.),bulge=exp(-b2*21.)*pow(max(dot(d,gc),0.),4.4);
  vec3 wp=vec3(n3(d*3.6+1.7),n3(d*3.6-4.3),n3(d*3.6+7.1))-0.5;
  float c1=fbm3(d*4.8+wp*1.45),c2=hi?fbm3(d*11.2-wp*1.2+3.2):n3(d*9.+wp);
  float cl=smoothstep(0.24,0.80,c1*0.62+c2*0.38);
  float rc=abs(galB)+(c1-0.5)*0.13+(c2-0.5)*0.075,rM=exp(-rc*rc*142.);
  float d1=smoothstep(0.36,0.75,fbm3(d*8.8+wp*1.85+vec3(2.4,-1.3,5.7)));
  float d2=hi?smoothstep(0.45,0.80,n3(d*17.+wp*1.5-vec3(4.1,3.2,1.9)))*exp(-b2*30.):0.;
  dustOcc=clamp((rM*d1*1.22+d2*0.62)*(0.44+0.56*clamp(dot(d,gc)*0.5+0.5,0.,1.)),0.,0.91);
  vec3 outerC=vec3(0.055,0.13,0.38);
  vec3 midC=mix(vec3(0.26,0.19,0.44),vec3(0.78,0.52,0.28),core*0.85+bulge*0.55);
  vec3 coreC=mix(vec3(0.74,0.72,0.88),vec3(0.98,0.86,0.68),clamp(core*0.85+0.22,0.,1.));
  vec3 col=outerC*bandW*(0.45+0.55*c1)*0.48+midC*bandM*cl*(0.36+0.54*core)+coreC*(bandC*0.46+bulge*0.68)*pow(cl,1.2);
  if(hi){
    float ha=smoothstep(0.55,0.82,fbm3(d*12.2+wp*1.35+vec3(-3.1,5.4,2.2)))*bandM*(0.42+0.9*core);
    float bn=smoothstep(0.52,0.80,fbm3(d*13.5-wp*1.15+vec3(6.2,1.1,-4.5)))*bandM;
    col+=vec3(0.90,0.32,0.56)*ha*0.62+vec3(0.24,0.46,0.98)*bn*0.34;
  }
  col=mix(col,vec3(0.032,0.020,0.014)*(0.45+0.55*core),dustOcc);
  float moonCut=1.-exp(-(1.-clamp(dot(d,uMoon),-1.,1.))*52.)*0.52*smoothstep(-0.04,0.08,uMoon.y);
  return col*0.42*smoothstep(0.005,0.14,d.y)*moonCut*night*(1.-uRain);
}

vec3 clearSky(vec3 d){
  float dy=max(d.y,0.),m=mornAmt(),e=eveAmt(),day=smoothstep(-0.14,0.08,uSun.y),night=1.-day;
  float bm=uTurb*(1.+0.75*m+1.35*e),mu=dot(d,uSun),g=mix(0.76,0.85,clamp(m+e,0.,1.));
  float pr=0.059683*(1.+mu*mu),pm=(1.-g*g)/(12.56637*pow(max(1.+g*g-2.*g*mu,0.001),1.5));
  vec3 T=exp(-(BR+bm+BO)*airmass(uSun.y));
  vec3 c=(BR*pr+bm*pm)/(BR+bm)*(1.-exp(-(BR+bm+BO*0.5)*airmass(dy)))*T*16.5*day;
  float hor=exp(-dy*mix(5.2,3.1,m+e)),sunAz=pow(max(mu,0.),2.2);
  c=mix(c,c*vec3(0.96,0.99,1.05)+vec3(0.45,0.30,0.22)*hor*(0.5+0.85*sunAz),m*0.55);
  c+=vec3(0.88,0.44,0.16)*hor*(0.38+1.25*sunAz)*e*smoothstep(-0.10,0.04,uSun.y);
  float band=(dy-0.14)*5.5;
  c+=vec3(0.24,0.11,0.20)*exp(-band*band)*max(0.,-mu)*clamp(m+e,0.,1.)*0.48;
  vec3 nSky=mix(vec3(0.012,0.032,0.072),vec3(0.004,0.009,0.028),pow(dy,0.52));
  nSky+=vec3(0.014,0.042,0.048)*exp(-dy*7.5)+vec3(0.022,0.016,0.010)*exp(-dy*24.);
  float md=max(dot(d,uMoon),0.);
  c+=nSky*night+moonColor()*(pow(md,12.)*0.20+pow(md,72.)*0.36);
  c*=1.-0.28*clamp(-d.y*3.2,0.,1.);
  vec3 grey=vec3(0.14,0.17,0.22)*(0.06+0.94*smoothstep(-0.1,0.32,uSun.y));
  return mix(c,grey,uRain*0.86)+vec3(0.62,0.72,0.98)*uFlash;
}

vec3 cloudAmbient(vec3 d){
  float m=mornAmt(),e=eveAmt();
  vec3 warmUnder=mix(vec3(0.55,0.36,0.26),vec3(0.92,0.52,0.24),e)*clamp(m*0.5+e,0.,1.)*smoothstep(-0.1,0.08,uSun.y);
  return mix(clearSky(normalize(vec3(d.x,0.08,d.z))),clearSky(vec3(0.,1.,0.)),0.48)*0.78+warmUnder*0.48;
}

vec4 clouds(vec3 d){
  float fade=smoothstep(0.008,0.15,d.y);
  if(fade<=0.001)return vec4(0.);
  float t=(sqrt(d.y*d.y+0.028)-d.y)*36.;
  float distFade=fade*exp(-max(t-2.2,0.)*0.18);
  vec2 p=d.xz*t*0.58-uDrift2;

  vec2 warp=vec2(noise(p*0.85+vec2(1.7,3.1)),noise(p*0.85+vec2(5.2,-2.4)))-0.5;
  float base=fbm5(p+warp*0.68);
  float cov=0.47-0.24*uRain;
  float cum=smoothstep(cov,0.82-0.16*uRain,base);

  vec2 pC=d.xz*(t*0.36)-uDrift2*0.42;
  float cir=smoothstep(0.56,0.86,fbm(pC*vec2(1.35,0.65)+warp*0.45))*0.34*(1.-uRain*0.7);
  float dens=clamp(cum+cir*(1.-cum*0.85),0.,1.);
  if(dens<0.002)return vec4(0.);

  vec3 L=uSun.y>-0.05?uSun:uMoon;
  vec2 lDir=L.xz/max(abs(L.y)+0.35,0.45);
  float sh=0.;
  sh+=smoothstep(cov-0.06,0.82,fbm(p+lDir*0.10+warp*0.4))*0.50;
  sh+=smoothstep(cov-0.06,0.82,fbm(p+lDir*0.24+warp*0.3))*0.32;
  sh+=smoothstep(cov-0.06,0.82,fbm(p+lDir*0.44+warp*0.2))*0.18;

  float mu=max(dot(d,L),0.);
  float hg=0.58*pow(mu,5.)+1.85*pow(mu,18.);
  float powder=0.52+0.48*(1.-exp(-dens*2.8));
  float beer=exp(-1.75*sh)*powder;

  vec3 amb=cloudAmbient(d)*mix(0.82,1.12,smoothstep(0.2,0.85,dens));
  vec3 direct=(sunColor()*(1.28+hg)+moonColor()*(0.55+0.85*pow(mu,8.)))*beer;
  vec3 c=amb+direct+vec3(0.55,0.65,0.95)*uFlash*0.65;
  c=mix(clearSky(d),c*(1.-0.42*uRain),clamp(distFade+0.18,0.,1.));

  float alpha=dens*distFade*mix(0.88,0.96,uRain)*(1.-0.42*(1.-smoothstep(-0.14,0.02,uSun.y))*(1.-uRain));
  return vec4(c,clamp(alpha,0.,1.));
}

vec3 sky(vec3 d){
  float dO,gB;vec4 cl=clouds(d);
  vec3 bg=clearSky(d)+milkyWay(d,false,dO,gB);
  return mix(bg,cl.rgb,cl.a)+sunGlow(d)*(1.-cl.a*0.55);
}`;

// ============================================================================
// CLOUDSCAPE VOLUMETRIC ATMOSPHERE & CLOUD SHADERS (MERGED & OPTIMIZED)
// ============================================================================

const VOL_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
#define PI 3.14159265359
const float Rg = 6360.0;
const float Rt = 6460.0;
const vec3 RAY_S = vec3(5.802e-3, 13.558e-3, 33.1e-3);
const float MIE_S = 3.996e-3;
const vec3 OZONE_A = vec3(0.650e-3, 1.881e-3, 0.085e-3);
const float WEATHER_SCALE = 45.0;
const float CURL_SCALE = 2.5;

float saturate(float x){ return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x){ return clamp(x, 0.0, 1.0); }
float remap(float v, float a, float b, float c, float d){ return c + (v - a) / (b - a) * (d - c); }

uvec3 pcg3d(uvec3 v){
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash33(vec3 p){ return vec3(pcg3d(uvec3(ivec3(floor(p)) + 4096))) * (1.0 / 4294967295.0); }

vec2 raySphere2(vec3 ro, vec3 rd, float r){
  float b = dot(ro, rd);
  float lr = length(ro);
  float c = (lr - r) * (lr + r);
  float d = b * b - c;
  if (d < 0.0) return vec2(1e9, -1e9);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}
float raySphere(vec3 ro, vec3 rd, float r){
  vec2 t = raySphere2(ro, rd, r);
  if (t.y < 0.0) return -1.0;
  return t.x > 0.0 ? t.x : t.y;
}
`;

const NOISE_BAKE_LIB = `
float perlinP(vec3 p, float per){
  vec3 i = floor(p), f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define G(o) dot(hash33(mod(i + o, per)) * 2.0 - 1.0, f - o)
  float n000 = G(vec3(0.0,0.0,0.0)), n100 = G(vec3(1.0,0.0,0.0));
  float n010 = G(vec3(0.0,1.0,0.0)), n110 = G(vec3(1.0,1.0,0.0));
  float n001 = G(vec3(0.0,0.0,1.0)), n101 = G(vec3(1.0,0.0,1.0));
  float n011 = G(vec3(0.0,1.0,1.0)), n111 = G(vec3(1.0,1.0,1.0));
  #undef G
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
             mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float worleyP(vec3 p, float per){
  vec3 id = floor(p), f = p - id;
  float md = 1.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++){
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 r = o + hash33(mod(id + o, per)) - f;
    md = min(md, dot(r, r));
  }
  return 1.0 - sqrt(md);
}
float alligatorP(vec3 p, float per){
  vec3 id = floor(p), f = p - id;
  float v = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++){
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 c = mod(id + o, per);
    vec3 r = o + hash33(c) - f;
    vec3 h2 = hash33(c + 131.0);
    float rad = mix(0.75, 1.35, h2.x), amp = mix(0.45, 1.0, h2.y);
    float d = saturate(dot(r, r) / (rad * rad));
    v = max(v, amp * sqrt(1.0 - d) * (1.0 - d * 0.35));
  }
  return v;
}
`;

const FS_BAKE_SHAPE = VOL_HEADER + NOISE_BAKE_LIB + `
uniform float uLayer, uSize;
out vec4 o;
void main(){
  vec3 p = vec3(gl_FragCoord.xy, uLayer + 0.5) / uSize;
  float pf = perlinP(p * 4.0, 4.0) + 0.5 * perlinP(p * 8.0, 8.0) + 0.25 * perlinP(p * 16.0, 16.0);
  pf = saturate(pf / 1.75 * 1.4 + 0.5);
  float w4 = worleyP(p * 4.0, 4.0), w8 = worleyP(p * 8.0, 8.0), w16 = worleyP(p * 16.0, 16.0);
  float w32 = worleyP(p * 32.0, 32.0), w64 = worleyP(p * 64.0, 64.0);
  float wf = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
  float pw = remap(pf, 0.0, 1.0, wf, 1.0);
  o = vec4(pw, wf, w8 * 0.625 + w16 * 0.25 + w32 * 0.125, w16 * 0.625 + w32 * 0.25 + w64 * 0.125);
}`;

const FS_BAKE_DETAIL = VOL_HEADER + NOISE_BAKE_LIB + `
uniform float uLayer, uSize;
out vec4 o;
void main(){
  vec3 p = vec3(gl_FragCoord.xy, uLayer + 0.5) / uSize;
  float w4 = alligatorP(p * 4.0, 4.0), w8 = alligatorP(p * 8.0, 8.0);
  float w16 = alligatorP(p * 16.0, 16.0), w32 = alligatorP(p * 32.0, 32.0);
  o = vec4(w4 * 0.625 + w8 * 0.25 + w16 * 0.125, w8 * 0.625 + w16 * 0.25 + w32 * 0.125, w16 * 0.75 + w32 * 0.25, 1.0);
}`;

const FS_BAKE_WEATHER = VOL_HEADER + NOISE_BAKE_LIB + `
uniform float uSize;
out vec4 o;
void main(){
  vec3 p = vec3(gl_FragCoord.xy / uSize, 0.21);
  float n = perlinP(p * 3.0, 3.0) + 0.5 * perlinP(p * 6.0, 6.0) + 0.25 * perlinP(p * 12.0, 12.0)
          + 0.125 * perlinP(p * 24.0, 24.0) + 0.0625 * perlinP(p * 48.0, 48.0);
  n = saturate(n / 1.94 * 1.3 + 0.5);
  float wl = worleyP(p * 12.0, 12.0), wh = worleyP(p * 24.0, 24.0);
  float r = saturate(n * 0.6 + (wl * 0.55 + wh * 0.45) * 0.7 - 0.15);
  float t = saturate(0.5 + perlinP(p * 2.0 + 0.37, 2.0) * 0.9);
  o = vec4(r, t, 0.0, 1.0);
}`;

const FS_BAKE_CURL = VOL_HEADER + NOISE_BAKE_LIB + `
uniform float uSize;
out vec4 o;
float pot(vec2 q){
  vec3 a = vec3(q, 0.37);
  return perlinP(a * 4.0, 4.0) + 0.5 * perlinP(a * 8.0, 8.0) + 0.25 * perlinP(a * 16.0, 16.0);
}
void main(){
  vec2 q = gl_FragCoord.xy / uSize;
  float e = 0.5 / uSize;
  float dx = (pot(q + vec2(e, 0.0)) - pot(q - vec2(e, 0.0))) / (2.0 * e);
  float dy = (pot(q + vec2(0.0, e)) - pot(q - vec2(0.0, e))) / (2.0 * e);
  vec2 c = vec2(dy, -dx) / 8.0;
  o = vec4(clamp(c.x, -1.0, 1.0), clamp(pot(q) * 1.4, -1.0, 1.0) * 0.5, clamp(c.y, -1.0, 1.0), 1.0);
}`;

const ATMO_LUT_LIB = `
uniform float uHaze;
void medium(float h, out vec3 rayS, out float mieS, out vec3 ext){
  h = max(h, 0.0);
  float dR = exp(-h / 8.0);
  float dM = exp(-h / 1.2);
  float dH = exp(-h / 0.8) * uHaze;
  float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  rayS = RAY_S * dR;
  mieS = MIE_S * dM + 0.012 * dH;
  ext = rayS + vec3(mieS * 1.11) + OZONE_A * dO;
}
float phaseR(float c){ return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float phaseM(float c, float g){
  float g2 = g * g;
  return 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + c * c)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}
float phaseHG(float c, float g){
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}
vec2 transUV(float r, float mu){
  float H = sqrt(Rt * Rt - Rg * Rg);
  float rho = sqrt(max((r - Rg) * (r + Rg), 0.0));
  float disc = r * r * (mu * mu - 1.0) + Rt * Rt;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dmin = Rt - r, dmax = rho + H;
  return vec2((d - dmin) / max(dmax - dmin, 1e-4), rho / H);
}
void transUVinv(vec2 uv, out float r, out float mu){
  float H = sqrt(Rt * Rt - Rg * Rg);
  float rho = H * uv.y;
  r = sqrt(rho * rho + Rg * Rg);
  float dmin = Rt - r, dmax = rho + H;
  float d = dmin + uv.x * (dmax - dmin);
  mu = d <= 0.0 ? 1.0 : (H * H - rho * rho - d * d) / (2.0 * r * d);
  mu = clamp(mu, -1.0, 1.0);
}
`;

const FS_TRANS_LUT = VOL_HEADER + ATMO_LUT_LIB + `
out vec4 o;
void main(){
  vec2 uv = gl_FragCoord.xy / vec2(256.0, 64.0);
  float r, mu; transUVinv(uv, r, mu);
  vec3 ro = vec3(0.0, r, 0.0);
  vec3 rd = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
  float tMax = max(raySphere(ro, rd, Rt), 0.0);
  vec3 od = vec3(0.0);
  const int N = 48;
  float tPrev = 0.0;
  for (int i = 0; i < N; i++){
    float s1 = float(i + 1) / float(N);
    float t1 = tMax * s1 * s1;
    float dt = t1 - tPrev;
    float t = tPrev + dt * 0.5;
    tPrev = t1;
    vec3 rs; float ms; vec3 ext;
    medium(length(ro + rd * t) - Rg, rs, ms, ext);
    od += ext * dt;
  }
  o = vec4(exp(-od), 1.0);
}`;

const FS_MS_LUT = VOL_HEADER + ATMO_LUT_LIB + `
uniform sampler2D uTransLUT;
out vec4 o;
vec3 transmittanceToSun(vec3 P, vec3 L){
  float r = length(P);
  float mu = dot(P, L) / r;
  float sinH = Rg / r;
  float muH = -sqrt(max(0.0, 1.0 - sinH * sinH));
  float vis = smoothstep(muH - 0.012, muH + 0.006, mu);
  if (vis <= 0.0) return vec3(0.0);
  return texture(uTransLUT, transUV(r, mu)).rgb * vis;
}
void main(){
  vec2 uv = gl_FragCoord.xy / 32.0;
  float cosS = uv.x * 2.0 - 1.0;
  float h = max(uv.y * uv.y * (Rt - Rg), 0.01);
  vec3 ro = vec3(0.0, Rg + h, 0.0);
  vec3 L = vec3(sqrt(max(0.0, 1.0 - cosS * cosS)), cosS, 0.0);
  vec3 lum = vec3(0.0), fms = vec3(0.0);
  const int SQ = 8;
  const int NS = 16;
  for (int i = 0; i < SQ; i++)
  for (int j = 0; j < SQ; j++){
    float th = 2.0 * PI * (float(i) + 0.5) / float(SQ);
    float ph = acos(1.0 - 2.0 * (float(j) + 0.5) / float(SQ));
    vec3 rd = vec3(sin(ph) * cos(th), cos(ph), sin(ph) * sin(th));
    float tB = raySphere(ro, rd, Rg);
    float tT = raySphere(ro, rd, Rt);
    float tMax = tB > 0.0 ? tB : tT;
    float dt = tMax / float(NS);
    vec3 T = vec3(1.0), Lr = vec3(0.0), F = vec3(0.0);
    for (int s = 0; s < NS; s++){
      float t = (float(s) + 0.3) * dt;
      vec3 p = ro + rd * t;
      vec3 rs; float mS; vec3 ext;
      medium(length(p) - Rg, rs, mS, ext);
      vec3 sT = exp(-ext * dt);
      vec3 scat = rs + vec3(mS);
      vec3 S = scat * transmittanceToSun(p, L) / (4.0 * PI);
      vec3 inv = 1.0 / max(ext, vec3(1e-8));
      Lr += T * (S - S * sT) * inv;
      F  += T * (scat - scat * sT) * inv;
      T *= sT;
    }
    if (tB > 0.0){
      vec3 p = ro + rd * tB;
      vec3 n = normalize(p);
      Lr += T * transmittanceToSun(p, L) * max(dot(n, L), 0.0) * 0.3 / PI;
    }
    lum += Lr; fms += F;
  }
  lum /= float(SQ * SQ); fms /= float(SQ * SQ);
  o = vec4(lum / (1.0 - min(fms, vec3(0.99))), 1.0);
}`;

const FS_IRR_LUT = VOL_HEADER + ATMO_LUT_LIB + `
uniform sampler2D uTransLUT, uMSLUT;
uniform vec3 uSunDir, uSunIllum;
out vec4 o;
vec3 transmittanceToSun(vec3 P, vec3 L){
  float r = length(P);
  float mu = dot(P, L) / r;
  float sinH = Rg / r;
  float muH = -sqrt(max(0.0, 1.0 - sinH * sinH));
  float vis = smoothstep(muH - 0.012, muH + 0.006, mu);
  if (vis <= 0.0) return vec3(0.0);
  return texture(uTransLUT, transUV(r, mu)).rgb * vis;
}
vec3 getMS(float h, float muS){
  return texture(uMSLUT, vec2(muS * 0.5 + 0.5, sqrt(saturate(h / (Rt - Rg))))).rgb;
}
vec3 skyRadiance(vec3 P, vec3 rd){
  float tT = raySphere(P, rd, Rt), tG = raySphere(P, rd, Rg);
  float tMax = tG > 0.0 ? tG : max(tT, 0.0);
  float c = dot(rd, uSunDir);
  float pR = phaseR(c), pM = phaseM(c, 0.8);
  vec3 L = vec3(0.0), T = vec3(1.0);
  const int N = 12;
  float tPrev = 0.0;
  for (int i = 0; i < N; i++){
    float s1 = float(i + 1) / float(N);
    float t1 = tMax * s1 * s1, dt = t1 - tPrev, t = tPrev + dt * 0.5;
    tPrev = t1;
    vec3 p = P + rd * t; float r = length(p); float h = r - Rg;
    vec3 rs; float mS; vec3 ext; medium(h, rs, mS, ext);
    vec3 S = uSunIllum * ((rs * pR + mS * pM) * transmittanceToSun(p, uSunDir) + (rs + mS) * getMS(h, dot(p, uSunDir) / r));
    vec3 sT = exp(-ext * dt);
    L += T * (S - S * sT) / max(ext, vec3(1e-8));
    T *= sT;
  }
  return L;
}
void main(){
  float h = gl_FragCoord.x < 1.0 ? 0.2 : 3.0;
  vec3 P = vec3(0.0, Rg + h, 0.0);
  vec3 E = vec3(0.0);
  const int N = 32;
  for (int i = 0; i < N; i++){
    float z = (float(i) + 0.5) / float(N);
    float phi = float(i) * 2.39996323;
    float sr = sqrt(1.0 - z * z);
    E += skyRadiance(P, vec3(sr * cos(phi), z, sr * sin(phi))) * z;
  }
  E *= 2.0 * PI / float(N);
  o = vec4(E / PI + vec3(0.0012, 0.0022, 0.0045), 1.0);
}`;

// Main Volumetric Sky + Clouds + Stars/MilkyWay/Moon Shader (Optimized for Day, Sunset, Midnight & PC/Mobile)
const VOL_SKY_FS = VOL_HEADER + ATMO_LUT_LIB + `
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTransLUT, uMSLUT, uIrr, uWeatherTex, uCurlTex, uNoise2;
uniform sampler3D uShapeTex, uDetailTex, uNoise3;

uniform vec3 uFwd, uRight, uUp, uCamPos;
uniform float uTanHalf, uAspect;
uniform vec3 uSun, uMoon, uSunIllum, uMoonCol;
uniform float uTime, uRain, uFlash, uSunFlat;
uniform float uCloudBottom, uCloudTop, uCoverage, uCloudDensity, uAmbient;
uniform vec3 uWindOff, uWindDir3;
uniform int uCloudSteps, uLightSteps, uAtmoSteps;
uniform float uShapeRes, uDetailRes;

float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 h33(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float noise2d(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return textureLod(uNoise2, (i + f + 0.5) / 256.0, 0.0).r; }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return textureLod(uNoise3, (i + f + 0.5) / 64.0, 0.0).r; }
float fbm2(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise2d(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return v; }
float fbm3(vec3 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++){ v += a * n3(p); p = p * 2.03 + vec3(13.7, -7.3, 5.1); a *= 0.5; } return v; }

vec3 transmittanceToSun(vec3 P, vec3 L){
  float r = length(P);
  float mu = dot(P, L) / r;
  float sinH = Rg / r;
  float muH = -sqrt(max(0.0, 1.0 - sinH * sinH));
  float vis = smoothstep(muH - 0.012, muH + 0.006, mu);
  if (vis <= 0.0) return vec3(0.0);
  return texture(uTransLUT, transUV(r, mu)).rgb * vis;
}
vec3 getMS(float h, float muS){
  return texture(uMSLUT, vec2(muS * 0.5 + 0.5, sqrt(saturate(h / (Rt - Rg))))).rgb;
}

float cloudHeightFrac(vec3 W){
  return (length(W + vec3(0.0, Rg, 0.0)) - Rg - uCloudBottom) / (uCloudTop - uCloudBottom);
}
vec2 cloudWeather(vec3 W){
  vec4 w = textureLod(uWeatherTex, (W.xz - uWindOff.xz * 0.6) / WEATHER_SCALE, 0.0);
  float covEff = saturate(uCoverage + uRain * 0.35);
  float thr = 1.0 - covEff * 1.3;
  float cov = smoothstep(thr, thr + 0.45, w.r);
  float type = saturate(0.85 + (w.g - 0.5) * 0.5);
  return vec2(cov, type);
}
vec4 cloudProfile(float type){
  vec4 sc = vec4(0.0, 0.12, 0.35, 0.55);
  vec4 cu = vec4(0.0, 0.10, 0.55, 1.00);
  return mix(sc, cu, type);
}
float cloudBase(vec3 W, float h, vec2 wt, float lod){
  if (wt.x <= 0.001 || h < 0.0 || h > 1.0) return 0.0;
  vec3 p = W - uWindOff + uWindDir3 * h * 0.6;
  vec4 n = textureLod(uShapeTex, p / 2.2, lod);
  float fbm = dot(n.gba, vec3(0.625, 0.25, 0.125));
  float base = remap(n.r, fbm - 1.0, 1.0, 0.0, 1.0);
  vec4 g = cloudProfile(wt.y);
  base *= smoothstep(g.x, g.y, h) * (1.0 - smoothstep(g.z, g.w, h));
  float hn = saturate((h - g.y) / max(g.w - g.y, 1e-3));
  float cov = wt.x * mix(1.0, 0.5, hn * hn);
  base = remap(base, 1.0 - cov, 1.0, 0.0, 1.0) * cov;
  return saturate(base);
}
float erodeOctave(float b, vec3 p, float scale, float h, float amt, float fp){
  float lod = clamp(fp + log2(uDetailRes / scale), 0.0, 4.0);
  float n = dot(textureLod(uDetailTex, p / scale, lod).rgb, vec3(0.5, 0.33, 0.17));
  float m = mix(n, 1.0 - n, saturate(h * 8.0));
  return saturate(remap(b, m * 0.45 * amt, 1.0, 0.0, 1.0));
}
float cloudDetail(vec3 W, float h, float base, float fp){
  vec3 p = W - uWindOff * 1.4;
  vec3 curl = textureLod(uCurlTex, p.xz / CURL_SCALE, 0.0).rgb;
  p += curl * (0.16 * (1.0 - 0.7 * saturate(h)));
  float b = erodeOctave(base, p + vec3(17.3, 5.1, -9.7), 1.85, h, 0.14, fp);
  if (b <= 0.003) return 0.0;
  return erodeOctave(b, p, 0.45, h, 0.72, fp);
}
float cloudPhase(float c, float k){
  return mix(phaseHG(c, -0.25 * k), phaseHG(c, 0.82 * k), 0.72);
}

float lightOD(vec3 W, vec2 wt, vec3 lightDir, float sigma){
  float od = 0.0, ds = 0.10;
  vec3 p = W;
  for (int i = 0; i < 6; i++){
    if (i >= uLightSteps) break;
    p += lightDir * ds;
    float hf = cloudHeightFrac(p);
    if (hf > 1.0 || hf < 0.0) break;
    float b = cloudBase(p, hf, wt, 1.5);
    if (b > 0.0) od += b * 0.82 * ds;
    ds *= 1.85;
  }
  return od * sigma;
}

void marchClouds(vec3 W0, vec3 rd, float jit, out vec3 col, out float T, out float dc){
  col = vec3(0.0); T = 1.0; dc = 1e9;
  if (rd.y < -0.02) return;
  vec3 P0 = W0 + vec3(0.0, Rg, 0.0);
  float rb = Rg + uCloudBottom, rt = Rg + uCloudTop;
  vec2 ib = raySphere2(P0, rd, rb), it = raySphere2(P0, rd, rt);
  float t0 = ib.y, t1 = min(it.y, 130.0);
  if (t1 <= t0 || t0 < 0.0) return;

  float seg = t1 - t0;
  float steps = mix(float(uCloudSteps) * 0.45, float(uCloudSteps), saturate(seg / 14.0));
  float dt = seg / steps;
  float t = t0 + dt * jit;

  bool isDay = uSun.y > -0.06;
  vec3 L = isDay ? uSun : uMoon;
  float cosT = dot(rd, L);
  float ph0 = cloudPhase(cosT, 1.0), ph1 = cloudPhase(cosT, 0.5), ph2 = cloudPhase(cosT, 0.25);

  vec3 ambTop = texelFetch(uIrr, ivec2(1, 0), 0).rgb * uAmbient;
  vec3 ambBot = texelFetch(uIrr, ivec2(0, 0), 0).rgb * uAmbient * 0.55;
  float sigma = 42.0 * uCloudDensity;
  float powderW = 0.6 * saturate(0.5 - 0.5 * cosT) + 0.2;
  float pixAng = 2.0 * uTanHalf / 720.0;
  float lodBiasS = log2(pixAng * uShapeRes / 2.2);
  float lpix = log2(pixAng);
  float wsum = 0.0, dsum = 0.0;

  for (int i = 0; i < 128; i++){
    if (t >= t1 || T < 0.015) break;
    vec3 W = W0 + rd * t;
    float hf = cloudHeightFrac(W);
    float lt = log2(max(t, 1e-3));
    float lodS = clamp(lt + lodBiasS - 0.6, 0.0, 4.0);
    float fp = lt + lpix - 0.6;
    vec2 wt = cloudWeather(W);
    float base = cloudBase(W, hf, wt, lodS);
    if (base > 0.0){
      float dens = cloudDetail(W, hf, base, fp);
      float dens0 = dens;
      dens = saturate((dens - 0.03) / 0.14);
      dens *= 1.0 - smoothstep(80.0, 130.0, t);
      if (dens > 0.002){
        float sE = dens * sigma;
        float od = lightOD(W, wt, L, sigma);
        vec3 directL = isDay
          ? uSunIllum * 1.65 * transmittanceToSun(W + vec3(0.0, Rg, 0.0), uSun)
          : uMoonCol * 2.4;
        float beer = ph0 * exp(-od) + 0.5 * ph1 * exp(-od * 0.5) + 0.25 * ph2 * exp(-od * 0.25);
        float powder = mix(1.0, 1.0 - exp(-sE * 0.15), powderW);
        float depthP = 0.05 + pow(saturate(dens0 * 1.5), clamp(remap(hf, 0.3, 0.85, 0.5, 2.0), 0.5, 2.0));
        float vertP = pow(clamp(remap(hf, 0.07, 0.14, 0.1, 1.0), 0.1, 1.0), 0.8);
        float inScat = mix(1.0, saturate(depthP * vertP * 1.6), 0.78);
        vec3 amb = mix(ambBot, ambTop, saturate(hf)) * mix(1.0, inScat, 0.6);
        vec3 S = directL * beer * powder * inScat + amb + vec3(0.55, 0.65, 0.95) * uFlash * 0.6;
        S *= (1.0 - uRain * 0.42);
        float a = 1.0 - exp(-sE * dt);
        col += T * S * a;
        dsum += T * a * t; wsum += T * a;
        T *= 1.0 - a;
      }
      t += dt;
    } else {
      t += dt * 2.0;
    }
  }
  if (wsum > 0.0) dc = dsum / wsum;
  if (T < 0.015){ col /= max(1.0 - T, 1e-4); T = 0.0; }
}

void marchAtmosphere(vec3 W0, vec3 rd, float D, float split, float jit,
                     out vec3 Lf, out vec3 Tf, out vec3 Lb, out vec3 Tb){
  Lf = vec3(0.0); Tf = vec3(1.0); Lb = vec3(0.0); Tb = vec3(1.0);
  float cosT = dot(rd, uSun);
  float pR = phaseR(cosT), pM = phaseM(cosT, 0.8);
  float invN = 1.0 / float(uAtmoSteps);
  float tPrev = 0.0;
  for (int i = 0; i < 32; i++){
    if (i >= uAtmoSteps) break;
    float s1 = float(i + 1) * invN;
    float t1 = D * s1 * s1;
    float dt = t1 - tPrev;
    float t = tPrev + dt * jit;
    tPrev = t1;
    vec3 W = W0 + rd * t;
    vec3 P = W + vec3(0.0, Rg, 0.0);
    float r = length(P), h = r - Rg;
    vec3 rs; float mS; vec3 ext; medium(h, rs, mS, ext);
    vec3 sunT = transmittanceToSun(P, uSun);
    vec3 S = uSunIllum * ((rs * pR + mS * pM) * sunT + (rs + mS) * getMS(h, dot(P, uSun) / r));
    vec3 sT = exp(-ext * dt);
    vec3 Si = (S - S * sT) / max(ext, vec3(1e-8));
    if (t < split){ Lf += Tf * Si; Tf *= sT; }
    else          { Lb += Tb * Si; Tb *= sT; }
  }
}

vec3 starLayer(vec3 d, float sc, float rad, float jit, float thr, float bMul, float twSpd){
  vec3 p = d * sc, id = floor(p), f = fract(p) - 0.5, h = h33(id);
  if (h.x < thr) return vec3(0.0);
  float ds = length(f - (h - 0.5) * jit), pt = 1.0 - smoothstep(rad * 0.12, rad, ds);
  float br = pow(fract(h.y * 19.37), 2.1), tw = 0.72 + 0.28 * sin(uTime * (twSpd + h.z * 3.2) + h.y * 63.0);
  vec3 tint = mix(vec3(0.68, 0.82, 1.0), vec3(1.0, 0.92, 0.78), smoothstep(0.2, 0.85, h.z));
  tint = mix(tint, vec3(1.0, 0.76, 0.52), step(0.88, h.z));
  return tint * pt * br * tw * bMul;
}

vec3 milkyWay(vec3 d, out float dustOcc, out float galB){
  dustOcc = 0.0; galB = 1.5;
  float night = 1.0 - smoothstep(-0.14, 0.02, uSun.y);
  if (night <= 0.01 || d.y <= 0.0 || uRain >= 0.98) return vec3(0.0);
  vec3 gc = normalize(vec3(0.42, 0.32, 0.85)), ms = normalize(vec3(0.809, 0.293, -0.510));
  galB = asin(clamp(dot(d, ms), -1.0, 1.0));
  float b2 = galB * galB, core = pow(max(dot(d, gc), 0.0), 3.4);
  float bandW = exp(-b2 * 8.5), bandM = exp(-b2 * 32.0), bandC = exp(-b2 * 102.0);
  float bulge = exp(-b2 * 21.0) * pow(max(dot(d, gc), 0.0), 4.4);
  vec3 wp = vec3(n3(d * 3.6 + 1.7), n3(d * 3.6 - 4.3), n3(d * 3.6 + 7.1)) - 0.5;
  float c1 = fbm3(d * 4.8 + wp * 1.45), c2 = n3(d * 9.0 + wp);
  float cl = smoothstep(0.24, 0.80, c1 * 0.62 + c2 * 0.38);
  float rc = abs(galB) + (c1 - 0.5) * 0.13 + (c2 - 0.5) * 0.075, rM = exp(-rc * rc * 142.0);
  float d1 = smoothstep(0.36, 0.75, fbm3(d * 8.8 + wp * 1.85 + vec3(2.4, -1.3, 5.7)));
  dustOcc = clamp(rM * d1 * 1.22 * (0.44 + 0.56 * clamp(dot(d, gc) * 0.5 + 0.5, 0.0, 1.0)), 0.0, 0.91);
  vec3 outerC = vec3(0.055, 0.13, 0.38);
  vec3 midC = mix(vec3(0.26, 0.19, 0.44), vec3(0.78, 0.52, 0.28), core * 0.85 + bulge * 0.55);
  vec3 coreC = mix(vec3(0.74, 0.72, 0.88), vec3(0.98, 0.86, 0.68), clamp(core * 0.85 + 0.22, 0.0, 1.0));
  vec3 col = outerC * bandW * (0.45 + 0.55 * c1) * 0.48 + midC * bandM * cl * (0.36 + 0.54 * core) + coreC * (bandC * 0.46 + bulge * 0.68) * pow(cl, 1.2);
  col = mix(col, vec3(0.032, 0.020, 0.014) * (0.45 + 0.55 * core), dustOcc);
  float moonCut = 1.0 - exp(-(1.0 - clamp(dot(d, uMoon), -1.0, 1.0)) * 52.0) * 0.52 * smoothstep(-0.04, 0.08, uMoon.y);
  return col * 0.45 * smoothstep(0.005, 0.14, d.y) * moonCut * night * (1.0 - uRain);
}

void main(){
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uFwd + uRight * (ndc.x * uAspect * uTanHalf) + uUp * (ndc.y * uTanHalf));
  vec3 W0 = vec3(uCamPos.x * 0.001, max(uCamPos.y * 0.001, 0.02), uCamPos.z * 0.001);
  vec3 P0 = W0 + vec3(0.0, Rg, 0.0);

  float jit = ign(gl_FragCoord.xy);
  float jit2 = fract(jit + 0.61803398875);

  vec3 ccol; float cT, cD;
  marchClouds(W0, rd, jit, ccol, cT, cD);

  float tPlanet = raySphere(P0, rd, Rg);
  float D = tPlanet > 0.0 ? tPlanet : max(raySphere(P0, rd, Rt), 0.0);
  vec3 Lf, Tf, Lb, Tb;
  marchAtmosphere(W0, rd, D, cD, jit2, Lf, Tf, Lb, Tb);

  // Night sky base + Milky Way + 3-layer twinkling stars + Moon
  float night = 1.0 - smoothstep(-0.12, 0.04, uSun.y);
  vec3 bg = vec3(0.0);
  if (night > 0.005 && rd.y > -0.02){
    float dy = max(rd.y, 0.0);
    vec3 nSky = mix(vec3(0.012, 0.030, 0.068), vec3(0.003, 0.008, 0.024), pow(dy, 0.55));
    float md = max(dot(rd, uMoon), 0.0);
    nSky += uMoonCol * (pow(md, 14.0) * 0.22 + pow(md, 80.0) * 0.40);
    bg += nSky * night;

    if (rd.y > 0.0 && cT > 0.02){
      float dustOcc = 0.0, galB = 1.5;
      bg += milkyWay(rd, dustOcc, galB);
      float galD = exp(-galB * galB * 18.0);
      float vis = night * (1.0 - uRain) * smoothstep(0.008, 0.16, rd.y) * (1.0 - dustOcc * 0.68);
      bg += starLayer(rd, 240.0, 0.26, 0.22, mix(0.955, 0.75, galD), 1.25, 2.2) * vis;
      bg += starLayer(rd, 125.0, 0.20, 0.26, mix(0.978, 0.89, galD), 2.15, 2.8) * vis;
      bg += starLayer(rd, 55.0,  0.14, 0.32, mix(0.991, 0.965, galD), 3.20, 3.4) * vis;
    }

    // Moon disk
    float mDot = dot(rd, uMoon);
    if (mDot > 0.985 && uMoon.y > -0.04 && rd.y > -0.004){
      vec3 mRef = abs(uMoon.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 mR = normalize(cross(mRef, uMoon)), mU = cross(uMoon, mR);
      vec2 mp = vec2(dot(rd, mR), dot(rd, mU)) / 0.022;
      float mr = length(mp), mE = (1.0 - smoothstep(0.93, 1.04, mr)) * smoothstep(-0.004, 0.003, rd.y);
      if (mE > 0.001){
        float mz = sqrt(max(1.0 - min(mr * mr, 1.0), 0.0));
        vec3 mn = normalize(mR * mp.x + mU * mp.y - uMoon * mz);
        vec3 ml = normalize(mix(uSun, normalize(-rd + vec3(0.32, 0.18, 0.14)), 0.45));
        float nl = max(dot(mn, ml), 0.0), nv = max(dot(mn, -rd), 0.05);
        float lom = nl / max(nl + nv, 0.08);
        vec2 mUv = mp * 2.4 + vec2(1.7, -0.8);
        vec3 alb = mix(vec3(0.78, 0.82, 0.80), vec3(0.34, 0.38, 0.44), smoothstep(0.42, 0.68, fbm2(mUv)));
        vec3 mCol = alb * (vec3(1.2, 1.25, 1.35) * lom * 2.6 + vec3(0.05, 0.09, 0.16));
        bg = mix(bg, mCol, mE * night * smoothstep(-0.04, 0.02, uMoon.y) * (1.0 - 0.85 * uRain));
      }
    }
  }

  // Sun disk with limb darkening (Day & Sunset)
  vec3 sunAdd = vec3(0.0);
  if (tPlanet < 0.0 && uSun.y > -0.05){
    float c = dot(rd, uSun);
    float ang = acos(clamp(c, -1.0, 1.0));
    float SUN_R = 0.0145;
    if (ang < SUN_R * 1.35){
      float x = saturate(ang / SUN_R);
      float limb = 1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - x * x)));
      float edge = 1.0 - smoothstep(0.90, 1.10, ang / SUN_R);
      sunAdd = uSunIllum * transmittanceToSun(P0, uSun) * 65.0 * limb * edge * (1.0 - 0.88 * uRain);
    }
  }

  float tfM = dot(Tf, vec3(1.0 / 3.0));
  float tbM = dot(Tb, vec3(1.0 / 3.0));
  vec3 col = Lf + tfM * (ccol + cT * (Lb + tbM * bg));
  col += sunAdd * cT;

  // Storm overcast & lightning flash
  vec3 grey = vec3(0.12, 0.15, 0.20) * (0.06 + 0.94 * smoothstep(-0.1, 0.32, uSun.y));
  col = mix(col, grey, uRain * 0.65) + vec3(0.62, 0.72, 0.98) * uFlash;

  fragColor = vec4(clamp(col, vec3(0.0), vec3(20000.0)), 1.0);
}`;

const RAIN_VS = `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;
uniform mat4 uVP;uniform vec3 uCamPos,uOff;uniform vec2 uWindDir;uniform float uWind;
void main(){
  float end=float(gl_VertexID&1);vec3 box=vec3(40.,20.,40.);
  vec3 rel=(fract((aPos-uOff)/box+0.5)-0.5)*box;
  vec3 wp=uCamPos+rel;wp.y+=end*0.38;wp.xz-=end*uWindDir*uWind*0.015;gl_Position=uVP*vec4(wp,1.);}`;

const RAIN_FS = `#version 300 es
precision highp float;
uniform float uRain;out vec4 fragColor;
void main(){fragColor=vec4(0.68,0.76,0.86,0.34*uRain);}`;

const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uColorTex;
uniform vec2 uSunScreen;
uniform vec3 uSunCol;
uniform float uExposure,uGodRayStrength,uFlash;

vec3 aces(vec3 x){
  return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);
}

void main(){
  vec3 col=texture(uColorTex,vUv).rgb;

  if(uGodRayStrength>0.005){
    vec2 delta=(vUv-uSunScreen)*(1./20.)*0.85;
    vec2 uv=vUv;
    float decay=1.0;
    vec3 shafts=vec3(0.);
    for(int i=0;i<20;i++){
      uv-=delta;
      vec3 s=texture(uColorTex,clamp(uv,vec2(0.001),vec2(0.999))).rgb;
      float lum=dot(s,vec3(0.2126,0.7152,0.0722));
      shafts+=s*smoothstep(1.2,4.5,lum)*decay;
      decay*=0.94;
    }
    col+=shafts*(uGodRayStrength*0.032)*uSunCol;
  }

  col+=vec3(0.18,0.22,0.34)*uFlash;
  col=aces(col*uExposure);
  vec2 q=vUv*2.-1.;
  col*=1.-dot(q,q)*0.09;
  fragColor=vec4(pow(max(col,vec3(0.)),vec3(1./2.2)),1.);
}`;

const refractDeg = (deg: number) =>
  deg < -1.8 ? 0 : 1.02 / Math.tan(((deg + 10.3 / (deg + 5.11)) * Math.PI) / 180) / 60;

function celestialDir(out: Vec3, ha: number, dec: number, lat = (22 * Math.PI) / 180): number {
  const x = -Math.cos(dec) * Math.sin(ha);
  const z = -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha));
  const y0 = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const deg = (Math.asin(clamp(y0, -1, 1)) * 180) / Math.PI;
  const alt = ((deg + refractDeg(deg)) * Math.PI) / 180;
  const hl = Math.hypot(x, z) || 1;
  const ca = Math.cos(alt);
  out[0] = (x / hl) * ca;
  out[1] = Math.sin(alt);
  out[2] = (z / hl) * ca;
  return deg;
}

// ============================================================================
// WEBGL2 HARDWARE SHADOW MAP RENDERER
// ============================================================================

export class ShadowMapRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly size: number;
  readonly tex: WebGLTexture;
  readonly fbo: WebGLFramebuffer;
  lightVP: Float32Array = new Float32Array(16);

  constructor(gl: WebGL2RenderingContext, size = 2048) {
    this.gl = gl;
    this.size = size;
    this.tex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;

    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  begin(lightDir: Vec3, center: Vec3, halfExtent = 60, depth = 160): Float32Array {
    const gl = this.gl;
    this.lightVP = buildLightVP(lightDir, center, halfExtent, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.size, this.size);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    return this.lightVP;
  }

  end(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
  }

  bind(u: Record<string, WebGLUniformLocation | null>, unit = 8): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.activeTexture(gl.TEXTURE0);
    if (u.uShadowMap) gl.uniform1i(u.uShadowMap, unit);
    if (u.uLVP) gl.uniformMatrix4fv(u.uLVP, false, this.lightVP);
    if (u.uShadowMapSize) gl.uniform1f(u.uShadowMapSize, this.size);
  }

  dispose(): void {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

// ============================================================================
// SKY SYSTEM (VOLUMETRIC CLOUDSCAPE + DAY / SUNSET / MIDNIGHT + PC / MOBILE)
// ============================================================================

export class SkySystem {
  readonly gl: WebGL2RenderingContext;
  readonly state: SkyState;
  readonly fsqVAO: WebGLVertexArrayObject;
  readonly isMobile: boolean;

  private pSky: GLProgram | null = null;
  private skyPending: Pending | null;
  private readonly pRain: GLProgram;
  private readonly pTrans: GLProgram;
  private readonly pMS: GLProgram;
  private readonly pIrr: GLProgram;

  private readonly rainVAO: WebGLVertexArrayObject;
  private readonly rainVB: WebGLBuffer;
  private readonly rainCount: number;
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null;
  private readonly unit: number;
  private readonly useFloat: boolean;

  // Shared noise for SKY_COMMON_GLSL (sea/sand/rock)
  private readonly noise2: WebGLTexture;
  private readonly noise3: WebGLTexture;

  // Cloudscape volumetric textures & atmosphere LUTs
  private readonly shapeTex: WebGLTexture;
  private readonly detailTex: WebGLTexture;
  private readonly weatherTex: WebGLTexture;
  private readonly curlTex: WebGLTexture;
  private readonly transTex: WebGLTexture;
  private readonly transFB: WebGLFramebuffer;
  private readonly msTex: WebGLTexture;
  private readonly msFB: WebGLFramebuffer;
  private readonly irrTex: WebGLTexture;
  private readonly irrFB: WebGLFramebuffer;

  private readonly shapeRes: number;
  private readonly detailRes: number;
  private lastHazeKey = -1;
  private lastSunKey = "";

  private readonly drift2: Vec2 = [0, 0];
  private readonly drift3: Vec2 = [0, 0];
  private readonly windOff: Vec3 = [0, 0, 0];
  private readonly rainOff: Vec3 = [0, 0, 0];

  constructor(gl: WebGL2RenderingContext, options: SkyOptions = {}) {
    this.gl = gl;
    const mob = options.isMobile ?? isMobileDevice();
    const wind = options.wind ?? 6.5;
    this.isMobile = mob;
    this.useFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
    this.unit = options.noiseUnit ?? 12;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");

    this.shapeRes = mob ? 64 : 128;
    this.detailRes = mob ? 32 : 64;

    this.state = {
      hour: options.hour ?? 13.5,
      preset: options.preset ?? "day",
      wind,
      windAngle: options.windAngle ?? 0.55,
      storm: options.storm ?? false,
      paused: false,
      raytrace: options.raytrace ?? false,
      time: 0,
      rain: 0,
      flash: 0,
      turb: 0.017 + 0.0022 * Math.exp(wind * 0.115),
      haze: 0.72,
      coverage: 0.50,
      sunFlat: 1,
      sun: [0, 0.5, 0.8],
      moon: [0, -0.5, -0.8],
    };

    this.fsqVAO = gl.createVertexArray()!;
    this.noise2 = this.makeNoise(gl.TEXTURE_2D, 256, this.unit);
    this.noise3 = this.makeNoise(gl.TEXTURE_3D, 64, this.unit + 1);

    // Compile LUT + volumetric sky programs
    this.pTrans = makeProgram(gl, FSQ_VS, FS_TRANS_LUT);
    this.pMS = makeProgram(gl, FSQ_VS, FS_MS_LUT);
    this.pIrr = makeProgram(gl, FSQ_VS, FS_IRR_LUT);
    this.skyPending = startProgram(gl, FSQ_VS, VOL_SKY_FS);
    this.pRain = makeProgram(gl, RAIN_VS, RAIN_FS);

    // Allocate atmosphere LUTs
    this.transTex = this.makeTex2D(256, 64, true, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.transFB = this.makeFBO(this.transTex);
    this.msTex = this.makeTex2D(32, 32, true, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.msFB = this.makeFBO(this.msTex);
    this.irrTex = this.makeTex2D(2, 1, true, gl.NEAREST, gl.CLAMP_TO_EDGE);
    this.irrFB = this.makeFBO(this.irrTex);

    // Bake Cloudscape 3D & 2D procedural cloud noise on GPU
    this.shapeTex = this.makeTex3D(this.shapeRes);
    this.detailTex = this.makeTex3D(this.detailRes);
    const weatherSize = mob ? 256 : 512;
    this.weatherTex = this.makeTex2D(weatherSize, weatherSize, false, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
    this.curlTex = this.makeTex2D(128, 128, true, gl.LINEAR, gl.REPEAT);
    this.bakeCloudTextures(weatherSize);

    // Rain particle buffer
    const n = mob ? 1800 : 4200;
    const data = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 40 - 20;
      const y = Math.random() * 20;
      const z = Math.random() * 40 - 20;
      data.set([x, y, z, x, y, z], i * 6);
    }
    this.rainVAO = gl.createVertexArray()!;
    this.rainVB = gl.createBuffer()!;
    this.rainCount = n * 2;
    gl.bindVertexArray(this.rainVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rainVB);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    if (options.preset) this.setPreset(options.preset);
    else this.setHour(this.state.hour);
  }

  private makeTex2D(
    w: number,
    h: number,
    hdr: boolean,
    minFilter: number,
    wrap: number
  ): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const useHdr = hdr && this.useFloat;
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      useHdr ? gl.RGBA16F : gl.RGBA8,
      w,
      h,
      0,
      gl.RGBA,
      useHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, minFilter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return tex;
  }

  private makeTex3D(size: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    return tex;
  }

  private makeFBO(tex: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl;
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fb;
  }

  private bakeCloudTextures(weatherSize: number): void {
    const gl = this.gl;
    const pShape = makeProgram(gl, FSQ_VS, FS_BAKE_SHAPE);
    const pDetail = makeProgram(gl, FSQ_VS, FS_BAKE_DETAIL);
    const pWeather = makeProgram(gl, FSQ_VS, FS_BAKE_WEATHER);
    const pCurl = makeProgram(gl, FSQ_VS, FS_BAKE_CURL);

    const fb = gl.createFramebuffer()!;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO);

    // 3D Shape (Perlin-Worley)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, this.shapeRes, this.shapeRes);
    gl.useProgram(pShape.p);
    gl.uniform1f(pShape.u.uSize, this.shapeRes);
    for (let z = 0; z < this.shapeRes; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.shapeTex, 0, z);
      gl.uniform1f(pShape.u.uLayer, z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindTexture(gl.TEXTURE_3D, this.shapeTex);
    gl.generateMipmap(gl.TEXTURE_3D);

    // 3D Detail (Alligator)
    gl.viewport(0, 0, this.detailRes, this.detailRes);
    gl.useProgram(pDetail.p);
    gl.uniform1f(pDetail.u.uSize, this.detailRes);
    for (let z = 0; z < this.detailRes; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.detailTex, 0, z);
      gl.uniform1f(pDetail.u.uLayer, z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindTexture(gl.TEXTURE_3D, this.detailTex);
    gl.generateMipmap(gl.TEXTURE_3D);

    // 2D Weather
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.weatherTex, 0);
    gl.viewport(0, 0, weatherSize, weatherSize);
    gl.useProgram(pWeather.p);
    gl.uniform1f(pWeather.u.uSize, weatherSize);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, this.weatherTex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // 2D Curl
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.curlTex, 0);
    gl.viewport(0, 0, 128, 128);
    gl.useProgram(pCurl.p);
    gl.uniform1f(pCurl.u.uSize, 128);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteProgram(pShape.p);
    gl.deleteProgram(pDetail.p);
    gl.deleteProgram(pWeather.p);
    gl.deleteProgram(pCurl.p);
  }

  private updateAtmosphereLUTs(): void {
    const gl = this.gl;
    const haze = Number(this.state.haze.toFixed(2));
    const sunKey = this.state.sun.map((v) => v.toFixed(3)).join(",") + "|" + haze;

    if (haze !== this.lastHazeKey) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.fsqVAO);

      // Transmittance LUT
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.transFB);
      gl.viewport(0, 0, 256, 64);
      gl.useProgram(this.pTrans.p);
      gl.uniform1f(this.pTrans.u.uHaze, haze);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Multi-scatter LUT
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFB);
      gl.viewport(0, 0, 32, 32);
      gl.useProgram(this.pMS.p);
      gl.uniform1f(this.pMS.u.uHaze, haze);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.transTex);
      gl.uniform1i(this.pMS.u.uTransLUT, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      this.lastHazeKey = haze;
    }

    if (sunKey !== this.lastSunKey) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.fsqVAO);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.irrFB);
      gl.viewport(0, 0, 2, 1);
      gl.useProgram(this.pIrr.p);
      gl.uniform1f(this.pIrr.u.uHaze, haze);
      gl.uniform3fv(this.pIrr.u.uSunDir, this.state.sun);
      gl.uniform3f(this.pIrr.u.uSunIllum, 10.0, 9.8, 9.4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.transTex);
      gl.uniform1i(this.pIrr.u.uTransLUT, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.msTex);
      gl.uniform1i(this.pIrr.u.uMSLUT, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.lastSunKey = sunKey;
    }
  }

  private makeNoise(target: number, size: number, unit: number): WebGLTexture {
    const gl = this.gl;
    const is3D = target === gl.TEXTURE_3D;
    const data = new Uint8Array(size ** (is3D ? 3 : 2));
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 256) | 0;
    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (is3D) gl.texImage3D(target, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(target, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, ...(is3D ? [gl.TEXTURE_WRAP_R] : [])]) {
      gl.texParameteri(target, k, gl.REPEAT);
    }
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    return tex;
  }

  private poll(pending: Pending): GLProgram | null {
    const gl = this.gl;
    if (this.parallel && !gl.getProgramParameter(pending.p, this.parallel.COMPLETION_STATUS_KHR)) {
      return null;
    }
    return finishProgram(gl, pending);
  }

  private readyProgram(): GLProgram | null {
    if (this.skyPending) {
      const p = this.poll(this.skyPending);
      if (p) {
        this.pSky = p;
        this.skyPending = null;
      }
    }
    return this.pSky;
  }

  get isReady(): boolean {
    return this.readyProgram() !== null;
  }

  getRecommendedPixelRatio(): number {
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    return Math.min(dpr, this.isMobile ? 1.25 : 1.5);
  }

  /** Optimizes sun angle, haze, and cloud coverage for Day, Sunset, or Midnight. */
  setPreset(preset: SkyPreset): void {
    this.state.preset = preset;
    if (preset === "day") {
      this.state.haze = 0.65;
      this.state.coverage = 0.48;
      this.setHour(13.5);
    } else if (preset === "sunset") {
      this.state.haze = 1.35;
      this.state.coverage = 0.54;
      this.setHour(17.85);
    } else {
      this.state.haze = 0.50;
      this.state.coverage = 0.42;
      this.setHour(0.0);
    }
  }

  setHour(hour: number): void {
    const h = ((hour % 24) + 24) % 24;
    this.state.hour = h;
    const ha = ((h - 12) * Math.PI) / 12;
    const sunDeg = celestialDir(this.state.sun, ha, 0.06);
    celestialDir(this.state.moon, ha + Math.PI, -0.78);
    const dR = (refractDeg(sunDeg + 0.25) - refractDeg(sunDeg - 0.25)) / 0.5;
    this.state.sunFlat = sunDeg > -1.2 && sunDeg < 15 ? clamp(1 + dR, 0.74, 1) : 1;

    // Auto-tune haze & preset classification smoothly for Day / Sunset / Midnight
    const sy = this.state.sun[1];
    if (sy > 0.22) {
      this.state.preset = "day";
      this.state.haze = 0.65;
    } else if (sy > -0.08) {
      this.state.preset = "sunset";
      this.state.haze = 1.25;
    } else {
      this.state.preset = "midnight";
      this.state.haze = 0.50;
    }
  }

  setWind(wind: number, windAngle?: number): void {
    this.state.wind = wind;
    if (windAngle !== undefined) this.state.windAngle = windAngle;
    this.state.turb = 0.017 + 0.0022 * Math.exp(wind * 0.115);
  }

  setStorm(enabled: boolean): void {
    this.state.storm = enabled;
  }

  getAlignedYaw(): number {
    const l = this.state.sun[1] > -0.05 ? this.state.sun : this.state.moon;
    return Math.atan2(-l[0], -l[2]);
  }

  private mornEve(): Vec2 {
    const s = this.state;
    return [
      Math.exp(-(((s.hour - 7.2) / 2.1) ** 2)),
      Math.exp(-(((s.hour - 17.65) / 1.55) ** 2)),
    ];
  }

  getExposure(): number {
    const [morn, eve] = this.mornEve();
    return lerp(1.85, 0.80, smoothstep(-0.1, 0.24, this.state.sun[1])) + morn * 0.10 + eve * 0.16;
  }

  getLighting(shadowCenter: Vec3 = [0, 0, 0], shadowExtent = 60): SkyLighting {
    const s = this.state;
    const [morn, eve] = this.mornEve();
    const sy = s.sun[1];
    const m = morn * smoothstep(-0.08, 0.34, sy);
    const e = eve * smoothstep(-0.14, 0.32, sy);
    const cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364));
    const bm = s.turb * (1 + 0.35 * m + 0.65 * e);
    const k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm];
    const warmM = [1.16, 1.02, 0.88];
    const warmE = [1.52, 1.28, 0.88];
    const sunC: Vec3 = [
      Math.exp(-ext[0] * am) * lerp(lerp(1, warmM[0], m * 0.55), warmE[0], e * 0.82) * k,
      Math.exp(-ext[1] * am) * lerp(lerp(1, warmM[1], m * 0.55), warmE[1], e * 0.82) * k,
      Math.exp(-ext[2] * am) * lerp(lerp(1, warmM[2], m * 0.55), warmE[2], e * 0.82) * k,
    ];
    const mk =
      0.34 *
      smoothstep(-0.04, 0.14, s.moon[1]) *
      (1 - smoothstep(-0.12, 0.04, sy)) *
      (1 - 0.78 * s.rain);
    const moonC: Vec3 = [0.58 * mk, 0.74 * mk, mk];

    const isDay = sy > -0.03;
    const dayF = smoothstep(-0.10, 0.28, sy);
    const mainDir: Vec3 = isDay ? [...s.sun] : [...s.moon];
    const mainColor: Vec3 = isDay ? sunC : moonC;

    return {
      isDay,
      mainDir,
      mainColor,
      mainIntensity: isDay ? lerp(0.8, 3.1, dayF) : 1.4,
      skyAmbient: [
        lerp(0.05, 0.32, dayF) * (1 - 0.35 * s.rain),
        lerp(0.08, 0.48, dayF) * (1 - 0.30 * s.rain),
        lerp(0.16, 0.74, dayF) * (1 - 0.25 * s.rain),
      ],
      groundAmbient: [
        lerp(0.02, 0.10, dayF),
        lerp(0.03, 0.12, dayF),
        lerp(0.02, 0.07, dayF),
      ],
      flashColor: [0.68, 0.78, 1.0],
      flashIntensity: s.flash,
      lightVP: buildLightVP(mainDir, shadowCenter, shadowExtent, 160),
    };
  }

  update(dt: number, onLightning?: (distM: number) => void): void {
    const s = this.state;
    const d = Math.min(dt, 0.05);
    if (!s.paused) {
      s.time += d;
      const wx = Math.cos(s.windAngle);
      const wz = Math.sin(s.windAngle);
      const v2 = (0.007 + 0.0011 * s.wind) * d;
      const v3 = (18 + 3.2 * s.wind) * d;
      this.drift2[0] += wx * v2;
      this.drift2[1] += wz * v2;
      this.drift3[0] += wx * v3;
      this.drift3[1] += wz * v3;
      const volSpd = s.wind * 0.012 * d;
      this.windOff[0] += wx * volSpd;
      this.windOff[2] += wz * volSpd;

      const o = this.rainOff;
      o[0] = (o[0] - wx * s.wind * 0.45 * d) % 40;
      o[1] = (o[1] + 16 * d) % 20;
      o[2] = (o[2] - wz * s.wind * 0.45 * d) % 40;
    }
    s.rain += ((s.storm ? 1 : 0) - s.rain) * Math.min(d * 0.65, 1);
    if (!s.storm && s.rain < 0.004) s.rain = 0;
    s.flash *= Math.exp(-9 * d);
    if (s.storm && !s.paused && Math.random() < d * 0.14) {
      s.flash = 0.95;
      onLightning?.(500 + Math.random() * 1800);
    }
  }

  applyAtmosphereUniforms(u: Record<string, WebGLUniformLocation | null>, camPos: Vec3): void {
    const gl = this.gl;
    const s = this.state;
    const [morn, eve] = this.mornEve();
    const sy = s.sun[1];
    const m = morn * smoothstep(-0.08, 0.34, sy);
    const e = eve * smoothstep(-0.14, 0.32, sy);

    const cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364));
    const bm = s.turb * (1 + 0.35 * m + 0.65 * e);
    const k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm];
    const warmM = [1.16, 1.02, 0.88];
    const warmE = [1.52, 1.28, 0.88];
    const sunC = ext.map(
      (x, i) => Math.exp(-x * am) * lerp(lerp(1, warmM[i], m * 0.55), warmE[i], e * 0.82) * k
    );
    const mk =
      0.34 *
      smoothstep(-0.04, 0.14, s.moon[1]) *
      (1 - smoothstep(-0.12, 0.04, sy)) *
      (1 - 0.78 * s.rain);

    gl.uniform3f(u.uSunCol, sunC[0], sunC[1], sunC[2]);
    gl.uniform3f(u.uMoonCol, 0.58 * mk, 0.74 * mk, mk);
    gl.uniform1f(u.uMorn, m);
    gl.uniform1f(u.uEve, e);
    gl.uniform3fv(u.uSun, s.sun);
    gl.uniform3fv(u.uMoon, s.moon);
    gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform1f(u.uTime, s.time);
    gl.uniform1f(u.uHour, s.hour);
    gl.uniform1f(u.uRain, s.rain);
    gl.uniform1f(u.uFlash, s.flash);
    gl.uniform1f(u.uTurb, s.turb);
    gl.uniform1f(u.uWind, s.wind);
    gl.uniform1f(u.uSunFlat, s.sunFlat);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle));
    gl.uniform2fv(u.uDrift2, this.drift2);
    gl.uniform2fv(u.uDrift3, this.drift3);

    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.bindTexture(gl.TEXTURE_2D, this.noise2);
    gl.activeTexture(gl.TEXTURE0 + this.unit + 1);
    gl.bindTexture(gl.TEXTURE_3D, this.noise3);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uNoise2, this.unit);
    gl.uniform1i(u.uNoise3, this.unit + 1);
  }

  renderSky(cam: CameraBasis): void {
    const gl = this.gl;
    const prog = this.readyProgram();
    if (!prog) {
      gl.clearBufferfv(gl.COLOR, 0, [0.35, 0.52, 0.75, 1]);
      return;
    }

    // Preserve current framebuffer & viewport while updating LUTs if needed
    const prevFB = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const prevVP = gl.getParameter(gl.VIEWPORT) as Int32Array;
    this.updateAtmosphereLUTs();
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFB);
    gl.viewport(prevVP[0], prevVP[1], prevVP[2], prevVP[3]);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO);
    gl.useProgram(prog.p);

    const u = prog.u;
    const s = this.state;
    const mk =
      0.34 *
      smoothstep(-0.04, 0.14, s.moon[1]) *
      (1 - smoothstep(-0.12, 0.04, s.sun[1])) *
      (1 - 0.78 * s.rain);

    gl.uniform3fv(u.uFwd, cam.fwd);
    gl.uniform3fv(u.uRight, cam.right);
    gl.uniform3fv(u.uUp, cam.up);
    gl.uniform3fv(u.uCamPos, cam.pos);
    gl.uniform1f(u.uTanHalf, cam.tanHalf);
    gl.uniform1f(u.uAspect, cam.aspect);

    gl.uniform3fv(u.uSun, s.sun);
    gl.uniform3fv(u.uMoon, s.moon);
    gl.uniform3f(u.uSunIllum, 10.0, 9.8, 9.4);
    gl.uniform3f(u.uMoonCol, 0.58 * mk, 0.74 * mk, mk);
    gl.uniform1f(u.uHaze, s.haze);
    gl.uniform1f(u.uTime, s.time);
    gl.uniform1f(u.uRain, s.rain);
    gl.uniform1f(u.uFlash, s.flash);
    gl.uniform1f(u.uSunFlat, s.sunFlat);

    gl.uniform1f(u.uCloudBottom, 1.5);
    gl.uniform1f(u.uCloudTop, 4.4);
    gl.uniform1f(u.uCoverage, s.coverage);
    gl.uniform1f(u.uCloudDensity, 0.19);
    gl.uniform1f(u.uAmbient, s.preset === "midnight" ? 1.2 : 1.85);
    gl.uniform3fv(u.uWindOff, this.windOff);
    gl.uniform3f(u.uWindDir3, Math.cos(s.windAngle), 0, Math.sin(s.windAngle));

    gl.uniform1i(u.uCloudSteps, this.isMobile ? 28 : 64);
    gl.uniform1i(u.uLightSteps, this.isMobile ? 3 : 5);
    gl.uniform1i(u.uAtmoSteps, this.isMobile ? 12 : 24);
    gl.uniform1f(u.uShapeRes, this.shapeRes);
    gl.uniform1f(u.uDetailRes, this.detailRes);

    // Bind volumetric & LUT textures on units 0..8
    const bind2D = (unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, unit);
    };
    const bind3D = (unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_3D, tex);
      gl.uniform1i(loc, unit);
    };

    bind2D(0, this.transTex, u.uTransLUT);
    bind2D(1, this.msTex, u.uMSLUT);
    bind2D(2, this.irrTex, u.uIrr);
    bind3D(3, this.shapeTex, u.uShapeTex);
    bind3D(4, this.detailTex, u.uDetailTex);
    bind2D(5, this.weatherTex, u.uWeatherTex);
    bind2D(6, this.curlTex, u.uCurlTex);
    bind2D(7, this.noise2, u.uNoise2);
    bind3D(8, this.noise3, u.uNoise3);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    gl.depthMask(true);
  }

  renderRain(cam: CameraBasis, matVP: Float32Array): void {
    const s = this.state;
    if (s.rain <= 0.01) return;
    const gl = this.gl;
    const u = this.pRain.u;
    const o = this.rainOff;
    const c = cam.pos;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(this.pRain.p);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform3fv(u.uCamPos, c);
    gl.uniform3f(u.uOff, (o[0] + c[0]) % 40, (o[1] + c[1]) % 20, (o[2] + c[2]) % 40);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle));
    gl.uniform1f(u.uWind, s.wind);
    gl.uniform1f(u.uRain, s.rain);
    gl.bindVertexArray(this.rainVAO);
    gl.drawArrays(gl.LINES, 0, this.rainCount);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  reset(): void {
    this.state.wind = 6.5;
    this.state.windAngle = 0.55;
    this.state.storm = false;
    this.state.paused = false;
    this.state.rain = 0;
    this.state.flash = 0;
    this.setWind(6.5, 0.55);
    this.setPreset("day");
  }

  dispose(): void {
    const gl = this.gl;
    if (this.skyPending) {
      gl.deleteShader(this.skyPending.vs);
      gl.deleteShader(this.skyPending.fs);
      gl.deleteProgram(this.skyPending.p);
    }
    if (this.pSky) gl.deleteProgram(this.pSky.p);
    gl.deleteProgram(this.pRain.p);
    gl.deleteProgram(this.pTrans.p);
    gl.deleteProgram(this.pMS.p);
    gl.deleteProgram(this.pIrr.p);
    gl.deleteVertexArray(this.fsqVAO);
    gl.deleteVertexArray(this.rainVAO);
    gl.deleteBuffer(this.rainVB);
    gl.deleteTexture(this.noise2);
    gl.deleteTexture(this.noise3);
    gl.deleteTexture(this.shapeTex);
    gl.deleteTexture(this.detailTex);
    gl.deleteTexture(this.weatherTex);
    gl.deleteTexture(this.curlTex);
    gl.deleteTexture(this.transTex);
    gl.deleteTexture(this.msTex);
    gl.deleteTexture(this.irrTex);
    gl.deleteFramebuffer(this.transFB);
    gl.deleteFramebuffer(this.msFB);
    gl.deleteFramebuffer(this.irrFB);
  }
}

// ============================================================================
// WEBGL2 HDR SCENE + POST-PROCESSING RENDERER (ACES + GOD-RAYS + SHADOWS)
// ============================================================================

export class SkyRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly shadows: ShadowMapRenderer;
  private readonly pPost: GLProgram;
  private readonly fbo: WebGLFramebuffer;
  private readonly colorTex: WebGLTexture;
  private readonly depthRb: WebGLRenderbuffer;
  private readonly useFloat: boolean;
  private width = 0;
  private height = 0;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, shadowSize?: number) {
    this.gl = gl;
    this.sky = sky;
    this.shadows = new ShadowMapRenderer(gl, shadowSize ?? (sky.isMobile ? 1024 : 2048));
    this.useFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
    this.pPost = makeProgram(gl, FSQ_VS, POST_FS);

    this.fbo = gl.createFramebuffer()!;
    this.colorTex = gl.createTexture()!;
    this.depthRb = gl.createRenderbuffer()!;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width | 0);
    const h = Math.max(1, height | 0);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const gl = this.gl;

    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      this.useFloat ? gl.RGBA16F : gl.RGBA8,
      w,
      h,
      0,
      gl.RGBA,
      this.useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depthRb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  beginScene(cam: CameraBasis): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.sky.renderSky(cam);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  endScene(cam: CameraBasis, matVP: Float32Array, godRayStrength = 0.65): void {
    const gl = this.gl;
    this.sky.renderRain(cam, matVP);

    const s = this.sky.state.sun;
    const fDot = s[0] * cam.fwd[0] + s[1] * cam.fwd[1] + s[2] * cam.fwd[2];
    const rDot = s[0] * cam.right[0] + s[1] * cam.right[1] + s[2] * cam.right[2];
    const uDot = s[0] * cam.up[0] + s[1] * cam.up[1] + s[2] * cam.up[2];
    const sx = fDot > 0.05 ? 0.5 + 0.5 * (rDot / (fDot * cam.tanHalf * cam.aspect)) : 0.5;
    const sy = fDot > 0.05 ? 0.5 + 0.5 * (uDot / (fDot * cam.tanHalf)) : 0.5;
    const facingSun =
      smoothstep(0.1, 0.75, fDot) *
      smoothstep(-0.04, 0.12, s[1]) *
      (1 - this.sky.state.rain * 0.85);
    const lighting = this.sky.getLighting(cam.pos);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);

    gl.useProgram(this.pPost.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(this.pPost.u.uColorTex, 0);
    gl.uniform2f(this.pPost.u.uSunScreen, sx, sy);
    gl.uniform3fv(this.pPost.u.uSunCol, lighting.mainColor);
    gl.uniform1f(this.pPost.u.uExposure, this.sky.getExposure());
    gl.uniform1f(this.pPost.u.uGodRayStrength, godRayStrength * facingSun);
    gl.uniform1f(this.pPost.u.uFlash, this.sky.state.flash);

    gl.bindVertexArray(this.sky.fsqVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  dispose(): void {
    const gl = this.gl;
    this.shadows.dispose();
    gl.deleteProgram(this.pPost.p);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteTexture(this.colorTex);
    gl.deleteRenderbuffer(this.depthRb);
  }
}
