// @ts-ignore Vite raw GLSL import
import GRASS_GLSL from "./grass.glsl?raw";
import { PRESETS, parseGrassShaders, getRingSpecs, buildRingData, buildLightMatrix } from "./grass-helpers.js";

export { PRESETS };

export interface GrassOptions { isMobile?: boolean; landSize?: number; bladeCount?: number; preset?: number; wind?: number; }
interface Program { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null; }
interface Ring { vao: WebGLVertexArrayObject; count: number; tile: number; fwdOffset: number; fadeIn: number; fadeOut: number; widthMul: number; }

export class GrassSystem {
  private gl: WebGL2RenderingContext; private sky: any; private landSize: number;
  private grassProg: Program; private depthProg: Program;
  private programs: WebGLProgram[] = []; private buffers: WebGLBuffer[] = []; private vaos: WebGLVertexArrayObject[] = [];
  private rings: Ring[] = []; private smSize: number; private shadowTex: WebGLTexture; private shadowFB: WebGLFramebuffer;
  private lightVP = new Float32Array(16); private shadowOn = 0;
  private treeSh: WebGLTexture | null = null; private treeVP = new Float32Array(16);
  private steps = new Float32Array(64); private stepAt = 0; private lastStepX = 1e9; private lastStepZ = 1e9;
  private time = 0; private windSpeed = 6.5; private preset = 0;

  constructor(gl: WebGL2RenderingContext, sky: any, opts: GrassOptions = {}) {
    this.gl = gl; this.sky = sky; this.landSize = opts.landSize ?? 1280;
    this.windSpeed = opts.wind ?? 6.5;
    this.preset = Math.max(0, Math.min(PRESETS.length - 1, Math.trunc(opts.preset ?? 0)));

    const isMobile = !!opts.isMobile;
    const { vs, fs, depthFs } = parseGrassShaders(GRASS_GLSL);
    this.grassProg = this.makeProg(vs, fs);
    this.depthProg = this.makeProg(vs, depthFs);

    const total = opts.bladeCount ?? (isMobile ? 200000 : 520000);
    this.rings = getRingSpecs(isMobile).map(([frac, tile, fwdOffset, fadeIn, fadeOut, widthMul], idx) => {
      const count = Math.max(1000, Math.floor(total * frac));
      return { vao: this.makeRingVAO(count, tile, 1337 + idx * 4999), count, tile, fwdOffset, fadeIn, fadeOut, widthMul };
    });

    this.smSize = isMobile ? 512 : 1024;
    this.shadowTex = gl.createTexture()!; this.shadowFB = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.smSize, this.smSize);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private makeProg(v: string, f: string): Program {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "Grass shader error");
      gl.attachShader(p, s); gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "Grass link error");
    this.programs.push(p);
    const cache = new Map<string, WebGLUniformLocation | null>();
    return { p, u: n => (cache.has(n) ? cache.get(n)! : (cache.set(n, gl.getUniformLocation(p, n)), cache.get(n)!)) };
  }

  private makeRingVAO(count: number, tileSize: number, seed: number): WebGLVertexArrayObject {
    const gl = this.gl, data = buildRingData(count, tileSize, seed);
    const v = gl.createVertexArray()!, b = gl.createBuffer()!;
    this.vaos.push(v); this.buffers.push(b);
    gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
    return v;
  }

  setParams(p: { wind?: number; preset?: number }): void {
    if (p.wind !== undefined) this.windSpeed = p.wind;
    if (p.preset !== undefined) this.preset = ((Math.trunc(p.preset) % PRESETS.length) + PRESETS.length) % PRESETS.length;
  }
  setAudioEnabled(_on: boolean): void {}
  setTreeShadow(tex: WebGLTexture | null, vp: Float32Array): void { this.treeSh = tex; this.treeVP = vp; }

  pushBend(x: number, z: number, strength = 1): void {
    this.steps.set([x, z, this.sky?.state?.time ?? this.time, strength], this.stepAt * 4);
    this.stepAt = (this.stepAt + 1) % 16;
  }

  trackStep(x: number, z: number, eyeH: number, landY: number, beachTop: number, run: boolean): void {
    if (eyeH > 4.2 || landY < beachTop + 0.2) return;
    if (Math.hypot(x - this.lastStepX, z - this.lastStepZ) >= (run ? 1.15 : 0.78)) {
      this.lastStepX = x; this.lastStepZ = z; this.pushBend(x, z, run ? 1.0 : 0.78);
    }
  }

  reset(): void { this.steps.fill(0); this.stepAt = 0; this.lastStepX = 1e9; this.lastStepZ = 1e9; this.windSpeed = 6.5; }
  update(dt: number, _landY?: number, _beachTop?: number): void { if (!this.sky?.state?.paused) this.time += dt; }

  private bindCommon(P: Program, vp: Float32Array, cam: any, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const gl = this.gl, s = this.sky?.state ?? {};
    const sun = s.sun ?? [0.4, 0.7, 0.5], moon = s.moon ?? [-0.4, 0.5, -0.5], wa = s.windAngle ?? 0.52;
    const curWind = s.wind ?? this.windSpeed, curTime = s.time ?? this.time;
    const c = PRESETS[this.preset];

    gl.useProgram(P.p);
    gl.uniformMatrix4fv(P.u("uVP"), false, vp); gl.uniformMatrix4fv(P.u("uLVP"), false, this.lightVP);
    gl.uniform3fv(P.u("uSun"), sun); gl.uniform3fv(P.u("uMoon"), moon);
    const L = this.sky?.getLighting?.(cam.pos);
    if (L) {
      gl.uniform3fv(P.u("uSunCol"), L.sunCol ?? L.mainColor);
      gl.uniform3fv(P.u("uMoonCol"), L.moonCol ?? [0, 0, 0]);
      gl.uniform3fv(P.u("uSkyAmb"), L.skyAmbient);
      gl.uniform3fv(P.u("uGndAmb"), L.groundAmbient);
      gl.uniform3fv(P.u("uFogCol"), L.fogCol ?? [0.42, 0.58, 0.74]);
      gl.uniform1f(P.u("uFogDist"), L.fogDist ?? 4200);
      if (L.drift2) gl.uniform2fv(P.u("uDrift2"), L.drift2);
    }
    gl.uniform3fv(P.u("uCam"), cam.pos); gl.uniform3fv(P.u("uCamFwd"), cam.fwd);
    gl.uniform2f(P.u("uWindDir"), Math.cos(wa), Math.sin(wa));
    gl.uniform1f(P.u("uTime"), curTime); gl.uniform1f(P.u("uWind"), Math.max(0.05, Math.min(curWind / 10.0, 2.2)));
    gl.uniform1f(P.u("uRain"), s.rain ?? 0); gl.uniform1f(P.u("uFlash"), s.flash ?? 0);
    gl.uniform1f(P.u("uLandSize"), this.landSize); gl.uniform1f(P.u("uShadowOn"), this.shadowOn); gl.uniform1f(P.u("uSmSize"), this.smSize);
    gl.uniform3fv(P.u("uBase"), c.base); gl.uniform3fv(P.u("uMid"), c.mid); gl.uniform3fv(P.u("uTip"), c.tip);
    gl.uniform4fv(P.u("uStep"), this.steps);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); gl.uniform1i(P.u("uSh"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, landTex); gl.uniform1i(P.u("uLandTex"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, metaTex); gl.uniform1i(P.u("uMetaTex"), 2);
    gl.uniform1i(P.u("uTreeSh"), 8);
    if (this.treeSh) {
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this.treeSh);
      gl.uniformMatrix4fv(P.u("uTreeLVP"), false, this.treeVP); gl.uniform1f(P.u("uHasTreeSh"), 1);
    } else gl.uniform1f(P.u("uHasTreeSh"), 0);
  }

  renderShadow(cam: any, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const sun = this.sky?.state?.sun ?? [0.4, 0.7, 0.5], moon = this.sky?.state?.moon ?? [-0.4, 0.5, -0.5];
    const activeLight = sun[1] > -0.03 ? sun : moon;
    if (activeLight[1] < 0.05) { this.shadowOn = 0; return; }
    this.shadowOn = 1; this.lightVP = buildLightMatrix(activeLight, cam.pos);
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB); gl.viewport(0, 0, this.smSize, this.smSize);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clear(gl.DEPTH_BUFFER_BIT);
    this.bindCommon(this.depthProg, this.lightVP, cam, landTex, metaTex);
    const fl = Math.hypot(cam.fwd[0], cam.fwd[2]) || 1, dx = cam.fwd[0] / fl, dz = cam.fwd[2] / fl;
    for (let i = 0; i < 2; i++) {
      const r = this.rings[i];
      gl.uniform2f(this.depthProg.u("uRingCenter"), cam.pos[0] + dx * r.fwdOffset, cam.pos[2] + dz * r.fwdOffset);
      gl.uniform1f(this.depthProg.u("uTileSize"), r.tile); gl.uniform1f(this.depthProg.u("uFadeIn"), -1.0);
      gl.uniform1f(this.depthProg.u("uFadeOut"), r.fadeOut); gl.uniform1f(this.depthProg.u("uWidthMul"), r.widthMul);
      gl.bindVertexArray(r.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 13, r.count);
    }
    gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE0);
  }

  render(cam: any, matVP: Float32Array, landTex: WebGLTexture, metaTex: WebGLTexture): void {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    this.bindCommon(this.grassProg, matVP, cam, landTex, metaTex);
    const fl = Math.hypot(cam.fwd[0], cam.fwd[2]) || 1, dx = cam.fwd[0] / fl, dz = cam.fwd[2] / fl;
    for (const r of this.rings) {
      gl.uniform2f(this.grassProg.u("uRingCenter"), cam.pos[0] + dx * r.fwdOffset, cam.pos[2] + dz * r.fwdOffset);
      gl.uniform1f(this.grassProg.u("uTileSize"), r.tile); gl.uniform1f(this.grassProg.u("uFadeIn"), r.fadeIn);
      gl.uniform1f(this.grassProg.u("uFadeOut"), r.fadeOut); gl.uniform1f(this.grassProg.u("uWidthMul"), r.widthMul);
      gl.bindVertexArray(r.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 13, r.count);
    }
    gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0);
  }

  dispose(): void {
    const gl = this.gl;
    this.programs.forEach(p => gl.deleteProgram(p)); this.buffers.forEach(b => gl.deleteBuffer(b)); this.vaos.forEach(v => gl.deleteVertexArray(v));
    gl.deleteTexture(this.shadowTex); gl.deleteFramebuffer(this.shadowFB);
  }
}
