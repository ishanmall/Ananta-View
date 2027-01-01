export const G = 9.81;
export const TAU = Math.PI * 2;
export const CASCADES = [
  { L: 250.0, kMin: 0.0,  kMax: 0.28 },
  { L: 37.0,  kMin: 0.28, kMax: 1.75 },
  { L: 7.3,   kMin: 1.75, kMax: 60.0 },
];

export function parseSeaShaders(raw, N, isMob, skyCommon) {
  const s = raw
    .replace(/__N__/g, String(N)).replace(/__N_HALF__/g, String(N / 2))
    .replace(/__SP0__/g, (250 / N).toFixed(5)).replace(/__SP1__/g, (37 / N).toFixed(5)).replace(/__SP2__/g, (7.3 / N).toFixed(5))
    .replace(/__RT_REFL__/g, String(isMob ? 5 : 8)).replace(/__RT_SHAD__/g, String(isMob ? 4 : 7)).replace(/__RT_VOL__/g, String(isMob ? 2 : 4))
    .replace(/__DER0__/g, isMob ? "texture(uDer0,u0)" : "mix(texture(uDer0,u0),bspline(uDer0,u0),nearW)")
    .replace(/__DER1__/g, isMob ? "texture(uDer1,u1)" : "mix(texture(uDer1,u1),bspline(uDer1,u1),nearW)")
    .replace(/__DER2__/g, isMob ? "texture(uDer2,u2)" : "mix(texture(uDer2,u2),bspline(uDer2,u2),nearW)")
    .replace(/__SKY_COMMON__/g, skyCommon);
  const get = tag => { const m = s.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  return { SPEC: get("SPEC"), FFT: get("FFT"), ASM: get("ASM"), ENV: get("ENV"), VS: get("VS"), FS: get("FS") };
}

// Crystal-clear oceanic Beer-Lambert optics (low chlorophyll, high blue-green transmittance)
export function computeOptics(st) {
  const S = st.sal, T = st.temp, chl = Math.max(0.01, Math.min(3.0, st.chl)), clar = Math.max(0.2, Math.min(2.8, st.clarity));
  st.rho = 1000.0 + 0.78 * S - 0.16 * (T - 4.0);
  st.sigma = 0.07564 - 0.000148 * T + 0.000023 * S;
  st.nu = 1.05e-6;
  st.ior = 1.333 + 0.00018 * S - 0.00009 * (T - 20.0);
  st.whitecap = Math.min(0.18, Math.max(0.0002, 3.84e-6 * Math.pow(Math.max(st.wind, 0.5), 3.41)));

  const invC = 1.0 / clar;
  st.waterAbs[0] = (0.36 + 0.05 * chl) * invC;
  st.waterAbs[1] = (0.044 + 0.024 * chl) * invC;
  st.waterAbs[2] = (0.012 + 0.032 * chl) * invC;
  st.waterScat[0] = (0.0032 + 0.003 * chl) * (0.65 + 0.35 * clar);
  st.waterScat[1] = (0.0135 + 0.009 * chl) * (0.65 + 0.35 * clar);
  st.waterScat[2] = (0.0265 + 0.005 * chl) * (0.65 + 0.35 * clar);
  for (let i = 0; i < 3; i++) st.kd[i] = st.waterAbs[i] + st.waterScat[i];
}

export function buildSpectrumBuffers(st, N, windAngle) {
  const U = Math.max(st.wind, 1.2), fetch = 180000.0;
  const alpha = 0.076 * Math.pow((U * U) / (fetch * G), 0.22);
  const wp = 22.0 * Math.pow((G * G) / (U * fetch), 1.0 / 3.0);
  const sigRho = st.sigma / st.rho;
  const wx = Math.cos(windAngle), wz = Math.sin(windAngle);
  const swAngle = windAngle + 0.65, swx = Math.cos(swAngle), swz = Math.sin(swAngle);

  let s = 133791;
  const rand = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const gauss = () => { const r = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-6))), a = TAU * rand(); return [r * Math.cos(a), r * Math.sin(a)]; };

  const half = N >> 1;
  let totalVar = 0;
  const buffers = [];

  for (let c = 0; c < CASCADES.length; c++) {
    const { L, kMin, kMax } = CASCADES[c], dk = TAU / L;
    const h0 = new Float32Array(N * N * 2);
    for (let y = 0; y < N; y++) {
      const kz = (y - half) * dk;
      for (let x = 0; x < N; x++) {
        const kx = (x - half) * dk, kl = Math.hypot(kx, kz), idx = (y * N + x) * 2;
        if (kl < 1e-5 || kl < kMin || kl >= kMax) continue;
        const w = Math.sqrt((G * kl + sigRho * kl * kl * kl) * Math.tanh(Math.min(kl * st.depth, 25.0)));
        const dwdK = (G + 3.0 * sigRho * kl * kl) / (2.0 * Math.max(w, 1e-4));
        const sigmaJ = w <= wp ? 0.07 : 0.09;
        const rJ = Math.exp(-Math.pow(w - wp, 2) / (2.0 * sigmaJ * sigmaJ * wp * wp));
        const S = (alpha * G * G / Math.pow(Math.max(w, 0.05), 5)) * Math.exp(-1.25 * Math.pow(wp / Math.max(w, 0.05), 4)) * Math.pow(3.3, rJ);
        const cosT = (kx * wx + kz * wz) / kl;
        const dirWind = cosT > 0 ? Math.pow(cosT, 2.0) * 0.85 + 0.15 : 0.08 * Math.pow(-cosT, 2.0);
        const cosS = (kx * swx + kz * swz) / kl;
        const swellSpec = st.swell * st.swell * 28.0 * Math.exp(-Math.pow((kl - 0.055) / 0.028, 2)) * (cosS > 0 ? Math.pow(cosS, 8.0) : 0.0);
        const spec2D = Math.max(0.0, (S * dwdK / kl) * dirWind * 0.55 + swellSpec) * Math.exp(-kl * kl * 0.00025);
        const amp = Math.sqrt(2.0 * spec2D * dk * dk) * 0.70710678;
        const [g1, g2] = gauss();
        h0[idx] = g1 * amp; h0[idx + 1] = g2 * amp;
        totalVar += amp * amp;
      }
    }
    const out = new Float32Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      const ny = (N - y) & (N - 1);
      for (let x = 0; x < N; x++) {
        const nx = (N - x) & (N - 1), i = (y * N + x) * 2, ni = (ny * N + nx) * 2, o = (y * N + x) * 4;
        out[o] = h0[i]; out[o + 1] = h0[i + 1]; out[o + 2] = h0[ni]; out[o + 3] = -h0[ni + 1];
      }
    }
    buffers.push(out);
  }
  st.hs = 4.0 * Math.sqrt(Math.max(totalVar, 0.0));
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
