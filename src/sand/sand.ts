import { CameraBasis, FSQ_VS, GLProgram, SKY_COMMON_GLSL, SkySystem, Vec2, Vec3, clamp, makeProgram } from "../sky/sky.ts";
// @ts-ignore Vite raw GLSL import
import SAND_GLSL from "./sand.glsl?raw";
import { TAU, PATCH, parseSandShaders, computeSandPhysics, buildRadialMeshData, buildSaltParticlesData } from "./sand-helpers.js";

export interface FBO { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number; }
export interface SandOptions { isMobile?: boolean; landSize?: number; landN?: number; }
export interface SandParams { hour?: number; wind?: number; windAngle?: number; grainUm?: number; ironPct?: number; moisture?: number; pol?: boolean; snd?: boolean; paused?: boolean; }
export interface SandMetrics { uStar: number; uStarT: number; fluxKg: number; fluxNorm: number; rippleLambda: number; reposeDeg: number; roughSig: number; }
export interface SandState { wind: number; grainUm: number; ironPct: number; moisture: number; pol: boolean; snd: boolean; drift: number; footOriginX: number; footOriginZ: number; uStar: number; uStarT: number; fluxKg: number; fluxNorm: number; rippleLambda: number; reposeDeg: number; tanRepose: number; roughSig: number; albedoLight: Vec3; albedoDark: Vec3; }
interface Stamp { wx: number; wz: number; rad: number; depth: number; ang: number; asp: number; rim: number; }

export class SandSystem {
  readonly gl: WebGL2RenderingContext; readonly sky: SkySystem; readonly state: SandState; landSize: number; landN: number;
  private readonly simN: number; private readonly texelM: number; private readonly saltN: number;
  private readonly pFoot: GLProgram; private readonly pFootNorm: GLProgram; private readonly pLand: GLProgram; private readonly pSalt: GLProgram;
  private readonly fsqVAO: WebGLVertexArrayObject; private readonly landMesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; ib: WebGLBuffer; count: number };
  private readonly saltMesh: { vao: WebGLVertexArrayObject; vb: WebGLBuffer; count: number }; private readonly dummyTex: WebGLTexture;
  private footA: FBO; private footB: FBO; private readonly stamps: Stamp[] = [];
  private readonly stampBuf = new Float32Array(32); private readonly metaBuf = new Float32Array(32);
  private accum = 0; private strideAccum = 0; private stepSide = 1; private lastX = 0; private lastZ = 0; private hasLast = false;
  private actx: AudioContext | null = null;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: SandOptions = {}) {
    this.gl = gl; this.sky = sky; const mob = options.isMobile ?? false;
    this.landSize = options.landSize ?? 1600; this.landN = options.landN ?? 1024;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("Half-float WebGL2 required.");
    gl.getExtension("OES_texture_float_linear");
    this.simN = mob ? 256 : 384; this.texelM = PATCH / this.simN; this.saltN = mob ? 8000 : 18000;
    this.state = { wind: sky.state.wind, grainUm: 220, ironPct: 0.75, moisture: 0.08, pol: false, snd: false, drift: 0, footOriginX: 0, footOriginZ: 0, uStar: 0.25, uStarT: 0.22, fluxKg: 0, fluxNorm: 0, rippleLambda: 0.16, reposeDeg: 33, tanRepose: 0.65, roughSig: 0.42, albedoLight: [0.84, 0.75, 0.56], albedoDark: [0.73, 0.61, 0.42] };
    const sh = parseSandShaders(SAND_GLSL, this.simN, this.texelM, mob ? 8 : 12, SKY_COMMON_GLSL);
    this.pFoot = makeProgram(gl, FSQ_VS, sh.FOOT_FS); this.pFootNorm = makeProgram(gl, FSQ_VS, sh.FOOT_NORM_FS);
    this.pLand = makeProgram(gl, sh.LAND_VS, sh.LAND_FS); this.pSalt = makeProgram(gl, sh.SALT_VS, sh.SALT_FS);
    this.fsqVAO = gl.createVertexArray()!; this.landMesh = this.makeRadialMesh(mob ? 160 : 240); this.saltMesh = this.makeParticles(this.saltN);
    this.dummyTex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    this.footA = this.makeFBO(this.simN); this.footB = this.makeFBO(this.simN);
    this.clearFootprints(); this.updatePhysics();
  }

  get footTexture(): WebGLTexture { return this.footA.tex; }
  private makeFBO(n: number): FBO {
    const gl = this.gl, tex = gl.createTexture()!, fb = gl.createFramebuffer()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, n, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w: n, h: n };
  }
  private makeRadialMesh(seg: number) {
    const gl = this.gl, { pos, idx } = buildRadialMeshData(seg), vao = gl.createVertexArray()!, vb = gl.createBuffer()!, ib = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { vao, vb, ib, count: idx.length };
  }
  private makeParticles(n: number) {
    const gl = this.gl, d = buildSaltParticlesData(n), vao = gl.createVertexArray()!, vb = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    return { vao, vb, count: n };
  }
  clearFootprints(): void { const gl = this.gl; for (const f of [this.footA, this.footB]) { gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.viewport(0, 0, f.w, f.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  updatePhysics(): void { computeSandPhysics(this.state, this.sky.state.rain); }

  setParams(p: SandParams): void {
    let phy = false;
    if (p.hour !== undefined) this.sky.setHour(p.hour);
    if (p.wind !== undefined || p.windAngle !== undefined) { if (p.wind !== undefined) this.state.wind = p.wind; this.sky.setWind(this.state.wind, p.windAngle); phy = true; }
    if (p.grainUm !== undefined) { this.state.grainUm = p.grainUm; phy = true; }
    if (p.ironPct !== undefined) { this.state.ironPct = p.ironPct; phy = true; }
    if (p.moisture !== undefined) { this.state.moisture = p.moisture; phy = true; }
    if (p.pol !== undefined) this.state.pol = p.pol;
    if (p.paused !== undefined) this.sky.state.paused = p.paused;
    if (p.snd !== undefined) this.setAudioEnabled(p.snd);
    if (phy) this.updatePhysics();
  }
  getMetrics(): SandMetrics { const s = this.state; return { uStar: s.uStar, uStarT: s.uStarT, fluxKg: s.fluxKg, fluxNorm: s.fluxNorm, rippleLambda: s.rippleLambda, reposeDeg: s.reposeDeg, roughSig: s.roughSig }; }
  pushStamp(wx: number, wz: number, rad = 0.36, depth = 0.12, ang = 0, asp = 1, rim = 0.45): void { if (this.stamps.length < 16) this.stamps.push({ wx, wz, rad, depth, ang, asp, rim }); }

  trackStep(x: number, z: number, eyeH: number, landH: number, beachTop: number, running = false): void {
    if (!this.hasLast) { this.lastX = x; this.lastZ = z; this.hasLast = true; return; }
    const dx = x - this.lastX, dz = z - this.lastZ, dist = Math.hypot(dx, dz); this.lastX = x; this.lastZ = z;
    if (dist < 1e-4 || eyeH > 4.5 || landH < 0.05 || landH > beachTop + 1.2) return;
    this.strideAccum += dist; const stride = running ? 1.15 : 0.78;
    if (this.strideAccum >= stride) {
      this.strideAccum -= stride; this.stepSide = -this.stepSide; const ang = Math.atan2(dz, dx);
      this.pushStamp(x - Math.sin(ang) * 0.22 * this.stepSide - Math.cos(ang) * 0.22, z + Math.cos(ang) * 0.22 * this.stepSide - Math.sin(ang) * 0.22, 0.16, 0.095, ang, 1.75, 0.46);
      this.playSandCrunch(running ? 0.07 : 0.04);
    }
  }

  private stepFootprints(cx: number, cz: number, landTex: WebGLTexture | null): void {
    const gl = this.gl, st = this.state, sx = Math.round(cx / this.texelM) * this.texelM, sz = Math.round(cz / this.texelM) * this.texelM;
    const su = (sx - st.footOriginX) / PATCH, sv = (sz - st.footOriginZ) / PATCH; st.footOriginX = sx; st.footOriginZ = sz;
    const cnt = Math.min(this.stamps.length, 8);
    for (let i = 0; i < cnt; i++) {
      const s = this.stamps.shift()!;
      this.stampBuf.set([(s.wx - sx) / PATCH + 0.5, (s.wz - sz) / PATCH + 0.5, s.rad / PATCH, s.depth], 4 * i);
      this.metaBuf.set([Math.cos(s.ang), Math.sin(s.ang), s.asp, s.rim], 4 * i);
    }
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.footB.fb); gl.viewport(0, 0, this.footB.w, this.footB.h); gl.useProgram(this.pFoot.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(this.pFoot.u.uIn, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, landTex ?? this.dummyTex); gl.uniform1i(this.pFoot.u.uLand, 1);
    gl.uniform1f(this.pFoot.u.uHasLand, landTex ? 1 : 0); gl.uniform1f(this.pFoot.u.uLandSize, this.landSize);
    gl.uniform1f(this.pFoot.u.uTime, this.sky.state.time); gl.uniform2f(this.pFoot.u.uFootOrigin, sx, sz);
    gl.uniform2f(this.pFoot.u.uShift, su, sv); gl.uniform4fv(this.pFoot.u.uStamp, this.stampBuf);
    gl.uniform4fv(this.pFoot.u.uStampMeta, this.metaBuf); gl.uniform1i(this.pFoot.u.uStampCount, cnt);
    const diff = (0.0005 + 0.08 * st.fluxNorm) * (1 - 0.55 * st.moisture), adv = 0.00016 * st.fluxNorm * (1 - 0.5 * st.moisture);
    gl.uniform1f(this.pFoot.u.uDiffuse, diff); gl.uniform1f(this.pFoot.u.uTanRepose, st.tanRepose);
    gl.uniform2f(this.pFoot.u.uAdvect, Math.cos(this.sky.state.windAngle) * adv, Math.sin(this.sky.state.windAngle) * adv);
    gl.drawArrays(gl.TRIANGLES, 0, 3); [this.footA, this.footB] = [this.footB, this.footA];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.footB.fb); gl.useProgram(this.pFootNorm.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(this.pFootNorm.u.uIn, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); [this.footA, this.footB] = [this.footB, this.footA];
  }

  update(dt: number, centerX: number, centerZ: number, landTex: WebGLTexture | null = null): void {
    const d = Math.min(dt, 0.05);
    if (!this.sky.state.paused) { this.state.wind = this.sky.state.wind; this.state.drift += d * this.state.wind * 0.36; this.accum += d; }
    let steps = 0; while (this.accum >= 1 / 60 && steps < 2) { this.accum -= 1 / 60; steps++; this.stepFootprints(centerX, centerZ, landTex); }
    if (this.accum > 0.05) this.accum = 0;
  }

  renderTerrain(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2, landTex: WebGLTexture, metaTex: WebGLTexture | null = null, shadows?: any): void {
    const gl = this.gl, st = this.state, u = this.pLand.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.pLand.p); gl.uniform1i(u.uShadowMap, 8);
    if (shadows) { gl.uniform1f(u.uHasShadow, 1); shadows.bind(u, 8); } else gl.uniform1f(u.uHasShadow, 0);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform2f(u.uGridCenter, gridCenter[0], gridCenter[1]); gl.uniform2f(u.uFootOrigin, st.footOriginX, st.footOriginZ);
    gl.uniform1f(u.uLandSize, this.landSize); gl.uniform1f(u.uHasMeta, metaTex ? 1 : 0);
    gl.uniform3fv(u.uAlbL, st.albedoLight); gl.uniform3fv(u.uAlbD, st.albedoDark);
    gl.uniform1f(u.uRoughSig, st.roughSig); gl.uniform1f(u.uRippleK, TAU / st.rippleLambda);
    gl.uniform1f(u.uGrainScale, 240 / st.grainUm); gl.uniform1f(u.uMoisture, st.moisture);
    gl.uniform1f(u.uPolarize, st.pol ? 1 : 0); gl.uniform1f(u.uFlux, st.fluxNorm); gl.uniform1f(u.uDrift, st.drift);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(u.uLand, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, metaTex ?? this.dummyTex); gl.uniform1i(u.uMeta, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.footA.tex); gl.uniform1i(u.uFoot, 2);
    gl.bindVertexArray(this.landMesh.vao); gl.drawElements(gl.TRIANGLES, this.landMesh.count, gl.UNSIGNED_INT, 0);
  }

  renderParticles(cam: CameraBasis, matVP: Float32Array, gridCenter: Vec2, landTex: WebGLTexture, viewportH: number): void {
    const st = this.state, active = Math.floor(this.saltN * Math.sqrt(clamp(st.fluxNorm * (1 - this.sky.state.rain * 0.8), 0, 1)));
    if (active <= 0) return;
    const gl = this.gl, u = this.pSalt.u;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.useProgram(this.pSalt.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos); gl.uniformMatrix4fv(u.uVP, false, matVP);
    gl.uniform2f(u.uCenter, gridCenter[0], gridCenter[1]); gl.uniform1f(u.uDrift, st.drift);
    gl.uniform1f(u.uScale, viewportH / (2 * cam.tanHalf)); gl.uniform1f(u.uLandSize, this.landSize); gl.uniform3fv(u.uAlbL, st.albedoLight);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(u.uLand, 0);
    gl.bindVertexArray(this.saltMesh.vao); gl.drawArrays(gl.POINTS, 0, active); gl.depthMask(true); gl.disable(gl.BLEND);
  }

  setAudioEnabled(enabled: boolean): void {
    this.state.snd = enabled;
    if (enabled && !this.actx) { const AC = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext; if (AC) this.actx = new AC(); }
    if (enabled) void this.actx?.resume();
  }
  playSandCrunch(gain = 0.055): void {
    if (!this.state.snd || !this.actx || this.actx.state !== "running") return;
    const len = Math.floor(this.actx.sampleRate * 0.11), buf = this.actx.createBuffer(1, len, this.actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.actx.sampleRate * 0.032));
    const src = this.actx.createBufferSource(); src.buffer = buf;
    const bp = this.actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 900 + Math.random() * 500; bp.Q.value = 0.9;
    const g = this.actx.createGain(); g.gain.setValueAtTime(gain, this.actx.currentTime); g.gain.exponentialRampToValueAtTime(0.0005, this.actx.currentTime + 0.1);
    src.connect(bp); bp.connect(g); g.connect(this.actx.destination); src.start();
  }
  reset(): void { this.state.wind = this.sky.state.wind; this.state.grainUm = 220; this.state.ironPct = 0.75; this.state.moisture = 0.08; this.state.pol = false; this.stamps.length = 0; this.accum = 0; this.strideAccum = 0; this.hasLast = false; this.clearFootprints(); this.updatePhysics(); }
  dispose(): void {
    const gl = this.gl; [this.pFoot, this.pFootNorm, this.pLand, this.pSalt].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.landMesh.vao); gl.deleteBuffer(this.landMesh.vb); gl.deleteBuffer(this.landMesh.ib);
    gl.deleteVertexArray(this.saltMesh.vao); gl.deleteBuffer(this.saltMesh.vb); gl.deleteTexture(this.dummyTex);
    [this.footA, this.footB].forEach(f => { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fb); });
    void this.actx?.close(); this.actx = null;
  }
}
