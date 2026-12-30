import { CameraBasis, FSQ_VS, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec2, Vec3, clamp, makeProgram } from "./sky";

export interface MRT { fb: WebGLFramebuffer; tex: WebGLTexture[]; }
export interface SeaOptions { isMobile?: boolean; landSize?: number; landN?: number; raytrace?: boolean; }
export interface SeaParams {
  hour?: number; wind?: number; windAngle?: number; swell?: number; depth?: number;
  sal?: number; chl?: number; temp?: number; clarity?: number; storm?: boolean;
  pol?: boolean; bio?: boolean; snd?: boolean; paused?: boolean; raytrace?: boolean;
}
export interface SeaMetrics { hs: number; rho: number; sigma: number; nu: number; ior: number; whitecap: number; turb: number; }
export interface SeaState {
  wind: number; swell: number; depth: number; sal: number; chl: number; temp: number; clarity: number;
  pol: boolean; bio: boolean; snd: boolean; raytrace: boolean; rho: number; sigma: number; nu: number; ior: number;
  whitecap: number; hs: number; waterAbs: Vec3; waterScat: Vec3; kd: Vec3;
}

const G = 9.81, TAU = 6.28318530718;
const CASCADES = [
  { L: 250, kMin: 0, kMax: (TAU * 6) / 37 },
  { L: 37, kMin: (TAU * 6) / 37, kMax: (TAU * 6) / 7.3 },
  { L: 7.3, kMin: (TAU * 6) / 7.3, kMax: 1e9 }
];
const NC = CASCADES.length;
const swellM0Cache = new Map<number, number>();

const makeRng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const gaussPair = (r: () => number): Vec2 => {
  const m = Math.sqrt(-2 * Math.log(Math.max(1e-7, r()))), a = TAU * r();
  return [m * Math.cos(a), m * Math.sin(a)];
};

const jonswap = (w: number, U: number, F: number, g: number) => {
  const a = 0.076 * Math.pow((U * U) / (F * G), 0.22);
  const wp = 22 * Math.pow((G * G) / (U * F), 1 / 3);
  const s = w <= wp ? 0.07 : 0.09;
  return ((a * G * G) / Math.pow(w, 5)) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(g, Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp)));
};

const spreadDB = (th: number, w: number, wp: number, extraS: number) => {
  const r = w / wp;
  const b = Math.max(r < 0.95 ? 2.61 * Math.pow(r, 1.3) : r < 1.6 ? 2.28 * Math.pow(r, -1.3) : Math.pow(10, -0.4 + 0.8393 * Math.exp(-0.567 * Math.log(r * r))), 0.1);
  if (!extraS) {
    const sc = 1 / Math.cosh(b * th);
    return (b / (2 * Math.tanh(b * Math.PI))) * sc * sc;
  }
  return Math.sqrt(extraS / Math.PI) * 0.5 * (1 + 1 / (8 * extraS)) * Math.pow(Math.abs(Math.cos(th * 0.5)), 2 * extraS);
};

const angDiff = (a: number, b: number) => {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
};

const swellM0 = (wp: number) => {
  const c = swellM0Cache.get(wp);
  if (c !== undefined) return c;
  let m = 0;
  for (let w = 0.05; w < 12; w += 0.005) {
    const s = w <= wp ? 0.07 : 0.09;
    m += ((Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(6, Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp)))) / Math.pow(w, 5)) * 0.005;
  }
  swellM0Cache.set(wp, m);
  return m;
};

const shaders = (fftN: number, shSteps: number, rtReflSteps: number, rtWaveShSteps: number, rtRefrSteps: number) => {
  const half = fftN >> 1;
  return {
    SPEC_FS: `#version 300 es
precision highp float;
uniform sampler2D uH0;uniform float uTime,uL,uDepth,uSigRho;uniform vec2 uCur;
layout(location=0)out vec4 out0;layout(location=1)out vec4 out1;
vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
void main(){ivec2 id=ivec2(gl_FragCoord.xy);vec2 k=(vec2(id)-${half}.0)*(6.2831853/uL);float kl=length(k);
if(kl>1e-6){vec4 H=texelFetch(uH0,id,0);float w0=sqrt((9.81*kl+uSigRho*kl*kl*kl)*tanh(min(kl*uDepth,25.))),ku=dot(k,uCur),pP=(w0+ku)*uTime,pM=(w0-ku)*uTime;
vec2 h=cm(H.xy,vec2(cos(pP),sin(pP)))+cm(H.zw,vec2(cos(pM),-sin(pM))),ih=vec2(-h.y,h.x),dx=-(k.x/kl)*ih,dz=-(k.y/kl)*ih,dyx=k.x*ih,dyz=k.y*ih,dxx=-(k.x*k.x/kl)*h,dzz=-(k.y*k.y/kl)*h,dxz=-(k.x*k.y/kl)*h;
out0=vec4(dx.x-dz.y,dx.y+dz.x,h.x-dxz.y,h.y+dxz.x);out1=vec4(dyx.x-dyz.y,dyx.y+dyz.x,dxx.x-dzz.y,dxx.y+dzz.x);}else{out0=vec4(0.);out1=vec4(0.);}}`,

    FFT_FS: `#version 300 es
precision highp float;
uniform sampler2D uIn0,uIn1;uniform int uSub,uHoriz;
layout(location=0)out vec4 out0;layout(location=1)out vec4 out1;
vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
void main(){int j=uHoriz>0?int(gl_FragCoord.x):int(gl_FragCoord.y),o=uHoriz>0?int(gl_FragCoord.y):int(gl_FragCoord.x),m=uSub,m2=m<<1,q=j/m2,rem=j-q*m2,i0=q*m+(rem&(m-1)),i1=i0+${half};
float ang=3.14159265359*float(rem)/float(m);vec2 w=vec2(cos(ang),sin(ang));
ivec2 c0=uHoriz>0?ivec2(i0,o):ivec2(o,i0),c1=uHoriz>0?ivec2(i1,o):ivec2(o,i1);
vec4 a0=texelFetch(uIn0,c0,0),b0=texelFetch(uIn0,c1,0),a1=texelFetch(uIn1,c0,0),b1=texelFetch(uIn1,c1,0);
out0=vec4(a0.xy+cm(w,b0.xy),a0.zw+cm(w,b0.zw));out1=vec4(a1.xy+cm(w,b1.xy),a1.zw+cm(w,b1.zw));}`,

    ASM_FS: `#version 300 es
precision highp float;
uniform sampler2D uIn0,uIn1,uFoamPrev;uniform float uChop,uDt,uFoamDecay,uFoamBias,uFoamGain;
layout(location=0)out vec4 outDisp;layout(location=1)out vec4 outDeriv;layout(location=2)out vec4 outFoam;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);float sgn=((p.x+p.y)&1)==1?-1.:1.;
vec4 s0=texelFetch(uIn0,p,0)*sgn,s1=texelFetch(uIn1,p,0)*sgn;
float Dx=s0.x*uChop,Dz=s0.y*uChop,Dy=s0.z,Dxz=s0.w*uChop,Dyx=s1.x,Dyz=s1.y,Dxx=s1.z*uChop,Dzz=s1.w*uChop;
float J=(1.+Dxx)*(1.+Dzz)-Dxz*Dxz,pf=texelFetch(uFoamPrev,p,0).r;
float foam=max(pf*exp(-uDt*uFoamDecay),clamp((uFoamBias-J)*uFoamGain,0.,1.));
outDisp=vec4(Dx,Dy,Dz,Dxz);outDeriv=vec4(Dyx,Dyz,Dxx,Dzz);outFoam=vec4(foam,J,Dyx*Dyx,Dyz*Dyz);}`,

    WATER_VS: `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;
uniform mat4 uVP;uniform sampler2D uDisp0,uDisp1,uDisp2,uLand;
uniform vec2 uGridCenter;uniform float uSeg,uTime,uHasLand,uLandSize,uDepth;
out vec3 vW;out vec2 vP;out float vDxz,vH,vShoal;
float swashH(vec2 p){return 0.08+0.075*sin(uTime*1.45+p.x*0.025+p.y*0.022)+0.035*sin(uTime*0.85-p.x*0.018+p.y*0.031);}
void main(){vec2 p=aPos.xz+uGridCenter;vP=p;float r=length(aPos.xz),sp=r*(6.2831853/uSeg)+0.004;
float f0=clamp(2.-sp/(250./${fftN}.0*2.),0.,1.),f1=clamp(2.-sp/(37./${fftN}.0*2.),0.,1.),f2=clamp(2.-sp/(7.3/${fftN}.0*2.),0.,1.);
vec4 D=textureLod(uDisp0,p/250.,0.)*f0+textureLod(uDisp1,p/37.,0.)*f1+textureLod(uDisp2,p/7.3,0.)*f2;
float bedH=-uDepth;
if(uHasLand>0.5){vec2 lu=p/uLandSize+0.5;if(lu.x>0.002&&lu.x<0.998&&lu.y>0.002&&lu.y<0.998)bedH=textureLod(uLand,lu,0.).r;}
float rawD=max(-bedH,0.),shoal=uHasLand>0.5?smoothstep(0.,3.6,rawD):1.,sw=uHasLand>0.5?swashH(p)*(1.-smoothstep(0.,5.5,rawD))*smoothstep(0.9,-0.4,bedH):0.;
float wy=D.y*shoal+sw;vec3 q=vec3(p.x+D.x*shoal,wy-r*r/(2.*6371000.),p.y+D.z*shoal);
vW=q;vDxz=D.w*shoal;vH=wy;vShoal=shoal;gl_Position=uVP*vec4(q,1.);}`,

    WATER_FS: `#version 300 es
${SKY_COMMON_GLSL}
uniform vec3 uWaterAbs,uWaterScat,uKd;
uniform float uIor,uPolarize,uBioOn,uDepth,uWhitecap,uHasLand,uLandSize,uLandN;
uniform sampler2D uDisp0,uDer0,uDer1,uDer2,uFoam0,uFoam1,uFoam2,uLand;
uniform vec4 uRipples[8];
in vec3 vW;in vec2 vP;in float vDxz,vH,vShoal;
out vec4 fragColor;

float hash12(vec2 p){vec3 p3=fract(vec3(p.xyx)*0.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}

vec4 landFast(vec2 p){
  if(uHasLand<0.5)return vec4(-uDepth,0.,0.,2.2);
  vec2 uv=p/uLandSize+0.5;
  return(uv.x<=0.002||uv.x>=0.998||uv.y<=0.002||uv.y>=0.998)?vec4(-58.,0.,0.,2.2):textureLod(uLand,uv,0.);
}

float landShadow(vec3 wp,vec3 L){
  if(uHasLand<0.5||L.y<=0.005)return 1.;
  vec2 uv=wp.xz/uLandSize+0.5;
  if(uv.x<=0.01||uv.x>=0.99||uv.y<=0.01||uv.y>=0.99)return 1.;
  float sh=1.,t=2.2;
  for(int i=0;i<${shSteps};i++){
    vec3 q=wp+L*t;
    if(q.y>92.)break;
    vec2 qu=q.xz/uLandSize+0.5;
    if(qu.x<=0.004||qu.x>=0.996||qu.y<=0.004||qu.y>=0.996)break;
    sh=min(sh,smoothstep(-0.012,0.032,(q.y-textureLod(uLand,qu,0.).r)/t));
    if(sh<0.02)break;
    t*=1.52;
  }
  return sh;
}

float waveShadow(vec3 wp,vec3 L,float dist){
  if(L.y<=0.004||L.y>0.36||dist>240.)return 1.;
  float sh=1.,t=0.75;
  for(int i=0;i<${rtWaveShSteps};i++){
    vec3 q=wp+L*t;
    float wh=textureLod(uDisp0,q.xz/250.,0.).y*vShoal;
    sh=min(sh,smoothstep(-0.02,0.08,(q.y-wh)/t));
    if(sh<0.05)break;
    t*=1.75;
  }
  return mix(sh,1.,smoothstep(140.,240.,dist));
}

vec3 shadeReflectedLand(vec3 p,vec4 lh,vec3 L,vec3 dirCol,vec3 ambCol,float fogD){
  vec3 ln=normalize(vec3(-lh.g,1.,-lh.b));
  vec3 alb=mix(vec3(0.66,0.56,0.40),vec3(0.14,0.24,0.10),smoothstep(1.2,4.5,lh.r));
  alb=mix(alb,vec3(0.22,0.21,0.19),smoothstep(0.22,0.52,1.-ln.y));
  vec3 c=alb*(ambCol*0.68+dirCol*max(dot(ln,L),0.)*1.15);
  float d=length(p-uCamPos);
  return mix(c,clearSky(normalize(vec3(p.x-uCamPos.x,max(p.y-uCamPos.y,0.01),p.z-uCamPos.z))),1.-exp(-pow(d/fogD,1.45)));
}

vec3 traceReflection(vec3 ro,vec3 rd,vec3 L,vec3 dirCol,vec3 ambCol,float fogD,float dist,float troughAO){
  vec3 rDir=normalize(vec3(rd.x,max(rd.y,0.004),rd.z));
  float dO,gB;
  vec4 cl=clouds(rDir);
  vec3 skyRefl=mix(clearSky(rDir)+milkyWay(rDir,false,dO,gB),cl.rgb,cl.a)*mix(0.68,1.,troughAO);
  if(dist>460.||(uHasLand<0.5&&rd.y>=0.22))return skyRefl;

  float t=0.55,dt=0.75;
  for(int i=0;i<${rtReflSteps};i++){
    vec3 q=ro+rd*t;
    if(q.y>92.&&rd.y>0.)break;
    if(uHasLand>0.5){
      vec4 lh=landFast(q.xz);
      if(q.y<lh.r){
        float lo=t-dt,hi=t;
        for(int b=0;b<2;b++){
          float mid=0.5*(lo+hi);
          vec3 pm=ro+rd*mid;
          if(pm.y<landFast(pm.xz).r)hi=mid;else lo=mid;
        }
        vec3 hitP=ro+rd*hi;
        return mix(skyRefl,shadeReflectedLand(hitP,landFast(hitP.xz),L,dirCol,ambCol,fogD),1.-smoothstep(300.,460.,dist));
      }
    }
    if(rd.y<0.22&&t<36.){
      if(q.y<textureLod(uDisp0,q.xz/250.,0.).y*vShoal-0.02){
        vec3 deepTint=uWaterScat/(uWaterAbs+uWaterScat+0.001)*ambCol*1.45;
        vec3 bounceSky=clearSky(normalize(vec3(rd.x,abs(rd.y)+0.18,rd.z)))*0.5;
        return mix(skyRefl,mix(deepTint,bounceSky,0.45),(1.-smoothstep(140.,360.,dist))*0.8);
      }
    }
    t+=dt;
    dt*=1.48;
    if(t>420.)break;
  }
  return skyRefl;
}

float traceRefraction(vec3 ro,vec3 tr,float wd){
  float tEst=max(wd/max(-tr.y,0.08),0.);
  if(uHasLand<0.5||wd>=26.||wd<0.25)return min(tEst,160.);
  float t=0.14,dt=max(wd*0.2,0.22),prevT=0.;
  for(int i=0;i<${rtRefrSteps};i++){
    vec3 q=ro+tr*t;
    if(q.y<=landFast(q.xz).r){
      float lo=prevT,hi=t;
      for(int b=0;b<2;b++){
        float mid=0.5*(lo+hi);
        vec3 pm=ro+tr*mid;
        if(pm.y<=landFast(pm.xz).r)hi=mid;else lo=mid;
      }
      return hi;
    }
    prevT=t;
    t+=dt;
    dt*=1.34;
    if(t>64.)break;
  }
  return min(tEst,64.);
}

vec2 microNormals(vec2 p,float dist,float calmEdge){
  float fade=1.-smoothstep(8.,42.,dist);
  if(fade<=0.001)return vec2(0.);
  vec2 wv=uWindDir,perp=vec2(-wv.y,wv.x),p1=vec2(dot(p,wv),dot(p,perp));
  float t=uTime;
  float c1=noise(p1*vec2(5.5,11.0)-vec2(t*2.4,0.));
  float c2=noise(p1*vec2(16.0,30.0)+vec2(-t*3.8,t*1.1));
  float amp=clamp(0.010+0.0028*uWind,0.010,0.044)*calmEdge;
  vec2 g=vec2((c1-0.5)*0.6+(c2-0.5)*0.4,(noise(p1*vec2(6.0,12.0)+3.7-vec2(t*2.1,0.))-0.5)*0.65+(c2-0.5)*0.35)*amp;
  if(uRain>0.01){
    vec2 cell=floor(p*1.65),fr=fract(p*1.65)-0.5;
    float age=fract(t*0.95+hash12(cell)),r=length(fr);
    float ring=sin((r-age*0.46)*44.)*exp(-abs(r-age*0.46)*18.)*(1.-age);
    g+=(r>1e-3?fr/r:vec2(1.,0.))*ring*0.24*uRain;
  }
  return g*fade;
}

vec2 fresD(float c,float e){
  c=clamp(c,0.,1.);
  float s2=(1.-c*c)/(e*e);
  if(s2>=1.)return vec2(1.);
  float ct=sqrt(max(1.-s2,0.));
  float rs=(c-e*ct)/max(c+e*ct,1e-5),rp=(e*c-ct)/max(e*c+ct,1e-5);
  return vec2(rs*rs,rp*rp);
}

float sG1(float c,float m){
  c=max(c,1e-3);
  float a=c/max(sqrt(max(m,1e-4))*sqrt(max(1.-c*c,0.)),1e-4);
  return a>=1.6?1.:(3.535*a+2.181*a*a)/(1.+2.276*a+2.577*a*a);
}

vec3 glint(vec3 n,vec3 v,vec3 l,vec3 E,float m){
  float nl=dot(n,l);if(nl<=0.)return vec3(0.);
  vec3 h=normalize(l+v);
  float nh=max(dot(n,h),1e-3),c2=nh*nh,nv=max(dot(n,v),0.06);
  float m1=max(m,0.012),m2=clamp(m*4.5+0.048,0.048,0.52);
  float D1=exp(-(1.-c2)/max(c2*m1,1e-5))/(PI*m1*c2*c2);
  float D2=exp(-(1.-c2)/max(c2*m2,1e-5))/(PI*m2*c2*c2);
  vec2 fr=fresD(max(dot(v,h),0.),uIor);
  float F=mix(0.5*(fr.x+fr.y),0.06*fr.x+0.94*fr.y,uPolarize);
  float G2=sG1(nv,m1)*sG1(nl,m1);
  vec3 spec=E*(D1*0.44+D2*0.28)*F*G2/(4.*nv);
  return spec/(vec3(1.)+spec*0.14);
}

float hg(float g,float mu){return(1.-g*g)/(4.*PI*pow(max(1.+g*g-2.*g*mu,0.001),1.5));}
vec3 safeK(vec3 k){return max(abs(k),vec3(1e-4))*(step(vec3(0.),k)*2.-1.);}

float caust1(vec2 p){
  vec4 d1=textureLod(uDer1,p/37.,0.),d2=textureLod(uDer2,p/7.3,0.);
  float conv=clamp(1.0-(d1.z+d1.w+d2.z+d2.w)*0.45,0.2,3.2);
  float fftC=pow(clamp((conv-0.85)*0.95,0.,1.),2.2)*1.2;
  vec2 a=p*0.52+uTime*uWindDir*0.24,b=p*0.78-uTime*vec2(-uWindDir.y,uWindDir.x)*0.21;
  float v1=abs(sin(a.x+noise(a*1.65)*2.2)*sin(a.y+noise(a*1.45+3.1)*2.2));
  float v2=abs(sin(b.x+noise(b*1.75+7.4)*2.2)*sin(b.y+noise(b*1.55+1.3)*2.2));
  return fftC+pow(1.-clamp(min(v1,v2),0.,1.),3.4)*1.15;
}

vec3 sandBed(vec2 p,float px){
  float v0=noise(p*0.028)*0.55+noise(p*0.16)*0.30+noise(p*0.85)*0.15;
  vec3 alb=mix(vec3(0.73,0.61,0.42),vec3(0.84,0.75,0.56),v0);
  alb*=1.+(noise(p*48.)-0.5)*0.14*(1.-smoothstep(0.005,0.04,px));
  return pow(alb,vec3(1.52))*vec3(0.84,0.82,0.78);
}

void main(){
  vec4 bedInfo=landFast(vW.xz);
  float wd=vH-bedInfo.r;
  if(uHasLand>0.5&&wd<=-0.015)discard;

  vec3 cv=uCamPos-vW;
  float dist=length(cv);
  vec3 v=cv/max(dist,1e-4);
  float px=max(length(fwidth(vW.xz)),0.003);
  vec2 u0=vP/250.,u1=vP/37.,u2=vP/7.3;

  vec4 S=texture(uDer0,u0)+texture(uDer1,u1)+texture(uDer2,u2);
  float calmEdge=uHasLand>0.5?mix(0.28,1.,smoothstep(0.,1.8,wd)):1.;
  S*=calmEdge;

  vec4 f0=texture(uFoam0,u0),f1=texture(uFoam1,u1),f2=texture(uFoam2,u2);
  vec4 F=vec4(0.,0.,f0.z,f0.w)+f1+f2;

  vec2 ripG=vec2(0.);float ripBio=0.;
  if(dist<200.){
    for(int i=0;i<8;i++){
      vec4 rp=uRipples[i];
      if(rp.w>0.){
        float age=uTime-rp.z;
        if(age>0.&&age<7.){
          vec2 rel=vW.xz-rp.xy;
          float rd=length(rel),fr=age*3.6,env=exp(-abs(rd-fr)*0.75)*exp(-age*0.55)*rp.w;
          if(env>0.002){
            vec2 d2=rd>0.01?rel/rd:vec2(1.,0.);
            ripG+=d2*cos((rd-fr)*5.2)*env*0.42;
            ripBio+=env;
          }
        }
      }
    }
  }

  vec2 micG=microNormals(vW.xz,dist,calmEdge);
  vec3 n=normalize(vec3(
    S.y*vDxz-(1.+S.w)*S.x+ripG.x+micG.x,
    (1.+S.w)*(1.+S.z)-vDxz*vDxz,
    vDxz*S.x-S.y*(1.+S.z)+ripG.y+micG.y
  ));
  if(dot(n,v)<0.035)n=normalize(n+v*(0.035-dot(n,v)));

  float distRough=smoothstep(40.,900.,dist)*0.035;
  float m=clamp(0.009+distRough+0.0018*uWind+0.55*(max(F.z-S.x*S.x,0.)+max(F.w-S.y*S.y,0.))*calmEdge+0.028*uRain,0.009,0.58);
  vec2 fr=fresD(dot(n,v),uIor);
  float Fr=clamp(mix(0.5*(fr.x+fr.y),0.06*fr.x+0.94*fr.y,uPolarize)/(1.+1.28*sqrt(m)),0.,0.92)*(uHasLand>0.5?smoothstep(0.,0.22,wd):1.);

  vec3 amb=clearSky(vec3(0.,1.,0.)),sun=sunColor(),moon=moonColor();
  float night=1.-smoothstep(-0.12,0.04,uSun.y);
  bool sUp=uSun.y>-0.03;
  vec3 L=sUp?uSun:uMoon,E=sUp?sun*3.2:moon*2.4;

  float shLand=landShadow(vW+vec3(0.,0.12,0.),L);
  float shWave=waveShadow(vW+vec3(0.,0.06,0.),L,dist);
  float sh=shLand*shWave;
  float troughAO=clamp(0.76+0.24*smoothstep(-0.55,0.45,vH),0.72,1.);
  float fogD=mix(6200.,860.,clamp(uRain+uTurb*4.5,0.,1.));

  vec3 tr=refract(-v,n,1./uIor);
  float tHit=traceRefraction(vW,tr,wd);
  vec3 bedP=vW+tr*tHit;
  vec4 bedHit=landFast(bedP.xz);
  float hitD=max(vH-bedHit.r,0.),pLen=min(tHit,160.);

  vec3 Lref=refract(-normalize(vec3(uSun.x,max(uSun.y,0.18),uSun.z)),vec3(0.,1.,0.),1./uIor);
  float cEnv=smoothstep(0.04,0.55,hitD)*(1.-smoothstep(5.0,16.,hitD))*smoothstep(-0.02,0.08,uSun.y)*(1.-0.8*uRain)*shLand;
  vec3 caust=vec3(0.);
  if(cEnv>0.005){
    vec2 cProj=bedP.xz-bedP.y*Lref.xz/min(Lref.y,-0.18);
    float dispOff=0.032*clamp(hitD*0.35,0.2,1.5);
    caust=vec3(caust1(cProj+vec2(dispOff,0.)),caust1(cProj),caust1(cProj-vec2(dispOff,dispOff*0.7)))*cEnv;
  }

  vec3 bedN=normalize(vec3(-bedHit.g,1.,-bedHit.b));
  float reef=uHasLand>0.5?smoothstep(0.45,0.82,fbm(bedP.xz*0.028+3.7))*smoothstep(0.9,2.8,hitD)*(1.-smoothstep(8.,18.,hitD)):0.;
  vec3 bedAlb=mix(sandBed(bedP.xz,px),vec3(0.16,0.21,0.14),reef*0.58);

  vec3 sigT=uWaterAbs+uWaterScat,kdSun=uKd/max(-Lref.y,0.2);
  vec3 Tseg=exp(-sigT*pLen),kS=safeK(sigT-kdSun*tr.y),kA=safeK(sigT-uKd*tr.y);
  float ph=0.85*hg(0.9,dot(-tr,Lref))+0.15*hg(0.2,dot(-tr,Lref));
  vec3 sunIn=uWaterScat*ph*sun*max(uSun.y,0.)*8.0*(1.-exp(-kS*pLen))/kS*sh;
  vec3 ambIn=uWaterScat*(amb*2.6+moon*1.15)*(1.-exp(-kA*pLen))/kA*1.8*troughAO;
  vec3 body=bedAlb*(amb*0.80+E*max(dot(bedN,L),0.)*shLand*(1.+caust*2.0)*exp(-kdSun*hitD))*Tseg+sunIn+ambIn;

  float backL=pow(max(dot(v,normalize(vec3(-uSun.x,0.18,-uSun.z))),0.),3.0)*0.76+0.24;
  float crest=clamp(vH*1.1+0.22+max(0.55-F.y,0.)*0.48,0.,1.8)*vShoal;
  vec3 sssTint=mix(vec3(0.02,0.38,0.35),vec3(0.07,0.32,0.18),clamp(uWaterScat.g*18.,0.,1.));
  body+=sssTint*sun*crest*backL*(1.-Fr)*0.70*shLand*(1.-0.5*uRain);

  vec3 r=reflect(-v,n);
  vec3 refl=traceReflection(vW+vec3(0.,0.04,0.),r,L,E,amb,fogD,dist,troughAO);
  vec3 col=mix(body,refl,Fr);

  float clSun=1.-0.72*clouds(uSun).a;
  col+=glint(n,v,uSun,sun*6.2,m)*clSun*sh+glint(n,v,uMoon,moon*7.2,m)*(1.-0.68*clouds(uMoon).a)*sh;

  float fN=0.55*noise(vW.xz*1.4+uTime*0.15)+0.30*noise(vW.xz*5.8-uTime*0.25)+0.15*noise(vW.xz*16.);
  float fftRaw=clamp(F.x*clamp(0.65+uWhitecap*22.,0.45,1.35),0.,1.)*vShoal;
  float bubbleVeil=clamp(fftRaw*smoothstep(0.16,0.62,fN)*0.58,0.,0.58);
  float fftF=clamp(fftRaw*smoothstep(0.32,0.76,fN),0.,1.);
  float surfF=0.,lipF=0.;
  if(uHasLand>0.5){
    surfF=pow(max(sin(wd*3.8+uTime*1.85+noise(vW.xz*0.16)*3.4),0.),5.5)*smoothstep(2.6,0.35,wd)*smoothstep(0.02,0.18,wd)*smoothstep(0.22,0.66,fN)*0.76;
    lipF=(1.-smoothstep(0.01,0.26,wd))*smoothstep(-0.01,0.06,wd)*smoothstep(0.24,0.68,fN)*0.82;
  }
  vec3 bubbleCol=mix(vec3(0.14,0.44,0.46),vec3(0.52,0.68,0.68),0.5)*(amb*0.90+sun*0.48*sh);
  col=mix(col,bubbleCol,bubbleVeil*(1.-Fr)*0.50);

  float foam=clamp(max(max(fftF,surfF),max(lipF,smoothstep(0.25,0.8,ripBio)*0.62)),0.,1.);
  float foamLit=0.80+0.20*clamp(dot(normalize(n+vec3((fN-0.5)*0.6,0.,(fN-0.5)*0.6)),L),0.,1.);
  col=mix(col,(amb*1.10+(sun*0.85+moon*0.68)*sh)*0.82*foamLit,foam);

  float bio=clamp(max(foam-0.25,0.)*0.9+ripBio*1.2,0.,1.5)*night*uBioOn;
  col+=vec3(0.02,0.78,1.55)*bio*(0.65+0.35*noise(vW.xz*7.+uTime*2.));

  col=mix(col,clearSky(normalize(vec3(-v.x,0.005,-v.z))),1.-exp(-pow(dist/fogD,1.45)));
  float a=uHasLand>0.5?clamp(max(smoothstep(-0.012,0.14,wd),lipF*0.82),0.,1.):1.;
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),a);}`
  };
};

export class SeaSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly state: SeaState;
  landSize: number;
  landN: number;

  private readonly fftN: number;
  private readonly fftLog: number;
  private readonly oceanSeg: number;
  private readonly extAniso: EXT_texture_filter_anisotropic | null;
  private readonly maxAniso: number;
  private readonly pSpec: GLProgram;
  private readonly pFft: GLProgram;
  private readonly pAsm: GLProgram;
  private readonly pWater: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject;
  private readonly mesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number };
  private readonly h0Tex: WebGLTexture[];
  private specA: MRT;
  private specB: MRT;
  private readonly dispTex: WebGLTexture[];
  private readonly derTex: WebGLTexture[];
  private readonly foamA: WebGLTexture[];
  private readonly foamB: WebGLTexture[];
  private readonly asmFBO: MRT[][];
  private foamFlip = 0;
  private readonly ripples = new Float32Array(32);
  private ripIdx = 0;
  private actx: AudioContext | null = null;
  private surfGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: SeaOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    const mob = options.isMobile ?? false;
    this.landSize = options.landSize ?? 1600;
    this.landN = options.landN ?? 1024;
    const extCBF = gl.getExtension("EXT_color_buffer_float");
    const extCBH = gl.getExtension("EXT_color_buffer_half_float");
    gl.getExtension("OES_texture_float_linear");
    this.extAniso = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    this.maxAniso = this.extAniso ? Math.min(8, gl.getParameter(this.extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;
    if (!extCBF && !extCBH) throw new Error("Half-float WebGL2 render targets required.");

    this.fftN = mob ? 128 : 256;
    this.fftLog = Math.round(Math.log2(this.fftN));
    this.oceanSeg = mob ? 160 : 240;
    this.state = {
      wind: sky.state.wind, swell: 0.3, depth: 160, sal: 35, chl: 0.18, temp: 22, clarity: 1.15,
      pol: false, bio: true, snd: false, raytrace: true,
      rho: 1025, sigma: 0.0736, nu: 1.05e-6, ior: 1.339,
      whitecap: 0.002, hs: 0, waterAbs: [0.42, 0.064, 0.022], waterScat: [0.006, 0.018, 0.028], kd: [0.426, 0.082, 0.05]
    };

    const sh = shaders(this.fftN, mob ? 6 : 8, mob ? 6 : 10, mob ? 3 : 4, mob ? 5 : 8);
    this.pSpec = makeProgram(gl, FSQ_VS, sh.SPEC_FS);
    this.pFft = makeProgram(gl, FSQ_VS, sh.FFT_FS);
    this.pAsm = makeProgram(gl, FSQ_VS, sh.ASM_FS);
    this.pWater = makeProgram(gl, sh.WATER_VS, sh.WATER_FS);
    this.fsqVAO = gl.createVertexArray()!;
    this.mesh = this.makeOceanMesh();

    const n = this.fftN;
    this.h0Tex = CASCADES.map(() => this.tex(n, gl.RGBA32F, gl.NEAREST, gl.CLAMP_TO_EDGE));
    this.specA = this.mrt([this.tex(n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE), this.tex(n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE)]);
    this.specB = this.mrt([this.tex(n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE), this.tex(n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE)]);
    this.dispTex = CASCADES.map(() => this.tex(n, gl.RGBA16F, gl.LINEAR, gl.REPEAT));
    this.derTex = CASCADES.map(() => this.tex(n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, true, true));
    this.foamA = CASCADES.map(() => this.tex(n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, true, true));
    this.foamB = CASCADES.map(() => this.tex(n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, true, true));
    this.asmFBO = CASCADES.map((_, c) => [this.mrt([this.dispTex[c], this.derTex[c], this.foamB[c]]), this.mrt([this.dispTex[c], this.derTex[c], this.foamA[c]])]);

    this.clearBuffers();
    this.rebuildSpectrum();
  }

  private tex(n: number, fmt: number, filt: number, wrap: number, mip = false, aniso = false): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, n, n, 0, gl.RGBA, fmt === gl.RGBA32F ? gl.FLOAT : gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    if (aniso && this.extAniso) gl.texParameterf(gl.TEXTURE_2D, this.extAniso.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
    return t;
  }

  private mrt(list: WebGLTexture[]): MRT {
    const gl = this.gl, fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.drawBuffers(list.map((t, i) => { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); return gl.COLOR_ATTACHMENT0 + i; }));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex: list };
  }

  private makeOceanMesh() {
    const gl = this.gl, seg = this.oceanSeg, rMin = 0.1, rMax = 22000, g = 1 + TAU / seg, rings = Math.ceil(Math.log(rMax / rMin) / Math.log(g)) + 1;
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

  clearBuffers(): void {
    const gl = this.gl;
    for (let c = 0; c < NC; c++) for (let k = 0; k < 2; k++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.asmFBO[c][k].fb);
      gl.viewport(0, 0, this.fftN, this.fftN); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.ripples.fill(0);
  }

  updateOptics(): void {
    const st = this.state, S = st.sal, T = st.temp, C = st.chl, cl = st.clarity, inv = 1 / Math.max(cl, 0.15);
    const r0 = 999.842594 + 6.793952e-2 * T - 9.09529e-3 * T * T + 1.001685e-4 * T * T * T;
    st.rho = r0 + (0.824493 - 4.0899e-3 * T + 7.6438e-5 * T * T) * S + (-5.72466e-3 + 1.0227e-4 * T) * Math.pow(S, 1.5) + 4.8314e-4 * S * S;
    st.sigma = (0.075797 - 1.477e-4 * T - 2.37e-7 * T * T) * (1 + 3.766e-4 * S + 2.347e-6 * S * T);
    const mu = (4.2844e-5 + 1 / (0.157 * (T + 64.993) ** 2 - 91.296)) * (1 + (1.541 + 1.998e-2 * T) * 1e-3 * S + (7.974 - 7.561e-2 * T) * 1e-6 * S * S);
    st.nu = mu / st.rho;
    st.ior = 1.31405 + (1.779e-4 - 1.05e-6 * T + 1.6e-8 * T * T) * S - 2.02e-6 * T * T + (15.868 + 0.01155 * S - 0.00423 * T) / 550;
    const aw: Vec3 = [0.43 * Math.pow(inv, 0.65), 0.065 * Math.pow(inv, 0.78), 0.021 * Math.pow(inv, 0.72)];
    const bw: Vec3 = [0.005 * (0.7 + 0.3 * cl), 0.018 * (0.72 + 0.28 * cl), 0.028 * (0.72 + 0.28 * cl)];
    const aph: Vec3 = [0.018 * Math.pow(C, 0.68), 0.012 * Math.pow(C, 0.72), 0.055 * Math.pow(C, 0.63)];
    const a440 = 0.06 * Math.pow(C, 0.65), b550 = 0.3 * Math.pow(C, 0.62) * 0.0028;
    const lam = [650, 550, 460];
    for (let i = 0; i < 3; i++) {
      st.waterAbs[i] = aw[i] + aph[i] + 0.2 * a440 * Math.exp(-0.014 * (lam[i] - 440));
      st.waterScat[i] = bw[i] + b550 * Math.pow(550 / lam[i], 0.4);
      st.kd[i] = st.waterAbs[i] + st.waterScat[i];
    }
  }

  rebuildSpectrum(): void {
    this.updateOptics();
    const gl = this.gl, st = this.state, N = this.fftN, U = st.wind, F = 75000, h = st.depth, sr = st.sigma / st.rho, nu = st.nu;
    const wd = this.sky.state.windAngle, swH = st.swell, wpW = 22 * Math.pow((G * G) / (U * F), 1 / 3), wpSw = TAU / Math.sqrt((TAU * 75) / G);
    const swScale = swH > 0 ? (swH * swH) / 16 / swellM0(wpSw) : 0, rand = makeRng(1337);
    const xi = new Float32Array(N * N * 2), amp = new Float32Array(N * N), out = new Float32Array(N * N * 4);
    let m0 = 0;
    for (let c = 0; c < NC; c++) {
      const { L, kMin, kMax } = CASCADES[c], dk = TAU / L;
      for (let i = 0; i < N * N; i++) { const [a, b] = gaussPair(rand); xi[2 * i] = a; xi[2 * i + 1] = b; }
      amp.fill(0);
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        const kx = (x - (N >> 1)) * dk, kz = (z - (N >> 1)) * dk, k = Math.hypot(kx, kz);
        if (k < kMin || k >= kMax || k < 1e-6) continue;
        const th = Math.tanh(Math.min(k * h, 25)), w = Math.sqrt((G * k + sr * k * k * k) * th);
        const dwdk = ((G + 3 * sr * k * k) * th + (G * k + sr * k * k * k) * h * (1 - th * th)) / (2 * w);
        const ang = Math.atan2(kz, kx);
        let S = jonswap(w, U, F, 3.3) * spreadDB(angDiff(ang, wd), w, wpW, 0);
        if (swH > 0) {
          const s = w <= wpSw ? 0.07 : 0.09;
          S += swScale * ((Math.exp(-1.25 * Math.pow(wpSw / w, 4)) * Math.pow(6, Math.exp(-((w - wpSw) ** 2) / (2 * s * s * wpSw * wpSw)))) / Math.pow(w, 5)) * spreadDB(angDiff(ang, wd + 0.38), w, wpSw, 24);
        }
        const e = ((S * dwdk) / k) * Math.exp(-k * k * 1.6e-5 - 4 * nu * k * k) * dk * dk;
        amp[z * N + x] = Math.sqrt(2 * e); m0 += e;
      }
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        const i = z * N + x, j = (((N - z) & (N - 1)) * N) + ((N - x) & (N - 1)), a = amp[i] * 0.70710678, b = amp[j] * 0.70710678;
        out[4 * i] = xi[2 * i] * a; out[4 * i + 1] = xi[2 * i + 1] * a; out[4 * i + 2] = xi[2 * j] * b; out[4 * i + 3] = -xi[2 * j + 1] * b;
      }
      gl.bindTexture(gl.TEXTURE_2D, this.h0Tex[c]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.FLOAT, out);
    }
    st.hs = 4 * Math.sqrt(m0);
    st.whitecap = 2.95e-6 * Math.pow(U, 3.52);
  }

  setParams(p: SeaParams): void {
    let spec = false, opt = false;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.storm !== undefined) {
      this.sky.setStorm(p.storm);
      if (p.wind === undefined) { this.state.wind = p.storm ? 15 : 6.5; this.sky.setWind(this.state.wind); spec = true; }
      if (p.swell === undefined) { this.state.swell = p.storm ? 0.85 : 0.3; spec = true; }
    }
    if (p.wind !== undefined || p.windAngle !== undefined) {
      if (p.wind !== undefined) this.state.wind = p.wind;
      this.sky.setWind(this.state.wind, p.windAngle); spec = true;
    }
    if (p.swell !== undefined) { this.state.swell = p.swell; spec = true; }
    if (p.depth !== undefined) { this.state.depth = p.depth; spec = true; }
    if (p.sal !== undefined) { this.state.sal = p.sal; spec = true; }
    if (p.chl !== undefined) { this.state.chl = p.chl; opt = true; }
    if (p.temp !== undefined) { this.state.temp = p.temp; spec = true; }
    if (p.clarity !== undefined) { this.state.clarity = p.clarity; opt = true; }
    if (p.pol !== undefined) this.state.pol = p.pol;
    if (p.bio !== undefined) this.state.bio = p.bio;
    if (p.paused !== undefined) this.sky.state.paused = p.paused;
    if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    if (spec) this.rebuildSpectrum(); else if (opt) this.updateOptics();
  }

  pushRipple(wx: number, wz: number, strength = 1.0): void {
    const o = this.ripIdx * 4;
    this.ripples[o] = wx; this.ripples[o + 1] = wz; this.ripples[o + 2] = this.sky.state.time; this.ripples[o + 3] = strength;
    this.ripIdx = (this.ripIdx + 1) & 7;
  }

  getMetrics(): SeaMetrics {
    const s = this.state;
    return { hs: s.hs, rho: s.rho, sigma: s.sigma, nu: s.nu, ior: s.ior, whitecap: s.whitecap, turb: this.sky.state.turb };
  }

  update(dt: number, landY = 0): void {
    const gl = this.gl, st = this.state, d = this.sky.state.paused ? 0 : Math.min(dt, 0.05);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO); gl.viewport(0, 0, this.fftN, this.fftN);
    const chop = clamp(0.5 + st.wind * 0.032, 0.5, 1.12), fDecay = 0.55 / (1 + 0.025 * st.sal), fBias = clamp(0.34 + st.wind * 0.01, 0.34, 0.52);

    for (let c = 0; c < NC; c++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.specA.fb); gl.useProgram(this.pSpec.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.h0Tex[c]); gl.uniform1i(this.pSpec.u.uH0, 0);
      gl.uniform1f(this.pSpec.u.uTime, this.sky.state.time); gl.uniform1f(this.pSpec.u.uL, CASCADES[c].L);
      gl.uniform1f(this.pSpec.u.uDepth, st.depth); gl.uniform1f(this.pSpec.u.uSigRho, st.sigma / st.rho);
      gl.uniform2f(this.pSpec.u.uCur, 0.22, 0.08); gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(this.pFft.p); gl.uniform1i(this.pFft.u.uIn0, 0); gl.uniform1i(this.pFft.u.uIn1, 1);
      for (let h = 1; h >= 0; h--) {
        gl.uniform1i(this.pFft.u.uHoriz, h);
        for (let s = 0; s < this.fftLog; s++) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.specB.fb);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.specA.tex[0]);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.specA.tex[1]);
          gl.uniform1i(this.pFft.u.uSub, 1 << s); gl.drawArrays(gl.TRIANGLES, 0, 3);
          [this.specA, this.specB] = [this.specB, this.specA];
        }
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.asmFBO[c][this.foamFlip].fb); gl.useProgram(this.pAsm.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.specA.tex[0]); gl.uniform1i(this.pAsm.u.uIn0, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.specA.tex[1]); gl.uniform1i(this.pAsm.u.uIn1, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.foamFlip ? this.foamB[c] : this.foamA[c]); gl.uniform1i(this.pAsm.u.uFoamPrev, 2);
      gl.uniform1f(this.pAsm.u.uChop, chop); gl.uniform1f(this.pAsm.u.uDt, d);
      gl.uniform1f(this.pAsm.u.uFoamDecay, fDecay); gl.uniform1f(this.pAsm.u.uFoamBias, fBias); gl.uniform1f(this.pAsm.u.uFoamGain, 1.5);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindTexture(gl.TEXTURE_2D, this.derTex[c]); gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, this.foamFlip ? this.foamA[c] : this.foamB[c]); gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.foamFlip ^= 1;

    if (st.snd && this.actx && this.surfGain && this.surfFilter) {
      const shore = 1 - clamp((Math.max(landY, 0) - 2) / 24, 0, 1);
      const pulse = 0.72 + 0.28 * Math.sin(this.sky.state.time * 0.85);
      this.surfGain.gain.setTargetAtTime(clamp((0.035 + st.hs * 0.035 + this.sky.state.rain * 0.06) * (0.45 + 0.95 * shore) * pulse, 0.015, 0.26), this.actx.currentTime, 0.15);
      this.surfFilter.frequency.setTargetAtTime(280 + st.wind * 30 + shore * 220 + this.sky.state.rain * 320, this.actx.currentTime, 0.15);
    }
  }

  render(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2 = [cam.pos[0], cam.pos[2]], landTex: WebGLTexture | null = null): void {
    const gl = this.gl, st = this.state, hasLand = landTex ? 1 : 0, u = this.pWater.u;
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    if (hasLand) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    else { gl.disable(gl.BLEND); gl.depthMask(true); }

    gl.useProgram(this.pWater.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform2f(u.uGridCenter, gridCenter[0], gridCenter[1]);
    gl.uniform1f(u.uSeg, this.oceanSeg);
    gl.uniform1f(u.uHasLand, hasLand);
    gl.uniform1f(u.uLandSize, this.landSize);
    gl.uniform1f(u.uLandN, this.landN);
    gl.uniform3fv(u.uWaterAbs, st.waterAbs);
    gl.uniform3fv(u.uWaterScat, st.waterScat);
    gl.uniform3fv(u.uKd, st.kd);
    gl.uniform1f(u.uIor, st.ior);
    gl.uniform1f(u.uPolarize, st.pol ? 1 : 0);
    gl.uniform1f(u.uBioOn, st.bio ? 1 : 0);
    gl.uniform1f(u.uDepth, st.depth);
    gl.uniform1f(u.uWhitecap, st.whitecap);
    gl.uniform4fv(u.uRipples, this.ripples);

    const curFoam = this.foamFlip ? this.foamB : this.foamA;
    for (let c = 0; c < NC; c++) {
      gl.activeTexture(gl.TEXTURE0 + c); gl.bindTexture(gl.TEXTURE_2D, this.dispTex[c]); gl.uniform1i(u["uDisp" + c], c);
      gl.activeTexture(gl.TEXTURE3 + c); gl.bindTexture(gl.TEXTURE_2D, this.derTex[c]); gl.uniform1i(u["uDer" + c], 3 + c);
      gl.activeTexture(gl.TEXTURE6 + c); gl.bindTexture(gl.TEXTURE_2D, curFoam[c]); gl.uniform1i(u["uFoam" + c], 6 + c);
    }
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, landTex ?? this.dispTex[0]); gl.uniform1i(u.uLand, 9);
    gl.bindVertexArray(this.mesh.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_INT, 0);
    gl.depthMask(true); gl.disable(gl.BLEND);
  }

  setAudioEnabled(enabled: boolean): void {
    this.state.snd = enabled;
    if (enabled) {
      if (!this.actx) {
        const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ||
          (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) {
          this.actx = new AC();
          const buf = this.actx.createBuffer(1, this.actx.sampleRate * 3, this.actx.sampleRate), d = buf.getChannelData(0);
          let b0 = 0, b1 = 0, b2 = 0;
          for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + w * 0.029; b1 = 0.985 * b1 + w * 0.032; b2 = 0.95 * b2 + w * 0.048; d[i] = (b0 + b1 + b2 + w * 0.015) * 0.35; }
          const src = this.actx.createBufferSource(); src.buffer = buf; src.loop = true;
          this.surfFilter = this.actx.createBiquadFilter(); this.surfFilter.type = "lowpass"; this.surfFilter.frequency.value = 380;
          this.surfGain = this.actx.createGain(); this.surfGain.gain.value = 0;
          src.connect(this.surfFilter); this.surfFilter.connect(this.surfGain); this.surfGain.connect(this.actx.destination); src.start();
        }
      }
      this.actx?.resume();
    } else if (this.surfGain && this.actx) {
      this.surfGain.gain.setTargetAtTime(0, this.actx.currentTime, 0.1);
    }
  }

  playThunder(distM: number): void {
    if (!this.state.snd || !this.actx || this.actx.state !== "running") return;
    const t0 = this.actx.currentTime + distM / 343, len = Math.floor(this.actx.sampleRate * 2.4), buf = this.actx.createBuffer(1, len, this.actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.actx.sampleRate * 0.85));
    const src = this.actx.createBufferSource(); src.buffer = buf;
    const lp = this.actx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = clamp(180 - distM * 0.04, 65, 160);
    const g = this.actx.createGain(); g.gain.setValueAtTime(0.35, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 2.3);
    src.connect(lp); lp.connect(g); g.connect(this.actx.destination); src.start(t0);
  }

  reset(): void {
    this.state.wind = 6.5; this.state.swell = 0.3; this.state.depth = 160; this.state.sal = 35;
    this.state.chl = 0.18; this.state.temp = 22; this.state.clarity = 1.15; this.state.pol = false; this.state.bio = true;
    this.state.raytrace = true;
    this.rebuildSpectrum(); this.clearBuffers();
  }

  dispose(): void {
    const gl = this.gl;
    [this.pSpec, this.pFft, this.pAsm, this.pWater].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.mesh.vao);
    gl.deleteBuffer(this.mesh.vb); gl.deleteBuffer(this.mesh.ib);
    [...this.h0Tex, ...this.dispTex, ...this.derTex, ...this.foamA, ...this.foamB].forEach(t => gl.deleteTexture(t));
    [this.specA, this.specB].forEach(m => { m.tex.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(m.fb); });
    this.asmFBO.forEach(pair => pair.forEach(m => gl.deleteFramebuffer(m.fb)));
    if (this.actx) { this.actx.close(); this.actx = null; }
  }
}
