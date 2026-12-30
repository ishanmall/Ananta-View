import React, { useEffect, useRef } from "react";
import { SkySystem, FSQ_VS, makeProgram, clamp, lerp, smoothstep } from "./sky";
import { SeaSystem } from "./sea";
import { SandSystem } from "./sand";
import { GrassSystem } from "./grass";
import { TreeSystem } from "./tree";
import { RockSystem } from "./rock";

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
html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#071420;color:#eef6fa;font:12.5px/1.35 system-ui,-apple-system,sans-serif;user-select:none;-webkit-user-select:none}
.ev-root{position:relative;width:100%;height:100%;overflow:hidden}
.ev-root canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
.ev-root canvas:active{cursor:grabbing}
.ev-load{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:radial-gradient(circle at 50% 40%,#0d2538,#061019);z-index:20;transition:opacity .45s}
.ev-load.done{opacity:0;pointer-events:none}
.ev-bar{width:220px;height:5px;background:rgba(255,255,255,.14);border-radius:99px;overflow:hidden}
.ev-bar>i{display:block;height:100%;width:0%;background:linear-gradient(90deg,#4dd0b8,#7cd8ff);transition:width .2s}
.ev-joy{position:fixed;left:18px;bottom:86px;width:96px;height:96px;border-radius:50%;background:rgba(6,16,24,.42);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);touch-action:none;display:none;z-index:10}
.ev-joy>i{position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:rgba(77,208,184,.58);border:1px solid rgba(255,255,255,.5);pointer-events:none}
@media(pointer:coarse),(max-width:900px){.ev-joy{display:block}}
.ev-ui{position:fixed;left:10px;right:10px;bottom:10px;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 12px;background:rgba(6,16,24,.64);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.16);border-radius:10px;text-shadow:0 1px 2px #000;transition:opacity .35s,transform .35s;z-index:12}
.ev-ui.ui-hidden{opacity:0;pointer-events:none;transform:translateY(14px)}
.ev-ui button,.ev-ui select{font:inherit;color:inherit;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.24);border-radius:6px;padding:4px 9px;cursor:pointer;transition:background .15s}
.ev-ui select option{background:#0b1c2a;color:#eef6fa}
.ev-ui button:hover{background:rgba(255,255,255,.22)}
.ev-ui button:active{transform:translateY(1px)}
.ev-ui .rst{background:rgba(220,74,62,.36);border-color:rgba(255,145,130,.48)}
.ev-ui .rst:hover{background:rgba(220,74,62,.56)}
.ev-ui .ah.active{background:rgba(79,195,247,.32);border-color:rgba(124,216,255,.6)}
.ev-ui label{display:flex;gap:5px;align-items:center;white-space:nowrap}
.ev-ui input[type=range]{width:64px;accent-color:#4dd0b8}
.ev-ui input[type=checkbox]{accent-color:#4dd0b8}
.ev-info{margin-left:auto;font-variant-numeric:tabular-nums;opacity:.92;font-size:11.5px}
@media(max-width:760px){.ev-ui{gap:5px 7px;padding:6px 8px;font-size:11.5px}.ev-ui input[type=range]{width:50px}.ev-ui button,.ev-ui select{padding:3px 7px}.ev-info{width:100%;margin-left:0}.ev-joy{bottom:108px;width:88px;height:88px}}
`;

const BDOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;uniform vec2 uTs;uniform float uFirst;
in vec2 vUv;out vec4 fragColor;
vec3 tap(vec2 o){vec3 c=texture(uTex,vUv+o).rgb;if(uFirst>0.5){float l=dot(c,vec3(0.2126,0.7152,0.0722));return c*smoothstep(1.9,3.2,l);}return c;}
void main(){
  vec3 e=tap(vec2(0.)),a=tap(uTs*vec2(-2.,-2.)),b=tap(uTs*vec2(0.,-2.)),c=tap(uTs*vec2(2.,-2.));
  vec3 d=tap(uTs*vec2(-2.,0.)),f=tap(uTs*vec2(2.,0.)),g=tap(uTs*vec2(-2.,2.)),h=tap(uTs*vec2(0.,2.)),i=tap(uTs*vec2(2.,2.));
  vec3 j=tap(uTs*vec2(-1.,-1.)),k=tap(uTs*vec2(1.,-1.)),l=tap(uTs*vec2(-1.,1.)),m=tap(uTs*vec2(1.,1.));
  fragColor=vec4(min(e*0.125+(a+c+g+i)*0.03125+(b+d+f+h)*0.0625+(j+k+l+m)*0.125,vec3(2000.)),1.);}`;

const BUP_FS = `#version 300 es
precision highp float;
uniform sampler2D uLow,uHigh;uniform vec2 uTs;
in vec2 vUv;out vec4 fragColor;
void main(){
  vec3 s=texture(uLow,vUv).rgb*4.+(texture(uLow,vUv+vec2(-uTs.x,0.)).rgb+texture(uLow,vUv+vec2(uTs.x,0.)).rgb+texture(uLow,vUv+vec2(0.,-uTs.y)).rgb+texture(uLow,vUv+vec2(0.,uTs.y)).rgb)*2.
    +texture(uLow,vUv+uTs).rgb+texture(uLow,vUv-uTs).rgb+texture(uLow,vec2(uTs.x,-uTs.y)+vUv).rgb+texture(uLow,vec2(-uTs.x,uTs.y)+vUv).rgb;
  fragColor=vec4(texture(uHigh,vUv).rgb+s/16.,1.);}`;

const COMP_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene,uBloomTex,uDepthTex;
uniform vec2 uTs;
uniform float uExp,uBloom,uTime,uNear,uFar;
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
  vec3 col=texture(uScene,vUv).rgb;
  float rawD=texture(uDepthTex,vUv).r;
  float dither=ign(gl_FragCoord.xy+fract(uTime*7.13)*191.);

  if(rawD<0.9997){
    float z=linD(rawD);
    if(z<180.){
      float rad=clamp(9.5/max(z,1.4),1.2,6.5),occ=0.,ang=dither*6.28318;
      for(int i=0;i<4;i++){
        float a=ang+float(i)*1.570796,rr=rad*(0.45+0.55*float(i&1));
        float zs=linD(texture(uDepthTex,clamp(vUv+vec2(cos(a),sin(a))*uTs*rr,0.,1.)).r);
        float dz=z-zs,lim=min(2.4,z*0.18);
        if(dz>0.03&&dz<lim)occ+=smoothstep(lim,0.03,dz);
      }
      col*=1.-clamp((occ*0.25)*0.42*(1.-smoothstep(55.,180.,z)),0.,0.42);
    }
  }

  vec3 c=agx((col+texture(uBloomTex,vUv).rgb*uBloom)*uExp);
  vec2 v=vUv-0.5;c*=1.-0.16*dot(v,v);
  fragColor=vec4(srgb(clamp(c+((dither-0.5)/255.)*1.5,0.,1.)),1.);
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
    root: useRef(null), canvas: useRef(null), ui: useRef(null), info: useRef(null),
    load: useRef(null), loadTxt: useRef(null), loadBar: useRef(null),
    joy: useRef(null), joyKnob: useRef(null),
    hour: useRef(null), wind: useRef(null), clarity: useRef(null), storm: useRef(null),
    walk: useRef(null), snd: useRef(null), qual: useRef(null),
    ah: useRef(null), rst: useRef(null)
  };

  useEffect(() => {
    const canvas = refs.canvas.current, rootEl = refs.root.current, uiEl = refs.ui.current;
    const joyEl = refs.joy.current, joyKnob = refs.joyKnob.current;
    if (!canvas || !rootEl || !uiEl) return;

    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true, powerPreference: "high-performance" });
    if (!gl) { rootEl.innerHTML = "<p style='padding:20px'>WebGL2 required.</p>"; return; }
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      rootEl.innerHTML = "<p style='padding:20px'>Half-float WebGL2 required.</p>"; return;
    }
    gl.getExtension("OES_texture_float_linear");

    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.innerWidth < 768;
    const LAND_N = isMobile ? 512 : 768, META_N = 512, LAND_SIZE = 1280, BLV = isMobile ? 3 : 4, TREE_X = 68, TREE_Z = 88;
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
      setLoad(10, "Initializing terrain heightfield...");
      await nextFrame();
      if (!alive) return;

      const CELL = 8, collGrid = new Map();
      const addCollider = (x, z, r, topY) => {
        const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
        const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
        const c = { x, z, r, topY };
        for (let gz = z0; gz <= z1; gz++) for (let gx = x0; gx <= x1; gx++) {
          const k = `${gx},${gz}`; let a = collGrid.get(k); if (!a) { a = []; collGrid.set(k, a); } a.push(c);
        }
      };
      const isCrowded = (x, z, minD) => {
        const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), span = Math.ceil(minD / CELL);
        for (let dz = -span; dz <= span; dz++) for (let dx = -span; dx <= span; dx++) {
          const list = collGrid.get(`${cx + dx},${cz + dz}`);
          if (!list) continue;
          for (let i = 0; i < list.length; i++) if (Math.hypot(x - list[i].x, z - list[i].z) < minD) return true;
        }
        return false;
      };
      const resolveCollisions = (x, z, y) => {
        const pR = 0.72;
        for (let it = 0; it < 2; it++) {
          const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            const list = collGrid.get(`${cx + dx},${cz + dz}`);
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
              const c = list[i];
              if (y > c.topY + 0.45) continue;
              const rx = x - c.x, rz = z - c.z, d = Math.hypot(rx, rz), minD = c.r + pR;
              if (d < minD) {
                const nx = d > 1e-4 ? rx / d : 1, nz = d > 1e-4 ? rz / d : 0;
                x = c.x + nx * minD; z = c.z + nz * minD;
              }
            }
          }
        }
        return [x, z];
      };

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
              h = lerp(h, 8.8, g2((wx - TREE_X) / 36, (wz - TREE_Z) / 36) * 0.62);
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

      setLoad(45, "Compiling Sky & Ocean shaders...");
      await nextFrame();
      if (!alive) return;

      const sky = new SkySystem(gl, { isMobile, hour: 13.8, wind: 6.5, windAngle: 0.52 });
      const sea = new SeaSystem(gl, sky, { isMobile, landSize: LAND_SIZE, landN: LAND_N, raytrace: false });

      setLoad(62, "Compiling Terrain & Grass shaders...");
      await nextFrame();
      if (!alive) return;

      const sand = new SandSystem(gl, sky, { isMobile, landSize: LAND_SIZE, landN: LAND_N });
      const grass = new GrassSystem(gl, sky, { isMobile, landSize: LAND_SIZE, landN: LAND_N, raytrace: false });

      setLoad(78, "Generating Trees & Rocks...");
      await nextFrame();
      if (!alive) return;

      const trees = new TreeSystem(gl, sky, { isMobile, raytrace: false });
      const rocks = new RockSystem(gl, sky, { isMobile, waterLevel: 0 });
      const pBDown = makeProgram(gl, FSQ_VS, BDOWN_FS);
      const pBUp = makeProgram(gl, FSQ_VS, BUP_FS);
      const pComp = makeProgram(gl, FSQ_VS, COMP_FS);
      const fsqVAO = gl.createVertexArray();

      setLoad(90, "Populating island ecosystem...");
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
      const beachPt = findCoast(TREE_X, TREE_Z, 0.72, 0.69, 0.8);

      const rand = makeRng(202612), gN = makeNoise2D(6637);
      const pts = [[TREE_X + 3, TREE_Z + 3], [lerp(TREE_X, beachPt[0], 0.45) - 5, lerp(TREE_Z, beachPt[1], 0.45) + 4], [beachPt[0] - 8, beachPt[1] - 7]];
      for (let s = 0; s < pts.length - 1; s++) for (let k = 0; k <= 40; k++) {
        const t = k / 40, px = lerp(pts[s][0], pts[s + 1][0], t) + Math.sin(t * 6.283 + s) * 2.4, pz = lerp(pts[s][1], pts[s + 1][1], t) + Math.cos(t * 6.283 + s) * 1.9;
        const inf = sampleLand(px, pz); if (inf.h > inf.beachTop + 0.15) paintMeta(px, pz, 2.5, 1, 0.88);
      }

      const heroY = sampleH(TREE_X, TREE_Z);
      trees.addTree({ species: "banyan", x: TREE_X, y: heroY - 0.15, z: TREE_Z, scale: 1.32, heightScale: 1.25, yaw: 0.85, hue: 0.46, seed: 0.42 });
      addCollider(TREE_X, TREE_Z, 2.0, heroY + 12);
      paintMeta(TREE_X, TREE_Z, 16, 0, 0.90);
      paintMeta(TREE_X + 5.2, TREE_Z + 5.0, 4.5, 1, 0.72);

      for (const [dx, dz, sx, sy, sz, yw] of [[5.2, 5.2, 1.05, 0.48, 0.62, 0.75], [3.0, 6.6, 0.72, 0.42, 0.56, 1.1], [6.9, 3.2, 0.68, 0.38, 0.52, 0.35]]) {
        const rx = TREE_X + dx, rz = TREE_Z + dz, ry = sampleH(rx, rz);
        rocks.addRock({ kind: "riverStone", x: rx, y: ry - 0.08, z: rz, scaleX: sx, scaleY: sy, scaleZ: sz, yaw: yw, moss: 0.45 });
        addCollider(rx, rz, Math.max(sx, sz) * 0.85, ry + sy * 0.8);
      }

      for (const [sp, bx, bz, sc] of [
        ["plumBlossom", TREE_X - 18, TREE_Z + 12, 1.1],
        ["maple", TREE_X - 26, TREE_Z - 9, 1.02],
        ["willow", TREE_X + 17, TREE_Z - 16, 1.05],
        ["birch", TREE_X - 12, TREE_Z - 18, 1.08]
      ]) {
        const inf = sampleLand(bx, bz);
        if (inf.h > inf.beachTop + 1.2 && inf.slope < 0.55) {
          trees.addTree({ species: sp, x: bx, y: inf.h - 0.12, z: bz, scale: sc, yaw: rand() * 6.283, hue: lerp(0.35, 0.75, rand()), seed: rand() });
          addCollider(bx, bz, 0.62 * sc, inf.h + 6 * sc);
          paintMeta(bx, bz, 5.8 * sc, 0, 0.64);
        }
      }

      const palmMax = isMobile ? 55 : 105, jungleMax = isMobile ? 140 : 310, rockMax = isMobile ? 120 : 240, pebMax = isMobile ? 90 : 180;
      const trunkR = { palm: 0.42, plumBlossom: 0.52, peepal: 1.35, banyan: 1.55, jungle: 0.88, pine: 0.55, oak: 0.92, maple: 0.68, willow: 0.64, birch: 0.36 };

      let pc = 0;
      for (let i = 0; i < palmMax * 36 && pc < palmMax; i++) {
        const wx = (rand() - 0.5) * 760, wz = (rand() - 0.5) * 860;
        if (Math.hypot(wx - TREE_X, wz - TREE_Z) < 20 || isPath(wx, wz) || isCrowded(wx, wz, 8.2)) continue;
        const inf = sampleLand(wx, wz);
        if (inf.h < inf.beachTop + 0.15 || inf.h > inf.beachTop + 4.4 || inf.slope > 0.46) continue;
        const sc = lerp(0.84, 1.25, rand()), hSc = sc * lerp(0.92, 1.16, rand());
        trees.addTree({ species: "palm", x: wx, y: inf.h - 0.14, z: wz, scale: sc, heightScale: hSc, yaw: Math.atan2(-inf.gz, -inf.gx) + (rand() - 0.5) * 0.85, hue: rand(), seed: rand() });
        addCollider(wx, wz, trunkR.palm * sc, inf.h + 10.5 * hSc);
        paintMeta(wx, wz, 4.8 * sc, 0, 0.48);
        pc++;
      }

      let jc = 0;
      for (let i = 0; i < jungleMax * 28 && jc < jungleMax; i++) {
        const wx = (rand() - 0.5) * 740, wz = (rand() - 0.5) * 840, dH = Math.hypot(wx - TREE_X, wz - TREE_Z);
        if (dH < 24 || (wx > TREE_X - 4 && wz > TREE_Z - 4 && dH < 76) || isPath(wx, wz) || isCrowded(wx, wz, 10.5)) continue;
        const inf = sampleLand(wx, wz);
        if (inf.h < inf.beachTop + 2.8 || inf.slope > 0.65) continue;
        if (gN(wx * 0.01 + 3.2, wz * 0.01 - 4.7) < 0.47 && rand() > 0.08) continue;
        const r = rand();
        const sp = inf.h > 32
          ? (r < 0.48 ? "pine" : r < 0.72 ? "birch" : "jungle")
          : r < 0.30 ? "jungle" : r < 0.46 ? "oak" : r < 0.58 ? "peepal" : r < 0.67 ? "banyan"
          : r < 0.76 ? "maple" : r < 0.84 ? "willow" : r < 0.91 ? "birch" : r < 0.96 ? "plumBlossom" : "pine";
        const sc = lerp(0.86, 1.38, rand()) * lerp(1, 0.78, smoothstep(28, 72, inf.h)), hSc = sc * lerp(0.9, 1.15, rand());
        trees.addTree({ species: sp, x: wx, y: inf.h - 0.24, z: wz, scale: sc, heightScale: hSc, yaw: rand() * 6.283, hue: rand() * 0.72, seed: rand() });
        addCollider(wx, wz, trunkR[sp] * sc, inf.h + 11 * hSc);
        paintMeta(wx, wz, trees.getCanopyRadius(sp) * sc * 0.95, 0, 0.76);
        jc++;
      }

      let rc = 0;
      for (let i = 0; i < rockMax * 16 && rc < rockMax; i++) {
        const wx = (rand() - 0.5) * 780, wz = (rand() - 0.5) * 880;
        if (Math.hypot(wx - TREE_X, wz - TREE_Z) < 11) continue;
        const inf = sampleLand(wx, wz);
        if (inf.h > -1.3 && inf.h < inf.beachTop + 0.55) {
          const kind = rand() < 0.58 ? "coastal" : "basalt", sc = lerp(0.85, 2.5, Math.pow(rand(), 1.35)), sy = sc * lerp(0.68, 1.15, rand());
          rocks.addRock({ kind, x: wx, y: inf.h - 0.24 * sc, z: wz, scale: sc, scaleY: sy, yaw: rand() * 6.283, wetness: inf.h < 0.65 ? 0.85 : 0.2, moss: 0.35 });
          addCollider(wx, wz, sc * (kind === "coastal" ? 1.32 : 1.15), inf.h + sy * 1.45);
          paintMeta(wx, wz, sc * 1.6, 0, 0.45);
          rc++;
        } else if (inf.h > 7.5 && inf.slope > 0.38) {
          const sc = lerp(1.2, 3.2, rand());
          rocks.addRock({ kind: "cliffOutcrop", x: wx, y: inf.h - 0.35 * sc, z: wz, scale: sc, yaw: rand() * 6.283, moss: 0.76 });
          addCollider(wx, wz, sc * 1.55, inf.h + sc * 2.1);
          paintMeta(wx, wz, sc * 2.1, 0, 0.55);
          rc++;
        } else if (inf.h > inf.beachTop + 2.2 && rand() < 0.26 && !isPath(wx, wz)) {
          const kind = rand() < 0.55 ? "mossRock" : "boulder", sc = lerp(0.65, 1.85, Math.pow(rand(), 1.4));
          rocks.addRock({ kind, x: wx, y: inf.h - 0.16 * sc, z: wz, scale: sc, yaw: rand() * 6.283, moss: kind === "mossRock" ? 0.95 : 0.52 });
          addCollider(wx, wz, sc * 1.15, inf.h + sc * 1.1);
          paintMeta(wx, wz, sc * 1.5, 0, 0.48);
          rc++;
        }
      }

      let peb = 0;
      for (let i = 0; i < pebMax * 12 && peb < pebMax; i++) {
        const wx = (rand() - 0.5) * 760, wz = (rand() - 0.5) * 860, inf = sampleLand(wx, wz);
        if (inf.h > 0.12 && inf.h < inf.beachTop + 0.65 && inf.slope < 0.35) {
          rocks.addRock({ kind: "pebbleCluster", x: wx, y: inf.h - 0.04, z: wz, scale: lerp(0.65, 1.45, rand()), yaw: rand() * 6.283, wetness: inf.h < 0.7 ? 0.75 : 0.05 });
          peb++;
        }
      }

      trees.build();
      rocks.build();
      gl.bindTexture(gl.TEXTURE_2D, metaTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, META_N, META_N, gl.RGBA, gl.UNSIGNED_BYTE, metaData);

      let sceneFBO = null, bloomD = [], bloomU = [], viewW = 1, viewH = 1;
      let qualMode = "auto", drsScale = isMobile ? 0.75 : 0.95, avgFps = 60, drsTimer = 0;
      const getTargetDpr = () => {
        const base = window.devicePixelRatio || 1;
        if (qualMode === "low") return Math.min(base, 0.8);
        if (qualMode === "med") return Math.min(base, 1.1);
        if (qualMode === "high") return Math.min(base, 1.45);
        return Math.min(base, isMobile ? 1.0 : 1.3) * drsScale;
      };
      const resize = () => {
        const dpr = getTargetDpr();
        viewW = Math.max(1, Math.floor(window.innerWidth * dpr));
        viewH = Math.max(1, Math.floor(window.innerHeight * dpr));
        canvas.width = viewW; canvas.height = viewH;
        freeFBO(sceneFBO); bloomD.forEach(freeFBO); bloomU.forEach(freeFBO);
        sceneFBO = makeFBO(viewW, viewH, true);
        bloomD = []; bloomU = [];
        let bw = viewW, bh = viewH;
        for (let i = 0; i < BLV; i++) { bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1); bloomD.push(makeFBO(bw, bh)); bloomU.push(makeFBO(bw, bh)); }
      };
      resize();
      window.addEventListener("resize", resize);

      const START = { posX: TREE_X + 6.4, posZ: TREE_Z + 6.6, eyeH: 1.85, yaw: -2.35, pitch: -0.08 };
      const st = { ...START, targetYaw: START.yaw, targetPitch: START.pitch, camY: 10, autoWalk: false, snd: false, autoHide: true };
      const matP = new Float32Array(16), matV = new Float32Array(16), matVP = new Float32Array(16);
      const cam = { fwd: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], pos: [0, 5, 0], tanHalf: Math.tan(Math.PI / 6), aspect: 1 };
      let camNear = 0.2, camFar = 26000;

      const updateCam = () => {
        camNear = clamp(st.eyeH * 0.045, 0.18, 2.8);
        const asp = window.innerWidth / Math.max(window.innerHeight, 1), f = 1 / Math.tan(Math.PI / 6);
        cam.tanHalf = 1 / f; cam.aspect = asp;
        matP.fill(0); matP[0] = f / asp; matP[5] = f; matP[10] = (camFar + camNear) / (camNear - camFar); matP[11] = -1; matP[14] = (2 * camFar * camNear) / (camNear - camFar);
        const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw), cx = Math.cos(st.pitch), sx = Math.sin(st.pitch);
        const fx = -cx * sy, fy = sx, fz = -cx * cy, rx = cy, rz = -sy, ux = sx * sy, uy = cx, uz = sx * cy;
        const px = st.posX, py = st.camY, pz = st.posZ;
        cam.fwd = [fx, fy, fz]; cam.right = [rx, 0, rz]; cam.up = [ux, uy, uz]; cam.pos = [px, py, pz];
        matV.set([rx, ux, -fx, 0, 0, uy, -fy, 0, rz, uz, -fz, 0, -(rx * px + rz * pz), -(ux * px + uy * py + uz * pz), fx * px + fy * py + fz * pz, 1]);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
          let s = 0; for (let k = 0; k < 4; k++) s += matP[k * 4 + r] * matV[c * 4 + k];
          matVP[c * 4 + r] = s;
        }
      };

      let birdCtx = null, nextBird = 0;
      const playBird = () => {
        if (!st.snd || sky.state.sun[1] < -0.04 || sky.state.rain > 0.3) return;
        if (!birdCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) birdCtx = new AC(); }
        if (!birdCtx || birdCtx.state !== "running") return;
        const t0 = birdCtx.currentTime, o = birdCtx.createOscillator(), g = birdCtx.createGain(), f0 = 2200 + Math.random() * 1400;
        o.type = "sine"; o.frequency.setValueAtTime(f0, t0);
        o.frequency.exponentialRampToValueAtTime(f0 * (1.18 + Math.random() * 0.2), t0 + 0.075);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.92, t0 + 0.16);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.015, t0 + 0.025); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.connect(g); g.connect(birdCtx.destination); o.start(t0); o.stop(t0 + 0.19);
      };

      let hideTimer = null;
      const schedHide = () => { clearTimeout(hideTimer); if (st.autoHide) hideTimer = setTimeout(() => { if (st.autoHide) uiEl.classList.add("ui-hidden"); }, 3000); };
      const wakeUI = () => { uiEl.classList.remove("ui-hidden"); schedHide(); };
      const wakeEvs = ["pointerdown", "touchstart", "pointermove", "wheel", "keydown"];
      wakeEvs.forEach(ev => window.addEventListener(ev, wakeUI, { passive: true }));
      uiEl.addEventListener("input", wakeUI);

      refs.ah.current.onclick = () => {
        st.autoHide = !st.autoHide;
        refs.ah.current.textContent = st.autoHide ? "Auto Hide: On" : "Auto Hide: Off";
        refs.ah.current.classList.toggle("active", st.autoHide);
        if (st.autoHide) schedHide(); else { clearTimeout(hideTimer); uiEl.classList.remove("ui-hidden"); }
      };
      schedHide();

      const keys = {}, ptrs = new Map(), joy = { id: null, x: 0, y: 0 };
      let pinchDist = 0, tapId = null, tapMoved = 0;

      const setJoy = (cx, cy) => {
        if (!joyEl || !joyKnob) return;
        const r = joyEl.getBoundingClientRect(), maxR = r.width * 0.36;
        let dx = cx - (r.left + r.width * 0.5), dy = cy - (r.top + r.height * 0.5);
        const d = Math.hypot(dx, dy);
        if (d > maxR) { dx = (dx / d) * maxR; dy = (dy / d) * maxR; }
        joy.x = dx / maxR; joy.y = -dy / maxR;
        joyKnob.style.transform = `translate(${dx}px,${dy}px)`;
      };
      const resetJoy = () => { joy.id = null; joy.x = 0; joy.y = 0; if (joyKnob) joyKnob.style.transform = "translate(0,0)"; };

      const onJoyDown = e => { e.stopPropagation(); joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); setJoy(e.clientX, e.clientY); };
      const onJoyMove = e => { if (e.pointerId === joy.id) { e.stopPropagation(); setJoy(e.clientX, e.clientY); } };
      const onJoyUp = e => { if (e.pointerId === joy.id) { e.stopPropagation(); resetJoy(); } };

      if (joyEl) {
        joyEl.addEventListener("pointerdown", onJoyDown);
        joyEl.addEventListener("pointermove", onJoyMove);
        joyEl.addEventListener("pointerup", onJoyUp);
        joyEl.addEventListener("pointercancel", onJoyUp);
      }

      const onDown = e => {
        canvas.setPointerCapture(e.pointerId);
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (ptrs.size === 1) { tapId = e.pointerId; tapMoved = 0; }
        else if (ptrs.size === 2) {
          tapId = null;
          const [a, b] = [...ptrs.values()];
          pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        }
      };
      const onMove = e => {
        const p = ptrs.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (ptrs.size === 1) {
          tapMoved += Math.hypot(dx, dy);
          st.targetYaw += dx * 0.0042;
          st.targetPitch = clamp(st.targetPitch + dy * 0.0042, -1.45, 1.45);
        } else if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const nd = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchDist > 0) st.eyeH = clamp(st.eyeH * Math.exp((pinchDist - nd) * 0.006), 1.5, 185);
          pinchDist = nd;
        }
      };
      const onUp = e => {
        if (e.pointerId === tapId && tapMoved < 6) {
          const nx = (e.clientX / window.innerWidth) * 2 - 1, ny = 1 - (e.clientY / window.innerHeight) * 2;
          const hit = sand.raycast(cam, nx, ny, sampleH);
          if (hit && sampleH(hit[0], hit[1]) > 0.05) { sand.pushStamp(hit[0], hit[1], 0.42, 0.14); sand.playSandCrunch(0.065); }
          else {
            const dx = cam.fwd[0] + cam.right[0] * nx * cam.aspect * cam.tanHalf + cam.up[0] * ny * cam.tanHalf;
            const dy = cam.fwd[1] + cam.up[1] * ny * cam.tanHalf;
            const dz = cam.fwd[2] + cam.right[2] * nx * cam.aspect * cam.tanHalf + cam.up[2] * ny * cam.tanHalf;
            const l = Math.hypot(dx, dy, dz) || 1;
            if (dy / l < -0.02) { const t = -cam.pos[1] / (dy / l); if (t > 0 && t < 240) sea.pushRipple(cam.pos[0] + (dx / l) * t, cam.pos[2] + (dz / l) * t, 1); }
          }
        }
        ptrs.delete(e.pointerId);
        if (ptrs.size < 2) pinchDist = 0;
        if (e.pointerId === tapId) tapId = null;
      };
      const onWheel = e => { st.eyeH = clamp(st.eyeH * Math.exp(e.deltaY * 0.0012), 1.5, 185); };
      const onCtx = e => e.preventDefault();
      const onKD = e => { keys[e.code] = true; if (e.code === "Space") { e.preventDefault(); sky.state.paused = !sky.state.paused; } };
      const onKU = e => { keys[e.code] = false; };
      const onBlur = () => { Object.keys(keys).forEach(k => { keys[k] = false; }); ptrs.clear(); resetJoy(); };

      canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointermove", onMove);
      canvas.addEventListener("pointerup", onUp); canvas.addEventListener("pointercancel", onUp);
      canvas.addEventListener("wheel", onWheel, { passive: true }); canvas.addEventListener("contextmenu", onCtx);
      window.addEventListener("keydown", onKD); window.addEventListener("keyup", onKU); window.addEventListener("blur", onBlur);

      const syncWind = w => { sky.setWind(w); sea.setParams({ wind: w }); sand.setParams({ wind: w }); grass.setParams({ wind: w }); };

      uiEl.querySelectorAll("[data-h]").forEach(b => {
        b.onclick = () => {
          const h = +b.dataset.h;
          refs.hour.current.value = h;
          sky.setHour(h);
          st.targetYaw = sky.getAlignedYaw();
        };
      });
      refs.hour.current.oninput = e => sky.setHour(+e.target.value);
      refs.wind.current.oninput = e => syncWind(+e.target.value);
      refs.clarity.current.oninput = e => sea.setParams({ clarity: +e.target.value });
      refs.storm.current.onchange = e => {
        const on = e.target.checked, w = on ? 14.5 : 6.5;
        sky.setStorm(on); refs.wind.current.value = w;
        sea.setParams({ storm: on, wind: w }); sand.setParams({ wind: w }); grass.setParams({ storm: on, wind: w });
      };
      refs.walk.current.onchange = e => { st.autoWalk = e.target.checked; };
      refs.snd.current.onchange = e => {
        const on = e.target.checked; st.snd = on;
        sea.setAudioEnabled(on); sand.setAudioEnabled(on); grass.setAudioEnabled(on);
        if (on) birdCtx?.resume();
      };
      refs.qual.current.value = qualMode;
      refs.qual.current.onchange = e => { qualMode = e.target.value; resize(); };

      const resetAll = () => {
        sky.reset(); sky.setHour(13.8); sky.setWind(6.5, 0.52); sky.setStorm(false);
        sea.reset(); sea.setParams({ wind: 6.5, clarity: 1.15, chl: 0.14, raytrace: false });
        sand.reset(); sand.setParams({ wind: 6.5, grainUm: 220, ironPct: 0.65, moisture: 0.06 });
        grass.reset(); grass.setParams({ wind: 6.5, chlorophyll: 54, senescence: 0.04, moisture: 0.48, backLightStrength: 0.62, raytrace: false });
        st.posX = START.posX; st.posZ = START.posZ; st.eyeH = START.eyeH;
        st.yaw = st.targetYaw = START.yaw; st.pitch = st.targetPitch = START.pitch; st.autoWalk = false;
        st.camY = Math.max(sampleH(st.posX, st.posZ), 0) + st.eyeH;
        refs.hour.current.value = 13.8; refs.wind.current.value = 6.5; refs.clarity.current.value = 1.15;
        refs.storm.current.checked = false; refs.walk.current.checked = false;
      };
      refs.rst.current.onclick = resetAll;
      resetAll();

      setLoad(100, "Ready");
      if (refs.load.current) refs.load.current.classList.add("done");

      disposers.push(() => {
        clearTimeout(hideTimer);
        window.removeEventListener("resize", resize); wakeEvs.forEach(ev => window.removeEventListener(ev, wakeUI));
        uiEl.removeEventListener("input", wakeUI);
        if (joyEl) {
          joyEl.removeEventListener("pointerdown", onJoyDown); joyEl.removeEventListener("pointermove", onJoyMove);
          joyEl.removeEventListener("pointerup", onJoyUp); joyEl.removeEventListener("pointercancel", onJoyUp);
        }
        canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("pointercancel", onUp);
        canvas.removeEventListener("wheel", onWheel); canvas.removeEventListener("contextmenu", onCtx);
        window.removeEventListener("keydown", onKD); window.removeEventListener("keyup", onKU); window.removeEventListener("blur", onBlur);
        if (birdCtx) birdCtx.close();
        [pBDown, pBUp, pComp].forEach(p => gl.deleteProgram(p.p));
        gl.deleteVertexArray(fsqVAO); gl.deleteTexture(landTex); gl.deleteTexture(metaTex);
        freeFBO(sceneFBO); bloomD.forEach(freeFBO); bloomU.forEach(freeFBO);
        trees.dispose(); rocks.dispose(); grass.dispose(); sand.dispose(); sea.dispose(); sky.dispose();
      });

      let lastT = performance.now(), hudT = 0;
      const frame = now => {
        if (!alive) return;
        rafId = requestAnimationFrame(frame);
        if (ctxLost) return;
        const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
        if (dt > 0.001) avgFps = lerp(avgFps, 1 / dt, 0.06);

        if (qualMode === "auto") {
          drsTimer += dt;
          if (drsTimer > 1.4) {
            drsTimer = 0;
            if (avgFps < 36 && drsScale > 0.56) { drsScale = Math.max(0.55, drsScale - 0.12); resize(); }
            else if (avgFps > 54 && drsScale < 1.0) { drsScale = Math.min(1.0, drsScale + 0.08); resize(); }
          }
        }

        sky.update(dt, d => sea.playThunder(d));

        const lookLerp = Math.min(dt * 16, 1);
        st.yaw += (st.targetYaw - st.yaw) * lookLerp;
        st.pitch += (st.targetPitch - st.pitch) * lookLerp;

        const keyFwd = (keys.KeyW || keys.ArrowUp || st.autoWalk ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
        const keySide = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
        const altIn = (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0);
        if (altIn !== 0 && !sky.state.paused) st.eyeH = clamp(st.eyeH * Math.exp(altIn * dt * 1.1), 1.5, 185);

        const fwd = clamp(keyFwd + joy.y, -1, 1);
        const side = clamp(keySide + joy.x, -1, 1);
        const run = !!keys.ShiftLeft || !!keys.ShiftRight;
        if ((Math.abs(fwd) > 0.02 || Math.abs(side) > 0.02) && !sky.state.paused) {
          const spd = (run ? 14.5 : 5.0) * (1 + Math.max(0, st.eyeH - 2) * 0.055);
          const mx = (-Math.sin(st.yaw) * fwd + Math.cos(st.yaw) * side) * spd * dt;
          const mz = (-Math.cos(st.yaw) * fwd - Math.sin(st.yaw) * side) * spd * dt;
          const nx = clamp(st.posX + mx, -1000, 1000), nz = clamp(st.posZ + mz, -1000, 1000);
          const [rx, rz] = resolveCollisions(nx, nz, st.camY);
          st.posX = rx; st.posZ = rz;
          if (st.eyeH < 4.5 && Math.hypot(mx, mz) > 0.01) grass.pushBend(rx, rz, 1.0, 0.72, mx, mz);
        }

        const lInf = sampleLand(st.posX, st.posZ), landY = lInf.h;
        st.camY += (Math.max(landY, 0) + st.eyeH - st.camY) * Math.min(dt * 8, 1);
        sand.trackStep(st.posX, st.posZ, st.eyeH, landY, lInf.beachTop, run);
        updateCam();

        sea.update(dt, landY);
        sand.update(dt, st.posX, st.posZ, landTex);
        grass.update(dt, st.posX, st.posZ, st.eyeH, landY);

        if (st.snd && landY > 2 && st.eyeH < 36 && sky.state.time > nextBird) {
          nextBird = sky.state.time + 3.2 + Math.random() * 6.5; playBird();
        }
        if (now - hudT > 220) {
          hudT = now;
          const z = landY < 0 ? `Sea Depth ${(-landY).toFixed(1)}m` : landY < lInf.beachTop ? `Beach +${landY.toFixed(1)}m` : `Island +${landY.toFixed(1)}m`;
          refs.info.current.textContent = `${z} | Alt ${st.eyeH.toFixed(1)}m | ${Math.round(avgFps)} FPS | Hs ${sea.state.hs.toFixed(1)}m`;
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFBO.fb);
        gl.viewport(0, 0, sceneFBO.w, sceneFBO.h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        const ctr = [st.posX, st.posZ];
        sky.renderSky(cam);
        sand.renderTerrain(cam, matVP, ctr, landTex, metaTex);
        rocks.render(cam, matVP);
        grass.render(cam, matVP, landTex, metaTex, st.eyeH);
        trees.render(cam, matVP, sceneFBO.h);
        sand.renderParticles(cam, matVP, ctr, landTex, sceneFBO.h);
        sea.render(cam, matVP, ctr, landTex);
        sky.renderRain(cam, matVP);

        gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(fsqVAO);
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
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lo.tex);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hi.tex);
          gl.uniform2f(pBUp.u.uTs, 1 / lo.w, 1 / lo.h);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, viewW, viewH);
        gl.useProgram(pComp.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneFBO.tex); gl.uniform1i(pComp.u.uScene, 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloomU[0].tex); gl.uniform1i(pComp.u.uBloomTex, 1);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sceneFBO.depthTex); gl.uniform1i(pComp.u.uDepthTex, 2);
        gl.uniform2f(pComp.u.uTs, 1 / viewW, 1 / viewH);
        gl.uniform1f(pComp.u.uExp, sky.getExposure()); gl.uniform1f(pComp.u.uBloom, 0.13);
        gl.uniform1f(pComp.u.uTime, sky.state.time); gl.uniform1f(pComp.u.uNear, camNear); gl.uniform1f(pComp.u.uFar, camFar);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      rafId = requestAnimationFrame(frame);
    })();

    return () => {
      alive = false; cancelAnimationFrame(rafId);
      canvas.removeEventListener("webglcontextlost", onCtxLost);
      canvas.removeEventListener("webglcontextrestored", onCtxRestored);
      disposers.forEach(fn => fn());
    };
  }, []);

  return (
    <div className="ev-root" ref={refs.root}>
      <style>{STYLES}</style>
      <div className="ev-load" ref={refs.load}>
        <div ref={refs.loadTxt}>Initializing engine...</div>
        <div className="ev-bar"><i ref={refs.loadBar} /></div>
      </div>
      <canvas ref={refs.canvas} />
      <div className="ev-joy" ref={refs.joy}><i ref={refs.joyKnob} /></div>
      <div className="ev-ui" ref={refs.ui}>
        <button data-h="7.2">Morning</button>
        <button data-h="13.8">Day</button>
        <button data-h="17.65">Sunset</button>
        <button data-h="0.5">Midnight</button>
        <button className="ah active" ref={refs.ah}>Auto Hide: On</button>
        <button className="rst" ref={refs.rst}>Reset</button>
        <label>Time <input ref={refs.hour} type="range" min="0" max="24" step="0.05" defaultValue="13.8" /></label>
        <label>Wind <input ref={refs.wind} type="range" min="2" max="18" step="0.5" defaultValue="6.5" /></label>
        <label>Clarity <input ref={refs.clarity} type="range" min="0.2" max="2.0" step="0.05" defaultValue="1.15" /></label>
        <label><input ref={refs.storm} type="checkbox" /> Storm</label>
        <label><input ref={refs.walk} type="checkbox" /> Auto walk</label>
        <label><input ref={refs.snd} type="checkbox" /> Audio</label>
        <select ref={refs.qual} defaultValue="auto">
          <option value="auto">Auto Res</option>
          <option value="low">Low</option>
          <option value="med">Med</option>
          <option value="high">High</option>
        </select>
        <span className="ev-info" ref={refs.info}></span>
      </div>
    </div>
  );
}
