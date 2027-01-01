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
  float hC = fbm(uv * 16.0);
  float hX = fbm((uv + vec2(0.012, 0.0)) * 16.0) - hC;
  float hY = fbm((uv + vec2(0.0, 0.012)) * 16.0) - hC;
  float bumpAmt = matId == 0 ? 0.14 : (matId == 1 || matId == 2 ? 0.22 : (matId == 4 ? 0.18 : (matId == 5 ? 0.25 : 0.04)));
  vec3 T = an.y > 0.6 ? vec3(1.0, 0.0, 0.0) : (an.x > 0.6 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
  vec3 B = normalize(cross(N, T));
  T = normalize(cross(B, N));
  N = normalize(N - (T * hX + B * hY) * bumpAmt);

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
    float horizon = 0.38;
    vec2 sunPos = vec2(0.5 + sin(uTime * 0.18) * 0.04, 0.56 + cos(uTime * 0.15) * 0.02);
    vec2 dSun = (tuv - sunPos) * vec2(asp, 1.0);
    float rSun = length(dSun);

    // Rich sunset sky gradient
    float skyT = clamp((tuv.y - horizon) / (1.0 - horizon), 0.0, 1.0);
    vec3 skyCol = mix(vec3(1.15, 0.42, 0.14), vec3(0.08, 0.14, 0.38), pow(skyT, 0.65));
    skyCol += vec3(1.2, 0.55, 0.18) * exp(-rSun * 2.6) * 0.75;

    // Animated sunbeams
    float ang = atan(dSun.y, dSun.x);
    float rays = pow(0.5 + 0.5 * sin(ang * 12.0 + uTime * 0.45), 3.0) * exp(-rSun * 2.2) * 0.28;
    skyCol += vec3(1.3, 0.78, 0.35) * rays;

    // Glowing sun disc + soft corona
    float disc = smoothstep(0.145, 0.125, rSun);
    float corona = exp(-rSun * 7.5) * 1.1;
    skyCol += vec3(2.2, 1.65, 0.85) * disc + vec3(1.4, 0.65, 0.22) * corona;

    // Drifting sunlit clouds
    vec2 cUv = vec2(tuv.x * 3.8 + uTime * 0.045, tuv.y * 6.5);
    float cl = smoothstep(0.46, 0.78, fbm(cUv)) * smoothstep(horizon + 0.04, horizon + 0.22, tuv.y);
    vec3 clCol = mix(vec3(0.28, 0.18, 0.28), vec3(1.35, 0.72, 0.34), exp(-rSun * 2.1));
    skyCol = mix(skyCol, clCol, cl * 0.65);

    // Distant mountain ridge along horizon
    float mtn = horizon + 0.08 * fbm(vec2(tuv.x * 4.5 + 1.2, 0.5)) + 0.03 * sin(tuv.x * 11.0);
    float isMtn = step(tuv.y, mtn) * step(horizon, tuv.y);
    skyCol = mix(skyCol, vec3(0.06, 0.05, 0.11), isMtn);

    // Animated shimmering ocean + sun reflection path below horizon
    float waterDepth = clamp((horizon - tuv.y) / horizon, 0.0, 1.0);
    float rip = sin(tuv.x * 36.0 + uTime * 2.6 + fbm(tuv * 16.0) * 5.0) * 0.015;
    float glintW = mix(0.04, 0.22, waterDepth);
    float glint = exp(-abs(tuv.x - sunPos.x + rip) / glintW) * (0.65 + 0.35 * sin(tuv.y * 95.0 - uTime * 5.0));
    vec3 seaCol = mix(vec3(0.32, 0.16, 0.18), vec3(0.03, 0.07, 0.16), pow(waterDepth, 0.7));
    seaCol += vec3(1.85, 0.92, 0.32) * glint * (1.1 - waterDepth * 0.45);

    vec3 tvCol = tuv.y >= horizon ? skyCol : seaCol;
    float vig = 1.0 - 0.28 * dot(tuv - 0.5, tuv - 0.5);
    emissive = tvCol * vig * 1.15;
    alb = vec3(0.02);
  } else if (matId == 8 && uEmissive.r > 0.5) {
    vec2 fuv = vec2((vL.z + 0.36) / 0.72, (vL.y + 0.17) / 0.34);
    float tongue = sin(fuv.x * 18.0 + uTime * 6.0) * 0.16 + 0.68 - fuv.y;
    float core = smoothstep(0.0, 0.55, tongue);
    emissive = mix(vec3(1.8, 0.25, 0.02), vec3(3.2, 1.9, 0.35), core * (1.0 - fuv.y * 0.5));
    alb = vec3(0.02);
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
