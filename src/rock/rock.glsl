// @PASS:VS
#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec4 aEx;
layout(location=3) in vec4 aPY;
layout(location=4) in vec4 aSP;
layout(location=5) in vec4 aSt;
uniform mat4 uVP;
out vec3 vW, vN;
out vec4 vEx, vSt;

void main() {
  vec3 sc = max(aSP.xyz, vec3(0.01));
  vec3 lp = aPos * sc, ln = normalize(aNorm / sc);
  float cp = cos(aSP.w), sp = sin(aSP.w), cy = cos(aPY.w), sy = sin(aPY.w);
  vec3 pp = vec3(lp.x, lp.y * cp - lp.z * sp, lp.y * sp + lp.z * cp);
  vec3 pn = vec3(ln.x, ln.y * cp - ln.z * sp, ln.y * sp + ln.z * cp);
  vW = aPY.xyz + vec3(pp.x * cy - pp.z * sy, pp.y, pp.x * sy + pp.z * cy);
  vN = normalize(vec3(pn.x * cy - pn.z * sy, pn.y, pn.x * sy + pn.z * cy));
  vEx = aEx;
  vSt = aSt;
  gl_Position = uVP * vec4(vW, 1.0);
}

// @PASS:DEPTH
#version 300 es
precision highp float;
void main() {}

// @PASS:FS
#version 300 es
__SKY_COMMON__
uniform sampler2D uAlbTex, uNrmTex;
uniform sampler2DShadow uShadowMap;
uniform mat4 uLVP;
uniform vec3 uDark, uLight, uVein, uMoss;
uniform float uRough, uStrata, uMossB, uMossGlobal, uBump, uTexSc, uWaterLevel, uShadowMapSize, uHasShadow;
in vec3 vW, vN;
in vec4 vEx, vSt;
out vec4 fragColor;

float rkH(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float rkN(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(rkH(i), rkH(i + vec3(1,0,0)), f.x), mix(rkH(i + vec3(0,1,0)), rkH(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(rkH(i + vec3(0,0,1)), rkH(i + vec3(1,0,1)), f.x), mix(rkH(i + vec3(0,1,1)), rkH(i + 1.0), f.x), f.y),
    f.z
  );
}
float rkF(vec3 p) { return 0.5 * rkN(p) + 0.25 * rkN(p * 2.03) + 0.125 * rkN(p * 4.1) + 0.0625 * rkN(p * 8.3); }

void rockDetail(vec3 W, float hue, float tint, float fade, inout vec3 a, inout vec3 N) {
  vec3 p = W * 1.6;
  float big = rkF(p * 1.7), fine = rkF(p * 9.0);
  float crack = 1.0 - smoothstep(0.0, 0.035, abs(rkF(p * 2.6 + big) - 0.47));
  bool pebble = uTexSc > 1.0;
  if (pebble) {
    vec3 c[6] = vec3[](
      vec3(0.20, 0.045, 0.025), vec3(0.40, 0.12, 0.02), vec3(0.05, 0.06, 0.065),
      vec3(0.28, 0.22, 0.13),   vec3(0.60, 0.33, 0.03), vec3(0.09, 0.035, 0.03)
    );
    a = c[min(int(tint * 6.0), 5)] * (0.7 + 0.6 * big);
  } else {
    float m = smoothstep(0.36, 0.56, rkF(p * 1.3 + 7.0)) * smoothstep(0.55, 0.95, hue);
    a = mix(a, mix(vec3(0.12, 0.028, 0.008), vec3(0.55, 0.22, 0.045), smoothstep(0.3, 0.7, fine)), m);
    a = mix(a, vec3(0.30, 0.28, 0.25), smoothstep(0.55, 0.68, rkF(p * 2.2 - 3.0)) * (1.0 - m) * 0.45);
  }
  a *= (1.0 + (rkN(p * 38.0) - 0.5) * 0.7 * fade) * (1.0 - crack * 0.5);
  float h = (big * 0.06 + fine * 0.02 * fade - crack * 0.015) * (pebble ? 0.15 : 1.0);
  vec3 dx = dFdx(W), dy = dFdy(W), r1 = cross(dy, N), r2 = cross(N, dx);
  float d = dot(dx, r1);
  N = normalize(abs(d) * N - sign(d) * (dFdx(h) * r1 + dFdy(h) * r2));
}

float oren(vec3 n, vec3 l, vec3 v, float sig) {
  float nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 0.04);
  float s2 = sig * sig, A = 1.0 - 0.5 * s2 / (s2 + 0.33), B = 0.45 * s2 / (s2 + 0.09);
  vec3 lp = l - n * nl, vp = v - n * nv;
  float cp = dot(lp, vp) / max(length(lp) * length(vp), 1e-4);
  return nl * (A + B * max(0.0, cp) * sqrt(max(1.0 - min(nl, nv) * min(nl, nv), 0.0)) * sqrt(max(1.0 - max(nl, nv) * max(nl, nv), 0.0)) / max(max(nl, nv), 0.04));
}

float ggxD(float nh, float a2) {
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-5);
}

void main() {
  vec3 bN = normalize(vN), abN = abs(bN), cv = uCamPos - vW;
  float dist = length(cv);
  vec3 V = cv / max(dist, 1e-4);

  vec3 w = pow(abN, vec3(5.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 p = vW * uTexSc + vec3(vSt.w * 17.3, vSt.w * 9.1, -vSt.w * 13.7);
  vec4 aX = texture(uAlbTex, p.zy), aY = texture(uAlbTex, p.xz), aZ = texture(uAlbTex, p.xy);
  vec4 nX = texture(uNrmTex, p.zy), nY = texture(uNrmTex, p.xz), nZ = texture(uNrmTex, p.xy);
  vec4 albS = aX * w.x + aY * w.y + aZ * w.z;

  float detailFade = 1.0 - smoothstep(10.0, 42.0, dist);
  vec2 domUV = abN.y >= abN.x && abN.y >= abN.z ? p.xz : abN.x >= abN.z ? p.zy : p.xy;
  vec4 a2 = detailFade > 0.01 ? texture(uAlbTex, domUV * 3.4 + 0.37) : albS;
  float hS = nX.a * w.x + nY.a * w.y + nZ.a * w.z;
  float cav = clamp(albS.a * mix(1.0, 0.7 + 0.3 * a2.a, detailFade), 0.22, 1.0);

  float bStr = uBump * (1.0 - smoothstep(22.0, 120.0, dist) * 0.72);
  vec3 tX = (nX.xyz * 2.0 - 1.0) * vec3(bStr, bStr, 1.0);
  vec3 tY = (nY.xyz * 2.0 - 1.0) * vec3(bStr, bStr, 1.0);
  vec3 tZ = (nZ.xyz * 2.0 - 1.0) * vec3(bStr, bStr, 1.0);
  vec3 N = normalize(
    vec3(bN.x, tX.y + bN.y, tX.x + bN.z) * w.x +
    vec3(tY.x + bN.x, bN.y, tY.y + bN.z) * w.y +
    vec3(tZ.x + bN.x, tZ.y + bN.y, bN.z) * w.z
  );
  if (detailFade > 0.05) {
    float micro = a2.r;
    N = normalize(mix(N, normalize(N - (dFdx(vW) * dFdx(micro) + dFdy(vW) * dFdy(micro)) * 1.4 * detailFade), 0.45 * detailFade));
  }

  float tone = clamp(albS.r * 0.58 + a2.r * 0.26 + (0.5 + 0.5 * sin(vEx.z * uStrata + hS * 3.8)) * 0.16, 0.0, 1.0);
  vec3 alb = mix(uDark, uLight, tone) * mix(vec3(0.86, 0.88, 0.90), vec3(1.14, 1.10, 1.04), vSt.x);
  alb = mix(alb, uVein, smoothstep(0.88, 0.98, abs(sin((p.x * 1.7 + p.y * 2.3 - p.z * 1.3) * 2.2 + hS * 4.2))) * smoothstep(0.45, 0.85, albS.a) * 0.28);
  alb = mix(alb, uVein * 0.85, vEx.w * smoothstep(0.55, 0.95, hS) * 0.18) * (0.52 + 0.48 * cav);

  rockDetail(vW, vSt.x, vEx.w, detailFade, alb, N);

  float swH = 0.07 + 0.065 * sin(uTime * 1.5 + vW.x * 0.18 + vW.z * 0.15) + 0.03 * sin(uTime * 0.9 - vW.x * 0.11 + vW.z * 0.22);
  float tideW = 1.0 - smoothstep(uWaterLevel + swH - 0.12, uWaterLevel + swH + 0.52, vW.y);
  float wet = clamp(max(vSt.z, max(tideW, uRain * 0.9)), 0.0, 1.0);
  float above = smoothstep(uWaterLevel + 0.38, uWaterLevel + 1.45, vW.y);

  float mossM = clamp(smoothstep(0.38, 0.84, N.y) * smoothstep(0.34, 0.72, 1.0 - cav * 0.42 + noise(vW.xz * 0.65) * 0.55) * uMossB * uMossGlobal * vSt.y * above, 0.0, 0.90);
  float lichen = smoothstep(0.68, 0.90, noise(vW.xz * 2.8 + vW.y * 1.9)) * smoothstep(0.35, 0.85, N.y) * above * (1.0 - mossM) * 0.24;
  alb = mix(mix(alb, uMoss * (0.72 + 0.55 * a2.r), mossM), vec3(0.34, 0.36, 0.28), lichen);
  alb = mix(alb, vec3(0.032, 0.075, 0.032), smoothstep(uWaterLevel + 0.35, uWaterLevel - 0.25, vW.y) * smoothstep(0.35, 0.78, hS) * 0.62);
  alb = pow(max(alb, vec3(0.005)), vec3(1.0 + 0.58 * wet * (1.0 - 0.5 * mossM)));

  vec3 L = uSun.y > -0.03 ? uSun : uMoon;
  vec3 E = uSun.y > -0.03 ? sunColor() * 3.1 : moonColor() * 2.2;
  float rEff = clamp(mix(uRough, 0.95, mossM) * (1.0 - 0.72 * wet), 0.14, 0.96);
  float diff = oren(N, L, V, rEff);
  float ao = clamp(vEx.y * (0.48 + 0.52 * cav), 0.22, 1.0);
  vec3 amb = mix(vec3(0.11, 0.10, 0.072) * max(uSun.y, 0.12) * 0.75, mix(clearSky(vec3(0.0, 1.0, 0.0)), clearSky(normalize(vec3(N.x, 0.14, N.z))), 0.48) * 0.72, N.y * 0.5 + 0.5);

  vec3 H = normalize(L + V);
  float f0 = mix(0.025, 0.042, wet);
  float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float spec = ggxD(max(dot(N, H), 0.0), rEff * rEff) * F * (0.03 + 0.78 * wet) * max(dot(N, L), 0.0) * ao;

  vec3 wetRefl = vec3(0.0);
  if (wet > 0.04) {
    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.01);
    wetRefl = clearSky(normalize(R)) * (f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0)) * wet * (1.0 - mossM * 0.85) * ao * 0.72;
  }

  float rSh = (uHasShadow > 0.5 ? mix(0.20, 1.0, sampleShadowPCF(uShadowMap, uLVP, vW, N, uShadowMapSize)) : 1.0) * cloudShadow(vW);
  vec3 col = alb * (E * diff * rSh * (0.38 + 0.62 * ao) + amb * ao + vec3(0.55, 0.68, 1.0) * uFlash * 0.45) + E * spec * rSh + wetRefl;
  fragColor = vec4(clamp(col, vec3(0.0), vec3(20000.0)), 1.0);
}
