export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const makeRng = (seed) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
export class Noise2D {
  constructor(seed = 1) {
    const r = makeRng(seed), p = new Uint8Array(256); this.perm = new Uint8Array(512);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0, t = p[i]; p[i] = p[j]; p[j] = t; }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }
  n(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const X = xi & 255, Y = yi & 255, pm = this.perm, g = (h, a, b) => (h & 1 ? -a : a) + (h & 2 ? -b : b);
    return lerp(lerp(g(pm[pm[X] + Y], xf, yf), g(pm[pm[X + 1] + Y], xf - 1, yf), u), lerp(g(pm[pm[X] + Y + 1], xf, yf - 1), g(pm[pm[X + 1] + Y + 1], xf - 1, yf - 1), u), v);
  }
}

export const TAU = Math.PI * 2, DEFAULT_SEED = 7311, STEP_VARIANTS = 6, LAND_VARIANTS = 3, RUSTLE_LAG = 0.35;
export const CICADA_LOOPS = [13.37, 11.73, 14.91], CRICKET_LOOPS = [16.41, 13.93], WET_LEVELS = [0, 0.5, 1], RUSTLE_LOOPS = [9.31, 10.69];
export const RUMBLE_LOOP = 12.71, CASCADE_LOOP = 9.83, SPRAY_LOOP = 7.87, BABBLE_LOOP = 11.13, WASH_LOOP = 12.07;
const JOG_SPEED = 3.10, JUMP_SPEED = 3.05, CTL_DT = 1 / 20, SMOOTH = 0.12, HORIZON = 1.5, MAX_VOICES = 16;
const LV = { master: 0.75, cicada: 0.14, crickets: 0.10, insectEvent: 0.16, birds: 0.28, wash: 0.12, rustle: 0.18, falls: 0.42, brook: 0.26, steps: 0.34, land: 0.48 };
const airCut = (d) => clamp(18000 * Math.exp(-d * 0.018), 800, 18000);

export const dbToGain = (db) => Math.pow(10, db / 20);
export const rrange = (rng, a, b) => a + rng() * (b - a);
export const expRand = (rng, mean) => -Math.log(1 - rng()) * mean;

export function biquad(kind, sr, f0, Q = 0.707, dbGain = 0) {
  const A = Math.pow(10, dbGain / 40), w0 = TAU * Math.min(f0, sr * 0.47) / sr, cw = Math.cos(w0), al = Math.sin(w0) / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (kind === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (kind === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (kind === 'bandpass') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (kind === 'peaking') { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  else throw new Error('biquad: ' + kind);
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const step = (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  return { step, process(buf) { for (let i = 0; i < buf.length; i++) buf[i] = step(buf[i]); return buf; } };
}

export function makePink(rng) {
  let b0 = 0, b1 = 0, b2 = 0;
  return () => { const w = rng() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; return (b0 + b1 + b2 + w * 0.1848) * 0.18; };
}

export function normalize(buf, peak = 0.9) {
  let m = 0; for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > m) m = a; }
  if (m > 1e-9) { const k = peak / m; for (let i = 0; i < buf.length; i++) buf[i] *= k; }
  return buf;
}

export function loopify(buf, sr, fadeSec = 0.08) {
  const F = Math.min(buf.length >> 1, Math.round(fadeSec * sr)), N = buf.length - F, out = new Float32Array(N);
  out.set(buf.subarray(0, N));
  for (let i = 0; i < F; i++) { const w = (i + 1) / (F + 1); out[i] = buf[i] * Math.sin(w * Math.PI / 2) + buf[N + i] * Math.cos(w * Math.PI / 2); }
  return out;
}

export function makeGesture(seed) { const n = new Noise2D(seed); return (t, k = 0) => n.n(t, k * 17.31 + 5.7); }

export function renderCicadaBed(sr, seed, seconds, colony = 0) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), fc = [5600, 4300, 6600][colony % 3] * rrange(rng, 0.96, 1.04);
  const bp1 = biquad('bandpass', sr, fc, 1.3), bp2 = biquad('bandpass', sr, fc * 0.72, 2.0), rough = biquad('bandpass', sr, rrange(rng, 155, 215), 2.4);
  for (let i = 0; i < n; i++) { const w = rng() * 2 - 1; out[i] = (bp1.step(w) + 0.45 * bp2.step(w)) * (0.65 + 0.35 * clamp(rough.step(rng() * 2 - 1) * 3.2, -1, 1)); }
  return loopify(normalize(out), sr);
}

export function renderCricketBed(sr, seed, seconds) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), trs = [];
  for (let k = 0; k < 4; k++) trs.push({ f: rrange(rng, 3900, 4900), pr: rrange(rng, 22, 38), duty: rrange(rng, 0.45, 0.65), ph: rng() * TAU, pp: rng(), vibR: rrange(rng, 0.13, 0.37), vibD: rrange(rng, 8, 26), amp: rrange(rng, 0.4, 1.0) });
  for (let i = 0; i < n; i++) {
    const t = i / sr; let s = 0;
    for (const tr of trs) { tr.pp += tr.pr / sr; const x = tr.pp % 1, g = x < tr.duty ? 0.5 - 0.5 * Math.cos(TAU * x / tr.duty) : 0; tr.ph += TAU * (tr.f + tr.vibD * Math.sin(TAU * tr.vibR * t)) / sr; s += Math.sin(tr.ph) * g * tr.amp; }
    out[i] = s;
  }
  return loopify(normalize(out), sr);
}

export function renderKatydid(sr, seed) {
  const rng = makeRng(seed), rasps = 2 + Math.floor(rng() * 4), durs = [], gaps = []; let total = 0.02;
  for (let k = 0; k < rasps; k++) { durs.push(rrange(rng, 0.035, 0.06)); gaps.push(rrange(rng, 0.055, 0.095)); total += durs[k] + gaps[k]; }
  const out = new Float32Array(Math.round((total + 0.05) * sr)), hp = biquad('highpass', sr, 4500, 0.8), car = rrange(rng, 850, 1250);
  let t0 = 0.02;
  for (let k = 0; k < rasps; k++) {
    const i0 = Math.round(t0 * sr), nn = Math.round(durs[k] * sr);
    for (let i = 0; i < nn; i++) { const u = i / nn; out[i0 + i] += hp.step(rng() * 2 - 1) * Math.sin(TAU * car * (i / sr)) * Math.min(1, u * 12) * Math.exp(-u * 3.2); }
    t0 += durs[k] + gaps[k];
  }
  return normalize(out);
}

export function renderCricketChirp(sr, seed) {
  const rng = makeRng(seed), pulses = 3 + (rng() < 0.4 ? 1 : 0), f = rrange(rng, 4300, 4900), pd = rrange(rng, 0.02, 0.028), gap = rrange(rng, 0.016, 0.022);
  const out = new Float32Array(Math.round(((pd + gap) * pulses + 0.04) * sr)); let ph = 0;
  for (let k = 0; k < pulses; k++) {
    const i0 = Math.round(k * (pd + gap) * sr), nn = Math.round(pd * sr);
    for (let i = 0; i < nn; i++) { ph += TAU * f / sr; out[i0 + i] += Math.sin(ph) * (0.5 - 0.5 * Math.cos(TAU * i / nn)); }
  }
  return normalize(out);
}

export function makeInsectEvents(seed) {
  const rng = makeRng(seed); let t = expRand(rng, 3);
  return { next() { const ev = { time: t, kind: rng() < 0.45 ? 'katydid' : 'chirp', variant: (rng() * 3) | 0, az: rng() * TAU, dist: rrange(rng, 4, 22), elev: rrange(rng, 0.4, 5), gain: rrange(rng, 0.4, 1.0), rate: rrange(rng, 0.92, 1.08) }; t += expRand(rng, 5.5); return ev; } };
}
export const cicadaSwell = (g, t, c) => 0.25 + 0.75 * Math.pow(clamp(0.5 + 0.5 * g(t * [0.087, 0.061, 0.043][c % 3], 10 + c), 0, 1), 1.4);
export const cricketGate = (g, t, k) => smoothstep(-0.35, 0.05, g(t * 0.05 + k * 9.1, 30 + k));

const env = (u, atk, rel) => smoothstep(0, atk, u) * smoothstep(1, 1 - rel, u);
function addTone(out, sr, t0, dur, fFn, aFn, partials) {
  const i0 = Math.round(t0 * sr), n = Math.round(dur * sr); let ph = 0;
  for (let i = 0; i < n && i0 + i < out.length; i++) {
    const u = i / n; ph += TAU * fFn(u) / sr; let s = 0;
    for (let k = 0; k < partials.length; k++) s += partials[k][1] * Math.sin(ph * partials[k][0]);
    out[i0 + i] += s * aFn(u);
  }
}

const BIRD_RENDER = {
  whistler(sr, rng) {
    const notes = 2 + ((rng() * 2.4) | 0), plan = []; let t = 0.03, f0 = 2350 * rrange(rng, 0.94, 1.06);
    for (let k = 0; k < notes; k++) { const dur = rrange(rng, 0.34, 0.5); plan.push({ t, dur, f: f0 * Math.pow(0.955, k) }); t += dur + rrange(rng, 0.24, 0.45); }
    const out = new Float32Array(Math.round((t + 0.1) * sr));
    for (const nt of plan) { const vr = rrange(rng, 5.4, 7.2); addTone(out, sr, nt.t, nt.dur, (u) => nt.f * (1 - 0.2 * u) * (1 + 0.007 * Math.sin(TAU * vr * u * nt.dur)), (u) => env(u, 0.18, 0.3), [[1, 1], [2, 0.05]]); }
    return out;
  },
  hooter(sr, rng) {
    const f0 = rrange(rng, 520, 600), dur = rrange(rng, 0.26, 0.32), gap = rrange(rng, 0.18, 0.26), out = new Float32Array(Math.round((2 * dur + gap + 0.12) * sr));
    for (let k = 0; k < 2; k++) addTone(out, sr, 0.02 + k * (dur + gap), dur, (u) => f0 * (1 - 0.13 * u) * (k ? 0.97 : 1), (u) => env(u, 0.28, 0.35), [[1, 1], [2, 0.13], [3, 0.03]]);
    return out;
  },
  chirper(sr, rng) {
    const chirps = 2 + (rng() < 0.4 ? 1 : 0), dur = rrange(rng, 0.055, 0.075), gap = rrange(rng, 0.08, 0.13), f0 = rrange(rng, 1700, 2000), out = new Float32Array(Math.round((chirps * (dur + gap) + 0.08) * sr));
    for (let k = 0; k < chirps; k++) addTone(out, sr, 0.01 + k * (dur + gap), dur, (u) => f0 * Math.pow(2, u * rrange(rng, 0.85, 1.05)), (u) => env(u, 0.1, 0.25), [[1, 1], [2, 0.22]]);
    return out;
  },
  trill(sr, rng) {
    const dur = rrange(rng, 0.7, 1.1), fc = rrange(rng, 2700, 3100), fr = rrange(rng, 20, 27), depth = rrange(rng, 320, 420), out = new Float32Array(Math.round((dur + 0.1) * sr));
    addTone(out, sr, 0.02, dur, (u) => fc + depth * Math.sin(TAU * fr * u * dur), (u) => env(u, 0.12, 0.3) * (0.62 + 0.38 * Math.sin(TAU * fr * u * dur - Math.PI / 2)), [[1, 1], [2, 0.08]]);
    return out;
  },
  screech(sr, rng) {
    const calls = 2 + (rng() < 0.3 ? 1 : 0), dur = rrange(rng, 0.2, 0.26), gap = rrange(rng, 0.12, 0.2), f0 = rrange(rng, 980, 1180), out = new Float32Array(Math.round((calls * (dur + gap) + 0.1) * sr)), partials = [], bp = biquad('bandpass', sr, 2800, 1.0);
    for (let h = 1; h <= 6; h++) partials.push([h, 1 / Math.pow(h, 0.8)]);
    for (let k = 0; k < calls; k++) {
      const t0 = 0.02 + k * (dur + gap);
      addTone(out, sr, t0, dur, (u) => f0 * (1 - 0.08 * u), (u) => env(u, 0.07, 0.2) * (0.7 + 0.3 * Math.sin(TAU * 105 * u * dur)) * 0.55, partials);
      const i0 = Math.round(t0 * sr), nn = Math.round(dur * sr);
      for (let i = 0; i < nn && i0 + i < out.length; i++) out[i0 + i] += bp.step(rng() * 2 - 1) * env(i / nn, 0.07, 0.2) * 0.5;
    }
    return out;
  },
};

export const SPECIES = {
  whistler: { meanQuiet: 42, bout: [2, 4], callGap: [2.2, 5.5], dist: [10, 32], elev: [4, 12], gain: 0.85, weight: () => 1 },
  hooter:   { meanQuiet: 55, bout: [3, 6], callGap: [1.6, 3.4], dist: [12, 38], elev: [2, 8],  gain: 0.95, weight: (t) => 1 - 0.6 * smoothstep(0.7, 0.95, t) },
  chirper:  { meanQuiet: 26, bout: [2, 5], callGap: [1.2, 3.0], dist: [5, 18],  elev: [1, 5],  gain: 0.6,  weight: (t) => 0.55 + 0.45 * smoothstep(0.3, 0.8, t) },
  trill:    { meanQuiet: 34, bout: [1, 3], callGap: [3.0, 6.0], dist: [8, 26],  elev: [2, 9],  gain: 0.7,  weight: () => 1 },
  screech:  { meanQuiet: 95, bout: [2, 3], callGap: [1.0, 2.2], dist: [35, 75], elev: [10, 25], gain: 1.0, weight: (t) => 0.35 + 0.65 * smoothstep(0.55, 0.9, t) },
};

export const renderBirdCall = (sr, species, seed) => normalize(BIRD_RENDER[species](sr, makeRng(seed)));

export function makeBirdScheduler(seed, densityScale = 1) {
  const rng = makeRng(seed), names = Object.keys(SPECIES); let boutSeq = 0;
  const state = names.map((name) => ({ name, tNext: expRand(rng, SPECIES[name].meanQuiet * densityScale * 0.5), boutLeft: 0, bout: -1, az: 0, dist: 0, elev: 0 }));
  return {
    next(trailT = 0) {
      let s = state[0]; for (const c of state) if (c.tNext < s.tNext) s = c;
      const sp = SPECIES[s.name];
      if (s.boutLeft <= 0) {
        if (rng() > sp.weight(trailT)) { s.tNext += expRand(rng, sp.meanQuiet * densityScale * 0.6); return this.next(trailT); }
        s.boutLeft = sp.bout[0] + Math.floor(rng() * (sp.bout[1] - sp.bout[0] + 1));
        s.bout = boutSeq++; s.az = rng() * TAU; s.dist = rrange(rng, sp.dist[0], sp.dist[1]); s.elev = rrange(rng, sp.elev[0], sp.elev[1]);
      }
      const ev = { time: s.tNext, species: s.name, bout: s.bout, variant: (rng() * 3) | 0, az: s.az, dist: s.dist, elev: s.elev, gain: sp.gain * rrange(rng, 0.85, 1.0), rate: rrange(rng, 0.96, 1.04) };
      s.boutLeft--; s.tNext += s.boutLeft > 0 ? rrange(rng, sp.callGap[0], sp.callGap[1]) : expRand(rng, sp.meanQuiet * densityScale);
      return ev;
    },
  };
}

const churn = (sr, rng, rate, depth) => { const lp = biquad('lowpass', sr, rate, 0.707); return () => 1 - depth + depth * clamp(0.5 + lp.step((rng() * 2 - 1) * 6), 0, 1); };

export function renderRumble(sr, seed, seconds = RUMBLE_LOOP) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), lp1 = biquad('lowpass', sr, 110, 0.707), lp2 = biquad('lowpass', sr, 160, 0.707), pk = biquad('peaking', sr, 45, 1.0, 6), hp = biquad('highpass', sr, 20, 0.707), am = churn(sr, rng, 0.9, 0.3);
  for (let i = 0; i < n; i++) out[i] = hp.step(pk.step(lp2.step(lp1.step(rng() * 2 - 1)))) * am();
  return loopify(normalize(out), sr, 0.15);
}

export function renderCascade(sr, seed, seconds = CASCADE_LOOP) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), pink = makePink(rng), hp = biquad('highpass', sr, 240, 0.707), lp = biquad('lowpass', sr, 3200, 0.707), am = churn(sr, rng, 2.6, 0.22);
  for (let i = 0; i < n; i++) out[i] = lp.step(hp.step(pink())) * am();
  return loopify(normalize(out), sr);
}

export function renderSpray(sr, seed, seconds = SPRAY_LOOP) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), hp = biquad('highpass', sr, 3500, 0.707), am = churn(sr, rng, 9, 0.25);
  for (let i = 0; i < n; i++) out[i] = hp.step(rng() * 2 - 1) * am();
  return loopify(normalize(out), sr);
}

export function renderBabble(sr, seed, seconds = BABBLE_LOOP) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n); let t = 0;
  while (t < seconds) {
    t += expRand(rng, 1 / 90);
    const f0 = 350 * Math.exp(rng() * Math.log(1800 / 350)), tau = rrange(rng, 0.008, 0.025), amp = Math.pow(400 / f0, 0.5) * rrange(rng, 0.4, 1.0) * (rng() < 0.5 ? -1 : 1), i0 = Math.round(t * sr), nn = Math.round(tau * 5 * sr); let ph = TAU * rng();
    for (let i = 0; i < nn; i++) { const tt = i / sr; ph += TAU * f0 * (1 + 0.5 * (tt / (tau * 5))) / sr; out[(i0 + i) % n] += Math.sin(ph) * Math.exp(-tt / tau) * amp; }
  }
  const pink = makePink(rng), bp = biquad('bandpass', sr, 900, 0.8); normalize(out, 0.85);
  for (let i = 0; i < n; i++) out[i] += bp.step(pink()) * 0.18;
  return loopify(normalize(out), sr);
}

export const fallsBalance = (d) => ({ rumble: 1, cascade: 34 / (34 + d), spray: Math.pow(clamp(1 - d / 50, 0, 1), 1.6) });

export function renderRustle(sr, seed, seconds) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), bp = biquad('bandpass', sr, rrange(rng, 2600, 3400), 0.35), gateLp = biquad('lowpass', sr, rrange(rng, 32, 48), 0.707);
  for (let i = 0; i < n; i++) { const g = Math.max(0, gateLp.step((rng() * 2 - 1) * 8)); out[i] = bp.step(rng() * 2 - 1) * (0.25 + 0.75 * Math.min(1, g * g * 3)); }
  return loopify(normalize(out), sr);
}

export function renderWash(sr, seed, seconds = WASH_LOOP) {
  const rng = makeRng(seed), n = Math.round(seconds * sr), out = new Float32Array(n), pink = makePink(rng), lp = biquad('lowpass', sr, 350, 0.707);
  for (let i = 0; i < n; i++) out[i] = lp.step(pink());
  return loopify(normalize(out), sr, 0.15);
}

export const gustEnvelope = (g, t) => clamp(0.5 + 0.62 * (0.55 * g(t * 0.045, 51) + 0.45 * g(t * 0.21, 52)), 0, 1);
export const washGain = (g) => 0.35 + 0.65 * g;
export const rustleGain = (g) => Math.pow(smoothstep(0.36, 0.92, g), 1.5);

export function renderFootstep(sr, seed, wetness) {
  const rng = makeRng(seed), w = clamp(wetness, 0, 1), n = Math.round(0.32 * sr), out = new Float32Array(n), f0 = rrange(rng, 58, 72) * (1 - 0.2 * w), thumpN = Math.round(0.09 * sr); let ph = 0;
  for (let i = 0; i < thumpN; i++) { const u = i / thumpN; ph += TAU * f0 * (1 - 0.35 * u) / sr; out[i] += Math.sin(ph) * Math.exp(-u * 5.5) * 0.85; }
  const crackles = Math.round(lerp(26, 9, w)), lpWet = biquad('lowpass', sr, lerp(9000, 1400, w), 0.707);
  for (let c = 0; c < crackles; c++) {
    const i0 = Math.round(((rng() < 0.62 ? 0 : 0.09) + Math.pow(rng(), 1.6) * 0.06) * sr), nn = Math.round(rrange(rng, 0.0015, 0.005) * sr), bp = biquad('bandpass', sr, rrange(rng, 900, 4200), 2.2), a = Math.pow(rng(), 2) * lerp(1, 0.5, w);
    for (let i = 0; i < nn && i0 + i < n; i++) out[i0 + i] += bp.step(rng() * 2 - 1) * a * (1 - i / nn);
  }
  if (w > 0.05) {
    for (let c = 0, ch = 2 + ((rng() * 3) | 0); c < ch; c++) {
      const i0 = Math.round(rrange(rng, 0.05, 0.16) * sr), fS = rrange(rng, 380, 560), tau = rrange(rng, 0.03, 0.07), nn = Math.round(tau * 4 * sr); let p2 = TAU * rng();
      for (let i = 0; i < nn && i0 + i < n; i++) { const tt = i / sr; p2 += TAU * fS * (1 - 0.6 * (tt / (tau * 4))) / sr; out[i0 + i] += Math.sin(p2) * Math.exp(-tt / tau) * 0.5 * w; }
    }
    const slap = biquad('bandpass', sr, 550, 0.9), slapN = Math.round(0.12 * sr);
    for (let i = 0; i < slapN; i++) out[i] += slap.step(rng() * 2 - 1) * Math.exp(-(i / slapN) * 4) * 0.4 * w;
  }
  lpWet.process(out); biquad('highpass', sr, 26, 0.707).process(out);
  return normalize(out);
}

export function renderLanding(sr, seed, wetness) {
  const rng = makeRng(seed), w = clamp(wetness, 0, 1), n = Math.round(0.46 * sr), out = new Float32Array(n);
  const foot = (i0, f0, amp) => {
    let ph = 0; const nn = Math.round(0.22 * sr);
    for (let i = 0; i < nn && i0 + i < n; i++) { const u = i / nn; ph += TAU * f0 * (1 - 0.45 * u) / sr; out[i0 + i] += Math.sin(ph) * Math.exp(-u * 4.2) * amp; }
    const cl = biquad('lowpass', sr, rrange(rng, 1400, 2400), 0.8), cn = Math.round(0.03 * sr);
    for (let i = 0; i < cn && i0 + i < n; i++) out[i0 + i] += cl.step(rng() * 2 - 1) * Math.exp(-(i / cn) * 7) * amp * 0.5;
  };
  const lead = rrange(rng, 40, 52) * (1 - 0.18 * w);
  foot(0, lead, 0.9); foot(Math.round(rrange(rng, 0.014, 0.036) * sr), lead * rrange(rng, 1.04, 1.16), 0.72);
  const scatter = Math.round(lerp(44, 16, w)), lpWet = biquad('lowpass', sr, lerp(8000, 1300, w), 0.707);
  for (let c = 0; c < scatter; c++) {
    const t0 = Math.pow(rng(), 1.9) * 0.28, i0 = Math.round(t0 * sr), nn = Math.round(rrange(rng, 0.0015, 0.006) * sr), bp = biquad('bandpass', sr, rrange(rng, 800, 4600), 2.2), a = Math.pow(rng(), 2) * lerp(1, 0.45, w) * (1 - t0 / 0.34);
    for (let i = 0; i < nn && i0 + i < n; i++) out[i0 + i] += bp.step(rng() * 2 - 1) * a * (1 - i / nn);
  }
  if (w > 0.05) {
    const slap = biquad('bandpass', sr, rrange(rng, 420, 620), 0.8), slapN = Math.round(0.20 * sr);
    for (let i = 0; i < slapN && i < n; i++) out[i] += slap.step(rng() * 2 - 1) * Math.exp(-(i / slapN) * 3.2) * 0.62 * w;
    const i0 = Math.round(rrange(rng, 0.03, 0.08) * sr), fS = rrange(rng, 300, 430), tau = rrange(rng, 0.05, 0.09), nn = Math.round(tau * 4 * sr); let p2 = TAU * rng();
    for (let i = 0; i < nn && i0 + i < n; i++) { const tt = i / sr; p2 += TAU * fS * (1 - 0.6 * (tt / (tau * 4))) / sr; out[i0 + i] += Math.sin(p2) * Math.exp(-tt / tau) * 0.45 * w; }
  }
  lpWet.process(out); biquad('highpass', sr, 24, 0.707).process(out);
  return normalize(out);
}

export function bankJobs(sr, seed = DEFAULT_SEED) {
  const jobs = [];
  CICADA_LOOPS.forEach((secs, k) => jobs.push(() => ({ key: `cicada${k}`, buf: renderCicadaBed(sr, seed + 11 + k, secs, k) })));
  CRICKET_LOOPS.forEach((secs, k) => jobs.push(() => ({ key: `cricket${k}`, buf: renderCricketBed(sr, seed + 31 + k, secs) })));
  jobs.push(() => ({ key: 'rumble', buf: renderRumble(sr, seed + 41) }), () => ({ key: 'cascade', buf: renderCascade(sr, seed + 42) }), () => ({ key: 'spray', buf: renderSpray(sr, seed + 43) }), () => ({ key: 'babble', buf: renderBabble(sr, seed + 44) }));
  RUSTLE_LOOPS.forEach((secs, k) => jobs.push(() => ({ key: `rustle${k}`, buf: renderRustle(sr, seed + 51 + k, secs) })));
  jobs.push(() => ({ key: 'wash', buf: renderWash(sr, seed + 53) }));
  for (const name of Object.keys(SPECIES)) for (let v = 0; v < 3; v++) jobs.push(() => ({ key: `bird:${name}:${v}`, buf: renderBirdCall(sr, name, seed + 100 + v * 7 + name.length * 131) }));
  for (let v = 0; v < 3; v++) jobs.push(() => ({ key: `katydid:${v}`, buf: renderKatydid(sr, seed + 200 + v) }), () => ({ key: `chirp:${v}`, buf: renderCricketChirp(sr, seed + 210 + v) }));
  WET_LEVELS.forEach((w, wi) => {
    for (let v = 0; v < STEP_VARIANTS; v++) jobs.push(() => ({ key: `step:${wi}:${v}`, buf: renderFootstep(sr, seed + 300 + wi * 31 + v, w) }));
    for (let v = 0; v < LAND_VARIANTS; v++) jobs.push(() => ({ key: `land:${wi}:${v}`, buf: renderLanding(sr, seed + 400 + wi * 37 + v, w) }));
  });
  return jobs;
}

const wetIndex = (w) => { let wi = 0, b = Infinity; WET_LEVELS.forEach((x, i) => { const d = Math.abs(x - w); if (d < b) { b = d; wi = i; } }); return wi; };
export const stepKey = (w, v) => `step:${wetIndex(w)}:${v % STEP_VARIANTS}`;
export const landKey = (w, v) => `land:${wetIndex(w)}:${v % LAND_VARIANTS}`;

export class Ambience {
  constructor({ camera, trail, terrain, walker, seed = DEFAULT_SEED, contextFactory, doc }) {
    this.camera = camera; this.trail = trail; this.terrain = terrain; this.walker = walker; this.seed = seed;
    this._makeCtx = contextFactory || (() => new (globalThis.AudioContext || globalThis.webkitAudioContext)());
    this.ready = false; this._unlocking = false; this._disposed = false;
    this.fallsBase = { x: 0, y: 0, z: 0 }; this.fallsLip = { x: 0, y: 2, z: 0 };
    this._time = 0; this._ctl = 0; this._rng = makeRng(seed ^ 0xa0d10); this._gesture = makeGesture(seed + 777);
    this._voices = 0; this._foot = 0; this._boutPos = new Map(); this._layerTrim = {}; this._insideHouse = false; this.house = null;
    this.bakeMs = 0; this.deviceMs = 0; this.bytes = 0; this.bakedOffThread = false;
    const prevStep = walker.onStep, prevLand = walker.onLand;
    walker.onStep = (pos, speed) => { if (prevStep) prevStep(pos, speed); this._onFootstep(pos, speed); };
    walker.onLand = (pos, impact, speed) => { if (prevLand) prevLand(pos, impact, speed); this._onLanding(pos, impact); };
    this._detachWalker = () => { walker.onStep = prevStep; walker.onLand = prevLand; };
    const d = doc !== undefined ? doc : (typeof document !== 'undefined' ? document : null);
    if (d) {
      const tryUnlock = () => { this.unlock().catch(() => {}); };
      d.addEventListener('pointerlockchange', tryUnlock); d.addEventListener('pointerdown', tryUnlock, { once: true });
      this._detachDoc = () => d.removeEventListener('pointerlockchange', tryUnlock);
    }
    globalThis.__ambience = this;
  }

  async unlock() {
    if (this.ready || this._unlocking || this._disposed) return;
    this._unlocking = true;
    try {
      const nowFn = () => (globalThis.performance || Date).now(), tDev = nowFn();
      const ctx = this._makeCtx(); this.ctx = ctx; this.deviceMs = nowFn() - tDev;
      if (ctx.state === 'suspended' && ctx.resume) await ctx.resume();
      const t0 = nowFn(); await this._bake(ctx, ctx.sampleRate);
      if (this._disposed) return;
      this.bakeMs = nowFn() - t0; this._buildGraph();
      this._birdSched = makeBirdScheduler(this.seed + 1000); this._insectSched = makeInsectEvents(this.seed + 2000);
      this._nextBird = this._birdSched.next(this.walker.trailT); this._nextInsect = this._insectSched.next();
      this._t0 = this.ctx.currentTime; this.ready = true;
    } catch (err) {
      if (this.ctx && this.ctx.close) { try { this.ctx.close(); } catch (_) {} }
      this.ctx = null; this.bank = null; throw err;
    } finally { this._unlocking = false; }
  }

  async _bake(ctx, sr) {
    this.bank = {}; this.bytes = 0;
    const store = (key, buf) => { const ab = ctx.createBuffer(1, buf.length, sr); ab.copyToChannel(buf, 0); this.bank[key] = ab; this.bytes += buf.byteLength; };
    const worker = typeof Worker !== 'undefined' ? (() => { try { return new Worker(import.meta.url, { type: 'module' }); } catch (_) { return null; } })() : null;
    if (worker) {
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), 30_000);
          const done = (fn, arg) => { clearTimeout(timer); fn(arg); };
          worker.onerror = (e) => done(reject, new Error(e.message || 'worker error'));
          worker.onmessageerror = () => done(reject, new Error('message error'));
          worker.onmessage = ({ data }) => { if (data.error) return done(reject, new Error(data.error)); if (data.done || this._disposed) return done(resolve); store(data.key, data.buf); };
          worker.postMessage({ sr, seed: this.seed });
        });
        this.bakedOffThread = true; return;
      } catch (_) { this.bank = {}; this.bytes = 0; }
      finally { worker.terminate(); }
    }
    this.bakedOffThread = false;
    for (const job of bankJobs(sr, this.seed)) {
      const { key, buf } = job(); store(key, buf);
      await new Promise((r) => setTimeout(r, 0));
      if (this._disposed) return;
    }
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.master = ctx.createGain(); this.master.gain.value = LV.master;
    this.comp = ctx.createDynamicsCompressor(); this.comp.threshold.value = -12; this.comp.knee.value = 18; this.comp.ratio.value = 4;
    this.master.connect(this.comp); this.comp.connect(ctx.destination);
    this._beds = {};
    const bed = (key, pan) => {
      const src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
      src.buffer = this.bank[key]; src.loop = true; g.gain.value = 0; p.pan.value = pan;
      src.connect(g); g.connect(p); p.connect(this.master); src.start(0, this._rng() * this.bank[key].duration); this._beds[key] = g;
    };
    [-0.5, 0.12, 0.55].forEach((p, k) => bed(`cicada${k}`, p)); [-0.3, 0.35].forEach((p, k) => bed(`cricket${k}`, p));
    bed('wash', 0); bed('rustle0', -0.6); bed('rustle1', 0.6);
    this._pos = {};
    const positional = (key, ref) => {
      const src = ctx.createBufferSource(), g = ctx.createGain(), lp = ctx.createBiquadFilter(), pan = ctx.createPanner();
      src.buffer = this.bank[key]; src.loop = true; g.gain.value = 0; lp.type = 'lowpass'; lp.frequency.value = 18000;
      pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = ref; pan.rolloffFactor = 1;
      src.connect(g); g.connect(lp); lp.connect(pan); pan.connect(this.master); src.start(0, this._rng() * this.bank[key].duration);
      this._pos[key] = { gain: g, lp, pan };
    };
    positional('rumble', 18); positional('cascade', 18); positional('spray', 18); positional('babble', 6);
    this._placePanner(this._pos.rumble.pan, this.fallsBase); this._placePanner(this._pos.cascade.pan, this.fallsBase); this._placePanner(this._pos.spray.pan, this.fallsLip);
    this._v = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; } };
    this._q = {};
  }

  _placePanner(pan, p) {
    if (pan.positionX) { pan.positionX.setValueAtTime(p.x, this.ctx.currentTime); pan.positionY.setValueAtTime(p.y, this.ctx.currentTime); pan.positionZ.setValueAtTime(p.z, this.ctx.currentTime); }
    else if (pan.setPosition) pan.setPosition(p.x, p.y, p.z);
  }

  setWaterfallPosition(base, lip = null) {
    this.fallsBase = { x: base.x, y: base.y, z: base.z }; if (lip) this.fallsLip = { x: lip.x, y: lip.y, z: lip.z };
    if (this.ready) { this._placePanner(this._pos.rumble.pan, this.fallsBase); this._placePanner(this._pos.cascade.pan, this.fallsBase); this._placePanner(this._pos.spray.pan, this.fallsLip); }
  }

  setHouse(house) { this.house = house || null; }
  setInsideHouse(inside) {
    this._insideHouse = !!inside;
    if (this.ready && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this._insideHouse ? 0 : this._lv('master'), now, 0.04);
    }
  }
  _checkInsideHouse(x, y, z) {
    if (this._insideHouse) return true;
    const h = this.house || this.walker?.house;
    if (h) {
      if (typeof h.isInside === 'function') return !!h.isInside(x, y, z);
      if (typeof h.containsPoint === 'function') return !!h.containsPoint(x, y, z);
      if (typeof h.isInsideHouse === 'function') return !!h.isInsideHouse(x, y, z);
    }
    if (this.walker) {
      if (typeof this.walker.isInsideHouse === 'function') return !!this.walker.isInsideHouse();
      if (this.walker.inHouse || this.walker.insideHouse) return true;
    }
    return false;
  }
  setLayerTrim(name, db) { this._layerTrim[name] = db; }
  _lv(name) { return (LV[name] ?? 0.2) * Math.pow(10, (this._layerTrim[name] || 0) / 20); }

  update(dt) {
    if (!this.ready) return;
    this._time += dt; this._ctl += dt; if (this._ctl < CTL_DT) return; this._ctl = 0;
    const ctx = this.ctx, now = ctx.currentTime, time = this._time, t = this.walker.trailT, g = this._gesture, e = this.camera.matrixWorld.elements, lis = ctx.listener;
    const inside = this._checkInsideHouse(e[12], e[13], e[14]);
    this.master.gain.setTargetAtTime(inside ? 0 : this._lv('master'), now, 0.04);
    if (inside) {
      const ambNow = now - this._t0;
      while (this._nextBird.time < ambNow + HORIZON) this._nextBird = this._birdSched.next(t);
      while (this._nextInsect.time < ambNow + HORIZON) this._nextInsect = this._insectSched.next();
      return;
    }
    if (lis.positionX) {
      lis.positionX.setTargetAtTime(e[12], now, 0.05); lis.positionY.setTargetAtTime(e[13], now, 0.05); lis.positionZ.setTargetAtTime(e[14], now, 0.05);
      lis.forwardX.setTargetAtTime(-e[8], now, 0.05); lis.forwardY.setTargetAtTime(-e[9], now, 0.05); lis.forwardZ.setTargetAtTime(-e[10], now, 0.05);
      lis.upX.setTargetAtTime(e[4], now, 0.05); lis.upY.setTargetAtTime(e[5], now, 0.05); lis.upZ.setTargetAtTime(e[6], now, 0.05);
    } else if (lis.setPosition) { lis.setPosition(e[12], e[13], e[14]); lis.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
    const set = (param, v) => param.setTargetAtTime(v, now, SMOOTH);
    CICADA_LOOPS.forEach((_, k) => set(this._beds[`cicada${k}`].gain, this._lv('cicada') * cicadaSwell(g, time, k)));
    CRICKET_LOOPS.forEach((_, k) => set(this._beds[`cricket${k}`].gain, this._lv('crickets') * cricketGate(g, time, k)));
    const gust = gustEnvelope(g, time);
    set(this._beds.wash.gain, this._lv('wash') * washGain(gust));
    set(this._beds.rustle0.gain, this._lv('rustle') * rustleGain(gust));
    set(this._beds.rustle1.gain, this._lv('rustle') * rustleGain(gustEnvelope(g, time - RUSTLE_LAG)));
    const dFalls = Math.hypot(this.fallsBase.x - e[12], this.fallsBase.y - e[13], this.fallsBase.z - e[14]), bal = fallsBalance(dFalls), cut = airCut(dFalls);
    for (const part of ['rumble', 'cascade', 'spray']) { set(this._pos[part].gain.gain, this._lv('falls') * bal[part]); this._pos[part].lp.frequency.setTargetAtTime(cut, now, SMOOTH); }
    set(this._pos.babble.gain.gain, this._lv('brook'));
    this._placePanner(this._pos.babble.pan, this.fallsBase);
    this._pos.babble.lp.frequency.setTargetAtTime(cut, now, SMOOTH);
    const ambNow = now - this._t0;
    while (this._nextBird.time < ambNow + HORIZON) { this._spawnBird(this._nextBird, e); this._nextBird = this._birdSched.next(t); }
    while (this._nextInsect.time < ambNow + HORIZON) {
      const ev = this._nextInsect;
      this._spawnOneShotAt(this.bank[`${ev.kind}:${ev.variant}`], ev, { x: e[12] + Math.sin(ev.az) * ev.dist, y: e[13] + ev.elev, z: e[14] + Math.cos(ev.az) * ev.dist }, this._lv('insectEvent'), 6);
      this._nextInsect = this._insectSched.next();
    }
  }

  _spawnBird(ev, e) {
    let p = this._boutPos.get(ev.bout);
    if (!p) {
      p = { x: e[12] + Math.sin(ev.az) * ev.dist, y: e[13] + ev.elev, z: e[14] + Math.cos(ev.az) * ev.dist };
      this._boutPos.set(ev.bout, p);
      if (this._boutPos.size > 12) this._boutPos.delete(this._boutPos.keys().next().value);
    }
    this._spawnOneShotAt(this.bank[`bird:${ev.species}:${ev.variant}`], ev, p, this._lv('birds'), 8);
  }

  _spawnOneShotAt(buf, ev, p, level, ref) {
    if (this._insideHouse || this._voices >= MAX_VOICES || !buf || level < 1e-4) return;
    const ctx = this.ctx, src = ctx.createBufferSource(), g = ctx.createGain(), lp = ctx.createBiquadFilter(), pan = ctx.createPanner();
    src.buffer = buf; src.playbackRate.value = ev.rate; g.gain.value = level * ev.gain; lp.type = 'lowpass'; lp.frequency.value = airCut(ev.dist);
    pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = ref; pan.rolloffFactor = 1;
    this._placePanner(pan, p); src.connect(g); g.connect(lp); lp.connect(pan); pan.connect(this.master);
    this._voices++; src.onended = () => { this._voices--; pan.disconnect(); }; src.start(this._t0 + ev.time);
  }

  _wetnessAt(pos) { const q = this.trail.nearest(pos.x, pos.z, this._q); return clamp(this.terrain.evalWet(pos.x, pos.z, this.terrain.height(pos.x, pos.z), q), 0, 1); }

  _onFootstep(pos, speed) {
    if (!this.ready || this._checkInsideHouse(pos.x, pos.y, pos.z)) return;
    const ctx = this.ctx, src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = this.bank[stepKey(this._wetnessAt(pos), (this._rng() * STEP_VARIANTS) | 0)];
    src.playbackRate.value = 0.94 + this._rng() * 0.12;
    g.gain.value = this._lv('steps') * (0.7 + 0.3 * clamp(speed / JOG_SPEED, 0, 1)) * (0.85 + this._rng() * 0.15);
    p.pan.value = this._foot++ % 2 ? 0.22 : -0.22;
    src.connect(g); g.connect(p); p.connect(this.master); src.start();
  }

  _onLanding(pos, impact) {
    if (!this.ready || this._checkInsideHouse(pos.x, pos.y, pos.z)) return;
    const ctx = this.ctx, hard = clamp(impact / JUMP_SPEED, 0, 1.6), src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = this.bank[landKey(this._wetnessAt(pos), (this._rng() * LAND_VARIANTS) | 0)];
    src.playbackRate.value = (1.03 - 0.10 * clamp(hard, 0, 1)) * (0.98 + this._rng() * 0.04);
    g.gain.value = this._lv('land') * clamp(0.55 + 0.45 * hard, 0, 1.2); p.pan.value = 0;
    src.connect(g); g.connect(p); p.connect(this.master); src.start(); this._foot = 0;
  }

  setPaused(paused) {
    if (!this.ready) return;
    if (paused && this.ctx.state === 'running' && this.ctx.suspend) this.ctx.suspend();
    else if (!paused && this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume();
  }

  stats() { return { ready: this.ready, state: this.ctx ? this.ctx.state : 'no-context', bakeMs: Math.round(this.bakeMs), deviceMs: Math.round(this.deviceMs), bakedOffThread: this.bakedOffThread, bankBytes: this.bytes, buffers: this.bank ? Object.keys(this.bank).length : 0, voices: this._voices }; }

  dispose() {
    this._disposed = true;
    if (this._detachDoc) this._detachDoc(); if (this._detachWalker) this._detachWalker();
    if (this.ctx && this.ctx.close) this.ctx.close();
    this.ready = false; if (globalThis.__ambience === this) globalThis.__ambience = null;
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { sr, seed } }) => {
    try {
      for (const job of bankJobs(sr, seed)) { const { key, buf } = job(); self.postMessage({ key, buf }, [buf.buffer]); }
      self.postMessage({ done: true });
    } catch (err) { self.postMessage({ error: (err && err.message) || String(err) }); }
  };
}
