import { CameraBasis, FSQ_VS, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec2, Vec3, clamp, lerp, makeProgram } from "./sky";

export interface FBO { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number; }
export interface SandOptions { isMobile?: boolean; landSize?: number; landN?: number; }
export interface SandParams {
  hour?: number; wind?: number; windAngle?: number; grainUm?: number; ironPct?: number;
  moisture?: number; pol?: boolean; snd?: boolean; paused?: boolean;
}
export interface SandMetrics {
  uStar: number; uStarT: number; fluxKg: number; fluxNorm: number;
  rippleLambda: number; reposeDeg: number; roughSig: number;
}
export interface SandState {
  wind: number; grainUm: number; ironPct: number; moisture: number; pol: boolean; snd: boolean;
  drift: number; footOriginX: number; footOriginZ: number; uStar: number; uStarT: number;
  fluxKg: number; fluxNorm: number; rippleLambda: number; reposeDeg: number; tanRepose: number;
  roughSig: number; albedoLight: Vec3; albedoDark: Vec3;
}
interface Stamp { wx: number; wz: number; rad: number; depth: number; ang: number; asp: number; rim: number; }

const G = 9.81, TAU = 6.28318530718, RHO_P = 2650, RHO_A = 1.18, PATCH = 36;

const makeRng = (seed: number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

const km = (k: number, s: number) => { const r = k / Math.max(s, 1e-4); return clamp(1 + r - Math.sqrt(r * r + 2 * r), 0.02, 0.98); };

const shaders = (simN: number, texelM: number, shSteps: number) => {
  const swash = `float swashH(vec2 p,float t){return 0.08+0.075*sin(t*1.45+p.x*0.025+p.y*0.022)+0.035*sin(t*0.85-p.x*0.018+p.y*0.031);}`;
  const landFn = `vec4 landFast(sampler2D t,vec2 p,float sz){vec2 u=p/sz+0.5;return(u.x<=0.002||u.x>=0.998||u.y<=0.002||u.y>=0.998)?vec4(-58.,0.,0.,2.2):textureLod(t,u,0.);}`;

  return {
    FOOT_FS: `#version 300 es
precision highp float;
uniform sampler2D uIn,uLand;uniform vec2 uShift,uFootOrigin,uAdvect;
uniform vec4 uStamp[8],uStampMeta[8];uniform int uStampCount;
uniform float uDiffuse,uTanRepose,uHasLand,uLandSize,uTime;
in vec2 vUv;out vec4 fragColor;
${swash}
vec4 sc(vec2 u){return(u.x<0.004||u.x>0.996||u.y<0.004||u.y>0.996)?vec4(0.):texture(uIn,u);}
void main(){const float d=1./${simN}.0,dx=${texelM.toFixed(5)};vec2 bu=vUv+uShift-uAdvect;vec4 s=sc(bu);
float hC=s.r,hL=sc(bu+vec2(-d,0.)).r,hR=sc(bu+vec2(d,0.)).r,hD=sc(bu+vec2(0.,-d)).r,hU=sc(bu+vec2(0.,d)).r;
float md=uTanRepose*dx,dL=hL-hC,dR=hR-hC,dD=hD-hC,dU=hU-hC;
float sl=sign(dL)*max(abs(dL)-md,0.)+sign(dR)*max(abs(dR)-md,0.)+sign(dD)*max(abs(dD)-md,0.)+sign(dU)*max(abs(dU)-md,0.);
float h=(hC+uDiffuse*((hL+hR+hD+hU)-4.*hC)+0.18*sl)*(1.-min(uDiffuse*0.035,0.015));
float fr=s.g*(1.-min(0.0008+uDiffuse*0.04,0.02));
if(uHasLand>0.5){vec2 wp=(vUv-0.5)*${PATCH}.0+uFootOrigin;vec2 lu=wp/uLandSize+0.5;
if(lu.x>0.002&&lu.x<0.998&&lu.y>0.002&&lu.y<0.998){float lh=textureLod(uLand,lu,0.).r,sw=swashH(wp,uTime);float wash=smoothstep(sw-0.06,sw+0.26,lh);h*=mix(0.84,1.,wash);fr*=mix(0.82,1.,wash);}}
for(int i=0;i<8;i++){if(i>=uStampCount)break;vec4 st=uStamp[i],mt=uStampMeta[i];vec2 rel=vUv-st.xy;
vec2 rt=vec2(rel.x*mt.x+rel.y*mt.y,-rel.x*mt.y+rel.y*mt.x);rt.x/=max(mt.z,0.25);float ds=length(rt)/max(st.z,1e-4);
if(ds<1.85){float core=exp(-pow(ds*1.15,4.)),rim=exp(-pow((ds-1.18)/0.34,2.))*mt.w;h=clamp(h+(-core+rim)*st.w,-0.32,0.18);fr=clamp(fr+max(core,rim*0.75)*0.85,0.,1.);}}
float rm=smoothstep(0.49,0.34,length(vUv-0.5));fragColor=vec4(h*rm,fr*rm,s.b,s.a);}`,

    FOOT_NORM_FS: `#version 300 es
precision highp float;
uniform sampler2D uIn;in vec2 vUv;out vec4 fragColor;
void main(){const float d=1./${simN}.0,e=${(2 * texelM).toFixed(5)};vec4 s=texture(uIn,vUv);
s.b=(texture(uIn,vUv+vec2(d,0.)).r-texture(uIn,vUv-vec2(d,0.)).r)/e;
s.a=(texture(uIn,vUv+vec2(0.,d)).r-texture(uIn,vUv-vec2(0.,d)).r)/e;fragColor=s;}`,

    LAND_VS: `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;
uniform mat4 uVP;uniform sampler2D uLand,uFoot;uniform vec2 uGridCenter,uFootOrigin;uniform float uLandSize;
out vec3 vW;out vec2 vP;
${landFn}
void main(){vec2 p=aPos.xz+uGridCenter;vP=p;float r=length(aPos.xz);float h=landFast(uLand,p,uLandSize).r;
vec2 fu=(p-uFootOrigin)/${PATCH}.0+0.5;if(fu.x>0.&&fu.x<1.&&fu.y>0.&&fu.y<1.)h+=textureLod(uFoot,fu,0.).r*smoothstep(0.47,0.30,length(fu-0.5));
vec3 q=vec3(p.x,h-r*r/(2.*6371000.),p.y);vW=q;gl_Position=uVP*vec4(q,1.);}`,

    LAND_FS: `#version 300 es
${SKY_COMMON_GLSL}
uniform sampler2D uLand,uMeta,uFoot;uniform vec2 uFootOrigin;uniform vec3 uAlbL,uAlbD;
uniform float uLandSize,uHasMeta,uRoughSig,uRippleK,uGrainScale,uMoisture,uPolarize,uFlux,uDrift;
in vec3 vW;in vec2 vP;out vec4 fragColor;
${swash}
${landFn}
vec2 fresQ(float c){c=clamp(c,0.,1.);float ct=sqrt(max(1.-(1.-c*c)/2.3839,0.)),rs=(c-1.544*ct)/max(c+1.544*ct,1e-5),rp=(1.544*c-ct)/max(1.544*c+ct,1e-5);return vec2(rs*rs,rp*rp);}
float oren(vec3 n,vec3 l,vec3 v,float sig){float nl=max(dot(n,l),0.),nv=max(dot(n,v),0.04),s2=sig*sig,A=1.-0.5*s2/(s2+0.33),B=0.45*s2/(s2+0.09);
vec3 lp=l-n*nl,vp=v-n*nv;float cp=dot(lp,vp)/max(length(lp)*length(vp),1e-4),sA=sqrt(max(1.-min(nl,nv)*min(nl,nv),0.)),tB=sqrt(max(1.-max(nl,nv)*max(nl,nv),0.))/max(max(nl,nv),0.04);return nl*(A+B*max(0.,cp)*sA*tB);}
vec3 meadowCol(vec2 p,float h,float bt){
  vec3 c=mix(vec3(0.055,0.165,0.035),vec3(0.145,0.305,0.058),noise(p*0.025)*0.65+noise(p*0.12)*0.35);
  c=mix(c,vec3(0.22,0.33,0.072),smoothstep(0.55,0.85,noise(p*0.045+5.1))*0.5)*(0.84+0.28*noise(p*0.65));
  return mix(c,vec3(0.24,0.31,0.11),(1.-smoothstep(bt,bt+3.2,h))*0.45);
}
void main(){
  vec2 p=vP;vec4 ld=landFast(uLand,p,uLandSize);float h=ld.r,bt=ld.a;vec2 slope=ld.gb;float sLen=length(slope);
  vec4 meta=uHasMeta>0.5?landFast(uMeta,p,uLandSize):vec4(0.);float canAO=meta.r,pathM=meta.g;
  float px=max(length(fwidth(p)),0.002),near=1.-smoothstep(0.006,0.05,px);
  float swH=swashH(p,uTime),wetZ=clamp((1.-smoothstep(swH-0.05,swH+0.68,h))+uRain*0.55,0.,1.);
  float grassW=smoothstep(bt-0.35,bt+1.05,h),rockW=smoothstep(0.56,0.96,sLen)*smoothstep(bt+1.5,bt+8.,h),sandW=1.-grassW;
  vec2 fu=(p-uFootOrigin)/${PATCH}.0+0.5;float fMask=0.;vec4 fC=vec4(0.);
  if(fu.x>0.&&fu.x<1.&&fu.y>0.&&fu.y<1.){fMask=smoothstep(0.47,0.30,length(fu-0.5));fC=texture(uFoot,fu)*fMask;slope+=fC.ba*1.25*(sandW+pathM*0.6);}
  if(sandW>0.01){
    float ripF=(1.-smoothstep(0.012,0.08,px))*sandW*(1.-wetZ*0.85);
    if(ripF>0.01){vec2 defW=normalize(uWindDir+slope*0.3);float rPh=dot(p,defW)*uRippleK+noise(p*1.1)*5.5;slope+=defW*(cos(rPh)+0.38*cos(2.*rPh-0.3))*0.11*ripF;}
    if(near>0.01)slope+=(vec2(noise(p*135.*uGrainScale),noise(p*135.*uGrainScale+19.7))-0.5)*0.22*near*sandW*(1.-wetZ*0.7);
  }
  if(grassW>0.01&&px<0.25)slope+=(vec2(noise(p*14.),noise(p*14.+41.3))-0.5)*0.34*(1.-smoothstep(0.04,0.25,px))*grassW;
  if(rockW>0.01)slope+=(vec2(noise(p*2.4),noise(p*2.4+13.2))-0.5)*0.52*rockW;

  vec3 n=normalize(vec3(-slope.x,1.,-slope.y)),cv=uCamPos-vW;float dist=length(cv);vec3 v=cv/max(dist,1e-4);
  bool sUp=uSun.y>-0.03;vec3 L=sUp?uSun:uMoon,E=sUp?sunColor()*3.15:moonColor()*2.25;

  float sh=1.,t=1.6;
  if(L.y>0.005){
    for(int i=0;i<${shSteps};i++){
      vec3 q=vec3(p.x,h+fC.r,p.y)+L*t;
      if(q.y>94.)break;
      sh=min(sh,smoothstep(-0.008,0.024,(q.y-landFast(uLand,q.xz,uLandSize).r)/t));
      if(sh<=0.01)break;
      t*=1.46;
    }
  }
  if(fMask>0.01){float hN=texture(uFoot,clamp(fu+L.xz*(0.28/${PATCH}.0),0.,1.)).r*fMask;sh*=mix(1.,smoothstep(-0.06,0.02,(fC.r+L.y*0.28)-hN),0.85);}

  vec3 sandC=vec3(0.);
  if(sandW>0.01){
    float mV=noise(p*0.028)*0.55+noise(p*0.16)*0.30+noise(p*0.85)*0.15;
    sandC=mix(uAlbD,uAlbL,mV)*(1.+(near>0.01?(noise(p*52.*uGrainScale)-0.5)*0.16*near:0.));
    if(near>0.02)sandC=mix(sandC,vec3(0.42,0.39,0.35),smoothstep(0.78,0.92,noise(p*9.5))*smoothstep(0.55,0.85,noise(p*2.1+7.4))*0.32*near);
    sandC*=1.-clamp(fC.g*(0.16+0.26*max(wetZ,uMoisture)),0.,0.38);
    sandC=mix(sandC,pow(max(sandC,vec3(0.01)),vec3(1.52))*vec3(0.84,0.82,0.78),wetZ);
  }
  vec3 turfC=vec3(0.);
  if(grassW>0.01){
    turfC=mix(meadowCol(p,h,bt),vec3(0.21,0.16,0.08),smoothstep(0.54,0.84,noise(p*1.9))*canAO*0.48);
    if(pathM>0.01)turfC=mix(turfC,mix(vec3(0.46,0.38,0.26),vec3(0.62,0.54,0.38),noise(p*0.75)),pathM*0.78);
    turfC*=mix(1.,0.68,smoothstep(55.,12.,dist)*(1.-rockW)*(1.-(1.-smoothstep(bt,bt+3.2,h))*0.6)*(1.-pathM));
  }
  vec3 alb=mix(sandC,turfC,grassW);
  if(rockW>0.01){
    vec3 rockC=mix(vec3(0.15,0.16,0.15),vec3(0.30,0.29,0.26),noise(p*0.14+vec2(h*0.15,-h*0.12)));
    rockC=mix(rockC,vec3(0.11,0.20,0.07),smoothstep(0.68,0.92,n.y)*0.65);
    alb=mix(alb,rockC,rockW);
  }
  alb*=1.-uRain*0.18*grassW;

  float rough=mix(mix(uRoughSig,0.20,wetZ),0.64,grassW),diff=oren(n,L,v,rough);
  vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(n.x,0.16,n.z))),0.45);
  float ao=clamp(1.-smoothstep(0.,0.22,-fC.r)*0.45,0.35,1.)*(1.-canAO*0.56);
  vec3 col=alb*(E*diff*sh*(1.-canAO*0.46)+(amb*0.78+vec3(0.14,0.20,0.09)*E*max(L.y,0.)*0.16)*ao);

  if(sandW>0.05){
    vec3 hV=normalize(L+v);vec2 fr=fresQ(dot(n,v));float Fq=mix(0.5*(fr.x+fr.y),0.08*fr.x+0.92*fr.y,uPolarize);
    float fW=0.02+0.98*pow(1.-max(dot(n,v),0.),5.);
    vec3 rDir=reflect(-v,n);rDir.y=max(rDir.y,0.01);
    col+=(E*pow(max(dot(n,hV),0.),mix(24.,64.,wetZ))*mix(Fq*0.18,fW*1.15,wetZ)*sh+clearSky(normalize(rDir))*fW*wetZ*0.48)*sandW;
    if(near>0.02&&wetZ<0.55){
      vec2 cell=floor(p*(220.*uGrainScale));
      vec3 gn=normalize(n+(vec3(hash(cell),hash(cell+7.1),hash(cell+3.3))-0.5)*1.3);
      col+=E*pow(max(dot(gn,hV),0.),260.)*step(0.935,hash(cell+11.3))*near*sh*sandW*(1.-wetZ)*mix(1.8,0.85,uPolarize);
    }
    if(uFlux>0.02&&dist<95.&&wetZ<0.95){
      vec2 perp=vec2(-uWindDir.y,uWindDir.x),wc=vec2(dot(p,uWindDir)-uDrift,dot(p,perp));
      float stM=smoothstep(0.54,0.86,noise(wc*vec2(0.18,1.5))*0.6+noise(wc*vec2(0.45,3.8))*0.4)*sandW*(1.-wetZ)*(1.-smoothstep(18.,95.,dist));
      col=mix(col,uAlbL*(E*0.42*(0.35+0.65*sh)+amb*0.78),stM*uFlux*0.32);
    }
  }
  float fogD=mix(5200.,820.,clamp(uRain+uTurb*4.,0.,1.));
  col=mix(col,clearSky(normalize(vec3(-v.x,0.008,-v.z))),1.-exp(-pow(dist/fogD,1.4)));
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);
}`,

    SALT_VS: `#version 300 es
precision highp float;
layout(location=0)in vec3 aSeed;
uniform mat4 uVP;uniform sampler2D uLand;uniform vec2 uCenter,uWindDir;uniform float uTime,uDrift,uScale,uLandSize;
out float vAlpha;
${swash}
void main(){vec2 perp=vec2(-uWindDir.y,uWindDir.x);
vec2 p=mod(aSeed.xy*34.+uWindDir*uDrift*(0.7+0.65*aSeed.z)-uCenter,34.)-17.+uCenter;
p+=perp*sin(uTime*1.85+aSeed.y*42.)*0.24;vec2 lu=p/uLandSize+0.5;
if(lu.x<=0.003||lu.x>=0.997||lu.y<=0.003||lu.y>=0.997){gl_Position=vec4(2.,2.,2.,1.);return;}
vec4 ld=textureLod(uLand,lu,0.);float gh=ld.r,bt=ld.a,sw=swashH(p,uTime);
if(gh<sw+0.12||gh>bt+0.65){gl_Position=vec4(2.,2.,2.,1.);return;}
float hop=0.012-0.11*log(1.-aSeed.z*0.985),T=2.*sqrt(2.*hop/9.81),k=fract(uTime/T+aSeed.x*13.73);
vec4 clip=uVP*vec4(p.x,gh+4.*hop*k*(1.-k)+0.015,p.y,1.);gl_Position=clip;
float sz=uScale*0.006/max(clip.w,0.3);gl_PointSize=clamp(sz,1.,3.8);
vAlpha=min(sz,1.)*(1.-smoothstep(10.,17.,length(p-uCenter)))*smoothstep(bt+0.65,bt-0.15,gh);}`,

    SALT_FS: `#version 300 es
${SKY_COMMON_GLSL}
uniform vec3 uAlbL;in float vAlpha;out vec4 fragColor;
void main(){float d=length(gl_PointCoord-0.5);if(d>0.5)discard;
vec3 lit=uAlbL*(sunColor()*2.1+moonColor()*1.4+clearSky(vec3(0.,1.,0.))*0.70);
fragColor=vec4(lit,vAlpha*0.75*(1.-smoothstep(0.18,0.5,d)));}`
  };
};

export class SandSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly state: SandState;
  landSize: number;
  landN: number;

  private readonly simN: number;
  private readonly texelM: number;
  private readonly saltN: number;
  private readonly pFoot: GLProgram;
  private readonly pFootNorm: GLProgram;
  private readonly pLand: GLProgram;
  private readonly pSalt: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject;
  private readonly landMesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number };
  private readonly saltMesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; count: number };
  private readonly dummyTex: WebGLTexture;
  private footA: FBO;
  private footB: FBO;
  private readonly stamps: Stamp[] = [];
  private readonly stampBuf = new Float32Array(32);
  private readonly metaBuf = new Float32Array(32);
  private accum = 0;
  private strideAccum = 0;
  private stepSide = 1;
  private lastX = 0;
  private lastZ = 0;
  private hasLast = false;
  private actx: AudioContext | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: SandOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    const mob = options.isMobile ?? false;
    this.landSize = options.landSize ?? 1600;
    this.landN = options.landN ?? 1024;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      throw new Error("Half-float WebGL2 render targets required.");
    }
    gl.getExtension("OES_texture_float_linear");

    this.simN = mob ? 256 : 384;
    this.texelM = PATCH / this.simN;
    this.saltN = mob ? 8000 : 18000;
    this.state = {
      wind: sky.state.wind, grainUm: 220, ironPct: 0.75, moisture: 0.08, pol: false, snd: false,
      drift: 0, footOriginX: 0, footOriginZ: 0, uStar: 0.25, uStarT: 0.22, fluxKg: 0, fluxNorm: 0,
      rippleLambda: 0.16, reposeDeg: 33, tanRepose: 0.65, roughSig: 0.42,
      albedoLight: [0.84, 0.75, 0.56], albedoDark: [0.73, 0.61, 0.42]
    };

    const sh = shaders(this.simN, this.texelM, mob ? 8 : 12);
    this.pFoot = makeProgram(gl, FSQ_VS, sh.FOOT_FS);
    this.pFootNorm = makeProgram(gl, FSQ_VS, sh.FOOT_NORM_FS);
    this.pLand = makeProgram(gl, sh.LAND_VS, sh.LAND_FS);
    this.pSalt = makeProgram(gl, sh.SALT_VS, sh.SALT_FS);
    this.fsqVAO = gl.createVertexArray()!;
    this.landMesh = this.makeRadialMesh(mob ? 160 : 240);
    this.saltMesh = this.makeParticles(this.saltN);

    this.dummyTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);

    this.footA = this.makeFBO(this.simN);
    this.footB = this.makeFBO(this.simN);
    this.clearFootprints();
    this.updatePhysics();
  }

  get footTexture(): WebGLTexture { return this.footA.tex; }

  private makeFBO(n: number): FBO {
    const gl = this.gl, tex = gl.createTexture()!, fb = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, n, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w: n, h: n };
  }

  private makeRadialMesh(seg: number) {
    const gl = this.gl, rMin = 0.08, rMax = 1700, g = 1 + TAU / seg, rings = Math.ceil(Math.log(rMax / rMin) / Math.log(g)) + 1;
    const pos = new Float32Array((rings * seg + 1) * 3), idx = new Uint32Array((seg + (rings - 1) * seg * 2) * 3);
    let o = 3, k = 0;
    for (let j = 0; j < rings; j++) {
      const r = rMin * Math.pow(g, j);
      for (let i = 0; i < seg; i++) { const a = ((i + (j & 1) * 0.5) / seg) * TAU; pos[o++] = Math.cos(a) * r; pos[o++] = 0; pos[o++] = Math.sin(a) * r; }
    }
    for (let i = 0; i < seg; i++) { idx[k++] = 0; idx[k++] = 1 + ((i + 1) % seg); idx[k++] = 1 + i; }
    for (let j = 0; j < rings - 1; j++) {
      const a = 1 + j * seg, b = a + seg;
      for (let i = 0; i < seg; i++) {
        const i1 = (i + 1) % seg;
        if (j & 1) { idx[k++] = a + i; idx[k++] = b + i1; idx[k++] = b + i; idx[k++] = a + i; idx[k++] = a + i1; idx[k++] = b + i1; }
        else { idx[k++] = a + i; idx[k++] = a + i1; idx[k++] = b + i; idx[k++] = a + i1; idx[k++] = b + i1; idx[k++] = b + i; }
      }
    }
    const vao = gl.createVertexArray()!, vb = gl.createBuffer()!, ib = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vb, ib, count: idx.length };
  }

  private makeParticles(n: number) {
    const gl = this.gl, rand = makeRng(4219), d = new Float32Array(n * 3);
    for (let i = 0; i < d.length; i++) d[i] = rand();
    const vao = gl.createVertexArray()!, vb = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, vb, count: n };
  }

  clearFootprints(): void {
    const gl = this.gl;
    for (const f of [this.footA, this.footB]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb);
      gl.viewport(0, 0, f.w, f.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  updatePhysics(): void {
    const st = this.state, U = st.wind, d = st.grainUm * 1e-6, w = clamp(st.moisture + this.sky.state.rain * 0.5, 0, 1), fe = st.ironPct;
    const u0 = Math.sqrt(0.0123 * (((RHO_P - RHO_A) / RHO_A) * G * d + 3e-4 / (RHO_A * d)));
    st.uStarT = u0 * Math.sqrt(1 + 1.21 * Math.pow(w * 100, 0.68));
    let z0 = d / 30, uS = (0.41 * U) / Math.log(10 / z0);
    for (let i = 0; i < 3; i++) { z0 = d / 30 + (0.012 * Math.max(0, uS * uS - st.uStarT * st.uStarT)) / (2 * G); uS = (0.41 * U) / Math.log(10 / Math.max(z0, 1e-6)); }
    st.uStar = uS;
    st.fluxKg = uS > st.uStarT ? 2.61 * (RHO_A / G) * (uS - st.uStarT) * (uS + st.uStarT) ** 2 : 0;
    st.fluxNorm = clamp(st.fluxKg / 0.14, 0, 1);
    st.rippleLambda = clamp(0.15 * Math.pow(st.grainUm / 250, 0.35) * Math.pow(1 + 0.45 * Math.max(0, uS / Math.max(st.uStarT, 0.05) - 1), 0.6), 0.1, 0.36);
    st.reposeDeg = clamp(32.6 + 6.8 * w * Math.exp(-0.9 * w) + 0.004 * (st.grainUm - 240), 30.5, 39.5);
    st.tanRepose = Math.tan((st.reposeDeg * Math.PI) / 180);
    st.roughSig = clamp(0.38 + 0.00045 * st.grainUm - 0.16 * w, 0.24, 0.72);
    const sG = Math.pow(240 / st.grainUm, 0.34), kQ = [0.012, 0.022, 0.048], kH = [0.055, 0.34, 0.88], kG = [0.032, 0.16, 0.72];
    const coral = [0.89, 0.81, 0.64], warm = [0.78, 0.67, 0.48];
    for (let i = 0; i < 3; i++) {
      const kT = kQ[i] + fe * (0.45 * kH[i] + 0.55 * kG[i]);
      st.albedoLight[i] = lerp(km(kT * 0.7, sG * 1.25), coral[i], 0.45);
      st.albedoDark[i] = lerp(km(kT * 1.25, sG * 0.95), warm[i], 0.45);
    }
  }

  setParams(p: SandParams): void {
    let phy = false;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.wind !== undefined || p.windAngle !== undefined) {
      if (p.wind !== undefined) this.state.wind = p.wind;
      this.sky.setWind(this.state.wind, p.windAngle); phy = true;
    }
    if (p.grainUm !== undefined) { this.state.grainUm = p.grainUm; phy = true; }
    if (p.ironPct !== undefined) { this.state.ironPct = p.ironPct; phy = true; }
    if (p.moisture !== undefined) { this.state.moisture = p.moisture; phy = true; }
    if (p.pol !== undefined) this.state.pol = p.pol;
    if (p.paused !== undefined) this.sky.state.paused = p.paused;
    if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    if (phy) this.updatePhysics();
  }

  getMetrics(): SandMetrics {
    const s = this.state;
    return { uStar: s.uStar, uStarT: s.uStarT, fluxKg: s.fluxKg, fluxNorm: s.fluxNorm, rippleLambda: s.rippleLambda, reposeDeg: s.reposeDeg, roughSig: s.roughSig };
  }

  pushStamp(wx: number, wz: number, rad = 0.36, depth = 0.12, ang = 0, asp = 1, rim = 0.45): void {
    if (this.stamps.length < 16) this.stamps.push({ wx, wz, rad, depth, ang, asp, rim });
  }

  trackStep(x: number, z: number, eyeH: number, landH: number, beachTop: number, running = false): void {
    if (!this.hasLast) { this.lastX = x; this.lastZ = z; this.hasLast = true; return; }
    const dx = x - this.lastX, dz = z - this.lastZ, dist = Math.hypot(dx, dz);
    this.lastX = x; this.lastZ = z;
    if (dist < 1e-4 || eyeH > 4.5 || landH < 0.05 || landH > beachTop + 1.2) return;
    this.strideAccum += dist;
    const stride = running ? 1.15 : 0.78;
    if (this.strideAccum >= stride) {
      this.strideAccum -= stride; this.stepSide = -this.stepSide;
      const ang = Math.atan2(dz, dx);
      this.pushStamp(x - Math.sin(ang) * 0.22 * this.stepSide - Math.cos(ang) * 0.22, z + Math.cos(ang) * 0.22 * this.stepSide - Math.sin(ang) * 0.22, 0.16, 0.095, ang, 1.75, 0.46);
      this.playSandCrunch(running ? 0.07 : 0.04);
    }
  }

  raycast(cam: CameraBasis, ndcX: number, ndcY: number, sampleHeight: (x: number, z: number) => number): Vec2 | null {
    const dx = cam.fwd[0] + cam.right[0] * ndcX * cam.aspect * cam.tanHalf + cam.up[0] * ndcY * cam.tanHalf;
    const dy = cam.fwd[1] + cam.up[1] * ndcY * cam.tanHalf;
    const dz = cam.fwd[2] + cam.right[2] * ndcX * cam.aspect * cam.tanHalf + cam.up[2] * ndcY * cam.tanHalf;
    const l = Math.hypot(dx, dy, dz) || 1, rx = dx / l, ry = dy / l, rz = dz / l;
    let t = 0.25, prev = 0;
    for (let i = 0; i < 42; i++) {
      const wx = cam.pos[0] + rx * t, wy = cam.pos[1] + ry * t, wz = cam.pos[2] + rz * t, h = sampleHeight(wx, wz);
      if (wy <= h) {
        let lo = prev, hi = t;
        for (let b = 0; b < 6; b++) { const m = 0.5 * (lo + hi); if (cam.pos[1] + ry * m <= sampleHeight(cam.pos[0] + rx * m, cam.pos[2] + rz * m)) hi = m; else lo = m; }
        const hx = cam.pos[0] + rx * hi, hz = cam.pos[2] + rz * hi;
        return Math.hypot(hx - this.state.footOriginX, hz - this.state.footOriginZ) < PATCH * 0.45 ? [hx, hz] : null;
      }
      prev = t; t += Math.max(0.25, (wy - h) * 0.45); if (t > 28) break;
    }
    return null;
  }

  private stepFootprints(cx: number, cz: number, landTex: WebGLTexture | null): void {
    const gl = this.gl, st = this.state;
    const sx = Math.round(cx / this.texelM) * this.texelM, sz = Math.round(cz / this.texelM) * this.texelM;
    const su = (sx - st.footOriginX) / PATCH, sv = (sz - st.footOriginZ) / PATCH;
    st.footOriginX = sx; st.footOriginZ = sz;

    const cnt = Math.min(this.stamps.length, 8);
    for (let i = 0; i < cnt; i++) {
      const s = this.stamps.shift()!;
      this.stampBuf[4 * i] = (s.wx - sx) / PATCH + 0.5; this.stampBuf[4 * i + 1] = (s.wz - sz) / PATCH + 0.5;
      this.stampBuf[4 * i + 2] = s.rad / PATCH; this.stampBuf[4 * i + 3] = s.depth;
      this.metaBuf[4 * i] = Math.cos(s.ang); this.metaBuf[4 * i + 1] = Math.sin(s.ang);
      this.metaBuf[4 * i + 2] = s.asp; this.metaBuf[4 * i + 3] = s.rim;
    }

    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.footB.fb); gl.viewport(0, 0, this.footB.w, this.footB.h);
    gl.useProgram(this.pFoot.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(this.pFoot.u.uIn, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, landTex ?? this.dummyTex); gl.uniform1i(this.pFoot.u.uLand, 1);
    gl.uniform1f(this.pFoot.u.uHasLand, landTex ? 1 : 0); gl.uniform1f(this.pFoot.u.uLandSize, this.landSize);
    gl.uniform1f(this.pFoot.u.uTime, this.sky.state.time); gl.uniform2f(this.pFoot.u.uFootOrigin, sx, sz);
    gl.uniform2f(this.pFoot.u.uShift, su, sv); gl.uniform4fv(this.pFoot.u.uStamp, this.stampBuf);
    gl.uniform4fv(this.pFoot.u.uStampMeta, this.metaBuf); gl.uniform1i(this.pFoot.u.uStampCount, cnt);
    const diff = (0.0005 + 0.08 * st.fluxNorm) * (1 - 0.55 * st.moisture), adv = 0.00016 * st.fluxNorm * (1 - 0.5 * st.moisture);
    gl.uniform1f(this.pFoot.u.uDiffuse, diff); gl.uniform1f(this.pFoot.u.uTanRepose, st.tanRepose);
    gl.uniform2f(this.pFoot.u.uAdvect, Math.cos(this.sky.state.windAngle) * adv, Math.sin(this.sky.state.windAngle) * adv);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [this.footA, this.footB] = [this.footB, this.footA];

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.footB.fb); gl.useProgram(this.pFootNorm.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(this.pFootNorm.u.uIn, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [this.footA, this.footB] = [this.footB, this.footA];
  }

  update(dt: number, centerX: number, centerZ: number, landTex: WebGLTexture | null = null): void {
    const d = Math.min(dt, 0.05);
    if (!this.sky.state.paused) {
      this.state.wind = this.sky.state.wind;
      this.state.drift += d * this.state.wind * 0.36;
      this.accum += d;
    }
    let steps = 0;
    while (this.accum >= 1 / 60 && steps < 2) { this.accum -= 1 / 60; steps++; this.stepFootprints(centerX, centerZ, landTex); }
    if (this.accum > 0.05) this.accum = 0;
  }

  renderTerrain(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2, landTex: WebGLTexture, metaTex: WebGLTexture | null = null): void {
    const gl = this.gl, st = this.state, u = this.pLand.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.pLand.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform2f(u.uGridCenter, gridCenter[0], gridCenter[1]);
    gl.uniform2f(u.uFootOrigin, st.footOriginX, st.footOriginZ);
    gl.uniform1f(u.uLandSize, this.landSize);
    gl.uniform1f(u.uHasMeta, metaTex ? 1 : 0);
    gl.uniform3fv(u.uAlbL, st.albedoLight); gl.uniform3fv(u.uAlbD, st.albedoDark);
    gl.uniform1f(u.uRoughSig, st.roughSig); gl.uniform1f(u.uRippleK, TAU / st.rippleLambda);
    gl.uniform1f(u.uGrainScale, 240 / st.grainUm); gl.uniform1f(u.uMoisture, st.moisture);
    gl.uniform1f(u.uPolarize, st.pol ? 1 : 0); gl.uniform1f(u.uFlux, st.fluxNorm); gl.uniform1f(u.uDrift, st.drift);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(u.uLand, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, metaTex ?? this.dummyTex); gl.uniform1i(u.uMeta, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(u.uFoot, 2);
    gl.bindVertexArray(this.landMesh.vao);
    gl.drawElements(gl.TRIANGLES, this.landMesh.count, gl.UNSIGNED_INT, 0);
  }

  renderParticles(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2, landTex: WebGLTexture, viewportH: number): void {
    const st = this.state, active = Math.floor(this.saltN * Math.sqrt(clamp(st.fluxNorm * (1 - this.sky.state.rain * 0.8), 0, 1)));
    if (active <= 0) return;
    const gl = this.gl, u = this.pSalt.u;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.useProgram(this.pSalt.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform2f(u.uCenter, gridCenter[0], gridCenter[1]);
    gl.uniform1f(u.uDrift, st.drift); gl.uniform1f(u.uScale, viewportH / (2 * cam.tanHalf));
    gl.uniform1f(u.uLandSize, this.landSize); gl.uniform3fv(u.uAlbL, st.albedoLight);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(u.uLand, 0);
    gl.bindVertexArray(this.saltMesh.vao);
    gl.drawArrays(gl.POINTS, 0, active);
    gl.depthMask(true); gl.disable(gl.BLEND);
  }

  setAudioEnabled(enabled: boolean): void {
    this.state.snd = enabled;
    if (enabled && !this.actx) {
      const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ||
        (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) this.actx = new AC();
    }
    if (enabled) this.actx?.resume();
  }

  playSandCrunch(gain = 0.055): void {
    if (!this.state.snd || !this.actx || this.actx.state !== "running") return;
    const len = Math.floor(this.actx.sampleRate * 0.11), buf = this.actx.createBuffer(1, len, this.actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.actx.sampleRate * 0.032));
    const src = this.actx.createBufferSource(); src.buffer = buf;
    const bp = this.actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 900 + Math.random() * 500; bp.Q.value = 0.9;
    const g = this.actx.createGain(); g.gain.setValueAtTime(gain, this.actx.currentTime); g.gain.exponentialRampToValueAtTime(0.0005, this.actx.currentTime + 0.1);
    src.connect(bp); bp.connect(g); g.connect(this.actx.destination); src.start();
  }

  reset(): void {
    this.state.wind = this.sky.state.wind; this.state.grainUm = 220; this.state.ironPct = 0.75;
    this.state.moisture = 0.08; this.state.pol = false; this.stamps.length = 0;
    this.accum = 0; this.strideAccum = 0; this.hasLast = false;
    this.clearFootprints(); this.updatePhysics();
  }

  dispose(): void {
    const gl = this.gl;
    [this.pFoot, this.pFootNorm, this.pLand, this.pSalt].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO);
    gl.deleteVertexArray(this.landMesh.vao); gl.deleteBuffer(this.landMesh.vb); gl.deleteBuffer(this.landMesh.ib);
    gl.deleteVertexArray(this.saltMesh.vao); gl.deleteBuffer(this.saltMesh.vb);
    gl.deleteTexture(this.dummyTex);
    [this.footA, this.footB].forEach(f => { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fb); });
    if (this.actx) { this.actx.close(); this.actx = null; }
  }
}
