import * as THREE from 'three';
import { clamp, lerp, smoothstep, Noise2D } from './audio.js';

export const WALK_SPEED = 4.8, JOG_SPEED = 10.0, CROUCH_SPEED = 2.4, WALK_STEP_LENGTH = 2.1, JOG_STEP_LENGTH = 3.2, JUMP_SPEED = 5.8;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
export const gaitBlend = (speed) => smooth((speed - WALK_SPEED) / (JOG_SPEED - WALK_SPEED));
export const stepLengthAt = (speed) => WALK_STEP_LENGTH + (JOG_STEP_LENGTH - WALK_STEP_LENGTH) * gaitBlend(speed);
export const gaitCycleRate = (speed) => Math.min(1.85, speed / Math.max(0.01, stepLengthAt(speed) * 2));
export const stepRate = (speed) => Math.min(3.7, speed / Math.max(0.01, stepLengthAt(speed)));

export const BODY_WORLD_LAYER = 2, BODY_FIRST_PERSON_LAYER = 3;
export const BODY_ATLAS = Object.freeze({ columns: 4, rows: 2, skin: 0, shirt: 1, trousers: 2, leather: 3, hair: 4, rubber: 5, pack: 6, metal: 7 });
export const BODY_SURFACE = "";

const TAU = Math.PI * 2, EPS = 1e-9, MOVE_EPSILON = 1e-4, DEFAULT_SKIN = 0.018, DEFAULT_STEP_HEIGHT = 0.48, MAX_SLIDES = 4, MAX_DEPENETRATIONS = 4;
const CIRCLE = 0, CAPSULE = 1, BOX = 2;
const EYE_STANDING = 1.66, EYE_CROUCH = 1.18, GROUND_ACCEL = 34.0, GROUND_BRAKE = 40.0, AIR_STEER = 3.0, AIR_DRAG = 0.16, STRAFE_SCALE = 0.92, BACKWARD_SCALE = 0.86;
const PLAYER_RADIUS = 0.32, PLAYER_HEADROOM = 0.14, MAX_SLOPE = 0.25, TAKEOFF_TIME = 0.12, LAND_TIME = 0.16, GRAVITY = 13.5, MAX_MOUSE_DELTA = 120;

const response = (rate, dt) => 1 - Math.exp(-rate * dt);
const finiteOr = (v, fb) => (Number.isFinite(v) ? v : fb);

export class CollisionWorld {
  constructor({ cellSize = 4, skin = DEFAULT_SKIN, stepHeight = DEFAULT_STEP_HEIGHT } = {}) {
    this.cellSize = cellSize; this.skin = skin; this.stepHeight = stepHeight; this.enabled = true;
    this.colliders = []; this.grid = new Map(); this.byKind = Object.create(null); this._stamp = 0; this._candidates = [];
    this._normalX = new Float64Array(MAX_SLIDES + MAX_DEPENETRATIONS); this._normalZ = new Float64Array(MAX_SLIDES + MAX_DEPENETRATIONS); this._normalCount = 0;
    this._depth = 0; this._nx = 0; this._nz = 0; this._sweepT = Infinity; this._sweepNx = 0; this._sweepNz = 0;
    this._result = { x: 0, z: 0, dx: 0, dz: 0, collided: false, contacts: 0, candidates: 0, tests: 0 };
    this.resetStats();
  }

  addCircle({ x, z, radius, minY = -Infinity, maxY = Infinity, kind = 'solid', stepable = false }) { const r = Math.max(0.01, radius); return this._add({ type: CIRCLE, x, z, radius: r, minY, maxY, kind, stepable, minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r }); }
  addCapsule({ ax, az, bx, bz, radius, minY = -Infinity, maxY = Infinity, kind = 'solid', stepable = false }) { const r = Math.max(0.01, radius); return this._add({ type: CAPSULE, ax, az, bx, bz, radius: r, minY, maxY, kind, stepable, minX: Math.min(ax, bx) - r, maxX: Math.max(ax, bx) + r, minZ: Math.min(az, bz) - r, maxZ: Math.max(az, bz) + r }); }
  addBox({ x, z, halfX, halfZ, angle = 0, minY = -Infinity, maxY = Infinity, kind = 'solid', stepable = false }) {
    const hx = Math.max(0.01, halfX), hz = Math.max(0.01, halfZ), ux = Math.cos(angle), uz = Math.sin(angle), vx = -uz, vz = ux, ex = Math.abs(ux) * hx + Math.abs(vx) * hz, ez = Math.abs(uz) * hx + Math.abs(vz) * hz;
    return this._add({ type: BOX, x, z, halfX: hx, halfZ: hz, ux, uz, vx, vz, minY, maxY, kind, stepable, minX: x - ex, maxX: x + ex, minZ: z - ez, maxZ: z + ez });
  }

  _add(c) {
    c.id = this.colliders.length; c._queryStamp = 0; this.colliders.push(c); this.byKind[c.kind] = (this.byKind[c.kind] || 0) + 1;
    const s = this.cellSize, x0 = Math.floor(c.minX / s), x1 = Math.floor(c.maxX / s), z0 = Math.floor(c.minZ / s), z1 = Math.floor(c.maxZ / s);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const k = `${x},${z}`; let b = this.grid.get(k); if (!b) this.grid.set(k, b = []); b.push(c); }
    return c;
  }

  move(x, z, dx, dz, feetY, headY, radius, velocity = null) {
    const out = this._result; out.x = x; out.z = z; out.dx = 0; out.dz = 0; out.collided = false; out.contacts = 0; out.candidates = 0; out.tests = 0; this._normalCount = 0;
    if (!this.enabled || Math.abs(dx) + Math.abs(dz) < EPS) { out.x += dx; out.z += dz; out.dx = dx; out.dz = dz; return out; }
    const t0 = performance.now(), pad = radius + this.skin, cand = this._collect(Math.min(x, x + dx) - pad, Math.max(x, x + dx) + pad, Math.min(z, z + dz) - pad, Math.max(z, z + dz) + pad);
    out.candidates = cand.length; let px = x, pz = z;
    for (let pass = 0; pass < MAX_DEPENETRATIONS; pass++) {
      let bestD = 0, bx = 0, bz = 0;
      for (let i = 0; i < cand.length; i++) { const c = cand[i]; if (!this._active(c, feetY, headY)) continue; out.tests++; if (this._overlap(c, px, pz, pad, dx, dz) && this._depth > bestD) { bestD = this._depth; bx = this._nx; bz = this._nz; } }
      if (bestD <= MOVE_EPSILON) break;
      px += bx * (bestD + MOVE_EPSILON); pz += bz * (bestD + MOVE_EPSILON); this._rememberNormal(bx, bz); out.collided = true;
    }
    let mx = dx, mz = dz;
    for (let pass = 0; pass < MAX_SLIDES; pass++) {
      const ml = Math.hypot(mx, mz); if (ml < MOVE_EPSILON) break;
      let bestT = Infinity, bx = 0, bz = 0;
      for (let i = 0; i < cand.length; i++) { const c = cand[i]; if (!this._active(c, feetY, headY)) continue; out.tests++; if (this._sweep(c, px, pz, mx, mz, pad) && this._sweepT < bestT) { bestT = this._sweepT; bx = this._sweepNx; bz = this._sweepNz; } }
      if (bestT === Infinity) { px += mx; pz += mz; break; }
      const before = Math.max(0, bestT - MOVE_EPSILON / ml), remain = Math.max(0, 1 - bestT);
      px += mx * before; pz += mz * before; mx *= remain; mz *= remain;
      const into = mx * bx + mz * bz; if (into < 0) { mx -= bx * into; mz -= bz * into; }
      this._rememberNormal(bx, bz); out.collided = true;
    }
    if (velocity && this._normalCount) for (let i = 0; i < this._normalCount; i++) { const nx = this._normalX[i], nz = this._normalZ[i], into = velocity.x * nx + velocity.z * nz; if (into < 0) { velocity.x -= nx * into; velocity.z -= nz * into; } }
    out.x = px; out.z = pz; out.dx = px - x; out.dz = pz - z; out.contacts = this._normalCount;
    this._recordStats(out, performance.now() - t0); return out;
  }

  _active(c, feetY, headY) { return c.maxY > feetY + (c.stepable ? this.stepHeight : 0.035) && c.minY < headY - 0.025; }

  _collect(minX, maxX, minZ, maxZ) {
    const out = this._candidates; out.length = 0;
    if (++this._stamp >= 0x7fffffff) { this._stamp = 1; for (const c of this.colliders) c._queryStamp = 0; }
    const s = this.cellSize, x0 = Math.floor(minX / s), x1 = Math.floor(maxX / s), z0 = Math.floor(minZ / s), z1 = Math.floor(maxZ / s);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const b = this.grid.get(`${x},${z}`); if (!b) continue;
      for (let i = 0; i < b.length; i++) { const c = b[i]; if (c._queryStamp !== this._stamp) { c._queryStamp = this._stamp; out.push(c); } }
    }
    return out;
  }

  _rememberNormal(nx, nz) {
    for (let i = 0; i < this._normalCount; i++) if (this._normalX[i] * nx + this._normalZ[i] * nz > 0.999) return;
    if (this._normalCount < this._normalX.length) { this._normalX[this._normalCount] = nx; this._normalZ[this._normalCount] = nz; this._normalCount++; }
  }

  _overlap(c, px, pz, r, mx, mz) {
    if (c.type === CIRCLE) return this._overlapCircle(c.x, c.z, c.radius + r, px, pz, mx, mz);
    if (c.type === CAPSULE) { const sx = c.bx - c.ax, sz = c.bz - c.az, ll = sx * sx + sz * sz, q = clamp(ll > EPS ? ((px - c.ax) * sx + (pz - c.az) * sz) / ll : 0, 0, 1); return this._overlapCircle(c.ax + sx * q, c.az + sz * q, c.radius + r, px, pz, mx, mz); }
    const ox = px - c.x, oz = pz - c.z, lx = ox * c.ux + oz * c.uz, lz = ox * c.vx + oz * c.vz, hx = c.halfX + r, hz = c.halfZ + r;
    if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) return false;
    const dx = hx - Math.abs(lx), dz = hz - Math.abs(lz);
    if (dx < dz) { const sg = lx < 0 ? -1 : 1; this._nx = c.ux * sg; this._nz = c.uz * sg; this._depth = dx; }
    else { const sg = lz < 0 ? -1 : 1; this._nx = c.vx * sg; this._nz = c.vz * sg; this._depth = dz; }
    return true;
  }

  _overlapCircle(cx, cz, r, px, pz, mx, mz) {
    const ox = px - cx, oz = pz - cz, d2 = ox * ox + oz * oz; if (d2 >= r * r) return false;
    const d = Math.sqrt(d2);
    if (d > EPS) { this._nx = ox / d; this._nz = oz / d; }
    else { const ml = Math.hypot(mx, mz); this._nx = ml > EPS ? -mx / ml : 1; this._nz = ml > EPS ? -mz / ml : 0; }
    this._depth = r - d; return true;
  }

  _sweep(c, px, pz, dx, dz, r) { return c.type === CIRCLE ? this._circleHit(c.x, c.z, c.radius + r, px, pz, dx, dz) : c.type === CAPSULE ? this._sweepCapsule(c, px, pz, dx, dz, c.radius + r) : this._sweepBox(c, px, pz, dx, dz, r); }

  _circleHit(cx, cz, r, px, pz, dx, dz) {
    const ox = px - cx, oz = pz - cz, a = dx * dx + dz * dz, b = ox * dx + oz * dz; if (a < EPS || b >= 0) return false;
    const disc = b * b - a * (ox * ox + oz * oz - r * r); if (disc < 0) return false;
    const t = (-b - Math.sqrt(disc)) / a; if (t < -EPS || t > 1 + EPS) return false;
    const hx = ox + dx * t, hz = oz + dz * t, hl = Math.hypot(hx, hz); if (hl < EPS) return false;
    this._sweepT = Math.max(0, t); this._sweepNx = hx / hl; this._sweepNz = hz / hl; return true;
  }

  _sweepCapsule(c, px, pz, dx, dz, r) {
    const sx = c.bx - c.ax, sz = c.bz - c.az, len = Math.hypot(sx, sz); if (len < EPS) return this._circleHit(c.ax, c.az, r, px, pz, dx, dz);
    const ux = sx / len, uz = sz / len, vx = -uz, vz = ux, ox = px - c.ax, oz = pz - c.az, qx = ox * ux + oz * uz, qz = ox * vx + oz * vz, mdx = dx * ux + dz * uz, mdz = dx * vx + dz * vz;
    let bestT = Infinity, bx = 0, bz = 0;
    for (const sg of [-1, 1]) { if (mdz * sg >= -EPS) continue; const t = (sg * r - qz) / mdz, along = qx + mdx * t; if (t >= -EPS && t <= 1 + EPS && along >= 0 && along <= len && t < bestT) { bestT = Math.max(0, t); bx = vx * sg; bz = vz * sg; } }
    if (this._circleHit(c.ax, c.az, r, px, pz, dx, dz) && this._sweepT < bestT) { bestT = this._sweepT; bx = this._sweepNx; bz = this._sweepNz; }
    if (this._circleHit(c.bx, c.bz, r, px, pz, dx, dz) && this._sweepT < bestT) { bestT = this._sweepT; bx = this._sweepNx; bz = this._sweepNz; }
    if (bestT === Infinity) return false;
    this._sweepT = bestT; this._sweepNx = bx; this._sweepNz = bz; return true;
  }

  _sweepBox(c, px, pz, dx, dz, r) {
    const ox = px - c.x, oz = pz - c.z, p0 = ox * c.ux + oz * c.uz, p1 = ox * c.vx + oz * c.vz, d0 = dx * c.ux + dz * c.uz, d1 = dx * c.vx + dz * c.vz, h0 = c.halfX + r, h1 = c.halfZ + r;
    let enter = -Infinity, exit = Infinity, axis = -1, sign = 0;
    const slab = (p, d, h, which) => { if (Math.abs(d) < EPS) return Math.abs(p) <= h; let a = (-h - p) / d, b = (h - p) / d, n = -1; if (a > b) { const q = a; a = b; b = q; n = 1; } if (a > enter) { enter = a; axis = which; sign = n; } exit = Math.min(exit, b); return enter <= exit; };
    if (!slab(p0, d0, h0, 0) || !slab(p1, d1, h1, 1) || enter < -EPS || enter > 1 + EPS || exit < 0) return false;
    this._sweepT = Math.max(0, enter); this._sweepNx = (axis === 0 ? c.ux : c.vx) * sign; this._sweepNz = (axis === 0 ? c.uz : c.vz) * sign;
    return dx * this._sweepNx + dz * this._sweepNz < -EPS;
  }

  resetStats() { this._stats = { queries: 0, candidates: 0, tests: 0, contacts: 0, timeMs: 0, maxMs: 0, maxCandidates: 0, maxTests: 0 }; }
  _recordStats(res, el) { const s = this._stats; s.queries++; s.candidates += res.candidates; s.tests += res.tests; s.contacts += res.contacts; s.timeMs += el; if (el > s.maxMs) s.maxMs = el; if (res.candidates > s.maxCandidates) s.maxCandidates = res.candidates; if (res.tests > s.maxTests) s.maxTests = res.tests; }
  stats() { const s = this._stats, q = Math.max(1, s.queries); return { colliders: this.colliders.length, cells: this.grid.size, byKind: { ...this.byKind }, queries: s.queries, averageCandidates: +finiteOr(s.candidates / q, 0).toFixed(2), maxCandidates: s.maxCandidates, averageTests: +finiteOr(s.tests / q, 0).toFixed(2), maxTests: s.maxTests, averageMs: +finiteOr(s.timeMs / q, 0).toFixed(4), maxMs: +finiteOr(s.maxMs, 0).toFixed(4), contacts: s.contacts }; }
}

export class Walker {
  constructor(camera, terrain, trail, collision = null) {
    this.camera = camera; this.terrain = terrain; this.trail = trail; this.collision = collision;
    this.house = null; this.hoveredHouseHit = null; this.onHouseHover = null; this.onHouseToast = null;
    this._seatedEye = null; this._lookDir = new THREE.Vector3(); this._hoverTick = 0; this._lastCamX = NaN; this._lastCamZ = NaN; this._cachedMinCamY = -Infinity;
    this.radius = PLAYER_RADIUS; this.height = EYE_STANDING + PLAYER_HEADROOM;
    this.eyeHeight = EYE_STANDING; this.crouchBlend = 0; this._crouchToggled = false;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this._camPos = new THREE.Vector3(); this._camYaw = 0; this._camPitch = 0;
    this.yaw = 0; this.pitch = 0; this._mouseDx = 0; this._mouseDy = 0; this.bobPhase = 0; this.dist = 0; this.speed = 0;
    this.stepLength = WALK_STEP_LENGTH; this._paceBlend = 0; this.runBlend = 0; this.slopeGrade = 0; this.slopeFactor = 1; this.gaitBounce = 0;
    this.grounded = true; this.verticalVelocity = 0; this.jumpState = 'grounded'; this.jumpTime = 0;
    this.jumpCrouch = 0; this.jumpTakeoff = 0; this.jumpAir = 0; this.jumpLand = 0; this.jumpHeight = 0;
    this._jumpHeld = false; this._jumpQueued = false; this._baseFov = camera.fov;
    this.keys = Object.create(null); this.enabled = false; this.pointerLock = true; this.auto = null;
    this.noise = new Noise2D(4242); this._time = 0;
    this._tmp = new THREE.Vector3(); this._ahead = new THREE.Vector3(); this._normal = new THREE.Vector3(0, 1, 0); this._q = {};
    this.onStep = null; this.onLand = null; this.placeAt(0.02);
  }

  setHouse(house, { onHover = null, onToast = null } = {}) {
    this.house = house;
    if (onHover) this.onHouseHover = onHover;
    if (onToast) this.onHouseToast = onToast;
    return this;
  }

  interactHouse() {
    if (!this.house || !this.hoveredHouseHit) return null;
    const res = this.house.interact(this.hoveredHouseHit.id);
    if (!res) return null;
    const msg = typeof res === 'string' ? res : res.message;
    if (typeof res === 'object' && res.sit) {
      this._seatedEye = res.sit.eye;
      this.pos.set(res.sit.x, res.sit.y + res.sit.eye, res.sit.z);
      this.yaw = res.sit.yaw;
      this.pitch = 0;
      this.vel.set(0, 0, 0);
    }
    if (msg && this.onHouseToast) this.onHouseToast(msg);
    return res;
  }

  placeAt(t) {
    const p = this.trail.pointAt(t, this._tmp), tan = this.trail.tangentAt(t, this._ahead);
    this.eyeHeight = EYE_STANDING; this.crouchBlend = 0; this._crouchToggled = false; this._seatedEye = null;
    this.pos.set(p.x, this.terrain.height(p.x, p.z) + this.eyeHeight, p.z);
    this.yaw = Math.atan2(-tan.x, -tan.z); this.pitch = -0.05;
    this._camYaw = this.yaw; this._camPitch = this.pitch; this._camPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    this.speed = 0; this._paceBlend = 0; this.runBlend = 0; this.slopeGrade = 0; this.slopeFactor = 1; this.stepLength = WALK_STEP_LENGTH;
    this.verticalVelocity = 0; this.grounded = true; this.jumpState = 'grounded'; this.jumpTime = 0;
    this.jumpCrouch = 0; this.jumpTakeoff = 0; this.jumpAir = 0; this.jumpLand = 0; this.jumpHeight = 0;
    this.camera.position.copy(this.pos); this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ'); this.camera.updateMatrixWorld(true); return this;
  }

  attach(dom) {
    this.dom = dom;
    const down = (e) => {
      if (e.repeat) return;
      this.keys[e.code] = true;
      if (e.code === 'Space') e.preventDefault();
      if (e.code === 'KeyC') this._crouchToggled = !this._crouchToggled;
      if (e.code === 'KeyE') this.interactHouse();
    };
    const up = (e) => { this.keys[e.code] = false; };
    const clear = () => { for (const c of Object.keys(this.keys)) this.keys[c] = false; this._jumpHeld = false; this._jumpQueued = false; this._mouseDx = 0; this._mouseDy = 0; };
    const click = () => {
      if (this.enabled && this.hoveredHouseHit) { this.interactHouse(); return; }
      if (!this.pointerLock || document.pointerLockElement === dom) return;
      let r;
      try { r = dom.requestPointerLock({ unadjustedMovement: true }); }
      catch { r = dom.requestPointerLock(); }
      if (r && r.catch) r.catch(() => { try { dom.requestPointerLock(); } catch {} });
    };
    const lock = () => { this.enabled = document.pointerLockElement === dom; if (!this.enabled) clear(); };
    const move = (e) => {
      if (!this.enabled) return;
      const mx = clamp(e.movementX || 0, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      const my = clamp(e.movementY || 0, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      this._mouseDx += mx;
      this._mouseDy += my;
    };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', clear);
    window.addEventListener('mousemove', move, { passive: true });
    dom.addEventListener('click', click); document.addEventListener('pointerlockchange', lock);
    this._detach = () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', clear);
      window.removeEventListener('mousemove', move);
      dom.removeEventListener('click', click); document.removeEventListener('pointerlockchange', lock);
    };
    return this;
  }

  setAuto(t, pace = 'walk') { this.auto = (t === null || t === undefined) ? null : { t, pace }; return this; }
  jump() { this._jumpQueued = true; return this; }

  update(dt) {
    this._time += dt;
    if (this._mouseDx !== 0 || this._mouseDy !== 0) {
      this.yaw -= this._mouseDx * 0.0022;
      this.pitch = clamp(this.pitch - this._mouseDy * 0.0022, -1.48, 1.48);
      this._mouseDx = 0;
      this._mouseDy = 0;
    }
    this._consumeJumpInput();
    this._updateInput(dt);
    this._updateVertical(dt);
    this._advanceGait(dt);
    this._settleCamera(dt);
    this._updateHouseHover();
  }

  _surfaceHeight(x, z, feetY) {
    if (this.house) {
      const hy = this.house.getFloorY(x, z, feetY);
      if (hy !== null) return hy;
    }
    return this.terrain.height(x, z);
  }

  _updateHouseHover() {
    if (!this.house) { this.hoveredHouseHit = null; return; }
    if ((++this._hoverTick & 3) !== 0) return;
    let hit = this.house.getNearestInteractable
      ? this.house.getNearestInteractable(this.pos.x, this.pos.y - 0.5, this.pos.z, 2.6)
      : null;
    if (!hit) {
      this.camera.getWorldDirection(this._lookDir);
      hit = this.house.raycast(
        [this.camera.position.x, this.camera.position.y, this.camera.position.z],
        [this._lookDir.x, this._lookDir.y, this._lookDir.z],
        8.5
      );
    }
    const prevId = this.hoveredHouseHit ? this.hoveredHouseHit.id : null;
    const nextId = hit ? hit.id : null;
    this.hoveredHouseHit = hit;
    if (this.onHouseHover && (prevId !== nextId || (hit && hit.label !== this._lastHoverLabel))) {
      this._lastHoverLabel = hit ? hit.label : null;
      this.onHouseHover(hit);
    }
  }

  _updateInput(dt) {
    const k = this.keys; let fx = 0, fz = 0;
    if (k.KeyW || this.auto) fz -= 1;
    if (k.KeyS) fz += 1;
    if (k.KeyA) fx -= 1;
    if (k.KeyD) fx += 1;
    const mag = Math.hypot(fx, fz); if (mag > 0) { fx /= mag; fz /= mag; this._seatedEye = null; }

    this.crouchBlend += ((this._crouchToggled && this.grounded ? 1 : 0) - this.crouchBlend) * response(12, dt);
    this.eyeHeight = this._seatedEye !== null ? this._seatedEye : lerp(EYE_STANDING, EYE_CROUCH, this.crouchBlend);

    const wantJog = mag > 0 && !this._crouchToggled && (!!(k.ShiftLeft || k.ShiftRight) || (this.auto && this.auto.pace === 'jog'));
    this._paceBlend += ((wantJog ? 1 : 0) - this._paceBlend) * response(6.5, dt);
    const pace = this._crouchToggled ? CROUCH_SPEED : lerp(WALK_SPEED, JOG_SPEED, this._paceBlend);
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const wx = fx * cos + fz * sin, wz = -fx * sin + fz * cos;
    const dirScale = fz < 0 ? 1 : fz > 0 ? BACKWARD_SCALE : mag > 0 ? STRAFE_SCALE : 0;

    let grade = 0, slopeFactor = 1;
    const inHouse = this.house && this.house.getFloorY(this.pos.x, this.pos.z, this.pos.y - this.eyeHeight) !== null;
    if (this.grounded && mag > 0 && !inHouse) {
      const n = this.terrain.normal(this.pos.x, this.pos.z, this._normal);
      grade = -(n.x * wx + n.z * wz) / Math.max(0.1, n.y);
      slopeFactor = 1 - Math.min(0.12, Math.max(0, grade - 0.15) * 0.35);
    }
    this.slopeGrade += (grade - this.slopeGrade) * response(5, dt); this.slopeFactor = slopeFactor;
    const target = pace * dirScale * slopeFactor;
    if (this.grounded) {
      const kr = response(mag > 0 ? GROUND_ACCEL : GROUND_BRAKE, dt);
      this.vel.x += ((mag > 0 ? wx * target : 0) - this.vel.x) * kr;
      this.vel.z += ((mag > 0 ? wz * target : 0) - this.vel.z) * kr;
    } else if (mag > 0) {
      const kr = response(AIR_STEER, dt);
      this.vel.x += (wx * target - this.vel.x) * kr;
      this.vel.z += (wz * target - this.vel.z) * kr;
    } else {
      const drag = Math.exp(-AIR_DRAG * dt); this.vel.x *= drag; this.vel.z *= drag;
    }
    const travelled = this._move(this.vel.x * dt, this.vel.z * dt);
    this.speed = dt > 0 ? travelled / dt : Math.hypot(this.vel.x, this.vel.z);
    this.runBlend = gaitBlend(this.speed);
    this.dist += travelled;
  }

  _consumeJumpInput() {
    const down = !!this.keys.Space, pressed = (down && !this._jumpHeld) || this._jumpQueued;
    this._jumpHeld = down; this._jumpQueued = false;
    if (pressed && this.jumpState === 'grounded') { this._seatedEye = null; this.jumpState = 'takeoff'; this.jumpTime = 0; this._crouchToggled = false; }
  }

  _advanceGait(dt) {
    this.stepLength = stepLengthAt(this.speed);
    if (!this.grounded || this.jumpState === 'takeoff' || smoothstep(0.05, 0.9, this.speed) < 0.01) return;
    const prev = Math.floor(this.bobPhase * 2); this.bobPhase += gaitCycleRate(this.speed) * dt;
    if (this.onStep && Math.floor(this.bobPhase * 2) !== prev) this.onStep(this.pos, this.speed);
  }

  _updateVertical(dt) {
    const feetY = this.pos.y - this.eyeHeight;
    const groundY = this._surfaceHeight(this.pos.x, this.pos.z, feetY) + this.eyeHeight;
    this.jumpTakeoff = 0; this.jumpLand = 0;
    const kAir = response(12, dt);
    if (this.jumpState === 'takeoff') {
      this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.pos.y = groundY; this.jumpTime += dt;
      const u = clamp(this.jumpTime / TAKEOFF_TIME, 0, 1);
      this.jumpCrouch = u < 0.5 ? smoothstep(0, 0.5, u) : 1 - smoothstep(0.5, 1, u);
      this.jumpTakeoff = smoothstep(0.45, 1, u);
      if (u >= 1) { this.jumpState = 'airborne'; this.jumpTime = 0; this.grounded = false; this.verticalVelocity = JUMP_SPEED; this.jumpCrouch = 0; }
    } else if (this.jumpState === 'airborne') {
      this.grounded = false; this.jumpAir = lerp(this.jumpAir, 1, response(9, dt));
      this.verticalVelocity -= GRAVITY * dt; this.pos.y += this.verticalVelocity * dt;
      if (this.verticalVelocity < 0 && this.pos.y <= groundY) {
        const impact = -this.verticalVelocity; this.pos.y = groundY; this.verticalVelocity = 0;
        this.grounded = true; this.jumpState = 'land'; this.jumpTime = 0;
        if (this.onLand) this.onLand(this.pos, impact, this.speed);
      }
    } else if (this.jumpState === 'land') {
      this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.pos.y = groundY; this.jumpTime += dt;
      const u = clamp(this.jumpTime / LAND_TIME, 0, 1);
      this.jumpLand = u < 0.3 ? smoothstep(0, 0.3, u) : 1 - smoothstep(0.3, 1, u);
      this.jumpCrouch = this.jumpLand * 0.65;
      if (u >= 1) { this.jumpState = 'grounded'; this.jumpTime = 0; this.jumpCrouch = 0; this.jumpLand = 0; }
    } else {
      this.grounded = true; this.jumpAir = lerp(this.jumpAir, 0, kAir); this.jumpCrouch = 0; this.pos.y = groundY;
    }
    if (this.pos.y < groundY) { this.pos.y = groundY; if (this.verticalVelocity < 0) this.verticalVelocity = 0; }
    this.jumpHeight = Math.max(0, this.pos.y - groundY);
  }

  _move(dx, dz) {
    const x0 = this.pos.x, z0 = this.pos.z, t = this.terrain;
    const feetY0 = this.pos.y - this.eyeHeight;
    const inHouse = this.house && (this.house.getFloorY(x0, z0, feetY0) !== null || this.house.getFloorY(x0 + dx, z0 + dz, feetY0) !== null);
    let mx = 0, mz = 0;
    if (inHouse) {
      mx = dx; mz = dz;
    } else {
      const climbable = (x, z) => { const curH = t.height(x0, z0), nextH = t.height(x, z); if (nextH <= curH) return true; const e = 0.45, nx = t.height(x - e, z) - t.height(x + e, z), ny = 2 * e, nz = t.height(x, z - e) - t.height(x, z + e); return ny / Math.hypot(nx, ny, nz) > MAX_SLOPE; };
      if (!this.grounded) {
        if (t.height(x0 + dx, z0) <= feetY0 + 0.55) mx = dx; else this.vel.x = 0;
        if (t.height(x0 + mx, z0 + dz) <= feetY0 + 0.55) mz = dz; else this.vel.z = 0;
      } else {
        if (climbable(x0 + dx, z0)) mx = dx; else if (Math.abs(dx) > 1e-8) this.vel.x = 0;
        if (climbable(x0 + mx, z0 + dz)) mz = dz; else if (Math.abs(dz) > 1e-8) this.vel.z = 0;
      }
    }
    if (this.collision) { const hit = this.collision.move(this.pos.x, this.pos.z, mx, mz, feetY0, feetY0 + this.height, this.radius, this.vel); this.pos.x = hit.x; this.pos.z = hit.z; }
    else { this.pos.x += mx; this.pos.z += mz; }
    if (this.house) {
      const c = this.house.constrainMove(x0, z0, this.pos.x, this.pos.z, feetY0);
      this.pos.x = c.x; this.pos.z = c.z;
    }
    this.pos.x = clamp(this.pos.x, -600, 600); this.pos.z = clamp(this.pos.z, -600, 600);
    return Math.hypot(this.pos.x - x0, this.pos.z - z0);
  }

  _settleCamera(dt) {
    this._camYaw = this.yaw;
    this._camPitch = this.pitch;

    const moving = smoothstep(0.15, 1.5, this.speed);
    const amp = lerp(0.016, 0.028, this.runBlend) * moving * (this.grounded ? 1 - this.jumpCrouch * 0.75 : 0);
    const b = this.bobPhase * TAU, bobY = -Math.cos(b * 2) * amp, bobX = Math.cos(b) * amp * 0.35;
    const roll = Math.sin(b) * lerp(0.004, 0.007, this.runBlend) * moving;
    this.gaitBounce = bobY;

    const breathe = Math.sin(this._time * 1.35) * 0.0025 * (1 - moving * 0.7);
    const cam = this.camera, cos = Math.cos(this._camYaw), sin = Math.sin(this._camYaw);
    this._camPos.set(
      this.pos.x + bobX * cos,
      this.pos.y + bobY + breathe - this.jumpCrouch * 0.09,
      this.pos.z - bobX * sin
    );

    const feetY = this.pos.y - this.eyeHeight;
    const inHouse = this.house && this.house.getFloorY(this._camPos.x, this._camPos.z, feetY) !== null;
    if (!inHouse) {
      const cx = this._camPos.x, cz = this._camPos.z;
      if (Math.abs(cx - this._lastCamX) > 0.02 || Math.abs(cz - this._lastCamZ) > 0.02) {
        const rC = 0.45, tH = this.terrain;
        this._cachedMinCamY = Math.max(tH.height(cx, cz), tH.height(cx + rC, cz), tH.height(cx - rC, cz), tH.height(cx, cz + rC), tH.height(cx, cz - rC)) + 0.45;
        this._lastCamX = cx; this._lastCamZ = cz;
      }
      if (this._camPos.y < this._cachedMinCamY) this._camPos.y = this._cachedMinCamY;
    }

    cam.position.copy(this._camPos);
    cam.rotation.set(this._camPitch, this._camYaw, roll, 'YXZ');
    cam.updateMatrixWorld(true);

    const targetFov = this._baseFov + this.runBlend * 2.5;
    const nextFov = lerp(cam.fov, targetFov, response(14.0, dt));
    if (Math.abs(nextFov - cam.fov) > 0.02) { cam.fov = nextFov; cam.updateProjectionMatrix(); }
  }

  get trailT() { this.terrain.sampleField(this.pos.x, this.pos.z, this._q); return this._q.t; }
  dispose() { if (this._detach) this._detach(); }
}

export class PlayerBody {
  constructor() { this.root = new THREE.Group(); }
  update() {}
  dispose() {}
}
