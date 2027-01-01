export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const isMobileDevice = () => typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)));

export function createWebGL2Context(canvas, antialias = true) {
  const gl = canvas.getContext("webgl2", { antialias, alpha: false, depth: true, stencil: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is required.");
  gl.getExtension("EXT_color_buffer_float"); gl.getExtension("OES_texture_float_linear");
  return gl;
}

export function compileShader(gl, type, src) {
  const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(sh); gl.deleteShader(sh); throw new Error(log || "Shader compile failed"); }
  return sh;
}

export function startProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram(), vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(vs, vsSrc); gl.compileShader(vs); gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  return { p, vs, fs };
}

/** @returns {{ p: WebGLProgram, u: Record<string, WebGLUniformLocation | null> }} */
export function finishProgram(gl, { p, vs, fs }) {
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
  const log = ok ? "" : gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p) || "Program link failed";
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!ok) { gl.deleteProgram(p); throw new Error(log); }
  /** @type {Record<string, WebGLUniformLocation | null>} */
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); if (info) u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

/** @returns {{ p: WebGLProgram, u: Record<string, WebGLUniformLocation | null> }} */
export const makeProgram = (gl, vsSrc, fsSrc) => finishProgram(gl, startProgram(gl, vsSrc, fsSrc));

export function buildLightVP(lightDir, center, halfExtent = 60, depth = 160) {
  const fl = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
  const Fx = -lightDir[0] / fl, Fy = -lightDir[1] / fl, Fz = -lightDir[2] / fl;
  const upX = Math.abs(Fy) > 0.98 ? 1 : 0, upY = Math.abs(Fy) > 0.98 ? 0 : 1;
  let rx = upY * Fz, ry = -upX * Fz, rz = upX * Fy - upY * Fx;
  const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
  const ux = Fy * rz - Fz * ry, uy = Fz * rx - Fx * rz, uz = Fx * ry - Fy * rx;
  const dot = (ax, ay, az) => ax * center[0] + ay * center[1] + az * center[2];
  const iE = 1 / halfExtent, iD = 1 / depth;
  return new Float32Array([rx * iE, ux * iE, Fx * iD, 0, ry * iE, uy * iE, Fy * iD, 0, rz * iE, uz * iE, Fz * iD, 0, -dot(rx, ry, rz) * iE, -dot(ux, uy, uz) * iE, -dot(Fx, Fy, Fz) * iD, 1]);
}

export const refractDeg = deg => (deg < -1.8 ? 0 : 1.02 / Math.tan(((deg + 10.3 / (deg + 5.11)) * Math.PI) / 180) / 60);

export function celestialDir(out, ha, dec, lat = (22 * Math.PI) / 180) {
  const x = -Math.cos(dec) * Math.sin(ha), z = -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha));
  const deg = (Math.asin(clamp(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha), -1, 1)) * 180) / Math.PI;
  const alt = ((deg + refractDeg(deg)) * Math.PI) / 180, hl = Math.hypot(x, z) || 1, ca = Math.cos(alt);
  out[0] = (x / hl) * ca; out[1] = Math.sin(alt); out[2] = (z / hl) * ca;
  return deg;
}

export function parseSkyShaders(raw) {
  const get = tag => { const m = raw.split(`// @PASS:${tag}`)[1]; return (m ? m.split("// @PASS:")[0] : "").trim(); };
  const vh = get("VOL_HEADER"), nl = get("NOISE_LIB"), al = get("ATMO_LIB");
  return {
    FSQ_VS: get("FSQ_VS"), SKY_COMMON_GLSL: get("SKY_COMMON"),
    FS_BAKE_SHAPE: vh + "\n" + nl + "\n" + get("BAKE_SHAPE"),
    FS_BAKE_DETAIL: vh + "\n" + nl + "\n" + get("BAKE_DETAIL"),
    FS_BAKE_WEATHER: vh + "\n" + nl + "\n" + get("BAKE_WEATHER"),
    FS_BAKE_CURL: vh + "\n" + nl + "\n" + get("BAKE_CURL"),
    FS_TRANS_LUT: vh + "\n" + al + "\n" + get("TRANS_LUT"),
    FS_MS_LUT: vh + "\n" + al + "\n" + get("MS_LUT"),
    FS_IRR_LUT: vh + "\n" + al + "\n" + get("IRR_LUT"),
    VOL_SKY_FS: vh + "\n" + al + "\n" + get("VOL_SKY"),
    RAIN_VS: get("RAIN_VS"), RAIN_FS: get("RAIN_FS"), POST_FS: get("POST_FS"),
  };
}
