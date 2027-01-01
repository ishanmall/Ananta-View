export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type SkyPreset = "day" | "sunset" | "midnight";
export interface GLProgram { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; }
export interface CameraBasis { fwd: Vec3; right: Vec3; up: Vec3; pos: Vec3; tanHalf: number; aspect: number; }
export interface SkyOptions { isMobile?: boolean; hour?: number; preset?: SkyPreset; wind?: number; windAngle?: number; storm?: boolean; raytrace?: boolean; cloudScale?: number; adaptive?: boolean; noiseUnit?: number; }
export interface SkyState { hour: number; preset: SkyPreset; wind: number; windAngle: number; storm: boolean; paused: boolean; raytrace: boolean; time: number; rain: number; flash: number; turb: number; haze: number; coverage: number; sunFlat: number; sun: Vec3; moon: Vec3; }
export interface SkyLighting { isDay: boolean; mainDir: Vec3; mainColor: Vec3; mainIntensity: number; skyAmbient: Vec3; groundAmbient: Vec3; flashColor: Vec3; flashIntensity: number; lightVP: Float32Array; }

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const isMobileDevice = (): boolean => typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)));

export function createWebGL2Context(canvas: HTMLCanvasElement, antialias = true): WebGL2RenderingContext {
  const gl = canvas.getContext("webgl2", { antialias, alpha: false, depth: true, stencil: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is required.");
  gl.getExtension("EXT_color_buffer_float"); gl.getExtension("OES_texture_float_linear");
  return gl;
}

export function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(sh); gl.deleteShader(sh); throw new Error(log || "Shader compile failed"); }
  return sh;
}

interface Pending { p: WebGLProgram; vs: WebGLShader; fs: WebGLShader; }
function startProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): Pending {
  const p = gl.createProgram()!, vs = gl.createShader(gl.VERTEX_SHADER)!, fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(vs, vsSrc); gl.compileShader(vs); gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  return { p, vs, fs };
}
function finishProgram(gl: WebGL2RenderingContext, { p, vs, fs }: Pending): GLProgram {
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
  const log = ok ? "" : gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p) || "Program link failed";
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!ok) { gl.deleteProgram(p); throw new Error(log); }
  const u: Record<string, WebGLUniformLocation | null> = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); if (info) u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}
export const makeProgram = (gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): GLProgram => finishProgram(gl, startProgram(gl, vsSrc, fsSrc));

export function buildLightVP(lightDir: Vec3, center: Vec3, halfExtent = 60, depth = 160): Float32Array {
  const fl = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
  const Fx = -lightDir[0] / fl, Fy = -lightDir[1] / fl, Fz = -lightDir[2] / fl;
  const upX = Math.abs(Fy) > 0.98 ? 1 : 0, upY = Math.abs(Fy) > 0.98 ? 0 : 1;
  let rx = upY * Fz, ry = -upX * Fz, rz = upX * Fy - upY * Fx;
  const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
  const ux = Fy * rz - Fz * ry, uy = Fz * rx - Fx * rz, uz = Fx * ry - Fy * rx;
  const dot = (ax: number, ay: number, az: number) => ax * center[0] + ay * center[1] + az * center[2];
  const iE = 1 / halfExtent, iD = 1 / depth;
  return new Float32Array([rx * iE, ux * iE, Fx * iD, 0, ry * iE, uy * iE, Fy * iD, 0, rz * iE, uz * iE, Fz * iD, 0, -dot(rx, ry, rz) * iE, -dot(ux, uy, uz) * iE, -dot(Fx, Fy, Fz) * iD, 1]);
}

export const FSQ_VS = `#version 300 es
out vec2 vUv;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);vUv=p*0.5+0.5;gl_Position=vec4(p,0.,1.);}`;

export const SKY_COMMON_GLSL = `
precision highp float;precision highp sampler2D;precision highp sampler3D;precision highp sampler2DShadow;
const float PI=3.14159265359;const vec3 BR=vec3(0.041,0.097,0.242),BO=vec3(0.008,0.022,0.002);
uniform vec3 uSun,uMoon,uCamPos,uSunCol,uMoonCol;uniform float uTime,uHour,uRain,uFlash,uTurb,uWind,uSunFlat,uMorn,uEve;
uniform vec2 uWindDir,uDrift2,uDrift3;uniform sampler2D uNoise2;uniform sampler3D uNoise3;
float airmass(float y){float cy=clamp(y,0.,1.);return 1./(cy+0.50572*pow(degrees(asin(cy))+6.07995,-1.6364));}
float mornAmt(){return uMorn;}float eveAmt(){return uEve;}vec3 sunColor(){return uSunCol;}vec3 moonColor(){return uMoonCol;}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float h31(vec3 p){p=fract(p*0.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
vec3 h33(vec3 p){p=fract(p*vec3(0.1031,0.1030,0.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise2,(i+f+0.5)/256.,0.).r;}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise3,(i+f+0.5)/64.,0.).r;}
float fbm(vec2 p){float v=0.,a=0.5;for(int i=0;i<4;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return v;}
float fbm5(vec2 p){float v=0.,a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return v;}
float fbm3(vec3 p){float v=0.,a=0.5;for(int i=0;i<3;i++){v+=a*n3(p);p=p*2.03+vec3(13.7,-7.3,5.1);a*=0.5;}return v;}
float cloudShadow(vec3 worldPos){vec3 L=uSun.y>-0.03?uSun:uMoon;if(L.y<=0.02)return 1.;vec2 p=(worldPos.xz+L.xz*(180./max(L.y,0.18)))*0.0028-uDrift2;float cov=0.47-0.24*uRain;return mix(1.,0.32,smoothstep(cov,0.82-0.16*uRain,fbm(p))*(1.-uRain*0.45));}
float sampleShadowPCF(sampler2DShadow shMap,mat4 lvp,vec3 worldPos,vec3 N,float mapSize){vec3 L=uSun.y>-0.03?uSun:uMoon;vec4 sc=lvp*vec4(worldPos+N*0.05,1.);vec3 s=sc.xyz/max(sc.w,1e-4)*0.5+0.5;if(any(lessThan(s,vec3(0.)))||any(greaterThan(s,vec3(1.))))return 1.;float bias=max(0.0014*(1.-dot(N,L)),0.0005),texel=1./max(mapSize,512.),r=0.;for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)r+=texture(shMap,vec3(s.xy+vec2(x,y)*texel,s.z-bias));return r/9.;}
vec3 sunGlow(vec3 d){float sd=max(dot(d,uSun),0.),low=1.-smoothstep(0.,0.32,max(uSun.y,0.));float haze=pow(sd,10.)*(0.28+0.95*low)+pow(sd,90.)*(0.85+1.65*low)+pow(sd,950.)*3.4;vec3 sc=sunColor();return mix(sc,sc*vec3(1.22,1.08,0.88),clamp(low*0.75+eveAmt()*0.4,0.,1.))*haze*smoothstep(-0.055,0.025,uSun.y)*(1.-0.85*uRain);}
vec3 milkyWay(vec3 d,bool hi,out float dustOcc,out float galB){dustOcc=0.;galB=1.5;float night=1.-smoothstep(-0.14,0.02,uSun.y);if(night<=0.01||d.y<=0.||uRain>=0.98)return vec3(0.);vec3 gc=normalize(vec3(0.42,0.32,0.85)),ms=normalize(vec3(0.809,0.293,-0.510));galB=asin(clamp(dot(d,ms),-1.,1.));float b2=galB*galB,core=pow(max(dot(d,gc),0.),3.4),bandW=exp(-b2*8.5),bandM=exp(-b2*32.),bandC=exp(-b2*102.),bulge=exp(-b2*21.)*pow(max(dot(d,gc),0.),4.4);vec3 wp=vec3(n3(d*3.6+1.7),n3(d*3.6-4.3),n3(d*3.6+7.1))-0.5;float c1=fbm3(d*4.8+wp*1.45),c2=hi?fbm3(d*11.2-wp*1.2+3.2):n3(d*9.+wp),cl=smoothstep(0.24,0.80,c1*0.62+c2*0.38),rc=abs(galB)+(c1-0.5)*0.13+(c2-0.5)*0.075,rM=exp(-rc*rc*142.),d1=smoothstep(0.36,0.75,fbm3(d*8.8+wp*1.85+vec3(2.4,-1.3,5.7))),d2=hi?smoothstep(0.45,0.80,n3(d*17.+wp*1.5-vec3(4.1,3.2,1.9)))*exp(-b2*30.):0.;dustOcc=clamp((rM*d1*1.22+d2*0.62)*(0.44+0.56*clamp(dot(d,gc)*0.5+0.5,0.,1.)),0.,0.91);vec3 col=vec3(0.055,0.13,0.38)*bandW*(0.45+0.55*c1)*0.48+mix(vec3(0.26,0.19,0.44),vec3(0.78,0.52,0.28),core*0.85+bulge*0.55)*bandM*cl*(0.36+0.54*core)+mix(vec3(0.74,0.72,0.88),vec3(0.98,0.86,0.68),clamp(core*0.85+0.22,0.,1.))*(bandC*0.46+bulge*0.68)*pow(cl,1.2);if(hi)col+=vec3(0.90,0.32,0.56)*smoothstep(0.55,0.82,fbm3(d*12.2+wp*1.35+vec3(-3.1,5.4,2.2)))*bandM*(0.42+0.9*core)*0.62+vec3(0.24,0.46,0.98)*smoothstep(0.52,0.80,fbm3(d*13.5-wp*1.15+vec3(6.2,1.1,-4.5)))*bandM*0.34;col=mix(col,vec3(0.032,0.020,0.014)*(0.45+0.55*core),dustOcc);return col*0.42*smoothstep(0.005,0.14,d.y)*(1.-exp(-(1.-clamp(dot(d,uMoon),-1.,1.))*52.)*0.52*smoothstep(-0.04,0.08,uMoon.y))*night*(1.-uRain);}
vec3 clearSky(vec3 d){float dy=max(d.y,0.),m=mornAmt(),e=eveAmt(),day=smoothstep(-0.14,0.08,uSun.y),night=1.-day,bm=uTurb*(1.+0.75*m+1.35*e),mu=dot(d,uSun),g=mix(0.76,0.85,clamp(m+e,0.,1.)),pr=0.059683*(1.+mu*mu),pm=(1.-g*g)/(12.56637*pow(max(1.+g*g-2.*g*mu,0.001),1.5));vec3 c=(BR*pr+bm*pm)/(BR+bm)*(1.-exp(-(BR+bm+BO*0.5)*airmass(dy)))*exp(-(BR+bm+BO)*airmass(uSun.y))*16.5*day;float hor=exp(-dy*mix(5.2,3.1,m+e)),sunAz=pow(max(mu,0.),2.2),band=(dy-0.14)*5.5;c=mix(c,c*vec3(0.96,0.99,1.05)+vec3(0.45,0.30,0.22)*hor*(0.5+0.85*sunAz),m*0.55)+vec3(0.88,0.44,0.16)*hor*(0.38+1.25*sunAz)*e*smoothstep(-0.10,0.04,uSun.y)+vec3(0.24,0.11,0.20)*exp(-band*band)*max(0.,-mu)*clamp(m+e,0.,1.)*0.48;vec3 nSky=mix(vec3(0.012,0.032,0.072),vec3(0.004,0.009,0.028),pow(dy,0.52))+vec3(0.014,0.042,0.048)*exp(-dy*7.5)+vec3(0.022,0.016,0.010)*exp(-dy*24.);float md=max(dot(d,uMoon),0.);c=(c+nSky*night+moonColor()*(pow(md,12.)*0.20+pow(md,72.)*0.36))*(1.-0.28*clamp(-d.y*3.2,0.,1.));return mix(c,vec3(0.14,0.17,0.22)*(0.06+0.94*smoothstep(-0.1,0.32,uSun.y)),uRain*0.86)+vec3(0.62,0.72,0.98)*uFlash;}
vec3 cloudAmbient(vec3 d){float m=mornAmt(),e=eveAmt();return mix(clearSky(normalize(vec3(d.x,0.08,d.z))),clearSky(vec3(0.,1.,0.)),0.48)*0.78+mix(vec3(0.55,0.36,0.26),vec3(0.92,0.52,0.24),e)*clamp(m*0.5+e,0.,1.)*smoothstep(-0.1,0.08,uSun.y)*0.48;}
vec4 clouds(vec3 d){float fade=smoothstep(0.008,0.15,d.y);if(fade<=0.001)return vec4(0.);float t=(sqrt(d.y*d.y+0.028)-d.y)*36.,distFade=fade*exp(-max(t-2.2,0.)*0.18);vec2 p=d.xz*t*0.58-uDrift2,warp=vec2(noise(p*0.85+vec2(1.7,3.1)),noise(p*0.85+vec2(5.2,-2.4)))-0.5;float cov=0.47-0.24*uRain,cum=smoothstep(cov,0.82-0.16*uRain,fbm5(p+warp*0.68)),cir=smoothstep(0.56,0.86,fbm((d.xz*(t*0.36)-uDrift2*0.42)*vec2(1.35,0.65)+warp*0.45))*0.34*(1.-uRain*0.7),dens=clamp(cum+cir*(1.-cum*0.85),0.,1.);if(dens<0.002)return vec4(0.);vec3 L=uSun.y>-0.05?uSun:uMoon;vec2 lDir=L.xz/max(abs(L.y)+0.35,0.45);float sh=smoothstep(cov-0.06,0.82,fbm(p+lDir*0.10+warp*0.4))*0.50+smoothstep(cov-0.06,0.82,fbm(p+lDir*0.24+warp*0.3))*0.32+smoothstep(cov-0.06,0.82,fbm(p+lDir*0.44+warp*0.2))*0.18,mu=max(dot(d,L),0.),beer=exp(-1.75*sh)*(0.52+0.48*(1.-exp(-dens*2.8)));vec3 c=cloudAmbient(d)*mix(0.82,1.12,smoothstep(0.2,0.85,dens))+(sunColor()*(1.28+0.58*pow(mu,5.)+1.85*pow(mu,18.))+moonColor()*(0.55+0.85*pow(mu,8.)))*beer+vec3(0.55,0.65,0.95)*uFlash*0.65;return vec4(mix(clearSky(d),c*(1.-0.42*uRain),clamp(distFade+0.18,0.,1.)),clamp(dens*distFade*mix(0.88,0.96,uRain)*(1.-0.42*(1.-smoothstep(-0.14,0.02,uSun.y))*(1.-uRain)),0.,1.));}
vec3 sky(vec3 d){float dO,gB;vec4 cl=clouds(d);return mix(clearSky(d)+milkyWay(d,false,dO,gB),cl.rgb,cl.a)+sunGlow(d)*(1.-cl.a*0.55);}`;

const VOL_HEADER = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;precision highp sampler3D;
#define PI 3.14159265359
const float Rg=6360.,Rt=6460.,MIE_S=3.996e-3,WEATHER_SCALE=45.,CURL_SCALE=2.5;
const vec3 RAY_S=vec3(5.802e-3,13.558e-3,33.1e-3),OZONE_A=vec3(0.650e-3,1.881e-3,0.085e-3);
float saturate(float x){return clamp(x,0.,1.);}vec3 saturate(vec3 x){return clamp(x,0.,1.);}
float remap(float v,float a,float b,float c,float d){return c+(v-a)/(b-a)*(d-c);}
uvec3 pcg3d(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
vec3 hash33(vec3 p){return vec3(pcg3d(uvec3(ivec3(floor(p))+4096)))*(1./4294967295.);}
vec2 raySphere2(vec3 ro,vec3 rd,float r){float b=dot(ro,rd),lr=length(ro),d=b*b-(lr-r)*(lr+r);if(d<0.)return vec2(1e9,-1e9);d=sqrt(d);return vec2(-b-d,-b+d);}
float raySphere(vec3 ro,vec3 rd,float r){vec2 t=raySphere2(ro,rd,r);return t.y<0.?-1.:(t.x>0.?t.x:t.y);}
`;

const NOISE_BAKE_LIB = `
float perlinP(vec3 p,float per){vec3 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
#define G(o) dot(hash33(mod(i+o,per))*2.-1.,f-o)
float r=mix(mix(mix(G(vec3(0,0,0)),G(vec3(1,0,0)),u.x),mix(G(vec3(0,1,0)),G(vec3(1,1,0)),u.x),u.y),mix(mix(G(vec3(0,0,1)),G(vec3(1,0,1)),u.x),mix(G(vec3(0,1,1)),G(vec3(1,1,1)),u.x),u.y),u.z);
#undef G
return r;}
float worleyP(vec3 p,float per){vec3 id=floor(p),f=p-id;float md=1.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 o=vec3(x,y,z),r=o+hash33(mod(id+o,per))-f;md=min(md,dot(r,r));}return 1.-sqrt(md);}
float alligatorP(vec3 p,float per){vec3 id=floor(p),f=p-id;float v=0.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 o=vec3(x,y,z),c=mod(id+o,per),r=o+hash33(c)-f,h2=hash33(c+131.);float rad=mix(0.75,1.35,h2.x),d=saturate(dot(r,r)/(rad*rad));v=max(v,mix(0.45,1.,h2.y)*sqrt(1.-d)*(1.-d*0.35));}return v;}
`;

const FS_BAKE_SHAPE = VOL_HEADER + NOISE_BAKE_LIB + `uniform float uLayer,uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy,uLayer+0.5)/uSize;float pf=saturate((perlinP(p*4.,4.)+0.5*perlinP(p*8.,8.)+0.25*perlinP(p*16.,16.))/1.75*1.4+0.5),w4=worleyP(p*4.,4.),w8=worleyP(p*8.,8.),w16=worleyP(p*16.,16.),w32=worleyP(p*32.,32.),w64=worleyP(p*64.,64.),wf=w4*0.625+w8*0.25+w16*0.125;o=vec4(remap(pf,0.,1.,wf,1.),wf,w8*0.625+w16*0.25+w32*0.125,w16*0.625+w32*0.25+w64*0.125);}`;
const FS_BAKE_DETAIL = VOL_HEADER + NOISE_BAKE_LIB + `uniform float uLayer,uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy,uLayer+0.5)/uSize;float w4=alligatorP(p*4.,4.),w8=alligatorP(p*8.,8.),w16=alligatorP(p*16.,16.),w32=alligatorP(p*32.,32.);o=vec4(w4*0.625+w8*0.25+w16*0.125,w8*0.625+w16*0.25+w32*0.125,w16*0.75+w32*0.25,1.);}`;
const FS_BAKE_WEATHER = VOL_HEADER + NOISE_BAKE_LIB + `uniform float uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy/uSize,0.21);float n=saturate((perlinP(p*3.,3.)+0.5*perlinP(p*6.,6.)+0.25*perlinP(p*12.,12.)+0.125*perlinP(p*24.,24.)+0.0625*perlinP(p*48.,48.))/1.94*1.3+0.5);o=vec4(saturate(n*0.6+(worleyP(p*12.,12.)*0.55+worleyP(p*24.,24.)*0.45)*0.7-0.15),saturate(0.5+perlinP(p*2.+0.37,2.)*0.9),0.,1.);}`;
const FS_BAKE_CURL = VOL_HEADER + NOISE_BAKE_LIB + `uniform float uSize;out vec4 o;float pot(vec2 q){vec3 a=vec3(q,0.37);return perlinP(a*4.,4.)+0.5*perlinP(a*8.,8.)+0.25*perlinP(a*16.,16.);}void main(){vec2 q=gl_FragCoord.xy/uSize;float e=0.5/uSize;vec2 c=vec2((pot(q+vec2(0,e))-pot(q-vec2(0,e)))/(2.*e),-(pot(q+vec2(e,0))-pot(q-vec2(e,0)))/(2.*e))/8.;o=vec4(clamp(c.x,-1.,1.),clamp(pot(q)*1.4,-1.,1.)*0.5,clamp(c.y,-1.,1.),1.);}`;

const ATMO_LUT_LIB = `
uniform float uHaze;
void medium(float h,out vec3 rayS,out float mieS,out vec3 ext){h=max(h,0.);rayS=RAY_S*exp(-h/8.);mieS=MIE_S*exp(-h/1.2)+0.012*exp(-h/0.8)*uHaze;ext=rayS+vec3(mieS*1.11)+OZONE_A*max(0.,1.-abs(h-25.)/15.);}
float phaseR(float c){return 3./(16.*PI)*(1.+c*c);}
float phaseM(float c,float g){float g2=g*g;return 3./(8.*PI)*((1.-g2)*(1.+c*c))/((2.+g2)*pow(max(1.+g2-2.*g*c,1e-4),1.5));}
float phaseHG(float c,float g){float g2=g*g;return(1.-g2)/(4.*PI*pow(max(1.+g2-2.*g*c,1e-4),1.5));}
vec2 transUV(float r,float mu){float H=sqrt(Rt*Rt-Rg*Rg),rho=sqrt(max((r-Rg)*(r+Rg),0.)),d=max(0.,-r*mu+sqrt(max(r*r*(mu*mu-1.)+Rt*Rt,0.))),dmin=Rt-r;return vec2((d-dmin)/max(rho+H-dmin,1e-4),rho/H);}
void transUVinv(vec2 uv,out float r,out float mu){float H=sqrt(Rt*Rt-Rg*Rg),rho=H*uv.y;r=sqrt(rho*rho+Rg*Rg);float dmin=Rt-r,d=dmin+uv.x*(rho+H-dmin);mu=clamp(d<=0.?1.:(H*H-rho*rho-d*d)/(2.*r*d),-1.,1.);}
`;

const FS_TRANS_LUT = VOL_HEADER + ATMO_LUT_LIB + `out vec4 o;void main(){float r,mu;transUVinv(gl_FragCoord.xy/vec2(256.,64.),r,mu);vec3 ro=vec3(0,r,0),rd=vec3(sqrt(max(0.,1.-mu*mu)),mu,0),od=vec3(0);float tMax=max(raySphere(ro,rd,Rt),0.),tPrev=0.;for(int i=0;i<48;i++){float s1=float(i+1)/48.,t1=tMax*s1*s1,dt=t1-tPrev;vec3 rs,ext;float ms;medium(length(ro+rd*(tPrev+dt*0.5))-Rg,rs,ms,ext);od+=ext*dt;tPrev=t1;}o=vec4(exp(-od),1.);}`;

const FS_MS_LUT = VOL_HEADER + ATMO_LUT_LIB + `uniform sampler2D uTransLUT;out vec4 o;
vec3 transmittanceToSun(vec3 P,vec3 L){float r=length(P),mu=dot(P,L)/r,sH=Rg/r,mH=-sqrt(max(0.,1.-sH*sH)),vis=smoothstep(mH-0.012,mH+0.006,mu);return vis<=0.?vec3(0.):texture(uTransLUT,transUV(r,mu)).rgb*vis;}
void main(){vec2 uv=gl_FragCoord.xy/32.;float cosS=uv.x*2.-1.,h=max(uv.y*uv.y*(Rt-Rg),0.01);vec3 ro=vec3(0,Rg+h,0),L=vec3(sqrt(max(0.,1.-cosS*cosS)),cosS,0),lum=vec3(0),fms=vec3(0);for(int i=0;i<8;i++)for(int j=0;j<8;j++){float th=2.*PI*(float(i)+0.5)/8.,ph=acos(1.-2.*(float(j)+0.5)/8.);vec3 rd=vec3(sin(ph)*cos(th),cos(ph),sin(ph)*sin(th));float tB=raySphere(ro,rd,Rg),dt=(tB>0.?tB:raySphere(ro,rd,Rt))/16.;vec3 T=vec3(1),Lr=vec3(0),F=vec3(0);for(int s=0;s<16;s++){vec3 p=ro+rd*((float(s)+0.3)*dt),rs,ext;float mS;medium(length(p)-Rg,rs,mS,ext);vec3 sT=exp(-ext*dt),scat=rs+vec3(mS),S=scat*transmittanceToSun(p,L)/(4.*PI),inv=1./max(ext,vec3(1e-8));Lr+=T*(S-S*sT)*inv;F+=T*(scat-scat*sT)*inv;T*=sT;}if(tB>0.){vec3 p=ro+rd*tB;Lr+=T*transmittanceToSun(p,L)*max(dot(normalize(p),L),0.)*0.3/PI;}lum+=Lr;fms+=F;}o=vec4((lum/64.)/(1.-min(fms/64.,vec3(0.99))),1.);}`;

const FS_IRR_LUT = VOL_HEADER + ATMO_LUT_LIB + `uniform sampler2D uTransLUT,uMSLUT;uniform vec3 uSunDir,uSunIllum;out vec4 o;
vec3 transmittanceToSun(vec3 P,vec3 L){float r=length(P),mu=dot(P,L)/r,sH=Rg/r,mH=-sqrt(max(0.,1.-sH*sH)),vis=smoothstep(mH-0.012,mH+0.006,mu);return vis<=0.?vec3(0.):texture(uTransLUT,transUV(r,mu)).rgb*vis;}
vec3 getMS(float h,float muS){return texture(uMSLUT,vec2(muS*0.5+0.5,sqrt(saturate(h/(Rt-Rg))))).rgb;}
vec3 skyRadiance(vec3 P,vec3 rd){float tG=raySphere(P,rd,Rg),tMax=tG>0.?tG:max(raySphere(P,rd,Rt),0.),c=dot(rd,uSunDir),pR=phaseR(c),pM=phaseM(c,0.8),tPrev=0.;vec3 L=vec3(0),T=vec3(1);for(int i=0;i<12;i++){float s1=float(i+1)/12.,t1=tMax*s1*s1,dt=t1-tPrev;vec3 p=P+rd*(tPrev+dt*0.5),rs,ext;float r=length(p),h=r-Rg,mS;medium(h,rs,mS,ext);vec3 S=uSunIllum*((rs*pR+mS*pM)*transmittanceToSun(p,uSunDir)+(rs+mS)*getMS(h,dot(p,uSunDir)/r)),sT=exp(-ext*dt);L+=T*(S-S*sT)/max(ext,vec3(1e-8));T*=sT;tPrev=t1;}return L;}
void main(){vec3 P=vec3(0,Rg+(gl_FragCoord.x<1.?0.2:3.),0),E=vec3(0);for(int i=0;i<32;i++){float z=(float(i)+0.5)/32.,phi=float(i)*2.39996323,sr=sqrt(1.-z*z);E+=skyRadiance(P,vec3(sr*cos(phi),z,sr*sin(phi)))*z;}o=vec4(E*(2./32.)+vec3(0.0012,0.0022,0.0045),1.);}`;

const VOL_SKY_FS = VOL_HEADER + ATMO_LUT_LIB + `
in vec2 vUv;out vec4 fragColor;
uniform sampler2D uTransLUT,uMSLUT,uIrr,uWeatherTex,uCurlTex,uNoise2;uniform sampler3D uShapeTex,uDetailTex,uNoise3;
uniform vec3 uFwd,uRight,uUp,uCamPos,uSun,uMoon,uSunIllum,uMoonCol,uWindOff,uWindDir3;
uniform float uTanHalf,uAspect,uTime,uRain,uFlash,uSunFlat,uCloudBottom,uCloudTop,uCoverage,uCloudDensity,uAmbient,uShapeRes,uDetailRes;
uniform int uCloudSteps,uLightSteps,uAtmoSteps;
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))));}
vec3 h33(vec3 p){p=fract(p*vec3(0.1031,0.1030,0.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float noise2d(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise2,(i+f+0.5)/256.,0.).r;}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return textureLod(uNoise3,(i+f+0.5)/64.,0.).r;}
float fbm2(vec2 p){float v=0.,a=0.5;for(int i=0;i<4;i++){v+=a*noise2d(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return v;}
float fbm3(vec3 p){float v=0.,a=0.5;for(int i=0;i<3;i++){v+=a*n3(p);p=p*2.03+vec3(13.7,-7.3,5.1);a*=0.5;}return v;}
vec3 transmittanceToSun(vec3 P,vec3 L){float r=length(P),mu=dot(P,L)/r,sH=Rg/r,mH=-sqrt(max(0.,1.-sH*sH)),vis=smoothstep(mH-0.012,mH+0.006,mu);return vis<=0.?vec3(0.):texture(uTransLUT,transUV(r,mu)).rgb*vis;}
vec3 getMS(float h,float muS){return texture(uMSLUT,vec2(muS*0.5+0.5,sqrt(saturate(h/(Rt-Rg))))).rgb;}
float cloudHeightFrac(vec3 W){return(length(W+vec3(0,Rg,0))-Rg-uCloudBottom)/(uCloudTop-uCloudBottom);}
vec2 cloudWeather(vec3 W){vec4 w=textureLod(uWeatherTex,(W.xz-uWindOff.xz*3.2)/WEATHER_SCALE,0.);float thr=1.-saturate(uCoverage+uRain*0.35)*1.3;return vec2(smoothstep(thr,thr+0.45,w.r),saturate(0.85+(w.g-0.5)*0.5));}
float cloudBase(vec3 W,float h,vec2 wt,float lod){if(wt.x<=0.001||h<0.||h>1.)return 0.;vec3 p=W-uWindOff*1.45+uWindDir3*h*0.65+vec3(0.,-uTime*0.012,0.);vec4 n=textureLod(uShapeTex,p/2.2,lod);float base=remap(n.r,dot(n.gba,vec3(0.625,0.25,0.125))-1.,1.,0.,1.);vec4 g=mix(vec4(0.,0.12,0.35,0.55),vec4(0.,0.10,0.55,1.),wt.y);base*=smoothstep(g.x,g.y,h)*(1.-smoothstep(g.z,g.w,h));float hn=saturate((h-g.y)/max(g.w-g.y,1e-3)),cov=wt.x*mix(1.,0.5,hn*hn);return saturate(remap(base,1.-cov,1.,0.,1.)*cov);}
float erodeOctave(float b,vec3 p,float sc,float h,float amt,float fp){float n=dot(textureLod(uDetailTex,p/sc,clamp(fp+log2(uDetailRes/sc),0.,4.)).rgb,vec3(0.5,0.33,0.17));return saturate(remap(b,mix(n,1.-n,saturate(h*8.))*0.45*amt,1.,0.,1.));}
float cloudDetail(vec3 W,float h,float base,float fp){vec3 p=W-uWindOff*2.1+vec3(0.,-uTime*0.02,0.);p+=textureLod(uCurlTex,p.xz/CURL_SCALE,0.).rgb*(0.16*(1.-0.7*saturate(h)));float b=erodeOctave(base,p+vec3(17.3,5.1,-9.7),1.85,h,0.14,fp);return b<=0.003?0.:erodeOctave(b,p,0.45,h,0.72,fp);}
float cloudPhase(float c,float k){return mix(phaseHG(c,-0.25*k),phaseHG(c,0.82*k),0.72);}
float lightOD(vec3 W,vec2 wt,vec3 L,float sigma){float od=0.,ds=0.10;vec3 p=W;for(int i=0;i<6;i++){if(i>=uLightSteps)break;p+=L*ds;float hf=cloudHeightFrac(p);if(hf>1.||hf<0.)break;float b=cloudBase(p,hf,wt,1.5);if(b>0.)od+=b*0.82*ds;ds*=1.85;}return od*sigma;}
void marchClouds(vec3 W0,vec3 rd,float jit,out vec3 col,out float T,out float dc){col=vec3(0);T=1.;dc=1e9;if(rd.y<-0.02)return;vec3 P0=W0+vec3(0,Rg,0);float t0=raySphere2(P0,rd,Rg+uCloudBottom).y,t1=min(raySphere2(P0,rd,Rg+uCloudTop).y,130.);if(t1<=t0||t0<0.)return;float seg=t1-t0,dt=seg/mix(float(uCloudSteps)*0.45,float(uCloudSteps),saturate(seg/14.)),t=t0+dt*jit;bool isDay=uSun.y>-0.06;vec3 L=isDay?uSun:uMoon,ambTop=texelFetch(uIrr,ivec2(1,0),0).rgb*uAmbient,ambBot=texelFetch(uIrr,ivec2(0,0),0).rgb*uAmbient*0.55;float cosT=dot(rd,L),ph0=cloudPhase(cosT,1.),ph1=cloudPhase(cosT,0.5),ph2=cloudPhase(cosT,0.25),sigma=42.*uCloudDensity,powderW=0.6*saturate(0.5-0.5*cosT)+0.2,pixAng=2.*uTanHalf/720.,lodBiasS=log2(pixAng*uShapeRes/2.2),lpix=log2(pixAng),wsum=0.,dsum=0.;for(int i=0;i<128;i++){if(t>=t1||T<0.015)break;vec3 W=W0+rd*t;float hf=cloudHeightFrac(W),lt=log2(max(t,1e-3));vec2 wt=cloudWeather(W);float base=cloudBase(W,hf,wt,clamp(lt+lodBiasS-0.6,0.,4.));if(base>0.){float dens0=cloudDetail(W,hf,base,lt+lpix-0.6),dens=saturate((dens0-0.03)/0.14)*(1.-smoothstep(80.,130.,t));if(dens>0.002){float sE=dens*sigma,od=lightOD(W,wt,L,sigma),beer=ph0*exp(-od)+0.5*ph1*exp(-od*0.5)+0.25*ph2*exp(-od*0.25),powder=mix(1.,1.-exp(-sE*0.15),powderW),inScat=mix(1.,saturate((0.05+pow(saturate(dens0*1.5),clamp(remap(hf,0.3,0.85,0.5,2.),0.5,2.)))*pow(clamp(remap(hf,0.07,0.14,0.1,1.),0.1,1.),0.8)*1.6),0.78);vec3 directL=isDay?uSunIllum*1.65*transmittanceToSun(W+vec3(0,Rg,0),uSun):uMoonCol*2.4,S=(directL*beer*powder*inScat+mix(ambBot,ambTop,saturate(hf))*mix(1.,inScat,0.6)+vec3(0.55,0.65,0.95)*uFlash*0.6)*(1.-uRain*0.42);float a=1.-exp(-sE*dt);col+=T*S*a;dsum+=T*a*t;wsum+=T*a;T*=1.-a;}t+=dt;}else t+=dt*2.;}if(wsum>0.)dc=dsum/wsum;if(T<0.015){col/=max(1.-T,1e-4);T=0.;}}
void marchAtmosphere(vec3 W0,vec3 rd,float D,float split,float jit,out vec3 Lf,out vec3 Tf,out vec3 Lb,out vec3 Tb){Lf=vec3(0);Tf=vec3(1);Lb=vec3(0);Tb=vec3(1);float cosT=dot(rd,uSun),pR=phaseR(cosT),pM=phaseM(cosT,0.8),invN=1./float(uAtmoSteps),tPrev=0.;for(int i=0;i<32;i++){if(i>=uAtmoSteps)break;float s1=float(i+1)*invN,t1=D*s1*s1,dt=t1-tPrev;vec3 P=W0+rd*(tPrev+dt*jit)+vec3(0,Rg,0),rs,ext;float r=length(P),h=r-Rg,mS;medium(h,rs,mS,ext);vec3 S=uSunIllum*((rs*pR+mS*pM)*transmittanceToSun(P,uSun)+(rs+mS)*getMS(h,dot(P,uSun)/r)),sT=exp(-ext*dt),Si=(S-S*sT)/max(ext,vec3(1e-8));if(tPrev+dt*jit<split){Lf+=Tf*Si;Tf*=sT;}else{Lb+=Tb*Si;Tb*=sT;}tPrev=t1;}}
vec3 starLayer(vec3 d,float sc,float rad,float jit,float thr,float bMul,float twSpd){vec3 p=d*sc,id=floor(p),f=fract(p)-0.5,h=h33(id);if(h.x<thr)return vec3(0.);float pt=1.-smoothstep(rad*0.12,rad,length(f-(h-0.5)*jit)),br=pow(fract(h.y*19.37),2.1),tw=0.72+0.28*sin(uTime*(twSpd+h.z*3.2)+h.y*63.);return mix(mix(vec3(0.68,0.82,1.),vec3(1.,0.92,0.78),smoothstep(0.2,0.85,h.z)),vec3(1.,0.76,0.52),step(0.88,h.z))*pt*br*tw*bMul;}
vec3 milkyWay(vec3 d,out float dustOcc,out float galB){dustOcc=0.;galB=1.5;float night=1.-smoothstep(-0.14,0.02,uSun.y);if(night<=0.01||d.y<=0.||uRain>=0.98)return vec3(0.);vec3 gc=normalize(vec3(0.42,0.32,0.85)),ms=normalize(vec3(0.809,0.293,-0.510));galB=asin(clamp(dot(d,ms),-1.,1.));float b2=galB*galB,core=pow(max(dot(d,gc),0.),3.4),bulge=exp(-b2*21.)*pow(max(dot(d,gc),0.),4.4);vec3 wp=vec3(n3(d*3.6+1.7),n3(d*3.6-4.3),n3(d*3.6+7.1))-0.5;float c1=fbm3(d*4.8+wp*1.45),c2=n3(d*9.+wp),cl=smoothstep(0.24,0.80,c1*0.62+c2*0.38),rc=abs(galB)+(c1-0.5)*0.13+(c2-0.5)*0.075;dustOcc=clamp(exp(-rc*rc*142.)*smoothstep(0.36,0.75,fbm3(d*8.8+wp*1.85+vec3(2.4,-1.3,5.7)))*1.22*(0.44+0.56*clamp(dot(d,gc)*0.5+0.5,0.,1.)),0.,0.91);vec3 col=vec3(0.055,0.13,0.38)*exp(-b2*8.5)*(0.45+0.55*c1)*0.48+mix(vec3(0.26,0.19,0.44),vec3(0.78,0.52,0.28),core*0.85+bulge*0.55)*exp(-b2*32.)*cl*(0.36+0.54*core)+mix(vec3(0.74,0.72,0.88),vec3(0.98,0.86,0.68),clamp(core*0.85+0.22,0.,1.))*(exp(-b2*102.)*0.46+bulge*0.68)*pow(cl,1.2);return mix(col,vec3(0.032,0.020,0.014)*(0.45+0.55*core),dustOcc)*0.45*smoothstep(0.005,0.14,d.y)*(1.-exp(-(1.-clamp(dot(d,uMoon),-1.,1.))*52.)*0.52*smoothstep(-0.04,0.08,uMoon.y))*night*(1.-uRain);}
void main(){
  vec2 ndc=vUv*2.-1.;vec3 rd=normalize(uFwd+uRight*(ndc.x*uAspect*uTanHalf)+uUp*(ndc.y*uTanHalf)),W0=vec3(uCamPos.x*0.001,max(uCamPos.y*0.001,0.02),uCamPos.z*0.001),P0=W0+vec3(0,Rg,0);
  float jit=ign(gl_FragCoord.xy),cT,cD;vec3 ccol,Lf,Tf,Lb,Tb;
  marchClouds(W0,rd,jit,ccol,cT,cD);
  float tPlanet=raySphere(P0,rd,Rg);marchAtmosphere(W0,rd,tPlanet>0.?tPlanet:max(raySphere(P0,rd,Rt),0.),cD,fract(jit+0.61803398875),Lf,Tf,Lb,Tb);
  float night=1.-smoothstep(-0.12,0.04,uSun.y);vec3 bg=vec3(0),sunAdd=vec3(0);
  if(night>0.005&&rd.y>-0.02){
    float md=max(dot(rd,uMoon),0.);bg+=(mix(vec3(0.012,0.030,0.068),vec3(0.003,0.008,0.024),pow(max(rd.y,0.),0.55))+uMoonCol*(pow(md,14.)*0.22+pow(md,80.)*0.40))*night;
    if(rd.y>0.&&cT>0.02){float dO=0.,gB=1.5;bg+=milkyWay(rd,dO,gB);float gD=exp(-gB*gB*18.),vis=night*(1.-uRain)*smoothstep(0.008,0.16,rd.y)*(1.-dO*0.68);bg+=(starLayer(rd,240.,0.26,0.22,mix(0.955,0.75,gD),1.25,2.2)+starLayer(rd,125.,0.20,0.26,mix(0.978,0.89,gD),2.15,2.8)+starLayer(rd,55.,0.14,0.32,mix(0.991,0.965,gD),3.20,3.4))*vis;}
    if(dot(rd,uMoon)>0.985&&uMoon.y>-0.04&&rd.y>-0.004){vec3 mR=normalize(cross(abs(uMoon.y)<0.99?vec3(0,1,0):vec3(1,0,0),uMoon)),mU=cross(uMoon,mR);vec2 mp=vec2(dot(rd,mR),dot(rd,mU))/0.022;float mr=length(mp),mE=(1.-smoothstep(0.93,1.04,mr))*smoothstep(-0.004,0.003,rd.y);if(mE>0.001){vec3 mn=normalize(mR*mp.x+mU*mp.y-uMoon*sqrt(max(1.-min(mr*mr,1.),0.))),ml=normalize(mix(uSun,normalize(-rd+vec3(0.32,0.18,0.14)),0.45));float nl=max(dot(mn,ml),0.),lom=nl/max(nl+max(dot(mn,-rd),0.05),0.08);bg=mix(bg,mix(vec3(0.78,0.82,0.80),vec3(0.34,0.38,0.44),smoothstep(0.42,0.68,fbm2(mp*2.4+vec2(1.7,-0.8))))*(vec3(1.2,1.25,1.35)*lom*2.6+vec3(0.05,0.09,0.16)),mE*night*smoothstep(-0.04,0.02,uMoon.y)*(1.-0.85*uRain));}}
  }
  if(tPlanet<0.&&uSun.y>-0.05){float ang=acos(clamp(dot(rd,uSun),-1.,1.)),R=0.0145;if(ang<R*1.35){float x=saturate(ang/R);sunAdd=uSunIllum*transmittanceToSun(P0,uSun)*65.*(1.-0.6*(1.-sqrt(max(0.,1.-x*x))))*(1.-smoothstep(0.90,1.10,ang/R))*(1.-0.88*uRain);}}
  vec3 col=Lf+dot(Tf,vec3(1./3.))*(ccol+cT*(Lb+dot(Tb,vec3(1./3.))*bg))+sunAdd*cT;
  fragColor=vec4(clamp(mix(col,vec3(0.12,0.15,0.20)*(0.06+0.94*smoothstep(-0.1,0.32,uSun.y)),uRain*0.65)+vec3(0.62,0.72,0.98)*uFlash,vec3(0.),vec3(20000.)),1.);
}`;

const RAIN_VS = `#version 300 es
precision highp float;layout(location=0)in vec3 aPos;uniform mat4 uVP;uniform vec3 uCamPos,uOff;uniform vec2 uWindDir;uniform float uWind;
void main(){float end=float(gl_VertexID&1);vec3 box=vec3(40.,20.,40.),wp=uCamPos+(fract((aPos-uOff)/box+0.5)-0.5)*box;wp.y+=end*0.38;wp.xz-=end*uWindDir*uWind*0.015;gl_Position=uVP*vec4(wp,1.);}`;
const RAIN_FS = `#version 300 es
precision highp float;uniform float uRain;out vec4 fragColor;void main(){fragColor=vec4(0.68,0.76,0.86,0.34*uRain);}`;
const POST_FS = `#version 300 es
precision highp float;in vec2 vUv;out vec4 fragColor;uniform sampler2D uColorTex;uniform vec2 uSunScreen;uniform vec3 uSunCol;uniform float uExposure,uGodRayStrength,uFlash;
void main(){vec3 col=texture(uColorTex,vUv).rgb;if(uGodRayStrength>0.005){vec2 d=(vUv-uSunScreen)*0.0425,uv=vUv;float dec=1.;vec3 sh=vec3(0);for(int i=0;i<20;i++){uv-=d;vec3 s=texture(uColorTex,clamp(uv,vec2(0.001),vec2(0.999))).rgb;sh+=s*smoothstep(1.2,4.5,dot(s,vec3(0.2126,0.7152,0.0722)))*dec;dec*=0.94;}col+=sh*(uGodRayStrength*0.032)*uSunCol;}vec3 x=(col+vec3(0.18,0.22,0.34)*uFlash)*uExposure;col=clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);vec2 q=vUv*2.-1.;fragColor=vec4(pow(max(col*(1.-dot(q,q)*0.09),vec3(0.)),vec3(1./2.2)),1.);}`;

const refractDeg = (deg: number) => (deg < -1.8 ? 0 : 1.02 / Math.tan(((deg + 10.3 / (deg + 5.11)) * Math.PI) / 180) / 60);
function celestialDir(out: Vec3, ha: number, dec: number, lat = (22 * Math.PI) / 180): number {
  const x = -Math.cos(dec) * Math.sin(ha), z = -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha));
  const deg = (Math.asin(clamp(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha), -1, 1)) * 180) / Math.PI;
  const alt = ((deg + refractDeg(deg)) * Math.PI) / 180, hl = Math.hypot(x, z) || 1, ca = Math.cos(alt);
  out[0] = (x / hl) * ca; out[1] = Math.sin(alt); out[2] = (z / hl) * ca;
  return deg;
}

export class ShadowMapRenderer {
  readonly gl: WebGL2RenderingContext; readonly size: number; readonly tex: WebGLTexture; readonly fbo: WebGLFramebuffer;
  lightVP: Float32Array = new Float32Array(16);
  constructor(gl: WebGL2RenderingContext, size = 2048) {
    this.gl = gl; this.size = size; this.tex = gl.createTexture()!; this.fbo = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  begin(lightDir: Vec3, center: Vec3, halfExtent = 60, depth = 160): Float32Array {
    const gl = this.gl; this.lightVP = buildLightVP(lightDir, center, halfExtent, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.size, this.size);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    return this.lightVP;
  }
  end(): void { this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null); }
  bind(u: Record<string, WebGLUniformLocation | null>, unit = 8): void {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.activeTexture(gl.TEXTURE0);
    if (u.uShadowMap) gl.uniform1i(u.uShadowMap, unit); if (u.uLVP) gl.uniformMatrix4fv(u.uLVP, false, this.lightVP); if (u.uShadowMapSize) gl.uniform1f(u.uShadowMapSize, this.size);
  }
  dispose(): void { this.gl.deleteTexture(this.tex); this.gl.deleteFramebuffer(this.fbo); }
}

export class SkySystem {
  readonly gl: WebGL2RenderingContext; readonly state: SkyState; readonly fsqVAO: WebGLVertexArrayObject; readonly isMobile: boolean;
  private pSky: GLProgram | null = null; private skyPending: Pending | null;
  private readonly pRain: GLProgram; private readonly pTrans: GLProgram; private readonly pMS: GLProgram; private readonly pIrr: GLProgram;
  private readonly rainVAO: WebGLVertexArrayObject; private readonly rainVB: WebGLBuffer; private readonly rainCount: number;
  private readonly parallel: { COMPLETION_STATUS_KHR: number } | null; private readonly unit: number; private readonly useFloat: boolean;
  private readonly noise2: WebGLTexture; private readonly noise3: WebGLTexture;
  private readonly shapeTex: WebGLTexture; private readonly detailTex: WebGLTexture; private readonly weatherTex: WebGLTexture; private readonly curlTex: WebGLTexture;
  private readonly transTex: WebGLTexture; private readonly transFB: WebGLFramebuffer; private readonly msTex: WebGLTexture; private readonly msFB: WebGLFramebuffer; private readonly irrTex: WebGLTexture; private readonly irrFB: WebGLFramebuffer;
  private readonly shapeRes: number; private readonly detailRes: number;
  private lastHazeKey = -1; private lastSunKey = "";
  private readonly drift2: Vec2 = [0, 0]; private readonly drift3: Vec2 = [0, 0]; private readonly windOff: Vec3 = [0, 0, 0]; private readonly rainOff: Vec3 = [0, 0, 0];

  constructor(gl: WebGL2RenderingContext, options: SkyOptions = {}) {
    this.gl = gl; const mob = options.isMobile ?? isMobileDevice(), wind = options.wind ?? 6.5;
    this.isMobile = mob; this.useFloat = Boolean(gl.getExtension("EXT_color_buffer_float")); this.unit = options.noiseUnit ?? 12;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile"); this.shapeRes = mob ? 64 : 128; this.detailRes = mob ? 32 : 64;
    this.state = { hour: options.hour ?? 13.5, preset: options.preset ?? "day", wind, windAngle: options.windAngle ?? 0.55, storm: options.storm ?? false, paused: false, raytrace: options.raytrace ?? false, time: 0, rain: 0, flash: 0, turb: 0.017 + 0.0022 * Math.exp(wind * 0.115), haze: 0.72, coverage: 0.5, sunFlat: 1, sun: [0, 0.5, 0.8], moon: [0, -0.5, -0.8] };
    this.fsqVAO = gl.createVertexArray()!; this.noise2 = this.makeNoise(gl.TEXTURE_2D, 256, this.unit); this.noise3 = this.makeNoise(gl.TEXTURE_3D, 64, this.unit + 1);
    this.pTrans = makeProgram(gl, FSQ_VS, FS_TRANS_LUT); this.pMS = makeProgram(gl, FSQ_VS, FS_MS_LUT); this.pIrr = makeProgram(gl, FSQ_VS, FS_IRR_LUT);
    this.skyPending = startProgram(gl, FSQ_VS, VOL_SKY_FS); this.pRain = makeProgram(gl, RAIN_VS, RAIN_FS);
    this.transTex = this.makeTex2D(256, 64, true, gl.LINEAR, gl.CLAMP_TO_EDGE); this.transFB = this.makeFBO(this.transTex);
    this.msTex = this.makeTex2D(32, 32, true, gl.LINEAR, gl.CLAMP_TO_EDGE); this.msFB = this.makeFBO(this.msTex);
    this.irrTex = this.makeTex2D(2, 1, true, gl.NEAREST, gl.CLAMP_TO_EDGE); this.irrFB = this.makeFBO(this.irrTex);
    this.shapeTex = this.makeTex3D(this.shapeRes); this.detailTex = this.makeTex3D(this.detailRes);
    const wSz = mob ? 256 : 512; this.weatherTex = this.makeTex2D(wSz, wSz, false, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); this.curlTex = this.makeTex2D(128, 128, true, gl.LINEAR, gl.REPEAT);
    this.bakeCloudTextures(wSz);

    const n = mob ? 1800 : 4200, data = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = Math.random() * 40 - 20, y = Math.random() * 20, z = Math.random() * 40 - 20; data.set([x, y, z, x, y, z], i * 6); }
    this.rainVAO = gl.createVertexArray()!; this.rainVB = gl.createBuffer()!; this.rainCount = n * 2;
    gl.bindVertexArray(this.rainVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.rainVB); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    if (options.preset) this.setPreset(options.preset); else this.setHour(this.state.hour);
  }

  private makeTex2D(w: number, h: number, hdr: boolean, minF: number, wrap: number): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!, uH = hdr && this.useFloat; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, uH ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, uH ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minF); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, minF === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }
  private makeTex3D(sz: number): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, sz, sz, sz, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    return t;
  }
  private makeFBO(tex: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl, fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return fb;
  }
  private bakeCloudTextures(wSz: number): void {
    const gl = this.gl, pS = makeProgram(gl, FSQ_VS, FS_BAKE_SHAPE), pD = makeProgram(gl, FSQ_VS, FS_BAKE_DETAIL), pW = makeProgram(gl, FSQ_VS, FS_BAKE_WEATHER), pC = makeProgram(gl, FSQ_VS, FS_BAKE_CURL), fb = gl.createFramebuffer()!;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const bake3D = (prog: GLProgram, tex: WebGLTexture, res: number) => {
      gl.viewport(0, 0, res, res); gl.useProgram(prog.p); gl.uniform1f(prog.u.uSize, res);
      for (let z = 0; z < res; z++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, z); gl.uniform1f(prog.u.uLayer, z); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      gl.bindTexture(gl.TEXTURE_3D, tex); gl.generateMipmap(gl.TEXTURE_3D);
    };
    bake3D(pS, this.shapeTex, this.shapeRes); bake3D(pD, this.detailTex, this.detailRes);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.weatherTex, 0); gl.viewport(0, 0, wSz, wSz); gl.useProgram(pW.p); gl.uniform1f(pW.u.uSize, wSz); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindTexture(gl.TEXTURE_2D, this.weatherTex); gl.generateMipmap(gl.TEXTURE_2D);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.curlTex, 0); gl.viewport(0, 0, 128, 128); gl.useProgram(pC.p); gl.uniform1f(pC.u.uSize, 128); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); [pS, pD, pW, pC].forEach(x => gl.deleteProgram(x.p));
  }
  private updateAtmosphereLUTs(): void {
    const gl = this.gl, haze = Number(this.state.haze.toFixed(2)), sunKey = this.state.sun.map(v => v.toFixed(3)).join(",") + "|" + haze;
    if (haze !== this.lastHazeKey) {
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.transFB); gl.viewport(0, 0, 256, 64); gl.useProgram(this.pTrans.p); gl.uniform1f(this.pTrans.u.uHaze, haze); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFB); gl.viewport(0, 0, 32, 32); gl.useProgram(this.pMS.p); gl.uniform1f(this.pMS.u.uHaze, haze);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.transTex); gl.uniform1i(this.pMS.u.uTransLUT, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.lastHazeKey = haze;
    }
    if (sunKey !== this.lastSunKey) {
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.irrFB); gl.viewport(0, 0, 2, 1); gl.useProgram(this.pIrr.p);
      gl.uniform1f(this.pIrr.u.uHaze, haze); gl.uniform3fv(this.pIrr.u.uSunDir, this.state.sun); gl.uniform3f(this.pIrr.u.uSunIllum, 10, 9.8, 9.4);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.transTex); gl.uniform1i(this.pIrr.u.uTransLUT, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.msTex); gl.uniform1i(this.pIrr.u.uMSLUT, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.lastSunKey = sunKey;
    }
  }
  private makeNoise(target: number, size: number, unit: number): WebGLTexture {
    const gl = this.gl, is3D = target === gl.TEXTURE_3D, data = new Uint8Array(size ** (is3D ? 3 : 2));
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 256) | 0;
    const tex = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (is3D) gl.texImage3D(target, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data); else gl.texImage2D(target, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, ...(is3D ? [gl.TEXTURE_WRAP_R] : [])].forEach(k => gl.texParameteri(target, k, gl.REPEAT));
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0);
    return tex;
  }
  private readyProgram(): GLProgram | null {
    if (this.skyPending && (!this.parallel || this.gl.getProgramParameter(this.skyPending.p, this.parallel.COMPLETION_STATUS_KHR))) {
      this.pSky = finishProgram(this.gl, this.skyPending); this.skyPending = null;
    }
    return this.pSky;
  }
  get isReady(): boolean { return this.readyProgram() !== null; }
  getRecommendedPixelRatio(): number { return Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5); }

  setPreset(preset: SkyPreset): void {
    this.state.preset = preset;
    if (preset === "day") { this.state.haze = 0.65; this.state.coverage = 0.48; this.setHour(13.5); }
    else if (preset === "sunset") { this.state.haze = 1.35; this.state.coverage = 0.54; this.setHour(17.85); }
    else { this.state.haze = 0.5; this.state.coverage = 0.42; this.setHour(0); }
  }
  setHour(hour: number): void {
    const h = ((hour % 24) + 24) % 24; this.state.hour = h;
    const ha = ((h - 12) * Math.PI) / 12, sunDeg = celestialDir(this.state.sun, ha, 0.06);
    celestialDir(this.state.moon, ha + Math.PI, -0.78);
    this.state.sunFlat = sunDeg > -1.2 && sunDeg < 15 ? clamp(1 + (refractDeg(sunDeg + 0.25) - refractDeg(sunDeg - 0.25)) / 0.5, 0.74, 1) : 1;
    const sy = this.state.sun[1];
    this.state.preset = sy > 0.22 ? "day" : sy > -0.08 ? "sunset" : "midnight";
    this.state.haze = sy > 0.22 ? 0.65 : sy > -0.08 ? 1.25 : 0.5;
  }
  setWind(wind: number, windAngle?: number): void { this.state.wind = wind; if (windAngle !== undefined) this.state.windAngle = windAngle; this.state.turb = 0.017 + 0.0022 * Math.exp(wind * 0.115); }
  setStorm(enabled: boolean): void { this.state.storm = enabled; }
  getAlignedYaw(): number { const l = this.state.sun[1] > -0.05 ? this.state.sun : this.state.moon; return Math.atan2(-l[0], -l[2]); }
  private mornEve(): Vec2 { const h = this.state.hour; return [Math.exp(-(((h - 7.2) / 2.1) ** 2)), Math.exp(-(((h - 17.65) / 1.55) ** 2))]; }
  getExposure(): number { const [m, e] = this.mornEve(); return lerp(1.85, 0.8, smoothstep(-0.1, 0.24, this.state.sun[1])) + m * 0.1 + e * 0.16; }

  private calcSunMoon(): { sunC: Vec3; moonC: Vec3; m: number; e: number } {
    const s = this.state, [morn, eve] = this.mornEve(), sy = s.sun[1], m = morn * smoothstep(-0.08, 0.34, sy), e = eve * smoothstep(-0.14, 0.32, sy), cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364)), bm = s.turb * (1 + 0.35 * m + 0.65 * e), k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm], wM = [1.16, 1.02, 0.88], wE = [1.52, 1.28, 0.88];
    const sunC = ext.map((x, i) => Math.exp(-x * am) * lerp(lerp(1, wM[i], m * 0.55), wE[i], e * 0.82) * k) as Vec3;
    const mk = 0.34 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, sy)) * (1 - 0.78 * s.rain);
    return { sunC, moonC: [0.58 * mk, 0.74 * mk, mk], m, e };
  }

  getLighting(shadowCenter: Vec3 = [0, 0, 0], shadowExtent = 60): SkyLighting {
    const s = this.state, { sunC, moonC } = this.calcSunMoon(), isDay = s.sun[1] > -0.03, dayF = smoothstep(-0.1, 0.28, s.sun[1]), mainDir: Vec3 = isDay ? [...s.sun] : [...s.moon];
    return { isDay, mainDir, mainColor: isDay ? sunC : moonC, mainIntensity: isDay ? lerp(0.8, 3.1, dayF) : 1.4, skyAmbient: [lerp(0.05, 0.32, dayF) * (1 - 0.35 * s.rain), lerp(0.08, 0.48, dayF) * (1 - 0.3 * s.rain), lerp(0.16, 0.74, dayF) * (1 - 0.25 * s.rain)], groundAmbient: [lerp(0.02, 0.1, dayF), lerp(0.03, 0.12, dayF), lerp(0.02, 0.07, dayF)], flashColor: [0.68, 0.78, 1], flashIntensity: s.flash, lightVP: buildLightVP(mainDir, shadowCenter, shadowExtent, 160) };
  }

  update(dt: number, onLightning?: (distM: number) => void): void {
    const s = this.state, d = Math.min(dt, 0.05);
    if (!s.paused) {
      s.time += d;
      const wx = Math.cos(s.windAngle), wz = Math.sin(s.windAngle);
      const v2 = (0.016 + 0.0032 * s.wind) * d, v3 = (22 + 4.2 * s.wind) * d, volSpd = (0.05 + 0.028 * s.wind) * d;
      this.drift2[0] += wx * v2; this.drift2[1] += wz * v2;
      this.drift3[0] += wx * v3; this.drift3[1] += wz * v3;
      this.windOff[0] += wx * volSpd; this.windOff[2] += wz * volSpd;
      this.rainOff[0] = (this.rainOff[0] - wx * s.wind * 0.45 * d) % 40; this.rainOff[1] = (this.rainOff[1] + 16 * d) % 20; this.rainOff[2] = (this.rainOff[2] - wz * s.wind * 0.45 * d) % 40;
    }
    s.rain += ((s.storm ? 1 : 0) - s.rain) * Math.min(d * 0.65, 1);
    if (!s.storm && s.rain < 0.004) s.rain = 0;
    s.flash *= Math.exp(-9 * d);
    if (s.storm && !s.paused && Math.random() < d * 0.14) { s.flash = 0.95; onLightning?.(500 + Math.random() * 1800); }
  }

  applyAtmosphereUniforms(u: Record<string, WebGLUniformLocation | null>, camPos: Vec3): void {
    const gl = this.gl, s = this.state, { sunC, moonC, m, e } = this.calcSunMoon();
    gl.uniform3fv(u.uSunCol, sunC); gl.uniform3fv(u.uMoonCol, moonC); gl.uniform1f(u.uMorn, m); gl.uniform1f(u.uEve, e);
    gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uMoon, s.moon); gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uHour, s.hour); gl.uniform1f(u.uRain, s.rain); gl.uniform1f(u.uFlash, s.flash);
    gl.uniform1f(u.uTurb, s.turb); gl.uniform1f(u.uWind, s.wind); gl.uniform1f(u.uSunFlat, s.sunFlat);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle)); gl.uniform2fv(u.uDrift2, this.drift2); gl.uniform2fv(u.uDrift3, this.drift3);
    gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(gl.TEXTURE_2D, this.noise2);
    gl.activeTexture(gl.TEXTURE0 + this.unit + 1); gl.bindTexture(gl.TEXTURE_3D, this.noise3); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uNoise2, this.unit); gl.uniform1i(u.uNoise3, this.unit + 1);
  }

  renderSky(cam: CameraBasis): void {
    const gl = this.gl, prog = this.readyProgram();
    if (!prog) { gl.clearBufferfv(gl.COLOR, 0, [0.35, 0.52, 0.75, 1]); return; }
    const _h = Number(this.state.haze.toFixed(2)), _sk = this.state.sun.map(v => v.toFixed(3)).join(",") + "|" + _h;
    if (_h !== this.lastHazeKey || _sk !== this.lastSunKey) {
      const prevFB = gl.getParameter(gl.FRAMEBUFFER_BINDING), prevVP = gl.getParameter(gl.VIEWPORT);
      this.updateAtmosphereLUTs(); gl.bindFramebuffer(gl.FRAMEBUFFER, prevFB); gl.viewport(prevVP[0], prevVP[1], prevVP[2], prevVP[3]);
    }
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO); gl.useProgram(prog.p);
    const u = prog.u, s = this.state, mk = 0.34 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, s.sun[1])) * (1 - 0.78 * s.rain);
    gl.uniform3fv(u.uFwd, cam.fwd); gl.uniform3fv(u.uRight, cam.right); gl.uniform3fv(u.uUp, cam.up); gl.uniform3fv(u.uCamPos, cam.pos);
    gl.uniform1f(u.uTanHalf, cam.tanHalf); gl.uniform1f(u.uAspect, cam.aspect); gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uMoon, s.moon);
    gl.uniform3f(u.uSunIllum, 10, 9.8, 9.4); gl.uniform3f(u.uMoonCol, 0.58 * mk, 0.74 * mk, mk); gl.uniform1f(u.uHaze, s.haze);
    gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uRain, s.rain); gl.uniform1f(u.uFlash, s.flash); gl.uniform1f(u.uSunFlat, s.sunFlat);
    gl.uniform1f(u.uCloudBottom, 1.5); gl.uniform1f(u.uCloudTop, 4.4); gl.uniform1f(u.uCoverage, s.coverage); gl.uniform1f(u.uCloudDensity, 0.19);
    gl.uniform1f(u.uAmbient, s.preset === "midnight" ? 1.2 : 1.85); gl.uniform3fv(u.uWindOff, this.windOff); gl.uniform3f(u.uWindDir3, Math.cos(s.windAngle), 0, Math.sin(s.windAngle));
    gl.uniform1i(u.uCloudSteps, this.isMobile ? 16 : 24); gl.uniform1i(u.uLightSteps, this.isMobile ? 2 : 3); gl.uniform1i(u.uAtmoSteps, this.isMobile ? 8 : 12);
    gl.uniform1f(u.uShapeRes, this.shapeRes); gl.uniform1f(u.uDetailRes, this.detailRes);
    const bind = (i: number, tgt: number, t: WebGLTexture, loc: WebGLUniformLocation | null) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(tgt, t); gl.uniform1i(loc, i); };
    bind(0, gl.TEXTURE_2D, this.transTex, u.uTransLUT); bind(1, gl.TEXTURE_2D, this.msTex, u.uMSLUT); bind(2, gl.TEXTURE_2D, this.irrTex, u.uIrr);
    bind(3, gl.TEXTURE_3D, this.shapeTex, u.uShapeTex); bind(4, gl.TEXTURE_3D, this.detailTex, u.uDetailTex); bind(5, gl.TEXTURE_2D, this.weatherTex, u.uWeatherTex);
    bind(6, gl.TEXTURE_2D, this.curlTex, u.uCurlTex); bind(7, gl.TEXTURE_2D, this.noise2, u.uNoise2); bind(8, gl.TEXTURE_3D, this.noise3, u.uNoise3);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true);
  }

  renderRain(cam: CameraBasis, matVP: Float32Array): void {
    const s = this.state; if (s.rain <= 0.01) return;
    const gl = this.gl, u = this.pRain.u, o = this.rainOff, c = cam.pos;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.useProgram(this.pRain.p);
    gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform3fv(u.uCamPos, c); gl.uniform3f(u.uOff, (o[0] + c[0]) % 40, (o[1] + c[1]) % 20, (o[2] + c[2]) % 40);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle)); gl.uniform1f(u.uWind, s.wind); gl.uniform1f(u.uRain, s.rain);
    gl.bindVertexArray(this.rainVAO); gl.drawArrays(gl.LINES, 0, this.rainCount); gl.depthMask(true); gl.disable(gl.BLEND);
  }

  reset(): void { this.state.storm = false; this.state.paused = false; this.state.rain = 0; this.state.flash = 0; this.setWind(6.5, 0.55); this.setPreset("day"); }

  dispose(): void {
    const gl = this.gl;
    if (this.skyPending) { gl.deleteShader(this.skyPending.vs); gl.deleteShader(this.skyPending.fs); gl.deleteProgram(this.skyPending.p); }
    if (this.pSky) gl.deleteProgram(this.pSky.p);
    [this.pRain, this.pTrans, this.pMS, this.pIrr].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.rainVAO); gl.deleteBuffer(this.rainVB);
    [this.noise2, this.noise3, this.shapeTex, this.detailTex, this.weatherTex, this.curlTex, this.transTex, this.msTex, this.irrTex].forEach(t => gl.deleteTexture(t));
    [this.transFB, this.msFB, this.irrFB].forEach(fb => gl.deleteFramebuffer(fb));
  }
}

export class SkyRenderer {
  readonly gl: WebGL2RenderingContext; readonly sky: SkySystem; readonly shadows: ShadowMapRenderer;
  private readonly pPost: GLProgram; private readonly fbo: WebGLFramebuffer; private readonly colorTex: WebGLTexture; private readonly depthRb: WebGLRenderbuffer; private readonly useFloat: boolean;
  private width = 0; private height = 0;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, shadowSize?: number) {
    this.gl = gl; this.sky = sky; this.shadows = new ShadowMapRenderer(gl, shadowSize ?? (sky.isMobile ? 1024 : 2048));
    this.useFloat = Boolean(gl.getExtension("EXT_color_buffer_float")); this.pPost = makeProgram(gl, FSQ_VS, POST_FS);
    this.fbo = gl.createFramebuffer()!; this.colorTex = gl.createTexture()!; this.depthRb = gl.createRenderbuffer()!;
  }
  resize(width: number, height: number): void {
    const w = Math.max(1, width | 0), h = Math.max(1, height | 0); if (w === this.width && h === this.height) return;
    this.width = w; this.height = h; const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, this.useFloat ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, this.useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depthRb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depthRb); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  beginScene(cam: CameraBasis): void {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.width, this.height);
    gl.clear(gl.DEPTH_BUFFER_BIT); this.sky.renderSky(cam); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
  }
  endScene(cam: CameraBasis, matVP: Float32Array, godRayStrength = 0.65): void {
    const gl = this.gl; this.sky.renderRain(cam, matVP);
    const s = this.sky.state.sun, fDot = s[0] * cam.fwd[0] + s[1] * cam.fwd[1] + s[2] * cam.fwd[2];
    const rDot = s[0] * cam.right[0] + s[1] * cam.right[1] + s[2] * cam.right[2], uDot = s[0] * cam.up[0] + s[1] * cam.up[1] + s[2] * cam.up[2];
    const sx = fDot > 0.05 ? 0.5 + 0.5 * (rDot / (fDot * cam.tanHalf * cam.aspect)) : 0.5, sy = fDot > 0.05 ? 0.5 + 0.5 * (uDot / (fDot * cam.tanHalf)) : 0.5;
    const facingSun = smoothstep(0.1, 0.75, fDot) * smoothstep(-0.04, 0.12, s[1]) * (1 - this.sky.state.rain * 0.85);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND); gl.useProgram(this.pPost.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.colorTex); gl.uniform1i(this.pPost.u.uColorTex, 0);
    gl.uniform2f(this.pPost.u.uSunScreen, sx, sy); gl.uniform3fv(this.pPost.u.uSunCol, this.sky.getLighting(cam.pos).mainColor);
    gl.uniform1f(this.pPost.u.uExposure, this.sky.getExposure()); gl.uniform1f(this.pPost.u.uGodRayStrength, godRayStrength * facingSun); gl.uniform1f(this.pPost.u.uFlash, this.sky.state.flash);
    gl.bindVertexArray(this.sky.fsqVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);
  }
  dispose(): void {
    const gl = this.gl; this.shadows.dispose(); gl.deleteProgram(this.pPost.p); gl.deleteFramebuffer(this.fbo); gl.deleteTexture(this.colorTex); gl.deleteRenderbuffer(this.depthRb);
  }
}
