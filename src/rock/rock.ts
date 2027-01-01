import { CameraBasis, GLProgram, SKY_COMMON_GLSL, SkySystem, lerp, makeProgram } from "../sky/sky.ts";
// @ts-ignore Vite raw GLSL import
import ROCK_GLSL from "./rock.glsl?raw";
import { ROCK_KINDS, SPECS, rng, buildProto, buildRockTextureData, parseRockShaders } from "./rock-helpers.js";

export { ROCK_KINDS };
export type RockKind = "boulder" | "basalt" | "coastal" | "riverStone" | "pebbleCluster" | "cliffOutcrop" | "mossRock";
export interface RockInstance { kind: RockKind; x: number; y: number; z: number; scale?: number; scaleX?: number; scaleY?: number; scaleZ?: number; yaw?: number; pitch?: number; hue?: number; moss?: number; wetness?: number; seed?: number; }
export interface RockSystemOptions { isMobile?: boolean; waterLevel?: number; mossGlobal?: number; }
interface GPU { vao: WebGLVertexArrayObject; bufs: WebGLBuffer[]; pBuf: WebGLBuffer; sBuf: WebGLBuffer; stBuf: WebGLBuffer; iCount: number; n: number; }
interface Batch { kind: RockKind; spec: any; gpu: GPU; instances: RockInstance[]; }

export class RockSystem {
  readonly gl: WebGL2RenderingContext; readonly sky: SkySystem; waterLevel: number; mossGlobal: number;
  private readonly pRock: GLProgram; private readonly pDepth: GLProgram;
  private readonly albTex: WebGLTexture; private readonly nrmTex: WebGLTexture;
  private readonly batches = new Map<RockKind, Batch>(); private dirty = false;

  constructor(gl: WebGL2RenderingContext, sky: SkySystem, options: RockSystemOptions = {}) {
    this.gl = gl; this.sky = sky; this.waterLevel = options.waterLevel ?? 0; this.mossGlobal = options.mossGlobal ?? 1.0;
    const mob = options.isMobile ?? false;
    const extA = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
    const maxA = extA ? Math.min(mob ? 4 : 8, gl.getParameter(extA.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1;
    const { VS, DEPTH, FS } = parseRockShaders(ROCK_GLSL, SKY_COMMON_GLSL);
    this.pRock = makeProgram(gl, VS, FS);
    this.pDepth = makeProgram(gl, VS, DEPTH);
    const { S, albBytes, nrmBytes } = buildRockTextureData(mob);
    const upload = (bytes: Uint8Array) => {
      const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.generateMipmap(gl.TEXTURE_2D); if (extA) gl.texParameterf(gl.TEXTURE_2D, extA.TEXTURE_MAX_ANISOTROPY_EXT, maxA);
      return t;
    };
    this.albTex = upload(albBytes); this.nrmTex = upload(nrmBytes);
    for (const kind of ROCK_KINDS as RockKind[]) {
      this.batches.set(kind, { kind, spec: (SPECS as any)[kind], gpu: this.makeGPU(buildProto(kind, mob)), instances: [] });
    }
  }

  private makeGPU(m: any): GPU {
    const gl = this.gl, vao = gl.createVertexArray()!, bufs: WebGLBuffer[] = [];
    gl.bindVertexArray(vao);
    const st = (loc: number, d: Float32Array, sz: number) => { const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0); };
    st(0, m.pos, 3); st(1, m.norm, 3); st(2, m.extra, 4);
    const dy = (loc: number) => { const b = gl.createBuffer()!; bufs.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, 16, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1); return b; };
    const pBuf = dy(3), sBuf = dy(4), stBuf = dy(5), ib = gl.createBuffer()!;
    bufs.push(ib); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, bufs, pBuf, sBuf, stBuf, iCount: m.idx.length, n: 0 };
  }

  addRock(inst: RockInstance): void { const b = this.batches.get(inst.kind); if (b) { b.instances.push(inst); this.dirty = true; } }
  addRocks(list: RockInstance[]): void { for (const r of list) this.addRock(r); }
  clear(): void { for (const b of this.batches.values()) { b.instances.length = 0; b.gpu.n = 0; } this.dirty = false; }
  getTotalRockCount(): number { let t = 0; for (const b of this.batches.values()) t += b.instances.length; return t; }

  build(): void {
    const gl = this.gl, r = rng(9127);
    for (const b of this.batches.values()) {
      const n = b.instances.length; b.gpu.n = n; if (n === 0) continue;
      const pD = new Float32Array(n * 4), sD = new Float32Array(n * 4), stD = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const o = b.instances[i], sc = o.scale ?? 1;
        pD.set([o.x, o.y, o.z, o.yaw ?? r() * 6.2831853], i * 4);
        sD.set([o.scaleX ?? sc, o.scaleY ?? sc, o.scaleZ ?? sc, o.pitch ?? (r() - 0.5) * 0.24], i * 4);
        stD.set([o.hue ?? r(), o.moss ?? lerp(0.55, 1, r()), o.wetness ?? 0, o.seed ?? r()], i * 4);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.pBuf); gl.bufferData(gl.ARRAY_BUFFER, pD, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.sBuf); gl.bufferData(gl.ARRAY_BUFFER, sD, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.gpu.stBuf); gl.bufferData(gl.ARRAY_BUFFER, stD, gl.STATIC_DRAW);
    }
    this.dirty = false;
  }

  renderDepth(lightVP: Float32Array): void {
    if (this.dirty) this.build();
    const gl = this.gl;
    gl.useProgram(this.pDepth.p);
    gl.uniformMatrix4fv(this.pDepth.u.uVP, false, lightVP);
    for (const b of this.batches.values()) {
      if (b.gpu.n === 0) continue;
      gl.bindVertexArray(b.gpu.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.gpu.iCount, gl.UNSIGNED_INT, 0, b.gpu.n);
    }
    gl.bindVertexArray(null);
  }

  render(cam: CameraBasis, matVP: Float32Array, shadows?: any): void {
    if (this.dirty) this.build();
    const gl = this.gl, u = this.pRock.u;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.pRock.p);
    this.sky.applyAtmosphereUniforms(u, cam.pos);
    gl.uniformMatrix4fv(u.uVP, false, matVP); gl.uniform1f(u.uWaterLevel, this.waterLevel); gl.uniform1f(u.uMossGlobal, this.mossGlobal);
    gl.uniform1i(u.uShadowMap, 8);
    if (shadows) { gl.uniform1f(u.uHasShadow, 1); shadows.bind(u, 8); } else gl.uniform1f(u.uHasShadow, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.albTex); gl.uniform1i(u.uAlbTex, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.nrmTex); gl.uniform1i(u.uNrmTex, 1);
    for (const b of this.batches.values()) {
      if (b.gpu.n === 0) continue; const sp = b.spec;
      gl.uniform3fv(u.uDark, sp.dark); gl.uniform3fv(u.uLight, sp.light); gl.uniform3fv(u.uVein, sp.vein); gl.uniform3fv(u.uMoss, sp.moss);
      gl.uniform1f(u.uRough, sp.rough); gl.uniform1f(u.uStrata, sp.strata); gl.uniform1f(u.uMossB, sp.mossB); gl.uniform1f(u.uBump, sp.bump); gl.uniform1f(u.uTexSc, sp.texSc);
      gl.bindVertexArray(b.gpu.vao); gl.drawElementsInstanced(gl.TRIANGLES, b.gpu.iCount, gl.UNSIGNED_INT, 0, b.gpu.n);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl; gl.deleteProgram(this.pRock.p); gl.deleteProgram(this.pDepth.p); gl.deleteTexture(this.albTex); gl.deleteTexture(this.nrmTex);
    for (const b of this.batches.values()) { gl.deleteVertexArray(b.gpu.vao); b.gpu.bufs.forEach(x => gl.deleteBuffer(x)); }
  }
}

