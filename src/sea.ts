import {
  CameraBasis,
  FSQ_VS,
  GLProgram,
  SKY_COMMON_GLSL,
  SkySystem,
  Vec2,
  Vec3,
  clamp,
  makeProgram,
} from "./sky";

export interface MRT {
  fb: WebGLFramebuffer;
  tex: WebGLTexture[];
}

export interface SeaOptions {
  isMobile?: boolean;
  landSize?: number;
  landN?: number;
}

export interface SeaParams {
  hour?: number;
  wind?: number;
  windAngle?: number;
  swell?: number;
  depth?: number;
  sal?: number;
  chl?: number;
  temp?: number;
  clarity?: number;
  storm?: boolean;
  pol?: boolean;
  bio?: boolean;
  snd?: boolean;
  paused?: boolean;
}

export interface SeaMetrics {
  hs: number;
  rho: number;
  sigma: number;
  nu: number;
  ior: number;
  whitecap: number;
  turb: number;
}

export interface SeaState {
  wind: number;
  swell: number;
  depth: number;
  sal: number;
  chl: number;
  temp: number;
  clarity: number;
  pol: boolean;
  bio: boolean;
  snd: boolean;
  rho: number;
  sigma: number;
  nu: number;
  ior: number;
  whitecap: number;
  hs: number;
  waterAbs: Vec3;
  waterScat: Vec3;
  kd: Vec3;
}

const G = 9.81;
const TAU = Math.PI * 2;
const CASCADES = [
  { L: 250, kMin: 0, kMax: (TAU * 6) / 37 },
  { L: 37, kMin: (TAU * 6) / 37, kMax: (TAU * 6) / 7.3 },
  { L: 7.3, kMin: (TAU * 6) / 7.3, kMax: 1e9 },
];

const makeRng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const peakShape = (w: number, wp: number, gamma: number) => {
  const s = w <= wp ? 0.07 : 0.09;
  return (
    (Math.exp(-1.25 * (wp / w) ** 4) *
      gamma ** Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp))) /
    w ** 5
  );
};

const jonswap = (w: number, U: number, F: number) =>
  0.076 *
  ((U * U) / (F * G)) ** 0.22 *
  G *
  G *
  peakShape(w, 22 * ((G * G) / (U * F)) ** (1 / 3), 3.3);

const spread = (th: number, w: number, wp: number, s: number) => {
  th = Math.atan2(Math.sin(th), Math.cos(th));
  if (s)
    return (
      Math.sqrt(s / Math.PI) *
      0.5 *
      (1 + 1 / (8 * s)) *
      Math.abs(Math.cos(th / 2)) ** (2 * s)
    );
  const r = w / wp;
  const b = Math.max(
    r < 0.95
      ? 2.61 * r ** 1.3
      : r < 1.6
        ? 2.28 * r ** -1.3
        : 10 ** (-0.4 + 0.8393 * Math.exp(-0.567 * Math.log(r * r))),
    0.1
  );
  return b / (2 * Math.tanh(b * Math.PI)) / Math.cosh(b * th) ** 2;
};

const SWELL_WP = TAU / Math.sqrt((TAU * 75) / G);
let SWELL_M0 = 0;
for (let w = 0.05; w < 12; w += 0.005) SWELL_M0 += peakShape(w, SWELL_WP, 6) * 0.005;

const RIPPLE_GLSL = `
uniform vec4 uRipples[8];
vec3 seaRipple(vec2 p,float time){
  vec3 o=vec3(0.);
  for(int i=0;i<8;i++){
    vec4 rp=uRipples[i];
    float age=time-rp.z;
    if(rp.w<=0.||age<0.||age>9.)continue;
    vec2 rel=p-rp.xy;
    float r=length(rel),x=(r-0.2-age*0.9)/(0.45+age*0.16),ph=r*5.2-age*7.14;
    float A=0.09*rp.w*exp(-age*0.4-x*x)/sqrt(1.+r*1.5);
    o+=A*vec3(sin(ph),(rel/max(r,0.05))*5.2*cos(ph));
  }
  return o;
}`;

const shaders = (N: number, isMob: boolean) => {
  const RT_REFL = isMob ? 4 : 8;
  const RT_SHAD = isMob ? 3 : 6;
  const RT_VOL = isMob ? 2 : 4;

  return {
    SPEC: `#version 300 es
precision highp float;
uniform sampler2D uH0;uniform float uTime,uL,uDepth,uSigRho;uniform vec2 uCur;
layout(location=0)out vec4 out0;layout(location=1)out vec4 out1;
vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
void main(){
  ivec2 id=ivec2(gl_FragCoord.xy);
  vec2 k=(vec2(id)-${N / 2}.0)*(6.2831853/uL);
  float kl=length(k);
  out0=vec4(0.);out1=vec4(0.);
  if(kl<1e-6)return;
  vec4 H=texelFetch(uH0,id,0);
  float w0=sqrt((9.81*kl+uSigRho*kl*kl*kl)*tanh(min(kl*uDepth,25.)));
  float ku=dot(k,uCur),a=(w0+ku)*uTime,b=(w0-ku)*uTime;
  vec2 h=cm(H.xy,vec2(cos(a),-sin(a)))+cm(H.zw,vec2(cos(b),sin(b)));
  vec2 ih=vec2(-h.y,h.x),dx=-(k.x/kl)*ih,dz=-(k.y/kl)*ih;
  vec2 dyx=k.x*ih,dyz=k.y*ih,dxx=-(k.x*k.x/kl)*h,dzz=-(k.y*k.y/kl)*h,dxz=-(k.x*k.y/kl)*h;
  out0=vec4(dx.x-dz.y,dx.y+dz.x,h.x-dxz.y,h.y+dxz.x);
  out1=vec4(dyx.x-dyz.y,dyx.y+dyz.x,dxx.x-dzz.y,dxx.y+dzz.x);
}`,

    FFT: `#version 300 es
precision highp float;
uniform sampler2D uIn0,uIn1;uniform int uSub,uHoriz;
layout(location=0)out vec4 out0;layout(location=1)out vec4 out1;
vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
void main(){
  ivec2 f=ivec2(gl_FragCoord.xy);
  int j=uHoriz>0?f.x:f.y,o=uHoriz>0?f.y:f.x,m=uSub,q=j/(m*2),rem=j-q*m*2,i0=q*m+(rem&(m-1)),i1=i0+${N / 2};
  float ang=3.14159265359*float(rem)/float(m);
  vec2 w=vec2(cos(ang),sin(ang));
  ivec2 c0=uHoriz>0?ivec2(i0,o):ivec2(o,i0),c1=uHoriz>0?ivec2(i1,o):ivec2(o,i1);
  vec4 a0=texelFetch(uIn0,c0,0),b0=texelFetch(uIn0,c1,0),a1=texelFetch(uIn1,c0,0),b1=texelFetch(uIn1,c1,0);
  out0=a0+vec4(cm(w,b0.xy),cm(w,b0.zw));
  out1=a1+vec4(cm(w,b1.xy),cm(w,b1.zw));
}`,

    ASM: `#version 300 es
precision highp float;
uniform sampler2D uIn0,uIn1,uFoamPrev;uniform float uChop,uDt,uFoamDecay,uFoamBias,uFoamGain;
layout(location=0)out vec4 outDisp;layout(location=1)out vec4 outDeriv;layout(location=2)out vec4 outFoam;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  float sg=((p.x+p.y)&1)==1?-1.:1.;
  vec4 a=texelFetch(uIn0,p,0)*sg,b=texelFetch(uIn1,p,0)*sg;
  float Dxz=a.w*uChop,Dxx=b.z*uChop,Dzz=b.w*uChop,J=(1.+Dxx)*(1.+Dzz)-Dxz*Dxz;
  float foam=max(texelFetch(uFoamPrev,p,0).r*exp(-uDt*uFoamDecay),clamp((uFoamBias-J)*uFoamGain,0.,1.));
  outDisp=vec4(a.x*uChop,a.z,a.y*uChop,Dxz);
  outDeriv=vec4(b.xy,Dxx,Dzz);
  outFoam=vec4(foam,J,b.x*b.x,b.y*b.y);
}`,

    // HDR Upper-Hemisphere Sky+Cloud Environment Map (Day / Sunset / Midnight)
    ENV: `#version 300 es
${SKY_COMMON_GLSL}
uniform vec2 uEnvSize;
out vec4 fragColor;
void main(){
  vec2 uv=gl_FragCoord.xy/uEnvSize;
  float phi=(uv.x-0.5)*6.2831853;
  float y=clamp(uv.y*uv.y,0.002,1.0);
  float r=sqrt(max(1.0-y*y,0.0));
  vec3 d=normalize(vec3(cos(phi)*r,y,sin(phi)*r));
  float a,b;
  vec4 cl=clouds(d);
  vec3 col=mix(clearSky(d)+milkyWay(d,false,a,b),cl.rgb,cl.a);
  fragColor=vec4(clamp(col,0.,60000.),cl.a);
}`,

    VS: `#version 300 es
precision highp float;
layout(location=0)in vec3 aPos;
uniform mat4 uVP;uniform sampler2D uDisp0,uDisp1,uDisp2,uLand;
uniform vec2 uGridCenter;uniform float uSeg,uTime,uHasLand,uLandSize,uDepth;
out vec3 vW;out vec2 vP;out float vH,vShoal;
${RIPPLE_GLSL}
void main(){
  vec2 p=aPos.xz+uGridCenter;vP=p;
  float r=length(aPos.xz),sp=r*(6.2831853/uSeg)+0.004;
  vec3 D=textureLod(uDisp0,p/250.,0.).xyz*clamp(2.-sp/${(500 / N).toFixed(5)},0.,1.)
        +textureLod(uDisp1,p/37.,0.).xyz*clamp(2.-sp/${(74 / N).toFixed(5)},0.,1.)
        +textureLod(uDisp2,p/7.3,0.).xyz*clamp(2.-sp/${(14.6 / N).toFixed(5)},0.,1.);
  float bed=-uDepth;vec2 lu=p/uLandSize+0.5;
  if(uHasLand>0.5&&all(greaterThan(lu,vec2(0.002)))&&all(lessThan(lu,vec2(0.998))))bed=textureLod(uLand,lu,0.).r;
  float d=max(-bed,0.),shoal=uHasLand>0.5?smoothstep(0.,4.2,d):1.;
  float swash=0.065+0.07*sin(uTime*1.55+p.x*0.03+p.y*0.024)+0.03*sin(uTime*0.92-p.x*0.021+p.y*0.035);
  if(uHasLand>0.5)swash*=(1.-smoothstep(0.,5.0,d))*(1.-smoothstep(-0.35,0.85,bed));else swash=0.;
  float wy=D.y*mix(0.22,1.,shoal)+swash+(r<160.?seaRipple(p,uTime).x:0.);
  vec3 q=vec3(p.x+D.x*shoal,wy-r*r/(2.*6371000.),p.y+D.z*shoal);
  vW=q;vH=wy;vShoal=shoal;gl_Position=uVP*vec4(q,1.);
}`,

    FS: `#version 300 es
${SKY_COMMON_GLSL}
uniform vec3 uWaterAbs,uWaterScat,uKd;
uniform float uIor,uPolarize,uBioOn,uDepth,uWhitecap,uHasLand,uLandSize,uIsMobile;
uniform sampler2D uDisp0,uDisp1,uDisp2,uDer0,uDer1,uDer2,uFoam0,uFoam1,uFoam2,uLand,uSkyEnv;
in vec3 vW;in vec2 vP;in float vH,vShoal;
out vec4 fragColor;
${RIPPLE_GLSL}

float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))));}
float hash12(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 hash22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}

vec4 landAt(vec2 p){
  vec2 uv=p/uLandSize+0.5;
  if(uHasLand<0.5)return vec4(-uDepth,0.,0.,2.2);
  return any(lessThanEqual(uv,vec2(0.002)))||any(greaterThanEqual(uv,vec2(0.998)))?vec4(-58.,0.,0.,2.2):textureLod(uLand,uv,0.);
}

// Live FFT wave height & normal for ray-traced reflections & self-shadowing
float waveH(vec2 p){
  return textureLod(uDisp0,p/250.,0.).y+textureLod(uDisp1,p/37.,0.).y;
}
vec3 waveN(vec2 p){
  const float e=0.38;
  float h=waveH(p);
  return normalize(vec3(h-waveH(p+vec2(e,0.)),e,h-waveH(p+vec2(0.,e))));
}

// Bicubic B-spline filter for crisp close-up wave derivatives (PC)
vec4 bspline(sampler2D t,vec2 uv){
  const float sz=${N}.0;
  vec2 st=uv*sz-0.5,f=fract(st),f2=f*f,f3=f2*f;
  vec2 w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w2=(1.+3.*f+3.*f2-3.*f3)/6.,w3=f3/6.;
  vec2 g0=w0+w1,g1=w2+w3,h0=(1.-w1/g0+f)/sz,h1=(1.+w3/g1-f)/sz;
  return g0.y*(g0.x*texture(t,uv-h0)+g1.x*texture(t,vec2(uv.x+h1.x,uv.y-h0.y)))
        +g1.y*(g0.x*texture(t,vec2(uv.x-h0.x,uv.y+h1.y))+g1.x*texture(t,uv+h1));
}

// Fast HDR Sky+Cloud EnvMap lookup with roughness mipmapping
vec4 sampleEnv(vec3 d,float rough){
  d=normalize(vec3(d.x,max(d.y,0.003),d.z));
  float u=atan(d.z,d.x)/6.2831853+0.5;
  float v=sqrt(clamp(d.y,0.,1.));
  return textureLod(uSkyEnv,vec2(u,v),clamp(rough*5.0,0.,5.0));
}

// Sharp Voronoi edge distance for optical caustics & lacy foam
vec2 voronoiEdge(vec2 p){
  vec2 n=floor(p),f=fract(p);
  float d1=8.,d2=8.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y);
    vec2 o=hash22(n+g);
    o=0.5+0.42*sin(uTime*1.35+6.2831*o);
    vec2 r=g+o-f;
    float d=dot(r,r);
    if(d<d1){d2=d1;d1=d;}else if(d<d2){d2=d;}
  }
  return vec2(sqrt(d1),sqrt(d2)-sqrt(d1));
}

float caustNet(vec2 p,float focus){
  vec2 flow=uWindDir*uTime*0.35;
  vec2 v1=voronoiEdge(p*0.85+flow);
  float c1=exp(-v1.y*9.5);
  if(uIsMobile>0.5)return c1*focus;
  vec2 v2=voronoiEdge(p*1.45-flow*0.75+vec2(3.7,-2.1));
  float c2=exp(-v2.y*11.0);
  return (c1*0.65+c2*0.55+c1*c2*1.4)*focus;
}

// Multi-octave anisotropic capillary ripples + rain rings
vec2 microSlope(vec2 p,float dist,float calm){
  vec2 w=uWindDir,s=vec2(-w.y,w.x),q=vec2(dot(p,w),dot(p,s)),g=vec2(0.);
  float t=uTime,amp=clamp(0.022+0.0052*uWind,0.022,0.088)*mix(0.45,1.,calm);
  float fn=1.-smoothstep(10.,65.,dist),fm=1.-smoothstep(55.,240.,dist);
  if(fm>0.){
    g+=(vec2(noise(q*vec2(1.4,2.8)-vec2(t*1.45,0.)),noise(q*vec2(1.9,3.5)+vec2(5.2,t*0.55)))-0.5)*fm*0.9;
  }
  if(fn>0.){
    g+=(vec2(noise(q*vec2(4.8,9.6)-vec2(t*2.6,0.)),noise(q*vec2(5.4,10.8)+3.7-vec2(t*2.2,0.)))-0.5)*fn*0.75;
    if(uIsMobile<0.5){
      g+=(vec2(noise(q*vec2(15.,28.)+vec2(-t*4.1,t*1.2)),noise(q*vec2(18.,25.)-vec2(t*3.3,-t*1.1)))-0.5)*fn*0.48;
    }
  }
  g=(w*g.x+s*g.y)*amp;
  if(uRain>0.01&&fn>0.){
    vec2 c=floor(p*1.65),f=fract(p*1.65)-0.5-(hash22(c+3.1)-0.5)*0.5;
    float age=fract(t*0.95+hash12(c)),r=length(f),x=r-age*0.46;
    g+=f/max(r,0.02)*sin(x*44.)*exp(-abs(x)*18.)*(1.-age)*0.28*uRain*fn;
  }
  return g;
}

// Ray-traced wave self-shadowing against live FFT heightfield
float rtWaveShadow(vec3 ro,vec3 rd,float jit,float dist){
  if(rd.y<0.008||rd.y>0.55||dist>360.)return 1.;
  float sh=1.,t=0.35+jit*0.45,st=0.65;
  for(int i=0;i<${RT_SHAD};i++){
    vec3 q=ro+rd*t;
    float dh=q.y-waveH(q.xz);
    sh=min(sh,clamp(dh/(t*0.16+0.05)*0.5+0.5,0.,1.));
    if(sh<0.05)break;
    t+=st;st*=1.62;
  }
  return mix(sh,1.,smoothstep(220.,360.,dist));
}

// Terrain/Island shadow raymarch against uLand heightmap
float terrainShadow(vec3 pos,vec3 L){
  if(uHasLand<0.5||L.y<=0.02)return 1.;
  int steps=uIsMobile>0.5?2:5;
  float sh=1.,t=1.2;
  for(int i=0;i<5;i++){
    if(i>=steps)break;
    vec3 sp=pos+L*t;
    float h=landAt(sp.xz).r;
    float diff=sp.y-h;
    if(diff<0.)return 0.15;
    sh=min(sh,clamp(diff/(t*0.18)+0.15,0.15,1.));
    t*=2.1;
  }
  return sh;
}

float cloudShadowAt(vec2 p,vec3 L){
  vec2 sp=p+L.xz*(1200./max(L.y,0.15));
  float n=fbm(sp*0.00042-uWindDir*uTime*0.008);
  float dens=smoothstep(0.46,0.78,n)*clamp(0.35+uRain*0.65+uTurb*0.25,0.25,1.);
  return 1.-dens*0.62;
}

float fresnel(float c,float eta){
  c=clamp(c,0.,1.);
  float s2=(1.-c*c)/(eta*eta);
  if(s2>=1.)return 1.;
  float ct=sqrt(1.-s2),rs=(c-eta*ct)/(c+eta*ct),rp=(eta*c-ct)/(eta*c+ct);
  return mix(0.5*(rs*rs+rp*rp),0.06*rs*rs+0.94*rp*rp,uPolarize);
}

float smithG(float c,float m){
  float a=max(c,1e-3)/max(sqrt(m*max(1.-c*c,0.)),1e-4);
  return a>=1.6?1.:(3.535*a+2.181*a*a)/(1.+2.276*a+2.577*a*a);
}

float ggxD(float nh,float a){
  float a2=a*a,d=nh*nh*(a2-1.)+1.;
  return a2/(PI*d*d+1e-6);
}

vec3 glint(vec3 n,vec3 v,vec3 l,vec3 E,float m){
  float nl=dot(n,l);
  if(nl<=0.)return vec3(0.);
  vec3 h=normalize(l+v);
  float nh=max(dot(n,h),1e-4),nv=max(dot(n,v),0.05);
  float a1=clamp(sqrt(m)*0.45,0.012,0.35);
  float a2=clamp(sqrt(m)*1.6+0.09,0.09,0.65);
  float D=ggxD(nh,a1)*0.72+ggxD(nh,a2)*0.28;
  float G=smithG(nv,m)*smithG(nl,m);
  vec3 s=E*D*fresnel(dot(v,h),uIor)*G/(4.*nv);
  return s/(1.+s*0.045);
}

float hg(float g,float mu){return(1.-g*g)/(4.*PI*pow(max(1.+g*g-2.*g*mu,1e-4),1.5));}

// Ray-traced wave-to-wave reflection with binary-search refinement + HDR EnvMap fallback
vec3 rtReflect(vec3 ro,vec3 rd,float jit,float dist,float rough,vec3 bodyTint,vec3 L,vec3 LC){
  vec3 env=sampleEnv(vec3(rd.x,abs(rd.y)+0.002,rd.z),rough).rgb;
  if(rd.y>0.42||dist>320.)return env;
  float t=0.32+jit*0.42,tp=0.,st=0.62;
  bool hit=false;
  for(int i=0;i<${RT_REFL};i++){
    vec3 q=ro+rd*t;
    if(q.y<waveH(q.xz)){hit=true;break;}
    tp=t;t+=st;st*=1.68;
  }
  if(!hit)return rd.y<0.?mix(bodyTint,env,0.55):env;
  for(int j=0;j<2;j++){
    float tm=0.5*(tp+t);
    if((ro+rd*tm).y<waveH((ro+rd*tm).xz))t=tm;else tp=tm;
  }
  vec3 hP=ro+rd*t,hn=waveN(hP.xz);
  float F2=fresnel(max(dot(hn,-rd),0.),uIor);
  vec3 r2=reflect(rd,hn);r2.y=abs(r2.y);
  vec3 hCol=mix(bodyTint*(0.42+0.58*max(hn.y,0.)),sampleEnv(r2,rough*1.2).rgb,F2)
           +LC*pow(max(dot(normalize(r2),L),0.),48.)*F2*0.45;
  return mix(env,hCol,smoothstep(320.,140.,dist)*0.92);
}

void main(){
  vec4 land=landAt(vW.xz);
  float wd=vH-land.r;
  if(uHasLand>0.5&&wd<=-0.015)discard;

  vec3 cv=uCamPos-vW;float dist=length(cv);vec3 v=cv/max(dist,1e-4);
  float nearW=smoothstep(10.,2.5,dist);
  float jit=ign(gl_FragCoord.xy+fract(uTime*7.3)*97.);
  float px=max(length(fwidth(vW.xz)),0.003);
  vec2 u0=vP/250.,u1=vP/37.,u2=vP/7.3;

  vec4 d0=${isMob ? "texture(uDer0,u0)" : "mix(texture(uDer0,u0),bspline(uDer0,u0),nearW)"};
  vec4 d1=${isMob ? "texture(uDer1,u1)" : "mix(texture(uDer1,u1),bspline(uDer1,u1),nearW)"};
  vec4 d2=${isMob ? "texture(uDer2,u2)" : "mix(texture(uDer2,u2),bspline(uDer2,u2),nearW)"};
  vec4 f0=texture(uFoam0,u0),f1=texture(uFoam1,u1),f2=texture(uFoam2,u2);

  float calm=uHasLand>0.5?mix(0.42,1.,smoothstep(0.,2.2,wd)):1.;
  vec4 S=(d0+d1+d2)*calm;
  float Dxz=(texture(uDisp0,u0).w+texture(uDisp1,u1).w+texture(uDisp2,u2).w)*calm;
  vec3 rip=dist<200.?seaRipple(vP,uTime):vec3(0.);
  vec2 extra=microSlope(vW.xz,dist,calm)+rip.yz;

  vec3 n=normalize(vec3(S.y*Dxz-(1.+S.w)*S.x,(1.+S.w)*(1.+S.z)-Dxz*Dxz,Dxz*S.x-S.y*(1.+S.z)));
  n=normalize(n-vec3(extra.x,0.,extra.y));

  vec2 var=max(f0.zw-d0.xy*d0.xy,0.)+max(f1.zw-d1.xy*d1.xy,0.)+max(f2.zw-d2.xy*d2.xy,0.);
  float m=clamp(0.0032+smoothstep(45.,1100.,dist)*0.036+0.0011*uWind+0.52*(var.x+var.y)*calm+0.024*uRain,0.0032,0.55);

  vec3 amb=clearSky(vec3(0.,1.,0.)),sun=sunColor(),moon=moonColor();
  bool sunUp=uSun.y>-0.03;
  vec3 L=sunUp?uSun:uMoon,E=sunUp?sun*3.4:moon*2.5;
  float night=1.-smoothstep(-0.12,0.04,uSun.y);
  float haze=mix(6800.,920.,clamp(uRain+uTurb*4.2,0.,1.));
  vec3 deep=uWaterScat/(uWaterAbs+uWaterScat+0.001)*(amb*1.55+sun*max(uSun.y,0.)*0.95+moon);

  // Underwater Renderer: Snell's Window + RGB Dispersion + Volumetric Sun Shafts
  if(uCamPos.y<vH){
    vec3 dn=-n;if(dot(dn,v)<0.)dn=normalize(dn-v*dot(dn,v)*1.05);
    vec3 tR=refract(-v,dn,uIor-0.012),tG=refract(-v,dn,uIor),tB=refract(-v,dn,uIor+0.012);
    float Fw=dot(tG,tG)>0.?fresnel(dot(dn,v),1./uIor):1.;
    vec3 snell=vec3(
      dot(tR,tR)>0.?sampleEnv(tR,m*0.6).r:deep.r,
      dot(tG,tG)>0.?sampleEnv(tG,m*0.6).g:deep.g,
      dot(tB,tB)>0.?sampleEnv(tB,m*0.6).b:deep.b
    );
    float shaft=pow(max(dot(-v,L),0.),6.)*0.45*max(uSun.y,0.)*(0.65+0.35*noise(vW.xz*0.35+uTime*0.4));
    vec3 c=mix(snell,deep,Fw)+vec3(0.08,0.42,0.48)*shaft;
    fragColor=vec4(mix(deep,c,exp(-(uWaterAbs+uWaterScat)*dist)),1.);
    return;
  }

  if(dot(n,v)<0.025)n=normalize(n+v*(0.025-dot(n,v)));
  float nv=dot(n,v);
  float F=clamp(fresnel(nv,uIor)/(1.+0.42*sqrt(m)),0.,0.985)*(uHasLand>0.5?smoothstep(0.,0.16,wd):1.);

  // Combined Ray-Traced Wave Self-Shadowing, Terrain Shadow & Cloud Shadow
  float shCloud=sunUp?cloudShadowAt(vW.xz,L):1.;
  float shTerr=(dist<420.)?terrainShadow(vW,L):1.;
  float shWave=rtWaveShadow(vW+vec3(0.,0.04,0.),L,jit,dist);
  float shadow=shCloud*shTerr*shWave;

  // Refracted Seabed + Chromatic Voronoi Caustics
  vec3 tr=refract(-v,n,1./uIor);
  float down=max(-tr.y,0.12);
  float len=min(max(wd,0.)/down,160.);
  if(uHasLand>0.5){
    vec3 p1=vW+tr*len;
    len=min(max(vH-landAt(p1.xz).r,0.)/down,160.);
  }
  vec3 bedP=vW+tr*len;
  vec4 bed=landAt(bedP.xz);
  float hitD=max(vH-bed.r,0.);

  vec3 Lw=refract(-normalize(vec3(uSun.x,max(uSun.y,0.18),uSun.z)),vec3(0.,1.,0.),1./uIor);
  float cEnv=smoothstep(0.03,0.42,hitD)*(1.-smoothstep(5.5,18.,hitD))*smoothstep(-0.02,0.1,uSun.y)*(1.-0.85*uRain)*shadow;
  vec3 caustic=vec3(0.);
  if(cEnv>0.01&&dist<140.){
    vec2 cp=bedP.xz-bedP.y*Lw.xz/min(Lw.y,-0.18);
    float focus=clamp(1.15-(d1.z+d1.w+d2.z+d2.w)*0.55,0.35,2.4);
    float disp=0.045*clamp(hitD*0.42,0.15,1.2);
    vec2 dDir=normalize(Lw.xz+vec2(1e-4));
    if(uIsMobile>0.5){
      float c=caustNet(cp,focus);
      caustic=vec3(c*1.04,c,c*0.95)*cEnv;
    }else{
      caustic=vec3(caustNet(cp+dDir*disp,focus),caustNet(cp,focus),caustNet(cp-dDir*disp,focus))*cEnv;
    }
  }

  vec3 albedo=vec3(0.);
  if(uHasLand>0.5){
    float g=noise(bedP.xz*0.03)*0.55+noise(bedP.xz*0.18)*0.3+noise(bedP.xz*0.9)*0.15;
    albedo=mix(vec3(0.46,0.33,0.19),vec3(0.68,0.56,0.36),g)*(1.+(noise(bedP.xz*42.)-0.5)*0.12*(1.-smoothstep(0.005,0.04,px)));
    float reef=smoothstep(0.44,0.8,fbm(bedP.xz*0.028+3.7))*smoothstep(0.8,2.6,hitD)*(1.-smoothstep(8.,18.,hitD));
    albedo=mix(albedo,vec3(0.05,0.09,0.06),reef*0.68);
    albedo*=mix(0.74,1.,smoothstep(0.,0.9,hitD));
  }

  vec3 bedN=normalize(vec3(-bed.g,1.,-bed.b));
  vec3 sigT=uWaterAbs+uWaterScat,kdSun=uKd/max(-Lw.y,0.2),T=exp(-sigT*len);
  vec3 kS=max(sigT-kdSun*tr.y,1e-4),kA=max(sigT-uKd*tr.y,1e-4);
  float phase=0.85*hg(0.9,dot(-tr,Lw))+0.15*hg(0.2,dot(-tr,Lw));

  // Volumetric underwater sun shafts (shallow & mid water)
  vec3 volShaft=vec3(0.);
  if(uSun.y>0.01&&hitD<45.&&dist<110.&&uRain<0.85){
    float vMax=min(len,16.),ds=vMax/float(${RT_VOL});
    for(int i=0;i<${RT_VOL};i++){
      float s=(float(i)+jit)*ds;
      vec3 sp=vW+tr*s;
      float sc=caustNet(sp.xz-sp.y*Lw.xz/min(Lw.y,-0.18),1.0);
      volShaft+=sc*exp(-sigT*s-kdSun*max(-sp.y,0.))*ds;
    }
    volShaft*=uWaterScat*sun*max(uSun.y,0.)*2.2*(1.-0.8*uRain)*smoothstep(110.,35.,dist)*shadow;
  }

  vec3 body=albedo*(amb*0.75+E*shadow*max(dot(bedN,L),0.)*(1.+caustic*2.6)*exp(-kdSun*hitD))*T
           +uWaterScat*phase*sun*shadow*max(uSun.y,0.)*8.5*(1.-exp(-kS*len))/kS
           +uWaterScat*(amb*2.4+moon*1.15)*(1.-exp(-kA*len))/kA*1.75*clamp(0.72+0.28*smoothstep(-0.55,0.45,vH),0.68,1.)
           +volShaft;

  // Emerald/Turquoise Wave-Crest Subsurface Scattering (SSS)
  float back=pow(max(dot(v,normalize(vec3(-uSun.x,0.16,-uSun.z))),0.),3.5)*0.82+0.18;
  float minJ=min(f0.g,min(f1.g,f2.g));
  float crest=clamp(vH*1.45+0.18+max(0.85-minJ,0.)*1.05,0.,2.1)*vShoal;
  vec3 sssTint=mix(vec3(0.01,0.44,0.40),vec3(0.05,0.36,0.19),clamp(uWaterScat.g*18.,0.,1.));
  body+=sssTint*sun*shadow*crest*back*(1.-F)*(1.-0.55*abs(n.y-0.5))*(1.-0.5*uRain);

  // Ray-Traced Wave-to-Wave Reflection + HDR Sky EnvMap
  vec3 r=reflect(-v,n);
  vec3 refl=rtReflect(vW+vec3(0.,0.03,0.),r,jit,dist,sqrt(m),body,L,sunUp?sun:moon);
  vec3 col=mix(body,refl,F);

  // Dual-Lobe GGX Sun/Moon Glint (occluded by terrain, clouds & wave self-shadow)
  float sunCloud=sampleEnv(L,0.15).a;
  col+=glint(n,v,L,sunUp?sun*9.5:moon*8.0,m)*shTerr*(0.28+0.72*shWave)*(1.-(sunUp?0.78:0.68)*sunCloud);

  // Multi-Layer Shore, Rock-Wrap & Deep-Sea Lacy Foam
  vec2 q=vW.xz-uWindDir*uTime*0.32;
  float cover=clamp((f0.r*0.6+f1.r+f2.r*0.55)*clamp(0.75+uWhitecap*12.,0.5,1.6),0.,1.)*vShoal;
  if(uHasLand>0.5){
    float slopeMag=length(land.gb);
    float surfWave=sin(wd*4.2+uTime*2.15+noise(vW.xz*0.18)*3.8);
    float surf=pow(max(surfWave,0.),4.5)*(1.-smoothstep(0.3,3.2,wd))*smoothstep(0.015,0.16,wd);
    float rockWrap=(1.-smoothstep(0.01,0.42+slopeMag*0.35,wd))*smoothstep(-0.01,0.08,wd);
    cover=max(cover,max(surf*0.92,rockWrap*0.95));
  }
  cover=max(cover,clamp(abs(rip.x)*3.2,0.,0.45));

  float foam=0.;
  if(cover>0.01&&dist<900.){
    float fCell=voronoiEdge(q*2.2).y;
    float lace=smoothstep(0.04,0.36,fCell)*0.55+noise(q*5.8)*0.45;
    lace=mix(lace,0.48,smoothstep(0.08,0.65,px));
    foam=smoothstep(1.-cover,1.28-cover,lace+0.22)*smoothstep(0.,0.1,cover);
  }else{
    foam=cover*0.35;
  }
  col=mix(col,sssTint*(amb+sun*shadow*0.65)*1.8,cover*(1.-F)*0.42);
  vec3 foamCol=(amb*1.05+E*shadow*0.34*clamp(dot(n,L)*0.7+0.3,0.,1.))*0.9;
  col=mix(col,foamCol,foam*0.95);

  // Midnight Bioluminescence
  float bio=clamp(max(foam-0.22,0.)*0.95+abs(rip.x)*14.,0.,1.5)*night*uBioOn;
  col+=vec3(0.02,0.78,1.55)*bio*(0.65+0.35*noise(vW.xz*7.+uTime*2.));

  // Atmospheric Distance Haze
  col=mix(col,clearSky(normalize(vec3(-v.x,0.005,-v.z))),1.-exp(-pow(dist/haze,1.45)));
  float alpha=uHasLand>0.5?clamp(max(smoothstep(-0.012,0.12,wd),foam),0.,1.):1.;
  fragColor=vec4(clamp(col,0.,20000.),alpha);
}`,
  };
};

export class SeaSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly state: SeaState;
  landSize: number;
  landN: number;

  private readonly isMobile: boolean;
  private readonly fftN: number;
  private readonly seg: number;
  private readonly envW: number;
  private readonly envH: number;
  private readonly pSpec: GLProgram;
  private readonly pFft: GLProgram;
  private readonly pAsm: GLProgram;
  private readonly pEnv: GLProgram;
  private readonly pWater: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject;
  private readonly mesh: {
    vao: WebGLVertexArrayObject;
    vb: WebGLBuffer;
    ib: WebGLBuffer;
    count: number;
  };
  private readonly h0Tex: WebGLTexture[];
  private specA: MRT;
  private specB: MRT;
  private readonly dispTex: WebGLTexture[];
  private readonly derTex: WebGLTexture[];
  private readonly foam: WebGLTexture[][];
  private readonly asmFBO: MRT[][];
  private readonly envTex: WebGLTexture;
  private readonly envFBO: WebGLFramebuffer;
  private foamFlip = 0;
  private envFrame = 0;
  private lastCamPos: Vec3 = [0, 10, 0];
  private readonly ripples = new Float32Array(32);
  private ripIdx = 0;
  private actx: AudioContext | null = null;
  private surfGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: SeaOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    this.isMobile = options.isMobile ?? sky.isMobile;
    this.landSize = options.landSize ?? 1600;
    this.landN = options.landN ?? 1024;
    if (
      !gl.getExtension("EXT_color_buffer_float") &&
      !gl.getExtension("EXT_color_buffer_half_float")
    ) {
      throw new Error("Half-float WebGL2 render targets required.");
    }
    gl.getExtension("OES_texture_float_linear");

    this.fftN = this.isMobile ? 128 : 256;
    this.seg = this.isMobile ? 160 : 256;
    this.envW = this.isMobile ? 128 : 256;
    this.envH = this.isMobile ? 64 : 128;

    this.state = {
      wind: sky.state.wind,
      swell: 0.3,
      depth: 160,
      sal: 35,
      chl: 0.18,
      temp: 22,
      clarity: 1.15,
      pol: false,
      bio: true,
      snd: false,
      rho: 1025,
      sigma: 0.0736,
      nu: 1.05e-6,
      ior: 1.339,
      whitecap: 0.002,
      hs: 0,
      waterAbs: [0.42, 0.064, 0.022],
      waterScat: [0.006, 0.018, 0.028],
      kd: [0.426, 0.082, 0.05],
    };

    const sh = shaders(this.fftN, this.isMobile);
    this.pSpec = makeProgram(gl, FSQ_VS, sh.SPEC);
    this.pFft = makeProgram(gl, FSQ_VS, sh.FFT);
    this.pAsm = makeProgram(gl, FSQ_VS, sh.ASM);
    this.pEnv = makeProgram(gl, FSQ_VS, sh.ENV);
    this.pWater = makeProgram(gl, sh.VS, sh.FS);
    this.fsqVAO = gl.createVertexArray()!;
    this.mesh = this.makeOceanMesh();

    const n = this.fftN;
    const three = <T>(f: () => T) => CASCADES.map(f);
    this.h0Tex = three(() =>
      this.tex(n, n, gl.RGBA32F, gl.NEAREST, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE)
    );
    const pair = () =>
      this.mrt(
        [0, 1].map(() =>
          this.tex(n, n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE)
        )
      );
    this.specA = pair();
    this.specB = pair();
    this.dispTex = three(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT));
    this.derTex = three(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT, true));
    this.foam = [0, 1].map(() =>
      three(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT, true))
    );
    this.asmFBO = CASCADES.map((_, c) =>
      [1, 0].map((w) => this.mrt([this.dispTex[c], this.derTex[c], this.foam[w][c]]))
    );

    this.envTex = this.tex(
      this.envW,
      this.envH,
      gl.RGBA16F,
      gl.LINEAR,
      gl.REPEAT,
      gl.CLAMP_TO_EDGE,
      true
    );
    this.envFBO = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.envFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.envTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.clearBuffers();
    this.rebuildSpectrum();
  }

  private tex(
    w: number,
    h: number,
    fmt: number,
    filt: number,
    wrapS: number,
    wrapT: number,
    mip = false
  ): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      fmt,
      w,
      h,
      0,
      gl.RGBA,
      fmt === gl.RGBA32F ? gl.FLOAT : gl.HALF_FLOAT,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
    if (mip) {
      gl.generateMipmap(gl.TEXTURE_2D);
      const ext = gl.getExtension("EXT_texture_filter_anisotropic");
      if (ext) {
        gl.texParameterf(
          gl.TEXTURE_2D,
          ext.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(
            this.isMobile ? 4 : 8,
            gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number
          )
        );
      }
    }
    return t;
  }

  private mrt(list: WebGLTexture[]): MRT {
    const gl = this.gl;
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.drawBuffers(
      list.map((t, i) => {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
        return gl.COLOR_ATTACHMENT0 + i;
      })
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex: list };
  }

  private bind(unit: number, t: WebGLTexture, loc?: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (loc !== undefined) gl.uniform1i(loc, unit);
  }

  private makeOceanMesh() {
    const gl = this.gl;
    const seg = this.seg;
    const g = 1 + TAU / seg;
    const rings = Math.ceil(Math.log(22000 / 0.1) / Math.log(g)) + 1;
    const pos = new Float32Array((rings * seg + 1) * 3);
    const idx: number[] = [];
    for (let j = 0, o = 3; j < rings; j++) {
      const r = 0.1 * g ** j;
      for (let i = 0; i < seg; i++, o += 3) {
        const a = ((i + (j & 1) * 0.5) / seg) * TAU;
        pos[o] = Math.cos(a) * r;
        pos[o + 2] = Math.sin(a) * r;
      }
    }
    for (let i = 0; i < seg; i++) idx.push(0, 1 + ((i + 1) % seg), 1 + i);
    for (let j = 0; j < rings - 1; j++) {
      const a = 1 + j * seg;
      const b = a + seg;
      for (let i = 0; i < seg; i++) {
        const k = (i + 1) % seg;
        if (j & 1) idx.push(a + i, b + k, b + i, a + i, a + k, b + k);
        else idx.push(a + i, a + k, b + i, a + k, b + k, b + i);
      }
    }
    const vao = gl.createVertexArray()!;
    const vb = gl.createBuffer()!;
    const ib = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vb, ib, count: idx.length };
  }

  clearBuffers(): void {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    for (const fbo of this.asmFBO.flat()) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fb);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.ripples.fill(0);
    this.envFrame = 0;
  }

  updateOptics(): void {
    const st = this.state;
    const S = st.sal;
    const T = st.temp;
    const C = st.chl;
    const cl = st.clarity;
    const inv = 1 / Math.max(cl, 0.15);
    const r0 = 999.842594 + 6.793952e-2 * T - 9.09529e-3 * T * T + 1.001685e-4 * T ** 3;
    st.rho =
      r0 +
      (0.824493 - 4.0899e-3 * T + 7.6438e-5 * T * T) * S +
      (-5.72466e-3 + 1.0227e-4 * T) * S ** 1.5 +
      4.8314e-4 * S * S;
    st.sigma = (0.075797 - 1.477e-4 * T - 2.37e-7 * T * T) * (1 + 3.766e-4 * S + 2.347e-6 * S * T);
    const mu =
      (4.2844e-5 + 1 / (0.157 * (T + 64.993) ** 2 - 91.296)) *
      (1 + (1.541 + 1.998e-2 * T) * 1e-3 * S + (7.974 - 7.561e-2 * T) * 1e-6 * S * S);
    st.nu = mu / st.rho;
    st.ior =
      1.31405 +
      (1.779e-4 - 1.05e-6 * T + 1.6e-8 * T * T) * S -
      2.02e-6 * T * T +
      (15.868 + 0.01155 * S - 0.00423 * T) / 550;
    const aw = [0.43 * inv ** 0.65, 0.065 * inv ** 0.78, 0.021 * inv ** 0.72];
    const bw = [0.005 * (0.7 + 0.3 * cl), 0.018 * (0.72 + 0.28 * cl), 0.028 * (0.72 + 0.28 * cl)];
    const aph = [0.018 * C ** 0.68, 0.012 * C ** 0.72, 0.055 * C ** 0.63];
    [650, 550, 460].forEach((lam, i) => {
      st.waterAbs[i] = aw[i] + aph[i] + 0.012 * C ** 0.65 * Math.exp(-0.014 * (lam - 440));
      st.waterScat[i] = bw[i] + 0.3 * C ** 0.62 * 0.0028 * (550 / lam) ** 0.4;
      st.kd[i] = st.waterAbs[i] + st.waterScat[i];
    });
  }

  rebuildSpectrum(): void {
    this.updateOptics();
    const gl = this.gl;
    const st = this.state;
    const N = this.fftN;
    const U = Math.max(st.wind, 0.5);
    const F = 75000;
    const h = st.depth;
    const sr = st.sigma / st.rho;
    const wd = this.sky.state.windAngle;
    const wp = 22 * ((G * G) / (U * F)) ** (1 / 3);
    const swell = (st.swell * st.swell) / 16 / SWELL_M0;
    const rand = makeRng(1337);
    const xi = new Float32Array(N * N * 2);
    const amp = new Float32Array(N * N);
    const out = new Float32Array(N * N * 4);
    let m0 = 0;

    CASCADES.forEach(({ L, kMin, kMax }, c) => {
      const dk = TAU / L;
      for (let i = 0; i < N * N; i++) {
        const r = Math.sqrt(-2 * Math.log(Math.max(1e-7, rand())));
        const a = TAU * rand();
        xi[2 * i] = r * Math.cos(a);
        xi[2 * i + 1] = r * Math.sin(a);
      }
      amp.fill(0);
      for (let z = 0; z < N; z++) {
        for (let x = 0; x < N; x++) {
          const kx = (x - N / 2) * dk;
          const kz = (z - N / 2) * dk;
          const k = Math.hypot(kx, kz);
          if (k < kMin || k >= kMax || k < 1e-6) continue;
          const th = Math.tanh(Math.min(k * h, 25));
          const w = Math.sqrt((G * k + sr * k ** 3) * th);
          const dwdk =
            ((G + 3 * sr * k * k) * th + (G * k + sr * k ** 3) * h * (1 - th * th)) / (2 * w);
          const ang = Math.atan2(kz, kx);
          let S = jonswap(w, U, F) * spread(ang - wd, w, wp, 0);
          if (swell > 0) S += swell * peakShape(w, SWELL_WP, 6) * spread(ang - wd - 0.38, w, SWELL_WP, 24);
          const e = ((S * dwdk) / k) * Math.exp(-k * k * 1.6e-5 - 4 * st.nu * k * k) * dk * dk;
          amp[z * N + x] = Math.sqrt(e / 2);
          m0 += e;
        }
      }
      for (let z = 0; z < N; z++) {
        for (let x = 0; x < N; x++) {
          const i = z * N + x;
          const j = ((N - z) % N) * N + ((N - x) % N);
          const a = amp[i] * Math.SQRT1_2;
          const b = amp[j] * Math.SQRT1_2;
          out.set([xi[2 * i] * a, xi[2 * i + 1] * a, xi[2 * j] * b, -xi[2 * j + 1] * b], 4 * i);
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, this.h0Tex[c]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.FLOAT, out);
    });
    st.hs = 4 * Math.sqrt(m0);
    st.whitecap = 2.95e-6 * U ** 3.52;
  }

  setParams(p: SeaParams): void {
    const st = this.state;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.storm !== undefined) {
      this.sky.setStorm(p.storm);
      st.wind = p.wind ?? (p.storm ? 15 : 6.5);
      st.swell = p.swell ?? (p.storm ? 0.85 : 0.3);
    }
    for (const k of ["wind", "swell", "depth", "sal", "chl", "temp", "clarity"] as const) {
      const value = p[k];
      if (value !== undefined) st[k] = value;
    }
    if (p.pol !== undefined) st.pol = p.pol;
    if (p.bio !== undefined) st.bio = p.bio;
    if (p.paused !== undefined) this.sky.state.paused = p.paused;
    if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    if (p.storm !== undefined || p.wind !== undefined || p.windAngle !== undefined) {
      this.sky.setWind(st.wind, p.windAngle);
    }
    if ([p.storm, p.wind, p.windAngle, p.swell, p.depth, p.sal, p.temp].some((v) => v !== undefined)) {
      this.rebuildSpectrum();
    } else if (p.chl !== undefined || p.clarity !== undefined) {
      this.updateOptics();
    }
    this.envFrame = 0;
  }

  pushRipple(wx: number, wz: number, strength = 1): void {
    this.ripples.set([wx, wz, this.sky.state.time, strength], this.ripIdx * 4);
    this.ripIdx = (this.ripIdx + 1) & 7;
  }

  getMetrics(): SeaMetrics {
    const { hs, rho, sigma, nu, ior, whitecap } = this.state;
    return { hs, rho, sigma, nu, ior, whitecap, turb: this.sky.state.turb };
  }

  update(dt: number, landY = 0): void {
    const gl = this.gl;
    const st = this.state;
    const time = this.sky.state.time;
    const d = this.sky.state.paused ? 0 : Math.min(dt, 0.05);
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevView = gl.getParameter(gl.VIEWPORT) as Int32Array;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(this.fsqVAO);
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 1. Bake HDR Sky+Cloud Reflection EnvMap (every frame on PC, every 2nd frame on Mobile)
    if (!this.isMobile || (this.envFrame & 1) === 0) {
      gl.viewport(0, 0, this.envW, this.envH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.envFBO);
      gl.useProgram(this.pEnv.p);
      this.sky.applyAtmosphereUniforms(this.pEnv.u, this.lastCamPos);
      gl.uniform2f(this.pEnv.u.uEnvSize, this.envW, this.envH);
      draw();
      gl.bindTexture(gl.TEXTURE_2D, this.envTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.envFrame++;

    // 2. 3-Cascade GPU FFT Wave Simulation
    gl.viewport(0, 0, this.fftN, this.fftN);
    CASCADES.forEach(({ L }, c) => {
      let u = this.pSpec.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.specA.fb);
      gl.useProgram(this.pSpec.p);
      this.bind(0, this.h0Tex[c], u.uH0);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uL, L);
      gl.uniform1f(u.uDepth, st.depth);
      gl.uniform1f(u.uSigRho, st.sigma / st.rho);
      gl.uniform2f(u.uCur, 0.22, 0.08);
      draw();

      u = this.pFft.u;
      gl.useProgram(this.pFft.p);
      gl.uniform1i(u.uIn0, 0);
      gl.uniform1i(u.uIn1, 1);
      for (let h = 1; h >= 0; h--) {
        gl.uniform1i(u.uHoriz, h);
        for (let sub = 1; sub < this.fftN; sub <<= 1) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.specB.fb);
          this.bind(0, this.specA.tex[0]);
          this.bind(1, this.specA.tex[1]);
          gl.uniform1i(u.uSub, sub);
          draw();
          [this.specA, this.specB] = [this.specB, this.specA];
        }
      }

      u = this.pAsm.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.asmFBO[c][this.foamFlip].fb);
      gl.useProgram(this.pAsm.p);
      this.bind(0, this.specA.tex[0], u.uIn0);
      this.bind(1, this.specA.tex[1], u.uIn1);
      this.bind(2, this.foam[this.foamFlip][c], u.uFoamPrev);
      gl.uniform1f(u.uChop, clamp(0.75 + st.wind * 0.035, 0.75, 1.28));
      gl.uniform1f(u.uDt, d);
      gl.uniform1f(u.uFoamDecay, 0.52 / (1 + 0.025 * st.sal));
      gl.uniform1f(u.uFoamBias, clamp(0.46 + st.wind * 0.017, 0.46, 0.74));
      gl.uniform1f(u.uFoamGain, 1.9);
      draw();

      gl.bindTexture(gl.TEXTURE_2D, this.derTex[c]);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, this.foam[this.foamFlip ^ 1][c]);
      gl.generateMipmap(gl.TEXTURE_2D);
    });
    this.foamFlip ^= 1;
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
    gl.viewport(prevView[0], prevView[1], prevView[2], prevView[3]);

    if (st.snd && this.actx && this.surfGain && this.surfFilter) {
      const shore = 1 - clamp((Math.max(landY, 0) - 2) / 24, 0, 1);
      const pulse = 0.72 + 0.28 * Math.sin(time * 0.85);
      const rain = this.sky.state.rain;
      this.surfGain.gain.setTargetAtTime(
        clamp((0.035 + st.hs * 0.06 + rain * 0.06) * (0.45 + 0.95 * shore) * pulse, 0.015, 0.26),
        this.actx.currentTime,
        0.15
      );
      this.surfFilter.frequency.setTargetAtTime(
        280 + st.wind * 30 + shore * 220 + rain * 320,
        this.actx.currentTime,
        0.15
      );
    }
  }

  render(
    cam: CameraBasis,
    matVP: Float32Array,
    gridCenter: Vec2 = [cam.pos[0], cam.pos[2]],
    landTex: WebGLTexture | null = null
  ): void {
    this.lastCamPos = [cam.pos[0], cam.pos[1], cam.pos[2]];
    const gl = this.gl;
    const st = this.state;
    const hasLand = landTex ? 1 : 0;
    const u = this.pWater.u;
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    if (hasLand) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.BLEND);
    }

    gl.useProgram(this.pWater.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform2f(u.uGridCenter, gridCenter[0], gridCenter[1]);
    gl.uniform3fv(u.uWaterAbs, st.waterAbs);
    gl.uniform3fv(u.uWaterScat, st.waterScat);
    gl.uniform3fv(u.uKd, st.kd);

    const floats = {
      uSeg: this.seg,
      uHasLand: hasLand,
      uLandSize: this.landSize,
      uIor: st.ior,
      uPolarize: st.pol ? 1 : 0,
      uBioOn: st.bio ? 1 : 0,
      uDepth: st.depth,
      uWhitecap: st.whitecap,
      uIsMobile: this.isMobile ? 1 : 0,
    };
    for (const [name, value] of Object.entries(floats)) gl.uniform1f(u[name], value);

    gl.uniform4fv(u.uRipples, this.ripples);
    for (let c = 0; c < CASCADES.length; c++) {
      this.bind(c, this.dispTex[c], u["uDisp" + c]);
      this.bind(3 + c, this.derTex[c], u["uDer" + c]);
      this.bind(6 + c, this.foam[this.foamFlip][c], u["uFoam" + c]);
    }
    this.bind(9, landTex ?? this.dispTex[0], u.uLand);
    this.bind(10, this.envTex, u.uSkyEnv);

    gl.bindVertexArray(this.mesh.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  setAudioEnabled(enabled: boolean): void {
    this.state.snd = enabled;
    if (!enabled) {
      if (this.surfGain && this.actx) this.surfGain.gain.setTargetAtTime(0, this.actx.currentTime, 0.1);
      return;
    }
    if (!this.actx) {
      const w = globalThis as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const AC = w.AudioContext ?? w.webkitAudioContext;
      if (!AC) return;
      const a = (this.actx = new AC());
      const buf = a.createBuffer(1, a.sampleRate * 3, a.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) {
        const n = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + n * 0.029;
        b1 = 0.985 * b1 + n * 0.032;
        b2 = 0.95 * b2 + n * 0.048;
        d[i] = (b0 + b1 + b2 + n * 0.015) * 0.35;
      }
      const src = a.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      this.surfFilter = a.createBiquadFilter();
      this.surfFilter.type = "lowpass";
      this.surfFilter.frequency.value = 380;
      this.surfGain = a.createGain();
      this.surfGain.gain.value = 0;
      src.connect(this.surfFilter).connect(this.surfGain).connect(a.destination);
      src.start();
    }
    void this.actx.resume();
  }

  playThunder(distM: number): void {
    const a = this.actx;
    if (!this.state.snd || !a || a.state !== "running") return;
    const t0 = a.currentTime + distM / 343;
    const len = Math.floor(a.sampleRate * 2.4);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (a.sampleRate * 0.85));
    const src = a.createBufferSource();
    const lp = a.createBiquadFilter();
    const g = a.createGain();
    src.buffer = buf;
    lp.type = "lowpass";
    lp.frequency.value = clamp(180 - distM * 0.04, 65, 160);
    g.gain.setValueAtTime(0.35, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 2.3);
    src.connect(lp).connect(g).connect(a.destination);
    src.start(t0);
  }

  reset(): void {
    Object.assign(this.state, {
      wind: 6.5,
      swell: 0.3,
      depth: 160,
      sal: 35,
      chl: 0.18,
      temp: 22,
      clarity: 1.15,
      pol: false,
      bio: true,
    });
    this.sky.setWind(this.state.wind);
    this.clearBuffers();
    this.rebuildSpectrum();
  }

  dispose(): void {
    const gl = this.gl;
    [this.pSpec, this.pFft, this.pAsm, this.pEnv, this.pWater].forEach((p) =>
      gl.deleteProgram(p.p)
    );
    gl.deleteVertexArray(this.fsqVAO);
    gl.deleteVertexArray(this.mesh.vao);
    gl.deleteBuffer(this.mesh.vb);
    gl.deleteBuffer(this.mesh.ib);
    [
      ...this.h0Tex,
      ...this.dispTex,
      ...this.derTex,
      ...this.foam.flat(),
      ...this.specA.tex,
      ...this.specB.tex,
      this.envTex,
    ].forEach((t) => gl.deleteTexture(t));
    [this.specA, this.specB, ...this.asmFBO.flat()].forEach((m) => gl.deleteFramebuffer(m.fb));
    gl.deleteFramebuffer(this.envFBO);
    void this.actx?.close();
    this.actx = null;
  }
}
