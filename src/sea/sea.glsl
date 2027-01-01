// @PASS:SPEC
#version 300 es
precision highp float;
uniform sampler2D uH0;
uniform float uTime, uL, uDepth, uSigRho;
uniform vec2 uCur;
layout(location=0) out vec4 out0;
layout(location=1) out vec4 out1;
vec2 cm(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec2 k = (vec2(id) - __N_HALF__.0) * (6.2831853 / uL);
  float kl = length(k);
  out0 = vec4(0.0); out1 = vec4(0.0);
  if (kl < 1e-6) return;
  vec4 H = texelFetch(uH0, id, 0);
  float w0 = sqrt((9.81 * kl + uSigRho * kl * kl * kl) * tanh(min(kl * uDepth, 25.0)));
  float ku = dot(k, uCur), a = (w0 + ku) * uTime, b = (w0 - ku) * uTime;
  vec2 h = cm(H.xy, vec2(cos(a), -sin(a))) + cm(H.zw, vec2(cos(b), sin(b)));
  vec2 ih = vec2(-h.y, h.x), dx = -(k.x / kl) * ih, dz = -(k.y / kl) * ih;
  vec2 dyx = k.x * ih, dyz = k.y * ih, dxx = -(k.x * k.x / kl) * h, dzz = -(k.y * k.y / kl) * h, dxz = -(k.x * k.y / kl) * h;
  out0 = vec4(dx.x - dz.y, dx.y + dz.x, h.x - dxz.y, h.y + dxz.x);
  out1 = vec4(dyx.x - dyz.y, dyx.y + dyz.x, dxx.x - dzz.y, dxx.y + dzz.x);
}

// @PASS:FFT
#version 300 es
precision highp float;
uniform sampler2D uIn0, uIn1;
uniform int uSub, uHoriz;
layout(location=0) out vec4 out0;
layout(location=1) out vec4 out1;
vec2 cm(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  int j = uHoriz > 0 ? f.x : f.y, o = uHoriz > 0 ? f.y : f.x, m = uSub;
  int q = j / (m * 2), rem = j - q * m * 2, i0 = q * m + (rem & (m - 1)), i1 = i0 + __N_HALF__;
  float ang = 3.14159265359 * float(rem) / float(m);
  vec2 w = vec2(cos(ang), sin(ang));
  ivec2 c0 = uHoriz > 0 ? ivec2(i0, o) : ivec2(o, i0), c1 = uHoriz > 0 ? ivec2(i1, o) : ivec2(o, i1);
  vec4 a0 = texelFetch(uIn0, c0, 0), b0 = texelFetch(uIn0, c1, 0), a1 = texelFetch(uIn1, c0, 0), b1 = texelFetch(uIn1, c1, 0);
  out0 = a0 + vec4(cm(w, b0.xy), cm(w, b0.zw));
  out1 = a1 + vec4(cm(w, b1.xy), cm(w, b1.zw));
}

// @PASS:ASM
#version 300 es
precision highp float;
uniform sampler2D uIn0, uIn1, uFoamPrev;
uniform float uChop, uDt, uFoamDecay, uFoamBias, uFoamGain;
layout(location=0) out vec4 outDisp;
layout(location=1) out vec4 outDeriv;
layout(location=2) out vec4 outFoam;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float sg = ((p.x + p.y) & 1) == 1 ? -1.0 : 1.0;
  vec4 a = texelFetch(uIn0, p, 0) * sg, b = texelFetch(uIn1, p, 0) * sg;
  float Dxz = a.w * uChop, Dxx = b.z * uChop, Dzz = b.w * uChop, J = (1.0 + Dxx) * (1.0 + Dzz) - Dxz * Dxz;
  outDisp = vec4(a.x * uChop, a.z, a.y * uChop, Dxz);
  outDeriv = vec4(b.xy, Dxx, Dzz);
  outFoam = vec4(max(texelFetch(uFoamPrev, p, 0).r * exp(-uDt * uFoamDecay), clamp((uFoamBias - J) * uFoamGain, 0.0, 1.0)), J, b.x * b.x, b.y * b.y);
}

// @PASS:ENV
#version 300 es
__SKY_COMMON__
uniform vec2 uEnvSize;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uEnvSize;
  float phi = (uv.x - 0.5) * 6.2831853, y = clamp(uv.y * uv.y, 0.002, 1.0), r = sqrt(max(1.0 - y * y, 0.0));
  vec3 d = normalize(vec3(cos(phi) * r, y, sin(phi) * r));
  float a, b; vec4 cl = clouds(d);
  fragColor = vec4(clamp(mix(clearSky(d) + milkyWay(d, false, a, b), cl.rgb, cl.a), 0.0, 60000.0), cl.a);
}

// @PASS:VS
#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
uniform sampler2D uDisp0, uDisp1, uDisp2, uLand;
uniform vec2 uGridCenter;
uniform float uSeg, uTime, uHasLand, uLandSize, uDepth, uSurfScale;
uniform vec4 uRipples[8];
out vec3 vW; out vec2 vP; out float vH, vShoal;

vec3 seaRipple(vec2 p, float time) {
  vec3 o = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 rp = uRipples[i]; float age = time - rp.z;
    if (rp.w <= 0.0 || age < 0.0 || age > 9.0) continue;
    vec2 rel = p - rp.xy; float r = length(rel);
    float x = (r - 0.2 - age * 1.15) / (0.45 + age * 0.16), ph = r * 5.2 - age * 7.14;
    float A = 0.11 * rp.w * exp(-age * 0.38 - x * x) / sqrt(1.0 + r * 1.2);
    o += A * vec3(sin(ph), (rel / max(r, 0.05)) * 5.2 * cos(ph));
  }
  return o;
}
float swashH(vec2 p, float t) { return 0.08 + 0.075 * sin(t * 1.45 + p.x * 0.025 + p.y * 0.022) + 0.035 * sin(t * 0.85 - p.x * 0.018 + p.y * 0.031); }

void main() {
  vec2 p = aPos.xz + uGridCenter; vP = p;
  float r = length(aPos.xz), sp = r * (6.2831853 / uSeg) + 0.004;
  vec3 D = textureLod(uDisp0, p / 250.0, 0.0).xyz * clamp(2.0 - sp / __SP0__, 0.0, 1.0)
         + textureLod(uDisp1, p / 37.0,  0.0).xyz * clamp(2.0 - sp / __SP1__, 0.0, 1.0)
         + textureLod(uDisp2, p / 7.3,   0.0).xyz * clamp(2.0 - sp / __SP2__, 0.0, 1.0);
  float bed = -uDepth; vec2 lu = p / uLandSize + 0.5;
  if (uHasLand > 0.5 && all(greaterThan(lu, vec2(0.002))) && all(lessThan(lu, vec2(0.998)))) bed = textureLod(uLand, lu, 0.0).r;
  float d = max(-bed, 0.0), shoal = uHasLand > 0.5 ? smoothstep(0.0, 4.2, d) : 1.0;
  float swash = uHasLand > 0.5 ? swashH(p, uTime) * (1.0 - smoothstep(0.0, 5.0, d)) * (1.0 - smoothstep(-0.35, 0.85, bed)) : 0.0;
  float brkNoise = sin(p.x * 0.07 + p.y * 0.05) * 1.5 + sin(p.x * 0.19 - p.y * 0.13) * 0.8;
  float ph = d * 2.4 + uTime * 1.7 + brkNoise, distFade = 1.0 - smoothstep(45.0, 180.0, r);
  float brk = pow(max(sin(ph), 0.0), 6.0) * smoothstep(0.15, 0.8, d) * (1.0 - smoothstep(2.0, 4.2, d)) * uHasLand * uSurfScale * distFade;
  float wy = D.y * mix(0.22, 1.0, shoal) + swash + brk * 0.36 + (r < 160.0 ? seaRipple(p, uTime).x : 0.0);
  vec3 q = vec3(p.x + D.x * shoal, wy - r * r / (2.0 * 6371000.0), p.y + D.z * shoal);
  vW = q; vH = wy; vShoal = shoal;
  gl_Position = uVP * vec4(q, 1.0);
}

// @PASS:FS
#version 300 es
__SKY_COMMON__
uniform vec3 uWaterAbs, uWaterScat, uKd;
uniform float uIor, uPolarize, uBioOn, uDepth, uWhitecap, uHasLand, uLandSize, uIsMobile, uSurfScale;
uniform vec4 uRipples[8], uRocks[24];
uniform int uRockCount;
uniform sampler2D uDisp0, uDisp1, uDisp2, uDer0, uDer1, uDer2, uFoam0, uFoam1, uFoam2, uLand, uSkyEnv;
in vec3 vW; in vec2 vP; in float vH, vShoal;
out vec4 fragColor;

vec3 seaRipple(vec2 p, float time) {
  vec3 o = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 rp = uRipples[i]; float age = time - rp.z;
    if (rp.w <= 0.0 || age < 0.0 || age > 9.0) continue;
    vec2 rel = p - rp.xy; float r = length(rel);
    float x = (r - 0.2 - age * 1.15) / (0.45 + age * 0.16), ph = r * 5.2 - age * 7.14;
    float A = 0.11 * rp.w * exp(-age * 0.38 - x * x) / sqrt(1.0 + r * 1.2);
    o += A * vec3(sin(ph), (rel / max(r, 0.05)) * 5.2 * cos(ph));
  }
  return o;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
vec4 landAt(vec2 p) { vec2 uv = p / uLandSize + 0.5; if (uHasLand < 0.5) return vec4(-uDepth, 0.0, 0.0, 2.2); return any(lessThanEqual(uv, vec2(0.002))) || any(greaterThanEqual(uv, vec2(0.998))) ? vec4(-58.0, 0.0, 0.0, 2.2) : textureLod(uLand, uv, 0.0); }
float waveH(vec2 p) { return textureLod(uDisp0, p / 250.0, 0.0).y + textureLod(uDisp1, p / 37.0, 0.0).y; }
vec3 waveN(vec2 p) { const float e = 0.38; float h = waveH(p); return normalize(vec3(h - waveH(p + vec2(e, 0.0)), e, h - waveH(p + vec2(0.0, e)))); }
vec4 bspline(sampler2D t, vec2 uv) { const float sz = __N__.0; vec2 st = uv * sz - 0.5, f = fract(st), f2 = f * f, f3 = f2 * f, w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0, g0 = w0 + w1, g1 = w2 + w3, h0 = (1.0 - w1 / g0 + f) / sz, h1 = (1.0 + w3 / g1 - f) / sz; return g0.y * (g0.x * texture(t, uv - h0) + g1.x * texture(t, vec2(uv.x + h1.x, uv.y - h0.y))) + g1.y * (g0.x * texture(t, vec2(uv.x - h0.x, uv.y + h1.y)) + g1.x * texture(t, uv + h1)); }
vec4 sampleEnv(vec3 d, float rough) { d = normalize(vec3(d.x, max(d.y, 0.003), d.z)); return textureLod(uSkyEnv, vec2(atan(d.z, d.x) / 6.2831853 + 0.5, sqrt(clamp(d.y, 0.0, 1.0))), clamp(rough * 5.0, 0.0, 5.0)); }
vec2 voronoiEdge(vec2 p) { vec2 n = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), o = 0.5 + 0.42 * sin(uTime * 1.35 + 6.2831 * hash22(n + g)), r = g + o - f; float d = dot(r, r); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; } return vec2(sqrt(d1), sqrt(d2) - sqrt(d1)); }
float caustNet(vec2 p, float focus) { vec2 fl = uWindDir * uTime * 0.35; float c1 = exp(-voronoiEdge(p * 0.85 + fl).y * 9.5); if (uIsMobile > 0.5) return c1 * focus; float c2 = exp(-voronoiEdge(p * 1.45 - fl * 0.75 + vec2(3.7, -2.1)).y * 11.0); return (c1 * 0.65 + c2 * 0.55 + c1 * c2 * 1.45) * focus; }
vec2 microSlope(vec2 p, float dist, float calm) { vec2 w = uWindDir, s = vec2(-w.y, w.x), q = vec2(dot(p, w), dot(p, s)), g = vec2(0.0); float t = uTime, amp = clamp(0.022 + 0.0052 * uWind, 0.022, 0.088) * mix(0.45, 1.0, calm), fn = 1.0 - smoothstep(10.0, 65.0, dist), fm = 1.0 - smoothstep(55.0, 240.0, dist); if (fm > 0.0) g += (vec2(noise(q * vec2(1.4, 2.8) - vec2(t * 1.45, 0.0)), noise(q * vec2(1.9, 3.5) + vec2(5.2, t * 0.55))) - 0.5) * fm * 0.9; if (fn > 0.0) { g += (vec2(noise(q * vec2(4.8, 9.6) - vec2(t * 2.6, 0.0)), noise(q * vec2(5.4, 10.8) + 3.7 - vec2(t * 2.2, 0.0))) - 0.5) * fn * 0.75; if (uIsMobile < 0.5) g += (vec2(noise(q * vec2(15.0, 28.0) + vec2(-t * 4.1, t * 1.2)), noise(q * vec2(18.0, 25.0) - vec2(t * 3.3, -t * 1.1))) - 0.5) * fn * 0.48; } g = (w * g.x + s * g.y) * amp; if (uRain > 0.01 && fn > 0.0) { vec2 c = floor(p * 1.65), f = fract(p * 1.65) - 0.5 - (hash22(c + 3.1) - 0.5) * 0.5; float age = fract(t * 0.95 + hash12(c)), r = length(f), x = r - age * 0.46; g += f / max(r, 0.02) * sin(x * 44.0) * exp(-abs(x) * 18.0) * (1.0 - age) * 0.28 * uRain * fn; } return g; }
float rtWaveShadow(vec3 ro, vec3 rd, float jit, float dist) { if (rd.y < 0.008 || rd.y > 0.55 || dist > 360.0) return 1.0; float sh = 1.0, t = 0.35 + jit * 0.45, st = 0.65; for (int i = 0; i < __RT_SHAD__; i++) { vec3 q = ro + rd * t; sh = min(sh, clamp((q.y - waveH(q.xz)) / (t * 0.16 + 0.05) * 0.5 + 0.5, 0.0, 1.0)); if (sh < 0.05) break; t += st; st *= 1.62; } return mix(sh, 1.0, smoothstep(220.0, 360.0, dist)); }
float terrainShadow(vec3 pos, vec3 L) { if (uHasLand < 0.5 || L.y <= 0.02) return 1.0; int steps = uIsMobile > 0.5 ? 2 : 5; float sh = 1.0, t = 1.2; for (int i = 0; i < 5; i++) { if (i >= steps) break; vec3 sp = pos + L * t; float df = sp.y - landAt(sp.xz).r; if (df < 0.0) return 0.15; sh = min(sh, clamp(df / (t * 0.18) + 0.15, 0.15, 1.0)); t *= 2.1; } return sh; }
float fresnel(float c, float eta) { c = clamp(c, 0.0, 1.0); float s2 = (1.0 - c * c) / (eta * eta); if (s2 >= 1.0) return 1.0; float ct = sqrt(1.0 - s2), rs = (c - eta * ct) / (c + eta * ct), rp = (eta * c - ct) / (eta * c + ct); return mix(0.5 * (rs * rs + rp * rp), 0.06 * rs * rs + 0.94 * rp * rp, uPolarize); }
float smithG(float c, float m) { float a = max(c, 1e-3) / max(sqrt(m * max(1.0 - c * c, 0.0)), 1e-4); return a >= 1.6 ? 1.0 : (3.535 * a + 2.181 * a * a) / (1.0 + 2.276 * a + 2.577 * a * a); }
float ggxD(float nh, float a) { float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-6); }
vec3 glint(vec3 n, vec3 v, vec3 l, vec3 E, float m) { float nl = dot(n, l); if (nl <= 0.0) return vec3(0.0); vec3 h = normalize(l + v); float nh = max(dot(n, h), 1e-4), nv = max(dot(n, v), 0.05), D = ggxD(nh, clamp(sqrt(m) * 0.45, 0.012, 0.35)) * 0.72 + ggxD(nh, clamp(sqrt(m) * 1.6 + 0.09, 0.09, 0.65)) * 0.28; vec3 s = E * D * fresnel(dot(v, h), uIor) * smithG(nv, m) * smithG(nl, m) / (4.0 * nv); return s / (1.0 + s * 0.045); }
float hg(float g, float mu) { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5)); }
vec3 rtReflect(vec3 ro, vec3 rd, float jit, float dist, float rough, vec3 bodyTint, vec3 L, vec3 LC) { vec3 env = sampleEnv(vec3(rd.x, abs(rd.y) + 0.002, rd.z), rough).rgb; if (rd.y > 0.42 || dist > 320.0) return env; float t = 0.32 + jit * 0.42, tp = 0.0, st = 0.62; bool hit = false; for (int i = 0; i < __RT_REFL__; i++) { vec3 q = ro + rd * t; if (q.y < waveH(q.xz)) { hit = true; break; } tp = t; t += st; st *= 1.68; } if (!hit) return rd.y < 0.0 ? mix(bodyTint, env, 0.55) : env; for (int j = 0; j < 2; j++) { float tm = 0.5 * (tp + t); if ((ro + rd * tm).y < waveH((ro + rd * tm).xz)) t = tm; else tp = tm; } vec3 hP = ro + rd * t, hn = waveN(hP.xz), r2 = reflect(rd, hn); r2.y = abs(r2.y); float F2 = fresnel(max(dot(hn, -rd), 0.0), uIor); return mix(env, mix(bodyTint * (0.42 + 0.58 * max(hn.y, 0.0)), sampleEnv(r2, rough * 1.2).rgb, F2) + LC * pow(max(dot(normalize(r2), L), 0.0), 48.0) * F2 * 0.45, smoothstep(320.0, 140.0, dist) * 0.92); }

void main() {
  vec4 land = landAt(vW.xz);
  float wd = vH - land.r;
  if (uHasLand > 0.5 && wd <= -0.015) discard;
  vec3 cv = uCamPos - vW; float dist = length(cv); vec3 v = cv / max(dist, 1e-4);
  float nearW = smoothstep(10.0, 2.5, dist), jit = ign(gl_FragCoord.xy + fract(uTime * 7.3) * 97.0), px = max(length(fwidth(vW.xz)), 0.003);
  vec2 u0 = vP / 250.0, u1 = vP / 37.0, u2 = vP / 7.3;
  vec4 d0 = __DER0__, d1 = __DER1__, d2 = __DER2__;
  vec4 f0 = texture(uFoam0, u0), f1 = texture(uFoam1, u1), f2 = texture(uFoam2, u2);
  float calm = uHasLand > 0.5 ? mix(0.42, 1.0, smoothstep(0.0, 2.2, wd)) : 1.0;
  vec4 S = (d0 + d1 + d2) * calm;
  float Dxz = (texture(uDisp0, u0).w + texture(uDisp1, u1).w + texture(uDisp2, u2).w) * calm;
  vec3 rip = dist < 200.0 ? seaRipple(vP, uTime) : vec3(0.0);
  vec2 extra = microSlope(vW.xz, dist, calm) + rip.yz;
  float bd = max(-land.r, 0.0), brkEnv = smoothstep(0.15, 0.8, bd) * (1.0 - smoothstep(2.0, 4.2, bd)) * uHasLand * uSurfScale * (1.0 - smoothstep(45.0, 180.0, dist));
  float bph = bd * 2.4 + uTime * 1.7 + sin(vP.x * 0.07 + vP.y * 0.05) * 1.5 + sin(vP.x * 0.19 - vP.y * 0.13) * 0.8;
  if (brkEnv > 0.005) { float sp = max(sin(bph), 0.0); extra += land.gb * 2.4 * (6.0 * pow(sp, 5.0) * cos(bph) * brkEnv * 0.36); }
  vec3 n = normalize(normalize(vec3(S.y * Dxz - (1.0 + S.w) * S.x, (1.0 + S.w) * (1.0 + S.z) - Dxz * Dxz, Dxz * S.x - S.y * (1.0 + S.z))) - vec3(extra.x, 0.0, extra.y));
  vec2 var = max(f0.zw - d0.xy * d0.xy, 0.0) + max(f1.zw - d1.xy * d1.xy, 0.0) + max(f2.zw - d2.xy * d2.xy, 0.0);
  float m = clamp(0.0028 + smoothstep(45.0, 1100.0, dist) * 0.036 + 0.0011 * uWind + 0.52 * (var.x + var.y) * calm + 0.024 * uRain, 0.0028, 0.55);
  vec3 amb = clearSky(vec3(0.0, 1.0, 0.0)), sun = sunColor(), moon = moonColor();
  bool sunUp = uSun.y > -0.03; vec3 L = sunUp ? uSun : uMoon, E = sunUp ? sun * 3.4 : moon * 2.5;
  float night = 1.0 - smoothstep(-0.12, 0.04, uSun.y);
  vec3 deep = uWaterScat / (uWaterAbs + uWaterScat + 0.001) * (amb * 1.55 + sun * max(uSun.y, 0.0) * 0.95 + moon);

  // UNDERWATER MODE: Snell's window + chromatic dispersion + volumetric sun shafts
  if (uCamPos.y < vH) {
    vec3 dn = -n; if (dot(dn, v) < 0.0) dn = normalize(dn - v * dot(dn, v) * 1.05);
    vec3 tR = refract(-v, dn, uIor - 0.012), tG = refract(-v, dn, uIor), tB = refract(-v, dn, uIor + 0.012);
    float Fw = dot(tG, tG) > 0.0 ? fresnel(dot(dn, v), 1.0 / uIor) : 1.0;
    vec3 snell = vec3(dot(tR, tR) > 0.0 ? sampleEnv(tR, m * 0.5).r : deep.r, dot(tG, tG) > 0.0 ? sampleEnv(tG, m * 0.5).g : deep.g, dot(tB, tB) > 0.0 ? sampleEnv(tB, m * 0.5).b : deep.b);
    vec3 rays = vec3(0.08, 0.44, 0.52) * pow(max(dot(-v, L), 0.0), 6.0) * 0.55 * max(uSun.y, 0.0) * (0.65 + 0.35 * noise(vW.xz * 0.35 + uTime * 0.4));
    fragColor = vec4(mix(deep, mix(snell, deep, Fw) + rays, exp(-(uWaterAbs + uWaterScat) * dist * 0.45)), 1.0);
    return;
  }

  if (dot(n, v) < 0.025) n = normalize(n + v * (0.025 - dot(n, v)));
  float F = clamp(fresnel(dot(n, v), uIor) / (1.0 + 0.42 * sqrt(m)), 0.0, 0.985) * (uHasLand > 0.5 ? smoothstep(0.0, 0.14, wd) : 1.0);
  float shTerr = dist < 420.0 ? terrainShadow(vW, L) : 1.0, shWave = rtWaveShadow(vW + vec3(0.0, 0.04, 0.0), L, jit, dist), shadow = cloudShadow(vW) * shTerr * shWave;

  // Crystal-clear seabed refraction + chromatic caustics
  vec3 tr = refract(-v, n, 1.0 / uIor);
  float down = max(-tr.y, 0.12), len = min(max(wd, 0.0) / down, 160.0);
  if (uHasLand > 0.5) len = min(max(vH - landAt((vW + tr * len).xz).r, 0.0) / down, 160.0);
  vec3 bedP = vW + tr * len; vec4 bed = landAt(bedP.xz); float hitD = max(vH - bed.r, 0.0);
  vec3 Lw = refract(-normalize(vec3(uSun.x, max(uSun.y, 0.18), uSun.z)), vec3(0.0, 1.0, 0.0), 1.0 / uIor);
  float cEnv = smoothstep(0.03, 0.38, hitD) * (1.0 - smoothstep(8.0, 24.0, hitD)) * smoothstep(-0.02, 0.1, uSun.y) * (1.0 - 0.85 * uRain) * shadow;
  vec3 caustic = vec3(0.0);
  if (cEnv > 0.01 && dist < 160.0) {
    vec2 cp = bedP.xz - bedP.y * Lw.xz / min(Lw.y, -0.18), dDir = normalize(Lw.xz + vec2(1e-4));
    float foc = clamp(1.22 - (d1.z + d1.w + d2.z + d2.w) * 0.55, 0.38, 2.6), dp = 0.045 * clamp(hitD * 0.42, 0.15, 1.2);
    caustic = (uIsMobile > 0.5 ? vec3(1.04, 1.0, 0.95) * caustNet(cp, foc) : vec3(caustNet(cp + dDir * dp, foc), caustNet(cp, foc), caustNet(cp - dDir * dp, foc))) * cEnv;
  }
  vec3 albedo = vec3(0.0);
  if (uHasLand > 0.5) {
    albedo = mix(vec3(0.58, 0.46, 0.30), vec3(0.80, 0.70, 0.50), noise(bedP.xz * 0.03) * 0.55 + noise(bedP.xz * 0.18) * 0.3 + noise(bedP.xz * 0.9) * 0.15) * (1.0 + (noise(bedP.xz * 42.0) - 0.5) * 0.12 * (1.0 - smoothstep(0.005, 0.04, px)));
    albedo *= mix(0.82, 1.0, smoothstep(0.0, 0.8, hitD));
  }

  vec3 bedN = normalize(vec3(-bed.g, 1.0, -bed.b)), sigT = uWaterAbs + uWaterScat, kdSun = uKd / max(-Lw.y, 0.2);
  vec3 T = exp(-sigT * len), kS = max(sigT - kdSun * tr.y, 1e-4), kA = max(sigT - uKd * tr.y, 1e-4), volShaft = vec3(0.0);
  if (uSun.y > 0.01 && hitD < 45.0 && dist < 110.0 && uRain < 0.85) {
    float ds = min(len, 16.0) / float(__RT_VOL__);
    for (int i = 0; i < __RT_VOL__; i++) {
      float s = (float(i) + jit) * ds; vec3 sp = vW + tr * s;
      volShaft += caustNet(sp.xz - sp.y * Lw.xz / min(Lw.y, -0.18), 1.0) * exp(-sigT * s - kdSun * max(-sp.y, 0.0)) * ds;
    }
    volShaft *= uWaterScat * sun * max(uSun.y, 0.0) * 2.4 * (1.0 - 0.8 * uRain) * smoothstep(110.0, 35.0, dist) * shadow;
  }
  vec3 body = albedo * (amb * 0.82 + E * shadow * max(dot(bedN, L), 0.0) * (1.0 + caustic * 3.1) * exp(-kdSun * hitD)) * T
            + uWaterScat * (0.85 * hg(0.9, dot(-tr, Lw)) + 0.15 * hg(0.2, dot(-tr, Lw))) * sun * shadow * max(uSun.y, 0.0) * 8.5 * (1.0 - exp(-kS * len)) / kS
            + uWaterScat * (amb * 2.4 + moon * 1.15) * (1.0 - exp(-kA * len)) / kA * 1.75 * clamp(0.72 + 0.28 * smoothstep(-0.55, 0.45, vH), 0.68, 1.0) + volShaft;

  // Crystal turquoise-sapphire SSS crest glow
  float minJ = min(f0.g, min(f1.g, f2.g)), crest = clamp(vH * 1.45 + 0.18 + max(0.85 - minJ, 0.0) * 1.05, 0.0, 2.1) * vShoal;
  vec3 sssTint = mix(vec3(0.01, 0.48, 0.54), vec3(0.02, 0.42, 0.36), clamp(uWaterScat.g * 14.0, 0.0, 1.0));
  body += sssTint * sun * shadow * crest * (pow(max(dot(v, normalize(vec3(-uSun.x, 0.16, -uSun.z))), 0.0), 3.5) * 0.82 + 0.18) * (1.0 - F) * (1.0 - 0.55 * abs(n.y - 0.5)) * (1.0 - 0.5 * uRain);

  vec3 refl = rtReflect(vW + vec3(0.0, 0.03, 0.0), reflect(-v, n), jit, dist, sqrt(m), body, L, sunUp ? sun : moon);
  vec3 col = mix(body, refl, F);
  col += glint(n, v, L, sunUp ? sun * 9.5 : moon * 8.0, m) * shTerr * (0.28 + 0.72 * shWave) * (1.0 - (sunUp ? 0.78 : 0.68) * sampleEnv(L, 0.15).a);

  vec2 q = vW.xz - uWindDir * uTime * 0.32;
  float cover = clamp((f0.r * 0.6 + f1.r + f2.r * 0.55) * clamp(0.75 + uWhitecap * 12.0, 0.5, 1.6), 0.0, 1.0) * vShoal;
  if (uHasLand > 0.5) {
    float surf = pow(max(sin(wd * 4.2 + uTime * 2.15 + noise(vW.xz * 0.18) * 3.8), 0.0), 4.5) * (1.0 - smoothstep(0.3, 3.2, wd)) * smoothstep(0.015, 0.16, wd) * uSurfScale;
    float rockWrap = (1.0 - smoothstep(0.01, 0.42 + length(land.gb) * 0.35, wd)) * smoothstep(-0.01, 0.08, wd);
    float brkF = pow(max(sin(bph + 0.35), 0.0), 4.0) * brkEnv * (0.65 + 0.35 * noise(vP * 0.22));
    cover = max(cover, max(max(surf * 0.92, rockWrap * 0.95), brkF * 0.95));
  }
  for (int i = 0; i < 24; i++) {
    if (i >= uRockCount) break;
    float rd = length(vW.xz - uRocks[i].xy) - uRocks[i].z;
    if (rd < 1.4) cover = max(cover, (1.0 - smoothstep(-0.1, 1.2, rd)) * (0.65 + 0.35 * sin(uTime * 2.2 - rd * 5.0)));
  }
  cover = max(cover, clamp(abs(rip.x) * 3.2, 0.0, 0.48));
  float foam = cover > 0.01 && dist < 900.0
    ? smoothstep(1.0 - cover, 1.28 - cover, mix(smoothstep(0.04, 0.36, voronoiEdge(q * 2.2).y) * 0.55 + noise(q * 5.8) * 0.45, 0.48, smoothstep(0.08, 0.65, px)) + 0.22) * smoothstep(0.0, 0.1, cover)
    : cover * 0.35;
  col = mix(mix(col, sssTint * (amb + sun * shadow * 0.65) * 1.8, cover * (1.0 - F) * 0.42), (amb * 1.05 + E * shadow * 0.34 * clamp(dot(n, L) * 0.7 + 0.3, 0.0, 1.0)) * 0.9, foam * 0.95);
  col += vec3(0.02, 0.78, 1.55) * clamp(max(foam - 0.24, 0.0) * 0.55 + abs(rip.x) * 8.5, 0.0, 1.0) * night * uBioOn * (0.65 + 0.35 * noise(vW.xz * 7.0 + uTime * 2.0));
  fragColor = vec4(clamp(col, 0.0, 20000.0), uHasLand > 0.5 ? clamp(max(smoothstep(-0.012, 0.10, wd), foam), 0.0, 1.0) : 1.0);
}
