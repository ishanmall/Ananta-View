// @PASS:COMMON
#version 300 es
precision highp float;
precision highp sampler2DShadow;

uniform mat4 uVP, uLVP, uTreeLVP;
uniform vec3 uSun, uMoon, uCam, uCamFwd, uSunCol, uMoonCol, uSkyAmb, uGndAmb, uFogCol;
uniform vec2 uWindDir, uRingCenter, uDrift2;
uniform float uTime, uWind, uRain, uFlash, uLandSize, uTileSize, uFadeIn, uFadeOut, uWidthMul, uShadowOn, uSmSize, uHasTreeSh, uFogDist;
uniform vec4 uStep[16];
uniform vec3 uBase, uMid, uTip;
uniform sampler2DShadow uSh, uTreeSh;
uniform sampler2D uLandTex, uMetaTex;

float hsh(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(hsh(i),hsh(i+vec2(1,0)),f.x),mix(hsh(i+vec2(0,1)),hsh(i+1.),f.x),f.y);
}
float shadow(vec3 w, vec3 N, vec3 L){
  if(uShadowOn<0.5) return 1.0;
  vec3 s=(uLVP*vec4(w+N*0.03,1.0)).xyz*.5+.5;
  if(any(lessThan(s,vec3(0.001)))||any(greaterThan(s,vec3(0.999)))) return 1.0;
  float bias=max(0.0018*(1.0-max(dot(N,L),0.0)),0.0007), texel=1.0/max(uSmSize,256.0), r=0.0;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++)
    r+=texture(uSh,vec3(s.xy+vec2(x,y)*texel,s.z-bias));
  return r/9.0;
}
float cloudShadow(vec2 xz, vec3 L){
  if(L.y<=0.02) return 1.0;
  vec2 p=(xz+L.xz*(180.0/max(L.y,0.18)))*0.0028-uDrift2;
  float c=noise(p)*0.55+noise(p*2.0+3.1)*0.30+noise(p*4.0-1.7)*0.15;
  return mix(1.0,0.32,smoothstep(0.47-0.24*uRain,0.82-0.16*uRain,c)*(1.0-uRain*0.45));
}
float patches(vec2 p){
  return smoothstep(.24,.76,noise(p*.12-uWindDir*uTime*.08)*.62+noise(p*.42+3.7)*.38);
}

// @PASS:VS
layout(location=0) in vec4 aI;
out vec3 vW, vN, vT3, vTerrN;
out float vT, vR, vP, vRockAO;

void main(){
  vec2 p = aI.xy + floor((uRingCenter - aI.xy) / uTileSize + 0.5) * uTileSize;
  vec2 toB = p - uCam.xz;
  float dist = length(toB);

  float band = 1.0;
  if (uFadeIn >= 0.0) {
    if (dist > uFadeOut || (uFadeIn > 0.0 && dist < uFadeIn * 0.65)) { gl_Position = vec4(2.0); return; }
    vec2 fwdXZ = uCamFwd.xz;
    float fwdLen = length(fwdXZ);
    if (dist > 3.5 && fwdLen > 0.25 && dot(toB, fwdXZ / fwdLen) < -dist * 0.36) { gl_Position = vec4(2.0); return; }
    band = (uFadeIn > 0.0 ? smoothstep(uFadeIn * 0.65, uFadeIn, dist) : 1.0)
         * (1.0 - smoothstep(uFadeOut * 0.85, uFadeOut, dist));
  }

  vec2 uv = p / uLandSize + 0.5;
  if (uv.x < 0.001 || uv.x > 0.999 || uv.y < 0.001 || uv.y > 0.999) { gl_Position = vec4(2.0); return; }

  vec4 landInfo = texture(uLandTex, uv);
  float h = landInfo.r, slope = length(landInfo.gb), beachTop = landInfo.a;
  vec4 meta = texture(uMetaTex, uv);

  float aboveBeach = smoothstep(beachTop + 0.10, beachTop + 1.15, h);
  float flatEnough = 1.0 - smoothstep(1.30, 2.20, slope);
  float clearPath = 1.0;
  float grow = aboveBeach * flatEnough * clearPath * band;
  if (grow < 0.02) { gl_Position = vec4(2.0); return; }

  int id = gl_VertexID;
  float t = float(id / 2) / 6.0;
  float side = float(id % 2) * 2.0 - 1.0;
  float r = aI.z, r2 = aI.w;

  float clump = noise(p * 1.25), big = noise(p * 0.28 + 7.0);
  bool seed = r2 > 0.965;
  float L = (seed ? 1.35 : 1.0) * (0.45 + 0.65 * r) * (0.68 + 0.68 * clump) * (0.82 + 0.38 * big) * grow;

  float a = r2 * 6.2831853;
  vec2 flow = vec2(cos(noise(p * 0.24) * 5.0), sin(noise(p * 0.24) * 5.0));
  vec2 lean = normalize(vec2(cos(a), sin(a)) + flow * 0.85);
  vec2 W = uWindDir;

  float gust = noise(p * 0.15 - W * uTime * 1.4) * 0.75 + noise(p * 0.58 - W * uTime * 2.6) * 0.25;
  float prof = clamp(log(max((L - 0.67 * 0.5) / (0.13 * 0.5), 1.35)) / 1.6, 0.4, 1.4);
  float U = uWind * gust * 1.6 * prof;
  float Ca = U * U * pow(max(L, 0.08) / 0.46, 3.0);
  float drag = 0.8 * Ca / (1.0 + 0.6 * Ca) + 0.15 * U;
  float flutter = sin(uTime * (3.5 + 1.2 / max(L, 0.15)) + r * 40.0 + dot(p, W) * 2.0) * 0.07 * uWind * gust;
  vec2 bend = lean * (0.28 + 0.55 * r) + W * (drag * 0.65 + flutter);

  float crush = 0.0;
  for (int i = 0; i < 16; i++) {
    float age = uTime - uStep[i].z;
    if (uStep[i].w <= 0.0 || age < 0.0 || age > 14.0) continue;
    vec2 q = p - uStep[i].xy;
    float fall = 1.0 - smoothstep(0.15, 0.72, length(q));
    float A = fall * uStep[i].w * exp(-0.26 * age) * (1.0 + 0.25 * exp(-2.0 * age) * sin(11.0 * age));
    bend = mix(bend, normalize(q + 1e-4) * 0.98, clamp(A, 0.0, 1.0));
    crush = max(crush, A);
  }

  float k = min(length(bend), 0.98);
  vec2 dir = bend / max(length(bend), 1e-4);
  vec3 P0 = vec3(p.x, h - 0.04, p.y);
  vec3 P2 = P0 + vec3(dir.x * k, sqrt(max(1.0 - k * k * 0.85, 0.04)) * (1.0 - 0.75 * clamp(crush, 0.0, 1.0)), dir.y * k) * L;
  vec3 P1 = P0 + vec3(dir.x * k * 0.15, 0.85 * (1.0 - 0.8 * clamp(crush, 0.0, 1.0)), dir.y * k * 0.15) * L;

  vec3 B = mix(mix(P0, P1, t), mix(P1, P2, t), t);
  vec3 T = normalize(mix(P1 - P0, P2 - P1, t));
  float d = (t * t * t * t - 4.0 * t * t * t + 6.0 * t * t) / 3.0;
  B.xz += W * d * flutter * L * 0.5;

  vec2 view = normalize(toB + 1e-4);
  vec2 s2 = normalize(mix(vec2(-dir.y, dir.x), vec2(-view.y, view.x), 0.55));
  vec3 S = vec3(s2.x, 0.0, s2.y);

  float width = (0.0055 + 0.0035 * r2) * uWidthMul * max(1.0, pow(dist / 5.5, 0.9));
  if (seed) width *= t > 0.7 ? 2.2 : 0.35;
  B += S * side * width * (1.0 - t * t);

  vec3 N = normalize(cross(S, T));
  if (dot(N, uCam - B) < 0.0) N = -N;
  vN = normalize(N + S * side * 0.35);
  vTerrN = normalize(vec3(-landInfo.g, 1.0, -landInfo.b));
  vT3 = T; vW = B; vT = t; vR = seed ? 2.0 : r; vP = patches(p);
  vRockAO = 1.0 - meta.r * 0.55;
  gl_Position = uVP * vec4(B, 1.0);
}

// @PASS:FS
in vec3 vW, vN, vT3, vTerrN;
in float vT, vR, vP, vRockAO;
out vec4 o;

void main(){
  vec3 N = normalize(vN), TN = normalize(vTerrN), V = normalize(uCam - vW), T = normalize(vT3);
  float dist = length(uCam - vW);

  float sunY = uSun.y;
  float eveF = smoothstep(-0.07, 0.04, sunY) * (1.0 - smoothstep(0.06, 0.34, sunY));
  float nightF = 1.0 - smoothstep(-0.12, 0.04, sunY);
  bool useSun = sunY > -0.03;
  vec3 L = useSun ? normalize(uSun) : normalize(vec3(uMoon.x, max(uMoon.y, 0.14), uMoon.z));
  vec3 H = normalize(L + V);

  float bladeSh = shadow(vW, TN, L), slopeSh = smoothstep(-0.08, 0.28, dot(TN, L)), cldSh = cloudShadow(vW.xz, L);
  float directMask = bladeSh * slopeSh * cldSh;
  if (uHasTreeSh > 0.5) {
    vec3 ts = (uTreeLVP * vec4(vW, 1.0)).xyz * 0.5 + 0.5;
    if (all(greaterThan(ts, vec3(0.0))) && all(lessThan(ts, vec3(1.0))))
      directMask *= mix(0.18, 1.0, texture(uTreeSh, vec3(ts.xy, ts.z - 0.0015)));
  }

  vec3 alb = mix(uBase, mix(uMid, uTip, clamp(vR * 0.72 + vP * 0.35, 0.0, 1.0)), smoothstep(0.0, 0.88, vT));
  alb = mix(alb, vec3(0.24, 0.22, 0.04), (1.0 - vP) * 0.14 * vT);
  if (vR > 1.5) alb = mix(alb, vec3(0.42, 0.38, 0.16), smoothstep(0.55, 0.9, vT));
  alb *= 1.0 - uRain * 0.18;

  float luma = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(alb, vec3(luma * 0.82, luma * 0.96, luma * 1.08), nightF * 0.42);

  float baseAo = mix(0.28, 1.0, smoothstep(0.0, 0.78, vT));
  float ao = mix(baseAo, max(baseAo, 0.45), smoothstep(8.0, 28.0, dist)) * vRockAO;

  vec3 lightCol = useSun ? uSunCol * 3.15 : uMoonCol * 2.45;
  vec3 hemiAmb = mix(uGndAmb, uSkyAmb, clamp(TN.y * 0.5 + 0.5, 0.0, 1.0) * (0.45 + 0.55 * vT));

  float NdotL = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
  float backLit = pow(max(dot(V, -L), 0.0), 3.2) * (0.48 + 0.42 * eveF) + max(dot(-N, L), 0.0) * 0.35;
  vec3 sssTint = mix(vec3(0.75, 1.05, 0.28), vec3(1.18, 0.76, 0.24), eveF);

  float NH = max(dot(N, H), 0.0), rough = mix(0.38, 0.18, uRain), a2 = rough * rough * rough * rough;
  float den = NH * NH * (a2 - 1.0) + 1.0, D = a2 / (3.14159 * den * den);
  float F = 0.028 + 0.972 * pow(1.0 - max(dot(V, H), 0.0), 5.0), th = dot(T, H);
  float aniso = pow(max(0.0, 1.0 - th * th), mix(28.0, 56.0, uRain));

  vec3 direct = alb * (NdotL + backLit * sssTint * vT) * lightCol * directMask;
  vec3 specCol = lightCol * (min(D * F, 1.2) * 0.22 + aniso * 0.16) * directMask * vT * vT * (1.0 + uRain * 0.85);
  vec3 c = alb * hemiAmb * ao + direct * (0.38 + 0.62 * ao) + specCol + alb * vec3(0.55, 0.66, 0.98) * uFlash * (0.35 + 0.65 * vT);

  vec3 farCol = uMid * (hemiAmb * 0.85 + lightCol * slopeSh * cldSh * 0.45);
  c = mix(c, farCol, smoothstep(38.0, 175.0, dist) * 0.46);
  o = vec4(mix(c, uFogCol, (1.0 - exp(-max(dist - 35.0, 0.0) / 300.0)) * 0.45), 1.0);
}

// @PASS:DEPTH
#version 300 es
precision highp float;
void main(){}
