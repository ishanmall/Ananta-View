// @PASS:VS
#version 300 es
precision highp float;

layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec4 aCol;

uniform mat4 uVP;
uniform mat4 uModel;

out vec3 vW;
out vec3 vL;
out vec3 vN;
out vec4 vCol;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vW = wp.xyz;
  vL = aPos;
  vN = normalize(mat3(uModel) * aNorm);
  vCol = aCol;
  gl_Position = uVP * wp;
}

// @PASS:DEPTH
#version 300 es
precision highp float;
void main() {}

// @PASS:FS
#version 300 es
precision highp float;
precision highp sampler2DShadow;

in vec3 vW;
in vec3 vL;
in vec3 vN;
in vec4 vCol;

uniform sampler2DShadow uShadowMap;
uniform mat4 uLVP;
uniform vec3 uSun, uMoon, uCam, uSunCol, uMoonCol, uSkyAmb, uGndAmb;
uniform vec3 uEmissive, uInteriorPos, uInteriorCol;
uniform float uAlpha, uRain, uFlash, uShadowMapSize, uHasShadow, uInteriorInt, uTime;

out vec4 fragColor;

float h21(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  return n2(p) * 0.55 + n2(p * 2.07 + 3.1) * 0.30 + n2(p * 4.13 - 1.7) * 0.15;
}

float sampleShadow(vec3 w, vec3 N, vec3 L) {
  if (uHasShadow < 0.5) return 1.0;
  vec3 s = (uLVP * vec4(w + N * 0.05, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(s, vec3(0.001))) || any(greaterThan(s, vec3(0.999)))) return 1.0;
  float texel = 1.15 / max(uShadowMapSize, 512.0);
  float bias = max(0.0014 * (1.0 - max(dot(N, L), 0.0)), 0.0005);
  float r = 0.0;
  for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
      r += texture(uShadowMap, vec3(s.xy + vec2(x, y) * texel, s.z - bias));
  return r / 9.0;
}

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vW);

  int matId = int(floor(vCol.a + 0.001));
  float rough = clamp(fract(vCol.a), 0.06, 0.96);
  vec3 alb = pow(max(vCol.rgb, vec3(0.001)), vec3(2.2));
  float metal = 0.0;

  // ananta-ultra-house: Triplanar local UV + micro-surface bump perturbation
  vec3 an = abs(N);
  vec2 uv = an.y > 0.6 ? vL.xz : (an.x > 0.6 ? vL.zy : vL.xy);
  if (matId <= 5 && dot(uCam - vW, uCam - vW) < 1225.0) {
    float hC = fbm(uv * 16.0);
    float hX = fbm((uv + vec2(0.012, 0.0)) * 16.0) - hC;
    float hY = fbm((uv + vec2(0.0, 0.012)) * 16.0) - hC;
    float bumpAmt = matId == 0 ? 0.14 : (matId == 1 || matId == 2 ? 0.22 : (matId == 4 ? 0.18 : 0.25));
    vec3 T = an.y > 0.6 ? vec3(1.0, 0.0, 0.0) : (an.x > 0.6 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
    vec3 B = normalize(cross(N, T));
    T = normalize(cross(B, N));
    N = normalize(N - (T * hX + B * hY) * bumpAmt);
  }

  if (matId == 0) {
    // Architectural stucco micro-grain
    float g = fbm(uv * 14.0);
    alb *= 0.95 + 0.09 * g;
  } else if (matId == 1) {
    // Oak wood planks
    vec2 pUv = vec2(uv.x * 5.2, uv.y * 0.72);
    float row = floor(pUv.x);
    pUv.y += h21(vec2(row, 1.3)) * 3.7;
    vec2 cell = fract(pUv);
    float seam = smoothstep(0.0, 0.035, cell.x) * smoothstep(0.0, 0.035, 1.0 - cell.x)
               * smoothstep(0.0, 0.012, cell.y) * smoothstep(0.0, 0.012, 1.0 - cell.y);
    float grain = sin(uv.x * 42.0 + fbm(vec2(uv.x * 6.0, uv.y * 1.4)) * 7.5) * 0.5 + 0.5;
    float plankVar = 0.86 + 0.24 * h21(vec2(row, floor(pUv.y)));
    alb *= plankVar * (0.86 + 0.22 * grain) * mix(0.52, 1.0, seam);
    rough = mix(0.75, rough * (0.85 + 0.3 * grain), seam);
  } else if (matId == 2) {
    // Rich dark walnut wood
    float grain = sin(uv.y * 36.0 + fbm(uv * vec2(2.5, 9.0)) * 6.0) * 0.5 + 0.5;
    alb *= 0.75 + 0.38 * grain;
    rough = clamp(rough * (0.85 + 0.25 * grain), 0.18, 0.75);
  } else if (matId == 3) {
    // Veined white marble
    float v1 = sin((uv.x * 2.2 + uv.y * 1.6) + fbm(uv * 2.4) * 5.5);
    float vein = pow(1.0 - abs(v1), 10.0);
    alb = mix(alb, alb * 0.62, vein * 0.55);
    rough = mix(rough, rough + 0.14, vein);
  } else if (matId == 4) {
    // Architectural concrete panels
    vec2 g = fract(uv * 0.85);
    float seam = smoothstep(0.0, 0.018, g.x) * smoothstep(0.0, 0.018, g.y);
    float mottle = fbm(uv * 2.6);
    alb *= (0.88 + 0.20 * mottle) * mix(0.72, 1.0, seam);
  } else if (matId == 5) {
    // Woven fabric / rug / sofa
    float weave = (sin(uv.x * 95.0) * sin(uv.y * 95.0)) * 0.5 + 0.5;
    alb *= 0.90 + 0.14 * weave;
  } else if (matId == 6) {
    // Brushed metal / black aluminum / brass
    metal = 0.82;
    alb *= 0.92 + 0.12 * n2(uv * 30.0);
  }

  // Animated Smart TV & Fireplace shaders
  vec3 emissive = uEmissive;
  if (matId == 7 && uEmissive.b > 0.2) {
    vec2 tuv = clamp(vec2((vL.z + 0.95) / 1.9, (vL.y + 0.525) / 1.05), 0.0, 1.0);
    float asp = 1.9 / 1.05;
    float horizon = 0.42;

    // Continuous Day -> Sunset -> Night -> Dawn cycle
    float cyc = uTime * 0.14;
    float sunH = sin(cyc);
    float dayF = smoothstep(-0.18, 0.28, sunH);
    float sunsetF = exp(-pow(sunH * 3.8, 2.0));
    float nightF = 1.0 - dayF;

    vec2 sunPos = vec2(0.5 + cos(cyc) * 0.36, horizon + sunH * 0.42);
    vec2 moonPos = vec2(0.5 - cos(cyc) * 0.36, horizon - sunH * 0.42);

    float skyT = clamp((tuv.y - horizon) / (1.0 - horizon), 0.0, 1.0);
    vec3 daySky = mix(vec3(0.55, 0.80, 1.05), vec3(0.14, 0.42, 0.88), pow(skyT, 0.7));
    vec3 setSky = mix(vec3(1.25, 0.42, 0.12), vec3(0.16, 0.16, 0.44), pow(skyT, 0.65));
    vec3 niteSky = mix(vec3(0.03, 0.06, 0.15), vec3(0.01, 0.02, 0.06), pow(skyT, 0.8));
    vec3 skyCol = mix(niteSky, daySky, dayF);
    skyCol = mix(skyCol, setSky, sunsetF * 0.88);

    // Sun disc, corona & rays
    vec2 dSun = (tuv - sunPos) * vec2(asp, 1.0);
    float rSun = length(dSun);
    float sunVis = smoothstep(-0.08, 0.08, sunPos.y - horizon);
    skyCol += (vec3(2.4, 1.85, 1.0) * smoothstep(0.085, 0.068, rSun)
             + vec3(1.4, 0.72, 0.25) * exp(-rSun * 6.5) * 0.95) * sunVis;

    // Moon disc, glow & twinkling stars at night
    vec2 dMoon = (tuv - moonPos) * vec2(asp, 1.0);
    float rMoon = length(dMoon);
    float moonVis = smoothstep(-0.08, 0.08, moonPos.y - horizon);
    float craters = 0.82 + 0.18 * fbm(dMoon * 42.0);
    skyCol += (vec3(1.35, 1.48, 1.75) * craters * smoothstep(0.068, 0.056, rMoon)
             + vec3(0.35, 0.52, 0.85) * exp(-rMoon * 8.0) * 0.55) * moonVis;

    if (nightF > 0.05 && tuv.y > horizon + 0.02) {
      vec2 sg = floor(tuv * vec2(110.0, 62.0));
      float st = step(0.986, h21(sg));
      float tw = 0.55 + 0.45 * sin(uTime * 3.5 + h21(sg + 7.1) * 40.0);
      skyCol += vec3(0.9, 0.95, 1.2) * st * tw * nightF * smoothstep(horizon, horizon + 0.25, tuv.y);
    }

    // Drifting clouds
    vec2 cUv = vec2(tuv.x * 3.5 + uTime * 0.05, tuv.y * 6.0);
    float cl = smoothstep(0.48, 0.78, fbm(cUv)) * smoothstep(horizon + 0.04, horizon + 0.22, tuv.y);
    vec3 clCol = mix(vec3(0.08, 0.11, 0.20), vec3(1.1, 1.08, 1.05), dayF);
    clCol = mix(clCol, vec3(1.35, 0.68, 0.30), sunsetF * 0.85);
    skyCol = mix(skyCol, clCol, cl * 0.62);

    // Distant mountain valley
    float valley = 0.04 + 0.11 * abs(tuv.x - 0.5);
    float mtn = horizon + valley + 0.07 * fbm(vec2(tuv.x * 5.0 + 1.4, 0.6));
    float isMtn = step(tuv.y, mtn) * step(horizon, tuv.y);
    vec3 mtnCol = mix(vec3(0.02, 0.04, 0.09), vec3(0.14, 0.24, 0.18), dayF);
    skyCol = mix(skyCol, mtnCol, isMtn);

    // Flowing winding river below horizon
    float depth = clamp((horizon - tuv.y) / horizon, 0.0, 1.0);
    float persp = mix(0.05, 0.42, pow(depth, 1.25));
    float riverCenter = 0.5 + sin(depth * 7.5 + 0.6) * 0.11 * (1.0 - depth * 0.35);
    float distRiver = abs(tuv.x - riverCenter);
    float inRiver = smoothstep(persp + 0.025, persp - 0.015, distRiver);

    // Downstream flowing water UVs
    float flowY = 1.6 / (depth + 0.12) - uTime * 2.4;
    float flowX = (tuv.x - riverCenter) / max(persp, 0.04);
    float rip1 = fbm(vec2(flowX * 4.5, flowY * 1.4));
    float rip2 = sin(flowY * 6.0 + rip1 * 6.0) * 0.5 + 0.5;
    float foam = smoothstep(0.68, 0.92, rip1 * 0.65 + rip2 * 0.35) * (0.35 + 0.65 * (1.0 - abs(flowX)));

    vec3 bankCol = mix(vec3(0.03, 0.06, 0.05), vec3(0.16, 0.34, 0.15), dayF);
    bankCol = mix(bankCol, vec3(0.24, 0.18, 0.12), sunsetF * 0.55);
    bankCol *= 0.8 + 0.4 * fbm(vec2(tuv.x * 18.0, depth * 12.0));

    vec3 riverCol = mix(vec3(0.02, 0.07, 0.16), vec3(0.08, 0.38, 0.56), dayF);
    riverCol = mix(riverCol, vec3(0.45, 0.22, 0.18), sunsetF * 0.65);
    riverCol += mix(vec3(0.18, 0.28, 0.45), vec3(0.75, 0.88, 0.95), dayF) * foam * 0.45;

    // Sun & Moon shimmer along the moving river
    float bodyX = sunVis > 0.1 ? sunPos.x : moonPos.x;
    vec3 glintCol = sunVis > 0.1 ? mix(vec3(1.9, 1.3, 0.6), vec3(2.0, 0.85, 0.3), sunsetF) : vec3(0.75, 0.92, 1.35);
    float glint = exp(-abs(tuv.x - bodyX + (rip1 - 0.5) * 0.08) / (0.04 + depth * 0.16)) * (0.55 + 0.45 * rip2);
    riverCol += glintCol * glint * max(sunVis, moonVis) * 0.85;

    vec3 groundCol = mix(bankCol, riverCol, inRiver);
    vec3 tvCol = tuv.y >= horizon ? skyCol : groundCol;
    float vig = 1.0 - 0.25 * dot(tuv - 0.5, tuv - 0.5);
    emissive = tvCol * vig * 1.15;
    alb = vec3(0.02);
  } else if (matId == 9) {
    // Always-on warm glowing bulb (Day, Sunset & Night)
    emissive = vec3(2.85, 2.35, 1.55);
    alb = vec3(1.0);
  } else if (matId == 8 && uEmissive.r > 0.5) {
    // Volumetric-style 3D turbulent fire shader
    float h = clamp((vL.y + 0.16) / 0.36, 0.0, 1.0);
    float n1 = fbm(vec2(vL.z * 7.5 + vL.x * 6.0, vL.y * 8.0 - uTime * 7.5));
    float n2 = fbm(vec2(vL.z * 14.0 - uTime * 2.2, vL.y * 15.0 - uTime * 11.0));
    float turb = n1 * 0.65 + n2 * 0.35;
    float flameMask = (1.0 - h * 0.88) + (turb - 0.45) * 0.72;
    if (h > 0.18 && flameMask < 0.26) discard;
    float heat = clamp(flameMask * 1.25, 0.0, 1.0);
    vec3 fireCol = mix(vec3(1.6, 0.14, 0.01), vec3(2.8, 0.72, 0.06), smoothstep(0.15, 0.55, heat));
    fireCol = mix(fireCol, vec3(3.8, 2.6, 0.85), smoothstep(0.55, 0.95, heat));
    float flicker = 0.86 + 0.14 * sin(uTime * 17.0 + vL.z * 9.0);
    emissive = fireCol * flicker;
    alb = vec3(0.01);
  }

  bool sunUp = uSun.y > -0.03;
  vec3 L = sunUp ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.14), uMoon.z));
  vec3 lightCol = sunUp ? uSunCol * 3.1 : uMoonCol * 2.1;
  vec3 H = normalize(L + V);

  // Subtle floor/ceiling contact AO for architectural depth
  float archFloorAO = smoothstep(0.0, 0.32, fract(max(vL.y, 0.0) / 3.4) * 3.4);
  alb *= mix(0.86, 1.0, archFloorAO) * mix(1.0, 0.84, uRain);
  rough = clamp(mix(rough, 0.14, uRain * 0.65), 0.06, 0.96);
  float sh = sampleShadow(vW, N, L);

  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndh = max(dot(N, H), 0.0);

  // Subtle floor/ceiling contact AO
  float floorAO = 0.84 + 0.16 * smoothstep(0.0, 0.45, mod(max(vL.y, 0.0), 3.4));
  vec3 amb = mix(uGndAmb, uSkyAmb, clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * 0.78 * floorAO;

  vec3 F0 = mix(vec3(0.04), alb, metal);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - ndv, 5.0);
  float specPow = mix(140.0, 10.0, rough);
  float spec = pow(ndh, specPow) * mix(1.5, 0.14, rough);

  vec3 diffAlb = alb * (1.0 - metal);
  vec3 envRefl = mix(uGndAmb, uSkyAmb * 1.35, clamp(reflect(-V, N).y * 0.5 + 0.5, 0.0, 1.0));
  vec3 col = diffAlb * (amb + lightCol * ndl * sh) + (lightCol * spec * sh + envRefl * (1.0 - rough) * 0.45) * F;

  if (uInteriorInt > 0.01) {
    vec3 toL = uInteriorPos - vW;
    float d = length(toL);
    float att = uInteriorInt / (1.0 + 0.065 * d * d);
    float inNdl = max(dot(N, toL / max(d, 1e-4)), 0.0) * 0.75 + 0.25;
    col += diffAlb * uInteriorCol * inNdl * att;
  }

  col += emissive + diffAlb * vec3(0.55, 0.68, 1.0) * uFlash * 0.4;

  if (uAlpha < 0.95) {
    float gFres = 0.14 + 0.86 * pow(1.0 - ndv, 4.0);
    col = mix(col, uSkyAmb * 1.45 + lightCol * spec, gFres * 0.72);
  }

  fragColor = vec4(clamp(col, vec3(0.0), vec3(20000.0)), uAlpha);
}

// @PASS:POOL_VS
#version 300 es
precision highp float;

layout(location=0) in vec3 aPos;
uniform mat4 uVP;
uniform mat4 uModel;
uniform float uTime, uSplashAge;

out vec3 vW;
out vec2 vUv;

void main() {
  vec3 p = aPos;
  vec2 uv = p.xz * 0.5 + 0.5;
  float w = sin(p.x * 3.8 + uTime * 2.1) * 0.014
          + sin(p.z * 3.2 - uTime * 1.7) * 0.012
          + sin((p.x + p.z) * 5.2 + uTime * 2.8) * 0.008;
  float r = length(p.xz);
  if (uSplashAge > 0.0 && uSplashAge < 4.5) {
    float x = r - uSplashAge * 0.95;
    w += sin(x * 11.0) * exp(-x * x * 3.5 - uSplashAge * 0.65) * 0.065;
  }
  p.y += w;
  vec4 wp = uModel * vec4(p, 1.0);
  vW = wp.xyz;
  vUv = uv;
  gl_Position = uVP * wp;
}

// @PASS:POOL_FS
#version 300 es
precision highp float;

in vec3 vW;
in vec2 vUv;

uniform vec3 uSun, uMoon, uCam, uSunCol, uMoonCol, uSkyAmb;
uniform float uTime, uRain, uSplashAge, uPoolLights;

out vec4 fragColor;

float h21(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.0), f.x), f.y);
}
float caustic(vec2 p, float t) {
  float c1 = n2(p * 4.5 + vec2(t * 0.6, -t * 0.4));
  float c2 = n2(p * 6.2 + vec2(-t * 0.5, t * 0.7));
  return pow(1.0 - abs(c1 - c2), 6.0);
}

void main() {
  vec2 p = vW.xz;
  float e = 0.06;
  float hx = (n2(p * 1.4 + vec2(uTime * 0.55, 0.0)) - n2((p + vec2(e, 0.0)) * 1.4 + vec2(uTime * 0.55, 0.0))) * 0.22;
  float hz = (n2(p * 1.4 + vec2(0.0, uTime * 0.48)) - n2((p + vec2(0.0, e)) * 1.4 + vec2(0.0, uTime * 0.48))) * 0.22;
  vec2 cUv = vUv - 0.5;
  float r = length(cUv * vec2(3.6, 5.9));
  if (uSplashAge > 0.0 && uSplashAge < 4.5) {
    float x = r - uSplashAge * 0.95;
    float rip = cos(x * 11.0) * exp(-x * x * 3.5 - uSplashAge * 0.65) * 0.28;
    vec2 rd = r > 1e-4 ? (cUv / r) : vec2(0.0);
    hx -= rd.x * rip;
    hz -= rd.y * rip;
  }

  vec3 N = normalize(vec3(hx, 1.0, hz));
  vec3 V = normalize(uCam - vW);
  bool sunUp = uSun.y > -0.03;
  vec3 L = sunUp ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.16), uMoon.z));
  vec3 LC = sunUp ? uSunCol * 3.2 : uMoonCol * 2.4;
  vec3 H = normalize(L + V);

  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  float cVal = caustic(p, uTime) * (sunUp ? 1.0 : 0.35);

  vec3 tileCol = vec3(0.04, 0.44, 0.60) + vec3(0.08, 0.32, 0.40) * cVal;
  if (uPoolLights > 0.5) {
    tileCol += vec3(0.06, 0.68, 0.85) * (0.45 + 0.55 * sin(uTime * 1.6 + r * 0.8) * 0.15);
  }
  vec3 skyRefl = mix(uSkyAmb * 1.25, uSkyAmb * 1.85, max(reflect(-V, N).y, 0.0));
  float spec = pow(max(dot(N, H), 0.0), 160.0) * 3.5;

  vec3 col = mix(tileCol * (0.45 + 0.75 * max(L.y, 0.15)), skyRefl, fres * 0.82) + LC * spec;
  float edge = smoothstep(0.49, 0.44, max(abs(cUv.x), abs(cUv.y)));
  float foam = (1.0 - edge) * 0.35;
  col = mix(col, vec3(0.88, 0.95, 0.99), foam);

  fragColor = vec4(clamp(col, vec3(0.0), vec3(20000.0)), 0.82);
}
