// @PASS:COMMON
#version 300 es
precision highp float;
precision highp sampler2DShadow;

uniform mat4 uVP, uLVP, uTreeLVP;
uniform vec3 uSun, uMoon, uCam, uCamFwd, uSunCol, uMoonCol, uSkyAmb, uGndAmb, uFogCol;
uniform vec2 uWindDir, uRingCenter, uDrift2;
uniform float uTime, uWind, uRain, uFlash, uLandSize, uTileSize, uFadeIn, uFadeOut, uWidthMul, uShadowOn, uSmSize, uHasTreeSh, uFogDist;
uniform vec4 uStep[16];
uniform sampler2DShadow uSh, uTreeSh;
uniform sampler2D uLandTex, uMetaTex;

float hsh(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + 1.0), f.x), f.y);
}
float shadowPCF(vec3 w, vec3 N, vec3 L) {
  if (uShadowOn < 0.5) return 1.0;
  vec3 s = (uLVP * vec4(w + N * 0.03, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(s, vec3(0.001))) || any(greaterThan(s, vec3(0.999)))) return 1.0;
  float bias = max(0.0018 * (1.0 - max(dot(N, L), 0.0)), 0.0007);
  float texel = 1.0 / max(uSmSize, 256.0), r = 0.0;
  for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
      r += texture(uSh, vec3(s.xy + vec2(x, y) * texel, s.z - bias));
  return r / 9.0;
}
float cloudShadow(vec2 xz, vec3 L) {
  if (L.y <= 0.02) return 1.0;
  vec2 p = (xz + L.xz * (180.0 / max(L.y, 0.18))) * 0.0028 - uDrift2;
  float c = noise(p) * 0.55 + noise(p * 2.0 + 3.1) * 0.30 + noise(p * 4.0 - 1.7) * 0.15;
  return mix(1.0, 0.32, smoothstep(0.47 - 0.24 * uRain, 0.82 - 0.16 * uRain, c) * (1.0 - uRain * 0.45));
}
float patches(vec2 p) {
  return smoothstep(0.22, 0.78, noise(p * 0.13 - uWindDir * uTime * 0.06) * 0.62 + noise(p * 0.44 + 3.7) * 0.38);
}

// @PASS:VS
layout(location = 0) in vec4 aI;
out vec3 vW, vN, vT3, vTerrN;
out float vT, vR, vP, vSide, vRockAO;

void main() {
  vec2 p = aI.xy + floor((uRingCenter - aI.xy) / uTileSize + 0.5) * uTileSize;
  vec2 toB = p - uCam.xz;
  float dist = length(toB);

  float band = 1.0;
  if (uFadeIn >= 0.0) {
    if (dist > uFadeOut || (uFadeIn > 0.0 && dist < uFadeIn * 0.65)) { gl_Position = vec4(2.0); return; }
    vec2 fwdXZ = uCamFwd.xz;
    float fwdLen = length(fwdXZ);
    if (dist > 3.2 && fwdLen > 0.25 && dot(toB, fwdXZ / fwdLen) < -dist * 0.38) { gl_Position = vec4(2.0); return; }
    band = (uFadeIn > 0.0 ? smoothstep(uFadeIn * 0.65, uFadeIn, dist) : 1.0)
         * (1.0 - smoothstep(uFadeOut * 0.84, uFadeOut, dist));
  }

  vec2 uv = p / uLandSize + 0.5;
  if (uv.x < 0.001 || uv.x > 0.999 || uv.y < 0.001 || uv.y > 0.999) { gl_Position = vec4(2.0); return; }

  vec4 landInfo = texture(uLandTex, uv);
  float h = landInfo.r, slope = length(landInfo.gb), beachTop = landInfo.a;
  vec4 meta = texture(uMetaTex, uv);

  float aboveBeach = smoothstep(beachTop + 0.10, beachTop + 1.15, h);
  float flatEnough = 1.0 - smoothstep(1.30, 2.20, slope);
  float clearMask = 1.0 - smoothstep(0.15, 0.55, meta.g);
  float grow = aboveBeach * flatEnough * band * clearMask;
  if (grow < 0.02) { gl_Position = vec4(2.0); return; }

  // 7-segment blade (15 vertices in TRIANGLE_STRIP)
  int id = gl_VertexID;
  float t = float(id / 2) / 7.0;
  float side = float(id % 2) * 2.0 - 1.0;
  float r = aI.z, r2 = aI.w;

  float clump = noise(p * 1.25);
  float big = noise(p * 0.28 + 7.0);
  bool seed = r2 > 0.968;
  float L = (seed ? 1.24 : 1.0) * (0.62 + 0.72 * r) * (0.72 + 0.56 * clump) * (0.85 + 0.30 * big) * grow;

  float a = r2 * 6.2831853;
  vec2 flow = vec2(cos(noise(p * 0.24) * 5.0), sin(noise(p * 0.24) * 5.0));
  vec2 lean = normalize(vec2(cos(a), sin(a)) + flow * 0.85);
  vec2 W = uWindDir;

  float gust = noise(p * 0.14 - W * uTime * 1.5) * 0.72 + noise(p * 0.55 - W * uTime * 2.8) * 0.28;
  float prof = clamp(log(max((L - 0.33) / 0.065, 1.35)) / 1.6, 0.4, 1.4);
  float U = uWind * gust * 1.65 * prof;
  float Ca = U * U * pow(max(L, 0.08) / 0.46, 3.0);
  float drag = 0.82 * Ca / (1.0 + 0.6 * Ca) + 0.16 * U;
  float flutter = sin(uTime * (3.8 + 1.2 / max(L, 0.15)) + r * 42.0 + dot(p, W) * 2.1) * 0.075 * uWind * gust;
  vec2 bend = lean * (0.42 + 0.68 * r) + W * (drag * 0.72 + flutter);

  float crush = 0.0;
  for (int i = 0; i < 16; i++) {
    float age = uTime - uStep[i].z;
    if (uStep[i].w <= 0.0 || age < 0.0 || age > 14.0) continue;
    vec2 q = p - uStep[i].xy;
    float fall = 1.0 - smoothstep(0.18, 0.95, length(q));
    float A = fall * uStep[i].w * exp(-0.25 * age) * (1.0 + 0.28 * exp(-2.2 * age) * sin(12.0 * age));
    bend = mix(bend, normalize(q + 1e-4) * 0.98, clamp(A, 0.0, 1.0));
    crush = max(crush, A);
  }

  float k = min(length(bend), 0.98);
  vec2 dir = bend / max(length(bend), 1e-4);
  vec3 P0 = vec3(p.x, h - 0.04, p.y);
  vec3 P2 = P0 + vec3(dir.x * k * 1.12, sqrt(max(1.0 - k * k * 0.92, 0.03)) * 0.86 * (1.0 - 0.78 * clamp(crush, 0.0, 1.0)), dir.y * k * 1.12) * L;
  vec3 P1 = P0 + vec3(dir.x * k * 0.24, 0.80 * (1.0 - 0.82 * clamp(crush, 0.0, 1.0)), dir.y * k * 0.24) * L;

  vec3 B = mix(mix(P0, P1, t), mix(P1, P2, t), t);
  vec3 T = normalize(mix(P1 - P0, P2 - P1, t));
  float d = (t * t * t * t - 4.0 * t * t * t + 6.0 * t * t) / 3.0;
  B.xz += W * d * flutter * L * 0.52;

  vec2 view = normalize(toB + 1e-4);
  vec2 s2 = normalize(mix(vec2(-dir.y, dir.x), vec2(-view.y, view.x), 0.52));
  vec3 S = vec3(s2.x, 0.0, s2.y);

  float width = (0.0048 + 0.0030 * r2) * uWidthMul * max(1.0, pow(dist / 5.8, 0.88));
  if (seed) width *= t > 0.72 ? 2.1 : 0.36;
  B += S * side * width * (1.0 - t * t);

  vec3 N = normalize(cross(S, T));
  if (dot(N, uCam - B) < 0.0) N = -N;
  vN = normalize(N + S * side * 0.42);
  vTerrN = normalize(vec3(-landInfo.g, 1.0, -landInfo.b));
  vT3 = T;
  vW = B;
  vT = t;
  vR = seed ? 2.0 : r;
  vP = patches(p);
  vSide = side;
  vRockAO = 1.0 - meta.r * 0.55;
  gl_Position = uVP * vec4(B, 1.0);
}

// @PASS:FS
in vec3 vW, vN, vT3, vTerrN;
in float vT, vR, vP, vSide, vRockAO;
out vec4 o;

void main() {
  vec3 N = normalize(vN), TN = normalize(vTerrN), V = normalize(uCam - vW), T = normalize(vT3);
  float dist = length(uCam - vW);

  float sunY = uSun.y;
  float eveF = smoothstep(-0.07, 0.04, sunY) * (1.0 - smoothstep(0.06, 0.34, sunY));
  float nightF = 1.0 - smoothstep(-0.12, 0.04, sunY);
  bool useSun = sunY > -0.03;
  vec3 L = useSun ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.15), uMoon.z));
  vec3 H = normalize(L + V);

  float bladeSh = shadowPCF(vW, TN, L);
  float slopeSh = smoothstep(-0.08, 0.28, dot(TN, L));
  float cldSh = cloudShadow(vW.xz, L);
  float directMask = bladeSh * slopeSh * cldSh;
  if (uHasTreeSh > 0.5) {
    vec3 ts = (uTreeLVP * vec4(vW, 1.0)).xyz * 0.5 + 0.5;
    if (all(greaterThan(ts, vec3(0.0))) && all(lessThan(ts, vec3(1.0))))
      directMask *= mix(0.18, 1.0, texture(uTreeSh, vec3(ts.xy, ts.z - 0.0015)));
  }

  // Pure lush green palette (no presets)
  const vec3 BASE_COL = vec3(0.0015, 0.008, 0.001);
  const vec3 MID_COL  = vec3(0.009, 0.042, 0.005);
  const vec3 TIP_COL  = vec3(0.048, 0.142, 0.014);

  vec3 alb = mix(BASE_COL, mix(MID_COL, TIP_COL, clamp(vR * 0.72 + vP * 0.35, 0.0, 1.0)), smoothstep(0.0, 0.88, vT));
  alb = mix(alb, vec3(0.018, 0.062, 0.007), (1.0 - vP) * 0.22 * vT);
  if (vR > 1.5) alb = mix(alb, vec3(0.08, 0.15, 0.022), smoothstep(0.60, 0.92, vT));
  alb *= 0.93 + 0.12 * (1.0 - abs(vSide));
  alb *= 1.0 - uRain * 0.18;

  float luma = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(alb, vec3(luma * 0.80, luma * 0.98, luma * 1.05), nightF * 0.42);

  float baseAo = mix(0.10, 1.0, smoothstep(0.0, 0.84, vT));
  float ao = mix(baseAo, max(baseAo, 0.36), smoothstep(10.0, 34.0, dist)) * vRockAO;

  vec3 lightCol = useSun ? uSunCol * 3.1 : uMoonCol * 2.4;
  vec3 hemiAmb = mix(uGndAmb, uSkyAmb, clamp(TN.y * 0.5 + 0.5, 0.0, 1.0) * (0.42 + 0.58 * vT));

  float NdotL = clamp(dot(N, L) * 0.78 + 0.22, 0.0, 1.0);
  float rim = pow(1.0 - abs(dot(N, V)), 2.5) * smoothstep(0.25, 0.95, vT);
  float backLobe1 = pow(max(dot(V, -L), 0.0), 2.8) * (0.85 + 0.55 * eveF);
  float backLobe2 = max(dot(-N, L), 0.0) * 0.55 + rim * 0.65;
  vec3 sssTint = mix(vec3(0.55, 1.35, 0.16), vec3(1.22, 0.88, 0.18), eveF);

  float NH = max(dot(N, H), 0.0);
  float rough = mix(0.36, 0.15, uRain);
  float a2 = rough * rough * rough * rough;
  float den = NH * NH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * den * den);
  float F = 0.028 + 0.972 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float th = dot(T, H);
  float aniso = pow(max(0.0, 1.0 - th * th), mix(26.0, 58.0, uRain));

  float dewSparkle = 0.0;
  if (uRain > 0.05) {
    float spk = hsh(floor(vW.xz * 28.0) + floor(vT * 6.0));
    dewSparkle = smoothstep(0.965, 0.998, spk) * pow(max(dot(N, H), 0.0), 24.0) * uRain * 2.4 * vT;
  }

  vec3 direct = alb * (NdotL * 1.05 + (backLobe1 + backLobe2) * sssTint * vT * 1.15) * lightCol * directMask;
  vec3 specCol = lightCol * (min(D * F, 1.15) * 0.18 + aniso * 0.14 + dewSparkle) * directMask * vT * vT * (1.0 + uRain * 0.85);
  vec3 c = alb * hemiAmb * ao * 0.68 + direct * (0.18 + 0.82 * ao) + specCol + alb * vec3(0.55, 0.66, 0.98) * uFlash * (0.35 + 0.65 * vT);

  vec3 farCol = MID_COL * (hemiAmb * 0.85 + lightCol * slopeSh * cldSh * 0.48);
  c = mix(c, farCol, smoothstep(120.0, 420.0, dist) * 0.22);
  o = vec4(c, 1.0);
}

// @PASS:DEPTH
#version 300 es
precision highp float;
void main() {}
