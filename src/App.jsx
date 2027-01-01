import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { SkySystem, ShadowMapRenderer, FSQ_VS, makeProgram, clamp, lerp, smoothstep } from "./sky/sky.ts";
import { SeaSystem } from "./sea/sea.ts";
import { SandSystem } from "./sand/sand.ts";
import { RockSystem } from "./rock/rock.ts";
import { GrassSystem } from "./grass/grass.ts";
import { TreeSystem, dressJungle, jungleCanPlace } from "./tree/tree.ts";
import { HouseSystem } from "./house/house.ts";
import { Walker, CollisionWorld } from "./player";
import { Ambience } from "./audio";

if (typeof window !== "undefined") {
  const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (hook && hook.inject) {
    const orig = hook.inject.bind(hook);
    const fb = typeof React.version === "string" && React.version.trim() ? React.version : "0.0.0";
    hook.inject = r => {
      if (!r.version || typeof r.version !== "string" || !r.version.trim()) r.version = fb;
      return orig(r);
    };
  }
}

const STYLES = `
*{box-sizing:border-box}
html,body,#root{margin:0;padding:0;width:100vw;height:100dvh;height:100vh;overflow:hidden;background:#071420;color:#eef6fa;font:12.5px/1.35 system-ui,-apple-system,sans-serif;user-select:none;-webkit-user-select:none;overscroll-behavior:none}
.ev-root{position:fixed;inset:0;width:100vw;height:100dvh;overflow:hidden;background:#071420}
.ev-root>canvas.ev-gl{position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none;cursor:crosshair}
.ev-root>canvas.ev-gl.aerial{cursor:grab}
.ev-root>canvas.ev-gl.aerial:active{cursor:grabbing}
.ev-load{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:radial-gradient(circle at 50% 40%,#0d2538,#061019);z-index:20;transition:opacity .45s}
.ev-load.done{opacity:0;pointer-events:none}
.ev-bar{width:220px;height:5px;background:rgba(255,255,255,.14);border-radius:99px;overflow:hidden}
.ev-bar>i{display:block;height:100%;width:0%;background:linear-gradient(90deg,#4dd0b8,#7cd8ff);transition:width .2s}
.ev-rotate{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:rgba(6,16,25,.94);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);z-index:30;text-align:center;padding:24px}
.ev-rotate.show{display:flex}
.ev-rotate svg{width:76px;height:76px;stroke:#7cd8ff;fill:none;stroke-width:1.8;animation:evRot 2.2s ease-in-out infinite}
.ev-rotate p{margin:0;font-size:15px;font-weight:500;letter-spacing:.2px;color:#eef6fa}
.ev-rotate span{font-size:12px;opacity:.72}
@keyframes evRot{0%,20%{transform:rotate(0deg)}50%,70%{transform:rotate(-90deg)}100%{transform:rotate(0deg)}}
.ev-map-wrap.open{top:50%;left:50%;transform:translate(-50%,-50%);width:min(78vw,78vh,460px);height:min(78vw,78vh,460px);z-index:26;border-color:rgba(77,208,184,.85)}
.ev-map-wrap.open .ev-map-tag{bottom:-24px;font-size:12px}
.ev-map-bar{position:fixed;top:182px;left:16px;display:flex;gap:6px;z-index:16}
.ev-map-bar.open-bar{top:auto;bottom:76px;left:50%;transform:translateX(-50%);z-index:27}
.ev-map-bar button{font:inherit;font-size:11.5px;color:#eef6fa;background:rgba(16,22,20,.88);border:1px solid rgba(255,255,255,.22);border-radius:7px;padding:4px 10px;cursor:pointer}
.ev-map-bar button.active{background:rgba(77,208,184,.35);border-color:#4dd0b8}
.ev-map-wrap{position:fixed;top:16px;left:16px;width:158px;height:158px;border-radius:50%;padding:3px;background:rgba(8,14,18,.82);border:2.5px solid rgba(255,255,255,.32);box-shadow:0 8px 28px rgba(0,0,0,.6),inset 0 0 14px rgba(0,0,0,.65);z-index:14;cursor:pointer;touch-action:manipulation;transition:transform .15s,border-color .2s}
.ev-map-wrap:hover{border-color:rgba(124,216,255,.7)}
.ev-map-wrap:active{transform:scale(.97)}
.ev-map-wrap canvas{display:block;width:100%;height:100%;border-radius:50%}
.ev-map-tag{position:absolute;bottom:-18px;left:50%;transform:translateX(-50%);font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:rgba(238,246,250,.78);text-shadow:0 1px 3px #000;white-space:nowrap;pointer-events:none}
.ev-joy{position:fixed;left:18px;bottom:86px;width:96px;height:96px;border-radius:50%;background:rgba(6,16,24,.42);border:1px solid rgba(255,255,255,.22);touch-action:none;display:none;z-index:25}
.ev-joy>i{position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:rgba(77,208,184,.58);border:1px solid rgba(255,255,255,.5);pointer-events:none}
@media(pointer:coarse),(max-width:900px){.ev-joy{display:block}}
.ev-menu-btn{position:fixed;top:16px;right:16px;width:42px;height:42px;border-radius:11px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;background:rgba(12,20,26,.88);border:1px solid rgba(255,255,255,.22);box-shadow:0 6px 20px rgba(0,0,0,.45);cursor:pointer;z-index:24;transition:background .15s,border-color .15s,transform .15s}
.ev-menu-btn:hover{background:rgba(24,38,48,.92);border-color:rgba(124,216,255,.6)}
.ev-menu-btn:active{transform:scale(.95)}
.ev-menu-btn i{display:block;width:18px;height:2px;border-radius:2px;background:#eef6fa}
.ev-ui{position:fixed;top:66px;right:16px;width:258px;max-height:calc(100vh - 84px);overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:12px 14px;background:rgba(12,20,26,.88);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.16);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.55);text-shadow:0 1px 2px #000;opacity:0;pointer-events:none;transform:translateY(-8px) scale(.97);transition:opacity .2s,transform .2s;z-index:23}
.ev-ui.open{opacity:1;pointer-events:auto;transform:translateY(0) scale(1)}
.ev-ui .ev-row{display:flex;flex-wrap:wrap;gap:6px}
.ev-ui button{font:inherit;flex:1 1 auto;color:#eef6fa;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.20);border-radius:7px;padding:6px 9px;cursor:pointer;transition:background .15s,border-color .15s}
.ev-ui button:hover{background:rgba(255,255,255,.22)}
.ev-ui button:active{transform:translateY(1px)}
.ev-ui .rst{background:rgba(138,48,40,.78);border-color:rgba(220,105,95,.55)}
.ev-ui .rst:hover{background:rgba(220,74,62,.56)}
.ev-ui .ah.active{background:rgba(31,95,117,.75);border-color:rgba(73,167,196,.85)}
.ev-ui label{display:flex;justify-content:space-between;gap:8px;align-items:center;white-space:nowrap}
.ev-ui input[type=range]{width:132px;accent-color:#4dd0b8}
.ev-ui input[type=checkbox]{accent-color:#4dd0b8}
.ev-info{font-variant-numeric:tabular-nums;opacity:.85;font-size:11px;padding-top:6px;border-top:1px solid rgba(255,255,255,.12);text-align:center}
@media(max-width:960px),(max-height:540px){.ev-map-wrap{top:max(8px,env(safe-area-inset-top));left:max(8px,env(safe-area-inset-left));width:94px;height:94px}.ev-map-tag{bottom:-15px;font-size:9px}.ev-map-bar{top:max(10px,env(safe-area-inset-top));left:calc(max(8px,env(safe-area-inset-left)) + 104px)}.ev-map-bar.open-bar{top:auto;bottom:14px;left:50%;transform:translateX(-50%)}.ev-joy{left:max(14px,env(safe-area-inset-left));bottom:max(14px,env(safe-area-inset-bottom));width:84px;height:84px}.ev-menu-btn{top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));width:38px;height:38px}.ev-ui{top:54px;right:max(8px,env(safe-area-inset-right));max-height:calc(100dvh - 64px);gap:6px;padding:8px 10px;font-size:11.5px}.ev-ui input[type=range]{width:96px}.ev-ui button{padding:4px 7px}.ev-info{width:100%;margin-left:0}}
`;

const BDOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;uniform vec2 uTs;uniform float uFirst;
in vec2 vUv;out vec4 fragColor;
vec3 safeC(vec3 c){return any(isnan(c))||any(isinf(c))?vec3(0.):clamp(c,vec3(0.),vec3(8.0));}
vec3 tap(vec2 o){
  vec3 c=safeC(texture(uTex,clamp(vUv+o,vec2(0.001),vec2(0.999))).rgb);
  if(uFirst>0.5){float l=dot(c,vec3(0.2126,0.7152,0.0722));return c*smoothstep(1.8,3.4,l);}
  return c;
}
void main(){
  vec3 e=tap(vec2(0.)),a=tap(uTs*vec2(-2.,-2.)),b=tap(uTs*vec2(0.,-2.)),c=tap(uTs*vec2(2.,-2.));
  vec3 d=tap(uTs*vec2(-2.,0.)),f=tap(uTs*vec2(2.,0.)),g=tap(uTs*vec2(-2.,2.)),h=tap(uTs*vec2(0.,2.)),i=tap(uTs*vec2(2.,2.));
  vec3 j=tap(uTs*vec2(-1.,-1.)),k=tap(uTs*vec2(1.,-1.)),l=tap(uTs*vec2(-1.,1.)),m=tap(uTs*vec2(1.,1.));
  fragColor=vec4(min(e*0.125+(a+c+g+i)*0.03125+(b+d+f+h)*0.0625+(j+k+l+m)*0.125,vec3(8.0)),1.);}`;

const BUP_FS = `#version 300 es
precision highp float;
uniform sampler2D uLow,uHigh;uniform vec2 uTs;
in vec2 vUv;out vec4 fragColor;
void main(){
  vec3 s=texture(uLow,vUv).rgb*4.+(texture(uLow,vUv+vec2(-uTs.x,0.)).rgb+texture(uLow,vUv+vec2(uTs.x,0.)).rgb+texture(uLow,vUv+vec2(0.,-uTs.y)).rgb+texture(uLow,vUv+vec2(0.,uTs.y)).rgb)*2.
    +texture(uLow,vUv+uTs).rgb+texture(uLow,vUv-uTs).rgb+texture(uLow,vec2(uTs.x,-uTs.y)+vUv).rgb+texture(uLow,vec2(-uTs.x,uTs.y)+vUv).rgb;
  fragColor=vec4(min(texture(uHigh,vUv).rgb+s/16.,vec3(8.0)),1.);}`;

const COMP_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2D uScene,uBloomTex,uDepthTex;
uniform sampler2DShadow uTreeSh;
uniform mat4 uInvVP,uTreeLVP;
uniform vec3 uCam,uSunDir,uSunCol;
uniform vec2 uTs;
uniform float uExp,uBloom,uNear,uFar,uAerial,uShaft;
in vec2 vUv;out vec4 fragColor;

float linD(float d){return(2.*uNear*uFar)/(uFar+uNear-(d*2.-1.)*(uFar-uNear));}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))));}

vec3 agx(vec3 c0){
  const mat3 t2=mat3(0.6274,0.0691,0.0164,0.3293,0.9195,0.0880,0.0433,0.0113,0.8956);
  const mat3 f2=mat3(1.6605,-0.1246,-0.0182,-0.5876,1.1329,-0.1006,-0.0728,-0.0083,1.1187);
  const mat3 ins=mat3(0.856627,0.137319,0.111898,0.095121,0.761242,0.076799,0.048252,0.101439,0.811302);
  const mat3 outs=mat3(1.127101,-0.141330,-0.141330,-0.110607,1.157824,-0.110607,-0.016494,-0.016494,1.251936);
  vec3 c=clamp((log2(max(ins*(t2*max(c0,vec3(0.))),vec3(1e-10)))+12.47393)/16.5,0.,1.),x2=c*c,x4=x2*x2;
  c=pow(max(outs*(15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+0.4298*x2+0.1191*c-0.00232),vec3(0.)),vec3(2.2));
  return clamp(f2*c,0.,1.);
}
vec3 srgb(vec3 c){return mix(pow(c,vec3(1./2.4))*1.055-0.055,c*12.92,lessThanEqual(c,vec3(0.0031308)));}

void main(){
  vec3 cM=texture(uScene,vUv).rgb;
  vec3 cNW=texture(uScene,vUv+uTs*vec2(-1.,-1.)).rgb,cNE=texture(uScene,vUv+uTs*vec2(1.,-1.)).rgb;
  vec3 cSW=texture(uScene,vUv+uTs*vec2(-1.,1.)).rgb,cSE=texture(uScene,vUv+uTs*vec2(1.,1.)).rgb;
  vec3 lW=vec3(0.299,0.587,0.114);
  float lM=dot(cM,lW),lNW=dot(cNW,lW),lNE=dot(cNE,lW),lSW=dot(cSW,lW),lSE=dot(cSE,lW);
  float lMin=min(lM,min(min(lNW,lNE),min(lSW,lSE))),lMax=max(lM,max(max(lNW,lNE),max(lSW,lSE)));
  vec2 dir=vec2(-((lNW+lNE)-(lSW+lSE)),(lNW+lSW)-(lNE+lSE));
  float dirR=max((lNW+lNE+lSW+lSE)*0.03125,0.0078125),rcpD=1./(min(abs(dir.x),abs(dir.y))+dirR);
  dir=clamp(dir*rcpD,vec2(-4.),vec2(4.))*uTs;
  vec3 rA=0.5*(texture(uScene,vUv+dir*(1./3.-0.5)).rgb+texture(uScene,vUv+dir*(2./3.-0.5)).rgb);
  vec3 rB=rA*0.5+0.25*(texture(uScene,vUv+dir*-0.5).rgb+texture(uScene,vUv+dir*0.5).rgb);
  float lB=dot(rB,lW);
  vec3 col=(lB<lMin||lB>lMax)?rA:rB;
  if(any(isnan(col))||any(isinf(col)))col=vec3(0.);
  float rawD=texture(uDepthTex,vUv).r;
  float dither=ign(gl_FragCoord.xy);

  if(rawD<0.9992){
    float z=linD(rawD);
    if(z>0.6&&z<90.){
      float rad=clamp(6.0/max(z,2.0),1.0,3.8),occ=0.;
      for(int i=0;i<4;i++){
        float a=0.785398+float(i)*1.570796;
        float zs=linD(texture(uDepthTex,clamp(vUv+vec2(cos(a),sin(a))*uTs*rad,0.001,0.999)).r);
        float dz=z-zs,lim=min(1.6,z*0.14);
        if(dz>0.06&&dz<lim)occ+=smoothstep(lim,0.06,dz);
      }
      col*=1.-clamp((occ*0.25)*0.24*(1.-smoothstep(35.,90.,z)),0.,0.24);
    }
  }

  if(uAerial>0.01&&rawD<0.9996){float l2=dot(col,vec3(0.2126,0.7152,0.0722));col=mix(vec3(l2),col,1.12);}

  if(uShaft>0.001&&rawD<0.99995){
    vec4 wP=uInvVP*vec4(vec3(vUv,rawD)*2.-1.,1.);
    vec3 ray=wP.xyz/wP.w-uCam;float rLen=min(length(ray),42.);vec3 rDir=normalize(ray);
    float lit=0.;
    for(int i=0;i<16;i++){
      vec3 p=uCam+rDir*rLen*(float(i)+dither)/16.;
      vec3 sp=(uTreeLVP*vec4(p,1.)).xyz*0.5+0.5;
      if(all(greaterThan(sp,vec3(0.)))&&all(lessThan(sp,vec3(1.))))lit+=texture(uTreeSh,vec3(sp.xy,sp.z-0.0012));
    }
    col+=uSunCol*(lit/16.)*rLen*(0.15+pow(max(dot(rDir,uSunDir),0.),4.))*uShaft;
  }

  vec3 bloom=texture(uBloomTex,vUv).rgb;
  if(any(isnan(bloom))||any(isinf(bloom)))bloom=vec3(0.);
  vec3 c=agx((col+bloom*uBloom)*uExp*1.06);
  float cL=dot(c,vec3(0.2126,0.7152,0.0722));
  c=mix(vec3(cL),c,1.16);
  vec2 v=vUv-0.5;c*=1.-0.14*dot(v,v);
  fragColor=vec4(srgb(clamp(c+((dither-0.5)/255.)*1.2,0.,1.)),1.);
}`;

const makeRng = seed => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

function makeNoise2D(seed) {
  const rand = makeRng(seed), perm = new Uint8Array(512), p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const g2 = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const X = xi & 255, Y = yi & 255;
    const d00 = g2[perm[perm[X] + Y] & 7], d10 = g2[perm[perm[X + 1] + Y] & 7];
    const d01 = g2[perm[perm[X] + Y + 1] & 7], d11 = g2[perm[perm[X + 1] + Y + 1] & 7];
    return lerp(lerp(d00[0] * xf + d00[1] * yf, d10[0] * (xf - 1) + d10[1] * yf, u), lerp(d01[0] * xf + d01[1] * (yf - 1), d11[0] * (xf - 1) + d11[1] * (yf - 1), u), v) * 0.5 + 0.5;
  };
}

const nextFrame = () => new Promise(r => requestAnimationFrame(r));

export default function App() {
  const refs = {
    root: useRef(null), canvas: useRef(null), ui: useRef(null), menuBtn: useRef(null), info: useRef(null),
    load: useRef(null), prompt: useRef(null), toast: useRef(null), loadTxt: useRef(null), loadBar: useRef(null), rotate: useRef(null),
    joy: useRef(null), joyKnob: useRef(null),
    mapWrap: useRef(null), mapCanvas: useRef(null), mapTag: useRef(null), mapBar: useRef(null), mapOpenBtn: useRef(null), teleBtn: useRef(null),
    hour: useRef(null), wind: useRef(null), clarity: useRef(null), storm: useRef(null),
    walk: useRef(null), aerial: useRef(null), ah: useRef(null), rst: useRef(null)
  };

  useEffect(() => {
    const canvas = refs.canvas.current, rootEl = refs.root.current, uiEl = refs.ui.current;
    const joyEl = refs.joy.current, joyKnob = refs.joyKnob.current, rotEl = refs.rotate.current;
    const mapWrap = refs.mapWrap.current, mapCanvas = refs.mapCanvas.current;
    if (!canvas || !rootEl || !uiEl) return;

    const isTouch = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true, stencil: false, preserveDrawingBuffer: false, desynchronized: isTouch, powerPreference: "high-performance" });
    if (!gl) { rootEl.innerHTML = "<p style='padding:20px'>WebGL2 required.</p>"; return; }
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      rootEl.innerHTML = "<p style='padding:20px'>Half-float WebGL2 required.</p>"; return;
    }
    gl.getExtension("OES_texture_float_linear");

    const isMobile = false;
    const LAND_N = 1024, META_N = 1024, LAND_SIZE = 1280, BLV = 4, SPOT_X = 68, SPOT_Z = 88;
    let alive = true, rafId = 0, ctxLost = false;
    const disposers = [];

    const setLoad = (pct, msg) => {
      if (refs.loadBar.current) refs.loadBar.current.style.width = `${pct}%`;
      if (refs.loadTxt.current) refs.loadTxt.current.textContent = msg;
    };

    const onCtxLost = e => { e.preventDefault(); ctxLost = true; };
    const onCtxRestored = () => { ctxLost = false; };
    canvas.addEventListener("webglcontextlost", onCtxLost);
    canvas.addEventListener("webglcontextrestored", onCtxRestored);

    (async () => {
      try {
        setLoad(10, "Initializing terrain heightfield...");
        await nextFrame();
        if (!alive) return;

        const collision = new CollisionWorld({ cellSize: 8 });
        const addCollider = (x, z, r, topY) => collision.addCircle({ x, z, radius: r, minY: -50, maxY: topY, kind: "solid" });

        const makeTex = (w, h, intFmt, fmt, type, filt) => {
          const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texImage2D(gl.TEXTURE_2D, 0, intFmt, w, h, 0, fmt, type, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          return t;
        };
        const makeFBO = (w, h, withDepth = false) => {
          const tex = makeTex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
          const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          let depthTex = null;
          if (withDepth) {
            depthTex = makeTex(w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          return { fb, tex, depthTex, w, h };
        };
        const freeFBO = f => { if (!f) return; gl.deleteTexture(f.tex); if (f.depthTex) gl.deleteTexture(f.depthTex); gl.deleteFramebuffer(f.fb); };

        const landTex = makeTex(LAND_N, LAND_N, gl.RGBA16F, gl.RGBA, gl.FLOAT, gl.LINEAR);
        const metaTex = makeTex(META_N, META_N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
        const landH = new Float32Array(LAND_N * LAND_N), landTmp = new Float32Array(LAND_N * LAND_N);
        const landPack = new Float32Array(LAND_N * LAND_N * 4), beachTop = new Float32Array(LAND_N * LAND_N);
        const metaData = new Uint8Array(META_N * META_N * 4);

        const n1 = makeNoise2D(1777), n2 = makeNoise2D(4391), n3 = makeNoise2D(8123);
        const fbm = (x, z, oct = 4) => { let v = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { v += a * n1(x * f, z * f); f *= 2.02; a *= 0.5; } return v; };
        const rdg = (x, z) => { let v = 0, a = 0.55, f = 1; for (let i = 0; i < 4; i++) { const s = 1 - Math.abs(n2(x * f, z * f) * 2 - 1); v += a * s * s; f *= 2.05; a *= 0.48; } return v; };
        const g2 = (dx, dz) => Math.exp(-(dx * dx + dz * dz)), half = LAND_SIZE * 0.5;
        const CHUNK = 64;

        for (let y0 = 0; y0 < LAND_N; y0 += CHUNK) {
          const yEnd = Math.min(y0 + CHUNK, LAND_N);
          for (let y = y0; y < yEnd; y++) {
            const wz = ((y + 0.5) / LAND_N) * LAND_SIZE - half;
            for (let x = 0; x < LAND_N; x++) {
              const wx = ((x + 0.5) / LAND_N) * LAND_SIZE - half;
              const wxW = wx + (fbm(wx * 0.003 + 3.1, wz * 0.003 - 1.7, 3) - 0.5) * 105;
              const wzW = wz + (fbm(wx * 0.003 - 5.2, wz * 0.003 + 4.3, 3) - 0.5) * 105;
              const cX = wxW - Math.sin(wzW * 0.0064) * 44;
              const lobe = 0.19 * g2((wxW - 110) / 110, (wzW + 105) / 105) + 0.15 * g2((wxW + 105) / 110, (wzW - 125) / 115) - 0.16 * g2((wxW - 120) / 76, (wzW - 42) / 68);
              const cN = (fbm(wx * 0.0052 + 11.4, wz * 0.0052 - 6.8, 4) - 0.5) * 0.34 + (n3(wx * 0.013, wz * 0.013) - 0.5) * 0.08;
              const sM = (0.94 - (Math.hypot(cX / 195, wzW / 295) - lobe + cN)) * 225;
              const shW = 68 + fbm(wx * 0.005 - 2.3, wz * 0.005 + 8.1, 3) * 76;
              const bTop = 1.55 + n3(wx * 0.008 + 4, wz * 0.008 - 2) * 1.35;
              beachTop[y * LAND_N + x] = bTop;

              let h = 0;
              if (sM < 0) {
                const outM = -sM, tN = clamp(outM / 16, 0, 1), shT = clamp(outM / shW, 0, 1);
                const sb = (n3(wx * 0.016, wz * 0.016) - 0.5) * 0.55 * Math.sin(shT * Math.PI);
                h = -(outM * 0.052 + tN * tN * 0.35 + Math.pow(shT, 1.55) * 3.6 + sb + smoothstep(shW * 0.72, shW * 2.1, outM) * 52);
              } else {
                const bS = Math.min(sM, 24) * 0.084 + Math.pow(clamp(sM / 26, 0, 1), 1.6) * 1.05;
                const inT = smoothstep(12, 78, sM);
                const rolls = Math.max((fbm(wx * 0.0068 + 2.1, wz * 0.0068 + 7.3, 4) - 0.25) * 14 * inT, 0);
                const pk = (g2((wx + 18) / 108, (wz + 62) / 118) * 74 + g2((wx - 54) / 92, (wz + 145) / 102) * 62 + g2((wx + 88) / 72, (wz + 160) / 68) * 38) * (0.42 + 0.85 * rdg(wx * 0.0052, wz * 0.0052));
                const micro = (fbm(wx * 0.022, wz * 0.022, 3) - 0.5) * 1.6 * smoothstep(8, 34, sM);
                h = bS + rolls + pk * smoothstep(18, 86, sM) + micro;
                h = lerp(h, 8.8, g2((wx - SPOT_X) / 36, (wz - SPOT_Z) / 36) * 0.62);
              }
              landH[y * LAND_N + x] = lerp(h, -58, smoothstep(LAND_SIZE * 0.44, LAND_SIZE * 0.495, Math.max(Math.abs(wx), Math.abs(wz))));
            }
          }
          setLoad(10 + Math.round((yEnd / LAND_N) * 28), "Sculpting island terrain...");
          await nextFrame();
          if (!alive) return;
        }

        for (let it = 0; it < 3; it++) {
          for (let y = 1; y < LAND_N - 1; y++) for (let x = 1; x < LAND_N - 1; x++) {
            const i = y * LAND_N + x, c = landH[i];
            landTmp[i] = lerp(c, (landH[i - 1] + landH[i + 1] + landH[i - LAND_N] + landH[i + LAND_N]) * 0.25, c < 3 && c > -3 ? 0.34 : 0.12);
          }
          landH.set(landTmp);
        }
        const inv2 = 1 / (2 * (LAND_SIZE / LAND_N));
        let peakH = -999, peakX = 0, peakZ = 0;
        for (let y = 0; y < LAND_N; y++) {
          const yc = y * LAND_N, wz = ((y + 0.5) / LAND_N) * LAND_SIZE - half;
          for (let x = 0; x < LAND_N; x++) {
            const h = landH[yc + x];
            if (h > peakH) { peakH = h; peakX = ((x + 0.5) / LAND_N) * LAND_SIZE - half; peakZ = wz; }
          }
        }
        const houseY = peakH - 0.5;
        for (let y = 0; y < LAND_N; y++) {
          const wz = ((y + 0.5) / LAND_N) * LAND_SIZE - half;
          for (let x = 0; x < LAND_N; x++) {
            const wx = ((x + 0.5) / LAND_N) * LAND_SIZE - half;
            const d = Math.hypot(wx - peakX, wz - peakZ);
            if (d < 30) {
              const t = smoothstep(14.5, 30, d);
              landH[y * LAND_N + x] = lerp(houseY, landH[y * LAND_N + x], t);
            }
          }
        }
        for (let y = 0; y < LAND_N; y++) {
          const ym = Math.max(y - 1, 0) * LAND_N, yc = y * LAND_N, yp = Math.min(y + 1, LAND_N - 1) * LAND_N;
          for (let x = 0; x < LAND_N; x++) {
            const i = yc + x;
            landPack[4 * i] = landH[i];
            landPack[4 * i + 1] = (landH[yc + Math.min(x + 1, LAND_N - 1)] - landH[yc + Math.max(x - 1, 0)]) * inv2;
            landPack[4 * i + 2] = (landH[yp + x] - landH[ym + x]) * inv2;
            landPack[4 * i + 3] = beachTop[i];
          }
        }
        gl.bindTexture(gl.TEXTURE_2D, landTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LAND_N, LAND_N, gl.RGBA, gl.FLOAT, landPack);

        setLoad(44, "Compiling Sky & Ocean shaders...");
        await nextFrame();
        if (!alive) return;

        const sky = new SkySystem(gl, { isMobile, hour: 13.8, wind: 6.5, windAngle: 0.52 });
        const sea = new SeaSystem(gl, sky, { isMobile, landSize: LAND_SIZE, landN: LAND_N });

        setLoad(58, "Compiling Terrain shaders...");
        await nextFrame();
        if (!alive) return;

        const sand = new SandSystem(gl, sky, { isMobile, landSize: LAND_SIZE, landN: LAND_N });

        setLoad(70, "Generating Rocks & Dense Meadow Grass...");
        await nextFrame();
        if (!alive) return;

        const rocks = new RockSystem(gl, sky, { isMobile, waterLevel: 0 });
        const grass = new GrassSystem(gl, sky, { isMobile, landSize: LAND_SIZE, wind: 6.5 });
        const pBDown = makeProgram(gl, FSQ_VS, BDOWN_FS);
        const pBUp = makeProgram(gl, FSQ_VS, BUP_FS);
        const pComp = makeProgram(gl, FSQ_VS, COMP_FS);
        const fsqVAO = gl.createVertexArray();

        setLoad(80, "Populating island rocks...");
        await nextFrame();
        if (!alive) return;

        const sampleLand = (wx, wz) => {
          const u = (wx / LAND_SIZE + 0.5) * LAND_N - 0.5, v = (wz / LAND_SIZE + 0.5) * LAND_N - 0.5;
          if (u < 0 || u >= LAND_N - 1 || v < 0 || v >= LAND_N - 1) return { h: -58, gx: 0, gz: 0, slope: 0, beachTop: 2.2 };
          const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
          const i00 = y0 * LAND_N + x0, i10 = i00 + 1, i01 = i00 + LAND_N, i11 = i01 + 1;
          const bi = c => lerp(lerp(landPack[i00 * 4 + c], landPack[i10 * 4 + c], fx), lerp(landPack[i01 * 4 + c], landPack[i11 * 4 + c], fx), fy);
          const h = bi(0), gx = bi(1), gz = bi(2);
          return { h, gx, gz, slope: Math.hypot(gx, gz), beachTop: bi(3) };
        };
        const sampleH = (x, z) => sampleLand(x, z).h;

        const paintMeta = (wx, wz, rad, ch, str) => {
          const cx = (wx / LAND_SIZE + 0.5) * META_N, cz = (wz / LAND_SIZE + 0.5) * META_N, rp = Math.ceil((rad / LAND_SIZE) * META_N);
          for (let py = Math.max(0, Math.floor(cz - rp)); py <= Math.min(META_N - 1, Math.ceil(cz + rp)); py++) {
            for (let px = Math.max(0, Math.floor(cx - rp)); px <= Math.min(META_N - 1, Math.ceil(cx + rp)); px++) {
              const d = Math.hypot(px - cx, py - cz) / Math.max(rp, 1);
              if (d < 1) { const idx = (py * META_N + px) * 4 + ch, v = Math.round((1 - d * d) * str * 255); if (v > metaData[idx]) metaData[idx] = Math.min(255, v); }
            }
          }
        };
        const isPath = (wx, wz) => {
          const u = clamp(Math.floor((wx / LAND_SIZE + 0.5) * META_N), 0, META_N - 1);
          const v = clamp(Math.floor((wz / LAND_SIZE + 0.5) * META_N), 0, META_N - 1);
          return metaData[(v * META_N + u) * 4 + 1] > 45;
        };
        const findCoast = (sx, sz, dx, dz, tgtH) => {
          let px = sx, pz = sz;
          for (let i = 0; i < 500; i++) { const h = sampleH(px, pz); if (h <= tgtH) return [px, pz, h]; px += dx * 1.2; pz += dz * 1.2; }
          return [sx, sz, sampleH(sx, sz)];
        };
        const beachPt = findCoast(SPOT_X, SPOT_Z, 0.72, 0.69, 0.8);

        const rand = makeRng(202612);
        const pts = [[SPOT_X + 3, SPOT_Z + 3], [lerp(SPOT_X, beachPt[0], 0.45) - 5, lerp(SPOT_Z, beachPt[1], 0.45) + 4], [beachPt[0] - 8, beachPt[1] - 7]];
        for (let s = 0; s < pts.length - 1; s++) for (let k = 0; k <= 40; k++) {
          const t = k / 40, px = lerp(pts[s][0], pts[s + 1][0], t) + Math.sin(t * 6.283 + s) * 2.4, pz = lerp(pts[s][1], pts[s + 1][1], t) + Math.cos(t * 6.283 + s) * 1.9;
          const inf = sampleLand(px, pz); if (inf.h > inf.beachTop + 0.15) paintMeta(px, pz, 2.5, 1, 0.88);
        }
        paintMeta(SPOT_X + 5.2, SPOT_Z + 5.0, 4.5, 1, 0.72);

        for (const [dx, dz, sx, sy, sz, yw] of [[5.2, 5.2, 1.05, 0.48, 0.62, 0.75], [3.0, 6.6, 0.72, 0.42, 0.56, 1.1], [6.9, 3.2, 0.68, 0.38, 0.52, 0.35]]) {
          const rx = SPOT_X + dx, rz = SPOT_Z + dz, ry = sampleH(rx, rz);
          rocks.addRock({ kind: "riverStone", x: rx, y: ry - 0.08, z: rz, scaleX: sx, scaleY: sy, scaleZ: sz, yaw: yw, moss: 0.45 });
          addCollider(rx, rz, Math.max(sx, sz) * 0.85, ry + sy * 0.8);
          paintMeta(rx, rz, Math.max(sx, sz) * 1.4, 1, 1.0);
        }

        const rockMax = 360, pebMax = 260;
        const shoreRocks = [];
        let rc = 0;
        for (let i = 0; i < rockMax * 16 && rc < rockMax; i++) {
          const wx = (rand() - 0.5) * 780, wz = (rand() - 0.5) * 880;
          if (Math.hypot(wx - SPOT_X, wz - SPOT_Z) < 10 || Math.hypot(wx - peakX, wz - peakZ) < 22) continue;
          const inf = sampleLand(wx, wz);
          if (inf.h > -1.3 && inf.h < inf.beachTop + 0.55) {
            const kind = rand() < 0.58 ? "coastal" : "basalt", sc = lerp(0.85, 2.5, Math.pow(rand(), 1.35)), sy = sc * lerp(0.68, 1.15, rand());
            rocks.addRock({ kind, x: wx, y: inf.h - 0.24 * sc, z: wz, scale: sc, scaleY: sy, yaw: rand() * 6.283, wetness: inf.h < 0.65 ? 0.85 : 0.2, moss: 0.35 });
            addCollider(wx, wz, sc * (kind === "coastal" ? 1.32 : 1.15), inf.h + sy * 1.45);
            if (inf.h < 1.1 && shoreRocks.length < 24) shoreRocks.push({ x: wx, z: wz, r: sc * 1.25 });
            paintMeta(wx, wz, sc * 1.6, 0, 0.45);
            paintMeta(wx, wz, sc * 1.45, 1, 1.0);
            rc++;
          } else if (inf.h > 7.5 && inf.slope > 0.38) {
            const sc = lerp(1.2, 3.2, rand());
            rocks.addRock({ kind: "cliffOutcrop", x: wx, y: inf.h - 0.35 * sc, z: wz, scale: sc, yaw: rand() * 6.283, moss: 0.76 });
            addCollider(wx, wz, sc * 1.55, inf.h + sc * 2.1);
            paintMeta(wx, wz, sc * 2.1, 0, 0.55);
            paintMeta(wx, wz, sc * 1.8, 1, 1.0);
            rc++;
          } else if (inf.h > inf.beachTop + 2.2 && rand() < 0.26 && !isPath(wx, wz)) {
            const kind = rand() < 0.55 ? "mossRock" : "boulder", sc = lerp(0.65, 1.85, Math.pow(rand(), 1.4));
            rocks.addRock({ kind, x: wx, y: inf.h - 0.16 * sc, z: wz, scale: sc, yaw: rand() * 6.283, moss: kind === "mossRock" ? 0.95 : 0.52 });
            addCollider(wx, wz, sc * 1.15, inf.h + sc * 1.1);
            paintMeta(wx, wz, sc * 1.5, 0, 0.48);
            paintMeta(wx, wz, sc * 1.35, 1, 1.0);
            rc++;
          }
        }
        sea.setShoreRocks(shoreRocks);

        let peb = 0;
        for (let i = 0; i < pebMax * 12 && peb < pebMax; i++) {
          const wx = (rand() - 0.5) * 760, wz = (rand() - 0.5) * 860, inf = sampleLand(wx, wz);
          if (inf.h > 0.12 && inf.h < inf.beachTop + 0.65 && inf.slope < 0.35) {
            rocks.addRock({ kind: "pebbleCluster", x: wx, y: inf.h - 0.04, z: wz, scale: lerp(0.65, 1.45, rand()), yaw: rand() * 6.283, wetness: inf.h < 0.7 ? 0.75 : 0.05 });
            peb++;
          }
        }
        rocks.build();

        setLoad(90, "Growing dense tropical jungle...");
        await nextFrame();
        if (!alive) return;

        const jOx = SPOT_X + 6.4, jOz = SPOT_Z + 6.6;
        const jCheck = jungleCanPlace(jOx, jOz);
        const trees = new TreeSystem(gl, sky, {
          isMobile,
          areaHalfSize: 400,
          seed: 7,
          ktx2Url: "/textures/jungle.ktx2",
          getHeight: sampleH,
          canPlace: (x, z, kind) => {
            if (Math.hypot(x - SPOT_X, z - SPOT_Z) < 8.5 || Math.hypot(x - peakX, z - peakZ) < 22 || !jCheck(x, z)) return false;
            const inf = sampleLand(x, z);
            if (kind === "palm") return inf.h > inf.beachTop - 0.35 && inf.h < inf.beachTop + 16 && inf.slope < 0.85;
            if (kind === "mountainCanopy") return inf.h > 7.0 && inf.slope < 1.55;
            if (kind === "mountainBush") return inf.h > 5.5 && inf.slope < 1.75;
            if (kind === "canopy" || kind === "bamboo") return inf.h > inf.beachTop + 0.9 && inf.slope < 1.45;
            if (kind === "bush") return inf.h > inf.beachTop + 0.3 && inf.slope < 1.65;
            return inf.h > inf.beachTop + 0.2 && inf.slope < 1.7;
          },
          onTrunk: (x, z, r, topY) => {
            addCollider(x, z, r, topY);
            paintMeta(x, z, r * 2.2, 0, 0.55);
          }
        });
        dressJungle(trees, rocks, sampleH, jOx, jOz, isMobile);

        const house = new HouseSystem(gl, sky, { x: peakX, y: houseY, z: peakZ });
        paintMeta(peakX, peakZ, 15.0, 1, 1.0);
        gl.bindTexture(gl.TEXTURE_2D, metaTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, META_N, META_N, gl.RGBA, gl.UNSIGNED_BYTE, metaData);

        const MAP_RES = 384;
        const mapBase = document.createElement("canvas");
        mapBase.width = MAP_RES; mapBase.height = MAP_RES;
        const mbCtx = mapBase.getContext("2d");
        const mbImg = mbCtx.createImageData(MAP_RES, MAP_RES);
        const mbData = mbImg.data;
        for (let py = 0; py < MAP_RES; py++) {
          const ly = Math.min(LAND_N - 1, Math.floor((py / MAP_RES) * LAND_N));
          const my = Math.min(META_N - 1, Math.floor((py / MAP_RES) * META_N));
          for (let px = 0; px < MAP_RES; px++) {
            const lx = Math.min(LAND_N - 1, Math.floor((px / MAP_RES) * LAND_N));
            const mx = Math.min(META_N - 1, Math.floor((px / MAP_RES) * META_N));
            const li = (ly * LAND_N + lx) * 4;
            const h = landPack[li], gx = landPack[li + 1], gz = landPack[li + 2], bTop = landPack[li + 3];
            const pathVal = metaData[(my * META_N + mx) * 4 + 1] / 255;
            const shade = clamp(1.0 + (-gx * 0.55 - gz * 0.45) * 0.48, 0.65, 1.32);
            let r, g, b;
            if (h < -6) { const t = clamp((-h - 6) / 40, 0, 1); r = lerp(16, 8, t); g = lerp(52, 26, t); b = lerp(78, 46, t); }
            else if (h < 0) { const t = clamp(-h / 6, 0, 1); r = lerp(42, 16, t); g = lerp(132, 52, t); b = lerp(148, 78, t); }
            else if (h < bTop + 0.35) { r = 212 * shade; g = 192 * shade; b = 144 * shade; }
            else if (h < 22) { const t = clamp((h - bTop) / 20, 0, 1); r = lerp(62, 46, t) * shade; g = lerp(124, 96, t) * shade; b = lerp(66, 52, t) * shade; }
            else { const t = clamp((h - 22) / 42, 0, 1); r = lerp(74, 152, t) * shade; g = lerp(102, 148, t) * shade; b = lerp(72, 142, t) * shade; }
            if (h > 0 && pathVal > 0.25) { const pt = clamp((pathVal - 0.25) * 1.4, 0, 0.85); r = lerp(r, 198, pt); g = lerp(g, 174, pt); b = lerp(b, 132, pt); }
            if (h > 1.5 && Math.abs((h % 10) - 0.3) < 0.32) { r *= 0.84; g *= 0.84; b *= 0.84; }
            if (Math.abs(h) < 0.22) { r = 135; g = 205; b = 212; }
            const oi = (py * MAP_RES + px) * 4;
            mbData[oi] = clamp(Math.round(r), 0, 255); mbData[oi + 1] = clamp(Math.round(g), 0, 255); mbData[oi + 2] = clamp(Math.round(b), 0, 255); mbData[oi + 3] = 255;
          }
        }
        mbCtx.putImageData(mbImg, 0, 0);

        const mapPois = [
          { x: SPOT_X, z: SPOT_Z, color: "#4dd0b8", label: "S" },
          { x: beachPt[0], z: beachPt[1], color: "#7cd8ff", label: "B" },
          { x: peakX, z: peakZ, color: "#ffb74d", label: "▲" }
        ];
        let mapZoomMode = 0, mapSz = 154, lastMapT = 0;
        const mapZooms = [2.65, 1.05];
        const mapCtx = mapCanvas ? mapCanvas.getContext("2d") : null;
        const syncMapSize = () => {
          if (!mapCanvas) return;
          const r = mapCanvas.getBoundingClientRect();
          mapSz = Math.max(80, Math.round((r.width || 140) * Math.max(1, window.devicePixelRatio || 1)));
          if (mapCanvas.width !== mapSz || mapCanvas.height !== mapSz) { mapCanvas.width = mapSz; mapCanvas.height = mapSz; }
        };
        syncMapSize();

        let mapOpen = false, teleMode = false;
        const syncMapUI = () => {
          if (mapWrap) mapWrap.classList.toggle("open", mapOpen);
          if (refs.mapBar.current) refs.mapBar.current.classList.toggle("open-bar", mapOpen);
          if (refs.mapOpenBtn.current) refs.mapOpenBtn.current.textContent = mapOpen ? "Close Map" : "Open Map";
          if (refs.teleBtn.current) {
            refs.teleBtn.current.classList.toggle("active", teleMode);
            refs.teleBtn.current.textContent = teleMode ? "Tap to Respawn" : "Teleport";
          }
          lastMapT = 0;
          syncMapSize();
        };
        const teleportToWorld = (wx, wz) => {
          const cx = clamp(wx, -LAND_SIZE * 0.44, LAND_SIZE * 0.44);
          const cz = clamp(wz, -LAND_SIZE * 0.44, LAND_SIZE * 0.44);
          const groundH = sampleH(cx, cz);
          const hy = typeof house !== "undefined" && house ? house.getFloorY(cx, cz, groundH) : null;
          const baseY = hy !== null ? hy : Math.max(groundH, 0.25);
          teleMode = false;
          mapOpen = false;
          setAerial(false);
          syncMapUI();
          const eyeH = walker.eyeHeight ?? 1.66;
          walker.pos.set(cx, baseY + eyeH, cz);
          walker.vel.set(0, 0, 0);
          walker.verticalVelocity = 0;
          walker.grounded = true;
          walker.jumpState = "grounded";
          threeCam.position.set(cx, baseY + eyeH, cz);
          const msg = `Respawned at (${cx.toFixed(0)}, ${cz.toFixed(0)})`;
          if (refs.info.current) refs.info.current.textContent = msg;
          if (typeof showToast === "function") showToast(msg);
        };
        const raycastGroundFromScreen = (clientX, clientY) => {
          const rect = canvas.getBoundingClientRect();
          const ndcX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
          const ndcY = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
          threeCam.updateMatrixWorld(true);
          const ro = threeCam.position.clone();
          const rd = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(threeCam).sub(ro).normalize();
          let prevT = 4;
          for (let t = 6; t <= 1800; t += 4) {
            const px = ro.x + rd.x * t, py = ro.y + rd.y * t, pz = ro.z + rd.z * t;
            const hy = house ? house.getFloorY(px, pz, py) : null;
            const sy = hy !== null ? hy : Math.max(sampleH(px, pz), 0.05);
            if (py <= sy) {
              let lo = prevT, hi = t;
              for (let k = 0; k < 6; k++) {
                const mid = (lo + hi) * 0.5;
                const mx = ro.x + rd.x * mid, my = ro.y + rd.y * mid, mz = ro.z + rd.z * mid;
                const mhy = house ? house.getFloorY(mx, mz, my) : null;
                const msy = mhy !== null ? mhy : Math.max(sampleH(mx, mz), 0.05);
                if (my <= msy) hi = mid; else lo = mid;
              }
              return { x: ro.x + rd.x * hi, z: ro.z + rd.z * hi };
            }
            prevT = t;
          }
          return null;
        };
        const onMapClick = e => {
          e.stopPropagation();
          mapZoomMode = 1 - mapZoomMode; lastMapT = 0;
          if (refs.mapTag.current) refs.mapTag.current.textContent = mapZoomMode === 0 ? "Radar" : "Island";
        };
        const onMapOpenBtn = e => { e.stopPropagation(); mapOpen = !mapOpen; syncMapUI(); };
        const onTeleBtn = e => {
          e.stopPropagation();
          teleMode = !teleMode;
          mapOpen = false;
          setAerial(teleMode);
          syncMapUI();
          if (teleMode && typeof showToast === "function") showToast("Tap anywhere on the island to respawn there");
        };
        const onMapKey = e => {
          if (e.code === "KeyM") { mapOpen = !mapOpen; syncMapUI(); }
          else if (e.code === "Escape" && (mapOpen || teleMode)) { mapOpen = false; teleMode = false; setAerial(false); syncMapUI(); }
        };
        if (refs.mapOpenBtn.current) refs.mapOpenBtn.current.addEventListener("click", onMapOpenBtn);
        if (refs.teleBtn.current) refs.teleBtn.current.addEventListener("click", onTeleBtn);
        window.addEventListener("keydown", onMapKey);
        if (mapWrap) mapWrap.addEventListener("click", onMapClick);

        const drawMinimap = (wx, wz, heading, now) => {
          if (!mapCtx || now - lastMapT < (isTouch ? 110 : 50)) return;
          lastMapT = now;
          const sz = mapSz, r = sz * 0.5, zoom = mapZooms[mapZoomMode] * (sz / MAP_RES);
          const mx = (wx / LAND_SIZE + 0.5) * MAP_RES, mz = (wz / LAND_SIZE + 0.5) * MAP_RES;
          mapCtx.save(); mapCtx.clearRect(0, 0, sz, sz); mapCtx.beginPath(); mapCtx.arc(r, r, r - 1, 0, Math.PI * 2); mapCtx.clip();
          mapCtx.fillStyle = "#081a2e"; mapCtx.fillRect(0, 0, sz, sz);
          mapCtx.save(); mapCtx.translate(r, r); mapCtx.rotate(-heading); mapCtx.scale(zoom, zoom); mapCtx.translate(-mx, -mz); mapCtx.drawImage(mapBase, 0, 0);
          // Villa Lumina minimap marker (house + balcony + pool)
          {
            const hx0 = ((peakX - 6.2) / LAND_SIZE + 0.5) * MAP_RES;
            const hz0 = ((peakZ - 5.2) / LAND_SIZE + 0.5) * MAP_RES;
            const hw = (12.4 / LAND_SIZE) * MAP_RES;
            const hh = (10.4 / LAND_SIZE) * MAP_RES;
            mapCtx.fillStyle = "rgba(244,241,234,0.92)";
            mapCtx.strokeStyle = "#16242e";
            mapCtx.lineWidth = Math.max(1.2, 1.4 / zoom);
            mapCtx.fillRect(hx0, hz0, hw, hh);
            mapCtx.strokeRect(hx0, hz0, hw, hh);
            const bx0 = ((peakX - 5.8) / LAND_SIZE + 0.5) * MAP_RES;
            const bz0 = ((peakZ + 5.0) / LAND_SIZE + 0.5) * MAP_RES;
            mapCtx.fillRect(bx0, bz0, (6.0 / LAND_SIZE) * MAP_RES, (2.3 / LAND_SIZE) * MAP_RES);
            const px0 = ((peakX + 7.3) / LAND_SIZE + 0.5) * MAP_RES;
            const pz0 = ((peakZ - 2.8) / LAND_SIZE + 0.5) * MAP_RES;
            mapCtx.fillStyle = "rgba(28,167,216,0.92)";
            mapCtx.fillRect(px0, pz0, (4.2 / LAND_SIZE) * MAP_RES, (6.2 / LAND_SIZE) * MAP_RES);
          }
          for (const p of mapPois) {
            const pxm = (p.x / LAND_SIZE + 0.5) * MAP_RES, pzm = (p.z / LAND_SIZE + 0.5) * MAP_RES;
            mapCtx.save(); mapCtx.translate(pxm, pzm); mapCtx.rotate(heading); mapCtx.scale(1 / zoom, 1 / zoom);
            mapCtx.beginPath(); mapCtx.arc(0, 0, sz * 0.048, 0, Math.PI * 2);
            mapCtx.fillStyle = "rgba(6,16,25,0.85)"; mapCtx.fill(); mapCtx.lineWidth = 1.6; mapCtx.strokeStyle = p.color; mapCtx.stroke();
            mapCtx.fillStyle = p.color; mapCtx.font = `bold ${Math.round(sz * 0.062)}px system-ui,sans-serif`;
            mapCtx.textAlign = "center"; mapCtx.textBaseline = "middle"; mapCtx.fillText(p.label, 0, 0.5); mapCtx.restore();
          }
          mapCtx.restore();
          const coneGrad = mapCtx.createRadialGradient(r, r, 2, r, r, r * 0.62);
          coneGrad.addColorStop(0, "rgba(255,255,255,0.34)"); coneGrad.addColorStop(1, "rgba(255,255,255,0.0)");
          mapCtx.beginPath(); mapCtx.moveTo(r, r); mapCtx.arc(r, r, r * 0.62, -Math.PI * 0.5 - 0.52, -Math.PI * 0.5 + 0.52); mapCtx.closePath();
          mapCtx.fillStyle = coneGrad; mapCtx.fill();
          const s = sz * 0.055;
          mapCtx.beginPath(); mapCtx.moveTo(r, r - s * 1.45); mapCtx.lineTo(r + s * 1.05, r + s * 1.05); mapCtx.lineTo(r, r + s * 0.45); mapCtx.lineTo(r - s * 1.05, r + s * 1.05); mapCtx.closePath();
          mapCtx.fillStyle = "#ffffff"; mapCtx.fill(); mapCtx.lineWidth = 1.6; mapCtx.strokeStyle = "#061019"; mapCtx.stroke();
          const nr = r - sz * 0.095, nx = r - Math.sin(heading) * nr, ny = r - Math.cos(heading) * nr;
          mapCtx.beginPath(); mapCtx.arc(nx, ny, sz * 0.072, 0, Math.PI * 2); mapCtx.fillStyle = "rgba(8,18,28,0.92)"; mapCtx.fill();
          mapCtx.lineWidth = 1.4; mapCtx.strokeStyle = "#ff6b6b"; mapCtx.stroke();
          mapCtx.fillStyle = "#ffffff"; mapCtx.font = `700 ${Math.round(sz * 0.082)}px system-ui,sans-serif`;
          mapCtx.textAlign = "center"; mapCtx.textBaseline = "middle"; mapCtx.fillText("N", nx, ny + 0.5);
          mapCtx.restore();
        };

        const camNear = 0.2, camFar = 26000;
        const threeCam = new THREE.PerspectiveCamera(60, window.innerWidth / Math.max(window.innerHeight, 1), camNear, camFar);
        const trailStart = [SPOT_X + 6.4, SPOT_Z + 6.6], trailEnd = [beachPt[0], beachPt[1]];
        const trailDir = new THREE.Vector3(trailEnd[0] - trailStart[0], 0, trailEnd[1] - trailStart[1]);
        const trailLen = Math.max(trailDir.length(), 1); trailDir.normalize();
        const trailAdapter = {
          length: trailLen,
          pointAt(t, out = new THREE.Vector3()) { const ct = clamp(t, 0, 1); return out.set(lerp(trailStart[0], trailEnd[0], ct), 0, lerp(trailStart[1], trailEnd[1], ct)); },
          tangentAt(_t, out = new THREE.Vector3()) { return out.copy(trailDir); },
          nearest(x, z, out = {}) { const h = sampleH(x, z); out.t = clamp(1 - smoothstep(0.5, 14.0, h), 0, 1); out.dist = Math.max(0, Math.hypot(x, z) - 480); return out; }
        };
        const terrainAdapter = {
          height(x, z) { return Math.max(sampleH(x, z), -0.45); },
          normal(x, z, out = new THREE.Vector3()) { const inf = sampleLand(x, z); return out.set(-inf.gx, 1, -inf.gz).normalize(); },
          sampleField(x, z, out = {}) { const h = sampleH(x, z); out.t = clamp(1 - smoothstep(0.5, 14.0, h), 0, 1); out.dist = Math.max(0, Math.hypot(x, z) - 480); return out; },
          evalWet(_x, _z, h) { return 1 - smoothstep(0.0, 2.6, h); }
        };

        const walker = new Walker(threeCam, terrainAdapter, trailAdapter, collision);
        let toastTimer = null;
        const showToast = msg => {
          const el = refs.toast.current;
          if (!el) return;
          el.textContent = msg;
          el.classList.add("show");
          clearTimeout(toastTimer);
          toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
        };
        walker.setHouse(house, {
          onHover: hit => {
            const el = refs.prompt.current;
            if (!el) return;
            if (hit && !st.aerial) {
              el.innerHTML = '<span class="ev-key">E</span><span>' + hit.label.replace(/\s*[?-]\s*\[E\]\s*(?:\/\s*Click\s*)?to\s*/i, ': ') + '</span>';
              el.classList.add("show");
            } else {
              el.classList.remove("show");
            }
          },
          onToast: showToast
        });
        walker.attach(canvas);
        const onPromptClick = e => { e.stopPropagation(); walker.interactHouse(); };
        if (refs.prompt.current) refs.prompt.current.addEventListener("pointerdown", onPromptClick);
        if (isTouch) walker.pointerLock = false;
        walker.placeAt(0.0);

        const ambience = new Ambience({ camera: threeCam, trail: trailAdapter, terrain: terrainAdapter, walker, doc: null });
        ambience.setHouse(house);
        ambience.setWaterfallPosition({ x: beachPt[0], y: 0.5, z: beachPt[1] }, { x: beachPt[0], y: 2.0, z: beachPt[1] });

        let audioStarted = false;
        const enterFullscreenAndLock = () => {
          const el = document.documentElement || rootEl;
          const reqFS = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
          const inFS = !!(document.fullscreenElement || document.webkitFullscreenElement);
          if (reqFS && !inFS) {
            Promise.resolve(reqFS.call(el, { navigationUI: "hide" })).then(() => {
              if (isTouch && screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {});
              scheduleResize();
            }).catch(() => {});
          } else if (isTouch && screen.orientation && screen.orientation.lock) {
            screen.orientation.lock("landscape").catch(() => {});
          }
        };
        const startAudioAndFullscreen = () => {
          if (!audioStarted) { audioStarted = true; sea.setAudioEnabled(true); sand.setAudioEnabled(true); ambience.unlock().catch(() => {}); ambience.setPaused(false); }
          if (isTouch && !document.fullscreenElement && !document.webkitFullscreenElement) enterFullscreenAndLock();
        };
        const gestureEvs = ["click", "touchend", "keydown"];
        gestureEvs.forEach(ev => window.addEventListener(ev, startAudioAndFullscreen, { passive: true }));

        const matVP = new Float32Array(16), tmpVP = new THREE.Matrix4(), tmpInvVP = new THREE.Matrix4();
        const cam = { fwd: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], pos: [0, 5, 0], tanHalf: Math.tan(Math.PI / 6), aspect: 1 };
        const syncCamera = () => {
          threeCam.updateMatrixWorld(false); threeCam.matrixWorldInverse.copy(threeCam.matrixWorld).invert(); const e = threeCam.matrixWorld.elements;
          cam.right[0] = e[0]; cam.right[1] = e[1]; cam.right[2] = e[2]; cam.up[0] = e[4]; cam.up[1] = e[5]; cam.up[2] = e[6]; cam.fwd[0] = -e[8]; cam.fwd[1] = -e[9]; cam.fwd[2] = -e[10]; cam.pos[0] = e[12]; cam.pos[1] = e[13]; cam.pos[2] = e[14];
          cam.tanHalf = Math.tan((threeCam.fov * Math.PI) / 360); cam.aspect = threeCam.aspect;
          tmpVP.multiplyMatrices(threeCam.projectionMatrix, threeCam.matrixWorldInverse); matVP.set(tmpVP.elements);
        };

        let sceneFBO = null, msFbo = null, msColor = null, msDepth = null, bloomD = [], bloomU = [], viewW = 0, viewH = 0, avgFps = 60;
        const freeMS = () => { if (msFbo) gl.deleteFramebuffer(msFbo); if (msColor) gl.deleteRenderbuffer(msColor); if (msDepth) gl.deleteRenderbuffer(msDepth); msFbo = msColor = msDepth = null; };
        const treeShadows = new ShadowMapRenderer(gl, 2048);

        const resizeTimers = [];
        const updateRotateOverlay = (w, h) => { if (rotEl) rotEl.classList.toggle("show", isMobile && h > w); };
        const resize = (force = false) => {
          const rect = rootEl.getBoundingClientRect();
          const w = Math.max(1, Math.round(rect.width || (window.visualViewport ? window.visualViewport.width : window.innerWidth)));
          const h = Math.max(1, Math.round(rect.height || (window.visualViewport ? window.visualViewport.height : window.innerHeight)));
          if (rotEl) rotEl.classList.toggle("show", isTouch && h > w); syncMapSize();
          const dpr = Math.min(isTouch ? 1.5 : 2, Math.max(1, window.devicePixelRatio || 1));
          const nw = Math.max(1, Math.floor(w * dpr)), nh = Math.max(1, Math.floor(h * dpr));
          if (!force && sceneFBO && nw === viewW && nh === viewH) return;
          viewW = nw; viewH = nh; canvas.width = viewW; canvas.height = viewH;
          threeCam.aspect = w / Math.max(h, 1); threeCam.updateProjectionMatrix();
          freeFBO(sceneFBO); freeMS(); bloomD.forEach(freeFBO); bloomU.forEach(freeFBO);
          sceneFBO = makeFBO(viewW, viewH, true);
          const sup = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
          const msN = isTouch ? 0 : Math.min((sup && sup[0]) || 0, 4);
          if (msN > 1) {
            msFbo = gl.createFramebuffer(); msColor = gl.createRenderbuffer(); msDepth = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, msColor); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msN, gl.RGBA16F, viewW, viewH);
            gl.bindRenderbuffer(gl.RENDERBUFFER, msDepth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msN, gl.DEPTH_COMPONENT24, viewW, viewH);
            gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msColor);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msDepth);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          }
          bloomD = []; bloomU = []; let bw = viewW, bh = viewH;
          for (let i = 0; i < BLV; i++) { bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1); bloomD.push(makeFBO(bw, bh)); bloomU.push(makeFBO(bw, bh)); }
        };
        const scheduleResize = () => {
          resizeTimers.forEach(t => clearTimeout(t)); resizeTimers.length = 0; window.scrollTo(0, 0); resize();
          resizeTimers.push(setTimeout(() => { window.scrollTo(0, 0); resize(); }, 140));
          resizeTimers.push(setTimeout(() => { window.scrollTo(0, 0); resize(true); if (isTouch && window.innerWidth > window.innerHeight && !document.fullscreenElement) enterFullscreenAndLock(); }, 380));
        };
        resize(true);
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
        if (ro) ro.observe(rootEl);
        for (const ev of ["resize", "orientationchange"]) window.addEventListener(ev, scheduleResize);
        if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener("change", scheduleResize);
        for (const ev of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(ev, scheduleResize);
        if (window.visualViewport) window.visualViewport.addEventListener("resize", scheduleResize);

        const st = { autoWalk: false, autoHide: true, aerial: false };
        const orbit = { yaw: 0.42, pitch: 0.34, dist: 540, tx: 0, ty: 22, tz: 0, pointers: new Map(), pinchDist: 0 };
        const resetOrbit = () => { orbit.yaw = 0.42; orbit.pitch = 0.34; orbit.dist = 540; orbit.tx = 0; orbit.ty = 22; orbit.tz = 0; orbit.pointers.clear(); orbit.pinchDist = 0; };

        let hideTimer = null;
        const schedHide = () => {
          clearTimeout(hideTimer);
          if (st.autoHide) hideTimer = setTimeout(() => { if (st.autoHide) uiEl.classList.remove("open"); }, 3000);
        };
        const toggleMenu = e => {
          if (e) e.stopPropagation();
          uiEl.classList.toggle("open");
          if (uiEl.classList.contains("open")) schedHide();
        };
        if (refs.menuBtn.current) refs.menuBtn.current.onclick = toggleMenu;
        const wakeUI = () => { if (uiEl.classList.contains("open")) schedHide(); };
        const wakeEvs = [];
        uiEl.addEventListener("input", wakeUI);

        const setAerial = on => {
          st.aerial = on; canvas.classList.toggle("aerial", on);
          refs.aerial.current.textContent = "Aerial";
          refs.aerial.current.classList.toggle("active", on);
          orbit.pointers.clear(); orbit.pinchDist = 0;
          if (on) {
            if (document.pointerLockElement) document.exitPointerLock();
            walker.pointerLock = false;
            orbit.tx = 0;
            orbit.ty = 22;
            orbit.tz = 0;
            orbit.yaw = sky.getAlignedYaw() + Math.PI;
            orbit.pitch = 0.32;
            orbit.dist = 540;
          } else if (!isMobile) walker.pointerLock = true;
        };
        refs.aerial.current.onclick = () => setAerial(!st.aerial);
        if (refs.ah.current) {
          refs.ah.current.textContent = "Auto Hide";
          refs.ah.current.classList.toggle("active", st.autoHide);
          refs.ah.current.onclick = () => {
            st.autoHide = !st.autoHide;
            refs.ah.current.classList.toggle("active", st.autoHide);
            if (st.autoHide) schedHide(); else clearTimeout(hideTimer);
          };
        }

        const joy = { id: null, x: 0, y: 0, rect: null }, lookKeys = { up: false, down: false, left: false, right: false };
        let lookPtr = null;
        const lookDelta = { x: 0, y: 0 };
        const orbitDelta = { x: 0, y: 0 };
        const onLookKeyDown = e => { if (e.code === "ArrowUp") lookKeys.up = true; else if (e.code === "ArrowDown") lookKeys.down = true; else if (e.code === "ArrowLeft") lookKeys.left = true; else if (e.code === "ArrowRight") lookKeys.right = true; };
        const onLookKeyUp = e => { if (e.code === "ArrowUp") lookKeys.up = false; else if (e.code === "ArrowDown") lookKeys.down = false; else if (e.code === "ArrowLeft") lookKeys.left = false; else if (e.code === "ArrowRight") lookKeys.right = false; };
        window.addEventListener("keydown", onLookKeyDown); window.addEventListener("keyup", onLookKeyUp);

        const setJoy = (cx, cy) => {
          if (!joyEl || !joyKnob) return;
          const r = joy.rect || joyEl.getBoundingClientRect(), maxR = Math.max(24, r.width * 0.42);
          let dx = cx - (r.left + r.width * 0.5), dy = cy - (r.top + r.height * 0.5);
          const d = Math.hypot(dx, dy); if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
          joy.x = dx / maxR; joy.y = -dy / maxR;
          joyKnob.style.transform = `translate3d(${dx}px,${dy}px,0)`;
        };
        const resetJoy = () => {
          joy.id = null; joy.x = 0; joy.y = 0; joy.rect = null;
          if (joyKnob) joyKnob.style.transform = "translate3d(0,0,0)";
          walker.keys.KeyW = walker.keys.KeyS = walker.keys.KeyA = walker.keys.KeyD = false;
        };
        const onJoyTouchStart = e => {
          e.preventDefault(); e.stopPropagation();
          const t = e.changedTouches[0]; if (!t) return;
          joy.id = t.identifier; joy.rect = joyEl.getBoundingClientRect();
          setJoy(t.clientX, t.clientY);
        };
        const onJoyTouchMove = e => {
          if (joy.id === null) return;
          for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            if (t.identifier === joy.id) { e.preventDefault(); e.stopPropagation(); setJoy(t.clientX, t.clientY); break; }
          }
        };
        const onJoyTouchEnd = e => {
          if (joy.id === null) return;
          for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === joy.id) { e.preventDefault(); e.stopPropagation(); resetJoy(); break; }
          }
        };
        const onJoyDown = e => { if (e.pointerType === "touch") return; e.stopPropagation(); joy.id = e.pointerId; joy.rect = joyEl.getBoundingClientRect(); try { joyEl.setPointerCapture(e.pointerId); } catch {} setJoy(e.clientX, e.clientY); };
        const onJoyMove = e => { if (e.pointerType === "touch") return; if (e.pointerId === joy.id) { e.stopPropagation(); setJoy(e.clientX, e.clientY); } };
        const onJoyUp = e => { if (e.pointerType === "touch") return; if (e.pointerId === joy.id) { e.stopPropagation(); resetJoy(); } };
        if (joyEl) {
          joyEl.addEventListener("touchstart", onJoyTouchStart, { passive: false });
          joyEl.addEventListener("touchmove", onJoyTouchMove, { passive: false });
          joyEl.addEventListener("touchend", onJoyTouchEnd, { passive: false });
          joyEl.addEventListener("touchcancel", onJoyTouchEnd, { passive: false });
          joyEl.addEventListener("pointerdown", onJoyDown);
          joyEl.addEventListener("pointermove", onJoyMove, { passive: true });
          joyEl.addEventListener("pointerup", onJoyUp);
          joyEl.addEventListener("pointercancel", onJoyUp);
        }

        const onCanvasDown = e => {
          if (st.aerial) {
            try { canvas.setPointerCapture(e.pointerId); } catch {}
            orbit.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
            if (orbit.pointers.size === 2) { const pts = [...orbit.pointers.values()]; orbit.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); }
            return;
          }
          if (document.pointerLockElement !== canvas && !lookPtr && e.pointerId !== joy.id) { try { canvas.setPointerCapture(e.pointerId); } catch {} lookPtr = { id: e.pointerId, x: e.clientX, y: e.clientY }; }
        };
        const onCanvasMove = e => {
          if (st.aerial) {
            const prev = orbit.pointers.get(e.pointerId); if (!prev) return;
            const dx = e.clientX - prev.x, dy = e.clientY - prev.y; prev.x = e.clientX; prev.y = e.clientY; if (Math.hypot(e.clientX - prev.sx, e.clientY - prev.sy) > 8) prev.moved = true;
            if (orbit.pointers.size === 1) { orbitDelta.x += clamp(dx, -90, 90); orbitDelta.y += clamp(dy, -90, 90); }
            else if (orbit.pointers.size === 2) { const pts = [...orbit.pointers.values()], d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); if (orbit.pinchDist > 1) orbit.dist = clamp(orbit.dist * (orbit.pinchDist / Math.max(d, 1)), 28, 1150); orbit.pinchDist = d; }
            return;
          }
          if (!lookPtr || e.pointerId !== lookPtr.id) return;
          const dx = clamp(e.clientX - lookPtr.x, -90, 90);
          const dy = clamp(e.clientY - lookPtr.y, -90, 90);
          lookDelta.x += dx;
          lookDelta.y += dy;
          lookPtr.x = e.clientX; lookPtr.y = e.clientY;
        };
        const onCanvasUp = e => {
          try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
          if (orbit.pointers.has(e.pointerId)) {
            const pt = orbit.pointers.get(e.pointerId);
            const wasSingleTap = orbit.pointers.size === 1 && pt && !pt.moved;
            orbit.pointers.delete(e.pointerId);
            orbit.pinchDist = 0;
            if (teleMode && st.aerial && wasSingleTap) {
              const hit = raycastGroundFromScreen(e.clientX, e.clientY);
              if (hit) teleportToWorld(hit.x, hit.z);
            }
          }
          if (lookPtr && e.pointerId === lookPtr.id) lookPtr = null;
        };
        const onCanvasWheel = e => { if (!st.aerial) return; e.preventDefault(); orbit.dist = clamp(orbit.dist * (1 + Math.sign(e.deltaY) * 0.08), 28, 1150); };
        canvas.addEventListener("pointerdown", onCanvasDown); canvas.addEventListener("pointermove", onCanvasMove, { passive: true });
        canvas.addEventListener("pointerup", onCanvasUp); canvas.addEventListener("pointercancel", onCanvasUp); canvas.addEventListener("wheel", onCanvasWheel, { passive: false });

        const syncWind = w => { sky.setWind(w); sea.setParams({ wind: w }); sand.setParams({ wind: w }); grass.setParams({ wind: w }); trees.setParams({ wind: w }); };
        uiEl.querySelectorAll("[data-h]").forEach(b => {
          b.onclick = () => { const h = +b.dataset.h; refs.hour.current.value = h; sky.setHour(h); if (!st.aerial) walker.yaw = sky.getAlignedYaw(); else orbit.yaw = sky.getAlignedYaw() + Math.PI; };
        });
        refs.hour.current.oninput = e => sky.setHour(+e.target.value);
        refs.wind.current.oninput = e => syncWind(+e.target.value);
        refs.clarity.current.oninput = e => sea.setParams({ clarity: +e.target.value });
        refs.storm.current.onchange = e => {
          const on = e.target.checked, w = on ? 14.5 : 6.5;
          sky.setStorm(on); refs.wind.current.value = w;
          sea.setParams({ storm: on, wind: w }); sand.setParams({ wind: w }); grass.setParams({ wind: w }); trees.setParams({ wind: w });
        };
        refs.walk.current.onchange = e => { st.autoWalk = e.target.checked; walker.setAuto(null); if (!st.autoWalk) { walker.keys.KeyW = false; walker.keys.ShiftLeft = false; } };

        const resetAll = () => {
          sky.reset(); sky.setHour(13.8); sky.setWind(6.5, 0.52); sky.setStorm(false);
          sea.reset(); sea.setParams({ wind: 6.5, clarity: 1.85, chl: 0.04 });
          sand.reset(); sand.setParams({ wind: 6.5, grainUm: 220, ironPct: 0.65, moisture: 0.06 });
          grass.reset(); grass.setParams({ wind: 6.5 });
          trees.reset();
          st.autoWalk = false; setAerial(false); resetOrbit();
          walker.setAuto(null).placeAt(0.0);
          walker.yaw = 0; walker.pitch = 0.04; walker._camYaw = 0; walker._camPitch = 0.04;
          walker.keys.KeyW = false; walker.keys.ShiftLeft = false;
          refs.hour.current.value = 13.8; refs.wind.current.value = 6.5; refs.clarity.current.value = 1.85;
          refs.storm.current.checked = false; refs.walk.current.checked = false;
        };
        refs.rst.current.onclick = resetAll;
        resetAll();

        setLoad(100, "Ready");
        if (refs.load.current) refs.load.current.classList.add("done");

        disposers.push(() => {
          clearTimeout(hideTimer); resizeTimers.forEach(t => clearTimeout(t));
          if (ro) ro.disconnect(); if (mapWrap) mapWrap.removeEventListener("click", onMapClick);
          for (const ev of ["resize", "orientationchange"]) window.removeEventListener(ev, scheduleResize);
          if (screen.orientation && screen.orientation.removeEventListener) screen.orientation.removeEventListener("change", scheduleResize);
          for (const ev of ["fullscreenchange", "webkitfullscreenchange"]) document.removeEventListener(ev, scheduleResize);
          if (window.visualViewport) window.visualViewport.removeEventListener("resize", scheduleResize);
          window.removeEventListener("keydown", onLookKeyDown); window.removeEventListener("keyup", onLookKeyUp);
          gestureEvs.forEach(ev => window.removeEventListener(ev, startAudioAndFullscreen));
          wakeEvs.forEach(ev => window.removeEventListener(ev, wakeUI)); uiEl.removeEventListener("input", wakeUI);
          if (joyEl) { joyEl.removeEventListener("touchstart", onJoyTouchStart); joyEl.removeEventListener("touchmove", onJoyTouchMove); joyEl.removeEventListener("touchend", onJoyTouchEnd); joyEl.removeEventListener("touchcancel", onJoyTouchEnd); joyEl.removeEventListener("pointerdown", onJoyDown); joyEl.removeEventListener("pointermove", onJoyMove); joyEl.removeEventListener("pointerup", onJoyUp); joyEl.removeEventListener("pointercancel", onJoyUp); }
          canvas.removeEventListener("pointerdown", onCanvasDown); canvas.removeEventListener("pointermove", onCanvasMove); canvas.removeEventListener("pointerup", onCanvasUp); canvas.removeEventListener("pointercancel", onCanvasUp); canvas.removeEventListener("wheel", onCanvasWheel);
          ambience.dispose(); walker.dispose();
          [pBDown, pBUp, pComp].forEach(p => gl.deleteProgram(p.p));
          gl.deleteVertexArray(fsqVAO); gl.deleteTexture(landTex); gl.deleteTexture(metaTex);
          freeFBO(sceneFBO); freeMS(); treeShadows.dispose(); bloomD.forEach(freeFBO); bloomU.forEach(freeFBO);
          house.dispose(); trees.dispose(); grass.dispose(); rocks.dispose(); sand.dispose(); sea.dispose(); sky.dispose();
        });

        let lastT = performance.now(), hudT = 0, frameIdx = 0, wasInsideHouse = false;
        const frame = now => {
          if (!alive) return;
          rafId = requestAnimationFrame(frame);
          if (ctxLost || !sceneFBO || document.hidden) { lastT = now; return; }
          const dt = Math.min((now - lastT) / 1000, 0.033); lastT = now;
          if (dt > 0.001) avgFps = lerp(avgFps, 1 / dt, 0.06);

          if (joy.id !== null) { walker.keys.KeyW = joy.y > 0.08; walker.keys.KeyS = joy.y < -0.08; walker.keys.KeyD = joy.x > 0.08; walker.keys.KeyA = joy.x < -0.08; }
          const keyPitch = (lookKeys.up ? 1 : 0) - (lookKeys.down ? 1 : 0), keyYaw = (lookKeys.left ? 1 : 0) - (lookKeys.right ? 1 : 0);
          if (keyPitch !== 0 || keyYaw !== 0) {
            if (st.aerial) { orbit.yaw += keyYaw * 1.35 * dt; orbit.pitch = clamp(orbit.pitch - keyPitch * 1.15 * dt, 0.04, 1.52); }
            else { walker.yaw += keyYaw * 1.65 * dt; walker.pitch = clamp(walker.pitch + keyPitch * 1.35 * dt, -1.48, 1.48); }
          }

          sky.update(dt, d => { if (!wasInsideHouse) sea.playThunder(d); });
          if (!sky.state.paused) {
            if (st.aerial) {
              if (orbitDelta.x !== 0 || orbitDelta.y !== 0) {
                orbit.yaw -= orbitDelta.x * (isTouch ? 0.0042 : 0.0055);
                orbit.pitch = clamp(orbit.pitch + orbitDelta.y * (isTouch ? 0.0036 : 0.0048), 0.04, 1.52);
                orbitDelta.x = 0; orbitDelta.y = 0;
              }
              const panFwd = (walker.keys.KeyW ? 1 : 0) - (walker.keys.KeyS ? 1 : 0), panRight = (walker.keys.KeyD ? 1 : 0) - (walker.keys.KeyA ? 1 : 0);
              if (panFwd !== 0 || panRight !== 0) { const spd = orbit.dist * 0.42 * dt, sY = Math.sin(orbit.yaw), cY = Math.cos(orbit.yaw); orbit.tx = clamp(orbit.tx + (-sY * panFwd + cY * panRight) * spd, -560, 560); orbit.tz = clamp(orbit.tz + (-cY * panFwd - sY * panRight) * spd, -560, 560); }
              const baseTy = Math.max(sampleH(orbit.tx, orbit.tz) * 0.45 + 14, 20);
              orbit.ty = lerp(orbit.ty, baseTy, Math.min(1, dt * 5));
              const cosP = Math.cos(orbit.pitch), sinP = Math.sin(orbit.pitch);
              const cx = orbit.tx + Math.sin(orbit.yaw) * cosP * orbit.dist;
              const cz = orbit.tz + Math.cos(orbit.yaw) * cosP * orbit.dist;
              const cy = Math.max(orbit.ty + sinP * orbit.dist, Math.max(sampleH(cx, cz), 0) + 3.5);
              threeCam.position.set(cx, cy, cz);
              threeCam.lookAt(orbit.tx, orbit.ty, orbit.tz);
            } else {
              if (lookDelta.x !== 0 || lookDelta.y !== 0) {
                const sensX = isTouch ? 0.0038 : 0.0048;
                const sensY = isTouch ? 0.0032 : 0.0048;
                walker.yaw -= lookDelta.x * sensX;
                walker.pitch = clamp(walker.pitch - lookDelta.y * sensY, -1.48, 1.48);
                lookDelta.x = 0; lookDelta.y = 0;
              }
              if (st.autoWalk) { walker.keys.KeyW = true; walker.keys.ShiftLeft = false; }
              walker.pitch = clamp(walker.pitch, -1.48, 1.48);
              walker.update(dt);
            }
          }
          syncCamera();

          const px = st.aerial ? orbit.tx : cam.pos[0], pz = st.aerial ? orbit.tz : cam.pos[2];
          const lInf = sampleLand(px, pz), landY = lInf.h;
          drawMinimap(px, pz, Math.atan2(cam.fwd[0], -cam.fwd[2]), now);

          const seaProx = st.aerial ? 0.85 : 1 - smoothstep(0.5, 14.0, landY);
          ambience.setLayerTrim("birds", lerp(0, -24, seaProx)); ambience.setLayerTrim("cicada", lerp(0, -22, seaProx)); ambience.setLayerTrim("crickets", lerp(0, -22, seaProx));
          ambience.setLayerTrim("insectEvent", lerp(0, -24, seaProx)); ambience.setLayerTrim("rustle", lerp(0, -14, seaProx)); ambience.setLayerTrim("falls", lerp(-10, 4, seaProx)); ambience.setLayerTrim("brook", lerp(-8, 2, seaProx));
          const insideHouse = !st.aerial && house.isInside(cam.pos[0], cam.pos[1], cam.pos[2]);
          if (insideHouse !== wasInsideHouse) {
            wasInsideHouse = insideHouse;
            ambience.setInsideHouse(insideHouse);
            if (audioStarted) {
              sea.setAudioEnabled(!insideHouse);
              sand.setAudioEnabled(!insideHouse);
            }
          }
          ambience.update(dt);

          if (!st.aerial) { const isRun = walker.runBlend > 0.35 || st.autoWalk; sand.trackStep(px, pz, 1.66, landY, lInf.beachTop, isRun); grass.trackStep(px, pz, 1.66, landY, lInf.beachTop, isRun); }
          sea.update(dt, landY); sand.update(dt, px, pz, landTex); grass.update(dt, landY, lInf.beachTop); trees.update(dt); house.update(dt);

          if (now - hudT > 220) {
            hudT = now;
            const z = st.aerial ? "Aerial View" : landY < 0 ? `Sea Depth ${(-landY).toFixed(1)}m` : landY < lInf.beachTop ? `Beach +${landY.toFixed(1)}m` : `Island +${landY.toFixed(1)}m`;
            refs.info.current.textContent = `${z} | ${Math.round(avgFps)} FPS | Hs ${sea.state.hs.toFixed(1)}m`;
          }

          const fIdx = frameIdx++, sSt = sky.state, Ldir = sSt.sun[1] > -0.03 ? sSt.sun : sSt.moon;
          const activeTreeShadows = Ldir[1] > 0.05 ? treeShadows : null;
          if (fIdx % (isTouch ? 6 : 3) === 0) {
            if (activeTreeShadows) {
              const shCenter = st.aerial ? [orbit.tx, 10, orbit.tz] : [cam.pos[0] + cam.fwd[0] * 20, cam.pos[1], cam.pos[2] + cam.fwd[2] * 20];
              treeShadows.begin(Ldir, shCenter, st.aerial ? 460 : 54, st.aerial ? 720 : 160);
              trees.renderDepth(treeShadows.lightVP); rocks.renderDepth?.(treeShadows.lightVP); house.renderDepth(treeShadows.lightVP); treeShadows.end();
              grass.setTreeShadow(treeShadows.tex, treeShadows.lightVP);
            } else grass.setTreeShadow(null, treeShadows.lightVP);
          }
          if ((fIdx & (isTouch ? 7 : 3)) === 0) grass.renderShadow(cam, landTex, metaTex);

          gl.bindFramebuffer(gl.FRAMEBUFFER, msFbo || sceneFBO.fb);
          gl.viewport(0, 0, sceneFBO.w, sceneFBO.h);
          gl.disable(gl.BLEND); gl.depthMask(true); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

          const ctr = [px, pz];
          sky.renderSky(cam);
          sand.renderTerrain(cam, matVP, ctr, landTex, metaTex, activeTreeShadows);
          rocks.render(cam, matVP, activeTreeShadows);
          trees.render(cam, matVP, activeTreeShadows); house.render(cam, matVP, activeTreeShadows);
          const grassCam = st.aerial ? { ...cam, pos: [orbit.tx, Math.max(sampleH(orbit.tx, orbit.tz), 0) + 12, orbit.tz], fwd: [0, 0, -1] } : cam;
          grass.render(grassCam, matVP, landTex, metaTex);
          sand.renderParticles(cam, matVP, ctr, landTex, sceneFBO.h);
          sea.render(cam, matVP, ctr, landTex);
          sky.renderRain(cam, matVP);
          if (msFbo) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneFBO.fb);
            gl.blitFramebuffer(0, 0, viewW, viewH, 0, 0, viewW, viewH, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
          }

          gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(fsqVAO);
          gl.useProgram(pBDown.p); gl.uniform1i(pBDown.u.uTex, 0);
          for (let i = 0; i < BLV; i++) {
            const src = i === 0 ? sceneFBO : bloomD[i - 1], dst = bloomD[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, dst.w, dst.h);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
            gl.uniform2f(pBDown.u.uTs, 1 / src.w, 1 / src.h); gl.uniform1f(pBDown.u.uFirst, i === 0 ? 1 : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          gl.useProgram(pBUp.p); gl.uniform1i(pBUp.u.uLow, 0); gl.uniform1i(pBUp.u.uHigh, 1);
          for (let i = BLV - 2; i >= 0; i--) {
            const lo = i === BLV - 2 ? bloomD[BLV - 1] : bloomU[i + 1], hi = bloomD[i], dst = bloomU[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, dst.w, dst.h);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lo.tex); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hi.tex);
            gl.uniform2f(pBUp.u.uTs, 1 / lo.w, 1 / lo.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
          }

          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, viewW, viewH);
          gl.useProgram(pComp.p);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneFBO.tex); gl.uniform1i(pComp.u.uScene, 0);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloomU[0].tex); gl.uniform1i(pComp.u.uBloomTex, 1);
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sceneFBO.depthTex); gl.uniform1i(pComp.u.uDepthTex, 2);
          gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, treeShadows.tex); gl.uniform1i(pComp.u.uTreeSh, 3);
          gl.uniform2f(pComp.u.uTs, 1 / viewW, 1 / viewH); gl.uniform1f(pComp.u.uExp, sky.getExposure()); gl.uniform1f(pComp.u.uBloom, 0.11);
          gl.uniform1f(pComp.u.uNear, camNear); gl.uniform1f(pComp.u.uFar, camFar); gl.uniform1f(pComp.u.uAerial, st.aerial ? 1.0 : 0.0);
          tmpInvVP.fromArray(matVP).invert();
          gl.uniformMatrix4fv(pComp.u.uInvVP, false, tmpInvVP.elements); gl.uniformMatrix4fv(pComp.u.uTreeLVP, false, treeShadows.lightVP);
          gl.uniform3fv(pComp.u.uCam, cam.pos); gl.uniform3fv(pComp.u.uSunDir, sky.state.sun); gl.uniform3fv(pComp.u.uSunCol, sky.getLighting(cam.pos).mainColor);
          gl.uniform1f(pComp.u.uShaft, !isTouch && !st.aerial && sky.state.sun[1] > 0.02 ? 0.006 * (1 - sky.state.rain) : 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindVertexArray(null);
        };
        rafId = requestAnimationFrame(frame);
      } catch (err) { console.error(err); setLoad(90, "Error: " + (err?.message || err)); }
    })();

    return () => { alive = false; cancelAnimationFrame(rafId); canvas.removeEventListener("webglcontextlost", onCtxLost); canvas.removeEventListener("webglcontextrestored", onCtxRestored); disposers.forEach(fn => fn()); };
  }, []);

  return (
    <div className="ev-root" ref={refs.root}>
      <style>{STYLES}</style>
      <div className="ev-load" ref={refs.load}><div ref={refs.loadTxt}>Initializing engine...</div><div className="ev-bar"><i ref={refs.loadBar} /></div></div>
      <div className="ev-rotate" ref={refs.rotate}>
        <svg viewBox="0 0 64 64" aria-hidden="true"><rect x="20" y="8" width="24" height="48" rx="4" /><line x1="29" y1="49" x2="35" y2="49" strokeLinecap="round" /><path d="M52 24a18 18 0 0 0-8-10" strokeLinecap="round" /><polyline points="44,10 44,15 49,15" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <p>Rotate your phone to landscape</p><span>Full screen activates automatically</span>
      </div>
      <canvas className="ev-gl" ref={refs.canvas} />
      <div className="ev-map-wrap" ref={refs.mapWrap} title="Open map or click to teleport"><canvas ref={refs.mapCanvas} /><span className="ev-map-tag" ref={refs.mapTag}>Radar</span></div>
      <div className="ev-map-bar" ref={refs.mapBar}>
        <button ref={refs.teleBtn} type="button">Teleport</button>
      </div>
      <div className="ev-prompt" ref={refs.prompt} /><div className="ev-toast" ref={refs.toast} /><div className="ev-joy" ref={refs.joy}><i ref={refs.joyKnob} /></div>
      <button className="ev-menu-btn" ref={refs.menuBtn} type="button" title="Menu" aria-label="Menu"><i /><i /><i /></button>
      <div className="ev-ui" ref={refs.ui}>
        <div className="ev-row">
          <button data-h="13.8">Day</button>
          <button data-h="17.65">Sunset</button>
          <button data-h="0.5">Midnight</button>
        </div>
        <div className="ev-row">
          <button className="ah" ref={refs.aerial}>Aerial</button>
          <button className="rst" ref={refs.rst}>Reset</button>
          <button className="ah" ref={refs.ah}>Auto Hide</button>
        </div>
        <label>Time <input ref={refs.hour} type="range" min="0" max="24" step="0.05" defaultValue="13.8" /></label>
        <label>Wind <input ref={refs.wind} type="range" min="2" max="18" step="0.5" defaultValue="6.5" /></label>
        <label>Clarity <input ref={refs.clarity} type="range" min="0.2" max="2.0" step="0.05" defaultValue="1.85" /></label>
        <div className="ev-row">
          <label><input ref={refs.storm} type="checkbox" /> Storm</label>
          <label><input ref={refs.walk} type="checkbox" /> Auto walk</label>
        </div>
        <span className="ev-info" ref={refs.info}></span>
      </div>
    </div>
  );
}
