// @PASS:FOOT_FS
#version 300 es
precision highp float;
uniform sampler2D uIn,uLand;uniform vec2 uShift,uFootOrigin,uAdvect;
uniform vec4 uStamp[8],uStampMeta[8];uniform int uStampCount;
uniform float uDiffuse,uTanRepose,uHasLand,uLandSize,uTime;
in vec2 vUv;out vec4 fragColor;
float swashH(vec2 p,float t){return 0.08+0.075*sin(t*1.45+p.x*0.025+p.y*0.022)+0.035*sin(t*0.85-p.x*0.018+p.y*0.031);}
vec4 sc(vec2 u){return(u.x<0.004||u.x>0.996||u.y<0.004||u.y>0.996)?vec4(0.):texture(uIn,u);}
void main(){const float d=1./__SIM_N__.0,dx=__TEXEL_M__;vec2 bu=vUv+uShift-uAdvect;vec4 s=sc(bu);
float hC=s.r,hL=sc(bu+vec2(-d,0.)).r,hR=sc(bu+vec2(d,0.)).r,hD=sc(bu+vec2(0.,-d)).r,hU=sc(bu+vec2(0.,d)).r;
float md=uTanRepose*dx,dL=hL-hC,dR=hR-hC,dD=hD-hC,dU=hU-hC;
float sl=sign(dL)*max(abs(dL)-md,0.)+sign(dR)*max(abs(dR)-md,0.)+sign(dD)*max(abs(dD)-md,0.)+sign(dU)*max(abs(dU)-md,0.);
float h=(hC+uDiffuse*((hL+hR+hD+hU)-4.*hC)+0.18*sl)*(1.-min(uDiffuse*0.035,0.015)),fr=s.g*(1.-min(0.0008+uDiffuse*0.04,0.02));
if(uHasLand>0.5){vec2 wp=(vUv-0.5)*36.0+uFootOrigin,lu=wp/uLandSize+0.5;
if(lu.x>0.002&&lu.x<0.998&&lu.y>0.002&&lu.y<0.998){float lh=textureLod(uLand,lu,0.).r,sw=swashH(wp,uTime),wash=smoothstep(sw-0.06,sw+0.26,lh);h*=mix(0.84,1.,wash);fr*=mix(0.82,1.,wash);}}
for(int i=0;i<8;i++){if(i>=uStampCount)break;vec4 st=uStamp[i],mt=uStampMeta[i];vec2 rel=vUv-st.xy,rt=vec2(rel.x*mt.x+rel.y*mt.y,-rel.x*mt.y+rel.y*mt.x);rt.x/=max(mt.z,0.25);float ds=length(rt)/max(st.z,1e-4);
if(ds<1.85){float core=exp(-pow(ds*1.15,4.)),rim=exp(-pow((ds-1.18)/0.34,2.))*mt.w;h=clamp(h+(-core+rim)*st.w,-0.32,0.18);fr=clamp(fr+max(core,rim*0.75)*0.85,0.,1.);}}
float rm=smoothstep(0.49,0.34,length(vUv-0.5));fragColor=vec4(h*rm,fr*rm,s.b,s.a);}

// @PASS:FOOT_NORM_FS
#version 300 es
precision highp float;uniform sampler2D uIn;in vec2 vUv;out vec4 fragColor;
void main(){const float d=1./__SIM_N__.0,e=__TEXEL_2__;vec4 s=texture(uIn,vUv);
s.b=(texture(uIn,vUv+vec2(d,0.)).r-texture(uIn,vUv-vec2(d,0.)).r)/e;
s.a=(texture(uIn,vUv+vec2(0.,d)).r-texture(uIn,vUv-vec2(0.,d)).r)/e;fragColor=s;}

// @PASS:LAND_VS
#version 300 es
precision highp float;layout(location=0)in vec3 aPos;
uniform mat4 uVP;uniform sampler2D uLand,uFoot;uniform vec2 uGridCenter,uFootOrigin;uniform float uLandSize;
out vec3 vW;out vec2 vP;
vec4 landFast(sampler2D t,vec2 p,float sz){vec2 u=p/sz+0.5;return(u.x<=0.002||u.x>=0.998||u.y<=0.002||u.y>=0.998)?vec4(-58.,0.,0.,2.2):textureLod(t,u,0.);}
void main(){vec2 p=aPos.xz+uGridCenter;vP=p;float r=length(aPos.xz),h=landFast(uLand,p,uLandSize).r;
vec2 fu=(p-uFootOrigin)/36.0+0.5;if(fu.x>0.&&fu.x<1.&&fu.y>0.&&fu.y<1.)h+=textureLod(uFoot,fu,0.).r*smoothstep(0.47,0.30,length(fu-0.5));
vec3 q=vec3(p.x,h-r*r/(2.*6371000.),p.y);vW=q;gl_Position=uVP*vec4(q,1.);}

// @PASS:LAND_FS
#version 300 es
__SKY_COMMON__
uniform sampler2D uLand,uMeta,uFoot;uniform vec2 uFootOrigin;uniform vec3 uAlbL,uAlbD;
uniform float uLandSize,uHasMeta,uRoughSig,uRippleK,uGrainScale,uMoisture,uPolarize,uFlux,uDrift;
uniform sampler2DShadow uShadowMap;uniform mat4 uLVP;uniform float uShadowMapSize,uHasShadow;
in vec3 vW;in vec2 vP;out vec4 fragColor;
float swashH(vec2 p,float t){return 0.08+0.075*sin(t*1.45+p.x*0.025+p.y*0.022)+0.035*sin(t*0.85-p.x*0.018+p.y*0.031);}
vec4 landFast(sampler2D t,vec2 p,float sz){vec2 u=p/sz+0.5;return(u.x<=0.002||u.x>=0.998||u.y<=0.002||u.y>=0.998)?vec4(-58.,0.,0.,2.2):textureLod(t,u,0.);}
vec2 fresQ(float c){c=clamp(c,0.,1.);float ct=sqrt(max(1.-(1.-c*c)/2.3839,0.)),rs=(c-1.544*ct)/max(c+1.544*ct,1e-5),rp=(1.544*c-ct)/max(1.544*c+ct,1e-5);return vec2(rs*rs,rp*rp);}
float oren(vec3 n,vec3 l,vec3 v,float sig){float nl=max(dot(n,l),0.),nv=max(dot(n,v),0.04),s2=sig*sig,A=1.-0.5*s2/(s2+0.33),B=0.45*s2/(s2+0.09);vec3 lp=l-n*nl,vp=v-n*nv;return nl*(A+B*max(0.,dot(lp,vp)/max(length(lp)*length(vp),1e-4))*sqrt(max(1.-min(nl,nv)*min(nl,nv),0.))*sqrt(max(1.-max(nl,nv)*max(nl,nv),0.))/max(max(nl,nv),0.04));}
vec3 meadowCol(vec2 p,float h,float bt){vec3 c=mix(vec3(0.012,0.048,0.008),vec3(0.038,0.115,0.016),noise(p*0.025)*0.65+noise(p*0.12)*0.35);c=mix(c,vec3(0.065,0.145,0.022),smoothstep(0.55,0.85,noise(p*0.045+5.1))*0.5)*(0.84+0.28*noise(p*0.65));return mix(c,vec3(0.09,0.14,0.04),(1.-smoothstep(bt,bt+3.2,h))*0.45);}
void main(){
  vec2 p=vP;vec4 ld=landFast(uLand,p,uLandSize);float h=ld.r,bt=ld.a;vec2 slope=ld.gb;float sLen=length(slope);
  vec4 meta=uHasMeta>0.5?landFast(uMeta,p,uLandSize):vec4(0.);float canAO=meta.r,pathM=meta.g;
  float px=max(length(fwidth(p)),0.002),near=1.-smoothstep(0.006,0.05,px);
  float swH=swashH(p,uTime),wetZ=clamp((1.-smoothstep(swH-0.05,swH+1.15,h))+uRain*0.55,0.,1.);
  float grassW=smoothstep(bt-0.35,bt+1.05,h),rockW=smoothstep(0.56,0.96,sLen)*smoothstep(bt+1.5,bt+8.,h),sandW=1.-grassW;
  vec2 fu=(p-uFootOrigin)/36.0+0.5;float fMask=0.;vec4 fC=vec4(0.);
  if(fu.x>0.&&fu.x<1.&&fu.y>0.&&fu.y<1.){fMask=smoothstep(0.47,0.30,length(fu-0.5));fC=texture(uFoot,fu)*fMask;slope+=fC.ba*1.25*(sandW+pathM*0.6);}
  if(sandW>0.01){float ripF=(1.-smoothstep(0.012,0.08,px))*sandW*(1.-wetZ*0.85);if(ripF>0.01){vec2 defW=normalize(uWindDir+slope*0.3);float rPh=dot(p,defW)*uRippleK+noise(p*1.1)*5.5;slope+=defW*(cos(rPh)+0.38*cos(2.*rPh-0.3))*0.11*ripF;}if(near>0.01)slope+=(vec2(noise(p*135.*uGrainScale),noise(p*135.*uGrainScale+19.7))-0.5)*0.22*near*sandW*(1.-wetZ*0.7);}
  if(grassW>0.01&&px<0.25)slope+=(vec2(noise(p*14.),noise(p*14.+41.3))-0.5)*0.34*(1.-smoothstep(0.04,0.25,px))*grassW;
  if(rockW>0.01)slope+=(vec2(noise(p*2.4),noise(p*2.4+13.2))-0.5)*0.52*rockW;
  vec3 n=normalize(vec3(-slope.x,1.,-slope.y)),cv=uCamPos-vW;float dist=length(cv);vec3 v=cv/max(dist,1e-4);
  bool sUp=uSun.y>-0.03;vec3 L=sUp?uSun:uMoon,E=sUp?sunColor()*3.15:moonColor()*2.25;
  float sh=1.,t=1.6;
  if(L.y>0.005){for(int i=0;i<__SH_STEPS__;i++){vec3 q=vec3(p.x,h+fC.r,p.y)+L*t;if(q.y>94.)break;sh=min(sh,smoothstep(-0.008,0.024,(q.y-landFast(uLand,q.xz,uLandSize).r)/t));if(sh<=0.01)break;t*=1.46;}}
  if(fMask>0.01){float hN=texture(uFoot,clamp(fu+L.xz*(0.28/36.0),0.,1.)).r*fMask;sh*=mix(1.,smoothstep(-0.06,0.02,(fC.r+L.y*0.28)-hN),0.85);}
  sh*=mix(0.18,1.,uHasShadow>0.5?sampleShadowPCF(uShadowMap,uLVP,vec3(vW.x,h,vW.z),n,uShadowMapSize):1.)*cloudShadow(vW);
  vec3 sandC=vec3(0.);
  if(sandW>0.01){sandC=mix(uAlbD,uAlbL,noise(p*0.028)*0.55+noise(p*0.16)*0.30+noise(p*0.85)*0.15)*(1.+(near>0.01?(noise(p*52.*uGrainScale)-0.5)*0.16*near:0.));if(near>0.02)sandC=mix(sandC,vec3(0.42,0.39,0.35),smoothstep(0.78,0.92,noise(p*9.5))*smoothstep(0.55,0.85,noise(p*2.1+7.4))*0.32*near);sandC*=1.-clamp(fC.g*(0.16+0.26*max(wetZ,uMoisture)),0.,0.38);sandC=mix(sandC,pow(max(sandC,vec3(0.01)),vec3(1.52))*vec3(0.84,0.82,0.78),wetZ);}
  vec3 turfC=vec3(0.);
  if(grassW>0.01){turfC=mix(meadowCol(p,h,bt),vec3(0.21,0.16,0.08),smoothstep(0.54,0.84,noise(p*1.9))*canAO*0.48);if(pathM>0.01)turfC=mix(turfC,mix(vec3(0.46,0.38,0.26),vec3(0.62,0.54,0.38),noise(p*0.75)),pathM*0.78);turfC*=mix(1.,0.68,smoothstep(55.,12.,dist)*(1.-rockW)*(1.-(1.-smoothstep(bt,bt+3.2,h))*0.6)*(1.-pathM));}
  vec3 alb=mix(sandC,turfC,grassW);
  if(rockW>0.01){vec3 rockC=mix(vec3(0.15,0.16,0.15),vec3(0.30,0.29,0.26),noise(p*0.14+vec2(h*0.15,-h*0.12)));alb=mix(alb,mix(rockC,vec3(0.11,0.20,0.07),smoothstep(0.68,0.92,n.y)*0.65),rockW);}
  alb*=1.-uRain*0.18*grassW;
  float rough=mix(mix(uRoughSig,0.20,wetZ),0.64,grassW),diff=oren(n,L,v,rough),ao=clamp(1.-smoothstep(0.,0.22,-fC.r)*0.45,0.35,1.)*(1.-canAO*0.56);
  vec3 amb=mix(clearSky(vec3(0.,1.,0.)),clearSky(normalize(vec3(n.x,0.16,n.z))),0.45);
  vec3 col=alb*(E*diff*sh*(1.-canAO*0.46)+(amb*0.78+vec3(0.14,0.20,0.09)*E*max(L.y,0.)*0.16)*ao);
  if(sandW>0.05){vec3 hV=normalize(L+v);vec2 fr=fresQ(dot(n,v));float Fq=mix(0.5*(fr.x+fr.y),0.08*fr.x+0.92*fr.y,uPolarize),fW=0.02+0.98*pow(1.-max(dot(n,v),0.),5.);vec3 rDir=reflect(-v,n);rDir.y=max(rDir.y,0.01);col+=(E*pow(max(dot(n,hV),0.),mix(24.,64.,wetZ))*mix(Fq*0.18,fW*1.15,wetZ)*sh+clearSky(normalize(rDir))*fW*wetZ*0.48)*sandW;if(near>0.02&&wetZ<0.55){vec2 cell=floor(p*(220.*uGrainScale));vec3 gn=normalize(n+(vec3(hash(cell),hash(cell+7.1),hash(cell+3.3))-0.5)*1.3);col+=E*pow(max(dot(gn,hV),0.),260.)*step(0.935,hash(cell+11.3))*near*sh*sandW*(1.-wetZ)*mix(1.8,0.85,uPolarize);}if(uFlux>0.02&&dist<95.&&wetZ<0.95){vec2 perp=vec2(-uWindDir.y,uWindDir.x),wc=vec2(dot(p,uWindDir)-uDrift,dot(p,perp));col=mix(col,uAlbL*(E*0.42*(0.35+0.65*sh)+amb*0.78),smoothstep(0.54,0.86,noise(wc*vec2(0.18,1.5))*0.6+noise(wc*vec2(0.45,3.8))*0.4)*sandW*(1.-wetZ)*(1.-smoothstep(18.,95.,dist))*uFlux*0.32);}}
  fragColor=vec4(clamp(col,vec3(0.),vec3(20000.)),1.);}

// @PASS:SALT_VS
#version 300 es
precision highp float;layout(location=0)in vec3 aSeed;
uniform mat4 uVP;uniform sampler2D uLand;uniform vec2 uCenter,uWindDir;uniform float uTime,uDrift,uScale,uLandSize;
out float vAlpha;
float swashH(vec2 p,float t){return 0.08+0.075*sin(t*1.45+p.x*0.025+p.y*0.022)+0.035*sin(t*0.85-p.x*0.018+p.y*0.031);}
void main(){vec2 perp=vec2(-uWindDir.y,uWindDir.x),p=mod(aSeed.xy*34.+uWindDir*uDrift*(0.7+0.65*aSeed.z)-uCenter,34.)-17.+uCenter+perp*sin(uTime*1.85+aSeed.y*42.)*0.24,lu=p/uLandSize+0.5;
if(lu.x<=0.003||lu.x>=0.997||lu.y<=0.003||lu.y>=0.997){gl_Position=vec4(2.,2.,2.,1.);return;}
vec4 ld=textureLod(uLand,lu,0.);float gh=ld.r,bt=ld.a,sw=swashH(p,uTime);
if(gh<sw+0.12||gh>bt+0.65){gl_Position=vec4(2.,2.,2.,1.);return;}
float hop=0.012-0.11*log(1.-aSeed.z*0.985),T=2.*sqrt(2.*hop/9.81),k=fract(uTime/T+aSeed.x*13.73);
vec4 clip=uVP*vec4(p.x,gh+4.*hop*k*(1.-k)+0.015,p.y,1.);gl_Position=clip;
float sz=uScale*0.006/max(clip.w,0.3);gl_PointSize=clamp(sz,1.,3.8);
vAlpha=min(sz,1.)*(1.-smoothstep(10.,17.,length(p-uCenter)))*smoothstep(bt+0.65,bt-0.15,gh);}

// @PASS:SALT_FS
#version 300 es
__SKY_COMMON__
uniform vec3 uAlbL;in float vAlpha;out vec4 fragColor;
void main(){float d=length(gl_PointCoord-0.5);if(d>0.5)discard;
fragColor=vec4(uAlbL*(sunColor()*2.1+moonColor()*1.4+clearSky(vec3(0.,1.,0.))*0.70),vAlpha*0.75*(1.-smoothstep(0.18,0.5,d)));}
