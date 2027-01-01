// @ts-ignore Vite raw GLSL import
import SKY_GLSL from "./sky.glsl?raw";
import { clamp, lerp, smoothstep, isMobileDevice, createWebGL2Context, compileShader, startProgram, finishProgram, makeProgram, buildLightVP, refractDeg, celestialDir, parseSkyShaders } from "./sky.js";

export { clamp, lerp, smoothstep, isMobileDevice, createWebGL2Context, compileShader, makeProgram, buildLightVP };

const SH = parseSkyShaders(SKY_GLSL);
export const FSQ_VS: string = SH.FSQ_VS;
export const SKY_COMMON_GLSL: string = SH.SKY_COMMON_GLSL;

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type SkyPreset = "day" | "sunset" | "midnight";
export interface GLProgram { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; }
export interface CameraBasis { fwd: Vec3; right: Vec3; up: Vec3; pos: Vec3; tanHalf: number; aspect: number; }
export interface SkyOptions { isMobile?: boolean; hour?: number; preset?: SkyPreset; wind?: number; windAngle?: number; storm?: boolean; raytrace?: boolean; cloudScale?: number; adaptive?: boolean; noiseUnit?: number; }
export interface SkyState { hour: number; preset: SkyPreset; wind: number; windAngle: number; storm: boolean; paused: boolean; raytrace: boolean; time: number; rain: number; flash: number; flashPos: Vec3; turb: number; haze: number; coverage: number; sunFlat: number; sun: Vec3; moon: Vec3; }
export interface SkyLighting { isDay: boolean; mainDir: Vec3; mainColor: Vec3; mainIntensity: number; skyAmbient: Vec3; groundAmbient: Vec3; flashColor: Vec3; flashIntensity: number; lightVP: Float32Array; sunCol: Vec3; moonCol: Vec3; fogCol: Vec3; fogDist: number; drift2: Vec2; }

export class ShadowMapRenderer {
  readonly gl: WebGL2RenderingContext; readonly size: number; readonly tex: WebGLTexture; readonly fbo: WebGLFramebuffer;
  lightVP: Float32Array = new Float32Array(16);
  constructor(gl: WebGL2RenderingContext, size = 2048) {
    this.gl = gl; this.size = size; this.tex = gl.createTexture()!; this.fbo = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  begin(lightDir: Vec3, center: Vec3, halfExtent = 60, depth = 160): Float32Array {
    const gl = this.gl; this.lightVP = buildLightVP(lightDir, center, halfExtent, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.size, this.size);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    return this.lightVP;
  }
  end(): void { this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null); }
  bind(u: Record<string, WebGLUniformLocation | null>, unit = 8): void {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.activeTexture(gl.TEXTURE0);
    if (u.uShadowMap) gl.uniform1i(u.uShadowMap, unit); if (u.uLVP) gl.uniformMatrix4fv(u.uLVP, false, this.lightVP); if (u.uShadowMapSize) gl.uniform1f(u.uShadowMapSize, this.size);
  }
  dispose(): void { this.gl.deleteTexture(this.tex); this.gl.deleteFramebuffer(this.fbo); }
}

export class SkySystem {
  readonly gl: WebGL2RenderingContext; readonly state: SkyState; readonly fsqVAO: WebGLVertexArrayObject; readonly isMobile: boolean;
  private pSky: GLProgram | null = null; private skyPending: any;
  private readonly pRain: GLProgram; private readonly pTrans: GLProgram; private readonly pMS: GLProgram; private readonly pIrr: GLProgram;
  private readonly rainVAO: WebGLVertexArrayObject; private readonly rainVB: WebGLBuffer; private readonly rainCount: number;
  private readonly parallel: any; private readonly unit: number; private readonly useFloat: boolean;
  private readonly noise2: WebGLTexture; private readonly noise3: WebGLTexture;
  private readonly shapeTex: WebGLTexture; private readonly detailTex: WebGLTexture; private readonly weatherTex: WebGLTexture; private readonly curlTex: WebGLTexture;
  private readonly transTex: WebGLTexture; private readonly transFB: WebGLFramebuffer; private readonly msTex: WebGLTexture; private readonly msFB: WebGLFramebuffer; private readonly irrTex: WebGLTexture; private readonly irrFB: WebGLFramebuffer;
  private readonly shapeRes: number; private readonly detailRes: number;
  private lastHazeKey = -1; private lastSunKey = "";
  private readonly drift2: Vec2 = [0, 0]; private readonly drift3: Vec2 = [0, 0]; private readonly windOff: Vec3 = [0, 0, 0]; private readonly rainOff: Vec3 = [0, 0, 0];

  constructor(gl: WebGL2RenderingContext, options: SkyOptions = {}) {
    this.gl = gl; const mob = options.isMobile ?? isMobileDevice(), wind = options.wind ?? 6.5;
    this.isMobile = mob; this.useFloat = Boolean(gl.getExtension("EXT_color_buffer_float")); this.unit = options.noiseUnit ?? 12;
    this.parallel = gl.getExtension("KHR_parallel_shader_compile"); this.shapeRes = mob ? 64 : 128; this.detailRes = mob ? 32 : 64;
    this.state = { hour: options.hour ?? 13.5, preset: options.preset ?? "day", wind, windAngle: options.windAngle ?? 0.55, storm: options.storm ?? false, paused: false, raytrace: options.raytrace ?? false, time: 0, rain: 0, flash: 0, flashPos: [6, 2.8, -10], turb: 0.017 + 0.0022 * Math.exp(wind * 0.115), haze: 0.65, coverage: 0.48, sunFlat: 1, sun: [0, 0.5, 0.8], moon: [0, -0.5, -0.8] };
    this.fsqVAO = gl.createVertexArray()!; this.noise2 = this.makeNoise(gl.TEXTURE_2D, 256, this.unit); this.noise3 = this.makeNoise(gl.TEXTURE_3D, 64, this.unit + 1);
    this.pTrans = makeProgram(gl, FSQ_VS, SH.FS_TRANS_LUT) as GLProgram; this.pMS = makeProgram(gl, FSQ_VS, SH.FS_MS_LUT) as GLProgram; this.pIrr = makeProgram(gl, FSQ_VS, SH.FS_IRR_LUT) as GLProgram;
    this.skyPending = startProgram(gl, FSQ_VS, SH.VOL_SKY_FS); this.pRain = makeProgram(gl, SH.RAIN_VS, SH.RAIN_FS) as GLProgram;
    this.transTex = this.makeTex2D(256, 64, true, gl.LINEAR, gl.CLAMP_TO_EDGE); this.transFB = this.makeFBO(this.transTex);
    this.msTex = this.makeTex2D(32, 32, true, gl.LINEAR, gl.CLAMP_TO_EDGE); this.msFB = this.makeFBO(this.msTex);
    this.irrTex = this.makeTex2D(2, 1, true, gl.NEAREST, gl.CLAMP_TO_EDGE); this.irrFB = this.makeFBO(this.irrTex);
    this.shapeTex = this.makeTex3D(this.shapeRes); this.detailTex = this.makeTex3D(this.detailRes);
    const wSz = mob ? 256 : 512; this.weatherTex = this.makeTex2D(wSz, wSz, false, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT); this.curlTex = this.makeTex2D(128, 128, true, gl.LINEAR, gl.REPEAT);
    this.bakeCloudTextures(wSz);
    const n = mob ? 1600 : 3800, data = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { const x = Math.random() * 40 - 20, y = Math.random() * 20, z = Math.random() * 40 - 20; data.set([x, y, z, x, y, z], i * 6); }
    this.rainVAO = gl.createVertexArray()!; this.rainVB = gl.createBuffer()!; this.rainCount = n * 2;
    gl.bindVertexArray(this.rainVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.rainVB); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    if (options.preset) this.setPreset(options.preset); else this.setHour(this.state.hour);
  }

  private makeTex2D(w: number, h: number, hdr: boolean, minF: number, wrap: number): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!, uH = hdr && this.useFloat; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, uH ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, uH ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minF); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, minF === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }
  private makeTex3D(sz: number): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, sz, sz, sz, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    return t;
  }
  private makeFBO(tex: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl, fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return fb;
  }
  private bakeCloudTextures(wSz: number): void {
    const gl = this.gl;
    const pS = makeProgram(gl, FSQ_VS, SH.FS_BAKE_SHAPE) as GLProgram;
    const pD = makeProgram(gl, FSQ_VS, SH.FS_BAKE_DETAIL) as GLProgram;
    const pW = makeProgram(gl, FSQ_VS, SH.FS_BAKE_WEATHER) as GLProgram;
    const pC = makeProgram(gl, FSQ_VS, SH.FS_BAKE_CURL) as GLProgram;
    const fb = gl.createFramebuffer()!;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const bake3D = (prog: GLProgram, tex: WebGLTexture, res: number) => {
      gl.viewport(0, 0, res, res); gl.useProgram(prog.p); gl.uniform1f(prog.u.uSize, res);
      for (let z = 0; z < res; z++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, z); gl.uniform1f(prog.u.uLayer, z); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      gl.bindTexture(gl.TEXTURE_3D, tex); gl.generateMipmap(gl.TEXTURE_3D);
    };
    bake3D(pS, this.shapeTex, this.shapeRes); bake3D(pD, this.detailTex, this.detailRes);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.weatherTex, 0); gl.viewport(0, 0, wSz, wSz); gl.useProgram(pW.p); gl.uniform1f(pW.u.uSize, wSz); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindTexture(gl.TEXTURE_2D, this.weatherTex); gl.generateMipmap(gl.TEXTURE_2D);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.curlTex, 0); gl.viewport(0, 0, 128, 128); gl.useProgram(pC.p); gl.uniform1f(pC.u.uSize, 128); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); [pS, pD, pW, pC].forEach(x => gl.deleteProgram(x.p));
  }
  private updateAtmosphereLUTs(): void {
    const gl = this.gl, haze = Number(this.state.haze.toFixed(2)), sunKey = this.state.sun.map(v => v.toFixed(3)).join(",") + "|" + haze;
    if (haze !== this.lastHazeKey) {
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.transFB); gl.viewport(0, 0, 256, 64); gl.useProgram(this.pTrans.p); gl.uniform1f(this.pTrans.u.uHaze, haze); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFB); gl.viewport(0, 0, 32, 32); gl.useProgram(this.pMS.p); gl.uniform1f(this.pMS.u.uHaze, haze);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.transTex); gl.uniform1i(this.pMS.u.uTransLUT, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.lastHazeKey = haze;
    }
    if (sunKey !== this.lastSunKey) {
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(this.fsqVAO);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.irrFB); gl.viewport(0, 0, 2, 1); gl.useProgram(this.pIrr.p);
      gl.uniform1f(this.pIrr.u.uHaze, haze); gl.uniform3fv(this.pIrr.u.uSunDir, this.state.sun); gl.uniform3f(this.pIrr.u.uSunIllum, 10, 9.8, 9.4);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.transTex); gl.uniform1i(this.pIrr.u.uTransLUT, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.msTex); gl.uniform1i(this.pIrr.u.uMSLUT, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.lastSunKey = sunKey;
    }
  }
  private makeNoise(target: number, size: number, unit: number): WebGLTexture {
    const gl = this.gl, is3D = target === gl.TEXTURE_3D, data = new Uint8Array(size ** (is3D ? 3 : 2));
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 256) | 0;
    const tex = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (is3D) gl.texImage3D(target, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data); else gl.texImage2D(target, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, ...(is3D ? [gl.TEXTURE_WRAP_R] : [])].forEach(k => gl.texParameteri(target, k, gl.REPEAT));
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0);
    return tex;
  }
  private readyProgram(): GLProgram | null {
    if (this.skyPending && (!this.parallel || this.gl.getProgramParameter(this.skyPending.p, this.parallel.COMPLETION_STATUS_KHR))) {
      this.pSky = finishProgram(this.gl, this.skyPending) as GLProgram; this.skyPending = null;
    }
    return this.pSky;
  }
  get isReady(): boolean { return this.readyProgram() !== null; }
  getRecommendedPixelRatio(): number { return Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5); }

  setPreset(preset: SkyPreset): void { this.setHour(preset === "day" ? 13.5 : preset === "sunset" ? 17.85 : 0.25); }
  setHour(hour: number): void {
    const h = ((hour % 24) + 24) % 24; this.state.hour = h;
    const ha = ((h - 12) * Math.PI) / 12, sunDeg = celestialDir(this.state.sun, ha, 0.06);
    celestialDir(this.state.moon, ha + Math.PI, -0.78);
    this.state.sunFlat = sunDeg > -1.2 && sunDeg < 15 ? clamp(1 + (refractDeg(sunDeg + 0.25) - refractDeg(sunDeg - 0.25)) / 0.5, 0.74, 1) : 1;
    const sy = this.state.sun[1], tw = Math.exp(-Math.pow((sy - 0.03) / 0.14, 2)), dayT = smoothstep(-0.12, 0.24, sy);
    this.state.preset = sy > 0.22 ? "day" : sy > -0.08 ? "sunset" : "midnight";
    this.state.haze = lerp(0.50, 0.65, dayT) + tw * 0.70;
    this.state.coverage = lerp(0.42, 0.48, dayT) + tw * 0.06;
  }
  setWind(wind: number, windAngle?: number): void { this.state.wind = wind; if (windAngle !== undefined) this.state.windAngle = windAngle; this.state.turb = 0.017 + 0.0022 * Math.exp(wind * 0.115); }
  setStorm(enabled: boolean): void { this.state.storm = enabled; }
  getAlignedYaw(): number { const l = this.state.sun[1] > -0.05 ? this.state.sun : this.state.moon; return Math.atan2(-l[0], -l[2]); }
  private mornEve(): Vec2 { const h = this.state.hour; return [Math.exp(-(((h - 7.2) / 2.1) ** 2)), Math.exp(-(((h - 17.65) / 1.55) ** 2))]; }
  getExposure(): number { const [m, e] = this.mornEve(); return lerp(1.85, 0.82, smoothstep(-0.1, 0.24, this.state.sun[1])) + m * 0.1 + e * 0.16; }

  private calcSunMoon(): { sunC: Vec3; moonC: Vec3; m: number; e: number } {
    const s = this.state, [morn, eve] = this.mornEve(), sy = s.sun[1], m = morn * smoothstep(-0.08, 0.34, sy), e = eve * smoothstep(-0.14, 0.32, sy), cy = clamp(sy, 0, 1);
    const am = 1 / (cy + 0.50572 * Math.pow((Math.asin(cy) * 180) / Math.PI + 6.07995, -1.6364)), bm = s.turb * (1 + 0.35 * m + 0.65 * e), k = smoothstep(-0.045, 0.055, sy) * (1 - 0.84 * s.rain);
    const ext = [0.049 + bm, 0.119 + bm, 0.244 + bm], wM = [1.16, 1.02, 0.88], wE = [1.52, 1.28, 0.88];
    const sunC = ext.map((x, i) => Math.exp(-x * am) * lerp(lerp(1, wM[i], m * 0.55), wE[i], e * 0.82) * k) as Vec3;
    const mk = 0.36 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, sy)) * (1 - 0.78 * s.rain);
    return { sunC, moonC: [0.58 * mk, 0.74 * mk, mk], m, e };
  }

  getLighting(shadowCenter: Vec3 = [0, 0, 0], shadowExtent = 60): SkyLighting {
    const s = this.state, { sunC, moonC, m, e } = this.calcSunMoon();
    const sy = s.sun[1], isDay = sy > -0.03, dayF = smoothstep(-0.12, 0.24, sy);
    const eve = e * smoothstep(-0.10, 0.06, sy), morn = m * smoothstep(-0.08, 0.12, sy), rDim = 1 - 0.42 * s.rain;
    const mainDir: Vec3 = isDay ? [...s.sun] : [...s.moon];
    const skyAmbient: Vec3 = [(lerp(0.012, 0.28, dayF) + eve * 0.42 + morn * 0.16) * rDim, (lerp(0.026, 0.44, dayF) + eve * 0.20 + morn * 0.11) * rDim, (lerp(0.058, 0.68, dayF) + eve * 0.08 + morn * 0.09) * rDim];
    const groundAmbient: Vec3 = [(lerp(0.005, 0.09, dayF) + eve * 0.14) * rDim, (lerp(0.009, 0.11, dayF) + eve * 0.07) * rDim, (lerp(0.016, 0.06, dayF) + eve * 0.03) * rDim];
    const fogBase: Vec3 = [lerp(0.014, 0.40, dayF) + eve * 0.44 + morn * 0.18, lerp(0.028, 0.56, dayF) + eve * 0.18 + morn * 0.11, lerp(0.062, 0.72, dayF) - eve * 0.06];
    const grey = 0.14 * (0.06 + 0.94 * smoothstep(-0.1, 0.32, sy));
    const fogCol: Vec3 = [lerp(fogBase[0], grey, s.rain * 0.86), lerp(fogBase[1], grey * 1.18, s.rain * 0.86), lerp(fogBase[2], grey * 1.45, s.rain * 0.86)];
    const fogDist = lerp(5200, 820, clamp(s.rain + s.turb * 4.0, 0, 1));
    return { isDay, mainDir, mainColor: isDay ? sunC : moonC, mainIntensity: isDay ? lerp(0.8, 3.1, dayF) : 1.4, skyAmbient, groundAmbient, flashColor: [0.68, 0.78, 1], flashIntensity: s.flash, lightVP: buildLightVP(mainDir, shadowCenter, shadowExtent, 160), sunCol: sunC, moonCol: moonC, fogCol, fogDist, drift2: this.drift2 };
  }

  update(dt: number, onLightning?: (distM: number) => void): void {
    const s = this.state, d = Math.min(dt, 0.05);
    if (!s.paused) {
      s.time += d; const wx = Math.cos(s.windAngle), wz = Math.sin(s.windAngle);
      const v2 = (0.016 + 0.0032 * s.wind) * d, v3 = (22 + 4.2 * s.wind) * d, volSpd = (0.05 + 0.028 * s.wind) * d;
      this.drift2[0] += wx * v2; this.drift2[1] += wz * v2; this.drift3[0] += wx * v3; this.drift3[1] += wz * v3;
      this.windOff[0] += wx * volSpd; this.windOff[2] += wz * volSpd;
      this.rainOff[0] = (this.rainOff[0] - wx * s.wind * 0.45 * d) % 40; this.rainOff[1] = (this.rainOff[1] + 16 * d) % 20; this.rainOff[2] = (this.rainOff[2] - wz * s.wind * 0.45 * d) % 40;
    }
    s.rain += ((s.storm ? 1 : 0) - s.rain) * Math.min(d * 0.8, 1);
    if (!s.storm && s.rain < 0.004) s.rain = 0;
    s.flash *= Math.exp(-8.5 * d);
    if (s.storm && !s.paused && Math.random() < d * 0.22) {
      s.flash = 0.85 + Math.random() * 0.35;
      const ang = Math.random() * Math.PI * 2, dist = 4 + Math.random() * 14;
      s.flashPos = [Math.cos(ang) * dist, 2.2 + Math.random() * 1.4, Math.sin(ang) * dist];
      onLightning?.(dist * 120);
    }
  }

  applyAtmosphereUniforms(u: Record<string, WebGLUniformLocation | null>, camPos: Vec3): void {
    const gl = this.gl, s = this.state, { sunC, moonC, m, e } = this.calcSunMoon();
    gl.uniform3fv(u.uSunCol, sunC); gl.uniform3fv(u.uMoonCol, moonC); gl.uniform1f(u.uMorn, m); gl.uniform1f(u.uEve, e);
    gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uMoon, s.moon); gl.uniform3fv(u.uCamPos, camPos);
    gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uHour, s.hour); gl.uniform1f(u.uRain, s.rain); gl.uniform1f(u.uFlash, s.flash);
    gl.uniform1f(u.uTurb, s.turb); gl.uniform1f(u.uWind, s.wind); gl.uniform1f(u.uSunFlat, s.sunFlat);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle)); gl.uniform2fv(u.uDrift2, this.drift2); gl.uniform2fv(u.uDrift3, this.drift3);
    gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(gl.TEXTURE_2D, this.noise2);
    gl.activeTexture(gl.TEXTURE0 + this.unit + 1); gl.bindTexture(gl.TEXTURE_3D, this.noise3); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uNoise2, this.unit); gl.uniform1i(u.uNoise3, this.unit + 1);
  }

  renderSky(cam: CameraBasis): void {
    const gl = this.gl, prog = this.readyProgram();
    if (!prog) { gl.clearBufferfv(gl.COLOR, 0, [0.35, 0.52, 0.75, 1]); return; }
    const _h = Number(this.state.haze.toFixed(2)), _sk = this.state.sun.map(v => v.toFixed(3)).join(",") + "|" + _h;
    if (_h !== this.lastHazeKey || _sk !== this.lastSunKey) {
      const prevFB = gl.getParameter(gl.FRAMEBUFFER_BINDING), prevVP = gl.getParameter(gl.VIEWPORT);
      this.updateAtmosphereLUTs(); gl.bindFramebuffer(gl.FRAMEBUFFER, prevFB); gl.viewport(prevVP[0], prevVP[1], prevVP[2], prevVP[3]);
    }
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.bindVertexArray(this.fsqVAO); gl.useProgram(prog.p);
    const u = prog.u, s = this.state, mk = 0.36 * smoothstep(-0.04, 0.14, s.moon[1]) * (1 - smoothstep(-0.12, 0.04, s.sun[1])) * (1 - 0.78 * s.rain);
    gl.uniform3fv(u.uFwd, cam.fwd); gl.uniform3fv(u.uRight, cam.right); gl.uniform3fv(u.uUp, cam.up); gl.uniform3fv(u.uCamPos, cam.pos);
    gl.uniform1f(u.uTanHalf, cam.tanHalf); gl.uniform1f(u.uAspect, cam.aspect); gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uMoon, s.moon);
    gl.uniform3f(u.uSunIllum, 10, 9.8, 9.4); gl.uniform3f(u.uMoonCol, 0.58 * mk, 0.74 * mk, mk); gl.uniform1f(u.uHaze, s.haze);
    gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uRain, s.rain); gl.uniform1f(u.uFlash, s.flash); gl.uniform3fv(u.uFlashPos, s.flashPos);
    gl.uniform1f(u.uSunFlat, s.sunFlat); gl.uniform1f(u.uCloudBottom, 1.5); gl.uniform1f(u.uCloudTop, 4.4);
    gl.uniform1f(u.uCoverage, s.coverage); gl.uniform1f(u.uCloudDensity, 0.19);
    gl.uniform1f(u.uAmbient, lerp(1.2, 1.85, smoothstep(-0.14, 0.16, s.sun[1])));
    gl.uniform3fv(u.uWindOff, this.windOff); gl.uniform3f(u.uWindDir3, Math.cos(s.windAngle), 0, Math.sin(s.windAngle));
    gl.uniform1i(u.uCloudSteps, this.isMobile ? 16 : 24); gl.uniform1i(u.uLightSteps, this.isMobile ? 2 : 3); gl.uniform1i(u.uAtmoSteps, this.isMobile ? 8 : 12);
    gl.uniform1f(u.uShapeRes, this.shapeRes); gl.uniform1f(u.uDetailRes, this.detailRes);
    const bind = (i: number, tgt: number, t: WebGLTexture, loc: WebGLUniformLocation | null) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(tgt, t); gl.uniform1i(loc, i); };
    bind(0, gl.TEXTURE_2D, this.transTex, u.uTransLUT); bind(1, gl.TEXTURE_2D, this.msTex, u.uMSLUT); bind(2, gl.TEXTURE_2D, this.irrTex, u.uIrr);
    bind(3, gl.TEXTURE_3D, this.shapeTex, u.uShapeTex); bind(4, gl.TEXTURE_3D, this.detailTex, u.uDetailTex); bind(5, gl.TEXTURE_2D, this.weatherTex, u.uWeatherTex);
    bind(6, gl.TEXTURE_2D, this.curlTex, u.uCurlTex); bind(7, gl.TEXTURE_2D, this.noise2, u.uNoise2); bind(8, gl.TEXTURE_3D, this.noise3, u.uNoise3);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true);
  }

  renderRain(cam: CameraBasis, matVP: Float32Array): void {
    const s = this.state; if (s.rain <= 0.01) return;
    const gl = this.gl, u = this.pRain.u, o = this.rainOff, c = cam.pos;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.useProgram(this.pRain.p);
    gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform3fv(u.uCamPos, c); gl.uniform3f(u.uOff, (o[0] + c[0]) % 40, (o[1] + c[1]) % 20, (o[2] + c[2]) % 40);
    gl.uniform2f(u.uWindDir, Math.cos(s.windAngle), Math.sin(s.windAngle)); gl.uniform1f(u.uWind, s.wind); gl.uniform1f(u.uRain, s.rain); gl.uniform1f(u.uFlash, s.flash);
    gl.bindVertexArray(this.rainVAO); gl.drawArrays(gl.LINES, 0, this.rainCount); gl.depthMask(true); gl.disable(gl.BLEND);
  }

  reset(): void { this.state.storm = false; this.state.paused = false; this.state.rain = 0; this.state.flash = 0; this.setWind(6.5, 0.55); this.setPreset("day"); }

  dispose(): void {
    const gl = this.gl;
    if (this.skyPending) { gl.deleteShader(this.skyPending.vs); gl.deleteShader(this.skyPending.fs); gl.deleteProgram(this.skyPending.p); }
    if (this.pSky) gl.deleteProgram(this.pSky.p);
    [this.pRain, this.pTrans, this.pMS, this.pIrr].forEach(p => gl.deleteProgram(p.p));
    gl.deleteVertexArray(this.fsqVAO); gl.deleteVertexArray(this.rainVAO); gl.deleteBuffer(this.rainVB);
    [this.noise2, this.noise3, this.shapeTex, this.detailTex, this.weatherTex, this.curlTex, this.transTex, this.msTex, this.irrTex].forEach(t => gl.deleteTexture(t));
    [this.transFB, this.msFB, this.irrFB].forEach(fb => gl.deleteFramebuffer(fb));
  }
}
