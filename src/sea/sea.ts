import { CameraBasis, FSQ_VS, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec2, Vec3, clamp, makeProgram } from "../sky/sky.ts";
// @ts-ignore Vite raw GLSL import
import SEA_GLSL from "./sea.glsl?raw";
import { CASCADES, parseSeaShaders, computeOptics, buildSpectrumBuffers, buildOceanMeshData } from "./sea-helpers.js";

export interface MRT { fb: WebGLFramebuffer; tex: WebGLTexture[]; }
export interface SeaOptions { isMobile?: boolean; landSize?: number; landN?: number; }
export interface SeaParams { hour?: number; wind?: number; windAngle?: number; swell?: number; depth?: number; sal?: number; chl?: number; temp?: number; clarity?: number; storm?: boolean; pol?: boolean; bio?: boolean; snd?: boolean; paused?: boolean; }
export interface SeaMetrics { hs: number; rho: number; sigma: number; nu: number; ior: number; whitecap: number; turb: number; }
export interface SeaState { wind: number; swell: number; depth: number; sal: number; chl: number; temp: number; clarity: number; pol: boolean; bio: boolean; snd: boolean; rho: number; sigma: number; nu: number; ior: number; whitecap: number; hs: number; waterAbs: Vec3; waterScat: Vec3; kd: Vec3; }

export class SeaSystem {
  readonly gl: WebGL2RenderingContext; readonly sky: SkySystem; readonly state: SeaState; landSize: number; landN: number;
  private readonly isMobile: boolean; private readonly fftN: number; private readonly seg: number; private readonly envW: number; private readonly envH: number;
  private readonly pSpec: GLProgram; private readonly pFft: GLProgram; private readonly pAsm: GLProgram; private readonly pEnv: GLProgram; private readonly pWater: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject; private readonly mesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number };
  private readonly h0Tex: WebGLTexture[]; private specA: MRT; private specB: MRT;
  private readonly dispTex: WebGLTexture[]; private readonly derTex: WebGLTexture[]; private readonly foam: WebGLTexture[][]; private readonly asmFBO: MRT[][];
  private readonly envTex: WebGLTexture; private readonly envFBO: WebGLFramebuffer;
  private foamFlip = 0; private envFrame = 0; private lastSkyWind = -1; private lastCamPos: Vec3 = [0, 10, 0];
  private readonly ripples = new Float32Array(32); private ripIdx = 0;
  private readonly rockBuf = new Float32Array(96); private rockCount = 0;
  private actx: AudioContext | null = null; private surfGain: GainNode | null = null; private surfFilter: BiquadFilterNode | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: SeaOptions = {}) {
    this.gl = gl; this.sky = sky; this.isMobile = options.isMobile ?? sky.isMobile;
    this.landSize = options.landSize ?? 1600; this.landN = options.landN ?? 1024;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("Half-float WebGL2 required.");
    gl.getExtension("OES_texture_float_linear");
    this.fftN = this.isMobile ? 128 : 256; this.seg = this.isMobile ? 160 : 256;
    this.envW = this.isMobile ? 128 : 256; this.envH = this.isMobile ? 64 : 128;
    // Crystal-clear tropical ocean defaults
    this.state = { wind: sky.state.wind, swell: 0.35, depth: 160, sal: 35, chl: 0.04, temp: 24, clarity: 1.85, pol: false, bio: false, snd: false, rho: 1025, sigma: 0.0736, nu: 1.05e-6, ior: 1.339, whitecap: 0.002, hs: 0, waterAbs: [0.20, 0.024, 0.007], waterScat: [0.004, 0.017, 0.034], kd: [0.204, 0.041, 0.041] };
    const sh = parseSeaShaders(SEA_GLSL, this.fftN, this.isMobile, SKY_COMMON_GLSL), n = this.fftN;
    this.pSpec = makeProgram(gl, FSQ_VS, sh.SPEC); this.pFft = makeProgram(gl, FSQ_VS, sh.FFT); this.pAsm = makeProgram(gl, FSQ_VS, sh.ASM); this.pEnv = makeProgram(gl, FSQ_VS, sh.ENV); this.pWater = makeProgram(gl, sh.VS, sh.FS);
    this.fsqVAO = gl.createVertexArray()!; this.mesh = this.makeOceanMesh();
    this.h0Tex = CASCADES.map(() => this.tex(n, n, gl.RGBA32F, gl.NEAREST, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE));
    const pair = () => this.mrt([0, 1].map(() => this.tex(n, n, gl.RGBA16F, gl.NEAREST, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE)));
    this.specA = pair(); this.specB = pair();
    this.dispTex = CASCADES.map(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT));
    this.derTex = CASCADES.map(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT, true));
    this.foam = [0, 1].map(() => CASCADES.map(() => this.tex(n, n, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.REPEAT, true)));
    this.asmFBO = CASCADES.map((_, c) => [1, 0].map(w => this.mrt([this.dispTex[c], this.derTex[c], this.foam[w][c]])));
    this.envTex = this.tex(this.envW, this.envH, gl.RGBA16F, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE, true);
    this.envFBO = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, this.envFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.envTex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.clearBuffers(); this.rebuildSpectrum();
  }

  setShoreRocks(rocks: { x: number; z: number; r: number }[]): void {
    this.rockCount = Math.min(rocks.length, 24);
    for (let i = 0; i < this.rockCount; i++) this.rockBuf.set([rocks[i].x, rocks[i].z, rocks[i].r, 1], i * 4);
  }

  private tex(w: number, h: number, fmt: number, filt: number, wS: number, wT: number, mip = false): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, fmt === gl.RGBA32F ? gl.FLOAT : gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wS); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wT);
    if (mip) { gl.generateMipmap(gl.TEXTURE_2D); const ext = gl.getExtension("EXT_texture_filter_anisotropic"); if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(this.isMobile ? 4 : 8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number)); }
    return t;
  }
  private mrt(list: WebGLTexture[]): MRT {
    const gl = this.gl, fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.drawBuffers(list.map((t, i) => (gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0), gl.COLOR_ATTACHMENT0 + i)));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { fb, tex: list };
  }
  private bind(u: number, t: WebGLTexture, loc?: WebGLUniformLocation | null): void { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); if (loc !== undefined) gl.uniform1i(loc, u); }

  private makeOceanMesh() {
    const gl = this.gl, { pos, idx } = buildOceanMeshData(this.seg);
    const vao = gl.createVertexArray()!, vb = gl.createBuffer()!, ib = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { vao, vb, ib, count: idx.length };
  }

  clearBuffers(): void { const gl = this.gl; gl.clearColor(0, 0, 0, 0); for (const f of this.asmFBO.flat()) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.clear(gl.COLOR_BUFFER_BIT); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.ripples.fill(0); this.envFrame = 0; }
  updateOptics(): void { computeOptics(this.state); }

  rebuildSpectrum(): void {
    computeOptics(this.state);
    this.state.wind = this.sky.state.wind; this.lastSkyWind = this.state.wind;
    const buffers = buildSpectrumBuffers(this.state, this.fftN, this.sky.state.windAngle);
    const gl = this.gl;
    buffers.forEach((out, c) => { gl.bindTexture(gl.TEXTURE_2D, this.h0Tex[c]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.fftN, this.fftN, gl.RGBA, gl.FLOAT, out); });
  }

  setParams(p: SeaParams): void {
    const st = this.state;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.storm !== undefined) { this.sky.setStorm(p.storm); st.wind = p.wind ?? (p.storm ? 15 : 6.5); st.swell = p.swell ?? (p.storm ? 0.85 : 0.35); }
    for (const k of ["wind", "swell", "depth", "sal", "chl", "temp", "clarity"] as const) if (p[k] !== undefined) st[k] = p[k]!;
    if (p.pol !== undefined) st.pol = p.pol; if (p.bio !== undefined) st.bio = p.bio; if (p.paused !== undefined) this.sky.state.paused = p.paused; if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    if (p.storm !== undefined || p.wind !== undefined || p.windAngle !== undefined) this.sky.setWind(st.wind, p.windAngle);
    if ([p.storm, p.wind, p.windAngle, p.swell, p.depth, p.sal, p.temp].some(v => v !== undefined)) this.rebuildSpectrum();
    else if (p.chl !== undefined || p.clarity !== undefined) this.updateOptics();
    this.envFrame = 0;
  }

  pushRipple(wx: number, wz: number, strength = 1.1): void { this.ripples.set([wx, wz, this.sky.state.time, strength], this.ripIdx * 4); this.ripIdx = (this.ripIdx + 1) & 7; }
  getMetrics(): SeaMetrics { const { hs, rho, sigma, nu, ior, whitecap } = this.state; return { hs, rho, sigma, nu, ior, whitecap, turb: this.sky.state.turb }; }

  update(dt: number, landY = 0): void {
    if (Math.abs(this.sky.state.wind - this.lastSkyWind) > 0.05) this.rebuildSpectrum();
    const gl = this.gl, st = this.state, time = this.sky.state.time, d = this.sky.state.paused ? 0 : Math.min(dt, 0.05);
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null, prevView = gl.getParameter(gl.VIEWPORT) as Int32Array;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST); gl.bindVertexArray(this.fsqVAO);
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    if ((this.envFrame & 3) === 0 || this.sky.state.flash > 0.05) {
      gl.viewport(0, 0, this.envW, this.envH); gl.bindFramebuffer(gl.FRAMEBUFFER, this.envFBO); gl.useProgram(this.pEnv.p);
      this.sky.applyAtmosphereUniforms(this.pEnv.u, this.lastCamPos); gl.uniform2f(this.pEnv.u.uEnvSize, this.envW, this.envH); draw();
      gl.bindTexture(gl.TEXTURE_2D, this.envTex); gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.envFrame++;
    gl.viewport(0, 0, this.fftN, this.fftN);
    CASCADES.forEach(({ L }, c) => {
      let u = this.pSpec.u; gl.bindFramebuffer(gl.FRAMEBUFFER, this.specA.fb); gl.useProgram(this.pSpec.p);
      this.bind(0, this.h0Tex[c], u.uH0); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uL, L); gl.uniform1f(u.uDepth, st.depth); gl.uniform1f(u.uSigRho, st.sigma / st.rho); gl.uniform2f(u.uCur, 0.22, 0.08); draw();
      u = this.pFft.u; gl.useProgram(this.pFft.p); gl.uniform1i(u.uIn0, 0); gl.uniform1i(u.uIn1, 1);
      for (let h = 1; h >= 0; h--) { gl.uniform1i(u.uHoriz, h); for (let sub = 1; sub < this.fftN; sub <<= 1) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.specB.fb); this.bind(0, this.specA.tex[0]); this.bind(1, this.specA.tex[1]); gl.uniform1i(u.uSub, sub); draw(); [this.specA, this.specB] = [this.specB, this.specA]; } }
      u = this.pAsm.u; gl.bindFramebuffer(gl.FRAMEBUFFER, this.asmFBO[c][this.foamFlip].fb); gl.useProgram(this.pAsm.p);
      this.bind(0, this.specA.tex[0], u.uIn0); this.bind(1, this.specA.tex[1], u.uIn1); this.bind(2, this.foam[this.foamFlip][c], u.uFoamPrev);
      gl.uniform1f(u.uChop, clamp(0.75 + st.wind * 0.035, 0.75, 1.28)); gl.uniform1f(u.uDt, d); gl.uniform1f(u.uFoamDecay, 0.52 / (1 + 0.025 * st.sal)); gl.uniform1f(u.uFoamBias, clamp(0.46 + st.wind * 0.017, 0.46, 0.74)); gl.uniform1f(u.uFoamGain, 1.9); draw();
      gl.bindTexture(gl.TEXTURE_2D, this.derTex[c]); gl.generateMipmap(gl.TEXTURE_2D); gl.bindTexture(gl.TEXTURE_2D, this.foam[this.foamFlip ^ 1][c]); gl.generateMipmap(gl.TEXTURE_2D);
    });
    this.foamFlip ^= 1; gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb); gl.viewport(prevView[0], prevView[1], prevView[2], prevView[3]);
    if (st.snd && this.actx && this.surfGain && this.surfFilter) {
      const shore = 1 - clamp((Math.max(landY, 0) - 2) / 24, 0, 1), rain = this.sky.state.rain;
      this.surfGain.gain.setTargetAtTime(clamp((0.035 + st.hs * 0.06 + rain * 0.06) * (0.45 + 0.95 * shore) * (0.72 + 0.28 * Math.sin(time * 0.85)), 0.015, 0.26), this.actx.currentTime, 0.15);
      this.surfFilter.frequency.setTargetAtTime(280 + st.wind * 30 + shore * 220 + rain * 320, this.actx.currentTime, 0.15);
    }
  }

  render(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2 = [cam.pos[0], cam.pos[2]], landTex: WebGLTexture | null = null): void {
    this.lastCamPos = [cam.pos[0], cam.pos[1], cam.pos[2]];
    const gl = this.gl, st = this.state, hasLand = landTex ? 1 : 0, u = this.pWater.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE);
    if (hasLand) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.useProgram(this.pWater.p); this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform2f(u.uGridCenter, gridCenter[0], gridCenter[1]);
    gl.uniform3fv(u.uWaterAbs, st.waterAbs); gl.uniform3fv(u.uWaterScat, st.waterScat); gl.uniform3fv(u.uKd, st.kd);
    const surfScale = clamp(0.45 + st.swell * 0.9 + st.wind * 0.045, 0.4, 2.0);
    for (const [k, v] of Object.entries({ uSeg: this.seg, uHasLand: hasLand, uLandSize: this.landSize, uIor: st.ior, uPolarize: st.pol ? 1 : 0, uBioOn: st.bio ? 1 : 0, uDepth: st.depth, uWhitecap: st.whitecap, uIsMobile: this.isMobile ? 1 : 0, uSurfScale: surfScale })) gl.uniform1f(u[k], v);
    gl.uniform4fv(u.uRipples, this.ripples); gl.uniform4fv(u.uRocks, this.rockBuf); gl.uniform1i(u.uRockCount, this.rockCount);
    for (let c = 0; c < CASCADES.length; c++) { this.bind(c, this.dispTex[c], u["uDisp" + c]); this.bind(3 + c, this.derTex[c], u["uDer" + c]); this.bind(6 + c, this.foam[this.foamFlip][c], u["uFoam" + c]); }
    this.bind(9, landTex ?? this.dispTex[0], u.uLand); this.bind(10, this.envTex, u.uSkyEnv);
    gl.bindVertexArray(this.mesh.vao); gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null); gl.disable(gl.BLEND);
  }

  setAudioEnabled(enabled: boolean): void {
    this.state.snd = enabled;
    if (!enabled) { if (this.surfGain && this.actx) this.surfGain.gain.setTargetAtTime(0, this.actx.currentTime, 0.1); return; }
    if (!this.actx) {
      const AC = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext; if (!AC) return;
      const a: AudioContext = new AC(); this.actx = a;
      const buf = a.createBuffer(1, a.sampleRate * 3, a.sampleRate), d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0; for (let i = 0; i < d.length; i++) { const n = Math.random() * 2 - 1; b0 = 0.997 * b0 + n * 0.029; b1 = 0.985 * b1 + n * 0.032; b2 = 0.95 * b2 + n * 0.048; d[i] = (b0 + b1 + b2 + n * 0.015) * 0.35; }
      const src = a.createBufferSource(); src.buffer = buf; src.loop = true;
      const sf = a.createBiquadFilter(); sf.type = "lowpass"; sf.frequency.value = 380; this.surfFilter = sf;
      const sg = a.createGain(); sg.gain.value = 0; this.surfGain = sg;
      src.connect(sf).connect(sg).connect(a.destination); src.start();
    }
    void this.actx?.resume();
  }

  playThunder(distM: number): void {
    const a = this.actx; if (!this.state.snd || !a || a.state !== "running") return;
    const t0 = a.currentTime + distM / 343, len = Math.floor(a.sampleRate * 2.4), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (a.sampleRate * 0.85));
    const src = a.createBufferSource(), lp = a.createBiquadFilter(), g = a.createGain(); src.buffer = buf; lp.type = "lowpass"; lp.frequency.value = clamp(180 - distM * 0.04, 65, 160);
    g.gain.setValueAtTime(0.35, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 2.3); src.connect(lp).connect(g).connect(a.destination); src.start(t0);
  }

  reset(): void { Object.assign(this.state, { wind: 6.5, swell: 0.35, depth: 160, sal: 35, chl: 0.04, temp: 24, clarity: 1.85, pol: false, bio: false }); this.sky.setWind(6.5); this.clearBuffers(); this.rebuildSpectrum(); }

  dispose(): void {
    const gl = this.gl; [this.pSpec, this.pFft, this.pAsm, this.pEnv, this.pWater].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.mesh.vao); gl.deleteBuffer(this.mesh.vb); gl.deleteBuffer(this.mesh.ib);
    [...this.h0Tex, ...this.dispTex, ...this.derTex, ...this.foam.flat(), ...this.specA.tex, ...this.specB.tex, this.envTex].forEach(t => gl.deleteTexture(t));
    [this.specA, this.specB, ...this.asmFBO.flat()].forEach(m => gl.deleteFramebuffer(m.fb)); gl.deleteFramebuffer(this.envFBO);
    void this.actx?.close(); this.actx = null;
  }
}

