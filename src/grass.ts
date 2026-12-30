import { CameraBasis, FSQ_VS, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec2, Vec3, clamp, lerp, makeProgram, smoothstep } from "./sky";

export interface MRT { fb: WebGLFramebuffer; tex: WebGLTexture[]; }
export interface GrassOptions { isMobile?: boolean; landSize?: number; landN?: number; nearGrid?: number; midGrid?: number; }
export interface GrassParams {
  hour?: number; wind?: number; windAngle?: number; storm?: boolean; paused?: boolean;
  chlorophyll?: number; senescence?: number; moisture?: number; preset?: number;
  baseColor?: Vec3; tipColor?: Vec3; pol?: boolean; snd?: boolean;
  bladeHeightMin?: number; bladeHeightMax?: number; bladeWidthMin?: number; bladeWidthMax?: number;
  clumpSize?: number; clumpRadius?: number; windStrength?: number; swayStrength?: number;
  backLightStrength?: number; roughness?: number; aoPower?: number;
}
export interface GrassMetrics {
  uStar: number; canopyWind: number; eigenFreqHz: number; strouhalHz: number;
  flexuralRigidity: number; dragLoadN: number; dewAmount: number; chlorophyll: number; lai: number;
}
export interface GrassState {
  bladeHeightMin: number; bladeHeightMax: number; bladeWidthMin: number; bladeWidthMax: number;
  bendAmountMin: number; bendAmountMax: number; clumpSize: number; clumpRadius: number;
  chlorophyll: number; senescence: number; moisture: number; preset: number; useCustomColors: boolean;
  baseColor: Vec3; tipColor: Vec3; transColor: Vec3; aoPower: number; backLightStrength: number;
  roughness: number; waxIor: number; pol: boolean; snd: boolean; windStrength: number;
  swayStrength: number; uStar: number; canopyWind: number; eigenFreqHz: number; strouhalHz: number;
  flexuralRigidity: number; dragLoadN: number; canopyAlpha: number; dewAmount: number;
  dewBend: number; convectionSpeed: number; lai: number;
}

export const TIP_COLOR_PRESETS: Vec3[] = [
  [0.243, 0.553, 0.184],
  [0.294, 0.294, 0.294],
  [0.549, 0.314, 0.180],
  [0.129, 0.329, 0.424],
  [0.486, 0.486, 0.133]
];

export const BLADE_SEGMENTS = 12;
export const seededRandom = (seed: number) => { const x = Math.sin(seed) * 10000; return x - Math.floor(x); };
export const getGrassBladesCount = (gridSize: number) => gridSize * gridSize;

const G = 9.81, RHO_A = 1.225, RHO_B = 920, THICK = 0.00038, KEEL = 3.2, VOGEL = -0.68, STROUHAL = 0.21, VK = 0.41;
const NEAR_PATCH = 42, MID_PATCH = 116;

const NOISE_UTILS = `
float h11(float p){p=fract(p*0.1031);p*=p+33.33;p*=p+p;return fract(p);}
vec2 h21(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
vec2 sNorm(vec2 v){float m=dot(v,v);return m>1e-6?v*inversesqrt(m):vec2(1.,0.);}
vec2 rot2(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(v.x*c-v.y*s,v.x*s+v.y*c);}
vec3 rotAx(vec3 v,vec3 ax,float a){return mix(dot(ax,v)*ax,v,cos(a))+cross(ax,v)*sin(a);}
vec3 m289(vec3 x){return x-floor(x*(1./289.))*289.;}vec2 m289(vec2 x){return x-floor(x*(1./289.))*289.;}
vec3 perm(vec3 x){return m289((x*34.+1.)*x);}
float snoise(vec2 v){const vec4 C=vec4(0.2113248654,0.3660254038,-0.5773502692,0.0243902439);vec2 i=floor(v+dot(v,C.yy)),x0=v-i+dot(i,C.xx),i1=x0.x>x0.y?vec2(1.,0.):vec2(0.,1.);
vec4 x12=x0.xyxy+C.xxzz;x12.xy-=i1;i=m289(i);vec3 p=perm(perm(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.)),m=max(0.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.);
m=m*m;m=m*m;vec3 x=2.*fract(p*C.www)-1.,h=abs(x)-0.5,a0=x-floor(x+0.5);m*=1.79284291-0.85373472*(a0*a0+h*h);
return 130.*dot(m,vec3(a0.x*x0.x+h.x*x0.y,a0.yz*x12.xz+h.yz*x12.yw));}
float fbmG(vec2 p){float v=0.,a=0.5;for(int i=0;i<4;i++){v+=a*(snoise(p)*0.5+0.5);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=0.5;}return clamp(v,0.,1.);}
vec2 cellXZ(ivec2 id,vec2 bc,int gs,float sp){vec2 c=bc+vec2(id-(gs>>1));return(c+0.5)*sp+(h21(c)-0.5)*(sp*0.85);}`;

const shaders = () => ({
  COMP_FS: `#version 300 es
precision highp float;
const float PI=3.14159265359,TWO_PI=6.28318530718;
${NOISE_UTILS}
uniform int uGridSize;uniform vec2 uBaseCell,uWindDir;
uniform float uSpacing,uHMin,uHMax,uWMin,uWMax,uBMin,uBMax,uClumpSz,uClumpR,uWindTime,uWindStr,uConvSpd;
layout(location=0)out vec4 oBlade;layout(location=1)out vec4 oClump;layout(location=2)out vec4 oMotion;
void main(){ivec2 id=ivec2(gl_FragCoord.xy);vec2 wXZ=cellXZ(id,uBaseCell,uGridSize,uSpacing);
vec2 cell=wXZ/uClumpSz,bc=floor(cell),best=vec2(0.);float md=1e9;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 nc=bc+vec2(i,j),df=cell-(nc+h21(nc+vec2(17.13,31.71)));float d2=dot(df,df);if(d2<md){md=d2;best=nc;}}
float distC=sqrt(md)*uClumpSz;vec2 cW=(best+h21(best+vec2(17.13,31.71)))*uClumpSz,toC=sNorm(cW-wXZ);
float r=clamp(distC/max(uClumpR,1e-4),0.,1.),t=clamp((r-0.7)/0.3,0.,1.),pres=1.-t*t*(3.-2.*t);
vec2 c1=h21(best*11.),c2=h21(best*23.),b1=h21(wXZ*13.),b2=h21(wXZ*29.);
vec4 cp=vec4(mix(uHMin,uHMax,c1.x),mix(uWMin,uWMax,c1.y),mix(uBMin,uBMax,c2.x),snoise(best*0.1)*0.5+0.5);
vec4 bp=vec4(cp.x*mix(0.7,1.3,b1.x),cp.y*mix(0.7,1.3,b1.y),cp.z*mix(0.8,1.2,b2.x),cp.w);
float bh=h11(dot(wXZ,vec2(37.,17.))),ls=h11(dot(wXZ,vec2(19.3,53.7))),cs=h11(dot(best,vec2(47.3,61.7)));
float ba=atan(toC.y,toC.x)+(bh-0.5)*1.2+(h11(dot(best,vec2(9.7,3.1)))-0.5)*0.5;
vec2 wd=sNorm(uWindDir),pw=vec2(-wd.y,wd.x);float al=dot(wXZ,wd),ac=dot(wXZ,pw);
float turb=fbmG(wXZ*0.25-wd*uWindTime*(0.6+uConvSpd*0.12));
float kh=0.5+0.5*sin(al*0.42-uWindTime*(1.2+uConvSpd*0.38)+snoise(vec2(al*0.08,ac*0.18))*3.2);
float ws=clamp(mix(turb,turb*(0.55+0.65*kh),0.55)*uWindStr,0.,1.5);
float wa=atan(wd.y,wd.x),fa=ba+atan(sin(wa-ba),cos(wa-ba))*clamp(0.6*ws,0.,1.);
oBlade=bp;oClump=vec4(toC,pres,cs);oMotion=vec4((atan(sin(fa),cos(fa))+PI)/TWO_PI,bh,ws,ls);}`,

  GRASS_VS: `#version 300 es
precision highp float;
const float PI=3.14159265359,TWO_PI=6.28318530718;
${NOISE_UTILS}
layout(location=0)in vec2 aUv;
uniform mat4 uVP;uniform vec3 uSun,uMoon,uCamPos,uCullParams;
uniform vec2 uBaseCell,uWindDir,uWindDist,uLOD,uInnerCull;
uniform sampler2D uLand,uMeta,uTexBlade,uTexClump,uTexMotion;
uniform int uGridSize;uniform float uSpacing,uLandSize,uLandN,uHasMeta,uWidthMul,uHeightMul,uSegs,uTime,uWind,uSwayStr,uEigen,uStrouhal,uDrag,uCanAlpha,uDewBend,uRecovery;
uniform vec4 uBend[8],uBendDir[8];
out float vH,vCS,vBS,vSh,vCoast,vBT,vGH,vAO,vCrush;out vec2 vUv,vToC;out vec3 vW,vN,vT,vS,vTN;
vec4 lFast(vec2 p){vec2 u=p/uLandSize+0.5;return(u.x<=0.002||u.x>=0.998||u.y<=0.002||u.y>=0.998)?vec4(-58.,0.,0.,2.2):textureLod(uLand,u,0.);}
vec4 lSmooth(vec2 p){vec2 u=p/uLandSize+0.5;if(u.x<=0.003||u.x>=0.997||u.y<=0.003||u.y>=0.997)return vec4(-58.,0.,0.,2.2);
vec2 st=u*uLandN-0.5,f=fract(st),f2=f*f,f3=f2*f,w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w2=(1.+3.*f+3.*f2-3.*f3)/6.,w3=f3/6.,g0=w0+w1,g1=w2+w3,h0=(1.-w1/g0+f)/uLandN,h1=(1.+w3/g1-f)/uLandN;
return g0.y*(g0.x*textureLod(uLand,u-h0,0.)+g1.x*textureLod(uLand,vec2(u.x+h1.x,u.y-h0.y),0.))+g1.y*(g0.x*textureLod(uLand,vec2(u.x-h0.x,u.y+h1.y),0.)+g1.x*textureLod(uLand,u+h1,0.));}
vec3 bez(vec3 a,vec3 b,vec3 c,vec3 d,float t){float u=1.-t;return u*u*u*a+3.*u*u*t*b+3.*u*t*t*c+t*t*t*d;}
vec3 bezT(vec3 a,vec3 b,vec3 c,vec3 d,float t){float u=1.-t;return 3.*u*u*(b-a)+6.*u*t*(c-b)+3.*t*t*(d-c);}
void main(){ivec2 tc=ivec2(gl_InstanceID%uGridSize,gl_InstanceID/uGridSize);vec2 wXZ=cellXZ(tc,uBaseCell,uGridSize,uSpacing);
vec4 ld=lSmooth(wXZ),mt=uHasMeta>0.5?textureLod(uMeta,clamp(wXZ/uLandSize+0.5,0.,1.),0.):vec4(0.);
float th=ld.r,bt=ld.a;vec2 sl=ld.gb;
float gEl=smoothstep(bt-0.15,bt+1.55,th),lM=gEl*(1.-smoothstep(0.55,0.88,length(sl)))*(1.-smoothstep(0.18,0.65,mt.g));
if(lM<=0.015){gl_Position=vec4(2.,2.,2.,1.);return;}
vec4 bp=texelFetch(uTexBlade,tc,0),cd=texelFetch(uTexClump,tc,0),ms=texelFetch(uTexMotion,tc,0);
float dist=length(uCamPos-vec3(wXZ.x,th,wXZ.y)),bh=ms.y,cw=smoothstep(uCullParams.x,uCullParams.y,dist);
float ig=uInnerCull.y>0.01?smoothstep(uInnerCull.x,uInnerCull.y,dist):1.;
float fPres=cd.z*lM*ig*(1.-step(1.-cw,bh))*(1.-smoothstep(1.-cw,1.1-cw,bh));
if(fPres<=0.005){gl_Position=vec4(2.,2.,2.,1.);return;}
float shT=aUv.y,s=(aUv.x-0.5)*2.,vr=floor(shT*uSegs+0.5),posT=mix(vr,floor(vr*0.5)*2.,step(0.5,smoothstep(uLOD.x,uLOD.y,dist)))/uSegs;
float H=bp.x*mix(0.68,1.24,fbmG(wXZ*0.016))*mix(0.58,1.,gEl)*uHeightMul*mix(1.,0.72,mt.r),W=bp.y*uWidthMul,B=bp.z+uDewBend*H;
float bType=floor(clamp(bp.w,0.,0.999)*3.),fa=ms.x*TWO_PI,ws=ms.z*(uWindDist.y>0.?1.-smoothstep(uWindDist.x,uWindDist.y,dist):1.);
vec3 p0=vec3(0.),p3=vec3(0.,H,0.),p1=bType<0.5?vec3(0.,H*0.4,B*0.5):bType<1.5?vec3(0.,H*0.35,B*0.6):vec3(0.,H*0.3,B*0.7);
vec3 p2=bType<0.5?vec3(0.,H*0.75,B*0.7):bType<1.5?vec3(0.,H*0.7,B*0.8):vec3(0.,H*0.65,B);
float l1=length(p1-p0),l2=length(p2-p1),l3=length(p3-p2);
p1.xz=rot2(p1.xz,fa);p2.xz=rot2(p2.xz,fa);p3.xz=rot2(p3.xz,fa);
vec2 w2=sNorm(uWindDir);vec3 Wv=vec3(w2.x,0.,w2.y),CW=vec3(-w2.y,0.,w2.x);
float defl=ws*uDrag*H;
p1+=Wv*(defl*0.14*exp(-uCanAlpha*0.65))+vec3(0.,-uDewBend*H*0.08,0.);
p2+=Wv*(defl*0.44*exp(-uCanAlpha*0.30))+vec3(0.,-uDewBend*H*0.22,0.);
p3+=Wv*(defl*0.92)+vec3(0.,-uDewBend*H*0.42,0.);
float sd=fract(bh*3.567),gust=0.65+0.35*sin(uTime*0.4+sd*TWO_PI),wv=dot(wXZ,w2)*0.16;
float bf=clamp(mix(0.45,1.55,sd)+uEigen*0.22*clamp(0.6/max(H,0.15),0.5,2.),0.4,7.5),ph=bh*TWO_PI+wv;
float lo=sin(uTime*bf+ph+posT*2.1),hi=sin(uTime*min(uStrouhal,16.)+ph*1.7+posT*4.8),amp=H*ws*uSwayStr;
vec3 sDir=normalize(Wv+CW*(hi*0.36));
p1+=sDir*(lo*amp*gust*0.2+hi*amp*0.04);p2+=sDir*(lo*amp*gust*0.54+hi*amp*0.12);p3+=sDir*(lo*amp*gust+hi*amp*0.25);
vec2 fc=wXZ-uCamPos.xz;float cdC=length(fc);
if(cdC<0.95&&uCamPos.y-th<4.5){float pp=(1.-smoothstep(0.15,0.95,cdC))*H*0.58;vec2 aw=fc/max(cdC,0.01);vec3 a3=vec3(aw.x,-0.25,aw.y);p1+=a3*pp*0.25;p2+=a3*pp*0.65;p3+=a3*pp;}
vec2 trB=vec2(0.);float crush=0.;
for(int i=0;i<8;i++){vec4 b=uBend[i],bd=uBendDir[i];if(bd.z>0.){float age=uTime-b.z;if(age>=0.&&age<18.){vec2 rel=wXZ-b.xy;float d=length(rel)/max(b.w,0.05);
if(d<1.){float f=pow(1.-d*d,2.)*bd.z*exp(-uRecovery*age);vec2 rd=length(rel)>1e-4?normalize(rel):vec2(1.,0.);vec2 pd=length(bd.xy)>1e-3?normalize(mix(rd,normalize(bd.xy),0.7)):rd;trB+=pd*f;crush=max(crush,clamp(f*0.85,0.,1.));}}}}
if(crush>0.005){vec3 t3=vec3(trB.x,0.,trB.y)*H;p1+=t3*0.25+vec3(0.,-crush*H*0.15,0.);p2+=t3*0.62+vec3(0.,-crush*H*0.36,0.);p3+=t3+vec3(0.,-crush*H*0.62,0.);}
p1=p0+normalize(p1-p0+vec3(0.,1e-5,0.))*l1;p2=p1+normalize(p2-p1+vec3(0.,1e-5,0.))*l2;p3=p2+normalize(p3-p2+vec3(0.,1e-5,0.))*l3;
p1.y=max(p1.y,0.01);p2.y=max(p2.y,0.02);p3.y=max(p3.y,0.02);
vec3 sp=bez(p0,p1,p2,p3,posT),tg=normalize(bezT(p0,p1,p2,p3,posT)+vec3(0.,1e-5,0.));
vec2 fd=rot2(vec2(0.,1.),fa);vec3 side=cross(vec3(fd.x,0.,fd.y),tg);side=length(side)>1e-4?normalize(side):vec3(1.,0.,0.);
vec3 norm=normalize(cross(side,tg));
float wFac=(shT+0.35)*pow(max(1.-shT,0.0001),0.9)*step(shT,0.999);
vec3 lp=sp+side*(W*mix(1.,uCullParams.z,cw))*wFac*s*fPres;
vec3 tN=normalize(vec3(-sl.x,1.,-sl.y)),ax=cross(vec3(0.,1.,0.),tN);
if(length(ax)>0.001){float ang=acos(clamp(tN.y,-1.,1.));ax=normalize(ax);lp=rotAx(lp,ax,ang);tg=normalize(rotAx(tg,ax,ang));side=normalize(rotAx(side,ax,ang));norm=normalize(rotAx(norm,ax,ang));}
float rH=length(wXZ-uCamPos.xz);vec3 pW=lp+vec3(wXZ.x,th-0.025-rH*rH/(2.*6371000.),wXZ.y);
vec3 cD=normalize(uCamPos-pW);float cs=dot(cD,side),eM=(aUv.x-0.5)*cs*pow(abs(cs),0.85),cM=pow(max(1.-shT,0.0001),0.5)*pow(shT+0.05,0.33);
pW.xz+=sNorm(norm.xz)*(0.02*eM*cM*fPres);
vec3 L=uSun.y>-0.03?uSun:uMoon;float sh=1.,st=1.8;
for(int i=0;i<10;i++){vec3 q=vec3(wXZ.x,th+0.25,wXZ.y)+L*st;sh=min(sh,smoothstep(-0.01,0.028,(q.y-lFast(q.xz).r)/st));if(sh<=0.01)break;st*=1.42;}
vN=norm;vT=tg;vS=side;vToC=cd.xy;vW=pW;vUv=aUv;vH=shT;vCS=cd.w;vBS=bh;vSh=sh;vTN=tN;
vCoast=1.-smoothstep(bt,bt+3.2,th);vBT=bt;vGH=th;vAO=mt.r;vCrush=crush;gl_Position=uVP*vec4(pW,1.);}`,

  GRASS_FS: `#version 300 es
${SKY_COMMON_GLSL}
${NOISE_UTILS}
uniform vec3 uBaseCol,uTipCol,uTransCol,uCullParams;uniform float uAOPow,uBackStr,uRough,uWaxIor,uDew,uPolarize;
in float vH,vCS,vBS,vSh,vCoast,vBT,vGH,vAO,vCrush;in vec2 vUv,vToC;in vec3 vW,vN,vT,vS,vTN;out vec4 fragColor;
vec2 fresD(float c,float e){c=clamp(c,0.,1.);float s2=(1.-c*c)/(e*e);if(s2>=1.)return vec2(1.);float ct=sqrt(max(1.-s2,0.)),rs=(c-e*ct)/max(c+e*ct,1e-5),rp=(e*c-ct)/max(e*c+ct,1e-5);return vec2(rs*rs,rp*rp);}
float hg(float g,float mu){return(1.-g*g)/(4.*PI*pow(max(1.+g*g-2.*g*mu,0.001),1.5));}
vec3 meadowG(vec2 p,float h,float bt){vec3 c=mix(vec3(0.055,0.165,0.035),vec3(0.145,0.305,0.058),fbm(p*0.011)*0.65+noise(p*0.075)*0.35);
c=mix(c,vec3(0.22,0.33,0.072),smoothstep(0.55,0.85,fbm(p*0.024+5.1))*0.55)*(0.82+0.32*noise(p*0.65));return mix(c,vec3(0.24,0.31,0.11),(1.-smoothstep(bt,bt+3.2,h))*0.45);}
void main(){vec3 T=normalize(vT),S=normalize(vS),bN=normalize(gl_FrontFacing?vN:-vN),gN=normalize(vTN);
float u=vUv.x-0.5,m01=smoothstep(-0.25,0.25,u),ny=mix(m01,1.-m01,smoothstep(0.42,0.45,abs(u)))*2.-1.;
vec3 geoN=normalize(bN+S*ny*0.35),cv=uCamPos-vW;float dist=length(cv);vec3 V=cv/max(dist,1e-4);
vec3 cN=normalize(vec3(vToC.x,0.7,vToC.y)),lN=normalize(mix(normalize(mix(geoN,cN,pow(max(1.-vH,0.0001),0.7)*smoothstep(4.,14.,dist))),gN,smoothstep(uCullParams.x,uCullParams.y,dist)));
vec3 tip=mix(uTipCol*(0.85+0.3*fbm(vW.xz*0.014)),vec3(0.42,0.44,0.19),vCoast*0.42),alb=mix(uBaseCol,tip,pow(clamp(vH,0.,1.),0.88));
alb*=mix(0.95,1.05,smoothstep(0.,1.,length(vToC)))*mix(0.9,1.1,vCS)*mix(0.95,1.03,vBS)*(0.7+0.3*(snoise(vUv*vec2(5.,10.)+vec2(vBS,vCS))*0.5+0.5));
float ao=mix(0.35,1.,clamp(pow(max(vH,0.0001),uAOPow),0.,1.))*(1.-vAO*0.48);alb*=ao*(1.-vCrush*0.2);
alb=mix(alb,vec3(dot(alb,vec3(0.333))),smoothstep(8.,22.,dist)*0.25);
alb=mix(alb,meadowG(vW.xz,vGH,vBT),smoothstep(uCullParams.x,uCullParams.y,dist)*0.55);
vec3 L=uSun.y>-0.03?uSun:uMoon,E=uSun.y>-0.03?sunColor()*3.6:moonColor()*2.1;
float sVis=vSh*(1.-vAO*0.5),wNL=clamp((dot(lN,L)+0.34)/1.34,0.,1.);
vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(lN.x,0.2,lN.z))),0.42);
vec3 H=normalize(L+V);vec2 fr=fresD(max(dot(V,H),0.),uWaxIor);float F=mix(0.5*(fr.x+fr.y),0.08*fr.x+0.92*fr.y,uPolarize);
float effR=clamp(uRough*(1.-0.55*uDew),0.08,0.92),th=dot(normalize(T+lN*(0.14*(vBS-0.5))),H),sinTH=sqrt(max(1.-th*th,0.));
float spec=pow(sinTH,mix(120.,16.,effR*effR))*F*max(dot(lN,L),0.)*(0.32+0.95*uDew)*sVis;
float gBack=clamp(dot(-lN,L),0.,1.)*smoothstep(0.,0.6,1.-max(dot(bN,V),0.))*pow(max(1.-vH,0.0001),1.3);
vec3 trans=E*mix(tip*1.5,uTransCol,0.5)*(gBack+hg(0.62,dot(-V,L))*0.6*(0.3+0.7*vH))*uBackStr*sVis;
vec3 col=alb*(E*wNL*sVis+amb*0.88)+trans+E*spec;
if(uDew>0.03&&dist<14.){vec2 cl=floor(vUv*vec2(6.,24.)+vec2(vBS*43.,vCS*29.));col+=E*pow(max(dot(geoN,H),0.),180.)*step(0.91-0.08*uDew,hash(cl))*smoothstep(0.25,0.85,vH)*uDew*(1.-smoothstep(4.,14.,dist))*3.8*sVis;}
float fogD=mix(5200.,820.,clamp(uRain+uTurb*4.,0.,1.));
col=mix(col,clearSky(normalize(vec3(-V.x,0.008,-V.z))),1.-exp(-pow(dist/fogD,1.4)));
fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);}`
});

export class GrassSystem {
  readonly gl: WebGL2RenderingContext;
  readonly sky: SkySystem;
  readonly state: GrassState;
  landSize: number;
  landN: number;

  private readonly mob: boolean;
  private readonly nearGrid: number;
  private readonly midGrid: number;
  private readonly segs: number;
  private readonly pComp: GLProgram;
  private readonly pGrass: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject;
  private readonly blade: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number };
  private readonly nearMRT: MRT;
  private readonly midMRT: MRT;
  private readonly dummyTex: WebGLTexture;
  private readonly bendPos = new Float32Array(32);
  private readonly bendDir = new Float32Array(32);
  private bendIdx = 0;
  private nearBaseX = 0;
  private nearBaseZ = 0;
  private midBaseX = 0;
  private midBaseZ = 0;
  private actx: AudioContext | null = null;
  private rustleGain: GainNode | null = null;
  private rustleFilter: BiquadFilterNode | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: GrassOptions = {}) {
    this.gl = gl;
    this.sky = sky;
    this.mob = options.isMobile ?? false;
    this.landSize = options.landSize ?? 1600;
    this.landN = options.landN ?? 1024;
    this.nearGrid = options.nearGrid ?? (this.mob ? 160 : 288);
    this.midGrid = options.midGrid ?? (this.mob ? 112 : 192);
    this.segs = this.mob ? 6 : BLADE_SEGMENTS;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      throw new Error("Half-float WebGL2 render targets required.");
    }

    this.state = {
      bladeHeightMin: 0.42, bladeHeightMax: 0.84, bladeWidthMin: 0.018, bladeWidthMax: 0.052,
      bendAmountMin: 0.22, bendAmountMax: 0.62, clumpSize: 0.8, clumpRadius: 1.5,
      chlorophyll: 44, senescence: 0.06, moisture: 0.35, preset: 0, useCustomColors: true,
      baseColor: [0.032, 0.095, 0.02], tipColor: [...TIP_COLOR_PRESETS[0]], transColor: [0.42, 0.66, 0.14],
      aoPower: 1.75, backLightStrength: 0.48, roughness: 0.34, waxIor: 1.44, pol: false, snd: false,
      windStrength: 0.38, swayStrength: 0.11, uStar: 0.4, canopyWind: 3.2, eigenFreqHz: 2.2,
      strouhalHz: 9, flexuralRigidity: 1e-6, dragLoadN: 0.002, canopyAlpha: 2.1, dewAmount: 0.1,
      dewBend: 0.01, convectionSpeed: 2.4, lai: 3.2
    };

    const sh = shaders();
    this.pComp = makeProgram(gl, FSQ_VS, sh.COMP_FS);
    this.pGrass = makeProgram(gl, sh.GRASS_VS, sh.GRASS_FS);
    this.fsqVAO = gl.createVertexArray()!;
    this.blade = this.makeBladeMesh(this.segs);
    this.nearMRT = this.makeMRT(this.nearGrid);
    this.midMRT = this.makeMRT(this.midGrid);

    this.dummyTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);

    this.updatePhysics();
    this.stepCompute(0, 0, 2);
  }

  private makeMRT(n: number): MRT {
    const gl = this.gl, fb = gl.createFramebuffer()!;
    const tex = [0, 1, 2].map(() => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, n, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.drawBuffers(tex.map((t, i) => { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); return gl.COLOR_ATTACHMENT0 + i; }));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex };
  }

  private makeBladeMesh(segs: number) {
    const gl = this.gl, uvs: number[] = [], idx: number[] = [];
    for (let s = 0; s <= segs; s++) uvs.push(0, s / segs, 1, s / segs);
    for (let s = 0; s < segs; s++) { const a = s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const vao = gl.createVertexArray()!, vb = gl.createBuffer()!, ib = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vb, ib, count: idx.length };
  }

  updatePhysics(): void {
    const st = this.state, U10 = Math.max(this.sky.state.wind, 0.2), hM = 0.5 * (st.bladeHeightMin + st.bladeHeightMax), wM = 0.5 * (st.bladeWidthMin + st.bladeWidthMax);
    st.lai = clamp((this.nearGrid * this.nearGrid / (NEAR_PATCH * NEAR_PATCH)) * hM * wM * 0.55, 0.4, 8.5);
    st.canopyAlpha = clamp(1.2 + 0.35 * st.lai, 1.3, 4.2);
    const d0 = 0.67 * hM, z0 = Math.max(0.13 * hM, 0.01);
    st.uStar = (VK * U10) / Math.log((10 - d0) / z0);
    st.canopyWind = Math.max(0.1, (st.uStar / VK) * Math.log(Math.max((hM - d0) / z0, 1.35)));
    st.convectionSpeed = 0.72 * st.canopyWind;
    const turgor = clamp(0.25 + 0.75 * Math.sqrt(st.moisture), 0.25, 1), E = lerp(0.55e9, 2.35e9, turgor) * (1 - 0.35 * st.senescence);
    st.flexuralRigidity = E * ((wM * THICK ** 3) / 12) * KEEL;
    st.eigenFreqHz = clamp((3.516 / (2 * Math.PI * hM * hM)) * Math.sqrt(st.flexuralRigidity / Math.max(RHO_B * wM * THICK, 1e-6)), 0.6, 9);
    st.strouhalHz = clamp((STROUHAL * st.canopyWind) / Math.max(wM, 0.008), 1.5, 22);
    st.dragLoadN = 0.5 * RHO_A * 1.15 * wM * hM * Math.pow(st.canopyWind, 2 + VOGEL);
    const dawn = Math.exp(-(((this.sky.state.hour - 6.2) / 3.4) ** 2)), night = (1 - smoothstep(-0.05, 0.14, this.sky.state.sun[1])) * 0.55;
    st.dewAmount = clamp((dawn * 0.85 + night * 0.45) * (0.35 + 0.65 * st.moisture) + this.sky.state.rain * 0.9, 0, 1);
    st.waxIor = lerp(1.45, 1.333, st.dewAmount * 0.75);
    st.dewBend = clamp((st.dewAmount * 0.00018 * (wM / 0.03) * (hM / 0.6) * G * hM ** 3) / Math.max(8 * st.flexuralRigidity, 1e-7), 0, 0.32);

    if (!st.useCustomColors) {
      const cab = clamp(st.chlorophyll, 5, 85), sen = clamp(st.senescence, 0, 1), wet = 1 - 0.22 * st.moisture;
      const kC = [0.022, 0.0048, 0.036], kA = [0.003, 0.011, 0.048], kD = [0.004, 0.009, 0.026];
      for (let i = 0; i < 3; i++) {
        const tau = cab * (1 - 0.78 * sen) * kC[i] + (10 + 35 * sen) * kA[i] + sen * 22 * kD[i];
        st.tipColor[i] = clamp(Math.exp(-tau * 0.85) * 0.62 * wet, 0.015, 0.85);
        st.baseColor[i] = clamp(Math.exp(-(tau * 1.85 + 0.45) * 0.95) * 0.26 * wet, 0.006, 0.45);
        st.transColor[i] = clamp(Math.exp(-tau * 0.52) * 0.92, 0.04, 0.96);
      }
    }
  }

  cyclePreset(): number {
    this.state.preset = (this.state.preset + 1) % TIP_COLOR_PRESETS.length;
    this.state.tipColor = [...TIP_COLOR_PRESETS[this.state.preset]];
    this.state.useCustomColors = true;
    return this.state.preset;
  }

  setParams(p: GrassParams): void {
    const st = this.state;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.storm !== undefined) this.sky.setStorm(p.storm);
    if (p.wind !== undefined || p.windAngle !== undefined) this.sky.setWind(p.wind ?? this.sky.state.wind, p.windAngle);
    if (p.paused !== undefined) this.sky.state.paused = p.paused;
    if (p.bladeHeightMin !== undefined) st.bladeHeightMin = p.bladeHeightMin;
    if (p.bladeHeightMax !== undefined) st.bladeHeightMax = p.bladeHeightMax;
    if (p.bladeWidthMin !== undefined) st.bladeWidthMin = p.bladeWidthMin;
    if (p.bladeWidthMax !== undefined) st.bladeWidthMax = p.bladeWidthMax;
    if (p.clumpSize !== undefined) st.clumpSize = p.clumpSize;
    if (p.clumpRadius !== undefined) st.clumpRadius = p.clumpRadius;
    if (p.windStrength !== undefined) st.windStrength = p.windStrength;
    if (p.swayStrength !== undefined) st.swayStrength = p.swayStrength;
    if (p.backLightStrength !== undefined) st.backLightStrength = p.backLightStrength;
    if (p.roughness !== undefined) st.roughness = p.roughness;
    if (p.aoPower !== undefined) st.aoPower = p.aoPower;
    if (p.pol !== undefined) st.pol = p.pol;
    if (p.chlorophyll !== undefined) { st.chlorophyll = p.chlorophyll; st.useCustomColors = false; }
    if (p.senescence !== undefined) { st.senescence = p.senescence; st.useCustomColors = false; }
    if (p.moisture !== undefined) st.moisture = p.moisture;
    if (p.preset !== undefined) { st.preset = ((p.preset % TIP_COLOR_PRESETS.length) + TIP_COLOR_PRESETS.length) % TIP_COLOR_PRESETS.length; st.tipColor = [...TIP_COLOR_PRESETS[st.preset]]; st.useCustomColors = true; }
    if (p.baseColor !== undefined) { st.baseColor = [...p.baseColor]; st.useCustomColors = true; }
    if (p.tipColor !== undefined) { st.tipColor = [...p.tipColor]; st.useCustomColors = true; }
    if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    this.updatePhysics();
  }

  pushBend(wx: number, wz: number, radius = 0.9, strength = 0.85, dirX = 0, dirZ = 0): void {
    const o = this.bendIdx * 4;
    this.bendPos[o] = wx; this.bendPos[o + 1] = wz; this.bendPos[o + 2] = this.sky.state.time; this.bendPos[o + 3] = radius;
    this.bendDir[o] = dirX; this.bendDir[o + 1] = dirZ; this.bendDir[o + 2] = strength; this.bendDir[o + 3] = 0;
    this.bendIdx = (this.bendIdx + 1) & 7;
  }

  getMetrics(): GrassMetrics {
    const s = this.state;
    return { uStar: s.uStar, canopyWind: s.canopyWind, eigenFreqHz: s.eigenFreqHz, strouhalHz: s.strouhalHz, flexuralRigidity: s.flexuralRigidity, dragLoadN: s.dragLoadN, dewAmount: s.dewAmount, chlorophyll: s.chlorophyll, lai: s.lai };
  }

  private runComputeRing(mrt: MRT, gs: number, sp: number, bx: number, bz: number): void {
    const gl = this.gl, st = this.state, u = this.pComp.u, wN = clamp(this.sky.state.wind / 6.5, 0.25, 2.8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fb); gl.viewport(0, 0, gs, gs); gl.useProgram(this.pComp.p);
    gl.uniform1i(u.uGridSize, gs); gl.uniform2f(u.uBaseCell, bx, bz); gl.uniform1f(u.uSpacing, sp);
    gl.uniform1f(u.uHMin, st.bladeHeightMin); gl.uniform1f(u.uHMax, st.bladeHeightMax);
    gl.uniform1f(u.uWMin, st.bladeWidthMin); gl.uniform1f(u.uWMax, st.bladeWidthMax);
    gl.uniform1f(u.uBMin, st.bendAmountMin); gl.uniform1f(u.uBMax, st.bendAmountMax);
    gl.uniform1f(u.uClumpSz, st.clumpSize); gl.uniform1f(u.uClumpR, st.clumpRadius);
    gl.uniform1f(u.uWindTime, this.sky.state.time); gl.uniform1f(u.uWindStr, clamp(st.windStrength * wN, 0.1, 1.45));
    gl.uniform1f(u.uConvSpd, st.convectionSpeed);
    gl.uniform2f(u.uWindDir, Math.cos(this.sky.state.windAngle), Math.sin(this.sky.state.windAngle));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private stepCompute(posX: number, posZ: number, eyeH: number): void {
    if (eyeH >= 58) return;
    const gl = this.gl, nSp = NEAR_PATCH / this.nearGrid, mSp = MID_PATCH / this.midGrid;
    this.nearBaseX = Math.floor(posX / nSp); this.nearBaseZ = Math.floor(posZ / nSp);
    this.midBaseX = Math.floor(posX / mSp); this.midBaseZ = Math.floor(posZ / mSp);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
    if (eyeH < 28) this.runComputeRing(this.nearMRT, this.nearGrid, nSp, this.nearBaseX, this.nearBaseZ);
    this.runComputeRing(this.midMRT, this.midGrid, mSp, this.midBaseX, this.midBaseZ);
  }

  update(_dt: number, posX: number, posZ: number, eyeH: number, landY = 4): void {
    this.updatePhysics();
    this.stepCompute(posX, posZ, eyeH);
    if (this.state.snd && this.actx && this.rustleGain && this.rustleFilter) {
      const onGrass = smoothstep(1.8, 4.0, landY) * (1 - smoothstep(12, 45, eyeH));
      const gust = 0.72 + 0.28 * Math.sin(this.sky.state.time * 0.85);
      this.rustleGain.gain.setTargetAtTime(clamp(onGrass * (this.state.uStar * 0.08 * gust + this.sky.state.rain * 0.05), 0, 0.14), this.actx.currentTime, 0.16);
      this.rustleFilter.frequency.setTargetAtTime(clamp(920 + this.state.canopyWind * 200 + this.sky.state.rain * 520, 700, 3600), this.actx.currentTime, 0.15);
    }
  }

  private drawRing(mrt: MRT, gs: number, sp: number, bx: number, bz: number, wMul: number, hMul: number, wd0: number, wd1: number, lod0: number, lod1: number, in0: number, in1: number, c0: number, c1: number, comp: number): void {
    const gl = this.gl, u = this.pGrass.u;
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, mrt.tex[0]); gl.uniform1i(u.uTexBlade, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, mrt.tex[1]); gl.uniform1i(u.uTexClump, 3);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, mrt.tex[2]); gl.uniform1i(u.uTexMotion, 4);
    gl.uniform1i(u.uGridSize, gs); gl.uniform2f(u.uBaseCell, bx, bz); gl.uniform1f(u.uSpacing, sp);
    gl.uniform1f(u.uWidthMul, wMul); gl.uniform1f(u.uHeightMul, hMul);
    gl.uniform2f(u.uWindDist, wd0, wd1); gl.uniform2f(u.uLOD, lod0, lod1);
    gl.uniform2f(u.uInnerCull, in0, in1); gl.uniform3f(u.uCullParams, c0, c1, comp);
    gl.bindVertexArray(this.blade.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.blade.count, gl.UNSIGNED_SHORT, 0, gs * gs);
  }

  render(cam: CameraBasis, matVP: Float32Array, landTex: WebGLTexture, metaTex: WebGLTexture | null = null, eyeH = 2): void {
    if (eyeH >= 58) return;
    const gl = this.gl, st = this.state, u = this.pGrass.u, wN = clamp(this.sky.state.wind / 6.5, 0.25, 2.8);
    const drag = clamp((st.dragLoadN * 140) / Math.max(st.flexuralRigidity * 1e6, 0.25), 0.1, 1.25);
    const rec = lerp(0.28, 1.15, st.moisture) * (1 - 0.35 * st.senescence);

    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.pGrass.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(u.uLand, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, metaTex ?? this.dummyTex); gl.uniform1i(u.uMeta, 1);
    gl.uniform1f(u.uLandSize, this.landSize); gl.uniform1f(u.uLandN, this.landN); gl.uniform1f(u.uHasMeta, metaTex ? 1 : 0);
    gl.uniform1f(u.uSegs, this.segs); gl.uniform1f(u.uSwayStr, st.swayStrength * (0.65 + 0.35 * wN));
    gl.uniform1f(u.uEigen, st.eigenFreqHz); gl.uniform1f(u.uStrouhal, st.strouhalHz);
    gl.uniform1f(u.uDrag, drag); gl.uniform1f(u.uCanAlpha, st.canopyAlpha);
    gl.uniform1f(u.uDewBend, st.dewBend); gl.uniform1f(u.uRecovery, rec);
    gl.uniform4fv(u.uBend, this.bendPos); gl.uniform4fv(u.uBendDir, this.bendDir);
    gl.uniform3fv(u.uBaseCol, st.baseColor); gl.uniform3fv(u.uTipCol, st.tipColor); gl.uniform3fv(u.uTransCol, st.transColor);
    gl.uniform1f(u.uAOPow, st.aoPower); gl.uniform1f(u.uBackStr, st.backLightStrength);
    gl.uniform1f(u.uRough, st.roughness); gl.uniform1f(u.uWaxIor, st.waxIor);
    gl.uniform1f(u.uDew, st.dewAmount); gl.uniform1f(u.uPolarize, st.pol ? 1 : 0);

    if (eyeH < 28) {
      this.drawRing(this.nearMRT, this.nearGrid, NEAR_PATCH / this.nearGrid, this.nearBaseX, this.nearBaseZ, this.mob ? 1.55 : 1.15, 1, 12, 24, 6, 15, 0, 0, 12.5, 20.5, 1.65);
    }
    this.drawRing(this.midMRT, this.midGrid, MID_PATCH / this.midGrid, this.midBaseX, this.midBaseZ, this.mob ? 3.0 : 2.35, 1.12, 22, 56, 12, 24, eyeH < 28 ? 13.5 : 0, eyeH < 28 ? 20.5 : 0, 36, 57, 1.85);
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
          let b0 = 0, b1 = 0;
          for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.96 * b0 + w * 0.08; b1 = 0.85 * b1 + w * 0.16; d[i] = (b0 + b1 + w * 0.12) * 0.3; }
          const src = this.actx.createBufferSource(); src.buffer = buf; src.loop = true;
          this.rustleFilter = this.actx.createBiquadFilter(); this.rustleFilter.type = "bandpass"; this.rustleFilter.frequency.value = 1350; this.rustleFilter.Q.value = 0.9;
          this.rustleGain = this.actx.createGain(); this.rustleGain.gain.value = 0;
          src.connect(this.rustleFilter); this.rustleFilter.connect(this.rustleGain); this.rustleGain.connect(this.actx.destination); src.start();
        }
      }
      this.actx?.resume();
    } else if (this.rustleGain && this.actx) {
      this.rustleGain.gain.setTargetAtTime(0, this.actx.currentTime, 0.1);
    }
  }

  reset(): void {
    const st = this.state;
    st.preset = 0; st.tipColor = [...TIP_COLOR_PRESETS[0]]; st.baseColor = [0.032, 0.095, 0.02];
    st.useCustomColors = true; st.chlorophyll = 44; st.senescence = 0.06; st.moisture = 0.35; st.pol = false;
    this.bendPos.fill(0); this.bendDir.fill(0);
    this.updatePhysics();
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.pComp.p); gl.deleteProgram(this.pGrass.p);
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.blade.vao);
    gl.deleteBuffer(this.blade.vb); gl.deleteBuffer(this.blade.ib);
    gl.deleteTexture(this.dummyTex);
    [this.nearMRT, this.midMRT].forEach(m => { m.tex.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(m.fb); });
    if (this.actx) { this.actx.close(); this.actx = null; }
  }
}
