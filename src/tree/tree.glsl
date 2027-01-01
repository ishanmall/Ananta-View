// @PASS:VS
#version 300 es
precision highp float;

layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec2 aUv;
layout(location=3) in vec4 aM0;
layout(location=4) in vec4 aM1;
layout(location=5) in vec4 aM2;
layout(location=6) in vec4 aM3;
layout(location=7) in vec3 aTint;

uniform mat4 uVP;
uniform float uTime, uWind, uFoliage;
uniform vec2 uWindDir;

out vec3 vW, vN, vTint;
out vec2 vUv;
out float vH;

void main() {
  mat4 inst = mat4(aM0, aM1, aM2, aM3);
  vec3 o = inst[3].xyz;
  vec3 pos = aPos;
  float sc = length(inst[0].xyz);

  // 3-tier GTA-style hierarchical wind: trunk sway -> branch gust -> leaf flutter
  float y = clamp(aPos.y / 16.0, 0.0, 1.0);
  float bend = y * y * (3.0 - y) * 0.5;
  float ph = o.x * 0.13 + o.z * 0.17;
  float gustWave = 0.5 + 0.5 * sin(uTime * 0.28 - o.x * 0.026 - o.z * 0.022);
  float gust = (sin(uTime * 1.15 + ph) + 0.35 * sin(uTime * 2.6 + ph * 2.1)) * (0.42 + 0.88 * gustWave * gustWave);

  vec3 wDir = vec3(uWindDir.x, 0.0, uWindDir.y);
  vec3 localDir = (wDir * mat3(inst)) / max(sc * sc, 1e-4);
  pos += localDir * uWind * gust * bend * 1.05;
  pos.y -= abs(gust) * uWind * bend * 0.16;

  if (uFoliage > 0.5) {
    float leafPh = uTime * 4.8 + aPos.x * 2.9 + aPos.z * 3.3 + ph;
    float flutter = sin(leafPh) * 0.055 + cos(leafPh * 1.73) * 0.025;
    pos.y += flutter * uWind * aUv.y;
    pos.xz += localDir.xz * (flutter * 0.45 * uWind * aUv.y);
  }

  vec4 wp = inst * vec4(pos, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(inst) * aNorm);
  vUv = aUv;
  vTint = aTint;
  vH = clamp((aPos.y + 0.5) / 15.0, 0.0, 1.0);
  gl_Position = uVP * wp;
}

// @PASS:DEPTH
#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;
uniform float uFoliage;
void main() {
  if (uFoliage > 0.5 && texture(uMap, vUv).a < 0.42) discard;
}

// @PASS:FS
#version 300 es
precision highp float;
precision highp sampler2DShadow;

in vec3 vW, vN, vTint;
in vec2 vUv;
in float vH;

uniform sampler2D uMap, uNormMap;
uniform sampler2DShadow uShadowMap;
uniform mat4 uLVP;
uniform vec3 uSun, uMoon, uCam, uSunCol, uMoonCol, uSkyAmb, uGndAmb, uFogCol;
uniform vec2 uWindDir, uDrift2;
uniform float uTime, uWind, uRain, uFlash, uFoliage, uRough, uHasNorm, uShadowMapSize, uHasShadow;

out vec4 o;

const float PI = 3.14159265359;

float hsh(vec2 p) { vec3 q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f *= f * (3.0 - 2.0 * f);
  return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + 1.0), f.x), f.y);
}

// Synced with sky.ts cloud shadow drift
float cldSh(vec2 xz, vec3 L) {
  if (L.y <= 0.02) return 1.0;
  vec2 p = (xz + L.xz * (180.0 / max(L.y, 0.18))) * 0.0028 - uDrift2;
  float c = n2(p) * 0.55 + n2(p * 2.0 + 3.1) * 0.30 + n2(p * 4.0 - 1.7) * 0.15;
  return mix(1.0, 0.32, smoothstep(0.47 - 0.24 * uRain, 0.82 - 0.16 * uRain, c) * (1.0 - uRain * 0.45));
}

// 9-tap PCF hardware shadow map
float treeSh(vec3 w, vec3 N, vec3 L) {
  if (uHasShadow < 0.5) return 1.0;
  vec3 s = (uLVP * vec4(w + N * 0.12, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(s, vec3(0.001))) || any(greaterThan(s, vec3(0.999)))) return 1.0;
  float t = 1.35 / max(uShadowMapSize, 512.0);
  float bias = max(0.0018 * (1.0 - max(dot(N, L), 0.0)), 0.0008);
  float r = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    r += texture(uShadowMap, vec3(s.xy + vec2(x, y) * t, s.z - bias));
  }
  return r / 9.0;
}

// Screen-space cotangent normal perturbation (zero tangent VBO overhead)
vec3 perturbNormal(vec3 N, vec3 pos, vec2 uv, vec3 mapN) {
  vec3 dp1 = dFdx(pos), dp2 = dFdy(pos);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invMax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-6);
  return normalize(mat3(T * invMax, B * invMax, N) * mapN);
}

float ggxD(float nh, float a) {
  float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-5);
}

void main() {
  vec4 tex = texture(uMap, vUv);
  float vFar = 0.0, al = tex.a;
  if (uFoliage > 0.5) {
    vec2 fw = fwidth(vUv) * 512.0;
    vFar = clamp((log2(max(max(fw.x, fw.y), 1.0)) - 0.8) / 2.4, 0.0, 1.0);
    al = mix(tex.a, smoothstep(0.08, 0.28, tex.a), vFar);
    if (al < 0.42) discard;
  }

  vec3 alb = pow(tex.rgb / max(tex.a, 0.001), vec3(2.2)) * vTint;
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  float dist = length(uCam - vW);

  bool bf = uFoliage > 0.5 && !gl_FrontFacing;
  if (bf) {
    N = -N;
    alb = mix(alb, alb * vec3(0.50, 0.62, 0.36), 0.48);
  }

  // Apply normal map on bark & close-up foliage
  if (uHasNorm > 0.5 && dist < 85.0) {
    vec3 mapN = texture(uNormMap, vUv).xyz * 2.0 - 1.0;
    mapN.xy *= mix(uFoliage > 0.5 ? 0.55 : 1.15, 0.0, smoothstep(35.0, 85.0, dist));
    N = perturbNormal(N, vW, vUv, normalize(mapN));
  }

  float sy = uSun.y;
  float eve = smoothstep(-0.07, 0.04, sy) * (1.0 - smoothstep(0.06, 0.34, sy));
  float night = 1.0 - smoothstep(-0.12, 0.04, sy);
  vec3 L = sy > -0.03 ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.14), uMoon.z));
  vec3 H = normalize(L + V);

  // Purkinje night desaturation + rain wet darkening
  float luma = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(alb, vec3(luma * 0.78, luma * 0.92, luma * 1.12), night * 0.45) * (1.0 - uRain * 0.22);

  // Canopy AO + dappled sunlight + PCF shadows
  float hAO = mix(0.46, 1.0, smoothstep(0.0, 0.68, vH));
  float canopyAO = mix(0.66, 1.0, clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * hAO * (bf ? 0.80 : 1.0);
  float dapple = mix(0.62, 1.14, n2(vW.xz * 0.34 + vW.y * 0.22)) * cldSh(vW.xz, L);
  float ts = treeSh(vW, N, L);
  float selfSh = smoothstep(-0.18, 0.55, dot(N, L)) * mix(0.44, 1.0, smoothstep(0.05, 0.72, vH)) * dapple * mix(0.22, 1.0, ts);

  vec3 lightCol = sy > -0.03 ? uSunCol * 3.15 : uMoonCol * 2.45;
  vec3 amb = mix(uGndAmb, uSkyAmb, clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * canopyAO;
  float diff = uFoliage > 0.5 ? clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0) : clamp(dot(N, L) * 0.72 + 0.28, 0.0, 1.0);
  vec3 c = alb * (amb + lightCol * diff * selfSh);

  // Backlit chlorophyll subsurface scattering (warm golden rim at sunset)
  if (uFoliage > 0.5) {
    float trans = pow(clamp(dot(V, -normalize(L + N * 0.55)), 0.0, 1.0), 3.0);
    vec3 sssTint = mix(vec3(0.84, 1.14, 0.34), vec3(1.32, 0.74, 0.22), eve);
    c += alb * sssTint * lightCol * trans * dapple * (0.62 + 0.68 * vH) * 1.85 * mix(0.35, 1.0, ts);
  }

  // PBR GGX specular + rain wet sheen
  float rough = clamp(mix(uRough, 0.16, uRain), 0.14, 0.96);
  float nh = max(dot(N, H), 0.0), vh = max(dot(V, H), 0.0);
  float F = mix(0.03, 0.06, uRain) + (1.0 - mix(0.03, 0.06, uRain)) * pow(1.0 - vh, 5.0);
  float spec = min(ggxD(nh, rough) * F, 1.8) * mix(uFoliage > 0.5 ? (bf ? 0.03 : mix(0.16, 0.02, vFar)) : 0.06, 0.45, uRain);
  c += lightCol * spec * selfSh + alb * vec3(0.55, 0.68, 1.0) * uFlash * (0.3 + 0.7 * vH);

  // Subtle far-only aerial haze
  float haze = (1.0 - exp(-max(dist - 35.0, 0.0) / 300.0)) * 0.45;
  o = vec4(mix(c, uFogCol, haze), uFoliage > 0.5 ? smoothstep(0.25, 0.6, al) : 1.0);
}
