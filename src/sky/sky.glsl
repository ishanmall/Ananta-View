// @PASS:FSQ_VS
#version 300 es
out vec2 vUv;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);vUv=p*0.5+0.5;gl_Position=vec4(p,0.,1.);}

// @PASS:SKY_COMMON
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
vec3 sky(vec3 d){float dO,gB;vec4 cl=clouds(d);return mix(clearSky(d)+milkyWay(d,false,dO,gB),cl.rgb,cl.a)+sunGlow(d)*(1.-cl.a*0.55);}

// @PASS:VOL_HEADER
#version 300 es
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

// @PASS:NOISE_LIB
float perlinP(vec3 p,float per){vec3 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
#define G(o) dot(hash33(mod(i+o,per))*2.-1.,f-o)
float r=mix(mix(mix(G(vec3(0,0,0)),G(vec3(1,0,0)),u.x),mix(G(vec3(0,1,0)),G(vec3(1,1,0)),u.x),u.y),mix(mix(G(vec3(0,0,1)),G(vec3(1,0,1)),u.x),mix(G(vec3(0,1,1)),G(vec3(1,1,1)),u.x),u.y),u.z);
#undef G
return r;}
float worleyP(vec3 p,float per){vec3 id=floor(p),f=p-id;float md=1.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 o=vec3(x,y,z),r=o+hash33(mod(id+o,per))-f;md=min(md,dot(r,r));}return 1.-sqrt(md);}
float alligatorP(vec3 p,float per){vec3 id=floor(p),f=p-id;float v=0.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec3 o=vec3(x,y,z),c=mod(id+o,per),r=o+hash33(c)-f,h2=hash33(c+131.);float rad=mix(0.75,1.35,h2.x),d=saturate(dot(r,r)/(rad*rad));v=max(v,mix(0.45,1.,h2.y)*sqrt(1.-d)*(1.-d*0.35));}return v;}

// @PASS:BAKE_SHAPE
uniform float uLayer,uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy,uLayer+0.5)/uSize;float pf=saturate((perlinP(p*4.,4.)+0.5*perlinP(p*8.,8.)+0.25*perlinP(p*16.,16.))/1.75*1.4+0.5),w4=worleyP(p*4.,4.),w8=worleyP(p*8.,8.),w16=worleyP(p*16.,16.),w32=worleyP(p*32.,32.),w64=worleyP(p*64.,64.),wf=w4*0.625+w8*0.25+w16*0.125;o=vec4(remap(pf,0.,1.,wf,1.),wf,w8*0.625+w16*0.25+w32*0.125,w16*0.625+w32*0.25+w64*0.125);}

// @PASS:BAKE_DETAIL
uniform float uLayer,uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy,uLayer+0.5)/uSize;float w4=alligatorP(p*4.,4.),w8=alligatorP(p*8.,8.),w16=alligatorP(p*16.,16.),w32=alligatorP(p*32.,32.);o=vec4(w4*0.625+w8*0.25+w16*0.125,w8*0.625+w16*0.25+w32*0.125,w16*0.75+w32*0.25,1.);}

// @PASS:BAKE_WEATHER
uniform float uSize;out vec4 o;void main(){vec3 p=vec3(gl_FragCoord.xy/uSize,0.21);float n=saturate((perlinP(p*3.,3.)+0.5*perlinP(p*6.,6.)+0.25*perlinP(p*12.,12.)+0.125*perlinP(p*24.,24.)+0.0625*perlinP(p*48.,48.))/1.94*1.3+0.5);o=vec4(saturate(n*0.6+(worleyP(p*12.,12.)*0.55+worleyP(p*24.,24.)*0.45)*0.7-0.15),saturate(0.5+perlinP(p*2.+0.37,2.)*0.9),0.,1.);}

// @PASS:BAKE_CURL
uniform float uSize;out vec4 o;float pot(vec2 q){vec3 a=vec3(q,0.37);return perlinP(a*4.,4.)+0.5*perlinP(a*8.,8.)+0.25*perlinP(a*16.,16.);}void main(){vec2 q=gl_FragCoord.xy/uSize;float e=0.5/uSize;vec2 c=vec2((pot(q+vec2(0,e))-pot(q-vec2(0,e)))/(2.*e),-(pot(q+vec2(e,0))-pot(q-vec2(e,0)))/(2.*e))/8.;o=vec4(clamp(c.x,-1.,1.),clamp(pot(q)*1.4,-1.,1.)*0.5,clamp(c.y,-1.,1.),1.);}

// @PASS:ATMO_LIB
uniform float uHaze;
void medium(float h,out vec3 rayS,out float mieS,out vec3 ext){h=max(h,0.);rayS=RAY_S*exp(-h/8.);mieS=MIE_S*exp(-h/1.2)+0.012*exp(-h/0.8)*uHaze;ext=rayS+vec3(mieS*1.11)+OZONE_A*max(0.,1.-abs(h-25.)/15.);}
float phaseR(float c){return 3./(16.*PI)*(1.+c*c);}
float phaseM(float c,float g){float g2=g*g;return 3./(8.*PI)*((1.-g2)*(1.+c*c))/((2.+g2)*pow(max(1.+g2-2.*g*c,1e-4),1.5));}
float phaseHG(float c,float g){float g2=g*g;return(1.-g2)/(4.*PI*pow(max(1.+g2-2.*g*c,1e-4),1.5));}
vec2 transUV(float r,float mu){float H=sqrt(Rt*Rt-Rg*Rg),rho=sqrt(max((r-Rg)*(r+Rg),0.)),d=max(0.,-r*mu+sqrt(max(r*r*(mu*mu-1.)+Rt*Rt,0.))),dmin=Rt-r;return vec2((d-dmin)/max(rho+H-dmin,1e-4),rho/H);}
void transUVinv(vec2 uv,out float r,out float mu){float H=sqrt(Rt*Rt-Rg*Rg),rho=H*uv.y;r=sqrt(rho*rho+Rg*Rg);float dmin=Rt-r,d=dmin+uv.x*(rho+H-dmin);mu=clamp(d<=0.?1.:(H*H-rho*rho-d*d)/(2.*r*d),-1.,1.);}

// @PASS:TRANS_LUT
out vec4 o;void main(){float r,mu;transUVinv(gl_FragCoord.xy/vec2(256.,64.),r,mu);vec3 ro=vec3(0,r,0),rd=vec3(sqrt(max(0.,1.-mu*mu)),mu,0),od=vec3(0);float tMax=max(raySphere(ro,rd,Rt),0.),tPrev=0.;for(int i=0;i<48;i++){float s1=float(i+1)/48.,t1=tMax*s1*s1,dt=t1-tPrev;vec3 rs,ext;float ms;medium(length(ro+rd*(tPrev+dt*0.5))-Rg,rs,ms,ext);od+=ext*dt;tPrev=t1;}o=vec4(exp(-od),1.);}

// @PASS:MS_LUT
uniform sampler2D uTransLUT;out vec4 o;
vec3 transmittanceToSun(vec3 P,vec3 L){float r=length(P),mu=dot(P,L)/r,sH=Rg/r,mH=-sqrt(max(0.,1.-sH*sH)),vis=smoothstep(mH-0.012,mH+0.006,mu);return vis<=0.?vec3(0.):texture(uTransLUT,transUV(r,mu)).rgb*vis;}
void main(){vec2 uv=gl_FragCoord.xy/32.;float cosS=uv.x*2.-1.,h=max(uv.y*uv.y*(Rt-Rg),0.01);vec3 ro=vec3(0,Rg+h,0),L=vec3(sqrt(max(0.,1.-cosS*cosS)),cosS,0),lum=vec3(0),fms=vec3(0);for(int i=0;i<8;i++)for(int j=0;j<8;j++){float th=2.*PI*(float(i)+0.5)/8.,ph=acos(1.-2.*(float(j)+0.5)/8.);vec3 rd=vec3(sin(ph)*cos(th),cos(ph),sin(ph)*sin(th));float tB=raySphere(ro,rd,Rg),dt=(tB>0.?tB:raySphere(ro,rd,Rt))/16.;vec3 T=vec3(1),Lr=vec3(0),F=vec3(0);for(int s=0;s<16;s++){vec3 p=ro+rd*((float(s)+0.3)*dt),rs,ext;float mS;medium(length(p)-Rg,rs,mS,ext);vec3 sT=exp(-ext*dt),scat=rs+vec3(mS),S=scat*transmittanceToSun(p,L)/(4.*PI),inv=1./max(ext,vec3(1e-8));Lr+=T*(S-S*sT)*inv;F+=T*(scat-scat*sT)*inv;T*=sT;}if(tB>0.){vec3 p=ro+rd*tB;Lr+=T*transmittanceToSun(p,L)*max(dot(normalize(p),L),0.)*0.3/PI;}lum+=Lr;fms+=F;}o=vec4((lum/64.)/(1.-min(fms/64.,vec3(0.99))),1.);}

// @PASS:IRR_LUT
uniform sampler2D uTransLUT,uMSLUT;uniform vec3 uSunDir,uSunIllum;out vec4 o;
vec3 transmittanceToSun(vec3 P,vec3 L){float r=length(P),mu=dot(P,L)/r,sH=Rg/r,mH=-sqrt(max(0.,1.-sH*sH)),vis=smoothstep(mH-0.012,mH+0.006,mu);return vis<=0.?vec3(0.):texture(uTransLUT,transUV(r,mu)).rgb*vis;}
vec3 getMS(float h,float muS){return texture(uMSLUT,vec2(muS*0.5+0.5,sqrt(saturate(h/(Rt-Rg))))).rgb;}
vec3 skyRadiance(vec3 P,vec3 rd){float tG=raySphere(P,rd,Rg),tMax=tG>0.?tG:max(raySphere(P,rd,Rt),0.),c=dot(rd,uSunDir),pR=phaseR(c),pM=phaseM(c,0.8),tPrev=0.;vec3 L=vec3(0),T=vec3(1);for(int i=0;i<12;i++){float s1=float(i+1)/12.,t1=tMax*s1*s1,dt=t1-tPrev;vec3 p=P+rd*(tPrev+dt*0.5),rs,ext;float r=length(p),h=r-Rg,mS;medium(h,rs,mS,ext);vec3 S=uSunIllum*((rs*pR+mS*pM)*transmittanceToSun(p,uSunDir)+(rs+mS)*getMS(h,dot(p,uSunDir)/r)),sT=exp(-ext*dt);L+=T*(S-S*sT)/max(ext,vec3(1e-8));T*=sT;tPrev=t1;}return L;}
void main(){vec3 P=vec3(0,Rg+(gl_FragCoord.x<1.?0.2:3.),0),E=vec3(0);for(int i=0;i<32;i++){float z=(float(i)+0.5)/32.,phi=float(i)*2.39996323,sr=sqrt(1.-z*z);E+=skyRadiance(P,vec3(sr*cos(phi),z,sr*sin(phi)))*z;}o=vec4(E*(2./32.)+vec3(0.0012,0.0022,0.0045),1.);}

// @PASS:VOL_SKY
in vec2 vUv;out vec4 fragColor;
uniform sampler2D uTransLUT,uMSLUT,uIrr,uWeatherTex,uCurlTex,uNoise2;uniform sampler3D uShapeTex,uDetailTex,uNoise3;
uniform vec3 uFwd,uRight,uUp,uCamPos,uSun,uMoon,uSunIllum,uMoonCol,uWindOff,uWindDir3,uFlashPos;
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
void marchClouds(vec3 W0,vec3 rd,float jit,out vec3 col,out float T,out float dc){col=vec3(0);T=1.;dc=1e9;if(rd.y<-0.02)return;vec3 P0=W0+vec3(0,Rg,0);float t0=raySphere2(P0,rd,Rg+uCloudBottom).y,t1=min(raySphere2(P0,rd,Rg+uCloudTop).y,130.);if(t1<=t0||t0<0.)return;float seg=t1-t0,dt=seg/mix(float(uCloudSteps)*0.45,float(uCloudSteps),saturate(seg/14.)),t=t0+dt*jit;bool isDay=uSun.y>-0.06;vec3 L=isDay?uSun:uMoon,ambTop=texelFetch(uIrr,ivec2(1,0),0).rgb*uAmbient,ambBot=texelFetch(uIrr,ivec2(0,0),0).rgb*uAmbient*0.55;float cosT=dot(rd,L),ph0=cloudPhase(cosT,1.),ph1=cloudPhase(cosT,0.5),ph2=cloudPhase(cosT,0.25),sigma=42.*uCloudDensity,powderW=0.6*saturate(0.5-0.5*cosT)+0.2,pixAng=2.*uTanHalf/720.,lodBiasS=log2(pixAng*uShapeRes/2.2),lpix=log2(pixAng),wsum=0.,dsum=0.;for(int i=0;i<128;i++){if(t>=t1||T<0.015)break;vec3 W=W0+rd*t;float hf=cloudHeightFrac(W),lt=log2(max(t,1e-3));vec2 wt=cloudWeather(W);float base=cloudBase(W,hf,wt,clamp(lt+lodBiasS-0.6,0.,4.));if(base>0.){float dens0=cloudDetail(W,hf,base,lt+lpix-0.6),dens=saturate((dens0-0.03)/0.14)*(1.-smoothstep(80.,130.,t));if(dens>0.002){float sE=dens*sigma,od=lightOD(W,wt,L,sigma),beer=ph0*exp(-od)+0.5*ph1*exp(-od*0.5)+0.25*ph2*exp(-od*0.25),powder=mix(1.,1.-exp(-sE*0.15),powderW),inScat=mix(1.,saturate((0.05+pow(saturate(dens0*1.5),clamp(remap(hf,0.3,0.85,0.5,2.),0.5,2.)))*pow(clamp(remap(hf,0.07,0.14,0.1,1.),0.1,1.),0.8)*1.6),0.78);float fD2=dot(W-uFlashPos,W-uFlashPos);vec3 flashCol=vec3(0.62,0.74,1.0)*(uFlash*(24./(fD2+6.)+0.35));vec3 directL=isDay?uSunIllum*1.65*transmittanceToSun(W+vec3(0,Rg,0),uSun):uMoonCol*2.4,S=(directL*beer*powder*inScat+mix(ambBot,ambTop,saturate(hf))*mix(1.,inScat,0.6))*(1.-uRain*0.42)+flashCol;float a=1.-exp(-sE*dt);col+=T*S*a;dsum+=T*a*t;wsum+=T*a;T*=1.-a;}t+=dt;}else t+=dt*2.;}if(wsum>0.)dc=dsum/wsum;if(T<0.015){col/=max(1.-T,1e-4);T=0.;}}
vec4 cirrusLayer(vec3 W0,vec3 rd){if(rd.y<=0.015)return vec4(0.);vec3 P0=W0+vec3(0,Rg,0);float tC=raySphere2(P0,rd,Rg+9.2).y;if(tC<=0.||tC>260.)return vec4(0.);vec3 W=W0+rd*tC;vec2 wDir=normalize(uWindDir3.xz+vec2(1e-4,0.)),wPerp=vec2(-wDir.y,wDir.x),p=W.xz*0.028-uWindOff.xz*0.16,sh=vec2(dot(p,wDir)*0.45,dot(p,wPerp)*2.15);float warp=fbm2(sh*0.75+vec2(3.1,-1.7)),wisps=fbm2(sh*1.45+vec2(warp*1.35,-warp*0.65)),streaks=fbm2(sh*vec2(0.8,3.6)-vec2(0.,warp*1.1));float dens=smoothstep(0.50,0.84,wisps*0.65+streaks*0.35)*smoothstep(0.015,0.14,rd.y)*exp(-tC*0.0085)*(1.-uRain*0.72)*(0.45+0.55*uCoverage);if(dens<0.002)return vec4(0.);vec3 P=W+vec3(0,Rg,0),sunTr=transmittanceToSun(P,uSun);float hg=mix(0.35,phaseHG(dot(rd,uSun),0.65)*2.4,0.6),alpen=smoothstep(-0.11,0.08,uSun.y)*(1.-smoothstep(0.06,0.25,uSun.y));return vec4(uSunIllum*sunTr*(0.55+hg)+vec3(1.1,0.42,0.28)*alpen*1.45+texelFetch(uIrr,ivec2(1,0),0).rgb*0.45+uMoonCol*0.5,clamp(dens*0.58,0.,0.75));}
void marchAtmosphere(vec3 W0,vec3 rd,float D,float split,float jit,out vec3 Lf,out vec3 Tf,out vec3 Lb,out vec3 Tb){Lf=vec3(0);Tf=vec3(1);Lb=vec3(0);Tb=vec3(1);float cosT=dot(rd,uSun),pR=phaseR(cosT),pM=phaseM(cosT,0.8),invN=1./float(uAtmoSteps),tPrev=0.;for(int i=0;i<32;i++){if(i>=uAtmoSteps)break;float s1=float(i+1)*invN,t1=D*s1*s1,dt=t1-tPrev;vec3 P=W0+rd*(tPrev+dt*jit)+vec3(0,Rg,0),rs,ext;float r=length(P),h=r-Rg,mS;medium(h,rs,mS,ext);vec3 S=uSunIllum*((rs*pR+mS*pM)*transmittanceToSun(P,uSun)+(rs+mS)*getMS(h,dot(P,uSun)/r)),sT=exp(-ext*dt),Si=(S-S*sT)/max(ext,vec3(1e-8));if(tPrev+dt*jit<split){Lf+=Tf*Si;Tf*=sT;}else{Lb+=Tb*Si;Tb*=sT;}tPrev=t1;}}
vec3 starLayer(vec3 d,float sc,float rad,float jit,float thr,float bMul,float twSpd){vec3 p=d*sc,id=floor(p),f=fract(p)-0.5,h=h33(id);if(h.x<thr)return vec3(0.);float pt=1.-smoothstep(rad*0.12,rad,length(f-(h-0.5)*jit)),br=pow(fract(h.y*19.37),2.1),tw=0.72+0.28*sin(uTime*(twSpd+h.z*3.2)+h.y*63.);return mix(mix(vec3(0.68,0.82,1.),vec3(1.,0.94,0.84),smoothstep(0.2,0.85,h.z)),vec3(1.,0.74,0.50),step(0.88,h.z))*pt*br*tw*bMul;}
vec3 shootingStars(vec3 d){float slot=floor(uTime*0.22),lt=fract(uTime*0.22);vec3 rnd=h33(vec3(slot,17.3,41.9));if(rnd.x<0.45||lt>0.22)return vec3(0.);float prog=lt/0.22;vec3 st=normalize(vec3(rnd.y*2.-1.,0.28+rnd.z*0.58,fract(rnd.x*13.7)*2.-1.)),tg=normalize(cross(st,vec3(0.,1.,0.25))),hd=normalize(st+tg*(prog*0.34)),tl=normalize(st+tg*(max(0.,prog-0.11)*0.34)),sg=hd-tl;float ln=max(length(sg),1e-4);vec3 sd=sg/ln;float pr=clamp(dot(d-tl,sd),0.,ln),ds=length(d-(tl+sd*pr)),tr=pr/ln;return vec3(0.85,0.93,1.0)*smoothstep(0.0028,0.0003,ds)*tr*tr*sin(prog*PI)*3.8;}
vec3 milkyWay(vec3 d,out float dustOcc,out float galB){dustOcc=0.;galB=1.5;float night=1.-smoothstep(-0.14,0.02,uSun.y);if(night<=0.01||d.y<=0.||uRain>=0.98)return vec3(0.);vec3 gc=normalize(vec3(0.42,0.32,0.85)),ms=normalize(vec3(0.809,0.293,-0.510));galB=asin(clamp(dot(d,ms),-1.,1.));float b2=galB*galB,core=pow(max(dot(d,gc),0.),3.4),bulge=exp(-b2*21.)*pow(max(dot(d,gc),0.),4.4);vec3 wp=vec3(n3(d*3.6+1.7),n3(d*3.6-4.3),n3(d*3.6+7.1))-0.5;float c1=fbm3(d*4.8+wp*1.45),c2=n3(d*9.+wp),cl=smoothstep(0.24,0.80,c1*0.62+c2*0.38),rc=abs(galB)+(c1-0.5)*0.13+(c2-0.5)*0.075;dustOcc=clamp(exp(-rc*rc*142.)*smoothstep(0.36,0.75,fbm3(d*8.8+wp*1.85+vec3(2.4,-1.3,5.7)))*1.22*(0.44+0.56*clamp(dot(d,gc)*0.5+0.5,0.,1.)),0.,0.91);vec3 col=vec3(0.055,0.13,0.38)*exp(-b2*8.5)*(0.45+0.55*c1)*0.48+mix(vec3(0.26,0.19,0.44),vec3(0.78,0.52,0.28),core*0.85+bulge*0.55)*exp(-b2*32.)*cl*(0.36+0.54*core)+mix(vec3(0.74,0.72,0.88),vec3(0.98,0.86,0.68),clamp(core*0.85+0.22,0.,1.))*(exp(-b2*102.)*0.46+bulge*0.68)*pow(cl,1.2)+vec3(0.88,0.28,0.52)*smoothstep(0.56,0.82,fbm3(d*11.5+wp*1.3+vec3(-3.1,5.4,2.2)))*exp(-b2*30.)*(0.35+0.8*core)*0.48;return mix(col,vec3(0.032,0.020,0.014)*(0.45+0.55*core),dustOcc)*0.46*smoothstep(0.005,0.14,d.y)*(1.-exp(-(1.-clamp(dot(d,uMoon),-1.,1.))*52.)*0.52*smoothstep(-0.04,0.08,uMoon.y))*night*(1.-uRain);}
void main(){
  vec2 ndc=vUv*2.-1.;vec3 rd=normalize(uFwd+uRight*(ndc.x*uAspect*uTanHalf)+uUp*(ndc.y*uTanHalf)),W0=vec3(uCamPos.x*0.001,max(uCamPos.y*0.001,0.02),uCamPos.z*0.001),P0=W0+vec3(0,Rg,0);
  float jit=ign(gl_FragCoord.xy),cT,cD;vec3 ccol,Lf,Tf,Lb,Tb;
  marchClouds(W0,rd,jit,ccol,cT,cD);vec4 cir=cirrusLayer(W0,rd);
  float tPlanet=raySphere(P0,rd,Rg);marchAtmosphere(W0,rd,tPlanet>0.?tPlanet:max(raySphere(P0,rd,Rt),0.),cD,fract(jit+0.61803398875),Lf,Tf,Lb,Tb);
  float tw=smoothstep(-0.10,0.,uSun.y)*(1.-smoothstep(0.02,0.14,uSun.y));
  Lb+=vec3(0.32,0.12,0.24)*exp(-pow((rd.y-0.11)*7.5,2.))*max(0.,-dot(rd,uSun))*tw*(1.-uRain*0.8)*0.55;
  float night=1.-smoothstep(-0.12,0.04,uSun.y);vec3 bg=vec3(0),sunAdd=vec3(0);
  if(night>0.005&&rd.y>-0.02){
    float md=max(dot(rd,uMoon),0.);
    vec3 airglow=vec3(0.015,0.044,0.042)*exp(-max(rd.y,0.)*7.5)+vec3(0.022,0.015,0.010)*exp(-max(rd.y,0.)*24.);
    bg+=(mix(vec3(0.012,0.030,0.068),vec3(0.003,0.008,0.024),pow(max(rd.y,0.),0.55))+airglow+uMoonCol*(pow(md,14.)*0.22+pow(md,80.)*0.42))*night;
    if(rd.y>0.&&cT>0.02){float dO=0.,gB=1.5;bg+=milkyWay(rd,dO,gB);float gD=exp(-gB*gB*18.),vis=night*(1.-uRain)*smoothstep(0.008,0.16,rd.y)*(1.-dO*0.68);bg+=(starLayer(rd,240.,0.26,0.22,mix(0.955,0.75,gD),1.25,2.2)+starLayer(rd,125.,0.20,0.26,mix(0.978,0.89,gD),2.15,2.8)+starLayer(rd,55.,0.14,0.32,mix(0.991,0.965,gD),3.20,3.4)+shootingStars(rd))*vis;}
    if(dot(rd,uMoon)>0.985&&uMoon.y>-0.04&&rd.y>-0.004){vec3 mR=normalize(cross(abs(uMoon.y)<0.99?vec3(0,1,0):vec3(1,0,0),uMoon)),mU=cross(uMoon,mR);vec2 mp=vec2(dot(rd,mR),dot(rd,mU))/0.032;float mr=length(mp),mE=(1.-smoothstep(0.93,1.04,mr))*smoothstep(-0.004,0.003,rd.y);if(mE>0.001){vec3 mn=normalize(mR*mp.x+mU*mp.y-uMoon*sqrt(max(1.-min(mr*mr,1.),0.))),ml=normalize(mix(uSun,normalize(-rd+vec3(0.32,0.18,0.14)),0.45));float nl=max(dot(mn,ml),0.),lom=nl/max(nl+max(dot(mn,-rd),0.05),0.08);vec3 alb=mix(vec3(0.78,0.82,0.80),vec3(0.32,0.36,0.42),smoothstep(0.42,0.68,fbm2(mp*2.4+vec2(1.7,-0.8))))-fbm2(mp*9.5+vec2(-2.3,4.1))*0.18;bg=mix(bg,alb*(vec3(1.2,1.25,1.35)*lom*2.6+vec3(0.05,0.09,0.16)),mE*night*smoothstep(-0.04,0.02,uMoon.y)*(1.-0.85*uRain));}}
  }
  if(tPlanet<0.&&uSun.y>-0.05){vec3 sR=normalize(cross(vec3(0,1,0),uSun)),sU=cross(uSun,sR);float ang=length(vec2(dot(rd,sR),dot(rd,sU)/max(uSunFlat,0.72))),R=0.0145;if(dot(rd,uSun)>0.&&ang<R*1.35){float x=saturate(ang/R);sunAdd=uSunIllum*transmittanceToSun(P0,uSun)*65.*(1.-0.6*(1.-sqrt(max(0.,1.-x*x))))*(1.-smoothstep(0.90,1.10,ang/R))*(1.-0.88*uRain);}}
  vec3 farSky=mix(Lb+dot(Tb,vec3(1./3.))*bg,cir.rgb,cir.a);
  vec3 col=Lf+dot(Tf,vec3(1./3.))*(ccol+cT*farSky)+sunAdd*cT*(1.-cir.a*0.45);
  fragColor=vec4(clamp(mix(col,vec3(0.12,0.15,0.20)*(0.06+0.94*smoothstep(-0.1,0.32,uSun.y)),uRain*0.65)+vec3(0.55,0.68,0.98)*uFlash*0.35,vec3(0.),vec3(20000.)),1.);
}

// @PASS:RAIN_VS
#version 300 es
precision highp float;layout(location=0)in vec3 aPos;uniform mat4 uVP;uniform vec3 uCamPos,uOff;uniform vec2 uWindDir;uniform float uWind;
void main(){float end=float(gl_VertexID&1);vec3 box=vec3(40.,20.,40.),wp=uCamPos+(fract((aPos-uOff)/box+0.5)-0.5)*box;wp.y+=end*0.42;wp.xz-=end*uWindDir*uWind*0.018;gl_Position=uVP*vec4(wp,1.);}

// @PASS:RAIN_FS
#version 300 es
precision highp float;uniform float uRain,uFlash;out vec4 fragColor;
void main(){vec3 col=mix(vec3(0.68,0.76,0.86),vec3(0.92,0.96,1.0),clamp(uFlash,0.,1.));fragColor=vec4(col,(0.34+0.35*uFlash)*uRain);}

// @PASS:POST_FS
#version 300 es
precision highp float;in vec2 vUv;out vec4 fragColor;uniform sampler2D uColorTex;uniform vec2 uSunScreen;uniform vec3 uSunCol;uniform float uExposure,uGodRayStrength,uFlash;
void main(){vec3 col=texture(uColorTex,vUv).rgb;if(uGodRayStrength>0.005){vec2 d=(vUv-uSunScreen)*0.0425,uv=vUv;float dec=1.;vec3 sh=vec3(0);for(int i=0;i<20;i++){uv-=d;vec3 s=texture(uColorTex,clamp(uv,vec2(0.001),vec2(0.999))).rgb;sh+=s*smoothstep(1.2,4.5,dot(s,vec3(0.2126,0.7152,0.0722)))*dec;dec*=0.94;}col+=sh*(uGodRayStrength*0.034)*uSunCol;}vec3 x=(col+vec3(0.16,0.20,0.32)*uFlash)*uExposure;col=clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);vec2 q=vUv*2.-1.;fragColor=vec4(pow(max(col*(1.-dot(q,q)*0.08),vec3(0.)),vec3(1./2.2)),1.);}
