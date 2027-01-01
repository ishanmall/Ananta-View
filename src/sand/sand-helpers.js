import { clamp, lerp } from "../sky/sky-helpers.js";

export const G = 9.81, TAU = 6.28318530718, RHO_P = 2650, RHO_A = 1.18, PATCH = 36;
const km = (k, s) => { const r = k / Math.max(s, 1e-4); return clamp(1 + r - Math.sqrt(r * r + 2 * r), 0.02, 0.98); };
const makeRng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

export function parseSandShaders(raw, simN, texelM, shSteps, skyCommon) {
  const s = raw
    .replace(/__SIM_N__/g, String(simN)).replace(/__TEXEL_M__/g, texelM.toFixed(5))
    .replace(/__TEXEL_2__/g, (2 * texelM).toFixed(5)).replace(/__SH_STEPS__/g, String(shSteps))
    .replace(/__SKY_COMMON__/g, skyCommon);
  const get = tag => { const m = s.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  return { FOOT_FS: get("FOOT_FS"), FOOT_NORM_FS: get("FOOT_NORM_FS"), LAND_VS: get("LAND_VS"), LAND_FS: get("LAND_FS"), SALT_VS: get("SALT_VS"), SALT_FS: get("SALT_FS") };
}

export function computeSandPhysics(st, rain) {
  const U = st.wind, d = st.grainUm * 1e-6, w = clamp(st.moisture + rain * 0.5, 0, 1), fe = st.ironPct;
  const u0 = Math.sqrt(0.0123 * (((RHO_P - RHO_A) / RHO_A) * G * d + 3e-4 / (RHO_A * d)));
  st.uStarT = u0 * Math.sqrt(1 + 1.21 * Math.pow(w * 100, 0.68));
  let z0 = d / 30, uS = (0.41 * U) / Math.log(10 / z0);
  for (let i = 0; i < 3; i++) { z0 = d / 30 + (0.012 * Math.max(0, uS * uS - st.uStarT * st.uStarT)) / (2 * G); uS = (0.41 * U) / Math.log(10 / Math.max(z0, 1e-6)); }
  st.uStar = uS;
  st.fluxKg = uS > st.uStarT ? 2.61 * (RHO_A / G) * (uS - st.uStarT) * (uS + st.uStarT) ** 2 : 0;
  st.fluxNorm = clamp(st.fluxKg / 0.14, 0, 1);
  st.rippleLambda = clamp(0.15 * Math.pow(st.grainUm / 250, 0.35) * Math.pow(1 + 0.45 * Math.max(0, uS / Math.max(st.uStarT, 0.05) - 1), 0.6), 0.1, 0.36);
  st.reposeDeg = clamp(32.6 + 6.8 * w * Math.exp(-0.9 * w) + 0.004 * (st.grainUm - 240), 30.5, 39.5);
  st.tanRepose = Math.tan((st.reposeDeg * Math.PI) / 180);
  st.roughSig = clamp(0.38 + 0.00045 * st.grainUm - 0.16 * w, 0.24, 0.72);
  const sG = Math.pow(240 / st.grainUm, 0.34), kQ = [0.012, 0.022, 0.048], kH = [0.055, 0.34, 0.88], kG = [0.032, 0.16, 0.72], coral = [0.89, 0.81, 0.64], warm = [0.78, 0.67, 0.48];
  for (let i = 0; i < 3; i++) {
    const kT = kQ[i] + fe * (0.45 * kH[i] + 0.55 * kG[i]);
    st.albedoLight[i] = lerp(km(kT * 0.7, sG * 1.25), coral[i], 0.45);
    st.albedoDark[i] = lerp(km(kT * 1.25, sG * 0.95), warm[i], 0.45);
  }
}

export function buildRadialMeshData(seg) {
  const rMin = 0.08, rMax = 1700, g = 1 + TAU / seg, rings = Math.ceil(Math.log(rMax / rMin) / Math.log(g)) + 1;
  const pos = new Float32Array((rings * seg + 1) * 3), idx = new Uint32Array((seg + (rings - 1) * seg * 2) * 3);
  let o = 3, k = 0;
  for (let j = 0; j < rings; j++) { const r = rMin * Math.pow(g, j); for (let i = 0; i < seg; i++) { const a = ((i + (j & 1) * 0.5) / seg) * TAU; pos[o++] = Math.cos(a) * r; pos[o++] = 0; pos[o++] = Math.sin(a) * r; } }
  for (let i = 0; i < seg; i++) { idx[k++] = 0; idx[k++] = 1 + ((i + 1) % seg); idx[k++] = 1 + i; }
  for (let j = 0; j < rings - 1; j++) { const a = 1 + j * seg, b = a + seg; for (let i = 0; i < seg; i++) { const i1 = (i + 1) % seg; if (j & 1) { idx[k++] = a + i; idx[k++] = b + i1; idx[k++] = b + i; idx[k++] = a + i; idx[k++] = a + i1; idx[k++] = b + i1; } else { idx[k++] = a + i; idx[k++] = a + i1; idx[k++] = b + i; idx[k++] = a + i1; idx[k++] = b + i1; idx[k++] = b + i; } } }
  return { pos, idx };
}

export function buildSaltParticlesData(n) { const rand = makeRng(4219), d = new Float32Array(n * 3); for (let i = 0; i < d.length; i++) d[i] = rand(); return d; }

