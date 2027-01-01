export const G = 9.81;
export const TAU = Math.PI * 2;
export const CASCADES = [
  { L: 250, kMin: 0, kMax: (TAU * 6) / 37 },
  { L: 37, kMin: (TAU * 6) / 37, kMax: (TAU * 6) / 7.3 },
  { L: 7.3, kMin: (TAU * 6) / 7.3, kMax: 1e9 },
];

export const makeRng = seed => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

const peakShape = (w, wp, g) => { const s = w <= wp ? 0.07 : 0.09; return (Math.exp(-1.25 * (wp / w) ** 4) * g ** Math.exp(-((w - wp) ** 2) / (2 * s * s * wp * wp))) / w ** 5; };
const jonswap = (w, U, F) => 0.076 * ((U * U) / (F * G)) ** 0.22 * G * G * peakShape(w, 22 * ((G * G) / (U * F)) ** (1 / 3), 3.3);
const spread = (th, w, wp, s) => {
  th = Math.atan2(Math.sin(th), Math.cos(th));
  if (s) return Math.sqrt(s / Math.PI) * 0.5 * (1 + 1 / (8 * s)) * Math.abs(Math.cos(th / 2)) ** (2 * s);
  const r = w / wp, b = Math.max(r < 0.95 ? 2.61 * r ** 1.3 : r < 1.6 ? 2.28 * r ** -1.3 : 10 ** (-0.4 + 0.8393 * Math.exp(-0.567 * Math.log(r * r))), 0.1);
  return b / (2 * Math.tanh(b * Math.PI)) / Math.cosh(b * th) ** 2;
};
const SWELL_WP = TAU / Math.sqrt((TAU * 75) / G);
let SWELL_M0 = 0; for (let w = 0.05; w < 12; w += 0.005) SWELL_M0 += peakShape(w, SWELL_WP, 6) * 0.005;

export function parseSeaShaders(raw, N, isMob, skyCommon) {
  const s = raw
    .replace(/__N__/g, String(N)).replace(/__N_HALF__/g, String(N / 2))
    .replace(/__SP0__/g, (500 / N).toFixed(5)).replace(/__SP1__/g, (74 / N).toFixed(5)).replace(/__SP2__/g, (14.6 / N).toFixed(5))
    .replace(/__RT_REFL__/g, String(isMob ? 4 : 8)).replace(/__RT_SHAD__/g, String(isMob ? 3 : 6)).replace(/__RT_VOL__/g, String(isMob ? 2 : 4))
    .replace(/__DER0__/g, isMob ? "texture(uDer0,u0)" : "mix(texture(uDer0,u0),bspline(uDer0,u0),nearW)")
    .replace(/__DER1__/g, isMob ? "texture(uDer1,u1)" : "mix(texture(uDer1,u1),bspline(uDer1,u1),nearW)")
    .replace(/__DER2__/g, isMob ? "texture(uDer2,u2)" : "mix(texture(uDer2,u2),bspline(uDer2,u2),nearW)")
    .replace(/__SKY_COMMON__/g, skyCommon);
  const get = tag => { const m = s.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  return { SPEC: get("SPEC"), FFT: get("FFT"), ASM: get("ASM"), ENV: get("ENV"), VS: get("VS"), FS: get("FS") };
}

export function computeOptics(st) {
  const S = st.sal, T = st.temp, C = st.chl, cl = st.clarity, inv = 1 / Math.max(cl, 0.15);
  st.rho = 999.842594 + 6.793952e-2 * T - 9.09529e-3 * T * T + 1.001685e-4 * T ** 3 + (0.824493 - 4.0899e-3 * T + 7.6438e-5 * T * T) * S + (-5.72466e-3 + 1.0227e-4 * T) * S ** 1.5 + 4.8314e-4 * S * S;
  st.sigma = (0.075797 - 1.477e-4 * T - 2.37e-7 * T * T) * (1 + 3.766e-4 * S + 2.347e-6 * S * T);
  st.nu = ((4.2844e-5 + 1 / (0.157 * (T + 64.993) ** 2 - 91.296)) * (1 + (1.541 + 1.998e-2 * T) * 1e-3 * S + (7.974 - 7.561e-2 * T) * 1e-6 * S * S)) / st.rho;
  st.ior = 1.31405 + (1.779e-4 - 1.05e-6 * T + 1.6e-8 * T * T) * S - 2.02e-6 * T * T + (15.868 + 0.01155 * S - 0.00423 * T) / 550;
  const aw = [0.43 * inv ** 0.65, 0.065 * inv ** 0.78, 0.021 * inv ** 0.72], bw = [0.005 * (0.7 + 0.3 * cl), 0.018 * (0.72 + 0.28 * cl), 0.028 * (0.72 + 0.28 * cl)], aph = [0.018 * C ** 0.68, 0.012 * C ** 0.72, 0.055 * C ** 0.63];
  [650, 550, 460].forEach((lam, i) => { st.waterAbs[i] = aw[i] + aph[i] + 0.012 * C ** 0.65 * Math.exp(-0.014 * (lam - 440)); st.waterScat[i] = bw[i] + 0.3 * C ** 0.62 * 0.0028 * (550 / lam) ** 0.4; st.kd[i] = st.waterAbs[i] + st.waterScat[i]; });
}

export function buildSpectrumBuffers(st, N, wd) {
  const U = Math.max(st.wind, 0.5), F = 75000, h = st.depth, sr = st.sigma / st.rho, wp = 22 * ((G * G) / (U * F)) ** (1 / 3), swell = (st.swell * st.swell) / 16 / SWELL_M0;
  const rand = makeRng(1337), xi = new Float32Array(N * N * 2), amp = new Float32Array(N * N);
  let m0 = 0;
  const buffers = CASCADES.map(({ L, kMin, kMax }) => {
    const dk = TAU / L, out = new Float32Array(N * N * 4);
    for (let i = 0; i < N * N; i++) { const r = Math.sqrt(-2 * Math.log(Math.max(1e-7, rand()))), a = TAU * rand(); xi[2 * i] = r * Math.cos(a); xi[2 * i + 1] = r * Math.sin(a); }
    amp.fill(0);
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const kx = (x - N / 2) * dk, kz = (z - N / 2) * dk, k = Math.hypot(kx, kz); if (k < kMin || k >= kMax || k < 1e-6) continue;
      const th = Math.tanh(Math.min(k * h, 25)), w = Math.sqrt((G * k + sr * k ** 3) * th), dwdk = ((G + 3 * sr * k * k) * th + (G * k + sr * k ** 3) * h * (1 - th * th)) / (2 * w), ang = Math.atan2(kz, kx);
      let S = jonswap(w, U, F) * spread(ang - wd, w, wp, 0); if (swell > 0) S += swell * peakShape(w, SWELL_WP, 6) * spread(ang - wd - 0.38, w, SWELL_WP, 24);
      const e = ((S * dwdk) / k) * Math.exp(-k * k * 1.6e-5 - 4 * st.nu * k * k) * dk * dk; amp[z * N + x] = Math.sqrt(e / 2); m0 += e;
    }
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const i = z * N + x, j = ((N - z) % N) * N + ((N - x) % N), a = amp[i] * Math.SQRT1_2, b = amp[j] * Math.SQRT1_2; out.set([xi[2 * i] * a, xi[2 * i + 1] * a, xi[2 * j] * b, -xi[2 * j + 1] * b], 4 * i); }
    return out;
  });
  st.hs = 4 * Math.sqrt(m0); st.whitecap = 2.95e-6 * U ** 3.52;
  return buffers;
}

export function buildOceanMeshData(seg) {
  const g = 1 + TAU / seg, rings = Math.ceil(Math.log(22000 / 0.1) / Math.log(g)) + 1;
  const pos = new Float32Array((rings * seg + 1) * 3), idx = [];
  for (let j = 0, o = 3; j < rings; j++) { const r = 0.1 * g ** j; for (let i = 0; i < seg; i++, o += 3) { const a = ((i + (j & 1) * 0.5) / seg) * TAU; pos[o] = Math.cos(a) * r; pos[o + 2] = Math.sin(a) * r; } }
  for (let i = 0; i < seg; i++) idx.push(0, 1 + ((i + 1) % seg), 1 + i);
  for (let j = 0; j < rings - 1; j++) { const a = 1 + j * seg, b = a + seg; for (let i = 0; i < seg; i++) { const k = (i + 1) % seg; if (j & 1) idx.push(a + i, b + k, b + i, a + i, a + k, b + k); else idx.push(a + i, a + k, b + i, a + k, b + k, b + i); } }
  return { pos, idx: new Uint32Array(idx) };
}
