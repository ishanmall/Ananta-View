export function parseGrassShaders(src) {
  const get = tag => { const m = src.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  const common = get("COMMON");
  return { vs: common + "\n" + get("VS"), fs: common + "\n" + get("FS"), depthFs: get("DEPTH") };
}

export function getRingSpecs(isMobile) {
  return [
    [0.21, isMobile ? 14 : 16, 4.5, 0.0, isMobile ? 10.5 : 12.0, 1.0],
    [0.21, isMobile ? 30 : 34, 12.0, isMobile ? 8.5 : 9.5, isMobile ? 25.0 : 28.0, 1.35],
    [0.17, isMobile ? 64 : 74, 28.0, isMobile ? 20.0 : 22.0, isMobile ? 56.0 : 64.0, 1.85],
    [0.15, isMobile ? 140 : 164, 65.0, isMobile ? 46.0 : 52.0, isMobile ? 128.0 : 148.0, 2.55],
    [0.13, isMobile ? 300 : 360, 145.0, isMobile ? 108.0 : 124.0, isMobile ? 280.0 : 330.0, 3.4],
    [0.13, isMobile ? 620 : 720, 300.0, isMobile ? 240.0 : 280.0, isMobile ? 580.0 : 660.0, 4.6],
  ];
}

export function buildRingData(count, tileSize, seed) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    data[i * 4] = rand() * tileSize; data[i * 4 + 1] = rand() * tileSize;
    data[i * 4 + 2] = rand(); data[i * 4 + 3] = rand();
  }
  return data;
}

export function buildLightMatrix(lightDir, camPos) {
  const fl = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
  const F = [-lightDir[0] / fl, -lightDir[1] / fl, -lightDir[2] / fl];
  const l = Math.hypot(F[2], F[0]) || 1;
  const R = [-F[2] / l, 0, F[0] / l];
  const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const row = (a, k) => [...a.map(v => v / k), -dot3(a, camPos) / k];
  const rows = [row(R, 20), row(U, 20), row(F, 65), [0, 0, 0, 1]];
  return new Float32Array([0, 1, 2, 3].flatMap(c => rows.map(r => r[c])));
}
