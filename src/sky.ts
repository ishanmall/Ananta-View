export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export interface GLProgram { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; }
export interface CameraBasis { fwd: Vec3; right: Vec3; up: Vec3; pos: Vec3; tanHalf: number; aspect: number; }
export interface SkyOptions {
  isMobile?: boolean; hour?: number; wind?: number; windAngle?: number; storm?: boolean; raytrace?: boolean;
  cloudScale?: number; adaptive?: boolean; noiseUnit?: number;
}
export interface SkyState {
  hour: number; wind: number; windAngle: number; storm: boolean; paused: boolean; raytrace: boolean;
  time: number; rain: number; flash: number; turb: number; sunFlat: number; sun: Vec3; moon: Vec3;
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
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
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

interface Pending { p: WebGLProgram; vs: WebGLShader; fs: WebGLShader; }

function startProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): Pending {
  const p = gl.createProgram()!, vs = gl.createShader(gl.VERTEX_SHADER)!, fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(vs, vsSrc); gl.compileShader(vs);
  gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  return { p, vs, fs };
}

function finishProgram(gl: WebGL2RenderingContext, { p, vs, fs }: Pending): GLProgram {
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
  const log = ok ? "" : gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p) || "Program link failed";
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!ok) { gl.deleteProgram(p); throw new Error(log); }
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

  let rx = upY * Fz - upZ * Fy, ry = upZ * Fx - upX * Fz, rz = upX * Fy - upY * Fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;

  const ux = Fy * rz - Fz * ry, uy = Fz * rx - Fx * rz, uz = Fx * ry - Fy * rx;
  const dot = (ax: number, ay: number, az: number) => ax * center[0] + ay * center[1] + az * center[2];

  const invE = 1 / halfExtent;
  const invD = 1 / depth;

  // Column-major 4x4 matrix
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

const RAY_GLSL = `
uniform vec3 uFwd,uRight,uUp;uniform float uTanHalf,uAspect;
in vec2 vUv;out vec4 fragColor;
vec3 viewRay(){vec2 ndc=vUv*2.-1.;return normalize(uFwd+uRight*(ndc.x*uAspect*uTanHalf)+uUp*(ndc.y*uTanHalf));}`;

const SKY_FS = `#version 300 es
${SKY_COMMON_GLSL}
${RAY_GLSL}

vec3 starLayer(vec3 d,float sc,float rad,float jit,float thr,float bMul,float twSpd){
  vec3 p=d*sc,id=floor(p),f=fract(p)-0.5,h=h33(id);
  if(h.x<thr)return vec3(0.);
  float ds=length(f-(h-0.5)*jit),pt=1.-smoothstep(rad*0.12,rad,ds);
  float br=pow(fract(h.y*19.37),2.1),tw=0.72+0.28*sin(uTime*(twSpd+h.z*3.2)+h.y*63.);
  vec3 tint=mix(vec3(0.68,0.82,1.),vec3(1.,0.92,0.78),smoothstep(0.2,0.85,h.z));
  tint=mix(tint,vec3(1.,0.76,0.52),step(0.88,h.z));
  return tint*pt*br*tw*bMul;
}
void main(){
  vec3 d=viewRay(),c=clearSky(d);
  float night=1.-smoothstep(-0.14,0.02,uSun.y),dustOcc=0.,galB=1.5;
  vec4 cl=clouds(d);
  if(night>0.01&&d.y>0.&&cl.a<0.97){
    c+=milkyWay(d,true,dustOcc,galB);
    float galD=exp(-galB*galB*18.),vis=night*(1.-uRain)*smoothstep(0.008,0.16,d.y)*(1.-dustOcc*0.68);
    c+=starLayer(d,260.,0.28,0.21,mix(0.952,0.72,galD),1.35,2.2)*vis;
    c+=starLayer(d,135.,0.22,0.26,mix(0.976,0.88,galD),2.35,2.8)*vis;
    c+=starLayer(d,58.,0.14,0.34,mix(0.990,0.962,galD),3.6,3.4)*vis;
  }
  c=mix(c,cl.rgb,cl.a);
  float clVis=1.-cl.a*0.60,sd=dot(d,uSun),md=dot(d,uMoon);
  if(md>0.985&&uMoon.y>-0.04&&night>0.01&&d.y>-0.004){
    vec3 mRef=abs(uMoon.y)<0.99?vec3(0.,1.,0.):vec3(1.,0.,0.),mR=normalize(cross(mRef,uMoon)),mU=cross(uMoon,mR);
    vec2 mp=vec2(dot(d,mR),dot(d,mU))/0.022;float mr=length(mp),mE=(1.-smoothstep(0.93,1.04,mr))*smoothstep(-0.004,0.003,d.y);
    if(mE>0.001){float mz=sqrt(max(1.-min(mr*mr,1.),0.));vec3 mn=normalize(mR*mp.x+mU*mp.y-uMoon*mz),mv=-d,ml=normalize(mix(uSun,normalize(mv+vec3(0.32,0.18,0.14)),0.45));
    float nl=max(dot(mn,ml),0.),nv=max(dot(mn,mv),0.05),lom=nl/max(nl+nv,0.08);vec2 mUv=mp*2.4+vec2(1.7,-0.8);
    vec3 alb=mix(vec3(0.78,0.82,0.80),vec3(0.34,0.38,0.44),smoothstep(0.42,0.68,fbm(mUv)))*(0.82+0.18*fbm(mUv*4.5+3.2));
    vec3 mCol=alb*(vec3(1.18,1.24,1.34)*lom*2.5+vec3(0.05,0.09,0.16))*exp(-(BR+uTurb)*airmass(max(uMoon.y,0.02)));
    c=mix(c,mCol,mE*night*smoothstep(-0.04,0.02,uMoon.y)*(1.-0.85*uRain)*clVis);}
  }
  c+=sunGlow(d)*(1.-cl.a*0.65);
  c+=vec3(0.15,1.4,0.45)*(1.-smoothstep(0.,0.035,abs(uSun.y)))*smoothstep(0.9993,0.99985,dot(normalize(d-vec3(0.,0.0035,0.)),uSun))*1.4*(1.-uRain)*(1.-cl.a*0.65);
  if(sd>0.985&&uSun.y>-0.06&&d.y>-0.004){
    vec3 sRef=abs(uSun.y)<0.99?vec3(0.,1.,0.):vec3(1.,0.,0.),sR=normalize(cross(sRef,uSun)),sU=cross(uSun,sR);
    float sRad=0.0175*(1.+0.24*(1.-smoothstep(0.,0.18,max(uSun.y,0.))));
    vec2 sp=vec2(dot(d,sR),dot(d,sU)/max(uSunFlat,0.7))/sRad;float sr=length(sp),sE=(1.-smoothstep(0.92,1.04,sr))*smoothstep(-0.004,0.003,d.y);
    if(sE>0.001){float om=1.-sqrt(max(1.-min(sr*sr,1.),0.));vec3 limb=max(vec3(1.)-vec3(0.36,0.48,0.62)*om-vec3(0.20,0.22,0.18)*om*om,vec3(0.25));
    c+=sunColor()*limb*(0.92+0.08*fbm(sp*9.+vec2(uTime*0.06,-uTime*0.04)))*56.*smoothstep(-0.055,0.02,uSun.y)*(1.-0.88*uRain)*(1.-cl.a*0.65)*sE;}
  }
  fragColor=vec4(clamp(c,vec3(0.),vec3(20000.)),1.);}`;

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

// HDR ACES Filmic Tone Mapping + Screen-Space Crepuscular God-Rays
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

  // Screen-space radial sun shafts (god-rays)
  if(uGodRayStrength>0.005){
    vec2 delta=(vUv-uSunScreen)*(1./24.)*0.85;
    vec2 uv=vUv;
    float decay=1.0;
    vec3 shafts=vec3(0.);
    for(int i=0;i<24;i++){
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
  // Subtle cinematic vignette
  vec2 q=vUv*2.-1.;
  col*=1.-dot(q,q)*0.09;
  fragColor=vec4(pow(max(col,vec3(0.)),vec3(1./2.2)),1.);
}`;

const refractDeg = (deg: number) => (deg < -1.8 ? 0 : 1.02 / Math.tan(((deg + 10.3 / (deg + 5.11)) * Math.PI) / 180) / 60);

function celestialDir(out: Vec3, ha: number, dec: number, lat = (22 * Math.PI) / 180): number {
  const x = -Math.cos(dec) * Math.sin(ha);
  const z = -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha));
  const y0 = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const deg = (Math.asin(clamp(y0, -1, 1)) * 180) / Math.PI;
  const alt = ((deg + refractDeg(deg)) * Math.PI) / 180, hl = Math.hypot(x, z) || 1, ca = Math.cos(alt);
  out[0] = (x / hl) * ca; out[1] = Math.sin(alt); out[2] = (z / hl) * ca;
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
// SKY SYSTEM (ATMOSPHERE, CLOUDS, STARS, RAIN, LIGHTNING & LIGHTING)
// ============================================================================

export class SkySystem {
  readonly gl: WebGL2RenderingContext;
  readonly state: SkyState;
  readonly fsqVAO: WebGLVertexArrayObject;
  readonly isMobile: boolean;
  private pSky: GLProgram | null = null;
  private skyPending: Pending | null;
  private readonly pRain: GLProgram;
  private readonly rainVAO: WebGLVertexArrayObject;
  private readonly rainVB: WebGLBuffer;
  private readonly rainCount: number;
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null;
  private readonly unit: number;
  private readonly noise2: WebGLTexture;
  private readonly noise3: WebGLTexture;
  private readonly drift2: Vec2 = [0, 0];
  private readonly drift3: Vec2 = [0, 0];
  private readonly rainOff: Vec3 = [0, 0, 0];

  constructor(gl: WebGL2RenderingContext, options: SkyOptions = {}) {
    this.gl = gl;
    const mob = options.isMobile ?? isMobileDevice(), wind = options.wind ?? 6.5;
    this.isMobile = mob;
    this.state = {
      hour: options.hour ?? 13.8, wind, windAngle: options.windAngle ?? 0.55, storm: options.storm ?? false,
      paused: false, raytrace: options.raytrace ?? false, time: 0, rain: 0, flash: 0,
      turb: 0.017 + 0.0022 * Math.exp(wind * 0.115), sunFlat: 1, sun: [0, 0.5, 0.8], moon: [0, -0.5, -0.8],
    };
    this.unit = options.noiseUnit ?? 12;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");

    this.noise2 = this.makeNoise(gl.TEXTURE_2D, 256, this.unit);
    this.noise3 = this.makeNoise(gl.TEXTURE_3D, 64, this.unit + 1);

    this.skyPending = startProgram(gl, FSQ_VS, SKY_FS);
    this.pRain = makeProgram(gl, RAIN_VS, RAIN_FS);
    this.fsqVAO = gl.createVertexArray()!;

    const n = mob ? 2000 : 4400, data = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 40 - 20, y = Math.random() * 20, z = Math.random() * 40 - 20;
      data.set([x, y, z, x, y, z], i * 6);
    }
    this.rainVAO = gl.createVertexArray()!; this.rainVB = gl.createBuffer()!; this.rainCount = n * 2;
    gl.bindVertexArray(this.rainVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rainVB); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.setHour(this.state.hour);
  }

  private makeNoise(target: number, size: number, unit: number): WebGLTexture {
    const gl = this.gl, is3D = target === gl.TEXTURE_3D, data = new Uint8Array(size ** (is3D ? 3 : 2));
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 256) | 0;
    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (is3D) gl.texImage3D(target, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(target, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, ...(is3D ? [gl.TEXTURE_WRAP_R] : [])]) gl.texParameteri(target, k, gl.REPEAT);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    return tex;
  }

  private poll(pending: Pending): GLProgram | null {
    const gl = this.gl;
    if (this.parallel && !gl.getProgramParameter(pending.p, this.parallel.COMPLETION_STATUS_KHR)) return null;
    return finishProgram(gl, pending);
  }

  private readyProgram(): GLProgram | null {
    if (this.skyPending) { const p = this.poll(this.skyPending); if (p) { this.pSky = p; this.skyPending = null; } }
    return this.pSky;
  }

  get isReady(): boolean { return this.readyProgram() !== null; }

  getRecommendedPixelRatio(): number {
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    return Math.min(dpr, this.isMobile ? 1.25 : 1.5);
  }

  setHour(hour: number): void {
    const h = ((hour % 24) + 24) % 24;
    this.state.hour = h;
    const ha = ((h - 12) * Math.PI) / 12;
    const sunDeg = celestialDir(this.state.sun, ha, 0.06);
    celestialDir(this.state.moon, ha + Math.PI, -0.78);
    const dR = (refractDeg(sunDeg + 0.25) - refractDeg(sunDeg - 0.25)) / 0.5;
    this.state.sunFlat = sunDeg > -1.2 && sunDeg < 15 ? clamp(1 + dR, 0.74, 1) : 1;
  }

  setWind(wind: number, windAngle?: number): void {
    this.state.wind = wind;
    if (windAngle !== undefined) this.state.windAngle = windAngle;
    this.state.turb = 0.017 + 0.0022 * Math.exp(wind * 0.115);
  }

  setStorm(enabled: boolean): void { this.state.storm = enabled; }

  getAlignedYaw(): number {
    const l = this.state.sun[1] > -0.05 ? this.state.sun : this.state.moon;
    return Math.atan2(-l[0], -l[2]);
  }

  private mornEve(): Vec2 {
    const s = this.state;
    return [Math.exp(-(((s.hour - 7.2) / 2.1) ** 2)), Math.exp(-(((s.hour - 17.65) / 1.55) ** 2))];
  }

  getExposure(): number {
    const [morn, eve] = this.mornEve();
    return lerp(1.85, 0.80, smoothstep(-0.1, 0.24, this.state.sun[1])) + morn * 0.10 + eve * 0.16;
  }

  /** Computes physically-based directional, hemisphere, and lightning light parameters + shadow matrix. */
  getLighting(shadowCenter: Vec3 = [0, 0, 0], shadowExtent = 60): SkyLighting {
    const s = this.state, [morn, eve] = this.mornEve(), sy = s.sun[1];
    const m = morn * smoothstep(-0.08, 0.34, sy), e = eve * smoothstep(-0.14, 0.32, sy);
    const cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364));
    const bm = s.turb * (1 + 0.35 * m + 0.65 * e);
    const k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm], warmM = [1.16, 1.02, 0.88], warmE = [1.52, 1.28, 0.88];
    const sunC: Vec3 = [
      Math.exp(-ext[0] * am) * lerp(lerp(1, warmM[0], m * 0.55), warmE[0], e * 0.82) * k,
      Math.exp(-ext[1] * am) * lerp(lerp(1, warmM[1], m * 0.55), warmE[1], e * 0.82) * k,
      Math.exp(-ext[2] * am) * lerp(lerp(1, warmM[2], m * 0.55), warmE[2], e * 0.82) * k,
    ];
    const mk = 0.34 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, sy)) * (1 - 0.78 * s.rain);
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
    const s = this.state, d = Math.min(dt, 0.05);
    if (!s.paused) {
      s.time += d;
      const wx = Math.cos(s.windAngle), wz = Math.sin(s.windAngle), v2 = (0.007 + 0.0011 * s.wind) * d, v3 = (18 + 3.2 * s.wind) * d;
      this.drift2[0] += wx * v2; this.drift2[1] += wz * v2;
      this.drift3[0] += wx * v3; this.drift3[1] += wz * v3;
      const o = this.rainOff;
      o[0] = (o[0] - wx * s.wind * 0.45 * d) % 40; o[1] = (o[1] + 16 * d) % 20; o[2] = (o[2] - wz * s.wind * 0.45 * d) % 40;
    }
    s.rain += ((s.storm ? 1 : 0) - s.rain) * Math.min(d * 0.65, 1);
    if (!s.storm && s.rain < 0.004) s.rain = 0;
    s.flash *= Math.exp(-9 * d);
    if (s.storm && !s.paused && Math.random() < d * 0.14) { s.flash = 0.95; onLightning?.(500 + Math.random() * 1800); }
  }

  applyAtmosphereUniforms(u: Record<string, WebGLUniformLocation | null>, camPos: Vec3): void {
    const gl = this.gl, s = this.state, [morn, eve] = this.mornEve(), sy = s.sun[1];
    const m = morn * smoothstep(-0.08, 0.34, sy), e = eve * smoothstep(-0.14, 0.32, sy);

    const cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364));
    const bm = s.turb * (1 + 0.35 * m + 0.65 * e), k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm], warmM = [1.16, 1.02, 0.88], warmE = [1.52, 1.28, 0.88];
    const sunC = ext.map((x, i) => Math.exp(-x * am) * lerp(lerp(1, warmM[i], m * 0.55), warmE[i], e * 0.82) * k);
    const mk = 0.34 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, sy)) * (1 - 0.78 * s.rain);

    gl.uniform3f(u.uSunCol, sunC[0], sunC[1], sunC[2]); gl.uniform3f(u.uMoonCol, 0.58 * mk, 0.74 * mk, mk);
    gl.uniform1f(u.uMorn, m); gl.uniform1f(u.uEve, e);
    gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uMoon, s.moon); gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uHour, s.hour); gl.uniform1f(u.uRain, s.rain);
    gl.uniform1f(u.uFlash, s.flash); gl.uniform1f(u.uTurb, s.turb); gl.uniform1f(u.uWind, s.wind);
    gl.uniform1f(u.uSunFlat, s.sunFlat); gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle));
    gl.uniform2fv(u.uDrift2, this.drift2); gl.uniform2fv(u.uDrift3, this.drift3);

    gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(gl.TEXTURE_2D, this.noise2);
    gl.activeTexture(gl.TEXTURE0 + this.unit + 1); gl.bindTexture(gl.TEXTURE_3D, this.noise3);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uNoise2, this.unit); gl.uniform1i(u.uNoise3, this.unit + 1);
  }

  private setCameraUniforms(u: Record<string, WebGLUniformLocation | null>, cam: CameraBasis): void {
    const gl = this.gl;
    this.applyAtmosphereUniforms(u, cam.pos);
    gl.uniform3fv(u.uFwd, cam.fwd); gl.uniform3fv(u.uRight, cam.right); gl.uniform3fv(u.uUp, cam.up);
    gl.uniform1f(u.uTanHalf, cam.tanHalf); gl.uniform1f(u.uAspect, cam.aspect);
  }

  renderSky(cam: CameraBasis): void {
    const gl = this.gl, prog = this.readyProgram();
    if (!prog) { gl.clearBufferfv(gl.COLOR, 0, [0.35, 0.52, 0.75, 1]); return; }
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO);
    gl.useProgram(prog.p);
    this.setCameraUniforms(prog.u, cam);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  renderRain(cam: CameraBasis, matVP: Float32Array): void {
    const s = this.state;
    if (s.rain <= 0.01) return;
    const gl = this.gl, u = this.pRain.u, o = this.rainOff, c = cam.pos;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.useProgram(this.pRain.p); gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform3fv(u.uCamPos, c);
    gl.uniform3f(u.uOff, (o[0] + c[0]) % 40, (o[1] + c[1]) % 20, (o[2] + c[2]) % 40);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle));
    gl.uniform1f(u.uWind, s.wind); gl.uniform1f(u.uRain, s.rain);
    gl.bindVertexArray(this.rainVAO); gl.drawArrays(gl.LINES, 0, this.rainCount);
    gl.depthMask(true); gl.disable(gl.BLEND);
  }

  reset(): void {
    this.state.wind = 6.5; this.state.windAngle = 0.55; this.state.storm = false;
    this.state.paused = false; this.state.rain = 0; this.state.flash = 0;
    this.setWind(6.5, 0.55); this.setHour(13.8);
  }

  dispose(): void {
    const gl = this.gl;
    if (this.skyPending) { gl.deleteShader(this.skyPending.vs); gl.deleteShader(this.skyPending.fs); gl.deleteProgram(this.skyPending.p); }
    if (this.pSky) gl.deleteProgram(this.pSky.p);
    gl.deleteProgram(this.pRain.p);
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.rainVAO); gl.deleteBuffer(this.rainVB);
    gl.deleteTexture(this.noise2); gl.deleteTexture(this.noise3);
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
    const w = Math.max(1, width | 0), h = Math.max(1, height | 0);
    if (w === this.width && h === this.height) return;
    this.width = w; this.height = h;
    const gl = this.gl;

    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(
      gl.TEXTURE_2D, 0,
      this.useFloat ? gl.RGBA16F : gl.RGBA8,
      w, h, 0, gl.RGBA,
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

  /** Begins the HDR scene pass (clears depth, renders sky background). */
  beginScene(cam: CameraBasis): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.sky.renderSky(cam);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  /** Finishes the HDR pass, renders rain, and resolves ACES tone mapping + god-rays to the screen. */
  endScene(cam: CameraBasis, matVP: Float32Array, godRayStrength = 0.65): void {
    const gl = this.gl;
    this.sky.renderRain(cam, matVP);

    // Project sun direction to screen UV for crepuscular god-rays
    const s = this.sky.state.sun;
    const fDot = s[0] * cam.fwd[0] + s[1] * cam.fwd[1] + s[2] * cam.fwd[2];
    const rDot = s[0] * cam.right[0] + s[1] * cam.right[1] + s[2] * cam.right[2];
    const uDot = s[0] * cam.up[0] + s[1] * cam.up[1] + s[2] * cam.up[2];
    const sx = fDot > 0.05 ? 0.5 + 0.5 * (rDot / (fDot * cam.tanHalf * cam.aspect)) : 0.5;
    const sy = fDot > 0.05 ? 0.5 + 0.5 * (uDot / (fDot * cam.tanHalf)) : 0.5;
    const facingSun = smoothstep(0.1, 0.75, fDot) * smoothstep(-0.04, 0.12, s[1]) * (1 - this.sky.state.rain * 0.85);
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
